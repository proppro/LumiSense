import { describe, it, expect, afterEach, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { validateMiniTemplates, validateWxml } from '../scripts/validate-wxml.mjs';
import { ClientError, deferred, miniHarness } from './helpers/mini.js';
import { FEED_TIME_MS, WAIT_TIME_MS, flightAt, springPose } from '../apps/miniprogram/src/pages/generating/spring-motion.js';

afterEach(() => vi.useRealTimers());
const readyDraft = () =>
  new Map<string, any>([
    [
      'draft',
      {
        styleId: 'watercolor',
        sourceAssetId: 'photo-A',
        previewUrl: 'A.jpg',
        preferredExportVariant: 'composite',
        compositionRatio: '3:4',
      },
    ],
    ['preferences', { photoConsent: true, timeZone: 'Asia/Shanghai', autoTimeZone: false }],
  ]);
const job = (id: string, status = 'generating') => ({
  id,
  status,
  styleId: 'watercolor',
  sourceAssetId: 'photo-A',
  preferredExportVariant: 'composite',
});

describe('daily use: interrupted creation and returning to pages', () => {
  it('U2: replays the same first-generation request after leaving and reopening the page', async () => {
    const sent: any[] = [],
      cache = readyDraft();
    const request = async (path: string, method: string, body: any, key: string) => {
      sent.push({ path, body, key });
      throw new ClientError('NETWORK_ERROR');
    };
    const first = miniHarness({ page: 'create', cache, request });
    first.page.data.state = 'ready';
    await first.page.generate();
    const reopened = miniHarness({ page: 'create', cache, request });
    reopened.page.data.state = 'ready';
    await reopened.page.generate();
    expect(sent[1]).toEqual(sent[0]);
  });
  it('U2: does not change a pending paid request when the user taps another style', async () => {
    const sent: any[] = [];
    const h = miniHarness({
      page: 'create',
      cache: readyDraft(),
      request: async (...args: any[]) => {
        sent.push(args);
        throw new ClientError('NETWORK_ERROR');
      },
    });
    h.page.data.state = 'ready';
    await h.page.generate();
    h.page.selectStyle({ currentTarget: { dataset: { id: 'lineart' } } });
    await h.page.generate();
    expect(sent[1]).toEqual(sent[0]);
  });
  it('U2: an explicitly new creation after a successful one receives a fresh key', async () => {
    const keys: string[] = [];
    const h = miniHarness({
      page: 'create',
      cache: readyDraft(),
      request: async (_p: string, _m: string, _b: any, key: string) => {
        keys.push(key);
        return job('job-' + keys.length, 'succeeded');
      },
    });
    h.page.data.state = 'ready';
    await h.page.generate();
    h.page.data.activeJobId = '';
    await h.page.generate();
    expect(keys).toHaveLength(2);
    expect(keys[1]).not.toBe(keys[0]);
  });
  it('U2: a definitive refusal unlocks edits and creates a fresh submission next time', async () => {
    const requests: any[] = [];
    const h = miniHarness({
      page: 'create',
      cache: readyDraft(),
      request: async (...args: any[]) => {
        requests.push(args);
        if (requests.length === 1) throw new ClientError('GENERATION_UNAVAILABLE');
        return job('job-A');
      },
    });
    h.page.data.state = 'ready';
    await h.page.generate();
    expect(h.cache.has('generationSubmission')).toBe(false);
    h.page.selectStyle({ currentTarget: { dataset: { id: 'lineart' } } });
    await h.page.generate();
    expect(requests[1][2].styleId).toBe('lineart');
    expect(requests[1][3]).not.toBe(requests[0][3]);
  });
  it('U2: uncertain submissions can still be resolved after generation has been switched off', async () => {
    const cache = readyDraft();
    const first = miniHarness({
      page: 'create',
      cache,
      request: async () => {
        throw new ClientError('NETWORK_ERROR');
      },
    });
    first.page.data.state = 'ready';
    await first.page.generate();
    const replay = vi.fn(async () => job('accepted-job', 'succeeded'));
    const h = miniHarness({ page: 'create', cache, request: replay });
    h.page.data.generationEnabled = false;
    await h.page.generate();
    expect(replay).toHaveBeenCalledOnce();
    expect(h.cache.has('generationSubmission')).toBe(false);
    expect(h.wx.navigateTo).toHaveBeenCalledWith(
      expect.objectContaining({ url: '/pages/generating/index?jobId=accepted-job' }),
    );
  });
  it('U3: an old foreground poll cannot replace a newer terminal result', async () => {
    vi.useFakeTimers();
    const stale = deferred();
    let calls = 0;
    const h = miniHarness({
      page: 'generating',
      request: async () => (++calls === 1 ? stale.promise : job('job-A', 'failed')),
    });
    h.page.data.jobId = 'job-A';
    h.page._visible = true;
    const old = h.page.poll();
    h.page.onHide();
    h.page.onShow();
    await h.settle();
    stale.resolve(job('job-A', 'generating'));
    await old;
    expect(h.page.data.job.status).toBe('failed');
    expect(vi.getTimerCount()).toBe(0);
  });
  it('U3: a finished creation waits on the print and opens the work only when the print is tapped', async () => {
    vi.useFakeTimers();
    const cache = readyDraft();
    cache.get('draft').activeJobId = 'job-A';
    const h = miniHarness({
      page: 'generating',
      cache,
      request: async () => ({ ...job('job-A', 'succeeded'), workId: 'work-A' }),
    });
    h.page.data.jobId = 'job-A';
    h.page._visible = true;
    // Tapping the print while it is still developing does nothing.
    h.page.openWork();
    await h.page.poll();
    expect(h.page.data.done).toBe(true);
    expect(h.wx.redirectTo).not.toHaveBeenCalled();
    expect(h.cache.get('draft').activeJobId).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
    // A double tap on the finished print opens the result once.
    h.page.openWork();
    h.page.openWork();
    expect(h.wx.redirectTo).toHaveBeenCalledTimes(1);
    expect(h.wx.redirectTo).toHaveBeenCalledWith(
      expect.objectContaining({ url: '/pages/result/index?workId=work-A' }),
    );
  });
  it('U3: a job that drops back to the queue for a retry never pulls the print back into the camera', async () => {
    vi.useFakeTimers();
    const statuses = ['generating', 'persisting', 'queued', 'preparing', 'composing'];
    const h = miniHarness({ page: 'generating', request: async () => job('job-A', statuses.shift()) });
    h.page.data.jobId = 'job-A';
    h.page._visible = true;
    expect(h.page.data.stepIndex).toBe(-1);
    const seen: number[] = [];
    for (let i = 0; i < 5; i++) {
      await h.page.poll();
      seen.push(h.page.data.stepIndex);
    }
    expect(seen).toEqual([1, 2, 2, 2, 3]);
    h.page.onHide();
  });
  it('U3: stage changes and early success preserve the feed speed through docking', async () => {
    vi.useFakeTimers();
    let status = 'preparing';
    const h = miniHarness({ page: 'generating', request: async () => ({
      ...job('job-A', status), workId: status === 'succeeded' ? 'work-A' : undefined,
    }) });
    h.page.data.jobId = 'job-A';
    h.page._visible = true;
    let elapsed = 0;
    const bridge = vi.spyOn(h.page, 'setData');
    for (status of ['preparing', 'generating', 'persisting', 'composing', 'succeeded']) {
      await h.page.poll();
      expect(h.page.data.motionLeg).toBe('feed');
      bridge.mockClear();
      vi.advanceTimersByTime(800);
      elapsed += 800;
      expect(h.page.feedPositionMs()).toBe(elapsed);
      expect(bridge).not.toHaveBeenCalled();
    }
    expect(h.page.data.done).toBe(true);
    expect(h.wx.redirectTo).not.toHaveBeenCalled();
    vi.advanceTimersByTime(WAIT_TIME_MS - elapsed);
    expect(h.page.data.motionLeg).toBe('finish');
    vi.advanceTimersByTime(FEED_TIME_MS - WAIT_TIME_MS);
    expect(h.page.data.motionLeg).toBe('still');
    expect(h.page.data.motionStyle).toBe(springPose(1));
    const docked = h.page.data.motionStyle;
    vi.advanceTimersByTime(5000);
    expect(h.page.data.motionStyle).toBe(docked);
    h.page.onUnload();
  });
  it('U3: the paper plane travels the same distance per second around the loop and the gentle curves', () => {
    // Sum short segments so a change of direction is measured along the trail.
    const distances: number[] = [];
    let previous = flightAt(0);
    for (let second = 0; second < 38; second++) {
      let distance = 0;
      for (let frame = 1; frame <= 25; frame++) {
        const next = flightAt((second + frame / 25) / 38);
        distance += Math.hypot(next.x - previous.x, next.y - previous.y);
        previous = next;
      }
      distances.push(distance);
    }
    expect(Math.min(...distances)).toBeGreaterThan(0);
    expect(Math.max(...distances) / Math.min(...distances)).toBeLessThan(1.01);
  });
  it('U3: the packaged flight follows the drawn dashes through the loop and the original plane cutout', async () => {
    const css = await readFile('apps/miniprogram/src/pages/generating/spring-travel.wxss', 'utf8');
    const main = css.split('@keyframes spring-feed {')[0];
    const poses = [...main.matchAll(/([\d.]+)% \{ transform: translate3d\(([\d.]+)%,([\d.]+)%,0\) rotate\(([-\d.]+)deg\)/g)];
    expect(poses.length).toBeGreaterThan(100);
    let lastAngle = Number(poses[0][4]);
    for (const [, percent, x, y, angle] of poses) {
      const p = flightAt(Number(percent) / 100 * WAIT_TIME_MS / FEED_TIME_MS);
      expect(Number(x) * 78 / 100).toBeCloseTo(p.x, 2);
      expect(Number(y) * 54 / 100).toBeCloseTo(p.y, 2);
      expect(Math.abs(Number(angle) - lastAngle)).toBeLessThan(35);
      lastAngle = Number(angle);
    }
    const {data, info} = await sharp('apps/miniprogram/src/assets/spring-trail.jpg').removeAlpha().raw().toBuffer({resolveWithObject:true});
    let gap = 0;
    for (let i = 0; i <= 1200; i++) {
      const {x, y} = flightAt(i / 1200);
      const red = data[(Math.round(y) * info.width + Math.round(x)) * info.channels];
      gap = red > 135 ? gap + 1 : 0;
      expect(gap).toBeLessThan(18);
    }
  });
  it('U3: the feed pauses offscreen and holds just short of the end until the work exists', async () => {
    vi.useFakeTimers();
    let status = 'generating';
    const h = miniHarness({ page: 'generating', request: async () => ({
      ...job('job-A', status), workId: status === 'succeeded' ? 'work-A' : undefined,
    }) });
    h.page.data.jobId = 'job-A';
    h.page.onShow();
    await h.settle();
    vi.advanceTimersByTime(400);
    h.page.onHide();
    expect(h.page.data.motionStyle).toBe(springPose(400 / FEED_TIME_MS));
    vi.advanceTimersByTime(60_000);
    h.page.onShow();
    await h.settle();
    expect(h.page.feedPositionMs()).toBe(400);
    expect(h.page.data.motionStyle).toContain('--travel-delay:-400ms');
    await vi.advanceTimersByTimeAsync(40_000);
    const waiting = h.page.data.motionStyle;
    expect(waiting).toContain('--paper-y:-2.000%');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.page.data.motionStyle).toBe(waiting);
    expect(h.page.data.done).toBe(false);
    status = 'succeeded';
    await h.page.poll();
    vi.advanceTimersByTime(400);
    expect(h.page.data.motionLeg).toBe('finish');
    expect(h.page.feedPositionMs()).toBe(WAIT_TIME_MS + 400);
    vi.advanceTimersByTime(360);
    expect(h.page.data.motionStyle).toContain('--paper-y:0.000%');
    h.page.onUnload();
  });
  it('U3: the finished print develops into the work itself after the final feed', async () => {
    vi.useFakeTimers();
    const h = miniHarness({
      page: 'generating',
      request: async (path: string) =>
        path.startsWith('/api/v1/works/')
          ? { id: 'work-A', thumbnailUrl: 'work-A-thumb.jpg', paintingUrl: 'work-A.jpg' }
          : { ...job('job-A', 'succeeded'), workId: 'work-A', sourceUrl: 'photo-A.jpg' },
    });
    h.page.data.jobId = 'job-A';
    h.page._visible = true;
    await h.page.poll();
    await h.settle();
    // The picture on the print is the finished work's, never the original photo.
    expect(h.page.data.art).toBe('work-A-thumb.jpg');
    expect(h.page.data.developed).toBe(false);
    // A fast thumbnail load still allows time for the final feed at the slot.
    vi.advanceTimersByTime(300);
    h.page.artLoaded();
    vi.advanceTimersByTime(1400);
    expect(h.page.data.developed).toBe(false);
    vi.advanceTimersByTime(200);
    expect(h.page.data.developed).toBe(true);
    // Coming back to the page does not look the picture up again or restart development.
    h.page.onHide();
    h.page.onShow();
    await h.settle();
    expect(h.page.data.art).toBe('work-A-thumb.jpg');
    expect(h.page.data.developed).toBe(true);
    h.page.onUnload();
  });
  it('U11: replacing a photo from a resumed job opens the creation page in that style with an empty photo slot', () => {
    const h = miniHarness({
      page: 'generating',
      cache: readyDraft(),
      pages: [{ route: 'pages/works/index' }, { route: 'pages/generating/index' }],
    });
    h.page.data.job = { ...job('job-B', 'failed'), styleId: 'lineart', sourceAssetId: 'photo-B', sourceUrl: 'B.jpg' };
    h.page.changePhoto();
    expect(h.wx.redirectTo).toHaveBeenCalledWith({ url: '/pages/create/index' });
    expect(h.cache.get('draft').styleId).toBe('lineart');
    expect(h.cache.get('draft').sourceAssetId).toBeFalsy();
    expect(h.cache.get('draft').previewUrl).toBeFalsy();
  });
  it('U11: coming back from a creation shows the empty photo slot, and the button opens the creation in progress', async () => {
    const h = miniHarness({
      page: 'create',
      cache: readyDraft(),
      request: async (path: string) => {
        if (path === '/api/v1/generations') return job('job-A');
        if (path === '/api/v1/styles') return { generationEnabled: true };
        if (path.startsWith('/api/v1/generations?')) return job('job-A');
        return null;
      },
    });
    h.page.data.state = 'ready';
    await h.page.generate();
    expect(h.wx.navigateTo).toHaveBeenCalledWith(expect.objectContaining({ url: '/pages/generating/index?jobId=job-A' }));
    expect(h.cache.get('draft')).toMatchObject({ styleId: 'watercolor', activeJobId: 'job-A' });
    expect(h.cache.get('draft').sourceAssetId).toBeFalsy();
    // Back from the generating page.
    h.page.onHide();
    await h.page.onShow();
    expect(h.page.data).toMatchObject({ state: 'empty', preview: '', activeJobId: 'job-A' });
    await h.page.generate();
    expect(h.wx.navigateTo).toHaveBeenLastCalledWith({ url: '/pages/generating/index?jobId=job-A' });
  });
  it('U11: replacing a photo reuses a creation page that is already in the navigation stack', () => {
    const h = miniHarness({
      page: 'generating',
      pages: [
        { route: 'pages/inspiration/index' },
        { route: 'pages/create/index' },
        { route: 'pages/generating/index' },
      ],
    });
    h.page.changePhoto();
    expect(h.wx.navigateBack).toHaveBeenCalledWith({ delta: 1 });
    expect(h.wx.redirectTo).not.toHaveBeenCalled();
  });
  it('U4: an expired draft photo cannot still be submitted as ready', async () => {
    const h = miniHarness({
      page: 'create',
      cache: readyDraft(),
      request: async (path: string) => {
        if (path === '/api/v1/styles') return { generationEnabled: true };
        throw new ClientError('RESOURCE_NOT_FOUND');
      },
    });
    await h.page.onShow();
    expect(h.page.data.state).not.toBe('ready');
    expect(h.cache.get('draft').sourceAssetId).toBeFalsy();
  });
  it('U5: regenerating from a result opens the create page with that style and a blank photo slot', () => {
    const h = miniHarness({ page: 'result', cache: readyDraft() });
    h.page.data.work = { sourceAssetId: 'photo-B', styleId: 'lineart' };
    h.page.recreate();
    expect(h.wx.redirectTo).toHaveBeenCalledWith({ url: '/pages/create/index?styleId=lineart' });
  });
  it('U5b: entering from the style grid starts with a blank photo slot', () => {
    const h = miniHarness({ page: 'create', cache: readyDraft() });
    h.page.onLoad({ styleId: 'lineart' });
    const saved = h.cache.get('draft');
    expect(saved.styleId).toBe('lineart');
    expect(saved.sourceAssetId).toBeFalsy();
    expect(saved.previewUrl).toBeFalsy();
  });
  it('U5c: changing style in a creation retains the uploaded photo', () => {
    const h = miniHarness({ page: 'create', cache: readyDraft() });
    h.page.openStyle();
    expect(h.page.data.sheet).toBe('style');
    h.page.selectStyle({ currentTarget: { dataset: { id: 'lineart' } } });
    expect(h.cache.get('draft')).toMatchObject({ sourceAssetId: 'photo-A', previewUrl: 'A.jpg', styleId: 'lineart' });
  });
  it('U5d: a photo below the minimum resolution is refused before uploading', async () => {
    const upload = vi.fn();
    const h = miniHarness({
      page: 'create',
      upload,
      request: async () => ({ generationEnabled: true }),
      cache: readyDraft(),
      wx: { getImageInfo: (o: any) => o.success({ type: 'jpeg', width: 228, height: 350 }) },
    });
    h.page._visible = true;
    await h.page.choose();
    expect(upload).not.toHaveBeenCalled();
    expect(h.page.data.error).toContain('256');
  });
  it('U5e: the floating tab bar hides while a profile sheet is open', () => {
    const h = miniHarness({ page: 'profile' });
    const tabBar = { setData: vi.fn() };
    h.page.getTabBar = () => tabBar;
    h.page.openPurchase();
    expect(tabBar.setData).toHaveBeenLastCalledWith({ hidden: true });
    h.page.closeSheet();
    expect(tabBar.setData).toHaveBeenLastCalledWith({ hidden: false });
  });
  it('U6: a new month never displays cards from the previous month while loading or offline', async () => {
    const response = deferred();
    const h = miniHarness({ page: 'works', request: () => response.promise });
    h.page.data.month = '2026-09';
    h.page.data.timeZone = 'UTC';
    h.page.data.groups = [{ dateKey: '2026-09-12' }];
    h.page.monthChange({ detail: { value: '2026-10' } });
    const loadingGroups = h.page.data.groups;
    response.reject(new Error('offline'));
    await h.settle();
    expect(loadingGroups).toEqual([]);
    expect(h.page.data.groups).toEqual([]);
  });
  it('U7: refreshing a broken signed image keeps the painting-only export', async () => {
    const h = miniHarness({
      page: 'result',
      request: async () => ({
        id: 'work-A',
        preferredExportVariant: 'composite',
        compositeUrl: 'new.jpg',
        paintingUrl: 'new-painting.jpg',
      }),
    });
    h.page.data.workId = 'work-A';
    await h.page.load();
    await h.page.load();
    expect(h.page.data.variant).toBe('painting');
    expect(h.page.data.work.paintingUrl).toBe('new-painting.jpg');
  });
  it('U8: returning to an album refreshes links and keeps the front work', async () => {
    const request = vi.fn(async () => ({
      works: [{ id: 'work-A' }, { id: 'work-B', compositeUrl: 'fresh.jpg' }],
      total: 2,
      nextCursor: null,
    }));
    const h = miniHarness({ page: 'album', request });
    h.page.data.date = '2026-10-13';
    h.page.data.timeZone = 'UTC';
    await h.page.load();
    h.page.activate(1);
    h.page.onHide?.();
    h.page.onShow?.();
    await h.settle();
    expect(request).toHaveBeenCalledTimes(2);
    expect(h.page.data.active.id).toBe('work-B');
    expect(h.page.data.active.compositeUrl).toBe('fresh.jpg');
  });
  it('a cancelled photo picker never overwrites or uploads after its page has been closed', async () => {
    const chosen = deferred();
    let picker: any;
    const upload = vi.fn(async () => ({ id: 'photo-B', previewUrl: 'B.jpg' }));
    const h = miniHarness({
      page: 'create',
      cache: readyDraft(),
      upload,
      wx: {
        chooseMedia: (o: any) => {
          picker = o;
          chosen.resolve(null);
        },
      },
    });
    h.page._visible = true;
    const selecting = h.page.choose();
    await chosen.promise;
    h.page.onUnload();
    picker.success({ tempFiles: [{ tempFilePath: 'B.jpg', size: 1024 }] });
    await selecting;
    expect(upload).not.toHaveBeenCalled();
    expect(h.cache.get('draft').sourceAssetId).toBe('photo-A');
  });
  it('saving from the album keeps the captured work even when a different card becomes active', async () => {
    const finished = deferred();
    const exported = vi.fn(() => finished.promise);
    const h = miniHarness({ page: 'album', exportImage: exported });
    h.page.data.active = { id: 'work-A' };
    const saving = h.page.save();
    h.page.data.active = { id: 'work-B' };
    finished.resolve(null);
    await saving;
    expect(exported).toHaveBeenCalledWith('work-A', 'painting', 'save');
    expect(h.page.data.busy).toBe(false);
  });
  it.each([
    { name: 'small tap movement', dx: -8, dy: 0, elapsed: 8, expected: 0 },
    { name: 'intentional quick swipe', dx: -35, dy: 2, elapsed: 45, expected: 1 },
    { name: 'slow full swipe', dx: -65, dy: 5, elapsed: 300, expected: 1 },
    { name: 'vertical scroll', dx: -60, dy: 120, elapsed: 100, expected: 0 },
  ])('U13: distinguishes $name from a card flip', async ({ dx, dy, elapsed, expected }) => {
    vi.useFakeTimers();
    const h = miniHarness({ page: 'album' });
    h.page._works = [{ id: 'work-A' }, { id: 'work-B' }];
    h.page.data.total = 2;
    h.page.activate(0);
    h.page.touchStart({ touches: [{ clientX: 100, clientY: 100 }] });
    vi.advanceTimersByTime(elapsed);
    await h.page.touchEnd({ changedTouches: [{ clientX: 100 + dx, clientY: 100 + dy }] });
    expect(h.page.data.index).toBe(expected);
    expect(h.page.data.deckX).toBe(0);
  });
  it('U13: the card under the deck shows the work a drag turns to, and a turned card tucks in under the stack', async () => {
    vi.useFakeTimers();
    const h = miniHarness({ page: 'album' });
    h.page._works = ['A', 'B', 'C', 'D'].map((x) => ({ id: 'work-' + x, compositeUrl: x + '.jpg' }));
    h.page.data.total = 4;
    h.page.activate(0);
    const card = (i: number) => h.page.data.cards.find((c: any) => c.i === i);
    const peeking = () =>
      h.page.data.cards.find(
        (c: any) => c.role === 'under' && !c.fly && (c.side === 'both' || c.side === h.page.data.peek),
      )?.url;
    // A is in front, the next work B and the previous work D wait under it with their pictures.
    expect(card(0)).toMatchObject({ role: 'front', url: 'A.jpg', ready: true });
    expect(card(1)).toMatchObject({ role: 'under', side: 'next', url: 'B.jpg', ready: true });
    expect(card(3)).toMatchObject({ role: 'under', side: 'prev', url: 'D.jpg', ready: true });
    h.page.touchStart({ touches: [{ clientX: 200, clientY: 100 }] });
    h.page.touchMove({ touches: [{ clientX: 140, clientY: 100 }] });
    expect(peeking()).toBe('B.jpg');
    h.page.touchMove({ touches: [{ clientX: 260, clientY: 100 }] });
    expect(peeking()).toBe('D.jpg');
    vi.advanceTimersByTime(300);
    await h.page.touchEnd({ changedTouches: [{ clientX: 120, clientY: 100 }] });
    // B rises to the front at once while A flies out to the left, then lands under the stack.
    expect(h.page.data.index).toBe(1);
    expect(card(1)).toMatchObject({ role: 'front', url: 'B.jpg' });
    expect(card(0)).toMatchObject({ role: 'under', side: 'prev', fly: 'out-left' });
    expect(card(2)).toMatchObject({ role: 'under', side: 'next', url: 'C.jpg' });
    vi.advanceTimersByTime(300);
    expect(card(0).fly).toBe('land');
    vi.advanceTimersByTime(450);
    expect(card(0).fly).toBe('');
    expect(vi.getTimerCount()).toBe(0);
  });
  it('U13: turning either way, across the wrap, never adds, removes or reorders cards', () => {
    vi.useFakeTimers();
    const h = miniHarness({ page: 'album' });
    h.page._works = ['A', 'B', 'C', 'D', 'E', 'F'].map((x) => ({ id: 'work-' + x, compositeUrl: x + '.jpg' }));
    h.page.data.total = 6;
    h.page.activate(0);
    const keys = () => h.page.data.cards.map((c: any) => c.key);
    const all = ['w0', 'w1', 'w2', 'w3', 'w4', 'w5'];
    // Any change to the list makes the view insert or move card nodes, which cuts the thrown
    // card's flight short; so the list stays the same through left and right turns, slow and quick.
    for (const [dir, wait] of [[1, 100], [1, 900], [1, 100], [-1, 100], [-1, 900], [-1, 100], [-1, 100], [-1, 900], [1, 100]]) {
      h.page.turn(h.page.step(dir), dir > 0 ? 'left' : 'right');
      expect(keys()).toEqual(all);
      vi.advanceTimersByTime(wait);
      expect(keys()).toEqual(all);
    }
    // Only the front, its two neighbours and cards still flying have content; the rest are empty.
    vi.advanceTimersByTime(1000);
    expect(h.page.data.index).toBe(5);
    expect(h.page.data.cards.filter((c: any) => c.role !== 'hidden').map((c: any) => c.i)).toEqual([0, 4, 5]);
  });
  it('U13: a long drag gives way gently instead of stopping, and only the newest position is drawn', () => {
    const h = miniHarness({ page: 'album' });
    h.page._works = [{ id: 'work-A' }, { id: 'work-B' }];
    h.page.data.total = 2;
    h.page.activate(0);
    const drawn: number[] = [];
    let finish: (() => void) | undefined;
    const setData = h.page.setData;
    h.page.setData = (patch: any, cb?: () => void) => {
      setData(patch);
      if ('deckX' in patch) drawn.push(patch.deckX);
      finish = cb;
    };
    h.page.touchStart({ touches: [{ clientX: 300, clientY: 100 }] });
    h.page.touchMove({ touches: [{ clientX: 250, clientY: 100 }] });
    // Two moves arrive while the first frame is still being drawn: only the latest is sent.
    h.page.touchMove({ touches: [{ clientX: 200, clientY: 100 }] });
    h.page.touchMove({ touches: [{ clientX: 0, clientY: 100 }] });
    finish?.();
    // 300px of finger travel: 1:1 up to 120px, then 0.4px per pixel (the old code stopped at 160).
    expect(drawn).toEqual([-50, -192]);
  });
});

describe('daily use: save and share callbacks', () => {
  const exportHarness = (wx: Record<string, any>) =>
    miniHarness({
      request: async () => ({ url: 'https://test.invalid/export.jpg' }),
      wx: {
        downloadFile: (o: any) => o.success({ statusCode: 200, tempFilePath: 'download.jpg' }),
        getImageInfo: (o: any) => o.success({ width: 1536, height: 2048 }),
        ...wx,
      },
    });
  it('U9: getSetting failure settles the save operation instead of leaving it busy', async () => {
    const h = exportHarness({
      saveImageToPhotosAlbum: (o: any) => o.fail({ errMsg: 'save:fail' }),
      getSetting: (o: any) => o.fail?.({ errMsg: 'getSetting:fail' }),
    });
    let outcome = 'pending';
    void h
      .load('services/export.ts')
      .exportImage('work-A', 'composite', 'save')
      .then(
        () => {
          outcome = 'saved';
        },
        () => {
          outcome = 'failed';
        },
      );
    await h.settle();
    expect(outcome).toBe('failed');
  });
  it('U9: granting album permission completes the original save with the same file', async () => {
    let saves = 0;
    const save = vi.fn((o: any) => (++saves === 1 ? o.fail({ errMsg: 'auth deny' }) : o.success({})));
    const h = exportHarness({
      saveImageToPhotosAlbum: save,
      getSetting: (o: any) => o.success({ authSetting: { 'scope.writePhotosAlbum': false } }),
      openSetting: (o: any) => o.success?.({ authSetting: { 'scope.writePhotosAlbum': true } }),
    });
    await h.load('services/export.ts').exportImage('work-A', 'composite', 'save');
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1][0].filePath).toBe('download.jpg');
  });
  it.each(['modal', 'settings'])(
    'U9: %s failure releases the operation without a success message',
    async (stage) => {
      const h = exportHarness({
        saveImageToPhotosAlbum: (o: any) => o.fail({ errMsg: 'auth deny' }),
        getSetting: (o: any) => o.success({ authSetting: { 'scope.writePhotosAlbum': false } }),
        showModal: (o: any) => (stage === 'modal' ? o.fail({}) : o.success({ confirm: true })),
        openSetting: (o: any) => o.fail({}),
      });
      await expect(h.load('services/export.ts').exportImage('work-A', 'composite', 'save')).rejects.toThrow();
      expect(h.wx.showToast).not.toHaveBeenCalled();
    },
  );
  it('U9: cancelling sharing is a normal completion', async () => {
    const h = exportHarness({
      canIUse: () => true,
      showShareImageMenu: (o: any) => o.fail({ errMsg: 'showShareImageMenu:fail cancel' }),
    });
    await expect(
      h.load('services/export.ts').exportImage('work-A', 'composite', 'share'),
    ).resolves.toBeUndefined();
  });
  it('U9: declining album permission never claims a successful save', async () => {
    const save = vi.fn((o: any) => o.fail({ errMsg: 'auth deny' }));
    const h = exportHarness({
      saveImageToPhotosAlbum: save,
      getSetting: (o: any) => o.success({ authSetting: { 'scope.writePhotosAlbum': false } }),
      showModal: (o: any) => o.success({ confirm: false }),
      openSetting: vi.fn(),
    });
    await h.load('services/export.ts').exportImage('work-A', 'composite', 'save');
    expect(save).toHaveBeenCalledOnce();
    expect(h.wx.openSetting).not.toHaveBeenCalled();
    expect(h.wx.showToast).not.toHaveBeenCalled();
  });
  it.each(['create', 'result', 'album'])(
    'U10: %s can approve multiple pending privacy calls and reject them when leaving',
    async (page) => {
      let listener: any;
      const h = miniHarness({
        page,
        wx: {
          onNeedPrivacyAuthorization: (fn: any) => {
            listener = fn;
          },
        },
      });
      h.load('app.ts');
      const first = vi.fn(),
        second = vi.fn();
      listener(first);
      listener(second);
      expect(h.page.data.privacyRequested).toBe(true);
      expect(await readFile('apps/miniprogram/src/pages/' + page + '/index.wxml', 'utf8')).toContain(
        '<privacy-dialog',
      );
      h.page.agreePrivacy();
      expect(first).toHaveBeenCalledWith({ event: 'agree', buttonId: 'privacy-agree' });
      expect(second).toHaveBeenCalledWith({ event: 'agree', buttonId: 'privacy-agree' });
      const abandoned = vi.fn();
      listener(abandoned);
      h.page.onHide();
      expect(abandoned).toHaveBeenCalledWith({ event: 'disagree' });
      expect(h.page.data.privacyRequested).toBe(false);
    },
  );
});

describe('WXML build checks', () => {
  it('U1: every shipped template contains syntactically valid binding expressions', async () => {
    await expect(validateMiniTemplates('apps/miniprogram/src')).resolves.toBeUndefined();
  });
  it('U1: the build guard rejects malformed and unterminated bindings', () => {
    expect(() => validateWxml("<view class=\"{{dragging?'dragging':'}}\"/>", 'album.wxml')).toThrow(
      'album.wxml:1',
    );
    expect(() => validateWxml('<view>{{unfinished</view>')).toThrow('unclosed binding');
  });
});

it('keeps a renewed session when a late response reports the previous token expired', async () => {
  const expiresAt = new Date(Date.now() + 3600000).toISOString();
  const cache = new Map([['session', { token: 'old', expiresAt }]]);
  const pending: any[] = [];
  const h = miniHarness({ cache, wx: { request: (options: any) => pending.push(options) } });
  const client = h.load('services/client.ts');
  const first = client.request('/api/v1/works');
  const second = client.request('/api/v1/works/groups');
  await h.settle();
  const expired = { statusCode: 401, data: { error: { code: 'SESSION_EXPIRED' } } };
  pending[0].success(expired);
  await h.settle();
  expect(pending[2].url).toContain('/auth/dev');
  pending[2].success({ statusCode: 200, data: { data: { token: 'fresh', expiresAt } } });
  await h.settle();
  pending[1].success(expired);
  await h.settle();
  expect(pending).toHaveLength(5);
  for (const retry of pending.slice(3)) {
    expect(retry.header.Authorization).toBe('Bearer fresh');
    retry.success({ statusCode: 200, data: { data: true } });
  }
  await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
});

it('retries the calendar after a network error and ignores a late calendar on manual month selection', async () => {
  const late = deferred();
  let calls = 0;
  const groups: string[] = [];
  const h = miniHarness({
    page: 'works',
    request: async (path: string) => {
      if (path.includes('/calendar')) {
        if (++calls === 1) throw new Error('offline');
        if (calls === 2) return { month: '2026-10' };
        return late.promise;
      }
      if (path.includes('/groups')) {
        groups.push(path);
        return { groups: [] };
      }
      return null;
    },
  });
  const state = h.load('stores/state.ts');
  state.currentMonth = () => '';
  state.timeZone = () => 'UTC';
  await h.page.onShow();
  expect(h.page.data.error).toBe('offline');
  await h.page.load();
  expect(groups).toEqual(['/api/v1/works/groups?month=2026-10&timeZone=UTC']);
  const old = h.page.onShow();
  h.page.monthChange({ detail: { value: '2026-11' } });
  late.resolve({ month: '2026-12' });
  await old;
  expect(h.page.data.month).toBe('2026-11');
  expect(groups).toHaveLength(2);
});
