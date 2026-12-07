// Regression coverage for the ten defects documented in the engineering review.
import { beforeAll, afterAll, afterEach, describe, it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import sharp from 'sharp';
import { database, migrate, type Database } from '../packages/runtime/src/database.js';
import { loadConfig } from '../packages/runtime/src/config.js';
import { AssetService } from '../packages/runtime/src/assets.js';
import { JobService } from '../apps/api/src/services/jobs.js';
import { createApp } from '../apps/api/src/app.js';
import { Worker } from '../apps/worker/src/processor.js';
import { ProviderError, encryptLocator } from '../packages/providers/src/core.js';
import type { ObjectStorage } from '../packages/storage/src/index.js';
import { STYLE_COPY } from '../packages/contracts/src/index.js';
import { id, secret, hash } from '../packages/domain/src/index.js';

const defer = <T = any>() => {
  let resolve!: (v: T) => void, reject!: (e: any) => void;
  const promise = new Promise<T>((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
};
let db: Database, photo: Buffer;
const c = loadConfig({
  env: 'test',
  localDbPath: 'memory',
  databaseUrl: '',
  devAuth: true,
  arkKey: 'review-injected-provider-only',
  generationEnabled: true,
  userDailyLimit: 999,
  globalDailyLimit: 999,
  maxRetries: 2,
});
beforeAll(async () => {
  db = await database(c);
  await migrate(db);
  photo = await sharp({ create: { width: 400, height: 300, channels: 3, background: '#c7b475' } })
    .jpeg()
    .toBuffer();
});
afterAll(async () => {
  await db?.close();
});
afterEach(async () => {
  // Release deliberately crashed tasks. Each test has a separate owner/inputs.
  await db.query(
    "UPDATE generation_jobs SET status='failed' WHERE status NOT IN ('succeeded','failed','superseded')",
  );
});
async function fixture() {
  const objects = new Map<string, Buffer>();
  const store: ObjectStorage = {
    put: async (k, b) => {
      objects.set(k, b);
    },
    get: async (k) => {
      const b = objects.get(k);
      if (!b) throw new Error('missing object');
      return b;
    },
    delete: async (k) => {
      objects.delete(k);
    },
  };
  const assets = new AssetService(db, store, c),
    jobs = new JobService(db, assets, c),
    owner = id();
  await db.query('INSERT INTO users(id,wechat_open_id) VALUES($1,$2)', [owner, 'review-' + owner]);
  const raw = await assets.save(owner, 'source_raw', photo);
  const normalized = await assets.save(owner, 'source_normalized', photo, raw);
  const create = () =>
    jobs.create(owner, id(), {
      sourceAssetId: raw,
      styleId: 'watercolor',
      compositionRatio: '3:4',
      preferredExportVariant: 'composite',
    });
  return { assets, jobs, owner, raw, normalized, store, objects, create };
}

describe('backend audit: paid-call recovery and ownership of leases', () => {
  it('R1: manual retry of a failed download should reuse the unexpired provider result', async () => {
    const f = await fixture();
    let calls = 0,
      downloadingFails = true;
    const worker = new Worker(db, f.assets, {
      generate: async () => {
        calls++;
        return { imageUrl: 'https://review.invalid/existing.jpg' };
      },
      download: async () => {
        if (downloadingFails)
          throw new ProviderError('PROVIDER_DOWNLOAD', 'temporary download failure', false, true);
        return photo;
      },
    });
    const j = await f.create();
    for (let n = 0; n < 3; n++) {
      await worker.tick();
      await db.query('UPDATE generation_jobs SET available_at=now() WHERE id=$1', [j.id]);
    }
    expect((await f.jobs.get(f.owner, j.id)).status).toBe('failed');
    expect(calls).toBe(1);
    const originalAttempt = (await f.jobs.get(f.owner, j.id)).current_attempt_id;
    f.jobs.c = { ...c, generationEnabled: false };
    const retry = await f.jobs.create(f.owner, id(), {}, { parentId: j.id });
    expect(retry.resume_stage).toBe('persisting');
    expect(retry.current_attempt_id).not.toBe(originalAttempt);
    downloadingFails = false;
    await worker.tick();
    expect((await f.jobs.get(f.owner, retry.id)).status).toBe('succeeded');
    expect(calls, 'already paid for generation; only downloading should be retried').toBe(1);
    const recovery = (
      await db.query('SELECT * FROM generation_attempts WHERE id=$1', [retry.current_attempt_id])
    ).rows[0];
    expect(recovery.generation_requested).toBe(false);
    expect(recovery.recovered_from_attempt_id).toBe(originalAttempt);
    expect(
      (
        await db.query('SELECT result_locator_encrypted FROM generation_attempts WHERE id=$1', [
          originalAttempt,
        ])
      ).rows[0].result_locator_encrypted,
    ).toBeTruthy();
  });
  it('R2: a durable received response should resume downloading after a worker crash', async () => {
    const f = await fixture(),
      j = await f.create(),
      attempt = id();
    await db.query(
      "INSERT INTO generation_attempts(id,job_id,sequence,state,result_locator_encrypted,result_expires_at) VALUES($1,$2,1,'received',$3,now()+interval '20 hours')",
      [attempt, j.id, encryptLocator('https://review.invalid/existing.jpg', c.encryptionSecret)],
    );
    await db.query(
      "UPDATE generation_jobs SET status='generating',resume_stage='generating',current_attempt_id=$2,lease_until=now()-interval '1 minute' WHERE id=$1",
      [j.id, attempt],
    );
    let generated = 0,
      downloaded = 0;
    const worker = new Worker(db, f.assets, {
      generate: async () => {
        generated++;
        throw new Error('must not regenerate');
      },
      download: async () => {
        downloaded++;
        return photo;
      },
    });
    await worker.maintenance();
    const actual = await f.jobs.get(f.owner, j.id);
    expect({ status: actual.status, resume: actual.resume_stage }).toEqual({
      status: 'queued',
      resume: 'persisting',
    });
    await worker.tick();
    expect((await f.jobs.get(f.owner, j.id)).status).toBe('succeeded');
    expect([generated, downloaded]).toEqual([0, 1]);
  });
  it('R3: a stale upload validator must not reject an asset accepted by its successor', async () => {
    const f = await fixture(),
      upload = id(),
      gate = defer<Buffer>(),
      started = defer();
    await db.query(
      "INSERT INTO uploads(id,owner_id,asset_id,ticket_hash,expires_at,max_bytes,expected_mime_type,state) VALUES($1,$2,$3,'test',now()+interval '1 hour',10000000,'image/jpeg','validating')",
      [upload, f.owner, f.raw],
    );
    await db.query("UPDATE assets SET state='validating' WHERE id=$1", [f.raw]);
    const oldStore = {
      ...f.store,
      get: async () => {
        started.resolve(null);
        return gate.promise;
      },
    };
    const old = new Worker(db, new AssetService(db, oldStore, c));
    const current = new Worker(db, f.assets);
    const oldRun = old.validateUploads();
    await started.promise;
    await db.query("UPDATE uploads SET lease_until=now()-interval '1 minute' WHERE id=$1", [upload]);
    await current.validateUploads();
    expect((await f.assets.get(f.raw)).state).toBe('ready');
    gate.reject(new Error('old storage request failed'));
    await oldRun;
    const u = (await db.query('SELECT state FROM uploads WHERE id=$1', [upload])).rows[0];
    expect({ upload: u.state, asset: (await f.assets.get(f.raw)).state }).toEqual({
      upload: 'ready',
      asset: 'ready',
    });
  });
  it('R4: cleanup claimed first prevents a new task from referencing the photo', async () => {
    const f = await fixture();
    await db.query("UPDATE assets SET created_at=now()-interval '25 hours' WHERE id=ANY($1::uuid[])", [
      [f.raw, f.normalized],
    ]);
    const selected = defer(),
      release = defer(),
      originalDelete = f.store.delete;
    const key = (await f.assets.get(f.normalized)).object_key;
    f.store.delete = async (k) => {
      if (k === key) {
        selected.resolve(null);
        await release.promise;
      }
      await originalDelete(k);
    };
    const worker = new Worker(db, f.assets),
      cleaning = worker.cleanup();
    await selected.promise;
    try {
      await expect(f.create()).rejects.toMatchObject({ code: 'ASSET_NOT_READY' });
      expect(
        (await db.query('SELECT count(*)::integer AS n FROM generation_jobs WHERE owner_id=$1', [f.owner]))
          .rows[0].n,
      ).toBe(0);
    } finally {
      release.resolve(null);
      await cleaning;
    }
    expect((await db.query('SELECT state FROM assets WHERE id=$1', [f.normalized])).rows[0].state).toBe(
      'deleted',
    );
  });
  it('R5: readiness must notice a missing validator even when image generation is disabled', async () => {
    await db.query('DELETE FROM worker_heartbeats');
    const f = await fixture();
    const { app } = await createApp({ ...c, generationEnabled: false, embeddedWorker: false }, db, f.store);
    try {
      expect((await app.inject({ url: '/health/ready' })).statusCode).toBe(503);
      await new Worker(db, f.assets).maintenance();
      const ready = await app.inject({ url: '/health/ready' });
      expect(ready.statusCode).toBe(200);
      expect(ready.json()).toMatchObject({ uploadProcessingReady: true, generationProcessingReady: false });
    } finally {
      await app.close();
    }
  });
  it('R6: production must reject the public sample signing and encryption secrets', () => {
    expect(() =>
      loadConfig({
        env: 'production',
        devAuth: false,
        databaseUrl: 'postgres://example',
        storageDriver: 's3',
        embeddedWorker: false,
        generationEnabled: false,
        signingSecret: 'replace-with-at-least-32-random-characters',
        encryptionSecret: 'replace-with-at-least-32-random-characters',
      }),
    ).toThrow();
  });
  it('R4: a stale cleanup candidate is rechecked after a task establishes its reference', async () => {
    const f = await fixture();
    await db.query("UPDATE assets SET created_at=now()-interval '25 hours' WHERE id=ANY($1::uuid[])", [
      [f.raw, f.normalized],
    ]);
    const selected = defer(),
      release = defer();
    const observed = {
      ...db,
      query: (async (sql: string, params?: unknown[]) => {
        const result = await db.query(sql, params);
        if (sql.startsWith('SELECT a.* FROM assets a WHERE')) {
          selected.resolve(null);
          await release.promise;
        }
        return result;
      }) as Database['query'],
    };
    const cleaning = new Worker(observed, f.assets).cleanup();
    await selected.promise;
    try {
      await f.create();
    } finally {
      release.resolve(null);
    }
    await cleaning;
    expect((await f.assets.get(f.normalized)).state).toBe('ready');
    expect(f.objects.has((await f.assets.get(f.normalized)).object_key)).toBe(true);
  });
  it('R4: a failed object deletion remains unavailable and can be retried safely', async () => {
    const f = await fixture();
    await db.query("UPDATE assets SET created_at=now()-interval '25 hours' WHERE id=$1", [f.normalized]);
    const originalDelete = f.store.delete;
    f.store.delete = async () => {
      throw new Error('temporary storage outage');
    };
    const worker = new Worker(db, f.assets);
    await worker.cleanup();
    await expect(f.create()).rejects.toMatchObject({ code: 'ASSET_NOT_READY' });
    f.store.delete = originalDelete;
    await expect(f.assets.save(f.owner, 'source_reference', photo, f.normalized)).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
    });
    await db.query("UPDATE assets SET cleanup_lease_until=now()-interval '1 second' WHERE id=$1", [f.normalized]);
    await worker.cleanup();
    expect((await db.query('SELECT state FROM assets WHERE id=$1', [f.normalized])).rows[0].state).toBe(
      'deleted',
    );
  });
  it('R4: two cleanup workers cannot simultaneously claim the same asset', async () => {
    const f = await fixture();
    await db.query("UPDATE assets SET created_at=now()-interval '25 hours' WHERE id=$1", [f.normalized]);
    const gate = defer(),
      started = defer(),
      originalDelete = f.store.delete;
    let deletes = 0;
    f.store.delete = async (k) => {
      deletes++;
      started.resolve(null);
      await gate.promise;
      await originalDelete(k);
    };
    const first = new Worker(db, f.assets).cleanup();
    await started.promise;
    try {
      await new Worker(db, f.assets).cleanup();
      expect(deletes).toBe(1);
    } finally {
      gate.resolve(null);
      await first;
    }
  });
  it.each(['expired', 'sending', 'missing', 'auth'])(
    'R2: recovery of %s data must never blindly call generation',
    async (scenario) => {
      const f = await fixture(),
        j = await f.create(),
        attempt = id();
      let generates = 0;
      await db.query(
        "INSERT INTO generation_attempts(id,job_id,sequence,state,result_locator_encrypted,result_expires_at,status_code) VALUES($1,$2,1,$3,$4,now()-interval '1 minute',$5)",
        [
          attempt,
          j.id,
          scenario === 'sending' ? 'sending' : scenario === 'auth' ? 'failed' : 'received',
          scenario === 'expired'
            ? encryptLocator('https://review.invalid/result.jpg', c.encryptionSecret)
            : null,
          scenario === 'auth' ? 'PROVIDER_AUTH' : null,
        ],
      );
      await db.query(
        "UPDATE generation_jobs SET status=$2,current_attempt_id=$3,lease_until=now()-interval '1 minute' WHERE id=$1",
        [j.id, scenario === 'missing' ? 'persisting' : 'generating', attempt],
      );
      const worker = new Worker(db, f.assets, {
        generate: async () => {
          generates++;
          throw new Error('unexpected generation');
        },
        download: async () => photo,
      });
      await worker.maintenance();
      await worker.tick();
      expect((await f.jobs.get(f.owner, j.id)).status).toBe(
        scenario === 'sending' ? 'outcome_unknown' : 'failed',
      );
      expect(generates).toBe(0);
    },
  );
  it('R6: production accepts explicitly configured random secrets', () => {
    expect(() =>
      loadConfig({
        env: 'production',
        devAuth: false,
        baseUrl: 'https://api.example.invalid',
        wechatAppId: 'test-app',
        wechatSecret: 'test-secret',
        s3Key: 'test-key',
        s3Secret: 'test-storage-secret',
        databaseUrl: 'postgres://example',
        storageDriver: 's3',
        embeddedWorker: false,
        generationEnabled: false,
        signingSecret: '3c71924ba06784d85031c1a35e926bbfb093586a4f32c8d172eee689042ef605',
        encryptionSecret: '21d267a765c89b0b76a191509439ec15a1cd50d8987f658437e2642a379c5068',
      }),
    ).not.toThrow();
  });
  it('R2: a persisted provider image resumes composition without generating or downloading', async () => {
    const f = await fixture(),
      j = await f.create(),
      attempt = id();
    const result = await f.assets.save(f.owner, 'provider_raw', photo);
    await db.query(
      "INSERT INTO generation_attempts(id,job_id,sequence,state,result_asset_id) VALUES($1,$2,1,'persisted',$3)",
      [attempt, j.id, result],
    );
    await db.query(
      "UPDATE generation_jobs SET status='persisting',current_attempt_id=$2,lease_until=now()-interval '1 minute' WHERE id=$1",
      [j.id, attempt],
    );
    let calls = 0;
    const worker = new Worker(db, f.assets, {
      generate: async () => {
        calls++;
        throw new Error('unexpected generation');
      },
      download: async () => {
        calls++;
        throw new Error('unexpected download');
      },
    });
    await worker.maintenance();
    expect((await f.jobs.get(f.owner, j.id)).resume_stage).toBe('composing');
    await worker.tick();
    expect((await f.jobs.get(f.owner, j.id)).status).toBe('succeeded');
    expect(calls).toBe(0);
  });
  it('database upgrades are idempotent and preserve existing task and asset records', async () => {
    const f = await fixture(),
      j = await f.create();
    await migrate(db);
    await migrate(db);
    expect((await f.jobs.get(f.owner, j.id)).source_asset_id).toBe(f.raw);
    expect((await f.assets.get(f.normalized)).state).toBe('ready');
    expect(
      (await db.query("SELECT name FROM schema_migrations WHERE name='002_recovery_and_cleanup.sql'")).rows,
    ).toHaveLength(1);
  });
  it('an upload that expires while storage is pending cannot resurrect the expired asset', async () => {
    const f = await fixture(),
      token = secret(),
      started = defer(),
      release = defer();
    await db.query(
      "INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')",
      [hash(token), f.owner],
    );
    const { app } = await createApp(c, db, f.store);
    const headers = { authorization: 'Bearer ' + token };
    const ticket = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/uploads',
        headers,
        payload: { filename: 'photo.jpg', mimeType: 'image/jpeg', byteSize: photo.length },
      })
    ).json().data;
    const originalPut = f.store.put;
    f.store.put = async (key, data, mime) => {
      started.resolve(null);
      await release.promise;
      await originalPut(key, data, mime);
    };
    const boundary = 'regression';
    const uploading = app.inject({
      method: 'POST',
      url: `/api/v1/uploads/${ticket.id}/file`,
      headers: {
        ...headers,
        'x-upload-ticket': ticket.ticket,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload: Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="photo.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`,
        ),
        photo,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]),
    });
    await started.promise;
    try {
      await db.query("UPDATE uploads SET expires_at=now()-interval '1 minute' WHERE id=$1", [ticket.id]);
      await new Worker(db, f.assets).maintenance();
      release.resolve(null);
      expect((await uploading).statusCode).toBe(409);
      expect((await db.query('SELECT state FROM uploads WHERE id=$1', [ticket.id])).rows[0].state).toBe(
        'expired',
      );
      expect((await f.assets.get(ticket.assetId)).state).toBe('expired');
    } finally {
      release.resolve(null);
      await uploading;
      await app.close();
    }
  });
});

class ClientError extends Error {
  constructor(
    public code: string,
    message = code,
  ) {
    super(message);
  }
}
async function pageHarness(
  name: string,
  request: any,
  initialDraft: any = {},
  options: { cache?: Map<string, any>; upload?: () => Promise<any> } = {},
) {
  let page: any,
    counter = 0;
  const saved: any = {
    styleId: 'watercolor',
    preferredExportVariant: 'composite',
    compositionRatio: '3:4',
    ...initialDraft,
  };
  const cache = options.cache || new Map<string, any>();
  const wx: any = {
    getStorageSync: (key: string) => cache.get(key) || '',
    setStorageSync: (key: string, value: any) => {
      cache.set(key, structuredClone(value));
    },
    removeStorageSync: (key: string) => {
      cache.delete(key);
    },
    showToast: () => {},
    navigateTo: () => {},
    navigateBack: () => {},
    redirectTo: () => {},
    chooseMedia: (o: any) => o.success({ tempFiles: [{ tempFilePath: 'B-local.jpg', size: 1024 }] }),
    getImageInfo: (o: any) => o.success({ type: 'jpeg', width: 400, height: 300 }),
  };
  const modules: any = {
    '../../../../../packages/contracts/src/index': { STYLE_COPY },
    '../../stores/state': {
      viewport: () => ({ frameStyle: '', frameClass: '', viewHeight: 680, groupPageSize: 2, datePageSize: 9 }),
      watchViewport() {}, unwatchViewport() {},
      privacyHandlers: { agreePrivacy() {}, declinePrivacy() {} },
      draft: () => ({ ...saved }),
      saveDraft: (p: any) => Object.assign(saved, p),
      preferences: () => ({ photoConsent: true, reduceMotion: false }),
      savePreferences: () => {},
      newKey: () => 'review-key-' + ++counter,
      toast: () => {},
    },
    '../../services/client': { request, ApiClientError: ClientError },
    '../../services/upload': {
      uploadPhoto: options.upload || (async () => ({ id: 'source-B', previewUrl: 'B-ready.jpg' })),
    },
    '../../services/export': { exportImage: async () => {} },
  };
  const code = ts.transpileModule(await readFile(`apps/miniprogram/src/pages/${name}/index.ts`, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  runInNewContext(code, {
    exports: {},
    require: (p: string) => {
      if (!(p in modules)) throw new Error(p);
      return modules[p];
    },
    Page: (p: any) => {
      page = p;
    },
    wx,
    console,
    setTimeout,
    clearTimeout,
    Date,
    Math,
  });
  page.data = structuredClone(page.data);
  page.setData = (patch: any, cb?: any) => {
    Object.assign(page.data, patch);
    cb?.();
  };
  return { page, saved, wx, cache };
}

describe('mini-program audit: asynchronous page transitions', () => {
  it('R7: a late refresh for photo A must not overwrite newly uploaded photo B', async () => {
    const waiting = defer(),
      entered = defer();
    const h = await pageHarness(
      'create',
      async (path: string) => {
        if (path === '/api/v1/styles') return { generationEnabled: true, notice: '' };
        if (path.endsWith('source-A')) {
          entered.resolve(null);
          return waiting.promise;
        }
        return null;
      },
      { sourceAssetId: 'source-A', previewUrl: 'A-old.jpg' },
    );
    const showing = h.page.onShow();
    await entered.promise;
    await h.page.choose();
    expect(h.saved.sourceAssetId).toBe('source-B');
    waiting.resolve({ id: 'source-A', state: 'ready', previewUrl: 'A-refreshed.jpg' });
    await showing;
    expect({ selected: h.saved.sourceAssetId, visible: h.page.data.preview }).toEqual({
      selected: 'source-B',
      visible: 'B-ready.jpg',
    });
  });
  it('R8: image reload ignores an old page request and restores a work on the second page', async () => {
    const old = defer();
    const works = (start: number, length = 20) =>
      Array.from({ length }, (_, i) => ({ id: 'work-' + (start + i) }));
    const h = await pageHarness('album', async (path: string) => {
      if (path.includes('cursor=old')) return old.promise;
      if (path.includes('cursor=page2')) return { works: works(20), nextCursor: '' };
      return { works: works(0), total: 45, nextCursor: 'page2', dateLabel: '10月13日', weekdayLabel: '周二' };
    });
    h.page.data.date = '2026-10-13';
    h.page.data.timeZone = 'UTC';
    h.page.setData({
      works: works(0, 40),
      active: { id: 'work-30' },
      index: 30,
      total: 45,
      nextCursor: 'old',
    });
    let loops = 0;
    const original = h.page.loadMore.bind(h.page);
    h.page.loadMore = () => {
      if (++loops > 12) throw new Error('AUDIT_SPIN_GUARD');
      return original();
    };
    const previous = h.page.loadMore();
    try {
      await h.page.load('work-30');
      expect(h.page.data.error).toBe('');
      expect(h.page.data.active.id).toBe('work-30');
      expect(h.page.data.index).toBe(30);
      expect(loops).toBe(2);
    } finally {
      old.resolve({ works: works(40, 5), nextCursor: '' });
      await previous;
    }
    expect(h.page.data.works).toHaveLength(40);
    expect(h.page.data.paging).toBe(false);
  });
  it('R9: replaying a regenerate after an error reuses the identical painting-only request', async () => {
    const sent: any[] = [];
    const h = await pageHarness('result', async (path: string, method: string, body: any, key: string) => {
      sent.push({ body, key });
      throw new Error('NETWORK_ERROR');
    });
    h.page.data.workId = 'work-A';
    await h.page.regenerate();
    expect(h.page.toggle).toBeUndefined();
    await h.page.regenerate();
    expect(sent[0].body).toEqual({ preferredExportVariant: 'painting' });
    // It is safe to replay the identical request or establish a different intent after recovery;
    // sending different bodies with one idempotency key is always a conflict.
    expect(sent[1]).toEqual(sent[0]);
  });
  it('R10: a date picker must ignore an old month response arriving after the new one', async () => {
    const old = defer();
    const h = await pageHarness('album', async (path: string) =>
      path.includes('2026-09') ? old.promise : { groups: [{ dateKey: '2026-10-13' }] },
    );
    h.page.data.timeZone = 'UTC';
    h.page.data.month = '2026-09';
    const first = h.page.loadDates();
    h.page.data.month = '2026-10';
    await h.page.loadDates();
    old.resolve({ groups: [{ dateKey: '2026-09-01' }] });
    await first;
    expect(h.page.data.availableDates[0].dateKey.slice(0, 7)).toBe(h.page.data.month);
  });
  it('R8: simultaneous pagination waits share one request', async () => {
    const gate = defer();
    let calls = 0;
    const h = await pageHarness('album', async () => {
      calls++;
      return gate.promise;
    });
    h.page.data.nextCursor = 'next';
    h.page.data.works = [];
    const a = h.page.loadMore(),
      b = h.page.loadMore();
    expect(a).toBe(b);
    expect(calls).toBe(1);
    gate.resolve({ works: [{ id: 'work-A' }], nextCursor: '' });
    await Promise.all([a, b]);
    expect(h.page.data.works).toHaveLength(1);
  });
  it('R8: a cursor that does not advance produces a recoverable error', async () => {
    const h = await pageHarness('album', async (path: string) =>
      path.includes('cursor=')
        ? { works: [], nextCursor: 'stuck' }
        : { works: [{ id: 'work-A' }], total: 2, nextCursor: 'stuck' },
    );
    await h.page.load('work-B');
    expect(h.page.data.error).toContain('暂未整理完成');
    expect(h.page.data.loading).toBe(false);
  });
  it('R9: a pending regeneration retains its request snapshot across page recreation', async () => {
    const sent: any[] = [],
      request = async (_: string, method: string, body: any, key: string) => {
        sent.push({ body, key });
        throw new Error('NETWORK_ERROR');
      };
    const first = await pageHarness('result', request);
    first.page.data.workId = 'work-A';
    await first.page.regenerate();
    const second = await pageHarness('result', request, {}, { cache: first.cache });
    second.page.data.workId = 'work-A';
    second.page.data.variant = 'painting';
    await second.page.regenerate();
    expect(sent[1]).toEqual(sent[0]);
  });
  it('R7: returning to the foreground during an upload preserves the new photo and busy state', async () => {
    const uploading = defer(),
      started = defer();
    const h = await pageHarness(
      'create',
      async (path: string) =>
        path === '/api/v1/styles' ? { generationEnabled: true } : { state: 'ready', previewUrl: 'A-old.jpg' },
      { sourceAssetId: 'source-A', previewUrl: 'A-old.jpg' },
      {
        upload: async () => {
          started.resolve(null);
          return uploading.promise;
        },
      },
    );
    await h.page.onShow();
    const choosing = h.page.choose();
    await started.promise;
    h.page.onHide();
    await h.page.onShow();
    expect(h.page.data.state).toBe('uploading');
    expect(h.page.data.preview).toBe('B-local.jpg');
    uploading.resolve({ id: 'source-B', previewUrl: 'B-ready.jpg' });
    await choosing;
    expect(h.page.data.state).toBe('ready');
    expect(h.saved.sourceAssetId).toBe('source-B');
  });
  it('a cancelled swipe restores the card without changing the selected work', async () => {
    const h = await pageHarness('album', async () => ({}));
    h.page.data.total = 2;
    h.page.data.active = { id: 'work-A' };
    h.page.touchStart({ touches: [{ clientX: 100, clientY: 100 }] });
    h.page.touchMove({ touches: [{ clientX: 20, clientY: 100 }] });
    h.page.touchCancel();
    expect(h.page.data.deckX).toBe(0);
    expect(h.page.data.dragging).toBe(false);
    expect(h.page.data.active.id).toBe('work-A');
  });
  it('a turn onto a work that cannot be fetched returns to the work that was showing', async () => {
    const h = await pageHarness('album', async () => {
      throw new Error('NETWORK_ERROR');
    });
    h.page.data.works = [{ id: 'work-A' }, { id: 'work-B' }];
    h.page.data.total = 3;
    h.page.data.nextCursor = 'more';
    h.page.activate(0);
    // Turning back from the first work wraps onto the third, which is still on the next page.
    await h.page.previous();
    expect(h.page.data.index).toBe(0);
    expect(h.page.data.active.id).toBe('work-A');
    expect(h.page.data.waiting).toBe(false);
  });
  it('a turn onto the next page shows a placeholder and fills the work in when the page arrives', async () => {
    const gate = defer();
    const h = await pageHarness('album', async () => gate.promise);
    h.page.data.works = [
      { id: 'work-A', compositeUrl: 'A.jpg' },
      { id: 'work-B', compositeUrl: 'B.jpg' },
    ];
    h.page.data.total = 3;
    h.page.data.nextCursor = 'more';
    h.page.activate(0);
    const front = () => h.page.data.cards.find((c: any) => c.role === 'front');
    expect(h.page.data.cards.find((c: any) => c.side === 'prev').ready).toBe(false);
    const landing = h.page.previous();
    expect(h.page.data.waiting).toBe(true);
    expect(h.page.data.index).toBe(2);
    expect(front().ready).toBe(false);
    gate.resolve({ works: [{ id: 'work-C', compositeUrl: 'C.jpg' }], nextCursor: '' });
    await landing;
    expect(h.page.data.active.id).toBe('work-C');
    expect(h.page.data.waiting).toBe(false);
    expect(front().url).toBe('C.jpg');
  });
});
