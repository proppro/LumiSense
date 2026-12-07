// @ts-nocheck
// 画布绘制代码原样移植自首页动画设计稿，只把 require/module.exports 换成了 import/export。
// pages/cover/art/hero.ts
// 首页的整块画面（一张 Canvas 2D）：
//   开场：毛线球从左边滚进来，拉出的线拱成一只伸懒腰的线稿小猫。
//   之后每「滚一趟」换一种画法：毛线球从猫肚子底下往左滚出去 → 到最左边「叮」一下，变成下一种画风的毛线球
//   → 往右滚回原位，滚过的地方都换成了新画风 → 右边剩下的一小条再顺手刷完。
// 点毛线球就滚一趟；点到别处，毛线球原地蹦两下提醒「点我」。第一次点之前，球旁边有一句「点我换个画风」。
// 线稿是实时画的（会呼吸、摆尾巴、抖耳朵）；其它四种画风各画一次存进离屏画布，换的时候只按交界线拼起来。
// 画面静止（停在非线稿画风、没有在换）时不跑动画循环，省电。

import { clamp, lerp, seg, E, setup } from './kit';
import { XB, BALL_R } from './catshape';
import { makeCat } from './cat';
import { STYLES, RENDER, BALL, geomAt } from './styles';

const XL = 2; // 毛线球往左滚到哪（设计坐标）：刚好碰到猫的后脚跟（猫最左边大约在 x = 15）
const PASS = { out: 620, turn: 170, back: 920, settle: 560 }; // 滚一趟的四段（毫秒）
// 毛线球往回滚到这一段的 70% 时，新画风的交界线开始慢慢跑到球前面，
// 球停下时右边剩下的部分已经在顺势铺开，不会停住以后才突然刷完
const LEAD_AT = 0.7;
const LEAN = 0.07; // 新旧画风的交界线越往上越落后一点，像被毛线球拖着走
const NUDGE = 640; // 点到别处时毛线球蹦两下（毫秒）
const HINT_INK = '#8E8A83'; // 「点我换个画风」的字和箭头
// 往回滚：慢慢起步，停下时往前多冲一点点再回来
const backEase = (v) => E.inOut(v) + 0.02 * Math.sin(Math.PI * seg(v, 0.6, 1));

/**
 * opt: { width, height, dpr, top（顶部要让出来的高度，比如胶囊按钮）, ground（地面离画布底边多远）,
 *        hint（要不要显示「点我换个画风」）,
 *        onReveal()（小猫画好了）, onStyle(i)（毛线球换成第 i 种画风）, onSettle(i)（第 i 种画风完全换好） }
 */
function createHero(canvas, opt) {
  const W = opt.width, H = opt.height, dpr = opt.dpr || 2, top = opt.top || 0;
  const ctx = setup(canvas, W, H, dpr);
  const N = STYLES.length;
  const isLine = (i) => STYLES[i].key === 'line';

  // 一张看不见的「画纸」：左右各留 20px，地面离画布底边 ground px；所有画风都按它来摆
  // 猫按毛线球来回滚的整段范围左右居中，两头各留 18px
  const X0 = 20, Wc = W - X0 * 2, M = 20;
  const Hc = Math.round(clamp(H - top - 8, 120, 360));
  const ground = opt.ground || (H < 240 ? 12 : 44);
  const xa = XL - BALL_R - 4, xb = XB + BALL_R + 4;
  const availableHeight = Math.max(22, H - top - ground - 8);
  const k = Math.min((W - 36) / (xb - xa), (Hc * 0.8 - 36) / 140, availableHeight / 140, 1.6);
  const Gc = geomAt(Wc, Hc, k, W / 2 - ((xa + xb) / 2) * k - X0, Hc * 0.8);
  const Y0 = Math.round(H - ground - Gc.oy);
  const L = { k: Gc.k, ox: X0 + Gc.ox, oy: Y0 + Gc.oy, lw: Gc.lw };
  const sx = (x) => L.ox + x * L.k;
  const R = Gc.ball.r, BY = L.oy - R; // 毛线球半径、球心高度
  const cat = makeCat(ctx, L);
  const T = cat.T;
  const READY = T.flick + 400; // 开场画完之后才接受换画风
  const HINT_IN = T.reveal + 700; // 文案浮上来以后，提示再出现

  /* ---------- 四种静态画风：各画一次，存在离屏画布里（不含毛线球） ---------- */
  const Gb = Object.assign({}, Gc, { bare: true, noBall: true });
  const cache = [];
  let offOK = typeof wx !== 'undefined' && typeof wx.createOffscreenCanvas === 'function';
  function layer(i) {
    if (isLine(i) || !offOK) return null;
    if (cache[i]) return cache[i];
    try {
      const c = wx.createOffscreenCanvas({ type: '2d', width: Math.round((Wc + M * 2) * dpr), height: Math.round((Hc + M * 2) * dpr) });
      const g = c.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, M * dpr, M * dpr);
      RENDER[STYLES[i].key](g, Gb);
      cache[i] = c;
      return c;
    } catch (e) {
      offOK = false;
      return null;
    }
  }
  // 小猫画好以后趁空把其余画风先画好，第一次换也不卡
  function warm() {
    let i = 0;
    const next = () => {
      while (i < N && (isLine(i) || cache[i])) i++;
      if (i >= N || !offOK || dead) return;
      layer(i++);
      setTimeout(next, 60);
    };
    setTimeout(next, 200);
  }
  function paint(i, t) {
    if (isLine(i)) { cat.draw(t); return; }
    const c = layer(i);
    if (c) {
      try { ctx.drawImage(c, X0 - M, Y0 - M, Wc + M * 2, Hc + M * 2); return; } catch (e) { offOK = false; }
    }
    ctx.save();
    ctx.translate(X0, Y0);
    RENDER[STYLES[i].key](ctx, Gb);
    ctx.restore();
  }
  // 第 i 种画风的毛线球，球心在 x，离地 lift；滚动转角跟着位置走（rot = x / R，不打滑）
  let bx = sx(XB), by = BY; // 最近一次画的球心，用来判断有没有点中
  function ball(i, x, rest, pop, lift) {
    const key = STYLES[i].key;
    lift = lift || 0;
    bx = x;
    by = BY - lift;
    ctx.save();
    if (pop !== 1 && key !== 'pixel') { ctx.translate(x, by); ctx.scale(pop, pop); ctx.translate(-x, -by); }
    ctx.translate(X0, Y0);
    BALL[key](ctx, Gc, { x: x - X0, y: by - Y0, r: R, lift }, x / R, rest);
    ctx.restore();
  }

  /* ---------- 点到别处：毛线球原地蹦两下 ---------- */
  let nudgeAt = -1e9;
  function lift(t) {
    const u = t - nudgeAt;
    if (u < 0 || u >= NUDGE) return 0;
    return u < 380 ? R * 0.95 * Math.sin((Math.PI * u) / 380) : R * 0.32 * Math.sin((Math.PI * (u - 380)) / (NUDGE - 380));
  }

  /* ---------- 「点我换个画风」：一行小字 + 一笔弯箭头，指着停在地上的毛线球 ---------- */
  let hintOn = !!opt.hint, hintOff = -1;
  const HX = sx(XB), HY = L.oy; // 毛线球停下的位置（球底）
  const A0 = [HX - R * 1.15, HY + 21], A1 = [HX + R * 0.32, HY + 24], A2 = [HX + R * 0.12, HY + 6.5]; // 箭头：起点、控制点、尖
  const qp = (u) => {
    const v = 1 - u;
    return [v * v * A0[0] + 2 * v * u * A1[0] + u * u * A2[0], v * v * A0[1] + 2 * v * u * A1[1] + u * u * A2[1]];
  };
  function drawHint(t) {
    if (!hintOn) return;
    if (hintOff >= 0 && t >= hintOff + 300) { hintOn = false; return; }
    let a = seg(t, HINT_IN, HINT_IN + 420);
    if (hintOff >= 0) a *= 1 - seg(t, hintOff, hintOff + 300);
    a *= 1 - seg(Math.abs(bx - HX), R * 0.4, R * 1.6); // 毛线球滚走的时候先藏起来
    if (a <= 0.01) return;
    const p = E.out(seg(t, HINT_IN + 120, HINT_IN + 640)); // 箭头一笔画出来
    ctx.save();
    ctx.globalAlpha = a;
    ctx.strokeStyle = ctx.fillStyle = HINT_INK;
    ctx.lineWidth = 1.3;
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.beginPath();
    const n = Math.max(1, Math.round(16 * p));
    for (let i = 0; i <= n; i++) {
      const q = qp((p * i) / n);
      if (i) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]);
    }
    if (p > 0.9) {
      // 箭头尖：顺着曲线末端的方向，两边各一小撇
      const d = Math.atan2(A2[1] - A1[1], A2[0] - A1[0]), s = 4.6 * seg(p, 0.9, 1);
      for (const o of [-0.62, 0.62]) {
        ctx.moveTo(A2[0], A2[1]);
        ctx.lineTo(A2[0] - Math.cos(d + o) * s, A2[1] - Math.sin(d + o) * s);
      }
    }
    ctx.stroke();
    ctx.font = '12px "PingFang SC", "Helvetica Neue", sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText('点我换个画风', A0[0] - 5, A0[1] + 0.5 + 3 * (1 - a));
    ctx.restore();
  }

  /* ---------- 新旧画风的交界线 ---------- */
  // e 是交界线在地面高度处的 x；往上稍微落后，再带一点手画的起伏
  const edgeAt = (e, y) => e - LEAN * (L.oy - y) + 3.5 * Math.sin(y * 0.045 + 1.3) + 1.8 * Math.sin(y * 0.13 + 0.4);
  function clipSide(e, left) {
    const xo = left ? -4 : W + 4;
    ctx.beginPath();
    ctx.moveTo(xo, -4);
    for (let y = -4; y < H + 4; y += 8) ctx.lineTo(edgeAt(e, y), y);
    ctx.lineTo(edgeAt(e, H + 4), H + 4);
    ctx.lineTo(xo, H + 4);
    ctx.closePath();
    ctx.clip();
  }
  // 毛线球到头时「叮」一下：上半圈几道小光芒
  function sparkle(x, p, color) {
    if (p <= 0 || p >= 1) return;
    ctx.save();
    ctx.globalAlpha = 1 - p;
    ctx.beginPath();
    for (let i = 0; i < 5; i++) {
      const a = Math.PI * (1.08 + i * 0.21), r1 = R * (1.35 + 0.9 * p), r2 = R * (1.8 + 1.5 * E.out(p));
      ctx.moveTo(x + Math.cos(a) * r1, BY + Math.sin(a) * r1);
      ctx.lineTo(x + Math.cos(a) * r2, BY + Math.sin(a) * r2);
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.8;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();
  }

  /* ---------- 状态 ---------- */
  let cur = 0, pass = null, queued = -1, revealed = false, dead = false, stopped = true;

  function begin(to, t) {
    layer(cur);
    layer(to);
    pass = { from: cur, to, t0: t, max: -1e9, said: false };
  }
  function finish(t) {
    cur = pass.to;
    pass = null;
    if (isLine(cur)) cat.flick(t); // 线稿小猫：毛线球回来了，尾巴勾一下
    if (queued >= 0 && queued !== cur) {
      const q = queued;
      queued = -1;
      begin(q, t);
    } else {
      queued = -1;
      if (opt.onSettle) opt.onSettle(cur);
    }
  }

  // 画一帧；返回 true 表示还要接着画
  function render(t) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (!pass) {
      paint(cur, t);
      ball(cur, t < T.roll[1] ? sx(cat.ballAt(t)) : sx(XB), 1, 1, lift(t));
    } else {
      const { from, to } = pass, u = t - pass.t0, color = STYLES[to].color;
      const a = PASS.out, b = a + PASS.turn, c = b + PASS.back, d = c + PASS.settle;
      if (u < b) {
        // ① 往左滚出去（还是旧画风）；② 到头「叮」一下，换成新画风的毛线球
        const x = lerp(sx(XB), sx(XL), E.inOut(seg(u, 0, a)));
        paint(from, t);
        const sw = u >= a;
        if (sw && !pass.said) {
          pass.said = true;
          if (opt.onStyle) opt.onStyle(to);
        }
        ball(sw ? to : from, x, 0, sw ? 1 + 0.18 * Math.sin(Math.PI * seg(u, a, a + 260)) : 1);
        if (sw) sparkle(x, seg(u, a, a + 440), color);
      } else {
        // ③ 往右滚回来，滚过的地方换成新画风；④ 右边剩下的一小条刷完
        const x = u < c ? lerp(sx(XL), sx(XB), backEase(seg(u, b, c))) : sx(XB);
        pass.max = Math.max(pass.max, x);
        const e = lerp(pass.max, W + LEAN * L.oy + 24, E.inOut(seg(u, b + PASS.back * LEAD_AT, d)));
        ctx.save();
        clipSide(e, false);
        paint(from, t);
        ctx.restore();
        ctx.save();
        clipSide(e, true);
        paint(to, t);
        ctx.restore();
        sparkle(sx(XL), seg(u, a, a + 440), color);
        ball(to, x, seg(u, c, d), 1);
        if (u >= d) finish(t);
      }
    }
    drawHint(t);
    if (!revealed && t >= T.reveal) {
      revealed = true;
      if (opt.onReveal) opt.onReveal();
      warm();
    }
    const hinting = hintOn && (t < HINT_IN + 660 || hintOff >= 0);
    return !!pass || isLine(cur) || t < READY || hinting || t - nudgeAt < NUDGE;
  }

  /* ---------- 时钟：只在画的时候走；停下（静止画面 / 页面隐藏）时冻结 ---------- */
  let acc = 0, since = 0, on = false, raf = 0;
  const now = () => (on ? acc + (Date.now() - since) : acc);
  function tick() {
    raf = 0;
    if (!on || dead) return;
    if (render(now())) raf = canvas.requestAnimationFrame(tick);
    else { acc = now(); on = false; }
  }
  function wake() {
    if (stopped || dead) return;
    if (!on) { on = true; since = Date.now(); }
    if (!raf) raf = canvas.requestAnimationFrame(tick);
  }
  const target = () => (queued >= 0 ? queued : pass ? pass.to : cur);

  return {
    start() {
      stopped = false;
      if (opt.reduceMotion) {
        acc = READY;
        render(acc);
      } else wake();
    },
    stop() {
      stopped = true;
      if (raf) canvas.cancelAnimationFrame(raf);
      raf = 0;
      if (on) { acc = now(); on = false; }
    },
    destroy() { this.stop(); dead = true; },
    // 换到第 i 种画风；正在换的时候先记下来，这一趟滚完马上接着换。返回 false 表示没接受（开场还没画完等）
    go(i) {
      if (dead || !(i >= 0 && i < N)) return false;
      const t = now();
      if (t < READY) return false;
      if (pass) {
        queued = i === pass.to ? -1 : i;
        return true;
      }
      if (i === cur) return false;
      if (opt.reduceMotion) {
        cur = i;
        if (opt.onStyle) opt.onStyle(i);
        render(acc);
        return true;
      }
      if (!offOK) {
        // 不支持离屏画布：不滚了，直接换
        cur = i;
        if (opt.onStyle) opt.onStyle(i);
        if (opt.onSettle) opt.onSettle(i);
        wake();
        return true;
      }
      begin(i, t);
      wake();
      return true;
    },
    next() { return this.go((target() + 1) % N); },
    prev() { return this.go((target() + N - 1) % N); },
    // (x, y)（画布里的 px）是不是点在毛线球上；手指比球大，判定范围放宽一些。开场没画完时不算
    hit(x, y) {
      if (dead || now() < READY) return false;
      return Math.hypot(x - bx, y - by) <= Math.max(R * 1.9, 26);
    },
    // 点到别处：毛线球原地蹦两下，提醒「点我」（正在换画风时不蹦）
    nudge() {
      const t = now();
      if (opt.reduceMotion || dead || pass || t < READY || t - nudgeAt < NUDGE) return false;
      nudgeAt = t;
      wake();
      return true;
    },
    // 第一次点中毛线球以后，把「点我换个画风」淡掉
    hideHint() {
      if (!hintOn || hintOff >= 0) return;
      if (opt.reduceMotion) {
        hintOn = false;
        render(acc);
      } else {
        hintOff = now();
        wake();
      }
    },
    ball: () => ({ x: bx, y: by, r: R }), // 毛线球现在在哪（画布 px）
    target,
    ready: () => now() >= READY,
    busy: () => !!pass || now() < READY,
    running: () => on, // 动画循环是否在跑（静止画面时为 false）
    ground: L.oy // 地面在画布里的高度（px）
  };
}

export { createHero, PASS };
