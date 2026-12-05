import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { database, migrate, type Database } from '../packages/runtime/src/database.js';
import { loadConfig } from '../packages/runtime/src/config.js';
import { LocalStorage } from '../packages/storage/src/index.js';
import { createApp } from '../apps/api/src/app.js';
import { Worker } from '../apps/worker/src/processor.js';
import { ProviderError, type ImageProvider } from '../packages/providers/src/core.js';
import { nearestSize } from '../packages/providers/src/seedream/index.js';
import { normalizePhoto, compose, finishPainting } from '../packages/image-pipeline/src/index.js';
import { id } from '../packages/domain/src/index.js';
let db: Database,
  ctx: Awaited<ReturnType<typeof createApp>>,
  worker: Worker,
  folder: string,
  token: string,
  other: string,
  source: string,
  photo: Buffer,
  workId: string,
  calls = 0;
let behavior: 'success' | 'unknown' = 'success';
const fixtureProvider: ImageProvider = {
  generate: async () => {
    calls++;
    if (behavior === 'unknown') throw new ProviderError('PROVIDER_OUTCOME_UNKNOWN', '结果未确认', true);
    return { imageUrl: 'https://fixture.invalid/painting.jpg', providerRequestId: 'test-request' };
  },
  download: async () =>
    sharp({ create: { width: 900, height: 600, channels: 3, background: '#7796C0' } })
      .jpeg()
      .toBuffer(),
};
async function call(method: any, url: string, payload?: any, key?: string, session = token) {
  return ctx.app.inject({
    method,
    url,
    payload,
    headers: {
      ...(session ? { authorization: 'Bearer ' + session } : {}),
      ...(key ? { 'idempotency-key': key } : {}),
    },
  });
}
async function job(key = id()) {
  const r = await call(
    'POST',
    '/api/v1/generations',
    // Current clients send only the photo and style; older replays with form fields are still accepted.
    { sourceAssetId: source, styleId: 'watercolor' },
    key,
  );
  expect(r.statusCode).toBe(202);
  return r.json().data;
}
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'lumisense-'));
  const c = loadConfig({
    env: 'test',
    localDbPath: 'memory',
    localStoragePath: folder,
    arkKey: 'test-only-injected-provider',
    generationEnabled: true,
  });
  db = await database(c);
  await migrate(db);
  ctx = await createApp(c, db, new LocalStorage(folder));
  worker = new Worker(db, ctx.assets, fixtureProvider);
  photo = await sharp({ create: { width: 900, height: 600, channels: 3, background: '#D4B969' } })
    .jpeg()
    .toBuffer();
  token = (await call('POST', '/api/v1/auth/dev', { deviceId: 'test-device-owner' }, undefined, '')).json()
    .data.token;
  other = (await call('POST', '/api/v1/auth/dev', { deviceId: 'test-device-other' }, undefined, '')).json()
    .data.token;
});
afterAll(async () => {
  await ctx?.app.close();
  await db?.close();
  await rm(folder, { recursive: true, force: true });
});
describe('persistent application pipeline', () => {
  it('requires sessions for personal data', async () =>
    expect((await call('GET', '/api/v1/generations', undefined, undefined, '')).statusCode).toBe(401));
  it('uploads privately, validates and produces a normalized asset', async () => {
    const ticket = (
      await call('POST', '/api/v1/uploads', {
        filename: 'photo.jpg',
        mimeType: 'image/jpeg',
        byteSize: photo.length,
      })
    ).json().data;
    source = ticket.assetId;
    const boundary = 'lumitest';
    const payload = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="photo.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`,
      ),
      photo,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const r = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/uploads/${ticket.id}/file`,
      payload,
      headers: {
        authorization: 'Bearer ' + token,
        'x-upload-ticket': ticket.ticket,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
    });
    expect(r.statusCode).toBe(202);
    await worker.validateUploads();
    expect((await call('GET', '/api/v1/uploads/' + ticket.id)).json().data.state).toBe('ready');
    expect((await call('GET', '/api/v1/assets/' + source)).json().data.previewUrl).toContain('/files/');
  });
  it('does not allow a second user to read an asset', async () =>
    expect((await call('GET', '/api/v1/assets/' + source, undefined, undefined, other)).statusCode).toBe(
      404,
    ));
  it('replays a timed-out creation safely and rejects altered parameters', async () => {
    const key = id(),
      j = await job(key),
      repeat = await job(key);
    expect(repeat.id).toBe(j.id);
    const conflict = await call(
      'POST',
      '/api/v1/generations',
      {
        sourceAssetId: source,
        styleId: 'lineart',
        compositionRatio: '3:4',
        preferredExportVariant: 'composite',
      },
      key,
    );
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().error.code).toBe('IDEMPOTENCY_CONFLICT');
    expect(
      (
        await call(
          'POST',
          '/api/v1/generations',
          {
            sourceAssetId: source,
            styleId: 'watercolor',
            compositionRatio: '3:4',
            preferredExportVariant: 'composite',
          },
          id(),
        )
      ).json().error.code,
    ).toBe('ACTIVE_JOB_EXISTS');
    await worker.tick();
    const final = (await call('GET', '/api/v1/generations/' + j.id)).json().data;
    expect(final.status).toBe('succeeded');
    workId = final.workId;
    expect(calls).toBe(1);
    // A response can be lost until after the work has finished and the service is disabled.
    // Replaying its stored key must still recover that work without a new paid call.
    ctx.jobs.c.generationEnabled = false;
    try {
      const completedReplay = await job(key);
      expect(completedReplay.id).toBe(j.id);
      expect(completedReplay.workId).toBe(workId);
      await worker.tick();
      expect(calls).toBe(1);
    } finally {
      ctx.jobs.c.generationEnabled = true;
    }
  });
  it('publishes a work automatically and groups it by the viewing timezone', async () => {
    const r = await call(
      'GET',
      '/api/v1/works/groups?month=' + new Date().toISOString().slice(0, 7) + '&timeZone=UTC',
    );
    expect(r.statusCode).toBe(200);
    const groups = r.json().data.groups;
    expect(groups[0].count).toBe(1);
    expect(groups[0].coverWork.id).toBe(workId);
    expect(groups[0].relativeLabel).toBe('今天');
  });
  it('exports the painting only, at the photo ratio, and signs access', async () => {
    const config = (await db.query('SELECT generation_config FROM generation_jobs ORDER BY requested_at LIMIT 1'))
      .rows[0].generation_config;
    expect(config).toMatchObject({ provider: 'seedream', size: '2496x1664' });
    const p = (await call('POST', `/api/v1/works/${workId}/export`, { variant: 'painting' })).json().data;
    expect([p.width, p.height]).toEqual([900, 600]);
    const image = await call('GET', new URL(p.url).pathname, undefined, undefined, '');
    expect(image.statusCode).toBe(200);
    expect((await sharp(image.rawPayload).metadata()).width).toBe(900);
    // Older clients asking for the composite now receive the same painting.
    const e = (await call('POST', `/api/v1/works/${workId}/export`, { variant: 'composite' })).json().data;
    expect([e.width, e.height]).toEqual([900, 600]);
    expect(
      (await call('POST', `/api/v1/works/${workId}/export`, { variant: 'composite' }, undefined, other))
        .statusCode,
    ).toBe(404);
    expect((await call('GET', new URL(e.url).pathname + 'bad', undefined, undefined, '')).statusCode).toBe(
      403,
    );
  });
  it('regenerates with the original immutable configuration without replacing the work', async () => {
    const r = await call(
      'POST',
      `/api/v1/works/${workId}/regenerate`,
      { preferredExportVariant: 'painting' },
      id(),
    );
    expect(r.statusCode).toBe(202);
    await worker.tick();
    const original = await call('GET', '/api/v1/works/' + workId);
    expect(original.statusCode).toBe(200);
    expect((await db.query('SELECT count(*)::integer AS count FROM works')).rows[0].count).toBe(2);
  });
  it('invalidates a paging cursor when the library changes', async () => {
    const day = new Date().toISOString().slice(0, 10);
    const first = (await call('GET', `/api/v1/works?date=${day}&timeZone=UTC&limit=1`)).json().data;
    expect(first.total).toBe(2);
    expect(first.nextCursor).toBeTruthy();
    await call('DELETE', '/api/v1/works/' + workId);
    const next = await call(
      'GET',
      `/api/v1/works?date=${day}&timeZone=UTC&limit=1&cursor=${encodeURIComponent(first.nextCursor)}`,
    );
    expect(next.statusCode).toBe(409);
    expect(next.json().error.code).toBe('LIBRARY_CHANGED');
  });
  it('does not retry an ambiguous supplier timeout; explicit retry supersedes the old job', async () => {
    behavior = 'unknown';
    const j = await job();
    await worker.tick();
    expect((await call('GET', '/api/v1/generations/' + j.id)).json().data.status).toBe('outcome_unknown');
    const denied = await call('POST', `/api/v1/generations/${j.id}/retry`, {}, id());
    expect(denied.json().error.code).toBe('UNKNOWN_ACK_REQUIRED');
    const before = calls;
    await worker.tick();
    expect(calls).toBe(before);
    behavior = 'success';
    const r = await call(
      'POST',
      `/api/v1/generations/${j.id}/retry`,
      { acknowledgeUnknownOutcome: true },
      id(),
    );
    expect(r.statusCode).toBe(202);
    expect((await call('GET', '/api/v1/generations/' + j.id)).json().data.status).toBe('superseded');
    await worker.tick();
    expect((await call('GET', '/api/v1/generations/' + r.json().data.id)).json().data.status).toBe(
      'succeeded',
    );
  });
  it('recovers a crashed supplier request conservatively', async () => {
    const j = await job();
    await db.query(
      "UPDATE generation_jobs SET status='generating',lease_until=now()-interval '1 minute' WHERE id=$1",
      [j.id],
    );
    await worker.maintenance();
    expect((await call('GET', '/api/v1/generations/' + j.id)).json().data.status).toBe('outcome_unknown');
  });
});
describe('image safety and deterministic layout', () => {
  it('rejects an invalid or tiny image', async () => {
    await expect(normalizePhoto(Buffer.from('not an image'))).rejects.toThrow();
    const tiny = await sharp({ create: { width: 10, height: 10, channels: 3, background: 'red' } })
      .png()
      .toBuffer();
    await expect(normalizePhoto(tiny)).rejects.toThrow(/分辨率/);
  });
  it('preserves a portrait photograph in a contain slot and creates distinct exports', async () => {
    const portrait = await sharp({ create: { width: 400, height: 800, channels: 3, background: '#FF0000' } })
        .jpeg()
        .toBuffer(),
      blue = await fixtureProvider.download({ imageUrl: '' });
    const r = await compose(portrait, blue);
    const pixels = await sharp(r.composite).raw().toBuffer({ resolveWithObject: true });
    const pixel = (x: number, y: number) => [
      ...pixels.data.subarray((y * pixels.info.width + x) * 3, (y * pixels.info.width + x) * 3 + 3),
    ];
    expect(pixel(768, 500)[0]).toBeGreaterThan(240);
    expect(pixel(768, 1500)[2]).toBeGreaterThan(pixel(768, 1500)[0]);
    expect(pixel(75, 500)[0]).toBeGreaterThan(230);
    expect(r.composite.equals(r.painting)).toBe(false);
  });
  it('asks for the preset closest to the photo and trims the painting to the exact photo ratio', async () => {
    expect(nearestSize(3000, 4000)).toBe('1728x2304');
    expect(nearestSize(2316, 3088)).toBe('1728x2304');
    expect(nearestSize(1080, 2340)).toBe('1440x2560');
    expect(nearestSize(4000, 3000)).toBe('2304x1728');
    expect(nearestSize(1000, 1000)).toBe('2048x2048');
    expect(nearestSize(2560, 1080)).toBe('3024x1296');
    expect(nearestSize(undefined, null)).toBe('1728x2304');
    const photo = await sharp({ create: { width: 1000, height: 1250, channels: 3, background: '#888' } })
        .jpeg()
        .toBuffer(),
      generated = await sharp({ create: { width: 900, height: 1200, channels: 3, background: '#38f' } })
        .jpeg()
        .toBuffer();
    const r = await finishPainting(photo, generated);
    const m = await sharp(r.painting).metadata();
    expect([m.width, m.height]).toEqual([900, 1125]);
    expect((await sharp(r.thumbnail).metadata()).width).toBe(480);
  });
});
