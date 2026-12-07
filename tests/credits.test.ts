import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCipheriv, createVerify, generateKeyPairSync } from 'node:crypto';
import sharp from 'sharp';
import { database, migrate, type Database } from '../packages/runtime/src/database.js';
import { loadConfig } from '../packages/runtime/src/config.js';
import { LocalStorage } from '../packages/storage/src/index.js';
import { WechatPay } from '../packages/runtime/src/wechat-pay.js';
import { createApp } from '../apps/api/src/app.js';
import { Worker } from '../apps/worker/src/processor.js';
import type { ImageProvider } from '../packages/providers/src/core.js';
import { id } from '../packages/domain/src/index.js';

let db: Database, ctx: Awaited<ReturnType<typeof createApp>>, worker: Worker, folder: string, token: string;
let source: string;
const provider: ImageProvider = {
  generate: async () => ({
    imageUrl: 'https://fixture.invalid/painting.jpg',
    providerRequestId: 'credit-test',
  }),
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
const generate = () =>
  call(
    'POST',
    '/api/v1/generations',
    {
      sourceAssetId: source,
      styleId: 'watercolor',
      compositionRatio: '3:4',
      preferredExportVariant: 'composite',
    },
    id(),
  );
const account = async () => (await call('GET', '/api/v1/account')).json().data;

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'lumisense-credits-'));
  const c = loadConfig({
    env: 'test',
    localDbPath: 'memory',
    localStoragePath: folder,
    arkKey: 'test-only-injected-provider',
    generationEnabled: true,
    creditsEnabled: true,
    freeDailyCredits: 1,
    paymentProvider: 'mock',
  });
  db = await database(c);
  await migrate(db);
  ctx = await createApp(c, db, new LocalStorage(folder));
  worker = new Worker(db, ctx.assets, provider);
  token = (await call('POST', '/api/v1/auth/dev', { deviceId: 'credit-test-device' }, undefined, '')).json()
    .data.token;
  const photo = await sharp({ create: { width: 900, height: 600, channels: 3, background: '#D4B969' } })
    .jpeg()
    .toBuffer();
  const ticket = (
    await call('POST', '/api/v1/uploads', {
      filename: 'photo.jpg',
      mimeType: 'image/jpeg',
      byteSize: photo.length,
    })
  ).json().data;
  source = ticket.assetId;
  const boundary = 'lumicredit';
  await ctx.app.inject({
    method: 'POST',
    url: `/api/v1/uploads/${ticket.id}/file`,
    payload: Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="photo.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`,
      ),
      photo,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
    headers: {
      authorization: 'Bearer ' + token,
      'x-upload-ticket': ticket.ticket,
      'content-type': `multipart/form-data; boundary=${boundary}`,
    },
  });
  await worker.validateUploads();
});
afterAll(async () => {
  await ctx?.app.close();
  await db?.close();
  await rm(folder, { recursive: true, force: true });
});

describe('generation credits', () => {
  it('publishes packages and a fresh account with daily free uses', async () => {
    const catalog = (await call('GET', '/api/v1/credits/packages', undefined, undefined, '')).json().data;
    expect(catalog.packages.map((p: any) => p.id)).toEqual(['starter', 'popular', 'pro']);
    expect(catalog.purchaseEnabled).toBe(true);
    expect(await account()).toMatchObject({
      creditsEnabled: true,
      freeDaily: 1,
      freeRemaining: 1,
      balance: 0,
    });
    expect((await call('GET', '/api/v1/account', undefined, undefined, '')).statusCode).toBe(401);
  });
  it('uses the free generation first and charges only after success', async () => {
    const r = await generate();
    expect(r.statusCode).toBe(202);
    expect((await account()).freeRemaining).toBe(1);
    await worker.tick();
    expect((await call('GET', '/api/v1/generations/' + r.json().data.id)).json().data.status).toBe(
      'succeeded',
    );
    expect(await account()).toMatchObject({ freeRemaining: 0, balance: 0, totalGenerated: 1, worksCount: 1 });
  });
  it('asks for credits once the free uses and balance are exhausted', async () => {
    const r = await generate();
    expect(r.statusCode).toBe(402);
    expect(r.json().error.code).toBe('CREDITS_REQUIRED');
  });
  it('creates idempotent orders and credits a mock payment exactly once', async () => {
    const key = id();
    const first = (await call('POST', '/api/v1/credits/orders', { packageId: 'popular' }, key)).json().data;
    const again = (await call('POST', '/api/v1/credits/orders', { packageId: 'popular' }, key)).json().data;
    expect(again.order.id).toBe(first.order.id);
    expect(first.order).toMatchObject({ status: 'pending', credits: 35, amountFen: 1500, provider: 'mock' });
    expect((await call('POST', '/api/v1/credits/orders', { packageId: 'pro' }, key)).statusCode).toBe(409);
    const paid = (await call('POST', `/api/v1/credits/orders/${first.order.id}/mock-pay`)).json().data;
    expect(paid.order.status).toBe('paid');
    expect(paid.account.balance).toBe(35);
    await call('POST', `/api/v1/credits/orders/${first.order.id}/mock-pay`);
    expect((await account()).balance).toBe(35);
    expect((await call('GET', '/api/v1/credits/orders/' + first.order.id)).json().data.order.status).toBe(
      'paid',
    );
  });
  it('spends purchased credits after the free uses and records the ledger', async () => {
    const r = await generate();
    expect(r.statusCode).toBe(202);
    await worker.tick();
    expect((await account()).balance).toBe(34);
    const entries = (await call('GET', '/api/v1/credits/ledger')).json().data.entries;
    expect(entries.map((e: any) => [e.kind, e.delta])).toEqual([
      ['generation', -1],
      ['purchase', 35],
      ['free', 0],
    ]);
    expect(entries[1].label).toBe('购买畅享套餐');
  });
  it('rejects unknown packages and other users’ orders', async () => {
    expect((await call('POST', '/api/v1/credits/orders', { packageId: 'gold' }, id())).statusCode).toBe(400);
    const order = (await call('POST', '/api/v1/credits/orders', { packageId: 'starter' }, id())).json().data
      .order;
    const other = (
      await call('POST', '/api/v1/auth/dev', { deviceId: 'credit-other-device' }, undefined, '')
    ).json().data.token;
    expect(
      (await call('GET', '/api/v1/credits/orders/' + order.id, undefined, undefined, other)).statusCode,
    ).toBe(404);
  });
});

describe('payment configuration', () => {
  it('never allows mock payments in production', () => {
    expect(() =>
      loadConfig({
        env: 'production',
        devAuth: false,
        databaseUrl: 'postgres://db/lumi',
        embeddedWorker: false,
        storageDriver: 's3',
        signingSecret: 'Q7v!xK2#pL9@wR4$zT6^mN8&bH1*cJ3%',
        encryptionSecret: 'Z1x@C3v#B5n$M7q%W9e^R2t&Y4u*I6o!',
        paymentProvider: 'mock',
      }),
    ).toThrow(/Mock payments/);
  });
  it('requires a complete WeChat Pay merchant configuration', () => {
    expect(() =>
      loadConfig({ env: 'test', paymentProvider: 'wechat', wechatPayMchId: '1900000001' }),
    ).toThrow(/WeChat Pay requires/);
  });
  it('signs mini-program payment parameters and opens sealed notifications', () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const apiV3Key = 'abcdefghijklmnopqrstuvwxyz012345';
    const c = loadConfig({
      env: 'test',
      paymentProvider: 'wechat',
      wechatAppId: 'wx-test-app',
      wechatPayMchId: '1900000001',
      wechatPaySerial: 'SERIAL',
      wechatPayPrivateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      wechatPayApiV3Key: apiV3Key,
      wechatPayPlatformKey: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      wechatPayPlatformSerial: 'KEY_TEST',
      wechatPayNotifyUrl: 'https://example.invalid/api/v1/payments/wechat/notify',
    });
    const pay = new WechatPay(c);
    const p = pay.paymentParams('wx201410272009395522657a690389285100');
    const message = `wx-test-app\n${p.timeStamp}\n${p.nonceStr}\n${p.package}\n`;
    expect(createVerify('RSA-SHA256').update(message).verify(publicKey, p.paySign, 'base64')).toBe(true);
    const nonce = 'abcdefghijkl',
      cipher = createCipheriv('aes-256-gcm', Buffer.from(apiV3Key), Buffer.from(nonce));
    cipher.setAAD(Buffer.from('transaction'));
    const sealed = Buffer.concat([
      cipher.update(JSON.stringify({ out_trade_no: 'abc', trade_state: 'SUCCESS' })),
      cipher.final(),
      cipher.getAuthTag(),
    ]).toString('base64');
    expect(pay.decrypt({ ciphertext: sealed, nonce, associated_data: 'transaction' })).toMatchObject({
      trade_state: 'SUCCESS',
    });
    expect(() => pay.decrypt({ ciphertext: sealed, nonce, associated_data: 'tampered' })).toThrow();
  });
});
