export interface WindowMetrics {
  windowWidth: number;
  windowHeight: number;
  screenHeight?: number;
  screenTop?: number;
  statusBarHeight?: number;
  safeArea?: { bottom: number; top?: number; left?: number; right?: number };
}
export interface CapsuleMetrics {
  top: number;
  height: number;
  left: number;
}
const bounded = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
export function computeViewport(w: WindowMetrics, menu?: CapsuleMetrics, tabbed = false) {
  const width = Math.max(1, w.windowWidth || 375),
    height = Math.max(1, w.windowHeight || 667);
  const screenTop = Math.max(0, w.screenTop || 0);
  const status = w.statusBarHeight ?? 20;
  if (menu && !(menu.height > 0 && menu.left > 0 && menu.left <= width && menu.top >= status))
    menu = undefined;
  const top = Math.max(0, status - screenTop);
  const lane = menu ? bounded(menu.height + 2 * bounded(menu.top - status, 4, 10), 44, 52) : 44;
  const bottom = w.safeArea ? Math.max(0, Math.min(80, screenTop + height - w.safeArea.bottom)) : 0;
  const pageHeight = Math.max(0, height - top - lane - bottom - (tabbed ? 60 : 0));
  const compact = pageHeight < 590,
    short = pageHeight < 480;
  const ultra = pageHeight < 420;
  const contentWidth = Math.min(width, 480);
  const gap = short ? 6 : compact ? 8 : 12;
  const hero = bounded(contentWidth * 0.09, 25, short ? 28 : compact ? 32 : 38);
  const style = [
    '--page-height:' + pageHeight + 'px',
    '--window-height:' + height + 'px',
    '--safe-bottom:' + bottom + 'px',
    '--gap:' + gap + 'px',
    '--pad-x:' + bounded(contentWidth * 0.055, 16, 26) + 'px',
    '--hero-size:' + hero + 'px',
    '--rpx:' + width / 750 + 'px',
  ].join(';');
  return {
    frameStyle: style,
    frameClass: [compact ? 'compact' : '', short ? 'short' : '', ultra ? 'ultra' : '']
      .filter(Boolean)
      .join(' '),
    viewHeight: pageHeight,
    viewWidth: width,
    compact,
    short,
    ultra,
    groupPageSize: pageHeight < 600 ? 1 : 2,
    datePageSize: ultra ? 3 : short ? 6 : 9,
    navTop: top,
    navHeight: lane,
    navRight: menu ? Math.max(80, width - menu.left + 12) : 96,
    safeBottom: bottom,
    tabHeight: 60 + bottom,
  };
}
