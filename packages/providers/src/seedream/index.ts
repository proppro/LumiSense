import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Config } from '../../../runtime/src/config.js';
import type { StyleId } from '../../../contracts/src/index.js';
import { ProviderError, downloadImage, type ImageProvider, type ProviderResult } from '../core.js';

/** Seedream sends the source photo first, followed by bundled style references. */
export type ProviderReferenceMode = 'portrait-3x4' | 'gentle-sign-stencil' | 'comic-angel-photo' | 'source-photo';
export type OutputTreatment = 'red-masthead-source-insets-v1';
interface SeedreamStyleSpec {
  version: string;
  promptVersion?: string;
  references?: string[];
  poster: boolean;
  posterSize?: string;
  ratio?: string;
  reference?: ProviderReferenceMode;
  outputTreatment?: OutputTreatment;
}
export const SEEDREAM_STYLES: Record<StyleId, SeedreamStyleSpec> = {
  watercolor: { version: '1', poster: false },
  lineart: { version: '1', poster: false },
  collage: { version: '1', references: ['style.jpg'], poster: true },
  doodle: { version: '1', references: ['style_street.jpg'], poster: true, reference: 'portrait-3x4' },
  blackboard: { version: '21', promptVersion: 'blackboard-v21', references: ['style.png'], poster: true },
  crayon: { version: '7', promptVersion: 'crayon-v7', references: ['style.jpg'], poster: false },
  oilpaint: { version: '9', promptVersion: 'oilpaint-v9', references: ['style.jpg'], poster: true },
  tag: { version: '6', promptVersion: 'tag-v6', references: ['style.jpg'], poster: true },
  tile: { version: '6', promptVersion: 'tile-v6', references: ['style.jpg'], poster: true },
  newspaper: { version: '3', promptVersion: 'newspaper-v3', references: ['style.jpg'], poster: true },
  'gentle-sign': { version: '13', promptVersion: 'gentle-sign-v13', poster: true, reference: 'gentle-sign-stencil' },
  'comic-angel': { version: '16.5', promptVersion: 'comic-angel-v16-5', references: ['wing-reference.jpg'], poster: true, posterSize: '1728x2304', reference: 'comic-angel-photo' },
  'red-masthead': { version: '2.1', promptVersion: 'red-masthead-v2', references: ['layout.jpg'], poster: true, posterSize: '1664x2496', ratio: '2:3', reference: 'source-photo', outputTreatment: 'red-masthead-source-insets-v1' },
  'sugar-rush': { version: '5', promptVersion: 'sugar-rush-v5', references: ['layout.jpg', 'optics.jpg'], poster: true, reference: 'source-photo' },
  'sketch-diary': { version: '6.13', promptVersion: 'sketch-diary-v6-13', references: ['style-004.jpg', 'style-002.jpg'], poster: true, reference: 'source-photo' },
  'geometric-storybook': { version: '7', promptVersion: 'geometric-storybook-v7', references: ['style.jpg'], poster: true, reference: 'source-photo' },
};
export const styleVersion = (style: StyleId) => SEEDREAM_STYLES[style].version;
export const styleSupportedRatios = (style: StyleId) => [SEEDREAM_STYLES[style].ratio ?? '3:4'];

export type SeedreamStyle = StyleId;
export interface SeedreamConfig {
  provider: 'seedream';
  model: string;
  style: SeedreamStyle;
  /** WIDTHxHEIGHT: fixed for posters, otherwise the closest 2K preset. */
  size: string;
  reference?: ProviderReferenceMode;
  promptVersion?: string;
  /** Kept for job bookkeeping only; Seedream does not take a seed for image-to-image. */
  seed: number;
  /** Local composition only; never sent to the image provider. */
  outputTreatment?: OutputTreatment;
  response_format: 'url';
  watermark: false;
}
export const POSTER_SIZE = '1728x2304';
/** Seedream 2K presets (all within the model's pixel range). */
const SIZES: [string, number][] = [
  ['3024x1296', 21 / 9],
  ['2560x1440', 16 / 9],
  ['2496x1664', 3 / 2],
  ['2304x1728', 4 / 3],
  ['2048x2048', 1],
  ['1728x2304', 3 / 4],
  ['1664x2496', 2 / 3],
  ['1440x2560', 9 / 16],
];
/** Closest supported size to the photo's own shape (3:4 when the shape is unknown). */
export function nearestSize(width: unknown, height: unknown): string {
  const w = Number(width),
    h = Number(height);
  if (!(w > 0 && h > 0)) return POSTER_SIZE;
  const target = Math.log(w / h);
  let best = POSTER_SIZE,
    gap = Infinity;
  for (const [name, value] of SIZES) {
    const d = Math.abs(Math.log(value) - target);
    if (d < gap) [best, gap] = [name, d];
  }
  return best;
}
export function isSeedreamStyle(style: unknown): style is SeedreamStyle {
  return typeof style === 'string' && Object.prototype.hasOwnProperty.call(SEEDREAM_STYLES, style);
}
export function isPosterStyle(style: unknown) {
  return isSeedreamStyle(style) && SEEDREAM_STYLES[style].poster;
}
export function seedreamConfig(
  style: SeedreamStyle,
  c: Pick<Config, 'seedreamModel'>,
  seed: number,
  photo?: { width?: unknown; height?: unknown },
): SeedreamConfig {
  const { poster, posterSize, reference, promptVersion, outputTreatment } = SEEDREAM_STYLES[style];
  return {
    provider: 'seedream',
    model: c.seedreamModel,
    style,
    size: poster ? posterSize ?? POSTER_SIZE : nearestSize(photo?.width, photo?.height),
    ...(reference ? { reference } : {}),
    ...(promptVersion ? { promptVersion } : {}),
    ...(outputTreatment ? { outputTreatment } : {}),
    seed,
    response_format: 'url',
    watermark: false,
  };
}

const assetCache = new Map<SeedreamStyle, Promise<{ prompt: string; references: string[] }>>();
/** Load the final style prompt and ordered references once per process. */
export function seedreamAssets(style: SeedreamStyle, _promptVersion?: string) {
  let cached = assetCache.get(style);
  if (!cached) {
    const dir = resolve('packages/providers/src/seedream', style);
    cached = Promise.all([
      readFile(resolve(dir, 'prompt.txt'), 'utf8'),
      Promise.all((SEEDREAM_STYLES[style].references ?? []).map(async (file) => {
        const image = await readFile(resolve(dir, file));
        const mime = file.endsWith('.png') ? 'image/png' : 'image/jpeg';
        return 'data:' + mime + ';base64,' + image.toString('base64');
      })),
    ]).then(([prompt, references]) => ({ prompt: prompt.trim(), references }));
    cached.catch(() => assetCache.delete(style));
    assetCache.set(style, cached);
  }
  return cached;
}

export function parseSeedreamResponse(body: any, httpStatus: number, traceId?: string): ProviderResult {
  try {
    return parseInner(body, httpStatus, traceId);
  } catch (e) {
    if (e instanceof ProviderError)
      e.detail = `http=${httpStatus} code=${body?.error?.code ?? '-'} ${String(body?.error?.message ?? '').slice(0, 200)}`;
    throw e;
  }
}
function parseInner(body: any, httpStatus: number, traceId?: string): ProviderResult {
  const item = Array.isArray(body?.data) ? body.data[0] : undefined,
    code = String(body?.error?.code || item?.error?.code || '');
  if (/^InputText(?:SensitiveContentDetected|RiskDetection)(?:\.|$)/i.test(code))
    throw new ProviderError(
      'PROVIDER_TEXT_REJECTED',
      '这款样式的创作指令未通过审核，可以保留原照片并换个样式',
      false,
      false,
      traceId,
    );
  if (/Sensitive|Risk|ContentFilter/i.test(code))
    throw new ProviderError(
      'CONTENT_REJECTED',
      '这张照片暂时无法用于创作，请更换照片',
      false,
      false,
      traceId,
    );
  if (httpStatus === 429 || /RateLimit|ServerOverloaded|Throttl/i.test(code))
    throw new ProviderError('PROVIDER_RATE_LIMITED', '创作服务繁忙，请稍后重试', false, true, traceId);
  if (/Overdue|Quota|SetLimitExceeded|Balance/i.test(code))
    throw new ProviderError('PROVIDER_BALANCE', '创作服务额度暂不足', false, false, traceId);
  if (
    httpStatus === 401 ||
    httpStatus === 403 ||
    httpStatus === 404 ||
    /Auth|AccessDenied|NotOpen|NotFound/i.test(code)
  )
    throw new ProviderError('PROVIDER_AUTH', '创作服务暂不可用', false, false, traceId);
  if (httpStatus === 400 || /InvalidParameter|InvalidArgument/i.test(code))
    throw new ProviderError('PROVIDER_PARAMETERS', '创作服务配置需要调整', false, false, traceId);
  // Ark bills only images it returns, so a server error is a plain (retryable) failure.
  if (httpStatus >= 500)
    throw new ProviderError('PROVIDER_FAILED', '这次创作未完成，请稍后重试', false, true, traceId);
  if (httpStatus < 200 || httpStatus >= 300 || code)
    throw new ProviderError('PROVIDER_FAILED', '这次创作未完成，请稍后重试', false, false, traceId);
  if (typeof item?.url !== 'string')
    throw new ProviderError('PROVIDER_OUTCOME_UNKNOWN', '生成结果未完整返回', true, false, traceId);
  return {
    imageUrl: item.url,
    providerRequestId: typeof body.id === 'string' ? body.id : undefined,
    traceId,
  };
}

export class SeedreamProvider implements ImageProvider {
  constructor(private c: Config) {}
  async generate(referenceUrl: string, config: SeedreamConfig): Promise<ProviderResult> {
    if (!this.c.arkKey) throw new ProviderError('PROVIDER_AUTH', '尚未配置创作服务');
    if (!isSeedreamStyle(config.style) || !/^\d{3,4}x\d{3,4}$/.test(String(config.size)))
      throw new ProviderError('PROVIDER_PARAMETERS', '创作服务配置需要调整');
    let style: { prompt: string; references: string[] };
    try {
      style = await seedreamAssets(config.style, config.promptVersion);
    } catch {
      throw new ProviderError('PROVIDER_PARAMETERS', '风格配置缺失，请联系管理员');
    }
    let response: Response;
    try {
      response = await fetch(this.c.arkBaseUrl.replace(/\/+$/, '') + '/images/generations', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + this.c.arkKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: config.model,
          prompt: style.prompt,
          // The user's photo stays first; bundled references only supply drawing style.
          image: style.references.length ? [referenceUrl, ...style.references] : referenceUrl,
          size: config.size,
          response_format: config.response_format,
          watermark: config.watermark,
        }),
        signal: AbortSignal.timeout(this.c.providerTimeout),
      });
    } catch {
      throw new ProviderError('PROVIDER_OUTCOME_UNKNOWN', '创作结果尚未确认，请稍后回来查看', true);
    }
    const trace = response.headers.get('x-request-id') || response.headers.get('x-tt-logid') || undefined;
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      if (!response.ok) return parseSeedreamResponse(null, response.status, trace);
      throw new ProviderError('PROVIDER_OUTCOME_UNKNOWN', '创作结果尚未确认', true, false, trace);
    }
    return parseSeedreamResponse(body, response.status, trace);
  }
  download(result: ProviderResult) {
    return downloadImage(result.imageUrl);
  }
}
