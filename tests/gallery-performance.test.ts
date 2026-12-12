import { performance } from 'node:perf_hooks';
import { expect, it, vi } from 'vitest';
import { miniHarness } from './helpers/mini.js';

// Measure all updates including placeholders, pagination and both animation phases.
it.each([20, 100, 500, 1000])('album view payload for %i works', async (total) => {
  vi.useFakeTimers();
  try {
    const works = Array.from({ length: total }, (_, i) => ({
      id: 'work-' + i,
      styleId: 'watercolor',
      styleName: '水彩',
      styleSubtitle: '水彩画',
      createdAt: '2026-12-01T00:00:00Z',
      sourceAssetId: 'photo-' + i,
      preferredExportVariant: 'painting',
      thumbnailUrl: 'https://example.org/thumbnail/' + i,
      compositeUrl: 'https://example.org/painting/' + i,
    }));
    const { page } = miniHarness({
      page: 'album',
      request: async (path: string) => {
        const start = Number(new URL(path, 'https://example.org').searchParams.get('cursor'));
        return {
          total,
          works: works.slice(start, start + 20),
          nextCursor: start + 20 < total ? String(start + 20) : null,
        };
      },
    });
    const update = page.setData;
    let bytes = 0;
    page.setData = (patch: unknown) => {
      bytes += Buffer.byteLength(JSON.stringify(patch));
      update(patch);
    };
    await page.load();
    const open = bytes;
    expect(page.data.active.id).toBe('work-0');
    bytes = 0;
    await page.previous();
    vi.advanceTimersByTime(1000);
    const wrap = bytes;
    expect(page.data.active.id).toBe('work-' + (total - 1));
    bytes = 0;
    await page.next();
    vi.advanceTimersByTime(1000);
    expect(page.data.active.id).toBe('work-0');
    console.log({ total, open, wrap, turn: bytes, nodes: page.data.cards.length });
    if (process.env.LUMI_TIME_ALBUM) {
      // Real CPU-side elapsed time with a simulated clock for the animation delays.
      const samples: number[] = [];
      for (let run = 0; run < 35; run++) {
        await page.load();
        const start = performance.now();
        await page.previous();
        vi.advanceTimersByTime(1000);
        if (run >= 5) samples.push(performance.now() - start);
        expect(page.data.active.id).toBe('work-' + (total - 1));
      }
      samples.sort((a, b) => a - b);
      console.log({ total, wrapMedianMs: (samples[14] + samples[15]) / 2, wrapP95Ms: samples[28] });
    } else {
      expect(page.data.cards.length).toBeLessThanOrEqual(6);
      expect(open).toBeLessThan(2000);
      expect(wrap).toBeLessThan(10000);
      expect(bytes).toBeLessThan(2700);
    }
  } finally {
    vi.useRealTimers();
  }
});

it('retains every live card node through overlapping turns and wrapping in both directions', async () => {
  vi.useFakeTimers();
  try {
    const works = Array.from({ length: 20 }, (_, i) => ({ id: String(i), compositeUrl: i + '.jpg' }));
    const { page } = miniHarness({ page: 'album', request: async () => ({ works, total: works.length }) });
    await page.load();
    for (const dir of [-1, -1, -1, -1, -1, -1, -1, -1, 1, 1, 1, 1, 1, 1, 1, 1]) {
      const before = new Map(page.data.cards.map((c: any) => [c.i, c.key]));
      await page.go(dir);
      const live = page.data.cards.filter((c: any) => c.role !== 'hidden');
      expect(new Set(live.map((c: any) => c.i)).size).toBe(live.length);
      for (const c of live) {
        if (before.has(c.i)) expect(c.key).toBe(before.get(c.i));
        expect(c.url).toBe(c.i + '.jpg');
      }
      expect(live.find((c: any) => c.role === 'front').i).toBe(page.data.index);
      vi.advanceTimersByTime(50);
    }
    vi.advanceTimersByTime(1000);
    expect(
      page.data.cards
        .filter((c: any) => c.role !== 'hidden')
        .map((c: any) => c.i)
        .sort((a: number, b: number) => a - b),
    ).toEqual([0, 1, 19]);
  } finally {
    vi.useRealTimers();
  }
});
