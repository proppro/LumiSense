import { computeViewport } from '../../../../packages/contracts/src/viewport';
export function viewport(tabbed = false) {
  let w: any = { windowWidth: 375, windowHeight: 667, statusBarHeight: 20 };
  let menu: any;
  try {
    w = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
  } catch {}
  try {
    menu = wx.getMenuButtonBoundingClientRect?.();
  } catch {}
  return computeViewport(w, menu, tabbed);
}
export function watchViewport(page: any, tabbed = false) {
  const update = () => {
    const next = viewport(tabbed);
    page.setData(next);
    page.viewportChanged?.(next);
  };
  update();
  if (!page._viewportListener && wx.onWindowResize) {
    page._viewportListener = update;
    wx.onWindowResize(update);
  }
}
export function unwatchViewport(page: any) {
  if (page._viewportListener && wx.offWindowResize) wx.offWindowResize(page._viewportListener);
  page._viewportListener = undefined;
}
