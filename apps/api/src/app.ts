import Fastify, { type FastifyRequest } from 'fastify';
import multipart from '@fastify/multipart';
import cors from '@fastify/cors';
import { z } from 'zod';
import { DateTime } from 'luxon';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Config } from '../../../packages/runtime/src/config.js';
import type { Database } from '../../../packages/runtime/src/database.js';
import type { ObjectStorage } from '../../../packages/storage/src/index.js';
import { AssetService } from '../../../packages/runtime/src/assets.js';
import { CreditService } from '../../../packages/runtime/src/credits.js';
import { AppError, hash, id, secret, verify, zone } from '../../../packages/domain/src/index.js';
import { STYLE_COPY, STYLE_IDS } from '../../../packages/contracts/src/index.js';
import { styleVersion, styleSupportedRatios } from '../../../packages/providers/src/index.js';
import { JobService } from './services/jobs.js';
import { WorkService } from './services/works.js';
const uuid = z.string().uuid(),
  variant = z.enum(['composite', 'painting']);
const staticAssetName = z.enum([
  ...STYLE_IDS.map((id) => id + '.jpg'),
  'logo.png', 'spring-camera.jpg', 'spring-trail.jpg', 'spring-plane.png', 'spring-leaf.png',
]);
const UPLOAD_ERROR_MESSAGES: Record<string, string> = {
  UPLOAD_STORAGE_UNAVAILABLE: '照片检查服务暂时不可用，请稍后重新上传',
  IMAGE_LOW_RESOLUTION: '照片分辨率太低（短边至少 256 像素），请换一张更清晰的照片',
  UNSUPPORTED_IMAGE: '暂不支持这种图片，请选择单张 JPEG 或 PNG 照片',
  IMAGE_TOO_LARGE: '照片太大了，请选择 10MB 以内的照片',
  UPLOAD_FAILED: '照片没有上传完成，请重新选择',
};
function uploadErrorMessage(code: string) {
  return UPLOAD_ERROR_MESSAGES[code] || '这张照片无法使用，请更换照片';
}
export async function createApp(c: Config, db: Database, store: ObjectStorage) {
  const app = Fastify({
    trustProxy: c.trustedProxies,
    routerOptions: { maxParamLength: 2048 },
    logger:
      c.env === 'test'
        ? false
        : {
            redact: ['req.headers.authorization', 'req.headers.x-upload-ticket'],
            serializers: {
              req: (req: any) => ({
                method: req.method,
                url: req.url?.startsWith('/api/v1/files/')
                  ? '/api/v1/files/[signed]'
                  : req.url?.split('?')[0],
              }),
            },
          },
    bodyLimit: 11_000_000,
  });
  await app.register(multipart, { limits: { fileSize: 10_000_000, files: 1, fields: 0 } });
  await app.register(cors, {
    origin: c.env === 'development' ? ['http://127.0.0.1:3000', 'http://localhost:3000'] : false,
  });
  const assets = new AssetService(db, store, c),
    jobs = new JobService(db, assets, c),
    works = new WorkService(db, assets),
    credits = new CreditService(db, c);
  const buckets = new Map<string, { count: number; until: number }>();
  function limit(key: string, maximum: number) {
    const now = Date.now();
    let bucket = buckets.get(key);
    if (!bucket || bucket.until < now) {
      bucket = { count: 0, until: now + 60000 };
      buckets.set(key, bucket);
    }
    if (++bucket.count > maximum)
      throw new AppError('RATE_LIMITED', '操作太频繁，请稍后再试', 429, true,
        { retryAt: new Date(bucket.until).toISOString() });
    if (buckets.size > 10000)
      for (const [id, entry] of buckets) if (entry.until < now) buckets.delete(id);
  }
  app.addHook('onRequest', async req => {
    const route = req.routeOptions.url || '';
    if (route.startsWith('/api/v1/auth/')) limit('login:' + req.ip, 60);
    else if (route.startsWith('/api/v1/') && !req.headers.authorization &&
      !route.startsWith('/api/v1/files/') && route !== '/api/v1/payments/wechat/notify')
      limit('public:' + req.ip, 300);
  });
  app.setErrorHandler((error, req, reply) => {
    const e = error as any;
    if (e instanceof z.ZodError)
      return reply.code(400).send({
        error: { code: 'INVALID_INPUT', message: '请求参数不正确', retryable: false },
        requestId: req.id,
      });
    if (e.code === 'FST_REQ_FILE_TOO_LARGE')
      return reply.code(413).send({
        error: { code: 'IMAGE_TOO_LARGE', message: '照片大小不能超过 10MB', retryable: false },
        requestId: req.id,
      });
    const known = e instanceof AppError;
    if (!known) app.log.error({ requestId: req.id, errorCode: e.code || 'INTERNAL_ERROR' }, 'Request failed');
    reply.code(known ? e.status : e.statusCode && e.statusCode < 500 ? e.statusCode : 500).send({
      error: {
        code: known ? e.code : 'INTERNAL_ERROR',
        message: known ? e.message : '服务暂不可用，请稍后重试',
        retryable: known ? e.retryable : true,
        ...(known && e.details ? { details: e.details } : {}),
      },
      requestId: req.id,
    });
  });
  const ok = (req: FastifyRequest, data: unknown) => ({ data, requestId: req.id });
  async function owner(req: FastifyRequest) {
    const token = req.headers.authorization?.replace(/^Bearer /, '');
    if (!token) throw new AppError('SESSION_EXPIRED', '登录已过期', 401);
    const r = (
      await db.query(
        'SELECT user_id FROM sessions WHERE token_hash=$1 AND expires_at>now() AND revoked_at IS NULL',
        [hash(token)],
      )
    ).rows[0];
    if (!r) throw new AppError('SESSION_EXPIRED', '登录已过期', 401);
    limit('owner:' + r.user_id, 300);
    return r.user_id as string;
  }
  const paramId = (req: FastifyRequest) => uuid.parse((req.params as any).id);
  const key = (req: FastifyRequest) => z.string().min(12).max(128).parse(req.headers['idempotency-key']);
  async function session(openid: string) {
    const user = await db.transaction(async (tx) => {
      const u = (
        await tx.query(
          'INSERT INTO users(id,wechat_open_id) VALUES($1,$2) ON CONFLICT(wechat_open_id) DO UPDATE SET last_seen_at=now() RETURNING id',
          [id(), openid],
        )
      ).rows[0];
      return u.id;
    });
    const token = secret(),
      expiresAt = new Date(Date.now() + 7 * 86400000).toISOString();
    await db.query('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,$3)', [
      hash(token),
      user,
      expiresAt,
    ]);
    return { token, expiresAt };
  }
  app.get('/health/live', async () => ({ status: 'ok' }));
  app.get('/health/ready', async (req, reply) => {
    await db.query('SELECT 1');
    const heartbeat = (
      await db.query(
        "SELECT max(updated_at) AS last FROM worker_heartbeats WHERE updated_at>now()-interval '60 seconds'",
      )
    ).rows[0].last;
    // Upload validation needs the worker even when paid generation is disabled.
    const ready = !!heartbeat;
    return reply.code(ready ? 200 : 503).send({
      status: ready ? 'ready' : 'worker_unavailable',
      generationEnabled: jobs.enabled(),
      workerOnline: !!heartbeat,
      uploadProcessingReady: !!heartbeat,
      generationProcessingReady: jobs.enabled() && !!heartbeat,
    });
  });
  if (c.devAuth)
    app.post('/api/v1/auth/dev', async (req) => {
      const body = z
        .object({ deviceId: z.string().min(12).max(128) })
        .strict()
        .parse(req.body);
      return ok(req, await session('dev:' + hash(body.deviceId)));
    });
  app.post('/api/v1/auth/wechat', async (req) => {
    const body = z
      .object({ code: z.string().min(1).max(256) })
      .strict()
      .parse(req.body);
    if (!c.wechatAppId || !c.wechatSecret) throw new AppError('AUTH_UNAVAILABLE', '尚未配置微信登录', 503);
    let response: any;
    try {
      const u = new URL('https://api.weixin.qq.com/sns/jscode2session');
      u.search = new URLSearchParams({
        appid: c.wechatAppId,
        secret: c.wechatSecret,
        js_code: body.code,
        grant_type: 'authorization_code',
      }).toString();
      response = await (await fetch(u, { signal: AbortSignal.timeout(10000) })).json();
    } catch {
      throw new AppError('AUTH_UNAVAILABLE', '登录暂未完成，请重试', 503, true);
    }
    if (!response.openid || response.errcode)
      throw new AppError('AUTH_FAILED', '微信登录已失效，请重试', 401);
    return ok(req, await session(response.openid));
  });
  app.get('/api/v1/styles', async (req) =>
    ok(req, {
      styles: Object.values(STYLE_COPY).map((s) => ({
        ...s,
        version: styleVersion(s.id),
        enabled: jobs.styleEnabled(s.id),
        supportedRatios: styleSupportedRatios(s.id),
      })),
      generationEnabled: jobs.enabled(),
      notice: jobs.enabled() ? 'AI 参考再创作，画面可能与原照片有差异' : '创作服务配置完成后开放生成',
    }),
  );
  app.get('/api/v1/calendar', async (req) => {
    const q = z.object({ timeZone: z.string() }).parse(req.query),
      tz = zone(q.timeZone),
      now = DateTime.now().setZone(tz);
    return ok(req, {
      timeZone: tz,
      month: now.toFormat('yyyy-MM'),
      date: now.toISODate(),
      serverNow: now.toUTC().toISO(),
    });
  });
  app.post('/api/v1/uploads', async (req) => {
    const uid = await owner(req),
      b = z
        .object({
          filename: z.string().min(1).max(200),
          mimeType: z.enum(['image/jpeg', 'image/png']),
          byteSize: z.number().int().min(1).max(10_000_000),
        })
        .strict()
        .parse(req.body),
      uploadId = id(),
      assetId = id(),
      ticket = secret(),
      expiresAt = new Date(Date.now() + 15 * 60000).toISOString();
    const pending = (
      await db.query(
        "SELECT count(*)::integer AS count FROM uploads WHERE owner_id=$1 AND created_at>now()-interval '1 hour'",
        [uid],
      )
    ).rows[0].count;
    if (pending >= 40) throw new AppError('RATE_LIMITED', '上传次数太多，请稍后再试', 429);
    await db.transaction(async (tx) => {
      await tx.query(
        'INSERT INTO assets(id,owner_id,role,object_key,mime_type,byte_size,state) VALUES($1,$2,$3,$4,$5,$6,$7)',
        [assetId, uid, 'source_raw', `${uid}/${assetId}.raw`, b.mimeType, b.byteSize, 'uploading'],
      );
      await tx.query(
        'INSERT INTO uploads(id,owner_id,asset_id,ticket_hash,expires_at,max_bytes,expected_mime_type) VALUES($1,$2,$3,$4,$5,$6,$7)',
        [uploadId, uid, assetId, hash(ticket), expiresAt, 10_000_000, b.mimeType],
      );
    });
    return ok(req, {
      id: uploadId,
      assetId,
      state: 'pending',
      ticket,
      uploadUrl: `${c.baseUrl}/api/v1/uploads/${uploadId}/file`,
      expiresAt,
    });
  });
  app.post('/api/v1/uploads/:id/file', async (req, reply) => {
    const uid = await owner(req),
      uploadId = paramId(req),
      ticket = z.string().parse(req.headers['x-upload-ticket']);
    const upload = await db.transaction(async (tx) => {
      const u = (
        await tx.query('SELECT * FROM uploads WHERE id=$1 AND owner_id=$2 FOR UPDATE', [uploadId, uid])
      ).rows[0];
      if (!u || u.ticket_hash !== hash(ticket)) throw new AppError('RESOURCE_NOT_FOUND', '上传授权无效', 404);
      if (u.state !== 'pending' || new Date(u.expires_at).getTime() < Date.now())
        throw new AppError('UPLOAD_NOT_PENDING', '请查询上传状态后重试', 409);
      await tx.query("UPDATE uploads SET state='receiving' WHERE id=$1", [uploadId]);
      return u;
    });
    try {
      const file = await req.file();
      if (!file) throw new AppError('INVALID_INPUT', '请选择照片');
      const buffer = await file.toBuffer();
      if (file.file.truncated || buffer.length > upload.max_bytes)
        throw new AppError('IMAGE_TOO_LARGE', '照片大小不能超过 10MB', 413);
      const asset = await assets.get(upload.asset_id, uid);
      await store.put(asset.object_key, buffer, upload.expected_mime_type);
      await db.transaction(async (tx) => {
        const changed = await tx.query(
          "UPDATE uploads SET state='validating' WHERE id=$1 AND state='receiving' AND expires_at>now() RETURNING id",
          [uploadId],
        );
        if (!changed.rows.length) throw new AppError('UPLOAD_NOT_PENDING', '上传授权已过期，请重新上传', 409);
        await tx.query("UPDATE assets SET state='validating',byte_size=$2,sha256=$3 WHERE id=$1", [
          asset.id,
          buffer.length,
          hash(buffer),
        ]);
      });
      return reply.code(202).send(ok(req, { id: uploadId, assetId: asset.id, state: 'validating' }));
    } catch (e) {
      await db.transaction(async (tx) => {
        const changed = await tx.query(
          "UPDATE uploads SET state='rejected',error_code='UPLOAD_FAILED' WHERE id=$1 AND state='receiving' RETURNING id",
          [uploadId],
        );
        if (changed.rows.length)
          await tx.query("UPDATE assets SET state='rejected' WHERE id=$1 AND state='uploading'", [
            upload.asset_id,
          ]);
      });
      throw e;
    }
  });
  app.get('/api/v1/uploads/:id', async (req) => {
    const uid = await owner(req),
      u = (await db.query('SELECT * FROM uploads WHERE id=$1 AND owner_id=$2', [paramId(req), uid])).rows[0];
    if (!u) throw new AppError('RESOURCE_NOT_FOUND', '上传记录不存在', 404);
    return ok(req, {
      id: u.id,
      assetId: u.asset_id,
      state: u.state,
      ...(u.error_code
        ? { error: { code: u.error_code, message: uploadErrorMessage(u.error_code), retryable: u.error_code === 'UPLOAD_STORAGE_UNAVAILABLE' } }
        : {}),
    });
  });
  app.get('/api/v1/assets/:id', async (req) => ok(req, await assets.dto(paramId(req), await owner(req))));
  const createBody = z
    .object({
      sourceAssetId: uuid,
      styleId: z.enum(STYLE_IDS),
      // Kept optional so submissions saved by older clients still replay; output is always painting-only.
      compositionRatio: z.enum(['3:4', '2:3']).optional(),
      preferredExportVariant: variant.optional(),
    })
    .strict();
  app.post('/api/v1/generations', async (req, reply) => {
    const j = await jobs.create(await owner(req), key(req), createBody.parse(req.body));
    return reply.code(202).send(ok(req, await jobs.dto(j)));
  });
  app.get('/api/v1/generations', async (req) => {
    const j = await jobs.active(await owner(req));
    return ok(req, j ? await jobs.dto(j, false) : null);
  });
  app.get('/api/v1/generations/recent-failure', async req => {
    const job = await jobs.recentFailure(await owner(req));
    return ok(req, job ? await jobs.dto(job, false) : null);
  });
  app.get('/api/v1/generations/:id', async req =>
    ok(req, await jobs.dto(await jobs.get(await owner(req), paramId(req)),
      (req.query as { summary?: string }).summary !== '1')),
  );
  app.post('/api/v1/generations/:id/abandon', async req =>
    ok(req, await jobs.abandon(await owner(req), paramId(req))),
  );
  app.post('/api/v1/generations/:id/retry', async (req, reply) => {
    const b = z
      .object({ acknowledgeUnknownOutcome: z.boolean().optional() })
      .strict()
      .parse(req.body || {});
    const j = await jobs.create(
      await owner(req),
      key(req),
      {},
      { parentId: paramId(req), ack: b.acknowledgeUnknownOutcome },
    );
    return reply.code(202).send(ok(req, await jobs.dto(j)));
  });
  app.post('/api/v1/works/:id/regenerate', async (req, reply) => {
    const b = z
      .object({ preferredExportVariant: variant.optional() })
      .strict()
      .parse(req.body || {});
    const j = await jobs.create(await owner(req), key(req), b, { workId: paramId(req) });
    return reply.code(202).send(ok(req, await jobs.dto(j)));
  });
  app.get('/api/v1/works/groups', async (req) => {
    const q = z.object({ month: z.string(), timeZone: z.string() }).parse(req.query);
    return ok(req, await works.groups(await owner(req), q.month, zone(q.timeZone)));
  });
  app.get('/api/v1/works/months', async (req) => {
    const q = z.object({ timeZone: z.string() }).parse(req.query);
    return ok(req, await works.months(await owner(req), zone(q.timeZone)));
  });
  app.get('/api/v1/works', async (req) => {
    const q = z
      .object({
        date: z.string(),
        timeZone: z.string(),
        limit: z.coerce.number().int().min(1).max(50).default(20),
        cursor: z.string().max(2048).optional(),
      })
      .parse(req.query);
    return ok(req, await works.album(await owner(req), q.date, zone(q.timeZone), q.limit, q.cursor));
  });
  app.get('/api/v1/works/:id', async (req) =>
    ok(req, await works.dto(await works.get(await owner(req), paramId(req)), true)),
  );
  app.post('/api/v1/works/:id/export', async (req) => {
    const b = z.object({ variant }).strict().parse(req.body);
    return ok(req, await works.export(await owner(req), paramId(req), b.variant));
  });
  app.delete('/api/v1/works/:id', async (req) => {
    await works.remove(await owner(req), paramId(req));
    return ok(req, { deleted: true });
  });
  app.get('/api/v1/account', async (req) => ok(req, await credits.account(await owner(req))));
  app.get('/api/v1/credits/packages', async (req) => ok(req, credits.catalog()));
  app.get('/api/v1/credits/ledger', async (req) => {
    const q = z.object({ limit: z.coerce.number().int().min(1).max(50).default(30) }).parse(req.query);
    return ok(req, await credits.ledger(await owner(req), q.limit));
  });
  app.post('/api/v1/credits/orders', async (req, reply) => {
    const b = z
      .object({ packageId: z.string().min(1).max(40) })
      .strict()
      .parse(req.body);
    return reply.code(201).send(ok(req, await credits.createOrder(await owner(req), key(req), b.packageId)));
  });
  app.get('/api/v1/credits/orders', async req => ok(req, await credits.orders(await owner(req))));
  app.get('/api/v1/credits/orders/:id', async (req) =>
    ok(req, await credits.status(await owner(req), paramId(req))),
  );
  if (c.paymentProvider === 'mock' && c.env !== 'production')
    app.post('/api/v1/credits/orders/:id/mock-pay', async (req) =>
      ok(req, await credits.mockPay(await owner(req), paramId(req))),
    );
  if (c.paymentProvider === 'wechat')
    await app.register(async payments => {
      payments.removeContentTypeParser('application/json');
      payments.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => done(null, body));
      payments.post('/api/v1/payments/wechat/notify', async (req, reply) => {
        try {
          await credits.notify(String(req.body || ''), name => {
            const value = req.headers[name];
            return typeof value === 'string' ? value : undefined;
          });
          return reply.code(204).send();
        } catch (error) {
          app.log.warn({ errorCode: (error as any)?.code || 'NOTIFY_FAILED' }, 'Payment notification deferred');
          const invalid = error instanceof AppError && error.status < 500;
          return reply.code(invalid ? 400 : 503).send({ code: 'FAIL', message: '失败' });
        }
      });
    });
  app.get('/api/v1/files/:token', async (req, reply) => {
    const b = verify<{ assetId: string; expires: number }>((req.params as any).token, c.signingSecret);
    if (typeof b.expires !== 'number' || b.expires < Date.now())
      throw new AppError('LINK_EXPIRED', '图片链接已过期', 403);
    const a = await assets.get(uuid.parse(b.assetId));
    if (a.state !== 'ready') throw new AppError('RESOURCE_NOT_FOUND', '图片不存在', 404);
    reply
      .header('Cache-Control', 'private, no-store')
      .header('X-Content-Type-Options', 'nosniff')
      .type(a.mime_type);
    return store.get(a.object_key);
  });
  app.get('/assets/:name', async (req, reply) => {
    const name = staticAssetName.parse((req.params as any).name);
    reply
      .type(name.endsWith('.png') ? 'image/png' : 'image/jpeg')
      .header('Cache-Control', 'public,max-age=86400');
    return readFile(resolve('apps/miniprogram/src/assets', name));
  });
  if (c.env === 'development') {
    app.get('/preview', async (_, reply) =>
      reply.type('text/html').send(await readFile(resolve('dist/preview/index.html'), 'utf8')),
    );
    app.get('/preview/:file', async (req, reply) => {
      const file = z.enum(['runtime.js', 'pages.js']).parse((req.params as any).file);
      return reply.type('application/javascript').send(await readFile(resolve('dist/preview', file)));
    });
  }
  app.decorate('lumi', { assets, jobs, works, credits });
  return { app, assets, jobs, works, credits };
}
