import sharp from 'sharp';
import { AppError } from '../../domain/src/index.js';
const canvasWidth = 1728;
const canvasHeight = 2304;
const frameHeight = Math.round(canvasHeight * 0.58);
const frameCenter = canvasHeight * 0.57;
const contentWidth = canvasWidth * 0.82;

export async function frameSketchDiary(generated: Buffer) {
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
  const scale = Math.min(frameHeight / groupHeight, contentWidth / (right - left + 1));
  const groupTop = frameCenter - groupHeight * scale / 2;
  const padding = Math.min(24, Math.floor(canvasWidth * 0.08 / scale));
  const x0 = Math.max(0, left - padding), x1 = Math.min(info.width, right + padding + 1);
  const y0 = Math.max(0, top - padding), y1 = Math.min(info.height, bottom + padding + 1);
  const input = await sharp(generated).extract({ left: x0, top: y0, width: x1 - x0, height: y1 - y0 })
    .resize({ width: Math.max(1, Math.round((x1 - x0) * scale)) })
    .linear(255 / 252, 0).png().toBuffer();
  const layer = {
    input,
    left: Math.round(canvasWidth / 2 + (x0 - (left + right + 1) / 2) * scale),
    top: Math.round(groupTop + (y0 - top) * scale),
  };
  return sharp({ create: { width: canvasWidth, height: canvasHeight, channels: 3, background: '#fff' } })
    .composite([layer]).jpeg({ quality: 96, chromaSubsampling: '4:4:4' }).toBuffer();
}
