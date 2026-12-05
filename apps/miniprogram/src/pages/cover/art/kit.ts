// @ts-nocheck
// 画布绘制代码原样移植自首页动画设计稿，只把 require/module.exports 换成了 import/export。
// pages/cover/art/kit.ts
// 几个画布动画共用的小工具：缓动、曲线、固定种子的随机数、带暂停的动画时钟

function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
function lerp(a, b, t) { return a + (b - a) * t; }
function seg(t, a, b) { return clamp((t - a) / (b - a), 0, 1); }
function sstep(a, b, x) { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }

const E = {
  out: (t) => 1 - Math.pow(1 - t, 3),
  inOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  smooth: (t) => t * t * t * (t * (t * 6 - 15) + 10),
  back: (c) => (t) => { const u = t - 1; return 1 + (c + 1) * u * u * u + c * u * u; }
};

// 固定种子的随机数：同一个种子每次画出来的纹理都一样
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Catmull-Rom 曲线：穿过给定的点
function curve(pts, n) {
  n = n || 8;
  const P = [pts[0], ...pts, pts[pts.length - 1]], out = [];
  for (let i = 1; i < P.length - 2; i++) {
    const p0 = P[i - 1], p1 = P[i], p2 = P[i + 1], p3 = P[i + 2];
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      out.push([0, 1].map((j) => 0.5 * (2 * p1[j] + (-p0[j] + p2[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2 + (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t3)));
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

// 折线按固定间距重新取点（closed 为 true 时首尾相连）
function resample(pts, step, closed) {
  const src = closed ? pts.concat([pts[0]]) : pts, out = [src[0]];
  let carry = 0;
  for (let i = 1; i < src.length; i++) {
    const a = src[i - 1], b = src[i], d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let s = step - carry;
    while (s <= d) {
      const u = s / d;
      out.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]);
      s += step;
    }
    carry = d - (s - step);
  }
  if (!closed) out.push(src[src.length - 1]);
  return out;
}

// 点是否在多边形里（射线法）
function inside(poly, x, y) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}

// 画布按 dpr 设好尺寸，返回 2d 上下文
function setup(canvas, W, H, dpr) {
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  return canvas.getContext('2d');
}

// 动画循环：start / stop 可以反复调用，停下的那段时间不计入时钟
function loop(canvas, draw) {
  let running = false, raf = 0, startAt = 0, pausedAt = 0, pausedTotal = 0;
  const clock = () => Date.now() - startAt - pausedTotal;
  function frame() {
    if (!running) return;
    draw(clock());
    raf = canvas.requestAnimationFrame(frame);
  }
  return {
    clock,
    started: () => startAt > 0,
    running: () => running,
    start() {
      if (running) return;
      running = true;
      if (!startAt) startAt = Date.now();
      else if (pausedAt) pausedTotal += Date.now() - pausedAt;
      pausedAt = 0;
      frame();
    },
    stop() {
      if (!running) return;
      running = false;
      pausedAt = Date.now();
      if (raf) canvas.cancelAnimationFrame(raf);
      raf = 0;
    }
  };
}

export { clamp, lerp, seg, sstep, E, rng, curve, resample, inside, setup, loop };
