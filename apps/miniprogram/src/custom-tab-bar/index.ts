import { viewport } from '../services/viewport';
// Every tab page owns its own tab bar instance. Remember where the glass lens was last
// shown so the next page's instance can glide from that tab instead of jumping.
const TABS = ['inspiration', 'works', 'profile'];
// A tab switch that has not hidden this page yet blocks another one for this long.
const NAV_LOCK = 1200;
let lastTab = 0;
const bars = new Set<any>();
function updateMetrics(component: any) {
  const v = viewport(true);
  component.setData({ safeBottom: v.safeBottom, tabHeight: v.tabHeight });
  measure(component);
}
// The view-layer lens script needs the dock's real geometry to follow the finger.
function measure(component: any) {
  try {
    const query = wx.createSelectorQuery?.();
    if (!query?.in) return;
    query
      .in(component)
      .select('.tab-dock')
      .boundingClientRect((rect: any) => {
        if (rect?.width && (rect.width !== component._dock?.width || rect.left !== component._dock?.left)) {
          component._dock = { left: rect.left, width: rect.width };
          // Avoid pushing a parked lens position while a glide timer is about to move it.
          if (!component._glideTimer) setLens(component);
        }
      })
      .exec();
  } catch {}
}
// lens.wxs is the only thing that moves the lens. Every call hands it a fresh state object, so it
// re-places the lens even when the tab did not change (a drag may have left it elsewhere), and the
// epoch changes whenever the page is hidden or shown, so a touch whose release never arrived cannot
// keep the lens stuck mid-drag.
function setLens(component: any, patch: Record<string, any> = {}, instant = false) {
  const next = { ...component.data, ...patch };
  component._seq = (component._seq || 0) + 1;
  if (instant) component._instantAt = Date.now();
  component.setData({
    ...patch,
    lensState: {
      index: next.lens,
      instant,
      hidden: next.hidden,
      count: TABS.length,
      left: component._dock?.left || 0,
      width: component._dock?.width || 0,
      epoch: component._epoch || 0,
      seq: component._seq,
    },
  });
}
function clearNav(component: any) {
  component._navAt = 0;
  if (component._navGuardTimer) clearTimeout(component._navGuardTimer);
  component._navGuardTimer = 0;
}
function glide(component: any, to: number) {
  clearTimeout(component._glideTimer);
  component._glideTimer = 0;
  lastTab = to;
  const move = () => {
    component._glideTimer = 0;
    setLens(
      component,
      component.data.lens === to ? {} : { lens: to, phase: component.data.phase === 1 ? 2 : 1 },
    );
  };
  // Let a lens that was just put in place render first; otherwise the glide would be instant.
  if (Date.now() - (component._instantAt || 0) < 80) component._glideTimer = setTimeout(move, 34);
  else move();
}
function locked(component: any) {
  return Date.now() - (component._navAt || 0) < NAV_LOCK;
}
// Each tab page has its own bar, and the page being shown is on top of the stack, so a bar can
// tell its own tab without waiting for the page to say so.
function ownTab(fallback: number) {
  try {
    const pages = getCurrentPages(),
      route = pages[pages.length - 1]?.route || '',
      i = TABS.findIndex((t) => route === 'pages/' + t + '/index');
    return i >= 0 ? i : fallback;
  } catch {
    return fallback;
  }
}
// Reset any other tab bar instance that did not receive pageLifetimes.hide on iOS WeChat, so
// returning to it quickly can never inherit a stale lock, a lost drag, or a misplaced lens.
function resetOtherBars(active: any) {
  bars.forEach((bar) => {
    if (bar === active) return;
    bar._shown = false;
    clearNav(bar);
    clearTimeout(bar._glideTimer);
    bar._glideTimer = 0;
    if (bar.data.lens !== bar.data.selected) {
      bar._epoch = (bar._epoch || 0) + 1;
      setLens(bar, { lens: bar.data.selected }, true);
    }
  });
}
function go(component: any, to: number, parkAt: number) {
  clearNav(component);
  component._navAt = Date.now();
  component._navTo = to;
  lastTab = parkAt;
  // Park only the target tab bar so unrelated tab bars never get stranded on another tab.
  bars.forEach((bar) => {
    if (bar !== component && bar.data.selected === to) {
      clearTimeout(bar._glideTimer);
      bar._glideTimer = 0;
      setLens(bar, { lens: parkAt }, true);
    }
  });
  // Safety net: if WeChat silently drops switchTab without calling fail or hiding this page,
  // snap the lens back to this page's own tab once the lock expires.
  const navAt = component._navAt;
  component._navGuardTimer = setTimeout(() => {
    component._navGuardTimer = 0;
    if (component._navAt !== navAt || !component._shown) return;
    component._navAt = 0;
    const current = ownTab(component.data.selected);
    lastTab = current;
    component._epoch = (component._epoch || 0) + 1;
    setLens(component, { lens: current });
  }, NAV_LOCK);
  wx.switchTab({
    url: '/pages/' + (TABS[to] || TABS[0]) + '/index',
    fail: () => {
      // Stay on this tab and spring the lens back to it.
      clearNav(component);
      const current = ownTab(component.data.selected);
      lastTab = current;
      component._epoch = (component._epoch || 0) + 1;
      setLens(component, { lens: current });
    },
  });
}
Component({
  data: {
    selected: 0,
    hidden: false,
    safeBottom: 0,
    tabHeight: 60,
    lens: 0,
    phase: 0,
    lensState: null as Record<string, any> | null,
  },
  observers: {
    // Set every time the page shows (on iOS WeChat custom-tab-bar, pageLifetimes.show/hide may not
    // fire reliably, while each tab page's onShow always calls getTabBar().setData({ selected })).
    // Always unlock this bar, reconcile inactive bars, and bump the epoch so lens.wxs drops any
    // touch whose release never arrived and glides cleanly onto this page's tab.
    selected(value: number) {
      const self = this as any;
      self._shown = true;
      clearNav(self);
      self._navTo = value;
      self._epoch = (self._epoch || 0) + 1;
      resetOtherBars(self);
      glide(this, value);
    },
    hidden() {
      setLens(this);
    },
  },
  lifetimes: {
    attached() {
      bars.add(this);
      (this as any)._shown = true;
      setLens(this, { lens: lastTab }, true);
      updateMetrics(this);
    },
    ready() {
      measure(this);
    },
    detached() {
      bars.delete(this);
      clearNav(this);
      clearTimeout((this as any)._glideTimer);
    },
  },
  pageLifetimes: {
    show() {
      const self = this as any;
      self._shown = true;
      clearNav(self);
      updateMetrics(this);
      // Rest on this page's own tab, also when the page's own update is late or missing.
      this.setData({ selected: ownTab(this.data.selected) });
    },
    hide() {
      const self = this as any;
      self._shown = false;
      clearNav(self);
      clearTimeout(self._glideTimer);
      self._glideTimer = 0;
      // End any drag the page change interrupted and rest the lens on this page's own tab, so
      // returning here by any route never shows it on another tab.
      self._epoch = (self._epoch || 0) + 1;
      setLens(this, { lens: this.data.selected }, true);
    },
    resize() {
      updateMetrics(this);
    },
  },
  methods: {
    switchTab(e: any) {
      const i = Number(e.currentTarget.dataset.index),
        from = ownTab(this.data.selected);
      if (from !== this.data.selected) {
        this.setData({ selected: from });
        return;
      }
      // A drag already switched; ignore the tap the same touch may produce.
      if (i === from || this.data.hidden || locked(this) || Date.now() - ((this as any)._picked || 0) < 400)
        return;
      go(this, i, from);
    },
    // Called by lens.wxs when a drag releases the lens over a tab.
    pick(e: { index: number }) {
      const self = this as any,
        i = Number(e?.index),
        from = ownTab(this.data.selected);
      self._picked = Date.now();
      if (from !== this.data.selected) {
        this.setData({ selected: from });
        return;
      }
      // The lens script is already springing onto the tab; only the next page needs updating.
      if (i >= 0 && i < TABS.length && i !== from && !this.data.hidden && self._shown) {
        if (!locked(this)) {
          // Keep the logic layer in step with the lens, so a later sync cannot pull it back
          // mid-switch; a failed or dropped switch springs it back to this tab.
          setLens(this, { lens: i });
          return go(this, i, i);
        }
        // A switch is already under way: keep the lens on the tab it is going to.
        const target = typeof self._navTo === 'number' && self._navTo >= 0 && self._navTo < TABS.length ? self._navTo : from;
        return setLens(this, { lens: target });
      }
      // Released over this page's own tab, or while the bar cannot switch: put the lens back.
      self._epoch = (self._epoch || 0) + 1;
      setLens(this, { lens: from });
    },
    // lens.wxs asks for this when a touch arrives before the dock was measured.
    remeasure() {
      measure(this);
    },
  },
});
