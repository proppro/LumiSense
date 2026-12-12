import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { createCipheriv, generateKeyPairSync, sign } from 'node:crypto';
import sharp from 'sharp';
import { miniHarness, ClientError } from './helpers/mini.js';
import { database, migrate } from '../packages/runtime/src/database.js';
import { loadConfig } from '../packages/runtime/src/config.js';
import { AssetService } from '../packages/runtime/src/assets.js';
import { CreditService, tradeNo } from '../packages/runtime/src/credits.js';
import { WorkService } from '../apps/api/src/services/works.js';
import { JobService } from '../apps/api/src/services/jobs.js';
import { createApp } from '../apps/api/src/app.js';
import { Worker } from '../apps/worker/src/processor.js';
import { ProviderError } from '../packages/providers/src/core.js';
import { hash, id } from '../packages/domain/src/index.js';

const config = loadConfig({ env: 'test', localDbPath: 'memory', generationEnabled: true, arkKey: 'stub' });
let db: Awaited<ReturnType<typeof database>>;
let photo: Buffer;
beforeAll(async () => {
  db = await database(config);
  await migrate(db);
  photo = await sharp({ create: { width: 300, height: 400, channels: 3, background: '#aaa' } }).jpeg().toBuffer();
});
afterAll(async () => { await db?.close(); });
async function fixture() {
  const owner = id();
  await db.query('INSERT INTO users(id,wechat_open_id) VALUES($1,$2)', [owner, owner]);
  const objects = new Map<string, Buffer>();
  const assets = new AssetService(db, {
    put: async (key, data) => { objects.set(key, data); },
    get: async key => objects.get(key)!,
    delete: async key => { objects.delete(key); },
  }, config);
  const raw = await assets.save(owner, 'source_raw', photo);
  await assets.save(owner, 'source_normalized', photo, raw);
  const jobs = new JobService(db, assets, config);
  const input = { sourceAssetId: raw, styleId: 'watercolor' as const };
  return { owner, assets, jobs, input };
}
const successfulProvider = {
  generate: async () => ({ imageUrl: 'https://provider.invalid/art' }),
  download: async () => photo,
};

it('closing an unknown job is idempotent and frees the active slot', async () => {
  const { owner, assets, jobs, input } = await fixture();
  const job = await jobs.create(owner, id(), input);
  await new Worker(db, assets, {
    ...successfulProvider,
    generate: async () => { throw new ProviderError('PROVIDER_OUTCOME_UNKNOWN', 'stub', true); },
  }).tick();
  expect((await jobs.active(owner))?.status).toBe('outcome_unknown');
  await expect(jobs.abandon(owner, job.id)).resolves.toEqual({ abandoned: true });
  await expect(jobs.abandon(owner, job.id)).resolves.toEqual({ abandoned: true });
  expect(await jobs.recentFailure(owner)).toBeUndefined();
  const replacement = await jobs.create(owner, id(), input);
  await new Worker(db, assets, successfulProvider).tick();
  expect((await jobs.get(owner, replacement.id)).status).toBe('succeeded');
});

it('finds a failed job and fetches a fresh result after upstream expiry', async () => {
  const { owner, assets, jobs, input } = await fixture();
  const job = await jobs.create(owner, id(), input);
  const generate = vi.fn(successfulProvider.generate);
  const worker = new Worker(db, assets, {
    generate,
    download: vi.fn(successfulProvider.download)
      .mockRejectedValueOnce(new ProviderError('PROVIDER_RESULT_EXPIRED', 'expired')),
  });
  await worker.tick();
  expect((await jobs.recentFailure(owner))?.id).toBe(job.id);
  const retry = await jobs.create(owner, id(), {}, { parentId: job.id });
  expect(retry.resume_stage).toBe('preparing');
  await worker.tick();
  expect((await jobs.get(owner, retry.id)).status).toBe('succeeded');
  expect(generate).toHaveBeenCalledTimes(2);
});

it('retains sub-millisecond work ordering and marks a deleted work on its job', async () => {
  const { owner, assets, jobs, input } = await fixture();
  const worker = new Worker(db, assets, successfulProvider);
  const jobIds: string[] = [];
  for (const time of ['12:00:00.123999', '12:00:00.123456']) {
    const job = await jobs.create(owner, id(), input);
    await worker.tick();
    await db.query('UPDATE works SET created_at=$1 WHERE generation_job_id=$2', ['2026-12-01T' + time + 'Z', job.id]);
    jobIds.push(job.id);
  }
  const firstJob = await jobs.get(owner, jobIds[0]);
  const secondJob = await jobs.get(owner, jobIds[1]);
  const works = new WorkService(db, assets);
  const first = await works.album(owner, '2026-12-01', 'UTC', 1);
  const second = await works.album(owner, '2026-12-01', 'UTC', 1, first.nextCursor!);
  expect([first.works[0].id, second.works[0].id]).toEqual([firstJob.work_id, secondJob.work_id]);
  await works.remove(owner, firstJob.work_id);
  expect(await jobs.dto(await jobs.get(owner, firstJob.id))).toMatchObject({ workId: null, workRemoved: true });
});

it('accepts the published red-masthead ratio and omits the image in a poll summary', async () => {
  const { owner, assets, input } = await fixture();
  const token = id();
  await db.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')", [hash(token), owner]);
  const { app } = await createApp(config, db, assets.store);
  try {
    const headers = { authorization: 'Bearer ' + token, 'idempotency-key': id() };
    const created = await app.inject({
      method: 'POST', url: '/api/v1/generations', headers,
      payload: { ...input, styleId: 'red-masthead', compositionRatio: '2:3' },
    });
    expect(created.statusCode).toBe(202);
    const jobId = created.json().data.id;
    const summary = await app.inject({ url: '/api/v1/generations/' + jobId + '?summary=1', headers });
    expect(summary.json().data).toMatchObject({ id: jobId, status: 'queued' });
    expect(summary.json().data.sourceUrl).toBeUndefined();
    // Complete the fixture so the next worker test cannot claim it.
    await db.query("UPDATE generation_jobs SET status='failed' WHERE id=$1", [jobId]);
  } finally { await app.close(); }
});

it('retries a transient upload read failure and cleans later files after one delete fails', async () => {
  const { owner, assets, input } = await fixture();
  const upload = id();
  await db.query("INSERT INTO uploads(id,owner_id,asset_id,ticket_hash,expires_at,max_bytes,expected_mime_type,state) VALUES($1,$2,$3,'fixture',now()+interval '1 hour',10000000,'image/jpeg','validating')", [upload, owner, input.sourceAssetId]);
  await db.query("UPDATE assets SET state='validating' WHERE id=$1", [input.sourceAssetId]);
  const get = assets.store.get;
  assets.store.get = vi.fn(get).mockRejectedValueOnce(new Error('temporary read error'));
  const worker = new Worker(db, assets);
  await worker.validateUploads();
  expect((await db.query('SELECT state,validation_retries FROM uploads WHERE id=$1', [upload])).rows[0]).toEqual({ state: 'validating', validation_retries: 1 });
  await db.query("UPDATE uploads SET lease_until=now()-interval '1 second' WHERE id=$1", [upload]);
  await worker.validateUploads();
  expect((await db.query('SELECT state FROM uploads WHERE id=$1', [upload])).rows[0].state).toBe('ready');
  const oldest = await assets.save(owner, 'thumbnail', photo);
  const later = await assets.save(owner, 'thumbnail', photo);
  await db.query("UPDATE assets SET created_at=now()-interval '3 days' WHERE id=$1", [oldest]);
  await db.query("UPDATE assets SET created_at=now()-interval '2 days' WHERE id=$1", [later]);
  assets.store.delete = vi.fn(assets.store.delete).mockRejectedValueOnce(new Error('permanent delete error'));
  await worker.cleanup();
  expect((await db.query('SELECT state FROM assets WHERE id=$1', [later])).rows[0].state).toBe('deleted');
  expect((await db.query('SELECT state FROM assets WHERE id=$1', [oldest])).rows[0].state).toBe('deleting');
});

it('removes the old active card when the month is empty and keeps library groups on a status error', async () => {
  const album = miniHarness({ page: 'album', request: async () => ({ works: [], total: 0, nextCursor: null }) });
  album.page.data.active = { id: 'deleted', compositeUrl: 'old.jpg' };
  await album.page.load('deleted');
  expect(album.page.data).toMatchObject({ total: 0, active: null, waiting: false });
  const works = miniHarness({ page: 'works', request: async path => {
    if (path.startsWith('/api/v1/works/groups')) return { groups: [{ count: 1, dateKey: '2026-12-01' }] };
    throw new ClientError('NETWORK_ERROR');
  } });
  await works.page.load();
  expect(works.page.data.error).toBe('');
  expect(works.page.data.visibleGroups).toHaveLength(1);
});

it('does not download a source photo for each HTTP LAN poll', async () => {
  let polls = 0;
  const downloadFile = vi.fn();
  const h = miniHarness({
    cache: new Map([['session', { token: 'stub', expiresAt: new Date(Date.now() + 3600000).toISOString() }]]),
    wx: {
      getDeviceInfo: () => ({ platform: 'ios' }),
      request: (o: any) => o.success({ statusCode: 200, data: { data: { id: 'job', sourceUrl: 'http://test.invalid/signed/' + ++polls } } }),
      downloadFile,
    },
  });
  const client = h.load('services/client.ts');
  await client.request('/api/v1/generations/job?summary=1');
  await client.request('/api/v1/generations/job?summary=1');
  expect(downloadFile).not.toHaveBeenCalled();
});

it('keeps an upload ticket after interrupted status polling and resumes it without another upload', async () => {
  vi.useFakeTimers();
  try {
    let offline = true;
    const h = miniHarness({
      cache: new Map([['session', { token: 'stub', expiresAt: new Date(Date.now() + 3600000).toISOString() }]]),
      wx: {
        request: (o: any) => {
          const path = new URL(o.url).pathname;
          if (path === '/api/v1/uploads') {
            o.success({ statusCode: 201, data: { data: { id: 'T', uploadUrl: 'http://test.invalid/upload', ticket: 'ticket' } } });
          } else if (offline) o.fail({});
          else if (path === '/api/v1/uploads/T') o.success({ statusCode: 200, data: { data: { assetId: 'A', state: 'ready' } } });
          else o.success({ statusCode: 200, data: { data: { id: 'A', state: 'ready' } } });
        },
        uploadFile: vi.fn((o: any) => { o.success({ statusCode: 202 }); return { onProgressUpdate() {} }; }),
      },
    });
    const upload = h.load('services/upload.ts');
    const outcome = expect(upload.uploadPhoto('photo.jpg', 1000, 'image/jpeg', () => {})).rejects.toMatchObject({ code: 'UPLOAD_WAITING' });
    await vi.advanceTimersByTimeAsync(4000);
    await outcome;
    expect(h.cache.get('pendingPhotoUpload')).toBe('T');
    offline = false;
    await expect(upload.resumeUpload('T')).resolves.toMatchObject({ id: 'A' });
    expect(h.cache.has('pendingPhotoUpload')).toBe(false);
    expect(h.wx.uploadFile).toHaveBeenCalledTimes(1);
  } finally { vi.useRealTimers(); }
});

it('reconciles and refunds WeChat orders once using signed supplier data', async () => {
  const { owner, assets } = await fixture();
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const payment = loadConfig({
    ...config, paymentProvider: 'wechat', creditsEnabled: true,
    wechatAppId: 'wx-test', wechatPayMchId: '1234', wechatPaySerial: 'merchant-serial',
    wechatPayPrivateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    wechatPayPlatformKey: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    wechatPayPlatformSerial: 'platform-serial', wechatPayApiV3Key: 'abcdefghijklmnopqrstuvwxyz012345',
    wechatPayNotifyUrl: 'https://fixture.invalid/api/v1/payments/wechat/notify',
  });
  function headers(raw: string) {
    const timestamp = String(Math.floor(Date.now() / 1000)), nonce = 'fixture-nonce';
    return {
      'wechatpay-timestamp': timestamp,
      'wechatpay-nonce': nonce,
      'wechatpay-serial': payment.wechatPayPlatformSerial,
      'wechatpay-signature': sign('RSA-SHA256', Buffer.from(timestamp + '\n' + nonce + '\n' + raw + '\n'), privateKey).toString('base64'),
    };
  }
  let upstream: Record<string, unknown>;
  let orderNo: string;
  const request = vi.fn(async (url: string | URL | Request, opts?: RequestInit) => {
    if (opts?.method === 'POST') orderNo = JSON.parse(String(opts.body)).out_trade_no;
    const data = opts?.method === 'POST' ? { prepay_id: 'prepay-fixture' } : upstream;
    const raw = JSON.stringify(data);
    return new Response(raw, { status: 200, headers: headers(raw) });
  });
  const service = new CreditService(db, payment, request);
  const key = id();
  const first = await service.createOrder(owner, key, 'starter');
  const facts = { out_trade_no: tradeNo(first.order.id), mchid: payment.wechatPayMchId, appid: payment.wechatAppId };
  expect(orderNo!).toBe(facts.out_trade_no);
  upstream = { ...facts, trade_state: 'CLOSED' };
  expect((await service.createOrder(owner, key, 'starter')).order.status).toBe('closed');
  const second = await service.createOrder(owner, id(), 'starter');
  const paid = {
    ...facts, out_trade_no: tradeNo(second.order.id), trade_state: 'SUCCESS',
    transaction_id: 'transaction-fixture', amount: { total: second.order.amountFen, currency: 'CNY' },
  };
  upstream = { ...paid, amount: { currency: 'CNY' } };
  expect((await service.status(owner, second.order.id)).order.status).toBe('pending');
  expect((await service.account(owner)).balance).toBe(0);
  upstream = paid;
  await db.query('UPDATE credit_orders SET next_reconcile_at=now() WHERE id=$1', [second.order.id]);
  await service.reconcilePending();
  expect((await service.account(owner)).balance).toBe(second.order.credits);
  expect((await service.orders(owner)).orders.some(order => order.id === second.order.id && order.status === 'paid')).toBe(true);

  const body = JSON.stringify(paid);
  const nonce = 'abcdefghijkl';
  const cipher = createCipheriv('aes-256-gcm', payment.wechatPayApiV3Key, nonce);
  cipher.setAAD(Buffer.from('transaction'));
  const ciphertext = Buffer.concat([cipher.update(body), cipher.final(), cipher.getAuthTag()]).toString('base64');
  const notification = JSON.stringify({ event_type: 'TRANSACTION.SUCCESS', resource: { nonce, associated_data: 'transaction', ciphertext } });
  const ctx = await createApp(payment, db, assets.store);
  ctx.credits.pay = service.pay;
  try {
    const send = (signature: string) => ctx.app.inject({
      method: 'POST', url: '/api/v1/payments/wechat/notify', payload: notification,
      headers: { ...headers(notification), 'wechatpay-signature': signature, 'content-type': 'application/json' },
    });
    expect((await send('invalid')).statusCode).toBe(400);
    expect((await send(headers(notification)['wechatpay-signature'])).statusCode).toBe(204);
    expect((await service.account(owner)).balance).toBe(second.order.credits);
  } finally { await ctx.app.close(); }

  upstream = {
    refund_id: 'refund-fixture', out_refund_no: 'merchant-refund', out_trade_no: paid.out_trade_no,
    transaction_id: paid.transaction_id, status: 'SUCCESS',
    amount: { refund: second.order.amountFen, total: second.order.amountFen, currency: 'CNY' },
  };
  await service.syncRefund('merchant-refund');
  await service.syncRefund('merchant-refund');
  expect((await service.account(owner)).balance).toBe(0);
  expect((await service.ledger(owner)).entries.filter(entry => entry.kind === 'refund')).toHaveLength(1);
});

it('serves owner-scoped album assets and skips the redundant read of a fresh provider result', async () => {
  const { owner, assets, jobs, input } = await fixture();
  const job = await jobs.create(owner, id(), input);
  const read = vi.spyOn(assets.store, 'get');
  await new Worker(db, assets, successfulProvider).tick();
  const work = new WorkService(db, assets);
  const row = await work.get(owner, (await jobs.get(owner, job.id)).work_id);
  const raw = (
    await db.query(
      'SELECT object_key FROM assets WHERE id=(SELECT derived_from_asset_id FROM assets WHERE id=$1)',
      [row.painting_asset_id],
    )
  ).rows[0];
  expect(read).not.toHaveBeenCalledWith(raw.object_key);
  const detail = await work.dto(row, true);
  expect(detail.paintingUrl).toBe(detail.compositeUrl);
  const other = await fixture();
  const foreign = await other.assets.save(other.owner, 'thumbnail', photo);
  await db.query("UPDATE works SET thumbnail_asset_id=$1,created_at='2026-10-01T12:00Z' WHERE id=$2", [
    foreign,
    row.id,
  ]);
  await expect(work.album(owner, '2026-10-01', 'UTC', 20)).rejects.toMatchObject({
    code: 'RESOURCE_NOT_FOUND',
  });
  await expect(work.groups(owner, '2026-10', 'UTC')).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
  await expect(work.dto({ ...row, painting_asset_id: foreign }, true)).rejects.toMatchObject({
    code: 'RESOURCE_NOT_FOUND',
  });
});
