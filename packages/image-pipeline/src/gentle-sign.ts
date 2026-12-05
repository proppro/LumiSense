import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { AppError } from '../../domain/src/index.js';

const width = 1728, height = 2304, axis = 728;
const scale = 7.2 / 4.7;
let background: Promise<Buffer> | undefined;

function readBackground() {
  background ??= readFile(resolve('packages/image-pipeline/assets/gentle-sign-v13.png'))
    .then((data) => sharp(data).removeAlpha().raw().toBuffer())
    .catch((error) => { background = undefined; throw error; });
  return background;
}

const caption = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
  <g transform="translate(${axis},1755) scale(${scale * 0.93},${scale})" font-family="Arial, sans-serif"
    font-weight="700" font-size="67" letter-spacing="1.1" fill="black" text-anchor="middle">
    <text y="-4">LITTLE MOMENT</text>
    <text y="64">IN PROGRESS</text>
  </g>
</svg>`);

async function prepareStencil(generated: Buffer) {
  const { data, info } = await sharp(generated, { limitInputPixels: 40_000_000 })
    .flatten({ background: 'white' }).greyscale().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  let left = w, top = h, right = -1, bottom = -1, marked = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[y * w + x] > 105) continue;
      left = Math.min(x, left);
      right = Math.max(x, right);
      top = Math.min(y, top);
      bottom = Math.max(y, bottom);
      marked++;
    }
  }
  if (right <= left || bottom <= top || marked < w * h * 0.001 || marked > w * h * 0.75)
    throw new AppError('PROVIDER_INVALID_IMAGE', '这次未能提取清晰的图案，请重新创作', 502);

  const cropWidth = right - left + 1, cropHeight = bottom - top + 1;
  const centerX = (left + right) / 2, centerY = (top + bottom) / 2;
  let envelope = 0;
  // Fit actual ink to the diamond with a margin from all four sloping borders.
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      if (data[y * w + x] > 105) continue;
      envelope = Math.max(envelope, Math.abs(x - centerX) / 74 + Math.abs(y - centerY) / 71);
    }
  }
  const fit = Math.min(528 * scale / cropWidth, 510 * scale / cropHeight, 7.2 / envelope);
  const inkWidth = Math.max(1, Math.round(cropWidth * fit));
  const inkHeight = Math.max(1, Math.round(cropHeight * fit));
  const pixels = await sharp(data, { raw: { width: w, height: h, channels: 1 } })
    .extract({ left, top, width: cropWidth, height: cropHeight })
    .resize(inkWidth, inkHeight).greyscale().raw().toBuffer();
  const ink = Buffer.alloc(inkWidth * inkHeight * 4);
  for (let i = 0; i < pixels.length; i++) ink[i * 4 + 3] = Math.round(clamp((133 - pixels[i]) / 105) * 255);
  return {
    input: ink,
    raw: { width: inkWidth, height: inkHeight, channels: 4 as const },
    left: Math.round(axis - inkWidth / 2),
    top: Math.round(908 - inkHeight / 2),
  };
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (x: number) => Math.max(0, Math.min(1, x));
function grainAt(x: number, y: number) {
  let hash = Math.imul(x ^ 0x56ac65, 0x45d9f3b) ^ Math.imul(y, 0x119de1f3);
  hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b);
  return ((hash ^ (hash >>> 16)) >>> 0) / 0xffffffff;
}
function surfaceNoise(x: number, y: number, size: number) {
  const left = Math.floor(x / size), top = Math.floor(y / size);
  const u = x / size - left, v = y / size - top;
  return mix(
    mix(grainAt(left, top), grainAt(left + 1, top), u),
    mix(grainAt(left, top + 1), grainAt(left + 1, top + 1), u),
    v,
  );
}

export async function renderGentleSign(generated: Buffer) {
  const [base, stencil] = await Promise.all([readBackground(), prepareStencil(generated)]);
  const layers = await sharp({ create: { width, height, channels: 4, background: '#00000000' } })
    .composite([stencil, { input: caption }]).raw().toBuffer();
  const coverage = await sharp(layers, { raw: { width, height, channels: 4 } })
    .extractChannel(3).blur(2.65).raw().toBuffer();
  const frame = Buffer.from(base);
  const pigment = [24, 22, 18];
  for (let pixel = 0; pixel < coverage.length; pixel++) {
    if (coverage[pixel] === 0) continue;
    const x = pixel % width, y = Math.floor(pixel / width);
    const offset = pixel * 3;
    const grain = grainAt(x, y);
    const pitting = surfaceNoise(x + 191, y + 83, 6);
    const sunFade = surfaceNoise(x - 267, y + 151, 68);
    const rubbed = surfaceNoise(x + 89, y - 47, 23);
    const substrate = clamp((frame[offset + 1] - 130) / 90);
    const fleck = Math.max(0, grain * 0.72 + pitting * 0.7 + rubbed * 0.23 - 1.14) * 1.5;
    const opacity = (coverage[pixel] / 255) *
      clamp(0.98 - sunFade * 0.11 - rubbed * 0.063 - grain * 0.035 - substrate * 0.025 - fleck);
    for (let channel = 0; channel < 3; channel++) {
      const surface = frame[offset + channel];
      frame[offset + channel] = mix(surface, pigment[channel] + surface * 0.04, opacity);
    }
  }
  return sharp(frame, { raw: { width, height, channels: 3 } });
}
