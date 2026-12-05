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
  // Budget the decorative cover alongside native text, so aspectFit does not
  // accumulate empty bands inside an arbitrarily tall flex box.
  // A tall inner screen can keep the reference's portrait composition;
  // a short, wide inner screen uses two columns without a narrow art column.
  const coverWide = width >= 600 && pageHeight / width < 1.1;
  const coverWidth = Math.min(width, width >= 600 ? 680 : 480);
  const coverCompact = pageHeight < 650;
  const coverPad = coverCompact ? 8 : 14;
  const coverGap = coverCompact ? 6 : 10;
  const coverButton = coverCompact ? 44 : 56;
  const coverSubtitle = short ? 0 : coverCompact ? 22 : 29;
  const coverFooter = coverButton + (short ? 0 : coverCompact ? 22 : 26);
  const artRatio = 670 / 854;
  const coverTitle = bounded(
    (pageHeight - coverWidth / artRatio - coverFooter - coverSubtitle - coverPad * 2 - coverGap * 2) / 2.16,
    short ? 25 : coverCompact ? 28 : 44,
    coverCompact ? 32 : 54,
  );
  const style = [
    '--page-height:' + pageHeight + 'px',
    '--window-height:' + height + 'px',
    '--safe-bottom:' + bottom + 'px',
    '--gap:' + gap + 'px',
    '--pad-x:' + bounded(contentWidth * 0.055, 16, 26) + 'px',
    '--hero-size:' + hero + 'px',
    '--cover-title:' + Math.round(coverTitle) + 'px',
    '--cover-width:' + (coverWide ? Math.min(width, 920) : coverWidth) + 'px',
    '--cover-pad-x:' + (width >= 600 ? 26 : bounded(contentWidth * 0.055, 16, 26)) + 'px',
    '--cover-wide-title:' + Math.round(bounded(width * 0.058, 34, 56)) + 'px',
    '--cover-button:' + coverButton + 'px',
    '--cover-pad:' + coverPad + 'px',
    '--cover-gap:' + coverGap + 'px',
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
    coverWide,
    coverCompact,
    coverAspect: artRatio,
    groupPageSize: pageHeight < 600 ? 1 : 2,
    datePageSize: ultra ? 3 : short ? 6 : 9,
    navTop: top,
    navHeight: lane,
    navRight: menu ? Math.max(80, width - menu.left + 12) : 96,
    safeBottom: bottom,
    tabHeight: 60 + bottom,
  };
}
