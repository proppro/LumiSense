import { describe, it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import { computeViewport } from '../packages/contracts/src/viewport.js';
import { miniHarness } from './helpers/mini.js';
import sharp from 'sharp';

describe('fixed portrait viewport', () => {
  it('ships a genuine transparent collage instead of a rectangular screenshot', async () => {
    const image = sharp('apps/miniprogram/src/assets/cover-cutout.png');
    const metadata = await image.metadata();
    expect(metadata.hasAlpha).toBe(true);
    expect(computeViewport({ windowWidth: 390, windowHeight: 844 }).coverAspect).toBeCloseTo(
      metadata.width! / metadata.height!,
      3,
    );
    const { data, info } = await image.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    let transparent = 0;
    for (let n = 3; n < data.length; n += info.channels) if (data[n] === 0) transparent++;
    expect(transparent / (info.width * info.height)).toBeGreaterThan(0.12);
    let lastPaperRow = -1;
    for (let y = 0; y < info.height; y++)
      for (let x = 0; x < info.width; x++)
        if (data[(y * info.width + x) * info.channels + 3] > 220) lastPaperRow = y;
    // The old generated paper label reached the final row and was clipped flat.
    expect(info.height - 1 - lastPaperRow).toBeGreaterThanOrEqual(12);
    // 首页改成了 Canvas 2D 动画（pages/cover/art），不再引用拼贴图；素材本身的检查保留。
    const template = await readFile('apps/miniprogram/src/pages/cover/index.wxml', 'utf8');
    expect(template).toContain('<canvas type="2d"');
    expect(template).not.toContain('cover.jpg');
  });
  it.each([
    { width: 320, height: 568, status: 20, bottom: 0 },
    { width: 375, height: 667, status: 20, bottom: 0 },
    { width: 390, height: 844, status: 44, bottom: 34 },
    { width: 393, height: 852, status: 59, bottom: 34 },
    { width: 440, height: 956, status: 62, bottom: 34 },
    { width: 360, height: 640, status: 24, bottom: 0 },
    { width: 412, height: 915, status: 32, bottom: 24 },
    { width: 768, height: 1024, status: 24, bottom: 24 },
  ])(
    'reserves navigation, safe area and tab bar at $width × $height',
    ({ width, height, status, bottom }) => {
      const w = {
        windowWidth: width,
        windowHeight: height,
        screenHeight: height,
        statusBarHeight: status,
        safeArea: { bottom: height - bottom },
      };
      const menu = { left: width - 98, top: status + 6, height: 32 };
      const v = computeViewport(w, menu, true);
      expect(v.viewHeight + v.navTop + v.navHeight + v.tabHeight).toBe(height);
      expect(v.safeBottom).toBe(bottom);
      expect(v.viewHeight).toBeGreaterThan(300);
      expect(v.groupPageSize).toBe(v.viewHeight < 600 ? 1 : 2);
      expect(v.frameStyle).not.toContain('NaN');
    },
  );
  it('does not subtract system areas already outside the available window', () => {
    const v = computeViewport({
      windowWidth: 360,
      windowHeight: 732,
      screenHeight: 800,
      screenTop: 24,
      statusBarHeight: 24,
      safeArea: { bottom: 756 },
    });
    expect(v.navTop).toBe(0);
    expect(v.safeBottom).toBe(0);
    expect(v.viewHeight).toBe(688);
  });
  it('falls back when the system temporarily reports an empty navigation capsule', () => {
    const v = computeViewport(
      { windowWidth: 390, windowHeight: 844, statusBarHeight: 44 },
      { left: 0, top: 0, height: 0 },
    );
    expect(v.navHeight).toBe(44);
    expect(v.navRight).toBe(96);
    expect(v.frameStyle).not.toContain('NaN');
  });
  it('keeps portrait composition on tall inner screens and two columns on wide short screens', () => {
    const make = (width: number, height: number) =>
      computeViewport({
        windowWidth: width,
        windowHeight: height,
        statusBarHeight: 24,
        safeArea: { bottom: height - 24 },
      });
    expect(make(768, 1024).coverWide).toBe(false);
    expect(make(717, 781).coverWide).toBe(true);
    expect(make(940, 665).coverWide).toBe(true);
    expect(make(599, 700).coverWide).toBe(false);
    expect(make(601, 700).coverWide).toBe(true);
  });
  it('handles excluded system areas, missing safe areas and taller navigation capsules', () => {
    const included = computeViewport(
      { windowWidth: 393, windowHeight: 852, statusBarHeight: 59, safeArea: { bottom: 818 } },
      { left: 295, top: 69, height: 32 },
    );
    expect(included.navHeight).toBe(52);
    expect(included.viewHeight + included.navTop + included.navHeight + included.safeBottom).toBe(852);
    const excluded = computeViewport({
      windowWidth: 360,
      windowHeight: 736,
      screenTop: 24,
      statusBarHeight: 24,
      safeArea: { bottom: 760 },
    });
    expect(excluded.navTop).toBe(0);
    expect(excluded.safeBottom).toBe(0);
    expect(excluded.viewHeight).toBe(692);
    const missing = computeViewport({ windowWidth: 360, windowHeight: 800, statusBarHeight: 24 });
    expect(missing.safeBottom).toBe(0);
    expect(missing.frameStyle).not.toContain('NaN');
  });
  it('disables page scrolling for every shipped page', async () => {
    const app = JSON.parse(await readFile('apps/miniprogram/src/app.json', 'utf8'));
    for (const page of app.pages) {
      const cfg = JSON.parse(await readFile('apps/miniprogram/src/' + page + '.json', 'utf8'));
      expect(cfg.disableScroll, page).toBe(true);
      expect(cfg.enablePullDownRefresh, page).toBe(false);
      expect(cfg.pageOrientation, page).toBe('portrait');
    }
  });
});

describe('fixed-screen lists remain fully accessible', () => {
  it('keeps both styles and both creation panels accessible on a square outer screen', async () => {
    const wx = {
      getWindowInfo: () => ({
        windowWidth: 327,
        windowHeight: 327,
        screenHeight: 327,
        statusBarHeight: 24,
        safeArea: { bottom: 327 },
      }),
    };
    const styles = miniHarness({
      page: 'inspiration',
      wx,
      request: async () => ({ generationEnabled: false }),
    });
    styles.page.onShow();
    await styles.settle();
    expect(styles.page.data.ultra).toBe(true);
    // The style list scrolls instead of paginating, so every style stays reachable.
    expect(styles.page.data.visibleStyles.map((s: any) => s.id)).toEqual([
      'watercolor',
      'lineart',
      'collage',
      'doodle',
      'blackboard',
      'crayon',
      'oilpaint',
      'tag',
      'tile',
      'newspaper',
      'gentle-sign',
      'comic-angel',
      'red-masthead',
      'sugar-rush',
      'sketch-diary',
      'geometric-storybook',
    ]);
    expect(styles.page.data.placeholders).toHaveLength(0);
    styles.page.choose({ currentTarget: { dataset: { style: 'blackboard' } } });
    expect(styles.wx.navigateTo).toHaveBeenCalledWith({ url: '/pages/create/index?styleId=blackboard' });
    const create = miniHarness({ page: 'create', wx });
    expect(create.page.data.ultra).toBe(true);
    create.page.selectViewPart({ currentTarget: { dataset: { part: 'settings' } } });
    expect(create.page.data.viewPart).toBe('settings');
    create.page.selectViewPart({ currentTarget: { dataset: { part: 'photo' } } });
    expect(create.page.data.viewPart).toBe('photo');
  });
  it('paginates all 31 dates and preserves the current date after a screen resize', async () => {
    const groups = Array.from({ length: 31 }, (_, i) => ({
      dateKey: '2026-10-' + String(31 - i).padStart(2, '0'),
      count: 1,
      dateLabel: '10月' + (31 - i) + '日',
      coverWork: { id: 'work-' + i },
    }));
    let w = {
      windowWidth: 390,
      windowHeight: 844,
      statusBarHeight: 44,
      screenHeight: 844,
      safeArea: { bottom: 810 },
    };
    let listener: any;
    const h = miniHarness({
      page: 'works',
      cache: new Map([['preferences', { autoTimeZone: false, timeZone: 'Asia/Shanghai' }]]),
      request: async (path: string) => (path.includes('/groups') ? { groups } : null),
      wx: {
        getWindowInfo: () => w,
        getMenuButtonBoundingClientRect: () => ({
          left: w.windowWidth - 98,
          top: w.statusBarHeight + 6,
          height: 32,
        }),
        onWindowResize: (fn: any) => {
          listener = fn;
        },
        offWindowResize: () => {
          listener = undefined;
        },
      },
    });
    await h.page.onShow();
    await h.settle();
    expect(h.page.data.groupPageSize).toBe(2);
    expect(h.page.data.groupPages).toBe(16);
    h.page.setData({ groupPage: 5 });
    h.page.paginate();
    const anchor = h.page.data.visibleGroups[0].dateKey;
    w = {
      windowWidth: 320,
      windowHeight: 568,
      statusBarHeight: 20,
      screenHeight: 568,
      safeArea: { bottom: 568 },
    };
    listener();
    expect(h.page.data.groupPageSize).toBe(1);
    expect(h.page.data.visibleGroups[0].dateKey).toBe(anchor);
    h.page.setData({ groupPage: 0 });
    h.page.paginate();
    const seen = new Set<string>();
    for (let n = 0; n < 31; n++) {
      h.page.data.visibleGroups.forEach((g: any) => seen.add(g.dateKey));
      h.page.nextGroupPage();
    }
    expect(seen.size).toBe(31);
    expect(h.page.data.groupPage).toBe(30);
    h.page.onHide();
    expect(listener).toBeUndefined();
    expect(h.cache.get('libraryView').anchorDate).toBe(groups[30].dateKey);
  });
  it('paginates all calendar options without changing the month or allowing empty extra pages', () => {
    const h = miniHarness({ page: 'album' });
    h.page.data.availableDates = Array.from({ length: 31 }, (_, i) => ({ dateKey: 'day-' + i }));
    h.page.data.datePageSize = 6;
    h.page.paginateDates();
    expect(h.page.data.datePages).toBe(6);
    const seen = new Set<string>();
    for (let n = 0; n < 6; n++) {
      h.page.data.visibleDates.forEach((d: any) => seen.add(d.dateKey));
      h.page.nextDatePage();
    }
    expect(seen.size).toBe(31);
    expect(h.page.data.datePage).toBe(5);
    expect(h.page.data.visibleDates).toHaveLength(1);
    h.page.data.datePageSize = 9;
    h.page.paginateDates();
    expect(h.page.data.datePage).toBe(3);
    expect(h.page.data.visibleDates).toHaveLength(4);
  });
});
