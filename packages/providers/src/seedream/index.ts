import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Config } from '../../../runtime/src/config.js';
import type { StyleId } from '../../../contracts/src/index.js';
import { ProviderError, downloadImage, type ImageProvider, type ProviderResult } from '../core.js';

/**
 * Volcengine Ark · Seedream image generation for every style. One request per work:
 * image 1 is the user's photo; fixed-frame styles append their style references.
 * Prompt text (and the optional reference) live in packages/providers/src/seedream/<style>/.
 */
interface SeedreamStyleSpec {
  dir: string;
  references?: string[];
  /** Poster styles keep a fixed frame, defaulting to 3:4. */
  poster: boolean;
  posterSize?: string;
}
export const SEEDREAM_STYLES: Record<StyleId, SeedreamStyleSpec> = {
  watercolor: { dir: 'watercolor', poster: false },
  lineart: { dir: 'lineart', poster: false },
  collage: { dir: 'collage', references: ['style.jpg'], poster: true },
  doodle: { dir: 'doodle', references: ['style_street.jpg'], poster: true },
  blackboard: { dir: 'blackboard', references: ['style.png'], poster: true },
  crayon: { dir: 'crayon', references: ['style.jpg'], poster: false },
  oilpaint: { dir: 'oilpaint', references: ['style.jpg'], poster: true },
  tag: { dir: 'tag/review-v6', references: ['style.jpg'], poster: true },
  tile: { dir: 'tile/v6', references: ['style.jpg'], poster: true },
  newspaper: { dir: 'newspaper/v3', references: ['style.jpg'], poster: true },
  'gentle-sign': { dir: 'gentle-sign/v13', poster: true },
  'comic-angel': { dir: 'comic-angel/v16-5', references: ['wing-reference.jpg'], poster: true, posterSize: '1728x2304' },
  'red-masthead': { dir: 'red-masthead/v2', references: ['layout.jpg'], poster: true, posterSize: '1664x2496' },
  'sketch-diary': { dir: 'sketch-diary/v6-1', references: ['style-004.jpg', 'style-001.jpg', 'style-002.jpg'], poster: true },
  'sugar-rush': { dir: 'sugar-rush/v5', references: ['layout.jpg', 'optics.jpg'], poster: true },
  'geometric-storybook': { dir: 'geometric-storybook/v7', references: ['style.jpg'], poster: true },
};
export type SeedreamStyle = StyleId;
export interface SeedreamConfig {
  provider: 'seedream';
  model: string;
  style: SeedreamStyle;
  /** WIDTHxHEIGHT: fixed for posters, otherwise the 2K preset closest to the photo's shape. */
  size: string;
  /** Doodle crops/pads; legacy blackboard v7 uses a guide. V8/v21 send the original photo. */
  reference?: 'portrait-3x4' | 'blackboard-3x4-v7' | 'gentle-sign-3x4' | 'gentle-sign-stencil' | 'comic-angel-photo' | 'source-photo';
  /** Saved jobs retain their version's prompt and references on retry. */
  promptVersion?: 'blackboard-v7' | 'blackboard-v8' | 'blackboard-v21' | 'crayon-v7' | 'oilpaint-v9' | 'tag-v6' | 'tile-v1' | 'tile-v2' | 'tile-v3' | 'tile-v4' | 'tile-v5' | 'tile-v6' | 'newspaper-v3' | 'gentle-sign-v4' | 'gentle-sign-v13' | 'comic-angel-v15' | 'comic-angel-v16-5' | 'red-masthead-v2' | 'sugar-rush-v5' | 'sketch-diary-v6-1' | 'sketch-diary-v6-2' | 'sketch-diary-v6-3' | 'sketch-diary-v6-4' | 'sketch-diary-v6-5' | 'sketch-diary-v6-6' | 'sketch-diary-v6-7' | 'sketch-diary-v6-8' | 'sketch-diary-v6-9' | 'sketch-diary-v6-10' | 'sketch-diary-v6-11' | 'sketch-diary-v6-12' | 'sketch-diary-v6-13' | 'sketch-diary-v6-14' | 'geometric-storybook-v7';
  /** Kept for job bookkeeping only; Seedream does not take a seed for image-to-image. */
  seed: number;
  /** Local-only composition version; never sent to the image provider. Retries keep this value. */
  outputTreatment?: 'red-masthead-source-insets-v1';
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
  c: Config,
  seed: number,
  photo?: { width?: unknown; height?: unknown },
): SeedreamConfig {
  return {
    provider: 'seedream',
    model: c.seedreamModel,
    style,
    size: isPosterStyle(style)
      ? (SEEDREAM_STYLES[style].posterSize ?? POSTER_SIZE)
      : nearestSize(photo?.width, photo?.height),
    ...(style === 'doodle' ? { reference: 'portrait-3x4' as const } : {}),
    ...(style === 'blackboard'
      ? { promptVersion: 'blackboard-v21' as const }
      : {}),
    ...(style === 'crayon' ? { promptVersion: 'crayon-v7' as const } : {}),
    ...(style === 'oilpaint' ? { promptVersion: 'oilpaint-v9' as const } : {}),
    ...(style === 'tag' ? { promptVersion: 'tag-v6' as const } : {}),
    ...(style === 'tile' ? { promptVersion: 'tile-v6' as const } : {}),
    ...(style === 'newspaper' ? { promptVersion: 'newspaper-v3' as const } : {}),
    ...(style === 'gentle-sign'
      ? { reference: 'gentle-sign-stencil' as const, promptVersion: 'gentle-sign-v13' as const }
      : {}),
    ...(style === 'comic-angel'
      ? { reference: 'comic-angel-photo' as const, promptVersion: 'comic-angel-v16-5' as const }
      : {}),
    ...(style === 'red-masthead'
      ? { reference: 'source-photo' as const, promptVersion: 'red-masthead-v2' as const, outputTreatment: 'red-masthead-source-insets-v1' as const }
      : {}),
    ...(style === 'sketch-diary'
      ? { reference: 'source-photo' as const, promptVersion: 'sketch-diary-v6-13' as const }
      : {}),
    ...(style === 'sugar-rush'
      ? { reference: 'source-photo' as const, promptVersion: 'sugar-rush-v5' as const }
      : {}),
    ...(style === 'geometric-storybook'
      ? { reference: 'source-photo' as const, promptVersion: 'geometric-storybook-v7' as const }
      : {}),
    seed,
    response_format: 'url',
    watermark: false,
  };
}

const assetCache = new Map<string, Promise<{ prompt: string; references: string[] }>>();
/** Prompt (+ optional style reference) from packages/providers/src/seedream/<style>/, read once per process. */
export function seedreamAssets(style: SeedreamStyle, promptVersion?: SeedreamConfig['promptVersion']) {
  const key = `${style}:${promptVersion || 'legacy'}`;
  let cached = assetCache.get(key);
  if (!cached) {
    const s = style === 'blackboard' && !promptVersion
      ? { dir: 'blackboard/legacy-v2', references: ['style-1.png', 'style-2.png', 'style-3.png'] }
      : style === 'blackboard' && promptVersion === 'blackboard-v7'
        ? { dir: 'blackboard/legacy-v7', references: ['style-02.png', 'style-04.png'] }
        : style === 'blackboard' && promptVersion === 'blackboard-v8'
          ? { dir: 'blackboard/legacy-v8', references: [] }
        : style === 'tag' && promptVersion === 'tag-v6'
          ? { dir: 'tag/review-v6', references: ['style.jpg'] }
        : style === 'geometric-storybook' && promptVersion === 'geometric-storybook-v7'
          ? { dir: 'geometric-storybook/v7', references: ['style.jpg'] }
        : style === 'gentle-sign' && (!promptVersion || promptVersion === 'gentle-sign-v4')
          ? { dir: 'gentle-sign/v4', references: ['style.jpg'] }
        : style === 'tile' && (promptVersion === 'tile-v1' || promptVersion === 'tile-v2' || promptVersion === 'tile-v3' || promptVersion === 'tile-v4' || promptVersion === 'tile-v5' || promptVersion === 'tile-v6')
          ? { dir: 'tile/' + promptVersion.slice('tile-'.length), references: ['style.jpg'] }
        : style === 'comic-angel' && promptVersion !== 'comic-angel-v16-5'
          ? { dir: 'comic-angel/v15', references: ['wing-reference.jpg'] }
        : SEEDREAM_STYLES[style],
      dir = resolve('packages/providers/src/seedream', s.dir);
    const promptFile = style === 'sketch-diary' && promptVersion && /^sketch-diary-v6-(?:[2-9]|1[0-4])$/.test(promptVersion)
      ? `prompt-${promptVersion.slice('sketch-diary-'.length)}.txt`
      : 'prompt.txt';
    const referenceFiles = s.references ?? [];
    const references = style === 'sketch-diary' && promptVersion === 'sketch-diary-v6-14'
      ? ['style-details-v6-14.jpg', 'style-002.jpg']
      : style === 'sketch-diary' && (promptVersion === 'sketch-diary-v6-12' || promptVersion === 'sketch-diary-v6-13')
      ? ['style-004.jpg', 'style-002.jpg']
      : style === 'sketch-diary' && promptVersion === 'sketch-diary-v6-8'
        ? ['style-004.jpg', 'lettering-v6-7.jpg']
        : style === 'sketch-diary' && (promptVersion === 'sketch-diary-v6-7' || promptVersion === 'sketch-diary-v6-9' || promptVersion === 'sketch-diary-v6-10' || promptVersion === 'sketch-diary-v6-11')
          ? referenceFiles.map(file => file === 'style-001.jpg' ? 'lettering-v6-7.jpg' : file)
          : referenceFiles;
    cached = Promise.all([
      readFile(resolve(dir, promptFile), 'utf8'),
      Promise.all(references.map(async (file) => {
        const image = await readFile(resolve(dir, file));
        const mime = file.endsWith('.png') ? 'image/png' : 'image/jpeg';
        return `data:${mime};base64,` + image.toString('base64');
      })),
    ]).then(([prompt, references]) => ({
      prompt: prompt.trim(),
      references,
    }));
    cached.catch(() => assetCache.delete(key));
    assetCache.set(key, cached);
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
      throw new ProviderError('PROVIDER_OUTCOME_UNKNOWN', '创作结果尚未确认', true, false, trace);
    }
    return parseSeedreamResponse(body, response.status, trace);
  }
  download(result: ProviderResult) {
    return downloadImage(result.imageUrl);
  }
}
