import sharp from 'sharp';
import { AppError } from '../../domain/src/index.js';
import { harmonizeTitleInk } from './sketch-diary-colors.js';

const canvasWidth = 1728;
const canvasHeight = 2304;
const contentHeight = Math.round(canvasHeight * 0.70);
const contentWidth = canvasWidth * 0.82;
const compactGap = Math.round(canvasHeight * 0.033);

// The approved layout may add space between title and art when a wide illustration
// reaches its width limit. Only split in a completely empty band.
function titleBreak(inkPerRow: Uint32Array, top: number, height: number) {
  const start = top + Math.floor(height * 0.08);
  const end = top + Math.floor(height * 0.45);
  let run = 0, longest = 0, split: number | undefined;
  for (let y = start; y <= end; y++) {
    run = inkPerRow[y] === 0 ? run + 1 : 0;
    if (run >= 15 && run > longest) {
      longest = run;
      split = y - Math.floor(run / 2);
    }
  }
  return split;
}

function findTitleAndArt(rows: Uint32Array, top: number, bottom: number) {
  const minGap = Math.max(15, Math.round((bottom - top + 1) * 0.018));
  let start = top;
  let longest = minGap - 1;
  let bands: [number, number][] | undefined;
  for (let y = top; y <= bottom; y++) {
    if (rows[y] === 0) continue;
    const gap = y - start;
    const upperHeight = start - top;
    const lowerHeight = bottom - y + 1;
    if (gap > longest && Math.min(upperHeight, lowerHeight) <= 0.45 * Math.max(upperHeight, lowerHeight)) {
      const upper: [number, number] = [top, start];
      const lower: [number, number] = [y, bottom + 1];
      bands = upperHeight < lowerHeight ? [upper, lower] : [lower, upper];
      longest = gap;
    }
    start = y + 1;
  }
  return bands;
}

export async function frameSketchDiary(generated: Buffer, layout: 'reviewed' | 'compact' | 'illustration' | 'untitled' = 'reviewed') {
  const { data, info } = await sharp(generated).toColourspace('srgb').removeAlpha().raw()
    .toBuffer({ resolveWithObject: true });
  const inkPerRow = new Uint32Array(info.height);
  let left = info.width, right = -1;
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      const i = (y * info.width + x) * info.channels;
      if (Math.min(data[i], data[i + 1], data[i + 2]) >= 236) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      inkPerRow[y]++;
    }
  }
  const top = inkPerRow.findIndex(count => count >= 3);
  let bottom = info.height - 1;
  while (bottom >= top && bottom >= 0 && inkPerRow[bottom] < 3) bottom--;
  if (top < 0 || right < left) throw new AppError('PROVIDER_INVALID_IMAGE', '生成的手绘小记没有可见内容', 502);

  const groupHeight = bottom - top + 1;
  const compactBands = layout === 'compact' ? findTitleAndArt(inkPerRow, top, bottom) : undefined;
  const inkHeight = compactBands?.reduce((height, [from, to]) => height + to - from, 0) ?? groupHeight;
  // Keep the approved illustration footprint when its heading is removed.
  const frameHeight = layout === 'untitled' ? Math.round(canvasHeight * 0.58) : contentHeight;
  const frameCenter = canvasHeight * (layout === 'untitled' ? 0.57 : 0.5);
  const availableHeight = frameHeight - (compactBands ? compactGap : 0);
  const scale = Math.min(availableHeight / inkHeight, contentWidth / (right - left + 1));
  const extraGap = Math.max(0, Math.round(contentHeight - groupHeight * scale));
  const split = layout === 'reviewed' && extraGap > 2 ? titleBreak(inkPerRow, top, groupHeight) : undefined;
  const separation = split === undefined ? 0 : extraGap;
  const groupTop = frameCenter - (inkHeight * scale + (compactBands ? compactGap : separation)) / 2;
  const padding = Math.min(24, Math.floor(canvasWidth * 0.08 / scale));
  const x0 = Math.max(0, left - padding), x1 = Math.min(info.width, right + padding + 1);
  const y0 = Math.max(0, top - padding), y1 = Math.min(info.height, bottom + padding + 1);
  let segments = split === undefined
    ? [[y0, y1, groupTop + (y0 - top) * scale]]
    : [[y0, split, groupTop + (y0 - top) * scale], [split, y1, groupTop + (split - top) * scale + separation]];
  let source = () => sharp(generated);
  if (compactBands) {
    // Trim only the confirmed white separator and keep the artwork's internal geometry.
    const [title, artwork] = compactBands;
    harmonizeTitleInk(data, info.width, title, artwork);
    source = () => sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } });
    const sourceGap = Math.max(title[0], artwork[0]) - Math.min(title[1], artwork[1]);
    const verticalPadding = Math.min(padding, Math.floor(sourceGap / 2), Math.floor(compactGap / (3 * scale)));
    let nextTop = groupTop;
    segments = compactBands.map(([from, to]) => {
      const paddedFrom = Math.max(0, from - verticalPadding);
      const paddedTo = Math.min(info.height, to + verticalPadding);
      const segment = [paddedFrom, paddedTo, nextTop - (from - paddedFrom) * scale];
      nextTop += Math.round((to - from) * scale) + compactGap;
      return segment;
    });
  }
  const layers: sharp.OverlayOptions[] = [];
  for (const [from, to, segmentTop] of segments) {
    const input = await source().extract({ left: x0, top: from, width: x1 - x0, height: to - from })
      .resize({ width: Math.max(1, Math.round((x1 - x0) * scale)) })
      .linear(255 / 252, 0).png().toBuffer();
    layers.push({
      input,
      left: Math.round(canvasWidth / 2 + (x0 - (left + right + 1) / 2) * scale),
      top: Math.round(segmentTop),
    });
  }
  return sharp({ create: { width: canvasWidth, height: canvasHeight, channels: 3, background: '#fff' } })
    .composite(layers).jpeg({ quality: 96, chromaSubsampling: '4:4:4' }).toBuffer();
}
