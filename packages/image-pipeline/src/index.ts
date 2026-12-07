import sharp from 'sharp';
import type { ProviderReferenceMode } from '../../providers/src/seedream/index.js';
import { frameSketchDiary } from './sketch-diary.js';
import { renderGentleSign } from './gentle-sign.js';
import { MASTHEAD_INSETS, renderMastheadInsets } from './red-masthead.js';
import { AppError } from '../../domain/src/index.js';
export const TEMPLATE = { version: 'photo-art-v1', paper: '#F7F1E5' } as const;
export async function normalizePhoto(data: Buffer) {
  if (data.length > 10_000_000) throw new AppError('IMAGE_TOO_LARGE', '照片大小不能超过 10MB', 413);
  let meta: sharp.Metadata;
  try {
    meta = await sharp(data, { limitInputPixels: 40_000_000 }).metadata();
  } catch {
    throw new AppError('UNSUPPORTED_IMAGE', '这张照片无法读取，请选择 JPEG 或 PNG 图片', 422);
  }
  if (!['jpeg', 'png'].includes(meta.format || '') || !meta.width || !meta.height || (meta.pages || 1) > 1)
    throw new AppError('UNSUPPORTED_IMAGE', '请选择单张 JPEG 或 PNG 图片', 422);
  if (Math.min(meta.width, meta.height) < 256)
    throw new AppError('IMAGE_LOW_RESOLUTION', '照片分辨率太低（短边至少 256 像素），请换一张更清晰的照片', 422);
  const normalized = await sharp(data, { limitInputPixels: 40_000_000 })
    .rotate()
    .resize({ width: 4096, height: 4096, fit: 'inside', withoutEnlargement: true })
    .toColourspace('srgb')
    .flatten({ background: TEMPLATE.paper })
    .jpeg({ quality: 94 })
    .toBuffer();
  return { normalized, reference: await photoReference(normalized) };
}

async function photoReference(normalized: Buffer) {
  const reference = await sharp(normalized)
    .resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 88 })
    .toBuffer();
  if (reference.length >= 8_000_000)
    throw new AppError('IMAGE_TOO_LARGE', '照片无法压缩到生成要求，请更换照片', 422);
  return reference;
}
export async function validateGenerated(data: Buffer) {
  if (data.length > 20_000_000) throw new AppError('PROVIDER_INVALID_IMAGE', '生成图片过大', 502);
  try {
    const meta = await sharp(data, { limitInputPixels: 40_000_000 }).metadata();
    if (!meta.width || !meta.height || !['jpeg', 'png', 'webp'].includes(meta.format || ''))
      throw new Error('Invalid generated image metadata');
    return await sharp(data, { limitInputPixels: 40_000_000 })
      .rotate()
      .flatten({ background: TEMPLATE.paper })
      .toColourspace('srgb')
      .jpeg({ quality: 94 })
      .toBuffer();
  } catch {
    throw new AppError('PROVIDER_INVALID_IMAGE', '生成图片无法读取，请重新创作', 502);
  }
}
/**
 * Painting-only output. The provider returns its closest preset ratio; trim that small difference
 * (centre crop) so the painting keeps the photo's exact shape. Large mismatches are left untouched.
 */
export async function finishPainting(source: Buffer, generated: Buffer, followSource = true, promptVersion?: string, outputTreatment?: string) {
  const stencil = promptVersion === 'gentle-sign-v13';
  let image = stencil ? await renderGentleSign(generated) : sharp(generated, { limitInputPixels: 40_000_000 });
  // Poster styles keep their own frame.
  if (followSource && !stencil) {
    const [s, g] = await Promise.all([sharp(source).metadata(), sharp(generated).metadata()]);
    if (s.width && s.height && g.width && g.height) {
      const target = s.width / s.height,
        current = g.width / g.height,
        gap = Math.abs(Math.log(target / current));
      if (gap > 0.002 && gap < Math.log(1.4)) {
        const width = current > target ? Math.round(g.height * target) : g.width,
          height = current > target ? g.height : Math.round(g.width / target);
        image = image.extract({
          left: Math.floor((g.width - width) / 2),
          top: Math.floor((g.height - height) / 2),
          width,
          height,
        });
      }
    }
  }
  if (promptVersion === 'red-masthead-v2' && outputTreatment === MASTHEAD_INSETS)
    image = sharp((await renderMastheadInsets(source, generated)).painting);
  const painting = promptVersion?.startsWith('sketch-diary-')
    ? await frameSketchDiary(generated)
    : await image.flatten({ background: TEMPLATE.paper })
      .jpeg({ quality: 94, ...(stencil ? { chromaSubsampling: '4:4:4' } : {}) }).toBuffer();
  const thumbnail = await sharp(painting).resize({ width: 480 }).jpeg({ quality: 84 }).toBuffer();
  return { painting, thumbnail };
}

/**
 * 3:4 photo for the doodle style (1080×1440): a narrow photo keeps every person and gets
 * softly blurred sides from its own colours; a wider photo is centre-cropped.
 */
export async function padToPortrait(data: Buffer) {
  const W = 1080,
    H = 1440;
  const upright = await sharp(data, { limitInputPixels: 40_000_000 }).rotate().toBuffer();
  const { width: w = 0, height: h = 0 } = await sharp(upright).metadata();
  if (!w || !h) throw new AppError('UNSUPPORTED_IMAGE', '这张照片无法读取', 422);
  if (w / h < 0.75) {
    const tiny = await sharp(upright).resize(24, 32, { fit: 'fill' }).png().toBuffer();
    const background = await sharp(tiny).resize(W, H, { fit: 'fill', kernel: 'cubic' }).blur(6).toBuffer();
    const front = await sharp(upright).resize({ height: H }).toBuffer(),
      frontWidth = (await sharp(front).metadata()).width || W;
    return sharp(background)
      .composite([{ input: front, left: Math.max(0, Math.round((W - frontWidth) / 2)), top: 0 }])
      .flatten({ background: TEMPLATE.paper })
      .jpeg({ quality: 92 })
      .toBuffer();
  }
  const cropWidth = Math.min(w, Math.round(h * 0.75));
  return sharp(upright)
    .extract({ left: Math.floor((w - cropWidth) / 2), top: 0, width: cropWidth, height: h })
    .resize(W, H, { fit: 'fill' })
    .flatten({ background: TEMPLATE.paper })
    .jpeg({ quality: 92 })
    .toBuffer();
}
/** Shared by the worker and real-provider validation CLI. Input is the normalized source photo. */
export async function prepareProviderReference(
  normalized: Buffer,
  mode?: ProviderReferenceMode,
) {
  if (mode === 'source-photo' || mode === 'comic-angel-photo') return photoReference(normalized);
  if (mode === 'gentle-sign-stencil')
    return sharp(normalized).resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 94 }).toBuffer();
  const { reference } = await normalizePhoto(normalized);
  return mode === 'portrait-3x4' ? padToPortrait(reference) : reference;
}
