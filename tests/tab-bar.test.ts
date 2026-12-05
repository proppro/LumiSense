import { describe, it, expect, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const dir = resolve('apps/miniprogram/src/custom-tab-bar');
afterEach(() => vi.useRealTimers());

// Runs the view-layer lens script against a stand-in for the tab bar nodes that records every
// style and class written to them. The dock is 308px wide at x=24, so each tab is 100px wide.
function lens() {
  const module = { exports: {} as any };
  runInNewContext(readFileSync(resolve(dir, 'lens.wxs'), 'utf8'), { module });
  const glass = module.exports,
    state: any = {},
    styles: Record<string, any> = {},
    classes: Record<string, Set<string>> = {},
    calls: any[] = [];
  const owner = {
    getState: () => state,
    selectComponent: (selector: string) => ({
      setStyle: (style: any) => (styles[selector] = style),
      addClass: (name: string) => (classes[selector] ||= new Set()).add(name),
      removeClass: (name: string) => classes[selector]?.delete(name),
    }),
    callMethod: (name: string, args?: any) => calls.push([name, args]),
  };
  let time = 0;
  return {
    glass,
    owner,
    styles,
    calls,
    lifted: () => !!classes['.lens-body']?.has('lifted'),
    cfg: (patch: Record<string, any> = {}) => ({
      index: 0,
      instant: false,
      hidden: false,
      count: 3,
      left: 24,
      width: 308,
      epoch: 0,
      seq: 1,
      ...patch,
    }),
    x: (selector: string) => Number(/translate3d\((-?[\d.]+)px/.exec(styles[selector]?.transform)?.[1]),
    touch: (clientX: number, identifier = 0) => ({ identifier, clientX, clientY: 700 }),
    event: (touches: any[], changedTouches = touches) => ({ touches, changedTouches, timeStamp: (time += 20) }),
  };
}

describe('tab bar lens: view layer', () => {
  it('moves the copy row opposite the lens and picks the tab the lens is released over', () => {
    const l = lens();
    l.glass.sync(l.cfg({ index: 1 }), null, l.owner);
    expect(l.x('.lens')).toBe(100);
    expect(l.x('.lens-row')).toBe(-100);
    expect(l.styles['.lens-mag']).toMatchObject({ transform: 'scale(1,1)', 'transform-origin': '150px 50%' });
    l.glass.start(l.event([l.touch(178)]), l.owner);
    expect(l.lifted()).toBe(true);
    for (const clientX of [190, 240, 300, 330]) {
      l.glass.move(l.event([l.touch(clientX)]), l.owner);
      expect(l.x('.lens-row')).toBeCloseTo(-l.x('.lens'));
      // Every write carries the whole style, so the magnifier never loses its origin or scale.
      expect(Object.keys(l.styles['.lens-mag']).sort()).toEqual(['transform', 'transform-origin', 'transition']);
    }
    l.glass.end(l.event([], [l.touch(330)]), l.owner);
    expect(l.x('.lens')).toBe(200);
    expect(l.x('.lens-row')).toBe(-200);
    expect(l.lifted()).toBe(false);
    expect(l.calls).toEqual([['pick', { index: 2 }]]);
  });
  it('ignores same-epoch syncs during a drag, and a new epoch clears a drag whose release was lost', () => {
    const l = lens();
    l.glass.sync(l.cfg(), null, l.owner);
    l.glass.start(l.event([l.touch(78)]), l.owner);
    l.glass.move(l.event([l.touch(200)]), l.owner);
    expect(l.x('.lens')).toBe(122);
    l.glass.sync(l.cfg({ seq: 2 }), null, l.owner);
    expect(l.x('.lens')).toBe(122);
    // The page was hidden before the finger lifted, so the release never arrives.
    l.glass.sync(l.cfg({ epoch: 1, seq: 3, instant: true }), null, l.owner);
    expect(l.x('.lens')).toBeCloseTo(0);
    expect(l.x('.lens-row')).toBeCloseTo(0);
    expect(l.lifted()).toBe(false);
    l.glass.move(l.event([l.touch(260)]), l.owner);
    l.glass.end(l.event([], [l.touch(260)]), l.owner);
    expect(l.x('.lens')).toBeCloseTo(0);
    expect(l.calls).toEqual([]);
  });
  it('lets a second finger neither restart nor end the drag', () => {
    const l = lens();
    l.glass.sync(l.cfg(), null, l.owner);
    l.glass.start(l.event([l.touch(78, 1)]), l.owner);
    l.glass.move(l.event([l.touch(160, 1)]), l.owner);
    l.glass.start(l.event([l.touch(160, 1), l.touch(300, 2)], [l.touch(300, 2)]), l.owner);
    l.glass.move(l.event([l.touch(180, 1), l.touch(300, 2)]), l.owner);
    expect(l.x('.lens')).toBe(102);
    l.glass.end(l.event([l.touch(180, 1)], [l.touch(300, 2)]), l.owner);
    expect(l.lifted()).toBe(true);
    l.glass.move(l.event([l.touch(270, 1)]), l.owner);
    expect(l.x('.lens')).toBe(192);
    l.glass.end(l.event([], [l.touch(270, 1)]), l.owner);
    expect(l.calls).toEqual([['pick', { index: 2 }]]);
  });
  it('puts the lens back without switching when the bar is hidden mid-drag', () => {
    const l = lens();
    l.glass.sync(l.cfg({ index: 1 }), null, l.owner);
    l.glass.start(l.event([l.touch(178)]), l.owner);
    l.glass.move(l.event([l.touch(300)]), l.owner);
    l.glass.sync(l.cfg({ index: 1, hidden: true, seq: 2 }), null, l.owner);
    expect(l.x('.lens')).toBe(100);
    expect(l.x('.lens-row')).toBe(-100);
    expect(l.lifted()).toBe(false);
    l.glass.end(l.event([], [l.touch(300)]), l.owner);
    expect(l.calls).toEqual([]);
  });
  it('rests on the selected tab before the dock is measured and asks for a measurement on touch', () => {
    const l = lens();
    l.glass.sync(l.cfg({ index: 2, width: 0 }), null, l.owner);
    expect(l.styles['.lens'].transform).toBe('translate3d(200%,0,0)');
    expect(l.styles['.lens-row'].transform).toContain('translate3d(-66.66');
    l.glass.start(l.event([l.touch(100)]), l.owner);
    expect(l.lifted()).toBe(false);
    expect(l.calls).toEqual([['remeasure', undefined]]);
  });
});

// Loads the tab bar component logic with a stub wx.switchTab.
function tabBar(switchTab: (o: any) => void = () => {}) {
  const wx = { switchTab: vi.fn(switchTab) };
  const stack: { route: string }[] = [];
  let definition: any;
  const code = ts.transpileModule(readFileSync(resolve(dir, 'index.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  runInNewContext(code, {
    module,
    exports: module.exports,
    require: () => ({ viewport: () => ({ safeBottom: 0, tabHeight: 60 }) }),
    Component: (d: any) => (definition = d),
    wx,
    getCurrentPages: () => stack,
    setTimeout,
    clearTimeout,
    Date,
  });
  const make = (selected: number) => {
    const bar: any = {
      data: structuredClone(definition.data),
      setData(patch: Record<string, any>) {
        Object.assign(this.data, patch);
        if ('selected' in patch) definition.observers.selected.call(this, this.data.selected);
        if ('hidden' in patch) definition.observers.hidden.call(this, this.data.hidden);
      },
      ...definition.methods,
    };
    definition.lifetimes.attached.call(bar);
    bar.setData({ selected });
    vi.advanceTimersByTime(100);
    return bar;
  };
  return {
    wx,
    make,
    hide: (bar: any) => definition.pageLifetimes.hide.call(bar),
    // The page `route` comes to the top of the stack and its bar is shown.
    show: (bar: any, route: string) => {
      stack.push({ route });
      definition.pageLifetimes.show.call(bar);
    },
  };
}
const tap = (index: number) => ({ currentTarget: { dataset: { index } } });

describe('tab bar lens: logic layer', () => {
  it('re-places the lens every time the page shows its tab, even when the tab did not change', () => {
    vi.useFakeTimers();
    const h = tabBar(),
      bar = h.make(1);
    expect(bar.data.lensState).toMatchObject({ index: 1, instant: false });
    const seq = bar.data.lensState.seq;
    bar.setData({ selected: 1 });
    vi.advanceTimersByTime(100);
    expect(bar.data.lensState.index).toBe(1);
    expect(bar.data.lensState.seq).toBeGreaterThan(seq);
  });
  it('rests the lens on its own tab and starts a new epoch when the page is hidden', () => {
    vi.useFakeTimers();
    const h = tabBar(),
      bar = h.make(1);
    bar.pick({ index: 2 });
    expect(h.wx.switchTab).toHaveBeenCalledWith(expect.objectContaining({ url: '/pages/profile/index' }));
    const epoch = bar.data.lensState.epoch;
    h.hide(bar);
    expect(bar.data.lensState).toMatchObject({ index: 1, instant: true, epoch: epoch + 1 });
  });
  it('ignores a second switch while one is under way and keeps the lens on the tab being opened', () => {
    vi.useFakeTimers();
    const h = tabBar(),
      bar = h.make(0);
    bar.pick({ index: 2 });
    expect(bar.data.lensState.index).toBe(2);
    bar.pick({ index: 1 });
    vi.advanceTimersByTime(500);
    bar.switchTab(tap(1));
    expect(h.wx.switchTab).toHaveBeenCalledTimes(1);
    expect(bar.data.lensState.index).toBe(2);
  });
  it('springs the lens back to its own tab and unlocks when a switch fails', () => {
    vi.useFakeTimers();
    const h = tabBar((o) => o.fail?.({ errMsg: 'switchTab:fail' })),
      bar = h.make(0);
    bar.pick({ index: 2 });
    expect(bar.data.lensState.index).toBe(0);
    vi.advanceTimersByTime(500);
    bar.switchTab(tap(1));
    expect(h.wx.switchTab).toHaveBeenCalledTimes(2);
    expect(bar.data.lensState.index).toBe(0);
  });
  it('comes back to its own tab when shown, even if another bar parked it elsewhere', () => {
    vi.useFakeTimers();
    const h = tabBar(),
      works = h.make(1),
      profile = h.make(2);
    h.hide(works);
    // Tapping 作品 on the profile bar parks every other bar on 我的 before switching.
    profile.switchTab(tap(1));
    expect(works.data.lensState.index).toBe(2);
    const epoch = works.data.lensState.epoch;
    // The works page shows without telling its bar anything.
    h.show(works, 'pages/works/index');
    vi.advanceTimersByTime(100);
    expect(works.data.selected).toBe(1);
    // A new epoch: the lens script drops any touch it lost track of and applies the placement.
    expect(works.data.lensState).toMatchObject({ index: 1, instant: false });
    expect(works.data.lensState.epoch).toBeGreaterThan(epoch);
  });
  it('the lens script applies the placement after a lost release once the page shows its tab', () => {
    const l = lens();
    l.glass.sync(l.cfg({ index: 1 }), null, l.owner);
    // A touch starts on the bar and its release never arrives.
    l.glass.start(l.event([l.touch(178)]), l.owner);
    l.glass.move(l.event([l.touch(300)]), l.owner);
    // Another bar's switch parks this one on 我的, then this page shows its own tab again.
    l.glass.sync(l.cfg({ index: 2, instant: true, seq: 2, epoch: 0 }), null, l.owner);
    l.glass.sync(l.cfg({ index: 1, seq: 3, epoch: 1 }), null, l.owner);
    expect(l.x('.lens')).toBe(100);
    expect(l.lifted()).toBe(false);
  });
  it('only re-places the lens when it is released over its own tab', () => {
    vi.useFakeTimers();
    const h = tabBar(),
      bar = h.make(1);
    const seq = bar.data.lensState.seq;
    bar.pick({ index: 1 });
    expect(h.wx.switchTab).not.toHaveBeenCalled();
    expect(bar.data.lensState.index).toBe(1);
    expect(bar.data.lensState.seq).toBeGreaterThan(seq);
  });
  it('reconciles rapid back-and-forth drags even when pageLifetimes.show/hide do not fire', () => {
    vi.useFakeTimers();
    const h = tabBar(),
      insp = h.make(0),
      works = h.make(1),
      prof = h.make(2);
    // Drag from 灵感(0) -> 我的(2); unrelated 作品(1) bar must stay on 1, not be parked on 2.
    insp.pick({ index: 2 });
    expect(works.data.lensState.index).toBe(1);
    expect(prof.data.lensState.index).toBe(2);
    // Simulate iOS WeChat where only the target page's onShow setData({ selected }) fires (no hide/show).
    prof.setData({ selected: 2 });
    vi.advanceTimersByTime(100);
    // Inspiration bar was automatically unlocked and returned to its own tab 0.
    expect(insp.data.lensState.index).toBe(0);
    // Immediately drag back 我的(2) -> 灵感(0), then within 400ms drag 灵感(0) -> 作品(1).
    prof.pick({ index: 0 });
    insp.setData({ selected: 0 });
    vi.advanceTimersByTime(100);
    expect(insp.data.lensState.index).toBe(0);
    insp.pick({ index: 1 });
    expect(h.wx.switchTab).toHaveBeenLastCalledWith(expect.objectContaining({ url: '/pages/works/index' }));
    expect(insp.data.lensState.index).toBe(1);
  });
  it('snaps the lens back to its own tab if switchTab is silently dropped without failing', () => {
    vi.useFakeTimers();
    const h = tabBar(),
      insp = h.make(0);
    insp.pick({ index: 2 });
    expect(insp.data.lensState.index).toBe(2);
    vi.advanceTimersByTime(1250);
    expect(insp.data.lensState.index).toBe(0);
  });
  it('re-seats a stranded lens on tap when a same-epoch snap-back arrived during a touch', () => {
    const l = lens();
    l.glass.sync(l.cfg({ index: 0 }), null, l.owner);
    l.glass.start(l.event([l.touch(78)]), l.owner);
    l.glass.move(l.event([l.touch(300)]), l.owner);
    l.glass.end(l.event([], [l.touch(300)]), l.owner);
    expect(l.x('.lens')).toBe(200);
    // Finger touches down again before logic layer's snap-back to index 0 arrives, then lifts without moving.
    l.glass.start(l.event([l.touch(300)]), l.owner);
    l.glass.sync(l.cfg({ index: 0, seq: 2, epoch: 0 }), null, l.owner);
    l.glass.end(l.event([], [l.touch(300)]), l.owner);
    expect(l.x('.lens')).toBe(0);
    expect(l.x('.lens-row')).toBe(0);
  });
});
