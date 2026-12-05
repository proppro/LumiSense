import sharp from 'sharp';

export const MASTHEAD_INSETS = 'red-masthead-source-insets-v1' as const;
type Rect = { left: number; top: number; width: number; height: number };
type Pixels = { data: Buffer; width: number; height: number };
export type InsetPlacement = { frame: Rect; crop: Rect; matchScore: number };

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
async function pixels(data: Buffer, maxEdge?: number): Promise<Pixels> {
  let s = sharp(data).rotate().removeAlpha().toColourspace('srgb');
  if (maxEdge) s = s.resize({ width: maxEdge, height: maxEdge, fit: 'inside', withoutEnlargement: true });
  const r = await s.raw().toBuffer({ resolveWithObject: true });
  return { data: r.data, width: r.info.width, height: r.info.height };
}

/** Recognize the thin red rules, not red clothes or text. Frame coordinates come from this result. */
function framesIn(p: Pixels): Rect[] {
  const { data, width: w, height: h } = p;
  const red = (x: number, y: number) => {
    const i = (y * w + x) * 3, r = data[i], g = data[i + 1], b = data[i + 2];
    return r > 55 && g < r * 0.55 && b < r * 0.65;
  };
  const vSupport = (x: number, y: number, height: number) => {
    let n = 0;
    for (let j = y; j < Math.min(h, y + height); j++) {
      if ([-2, -1, 0, 1, 2].some(dx => red(clamp(x + dx, 0, w - 1), j))) n++;
    }
    return n / height;
  };
  const found: Rect[] = [];
  const hSupport = (x: number, y: number, width: number) => {
    let n = 0;
    for (let j = x; j < Math.min(w, x + width); j++) {
      if ([-2, -1, 0, 1, 2].some(dy => red(j, clamp(y + dy, 0, h - 1)))) n++;
    }
    return n / width;
  };
  for (const zone of [
    { x0: 0.015, x1: 0.28, y0: 0.36, y1: 0.66, minW: 0.07, maxW: 0.19, vertical: true },
    { x0: 0.57, x1: 0.99, y0: 0.59, y1: 0.92, minW: 0.16, maxW: 0.32, vertical: false },
  ]) {
    const lines: { x: number; y: number; width: number }[] = [];
    for (let y = Math.round(h * zone.y0); y < h * zone.y1; y++) {
      for (let x = Math.round(w * zone.x0); x < w * zone.x1; x++) {
        if (!red(x, y)) continue;
        const start = x;
        while (x < w * zone.x1 && red(x, y)) x++;
        const width = x - start;
        if (width >= w * zone.minW && width <= w * zone.maxW) {
          const previous = lines.at(-1);
          if (!previous || Math.abs(previous.y - y) > 6 || Math.abs(previous.x - start) > 6)
            lines.push({ x: start, y, width });
        }
      }
    }
    const candidates: { frame: Rect; score: number }[] = [];
    const verticals: { x: number; y: number; height: number }[] = [];
    for (let x = Math.round(w * zone.x0); x < w * zone.x1; x++) {
      for (let y = Math.round(h * zone.y0); y < h * zone.y1; y++) {
        if (!red(x, y)) continue;
        const top = y;
        while (y < h * zone.y1 && red(x, y)) y++;
        const height = y - top;
        if (height < h * (zone.vertical ? 0.11 : 0.065) || height > h * (zone.vertical ? 0.2 : 0.13)) continue;
        const previous = verticals.at(-1);
        if (!previous || Math.abs(previous.x - x) > 6 || Math.abs(previous.y - top) > 6)
          verticals.push({ x, y: top, height });
      }
    }
    for (const a of verticals) for (const b of verticals) {
      const width = b.x - a.x, ratio = a.height / width;
      if (width < w * zone.minW || width > w * zone.maxW || Math.abs(a.y - b.y) > 8 || Math.abs(a.height - b.height) > 12 ||
        (zone.vertical ? ratio < 1.4 || ratio > 2.4 : ratio < 0.38 || ratio > 0.85)) continue;
      const edge = hSupport(a.x, a.y, width) + hSupport(a.x, a.y + a.height - 1, width);
      if (edge > 1.05) candidates.push({ frame: { left: a.x, top: a.y, width, height: a.height }, score: edge + 1 });
    }
    // A red garment can merge into the left/top rule. A visible right rule still anchors the box.
    if (!zone.vertical) for (const a of verticals) {
      let best: { frame: Rect; score: number } | undefined;
      for (let width = Math.round(w * zone.minW); width <= w * zone.maxW; width++) {
        if (a.height / width < 0.38 || a.height / width > 0.85) continue;
        const x = a.x - width;
        if (x < w * zone.x0) continue;
        const horizontal = hSupport(x, a.y, width) + hSupport(x, a.y + a.height - 1, width);
        const vertical = vSupport(x, a.y, a.height);
        const score = horizontal + vertical;
        if (horizontal > 1.65 && vertical > 0.75 && (!best || score > best.score))
          best = { frame: { left: x, top: a.y, width, height: a.height }, score };
      }
      if (best) candidates.push(best);
    }
    for (const a of lines) {
      for (const b of lines) {
        const height = b.y - a.y, ratio = height / a.width;
        if (Math.abs(a.x - b.x) > 8 || Math.abs(a.width - b.width) > 12 ||
          (zone.vertical ? ratio < 1.4 || ratio > 2.4 : ratio < 0.38 || ratio > 0.85)) continue;
        const edge = vSupport(a.x, a.y, height) + vSupport(a.x + a.width - 1, a.y, height);
        if (edge > 1.05) candidates.push({ frame: { left: a.x, top: a.y, width: a.width, height }, score: edge + 1 });
      }
      // In v2 the left rule can be obscured by a prop. Recover its extent from the visible side.
      if (zone.vertical) {
        const height = Math.round(a.width * 1.95);
        const edge = vSupport(a.x, a.y, height);
        if (edge > 0.85) candidates.push({ frame: { left: a.x, top: a.y, width: a.width, height }, score: edge });
      }
    }
    for (const { frame } of candidates.sort((a, b) => b.score - a.score)) {
      if (found.some(f => Math.abs(f.top - frame.top) < Math.min(f.height, frame.height) * 0.8 &&
        Math.abs(f.left - frame.left) < w * 0.1)) continue;
      if (found.filter(f => (f.left < w * 0.4) === zone.vertical).length >= (zone.vertical ? 1 : 2)) break;
      found.push(frame);
    }
  }
  return found.sort((a, b) => a.top - b.top);
}

function sample(p: Pixels, x: number, y: number, c: number) {
  return p.data[(clamp(Math.round(y), 0, p.height - 1) * p.width + clamp(Math.round(x), 0, p.width - 1)) * 3 + c];
}

/** Locate the depicted detail in the current source. Matching thumbnails never enter the final crop. */
function locate(source: Pixels, detail: Pixels): { x: number; y: number; score: number } {
  const N = 10, values: number[] = [];
  let mean = 0;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const rgb = [0, 1, 2].map(c => sample(detail, (x + 0.5) / N * detail.width, (y + 0.5) / N * detail.height, c));
    const gray = (rgb[0] + rgb[1] + rgb[2]) / 3;
    values.push(gray, rgb[0] - rgb[1], rgb[2] - rgb[1]); mean += gray;
  }
  mean /= N * N;
  let variance = 0;
  for (let i = 0; i < values.length; i += 3) { values[i] -= mean; variance += values[i] ** 2; }
  const sd = Math.max(12, Math.sqrt(variance / (N * N)));
  let best = { x: source.width / 2, y: source.height / 2, score: Infinity, pw: 0, ph: 0 };
  const ratio = detail.width / detail.height;
  const scoreAt = (left: number, top: number, pw: number, ph: number) => {
    let sum = 0, square = 0;
    const samples: number[] = [];
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const rgb = [0, 1, 2].map(c => sample(source, left + (x + 0.5) / N * pw, top + (y + 0.5) / N * ph, c));
      const g = (rgb[0] + rgb[1] + rgb[2]) / 3;
      samples.push(g, rgb[0] - rgb[1], rgb[2] - rgb[1]); sum += g; square += g * g;
    }
    const m = sum / (N * N), s = Math.max(12, Math.sqrt(Math.max(0, square / (N * N) - m * m)));
    let error = 0;
    for (let i = 0; i < values.length; i += 3) {
      error += Math.min(9, ((samples[i] - m) / s - values[i] / sd) ** 2) +
        0.35 * ((samples[i + 1] - values[i + 1]) ** 2 + (samples[i + 2] - values[i + 2]) ** 2) / 2500;
    }
    return error / (N * N) + 0.3 * ((m - mean) / 64) ** 2;
  };
  // Search scale only to find a location. The final image is always extract(), never resize().
  for (let ph = 12; ph <= source.height * 0.85 && ph * ratio <= source.width; ph *= 1.24) {
    const pw = ph * ratio;
    for (let y = 0; y <= source.height - ph; y += 4) for (let x = 0; x <= source.width - pw; x += 4) {
      const score = scoreAt(x, y, pw, ph);
      if (score < best.score) best = { x: x + pw / 2, y: y + ph / 2, score, pw, ph };
    }
  }
  const coarse = { ...best };
  for (const scale of [0.9, 1, 1.1]) {
    const pw = coarse.pw * scale, ph = coarse.ph * scale;
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = clamp(coarse.x - pw / 2 + dx, 0, source.width - pw);
      const y = clamp(coarse.y - ph / 2 + dy, 0, source.height - ph);
      const score = scoreAt(x, y, pw, ph);
      if (score < best.score) best = { x: x + pw / 2, y: y + ph / 2, score, pw, ph };
    }
  }
  return best;
}

/** V2 stays the base. All insets use only this job's source, in opaque pixel-for-pixel top layers. */
export async function renderMastheadInsets(sourceBuffer: Buffer, generated: Buffer) {
  const [poster, source, original] = await Promise.all([
    pixels(generated), pixels(sourceBuffer, 240), pixels(sourceBuffer),
  ]);
  const placements: InsetPlacement[] = [], overlays: sharp.OverlayOptions[] = [];
  for (const detected of framesIn(poster)) {
    const border = Math.max(3, Math.round(poster.width * 0.003));
    const frame = detected;
    const width = Math.max(1, Math.min(frame.width - 2 * border, original.width));
    const height = Math.max(1, Math.min(frame.height - 2 * border, original.height));
    const inset = await sharp(generated).extract({
      left: frame.left + border, top: frame.top + border,
      width: frame.width - 2 * border, height: frame.height - 2 * border,
    }).png().toBuffer();
    const match = locate(source, await pixels(inset, 80));
    const crop = {
      left: clamp(Math.round(match.x / source.width * original.width - width / 2), 0, original.width - width),
      top: clamp(Math.round(match.y / source.height * original.height - height / 2), 0, original.height - height),
      width, height,
    };
    const inside = await sharp({ create: { width: frame.width - 2 * border, height: frame.height - 2 * border, channels: 3, background: '#f6f5f3' } })
      .composite([{ input: await sharp(sourceBuffer).rotate().extract(crop).png().toBuffer(),
        left: Math.floor((frame.width - 2 * border - width) / 2), top: Math.floor((frame.height - 2 * border - height) / 2) }]).png().toBuffer();
    const tile = await sharp({ create: { width: frame.width, height: frame.height, channels: 3, background: '#9f1318' } })
      .composite([{ input: inside, left: border, top: border }])
      .png().toBuffer();
    overlays.push({ input: tile, left: frame.left, top: frame.top });
    placements.push({ frame, crop, matchScore: match.score });
  }
  const painting = await sharp(generated).composite(overlays).png().toBuffer();
  return { painting, placements };
}
