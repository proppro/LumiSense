import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { renderMastheadInsets, MASTHEAD_INSETS } from '../packages/image-pipeline/src/red-masthead.js';
import { finishPainting } from '../packages/image-pipeline/src/index.js';
import { createGenerationConfig, refreshGenerationConfig } from '../packages/providers/src/index.js';
import { loadConfig } from '../packages/runtime/src/config.js';

async function fixture(sourceColor = '#2784bf') {
  const source = await sharp(Buffer.from(`<svg width="640" height="960">
    <rect width="640" height="960" fill="${sourceColor}"/>
    <path d="M40 400L270 100L590 720Z" fill="#e1c497"/>
    <circle cx="320" cy="400" r="65" fill="#27373b"/>
    <path d="M20 830L570 540" stroke="#f0d93e" stroke-width="40"/>
    </svg>`)).png().toBuffer();
  const inset = await sharp(source).extract({ left: 245, top: 290, width: 190, height: 368 }).resize(70, 142).png().toBuffer();
  const poster = await sharp(Buffer.from(`<svg width="720" height="1080">
    <rect width="720" height="1080" fill="white"/>
    <rect x="30" y="440" width="80" height="152" fill="#9f1318"/>
    </svg>`)).composite([{ input: inset, left: 35, top: 445 }, {
      // A foreground prop hides the right-hand frame edge in the raw result.
      input: Buffer.from('<svg width="38" height="72"><rect width="38" height="72" fill="#e6dd80"/></svg>'),
      left: 93, top: 480,
    }]).png().toBuffer();
  return { source, poster };
}
const raw = (b: Buffer) => sharp(b).removeAlpha().raw().toBuffer();

describe('V2 source inset composition', () => {
  it('uses a contiguous unscaled source crop, overpaints occluding props, and leaves the masthead untouched', async () => {
    const { source, poster } = await fixture();
    const { painting, placements } = await renderMastheadInsets(source, poster);
    expect(placements).toHaveLength(1);
    const { crop, frame } = placements[0];
    expect(crop.width).toBe(frame.width - 6);
    expect(crop.height).toBe(frame.height - 6);
    expect(await raw(await sharp(painting).extract({ left: frame.left + 3, top: frame.top + 3, width: crop.width, height: crop.height }).png().toBuffer()))
      .toEqual(await raw(await sharp(source).extract(crop).png().toBuffer()));
    // The full border, including the previously hidden right side, is opaque and continuous.
    const edge = await raw(await sharp(painting).extract({ left: frame.left + frame.width - 1, top: frame.top, width: 1, height: frame.height }).png().toBuffer());
    for (let i = 0; i < edge.length; i += 3) expect([...edge.subarray(i, i + 3)]).toEqual([159, 19, 24]);
    expect(await raw(await sharp(painting).extract({ left: 0, top: 0, width: 720, height: 400 }).png().toBuffer()))
      .toEqual(await raw(await sharp(poster).extract({ left: 0, top: 0, width: 720, height: 400 }).png().toBuffer()));
  });
  it('takes pixels from the current job source even when the generated image is reused', async () => {
    const a = await fixture(), b = await fixture('#fa8e23');
    const result = await renderMastheadInsets(b.source, a.poster);
    expect(result.placements).toHaveLength(1);
    const { frame, crop } = result.placements[0];
    expect(await raw(await sharp(result.painting).extract({ left: frame.left + 3, top: frame.top + 3, width: crop.width, height: crop.height }).png().toBuffer()))
      .toEqual(await raw(await sharp(b.source).extract(crop).png().toBuffer()));
  });
  it('applies the new composition only to opted-in V2 jobs; old retries keep their saved treatment', async () => {
    const { source, poster } = await fixture();
    const legacy = await finishPainting(source, poster, false, 'red-masthead-v2');
    const current = await finishPainting(source, poster, false, 'red-masthead-v2', MASTHEAD_INSETS);
    expect(current.painting).not.toEqual(legacy.painting);
    const config = createGenerationConfig('red-masthead', loadConfig({ env: 'test' }), 10);
    expect(config).toMatchObject({ promptVersion: 'red-masthead-v2', outputTreatment: MASTHEAD_INSETS });
    const { outputTreatment, ...old } = config;
    expect(refreshGenerationConfig(old, 11)).toMatchObject({ outputTreatment: MASTHEAD_INSETS, seed: 11 });
    expect(old).not.toHaveProperty('outputTreatment');
  });
});
