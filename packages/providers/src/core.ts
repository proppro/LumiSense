import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { AppError } from '../../domain/src/index.js';
/** Shared provider plumbing: result shape, errors, safe result download and locator encryption. */
export interface ProviderResult {
  imageUrl: string;
  providerRequestId?: string;
  traceId?: string;
}
export interface ImageProvider {
  // Seedream request (see ./seedream/index.ts); the provider validates its own shape.
  generate(referenceUrl: string, config: any): Promise<ProviderResult>;
  download(result: ProviderResult): Promise<Buffer>;
}
export class ProviderError extends AppError {
  constructor(
    code: string,
    message: string,
    public unknownOutcome = false,
    retryable = false,
    public traceId?: string,
  ) {
    super(code, message, 502, retryable);
  }
  detail?: string;
}
function publicAddress(ip: string) {
  if (isIP(ip) === 4) {
    const n = ip.split('.').map(Number);
    return !(
      n[0] === 0 ||
      n[0] === 10 ||
      n[0] === 127 ||
      n[0] >= 224 ||
      (n[0] === 169 && n[1] === 254) ||
      (n[0] === 172 && n[1] >= 16 && n[1] <= 31) ||
      (n[0] === 192 && n[1] === 168) ||
      (n[0] === 100 && n[1] >= 64 && n[1] <= 127)
    );
  }
  const x = ip.toLowerCase();
  return (
    x !== '::1' &&
    x !== '::' &&
    !x.startsWith('fc') &&
    !x.startsWith('fd') &&
    !x.startsWith('fe80') &&
    !x.startsWith('::ffff:')
  );
}
export async function downloadImage(url: string) {
  let target = url;
  for (let redirects = 0; redirects < 4; redirects++) {
    const u = new URL(target);
    if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443'))
      throw new ProviderError('PROVIDER_INVALID_URL', '生成图片地址无效');
    const ips = await lookup(u.hostname, { all: true });
    if (!ips.length || ips.some((x) => !publicAddress(x.address)))
      throw new ProviderError('PROVIDER_INVALID_URL', '生成图片地址无效');
    const r = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(30000) });
    if ([301, 302, 303, 307, 308].includes(r.status)) {
      const location = r.headers.get('location');
      if (!location) throw new Error('Missing redirect');
      target = new URL(location, u).href;
      continue;
    }
    if ([401, 403, 404, 410].includes(r.status))
      throw new ProviderError('PROVIDER_RESULT_EXPIRED', '画作暂存地址已失效，请重新创作');
    if (!r.ok) throw new ProviderError('PROVIDER_DOWNLOAD', '画作下载暂未完成', false, true);
    if (Number(r.headers.get('content-length') || 0) > 20_000_000)
      throw new ProviderError('PROVIDER_INVALID_IMAGE', '生成图片过大');
    if (!r.body) throw new Error('Empty image');
    const reader = r.body.getReader();
    let length = 0;
    const chunks: Uint8Array[] = [];
    for (;;) {
      const x = await reader.read();
      if (x.done) break;
      length += x.value.length;
      if (length > 20_000_000) {
        await reader.cancel();
        throw new ProviderError('PROVIDER_INVALID_IMAGE', '生成图片过大');
      }
      chunks.push(x.value);
    }
    return Buffer.concat(chunks);
  }
  throw new ProviderError('PROVIDER_INVALID_URL', '生成图片重定向过多');
}
export function encryptLocator(value: string, key: string) {
  const iv = randomBytes(12),
    cipher = createCipheriv('aes-256-gcm', createHash('sha256').update(key).digest(), iv);
  const b = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), b]).toString('base64');
}
export function decryptLocator(value: string, key: string) {
  const b = Buffer.from(value, 'base64'),
    decipher = createDecipheriv('aes-256-gcm', createHash('sha256').update(key).digest(), b.subarray(0, 12));
  decipher.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([decipher.update(b.subarray(28)), decipher.final()]).toString('utf8');
}
