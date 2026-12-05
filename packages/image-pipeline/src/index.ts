import sharp from 'sharp';
import { signGuide } from './sign-guide.js';
import { frameSketchDiary } from './sketch-diary.js';
import { renderGentleSign } from './gentle-sign.js';
import { MASTHEAD_INSETS, renderMastheadInsets } from './red-masthead.js';
import { AppError } from '../../domain/src/index.js';
export const TEMPLATE = {
  version: 'photo-art-v1',
  width: 1536,
  height: 2048,
  padding: 72,
  slotWidth: 1392,
  slotHeight: 932,
  gap: 40,
  paper: '#F7F1E5',
} as const;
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
  const meta = await sharp(data, { limitInputPixels: 40_000_000 }).metadata();
  if (!meta.width || !meta.height || !['jpeg', 'png', 'webp'].includes(meta.format || ''))
    throw new AppError('PROVIDER_INVALID_IMAGE', '生成图片无法读取', 502);
  return sharp(data, { limitInputPixels: 40_000_000 })
    .rotate()
    .flatten({ background: TEMPLATE.paper })
    .toColourspace('srgb')
    .jpeg({ quality: 94 })
    .toBuffer();
}
/**
 * Painting-only output. The provider returns its closest preset ratio; trim that small difference
 * (centre crop) so the painting keeps the photo's exact shape. Large mismatches are left untouched.
 */
export async function finishPainting(source: Buffer, generated: Buffer, followSource = true, promptVersion?: string, outputTreatment?: string) {
  const stencil = promptVersion === 'gentle-sign-v13';
  const sourceGuard = promptVersion === 'comic-angel-v13' || promptVersion === 'comic-angel-v14';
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
  if (sourceGuard) image = await preserveSourceTail(source, image, generated);
  if (promptVersion === 'red-masthead-v2' && outputTreatment === MASTHEAD_INSETS)
    image = sharp((await renderMastheadInsets(source, generated)).painting);
  const compactSketchDiary = promptVersion === 'sketch-diary-v6-5' || promptVersion === 'sketch-diary-v6-6' || promptVersion === 'sketch-diary-v6-7' || promptVersion === 'sketch-diary-v6-8' || promptVersion === 'sketch-diary-v6-9' || promptVersion === 'sketch-diary-v6-10' || promptVersion === 'sketch-diary-v6-11';
  const untitledSketchDiary = promptVersion === 'sketch-diary-v6-13' || promptVersion === 'sketch-diary-v6-14';
  const illustrationOnly = untitledSketchDiary || promptVersion === 'sketch-diary-v6-12';
  const sketchDiary = illustrationOnly || compactSketchDiary || promptVersion === 'sketch-diary-v6-1' || promptVersion === 'sketch-diary-v6-2' || promptVersion === 'sketch-diary-v6-3' || promptVersion === 'sketch-diary-v6-4';
  const painting = sketchDiary
    ? await frameSketchDiary(generated, untitledSketchDiary ? 'untitled' : illustrationOnly ? 'illustration' : compactSketchDiary ? 'compact' : 'reviewed')
    : await image.flatten({ background: TEMPLATE.paper })
      .jpeg({ quality: 94, ...(stencil ? { chromaSubsampling: '4:4:4' } : {}) }).toBuffer();
  const thumbnail = await sharp(painting).resize({ width: 480 }).jpeg({ quality: 84 }).toBuffer();
  return { painting, thumbnail };
}

/**
 * Comic-angel v13 keeps an ambiguous lower frame anchored to the user's source pixels.
 * The soft transition avoids a hard seam while preventing generated anatomy from replacing
 * the source where the original crop does not establish a visible subject boundary.
 */
async function preserveSourceTail(source: Buffer, image: sharp.Sharp, generatedBuffer: Buffer) {
  const generated = await image.png().toBuffer();
  const { width = 0, height = 0 } = await sharp(generated).metadata();
  if (!width || !height) return sharp(generated);
  const sourceFrame = await sharp(source)
    .resize(width, height, { fit: 'fill' })
    .png()
    .toBuffer();
  const top = Math.round(height * 0.62);
  const feather = Math.max(1, Math.round(height * 0.06));
  const fade = Math.min(1, feather / Math.max(1, height - top));
  const maskSvg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs><linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="black"/><stop offset="${fade}" stop-color="white"/><stop offset="1" stop-color="white"/></linearGradient></defs><rect y="${top}" width="${width}" height="${height - top}" fill="url(#fade)"/></svg>`,
  );
  const alpha = await sharp(maskSvg).extractChannel(0).png().toBuffer();
  const sourceRgba = await sharp(sourceFrame).joinChannel(alpha).png().toBuffer();
  const base = sharp(generated).composite([{ input: sourceRgba }]);
  const ink = await generatedInkAtSourceEdges(sourceFrame, generatedBuffer, width, height, top);
  return base.composite([{ input: ink, left: 0, top: 0 }]);
}

async function generatedInkAtSourceEdges(sourceFrame: Buffer, generated: Buffer, width: number, height: number, top: number) {
  const lowWidth = 1024;
  const lowHeight = Math.max(1, Math.round(height * lowWidth / width));
  const [sourceRaw, generatedRaw] = await Promise.all([
    sharp(sourceFrame).resize(lowWidth, lowHeight, { fit: 'fill' }).removeAlpha().raw().toBuffer(),
    sharp(generated).resize(lowWidth, lowHeight, { fit: 'fill' }).removeAlpha().raw().toBuffer(),
  ]);
  const mask = Buffer.alloc(lowWidth * lowHeight);
  const start = Math.floor(top / height * lowHeight);
  const at = (x: number, y: number) => (y * lowWidth + x) * 3;
  for (let y = Math.max(1, start); y < lowHeight - 1; y++) {
    for (let x = 1; x < lowWidth - 1; x++) {
      const i = at(x, y);
      const generatedDark = Math.max(generatedRaw[i], generatedRaw[i + 1], generatedRaw[i + 2]) < 90;
      if (!generatedDark) continue;
      let sourceEdge = false;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const j = at(x + dx, y + dy);
        if (Math.max(
          Math.abs(sourceRaw[i] - sourceRaw[j]),
          Math.abs(sourceRaw[i + 1] - sourceRaw[j + 1]),
          Math.abs(sourceRaw[i + 2] - sourceRaw[j + 2]),
        ) > 30) {
          sourceEdge = true;
          break;
        }
      }
      if (sourceEdge) mask[y * lowWidth + x] = 230;
    }
  }
  const dilated = Buffer.from(mask);
  for (let y = Math.max(1, start); y < lowHeight - 1; y++) {
    for (let x = 1; x < lowWidth - 1; x++) {
      if (!mask[y * lowWidth + x]) continue;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) dilated[(y + dy) * lowWidth + x + dx] = 230;
      }
    }
  }
  const alpha = await sharp(dilated, { raw: { width: lowWidth, height: lowHeight, channels: 1 } })
    .resize(width, height, { kernel: 'cubic' }).blur(0.3).png().toBuffer();
  return sharp({ create: { width, height, channels: 3, background: { r: 20, g: 20, b: 20 } } })
    .joinChannel(alpha).png().toBuffer();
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
/** The approved v7 guide keeps every edge of the source and never stretches or mirrors it. */
export async function blackboardGuide(data: Buffer) {
  const width = 1728, height = 2304;
  const scaled = await sharp(data, { limitInputPixels: 40_000_000 })
    .rotate()
    .resize({ width: Math.round(width * 0.82), height: Math.round(height * 0.56), fit: 'inside' })
    .grayscale()
    .png()
    .toBuffer({ resolveWithObject: true });
  return sharp({ create: { width, height, channels: 3, background: '#1b2c27' } })
    .composite([{
      input: scaled.data,
      left: Math.round((width - scaled.info.width) / 2),
      top: Math.round(height * 0.62 - scaled.info.height / 2),
    }])
    .png()
    .toBuffer();
}
/** Shared by the worker and real-provider validation CLI. Input is the normalized source photo. */
export async function prepareProviderReference(
  normalized: Buffer,
  mode?: 'portrait-3x4' | 'blackboard-3x4-v7' | 'gentle-sign-3x4' | 'gentle-sign-stencil' | 'comic-angel-photo' | 'source-photo',
) {
  if (mode === 'source-photo' || mode === 'comic-angel-photo') return photoReference(normalized);
  if (mode === 'blackboard-3x4-v7') return blackboardGuide(normalized);
  if (mode === 'gentle-sign-3x4') return signGuide(normalized);
  if (mode === 'gentle-sign-stencil')
    return sharp(normalized).resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 94 }).toBuffer();
  const { reference } = await normalizePhoto(normalized);
  return mode === 'portrait-3x4' ? padToPortrait(reference) : reference;
}
export async function compose(source: Buffer, generated: Buffer) {
  const { width, height, padding, slotWidth, slotHeight, gap, paper } = TEMPLATE;
  const slot = (b: Buffer) =>
    sharp(b)
      .resize(slotWidth, slotHeight, { fit: 'contain', background: paper })
      .flatten({ background: paper })
      .jpeg({ quality: 94 })
      .toBuffer();
  const [photo, painting] = await Promise.all([slot(source), slot(generated)]);
  // Deterministic, subtle paper grain; no random output and no cropping of the artwork.
  const grain = Buffer.from(
    `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg"><filter id="p"><feTurbulence type="fractalNoise" baseFrequency=".4" numOctaves="2" seed="8"/><feColorMatrix type="saturate" values="0"/></filter><rect width="100%" height="100%" opacity=".035" filter="url(#p)"/></svg>`,
  );
  const composite = await sharp({ create: { width, height, channels: 3, background: paper } })
    .composite([
      { input: grain },
      { input: photo, left: padding, top: padding },
      { input: painting, left: padding, top: padding + slotHeight + gap },
    ])
    .jpeg({ quality: 92 })
    .toBuffer();
  const thumbnail = await sharp(composite).resize({ width: 480 }).jpeg({ quality: 84 }).toBuffer();
  return { painting, composite, thumbnail };
}
