// Coordinates from the 571px spring-camera drawing. Sample its curved trail by
// distance so the airplane and the leading edge of the print share one feed.
const curves = [
  [120, 904, 148, 894, 170, 875],
  [188, 860, 202, 843, 197, 827],
  [194, 815, 184, 810, 173, 812],
  [158, 814, 150, 822, 150, 835],
  [148, 850, 157, 866, 173, 876],
  [187, 886, 207, 890, 226, 890],
  [247, 890, 265, 882, 282, 872],
  [307, 856, 329, 842, 357, 842],
  [389, 841, 413, 850, 439, 868],
  [457, 881, 470, 894, 482, 904],
];
const trail = [{ x: 92, y: 904, distance: 0 }];
// Also used to paint the actual dashed line in the packaged artwork.
export const trailSvgPath = 'M92 904 ' + curves.map(c => 'C' + c.join(' ')).join(' ');
for (const [cx, cy, dx, dy, ex, ey] of curves) {
  const start = trail[trail.length - 1];
  for (let i = 1; i <= 20; i++) {
    const t = i / 20,
      u = 1 - t;
    const x = u ** 3 * start.x + 3 * u * u * t * cx + 3 * u * t * t * dx + t ** 3 * ex;
    const y = u ** 3 * start.y + 3 * u * u * t * cy + 3 * u * t * t * dy + t ** 3 * ey;
    const last = trail[trail.length - 1];
    trail.push({ x, y, distance: last.distance + Math.hypot(x - last.x, y - last.y) });
  }
}
const length = trail[trail.length - 1].distance;
const drawingTick = trail.find((p) => p.x >= 226)!.distance / length;
const arrangingTick = trail.find((p) => p.x >= 360)!.distance / length;

export const FEED_TIME_MS = 38_000;
export const WAITING_LIMIT = 0.98;
export const stillPoses = [0, drawingTick, arrangingTick, WAITING_LIMIT, 1];
export const WAIT_TIME_MS = Math.round(FEED_TIME_MS * WAITING_LIMIT);
function pointAt(distance: number) {
  const end = trail.findIndex((p) => p.distance >= distance);
  if (end <= 0) return end === 0 ? trail[0] : trail[trail.length - 1];
  const a = trail[end - 1],
    b = trail[end];
  const t = (distance - a.distance) / (b.distance - a.distance);
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

export function flightAt(feed: number) {
  const distance = length * feed,
    at = pointAt(distance);
  const a = pointAt(distance - 4),
    b = pointAt(distance + 4);
  const heading = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  return { x: at.x, y: at.y - 774, angle: heading + 32.86 };
}

// Percentages are relative to the 78 × 54 plane sprite and scale with the scene.
export function planeTransform({ x, y, angle }: ReturnType<typeof flightAt>) {
  return `translate3d(${(x / 78 * 100).toFixed(4)}%,${(y / 54 * 100).toFixed(4)}%,0) rotate(${angle.toFixed(3)}deg) scale(.70) translate(-53%,-46%)`;
}

export function springPose(feed: number) {
  return `--paper-y:${((feed - 1) * 100).toFixed(3)}%;--plane-transform:${planeTransform(flightAt(feed))}`;
}
