import 'dotenv/config';
import { resolve } from 'node:path';
export interface Config {
  env: string;
  port: number;
  baseUrl: string;
  databaseUrl: string;
  localDbPath: string;
  localStoragePath: string;
  storageDriver: 'local' | 's3';
  signingSecret: string;
  encryptionSecret: string;
  wechatAppId: string;
  wechatSecret: string;
  devAuth: boolean;
  embeddedWorker: boolean;
  generationEnabled: boolean;
  arkKey: string;
  arkBaseUrl: string;
  seedreamModel: string;
  providerTimeout: number;
  maxRetries: number;
  userDailyLimit: number;
  globalDailyLimit: number;
  s3Endpoint: string;
  s3Region: string;
  s3Bucket: string;
  s3Key: string;
  s3Secret: string;
  creditsEnabled: boolean;
  freeDailyCredits: number;
  creditsTimeZone: string;
  paymentProvider: 'wechat' | 'mock' | 'none';
  wechatPayMchId: string;
  wechatPaySerial: string;
  wechatPayPrivateKey: string;
  wechatPayApiV3Key: string;
  wechatPayNotifyUrl: string;
}
export function loadConfig(overrides: Partial<Config> = {}): Config {
  const e = process.env,
    bool = (key: string, def = false) => (e[key] === undefined ? def : e[key] === 'true');
  const env = overrides.env || e.APP_ENV || 'development';
  const payment = e.PAYMENT_PROVIDER;
  const c: Config = {
    env,
    port: Number(e.API_PORT || 3000),
    baseUrl: e.PUBLIC_BASE_URL || 'http://127.0.0.1:3000',
    databaseUrl: e.DATABASE_URL || '',
    localDbPath: resolve(e.LOCAL_DB_PATH || '.local/postgres'),
    localStoragePath: resolve(e.LOCAL_STORAGE_PATH || '.local/objects'),
    storageDriver: e.STORAGE_DRIVER === 's3' ? 's3' : 'local',
    signingSecret: e.ASSET_SIGNING_SECRET || 'local-only-signing-secret-change-for-production',
    encryptionSecret: e.RESULT_ENCRYPTION_SECRET || 'local-only-encryption-secret-change-for-production',
    wechatAppId: e.WECHAT_APP_ID || '',
    wechatSecret: e.WECHAT_APP_SECRET || '',
    devAuth: bool('DEV_AUTH_ENABLED', true),
    embeddedWorker: bool('EMBEDDED_WORKER', !e.DATABASE_URL),
    generationEnabled: bool('GENERATION_ENABLED'),
    // Volcengine Ark · Seedream generates every style.
    arkKey: e.ARK_API_KEY || '',
    arkBaseUrl: e.ARK_BASE_URL || 'https://ark.cn-beijing.volces.com/api/v3',
    seedreamModel: e.SEEDREAM_MODEL || 'doubao-seedream-5-0-flash-260915',
    providerTimeout: Number(e.ARK_REQUEST_TIMEOUT_MS || 180000),
    maxRetries: Number(e.GENERATION_MAX_SAFE_RETRIES || 2),
    userDailyLimit: Number(e.USER_DAILY_LIMIT || 20),
    globalDailyLimit: Number(e.GLOBAL_DAILY_LIMIT || 200),
    s3Endpoint: e.STORAGE_ENDPOINT || '',
    s3Region: e.STORAGE_REGION || 'us-east-1',
    s3Bucket: e.STORAGE_BUCKET || 'lumisense',
    s3Key: e.STORAGE_ACCESS_KEY || '',
    s3Secret: e.STORAGE_SECRET_KEY || '',
    // Paid generation credits. Tests keep the historical unlimited behaviour unless enabled explicitly.
    creditsEnabled: env === 'test' ? false : bool('CREDITS_ENABLED', true),
    freeDailyCredits: Math.max(0, Number(e.FREE_DAILY_CREDITS ?? 3)),
    creditsTimeZone: e.CREDITS_TIME_ZONE || 'Asia/Shanghai',
    paymentProvider:
      env === 'test'
        ? 'mock'
        : payment === 'wechat' || payment === 'mock' || payment === 'none'
          ? payment
          : e.WECHAT_PAY_MCH_ID
            ? 'wechat'
            : env === 'development'
              ? 'mock'
              : 'none',
    wechatPayMchId: e.WECHAT_PAY_MCH_ID || '',
    wechatPaySerial: e.WECHAT_PAY_SERIAL_NO || '',
    wechatPayPrivateKey: e.WECHAT_PAY_PRIVATE_KEY || e.WECHAT_PAY_PRIVATE_KEY_PATH || '',
    wechatPayApiV3Key: e.WECHAT_PAY_API_V3_KEY || '',
    wechatPayNotifyUrl: e.WECHAT_PAY_NOTIFY_URL || '',
    ...overrides,
  };
  if (
    c.env === 'production' &&
    (c.devAuth ||
      !c.databaseUrl ||
      c.embeddedWorker ||
      c.storageDriver !== 's3' ||
      !productionSecret(c.signingSecret) ||
      !productionSecret(c.encryptionSecret))
  )
    throw new Error(
      'Production requires PostgreSQL, private S3, separate worker, strong secrets and disabled dev auth',
    );
  if (c.env === 'production' && c.paymentProvider === 'mock')
    throw new Error('Mock payments are only available outside production');
  if (
    c.paymentProvider === 'wechat' &&
    (!c.wechatAppId ||
      !c.wechatPayMchId ||
      !c.wechatPaySerial ||
      !c.wechatPayPrivateKey ||
      Buffer.byteLength(c.wechatPayApiV3Key) !== 32 ||
      !/^https:\/\//.test(c.wechatPayNotifyUrl))
  )
    throw new Error(
      'WeChat Pay requires WECHAT_APP_ID, merchant id, certificate serial, private key, a 32-byte APIv3 key and an https notify URL',
    );
  if (c.env === 'production' && c.generationEnabled && !c.arkKey)
    throw new Error('ARK_API_KEY is required before production generation');
  return c;
}

function productionSecret(value: string) {
  return (
    value.length >= 32 &&
    value === value.trim() &&
    !/(local[-_]|replace[-_ ]|change[-_ ]?me|placeholder|your[-_ ]|example[-_ ])/i.test(value) &&
    new Set(value).size >= 8
  );
}
