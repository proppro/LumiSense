// @ts-nocheck
// 画布绘制代码原样移植自首页动画设计稿，只把 require/module.exports 换成了 import/export。
// pages/cover/art/cat.ts
// 一笔画的猫（线稿）：毛线球从左边滚进来，身后拉出一条线；线从左往右慢慢拱起来，一笔变成一只弓着背伸懒腰的猫。
// 猫眯起眼，尾巴轻轻一勾，之后安静地呼吸，尾巴尖慢慢摆，耳朵偶尔抖一下。
// 这里只负责「画猫」：时钟、毛线球和换画风都由 hero.js 统一管。

import { clamp, lerp, seg, sstep, E } from './kit';
import { XB, BALL_R, CAT_L, CAT_R, EYE, catPath } from './catshape';

/* ---------- 节奏（毫秒） ---------- */
const T = {
  roll: [300, 2500], // 毛线球滚进来（开始, 停下）
  rise: [800, 1700], // 线开始拱起来：猫尾那头 800ms 开始，猫头那头 1700ms 开始
  riseDur: 750, // 每一处拱起来用多久
  eye: 2350, // 眯眼
  reveal: 2450, // 通知页面：文案可以浮现了
  flick: 2600, // 尾巴一勾
  breathe: 3300, // 开始呼吸
  breath: 3400, // 一次呼吸多久
  sway: 2600, // 尾巴尖摆一个来回多久
  ear: [5100, 5600] // 第一次抖耳朵的时间、之后每隔多久抖一次
};

/* ---------- 配色 ---------- */
const INK = '#161616';
const YARN = '#FFCDB8';
// 毛线球上的线：[倾斜角, 每条弧离球心的偏移（相对半径）]
const YARN_WRAPS = [[0.6, [-0.62, -0.2, 0.22, 0.62]]];

const riseEase = E.back(1); // 拱起来时微微多冲一点再落回
const rollEase = E.back(0.45); // 毛线球停下时往前多滚一点点再回来

// 毛线球（球心 X, Y，半径 R，转角 rot）
function drawBall(ctx, X, Y, R, rot, lw) {
  ctx.save();
  ctx.translate(X, Y);
  ctx.beginPath();
  ctx.arc(0, 0, R, 0, Math.PI * 2);
  ctx.fillStyle = YARN;
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.rotate(rot);
  ctx.beginPath();
  for (const [tilt, offs] of YARN_WRAPS) {
    const c = Math.cos(tilt), sn = Math.sin(tilt);
    for (const o of offs) {
      const rx = Math.sqrt(1 - o * o) * R, ry = rx * 0.42;
      for (let i = 0; i <= 14; i++) {
        const a = (Math.PI * i) / 14, ex = Math.cos(a) * rx, ey = o * R + Math.sin(a) * ry;
        const X2 = ex * c - ey * sn, Y2 = ex * sn + ey * c;
        if (i) ctx.lineTo(X2, Y2); else ctx.moveTo(X2, Y2);
      }
    }
  }
  ctx.strokeStyle = INK;
  ctx.lineWidth = lw * 0.55;
  ctx.stroke();
  ctx.restore();
  ctx.beginPath();
  ctx.arc(0, 0, R, 0, Math.PI * 2);
  ctx.strokeStyle = INK;
  ctx.lineWidth = lw;
  ctx.stroke();
  ctx.restore();
}

// 眯起的眼睛：一道往下弯的弧，e 是画到多少（0 ~ 1）
function drawEye(ctx, P, e, lw, color) {
  ctx.beginPath();
  ctx.moveTo(P[0][0], P[0][1]);
  const n = 12;
  for (let i = 1; i <= Math.ceil(n * e); i++) {
    const u = Math.min(i / n, e), v = 1 - u;
    ctx.lineTo(v * v * P[0][0] + 2 * v * u * P[1][0] + u * u * P[2][0], v * v * P[0][1] + 2 * v * u * P[1][1] + u * u * P[2][1]);
  }
  ctx.strokeStyle = color || INK;
  ctx.lineWidth = lw;
  ctx.lineCap = 'round';
  ctx.stroke();
}

/* ---------- 画猫 ----------
 * L：设计坐标 → 画布像素（k 缩放，ox / oy 是设计坐标原点、也就是地面在画布上的位置，lw 线宽）
 * 返回的 draw(t) 只画线和眼睛，不清屏、不画毛线球；ballAt(t) 给出开场时毛线球滚到了哪（设计坐标 x）
 */
function makeCat(ctx, L) {
  const { k, ox, oy } = L;
  const sx = (x) => ox + x * k;
  const ballFrom = (-BALL_R * 2 * k - 8 - ox) / k; // 从画布左边外面滚进来
  // 地面线从画布左边淡入，到猫的后腿之前就已经是实线
  const fade = ctx.createLinearGradient(0, 0, Math.max(12, sx(CAT_L) - 10), 0);
  fade.addColorStop(0, 'rgba(22,22,22,0)');
  fade.addColorStop(1, INK);

  const base = catPath(ballFrom, 0, 0);
  const riseAt = (x) => lerp(T.rise[0], T.rise[1], clamp((x - CAT_L) / (CAT_R - CAT_L), 0, 1));
  const riseStart = base.map((p) => riseAt(p[0]));
  let flickAt = -1e9, lastKey = '0|0', lastPts = base;

  // 尾巴：第一次 0 → 勾紧 → 松开停在 0.55；之后尾巴尖慢慢摆；flick() 时再勾一下
  function curlAt(t) {
    let c = 0;
    if (t >= T.flick) {
      const a = E.out(seg(t, T.flick, T.flick + 280)), b = E.smooth(seg(t, T.flick + 280, T.flick + 900));
      c = lerp(lerp(0, 1, a), 0.55, b);
    }
    const s0 = T.flick + 900;
    if (t > s0) c += 0.07 * sstep(s0, s0 + 1200, t) * Math.sin(((t - s0) / T.sway) * Math.PI * 2);
    if (t >= flickAt) {
      const a = E.out(seg(t, flickAt, flickAt + 280)), b = E.smooth(seg(t, flickAt + 280, flickAt + 900));
      c = lerp(c, 1, a * (1 - b));
    }
    return c;
  }
  // 耳朵：隔一会儿快速抖两下
  function earAt(t) {
    if (t < T.ear[0]) return 0;
    const u = (t - T.ear[0]) % T.ear[1];
    const bump = (x) => (x > 0 && x < 160 ? Math.sin((Math.PI * x) / 160) : 0);
    return bump(u) + 0.6 * bump(u - 210);
  }
  function breathAt(t) {
    if (t < T.breathe) return 1;
    return 1 + 0.012 * sstep(0, 600, t - T.breathe) * Math.sin(((t - T.breathe) / T.breath) * Math.PI * 2);
  }
  function ballAt(t) {
    return lerp(ballFrom, XB, rollEase(seg(t, T.roll[0], T.roll[1])));
  }

  function draw(t) {
    const br = breathAt(t);
    const formed = t >= T.rise[1] + T.riseDur;
    const curl = curlAt(t), ear = earAt(t);
    const key = curl.toFixed(4) + '|' + ear.toFixed(3);
    if (key !== lastKey) { lastPts = curl > 0 || ear > 0 ? catPath(ballFrom, curl, ear) : base; lastKey = key; }
    const pts = lastPts;

    // 开场：只显示毛线球已经滚过的那段线
    ctx.save();
    if (t < T.roll[1]) {
      ctx.beginPath();
      ctx.rect(-10, -10, sx(ballAt(t)) + 10, oy + 40);
      ctx.clip();
    }
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      let h = br;
      if (!formed) h *= riseEase(seg(t, riseStart[i], riseStart[i] + T.riseDur));
      const X = sx(p[0]), Y = oy - p[1] * k * h;
      if (i) ctx.lineTo(X, Y); else ctx.moveTo(X, Y);
    }
    ctx.strokeStyle = fade;
    ctx.lineWidth = L.lw;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.restore();

    const e = E.out(seg(t, T.eye, T.eye + 260));
    if (e > 0) drawEye(ctx, EYE.map(([x, y]) => [sx(x), oy - y * k * br]), e, L.lw * 0.9);
  }

  return {
    T,
    draw,
    ballAt,
    // 尾巴再勾一下（比如毛线球滚回来的时候）
    flick(t) {
      if (t < T.flick + 900 || t < flickAt + 900) return;
      flickAt = t;
    }
  };
}

export { T, makeCat, drawBall, drawEye, INK, YARN };
