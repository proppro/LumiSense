import { describe, it, expect } from 'vitest';
import sharp from 'sharp';
import { tagLayoutGuide } from '../packages/image-pipeline/src/tag-guide-v8.js';
import { seedreamConfig, seedreamAssets } from '../packages/providers/src/seedream/index.js';
import { loadConfig } from '../packages/runtime/src/config.js';

describe('candidate tag layout guide, inactive in current app', () => {
  it.each([[1280, 1707], [2000, 900], [500, 2200]])('retains every source edge for %ix%i without stretching', async (width, height) => {
    // Distinct corner colours detect cropping; the common scale must preserve the full rectangle.
    const corners = Buffer.from(`<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
      <rect width="100%" height="100%" fill="#888888"/>
      <rect width="20%" height="20%" fill="#ff0000"/>
      <rect x="80%" width="20%" height="20%" fill="#00ff00"/>
      <rect y="80%" width="20%" height="20%" fill="#0000ff"/>
      <rect x="80%" y="80%" width="20%" height="20%" fill="#ffff00"/>
    </svg>`);
    const source = await sharp(corners).jpeg().toBuffer();
    const guide = await tagLayoutGuide(source);
    const pixels = await sharp(guide).raw().toBuffer({ resolveWithObject: true });
    expect([pixels.info.width, pixels.info.height]).toEqual([1728, 2304]);
    const bounds: Record<string, number[]> = {};
    for (let y = 0; y < pixels.info.height; y++) for (let x = 0; x < pixels.info.width; x++) {
      const i = (y * pixels.info.width + x) * 3;
      const [r, g, b] = pixels.data.subarray(i, i + 3);
      const name = r > 220 && g < 35 && b < 35 ? 'red' : r < 35 && g > 220 && b < 35 ? 'green' :
        r < 35 && g < 35 && b > 220 ? 'blue' : r > 220 && g > 220 && b < 35 ? 'yellow' : '';
      if (!name) continue;
      const box = bounds[name] ||= [x, y, x, y];
      box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y);
      box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y);
    }
    expect(Object.keys(bounds).sort()).toEqual(['blue', 'green', 'red', 'yellow']);
    const xMin = Math.min(...Object.values(bounds).map(b => b[0])), xMax = Math.max(...Object.values(bounds).map(b => b[2]));
    const yMin = Math.min(...Object.values(bounds).map(b => b[1])), yMax = Math.max(...Object.values(bounds).map(b => b[3]));
    expect(xMin).toBeGreaterThanOrEqual(466);
    expect(xMax).toBeLessThan(1262);
    expect(yMin).toBeGreaterThanOrEqual(728);
    expect(yMax).toBeLessThan(1811);
    expect((xMax - xMin + 1) / (yMax - yMin + 1)).toBeCloseTo(width / height, 1);
  });
  it('keeps new app jobs pinned to approved v6 without the candidate guide', async () => {
    const current = seedreamConfig('tag', loadConfig({ env: 'test' }), 0);
    expect(current.promptVersion).toBe('tag-v6');
    expect(current.reference).toBeUndefined();
    const old = await seedreamAssets('tag', 'tag-v6');
    expect(old.prompt).toContain('粗简宽笔水粉');
  });
});
