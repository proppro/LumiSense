// @ts-nocheck
// 画布绘制代码原样移植自首页动画设计稿，只把 require/module.exports 换成了 import/export。
// pages/cover/art/styles.ts
// 「同一只猫，五种画法」：把首屏那只猫分别画成线稿、水彩、蜡笔、像素、水墨。
// RENDER[key] 画一整张（猫 + 地面 + 小装饰），BALL[key] 单独画这种画风的毛线球（可以边滚边转）。
// G.bare 为 true 时不画纸色背景、天空和纸纹，直接画在页面上；G.noBall 为 true 时不画毛线球。
// 纯 Canvas 2D 绘制，纹理用固定种子，每次画出来都一样。

import { clamp, rng, curve, resample, inside } from './kit';
import { XB, BALL_R, EYE, catRuns, catPath, catOutline } from './catshape';
import { drawBall, drawEye } from './cat';

// color：这种画风的主色（换画风时「叮」的小光）；tint：首页标题「入画」下面那块色块的颜色；desc 留给选画风页
const STYLES = [
  { key: 'line', name: '线稿', desc: '一根墨线，干净利落', color: '#161616', tint: '#FFD0BD' },
  { key: 'watercolor', name: '水彩', desc: '颜色慢慢晕开，透着纸纹', color: '#F08A4B', tint: '#C9DFF2' },
  { key: 'crayon', name: '蜡笔', desc: '一道道涂出来，像小时候的画', color: '#F5A623', tint: '#FCDF86' },
  { key: 'pixel', name: '像素', desc: '小方块拼出来，像 8-bit 游戏', color: '#8C7AE6', tint: '#D8CEFA' },
  { key: 'ink', name: '水墨', desc: '浓淡几笔，再落一枚小印章', color: '#C8372D', tint: '#F2ADA2' }
];

const CURL = 0.55; // 静态画风里的猫：尾巴停在勾好的样子
const EAR_TRI = [[[153, 68], [160, 96], [170, 84]], [[170, 84], [181, 97], [187, 80]]];
const PIX = 6; // 像素画风一格多大（px）

/* ---------- 几何：设计坐标 → 画面像素 ---------- */
// 在 W × H 的画面里摆好这只猫（连同毛线球左右居中，地面在下面 20% 处）
function geom(W, H) {
  const bx0 = 17, bx1 = XB + BALL_R, top = 135, padB = H * 0.2;
  const k = Math.min((W - 64) / (bx1 - bx0), (H - 36 - padB) / top);
  return geomAt(W, H, k, W / 2 - ((bx0 + bx1) / 2) * k, H - padB);
}
// 指定缩放 k 和原点（ox, oy = 地面）
function geomAt(W, H, k, ox, oy) {
  const P = (p) => [ox + p[0] * k, oy - p[1] * k];
  const druns = catRuns(0, CURL, 0);
  const outline = catOutline(CURL, 0).map(P);
  const shrink = (tri, f) => {
    const cx = (tri[0][0] + tri[1][0] + tri[2][0]) / 3, cy = (tri[0][1] + tri[1][1] + tri[2][1]) / 3;
    return tri.map(([x, y]) => [cx + (x - cx) * f, cy + (y - cy) * f]);
  };
  return {
    W, H, k, ox, oy, P, druns,
    runs: druns.map((r) => r.map(P)),
    outline,
    even: resample(outline, 2, true),
    dOutline: catOutline(CURL, 0),
    path: catPath(-ox / k - 4, CURL, 0).map(P),
    eye: EYE.map(P),
    ears: EAR_TRI.map((t) => shrink(t, 0.55).map(P)),
    earsFull: EAR_TRI.map((t) => t.map(P)),
    ball: { x: ox + XB * k, y: oy - BALL_R * k, r: BALL_R * k },
    lw: 2.5 * k,
    pix: { c: PIX, y0: oy - Math.ceil(oy / PIX) * PIX } // 像素格子：地面正好落在格子线上
  };
}
// 猫背上某个 x 处的高度（设计坐标），用来放花纹
function backY(G, x) {
  const r = G.druns[3];
  for (let i = 1; i < r.length; i++) {
    if ((r[i - 1][0] - x) * (r[i][0] - x) <= 0) {
      const u = (x - r[i - 1][0]) / (r[i][0] - r[i - 1][0] || 1);
      return r[i - 1][1] + (r[i][1] - r[i - 1][1]) * u;
    }
  }
  return 90;
}

/* ---------- 画图小工具 ---------- */
function poly(ctx, pts, close) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  if (close) ctx.closePath();
}
function rrect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r);
  ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h);
  ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}
function line(ctx, pts, color, lw, close) {
  poly(ctx, pts, close);
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
}
// 沿法线方向轻轻扰动闭合折线：手绘、晕染那种不规则的边
function wobble(pts, amp, seed) {
  const r = rng(seed), n = pts.length;
  const f1 = 0.05 + r() * 0.05, f2 = 0.17 + r() * 0.1, p1 = r() * 6.28, p2 = r() * 6.28;
  return pts.map((p, i) => {
    const a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
    const nx = -(b[1] - a[1]), ny = b[0] - a[0], l = Math.hypot(nx, ny) || 1;
    const d = amp * (0.65 * Math.sin(i * f1 + p1) + 0.35 * Math.sin(i * f2 + p2));
    return [p[0] + (nx / l) * d, p[1] + (ny / l) * d];
  });
}
// 轻微抖动（开放或闭合折线都行）：蜡笔、手绘描边
function jitter(pts, amp, seed) {
  const r = rng(seed), f = 0.3 + r() * 0.2, ph = r() * 6.28;
  return pts.map((p, i) => [p[0] + amp * Math.sin(i * f + ph), p[1] + amp * Math.cos(i * f * 0.7 + ph * 1.3)]);
}
// 不规则的圆 / 椭圆
function blob(cx, cy, rx, ry, amp, seed, n) {
  n = n || 72;
  const r = rng(seed), a1 = r() * 6.28, a2 = r() * 6.28, a3 = r() * 6.28, out = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const d = 1 + amp * (0.5 * Math.sin(3 * a + a1) + 0.3 * Math.sin(5 * a + a2) + 0.2 * Math.sin(9 * a + a3));
    out.push([cx + Math.cos(a) * rx * d, cy + Math.sin(a) * ry * d]);
  }
  return out;
}
function circlePts(cx, cy, r, n) {
  const out = [];
  for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); }
  return out;
}
function glow(ctx, p, r, color) {
  const g = ctx.createRadialGradient(p[0], p[1], 0, p[0], p[1], r);
  g.addColorStop(0, color);
  g.addColorStop(1, color.replace(/[\d.]+\)$/, '0)'));
  ctx.fillStyle = g;
  ctx.fillRect(p[0] - r, p[1] - r, r * 2, r * 2);
}
// 纸纹：一层淡淡的小点
function grain(ctx, W, H, n, color, seed, size) {
  const r = rng(seed);
  ctx.fillStyle = color;
  for (let i = 0; i < n; i++) {
    const s = size * (0.5 + r());
    ctx.globalAlpha = 0.25 + r() * 0.75;
    ctx.fillRect(r() * W, r() * H, s, s);
  }
  ctx.globalAlpha = 1;
}
// 有断口的线：每隔一段随机留一个小缺口（pts 要等距）
function broken(ctx, pts, color, lw, seed, every, gap, close) {
  const r = rng(seed), src = close ? pts.concat([pts[0]]) : pts;
  ctx.beginPath();
  let run = every * (0.5 + r()), pen = true;
  ctx.moveTo(src[0][0], src[0][1]);
  for (let i = 1; i < src.length; i++) {
    const d = Math.hypot(src[i][0] - src[i - 1][0], src[i][1] - src[i - 1][1]);
    run -= d;
    if (run <= 0) {
      pen = !pen;
      run = pen ? every * (0.5 + r()) : gap * (0.6 + r() * 0.8);
      if (pen) ctx.moveTo(src[i][0], src[i][1]);
    }
    if (pen) ctx.lineTo(src[i][0], src[i][1]);
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
}
// 毛笔：沿折线画一条粗细变化的带子，hw(u) 给出 u（0 ~ 1）处的半宽
function ribbon(ctx, pts, hw, color) {
  const n = pts.length;
  if (n < 2) return;
  const L = [], R = [];
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    let nx = -(b[1] - a[1]), ny = b[0] - a[0];
    const l = Math.hypot(nx, ny) || 1, w = hw(i / (n - 1));
    nx /= l; ny /= l;
    L.push([pts[i][0] + nx * w, pts[i][1] + ny * w]);
    R.push([pts[i][0] - nx * w, pts[i][1] - ny * w]);
  }
  poly(ctx, L.concat(R.reverse()), true);
  ctx.fillStyle = color;
  ctx.fill();
}
// 斜线排线（蜡笔涂色）：在 [x0, x1] × [y0, y1] 范围里按角度排线，调用前先 clip
function hatch(ctx, box, deg, gap, color, lw, seed, dash) {
  const r = rng(seed), a = (deg * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
  const [x0, y0, x1, y1] = box, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, R = Math.hypot(x1 - x0, y1 - y0) / 2;
  ctx.beginPath();
  for (let d = -R; d <= R; d += gap) {
    const o = d + (r() - 0.5) * gap * 0.5, wob = (r() - 0.5) * 0.08;
    const px = cx - sa * o, py = cy + ca * o, c2 = Math.cos(a + wob), s2 = Math.sin(a + wob);
    ctx.moveTo(px - c2 * R, py - s2 * R);
    ctx.lineTo(px + c2 * R, py + s2 * R);
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.lineCap = 'round';
  if (dash) ctx.setLineDash(dash);
  ctx.stroke();
  if (dash) ctx.setLineDash([]);
}
function bbox(pts) {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const [x, y] of pts) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return [x0, y0, x1, y1];
}
// 二次曲线上取点（眼睛）
function quadPts(P, n) {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const u = i / n, v = 1 - u;
    out.push([v * v * P[0][0] + 2 * v * u * P[1][0] + u * u * P[2][0], v * v * P[0][1] + 2 * v * u * P[1][1] + u * u * P[2][1]]);
  }
  return out;
}

/* ---------- 五种画风 ---------- */
const RENDER = {
  // 线稿：和首屏一模一样的一笔画
  line(ctx, G) {
    const { W, H } = G;
    if (!G.bare) {
      ctx.fillStyle = '#FBFAF7';
      ctx.fillRect(0, 0, W, H);
    }
    const fade = ctx.createLinearGradient(2, 0, Math.max(12, G.P([17, 0])[0] - 6), 0);
    fade.addColorStop(0, 'rgba(22,22,22,0)');
    fade.addColorStop(1, '#161616');
    line(ctx, G.path, fade, G.lw);
    drawEye(ctx, G.eye, 1, G.lw * 0.9);
    if (!G.noBall) BALL.line(ctx, G, G.ball, 0.9, 1);
  },

  // 水彩：一层层晕开的橘猫，边缘积色，松松的墨线
  watercolor(ctx, G) {
    const { W, H, k, P } = G;
    if (!G.bare) {
      ctx.fillStyle = '#FBF6EE';
      ctx.fillRect(0, 0, W, H);
      grain(ctx, W, H, 900, 'rgba(150,120,90,0.07)', 11, 1.1);
    }
    if (!G.bare) {
      for (let i = 0; i < 3; i++) {
        poly(ctx, blob(W * 0.78, H * 0.27, H * 0.3, H * 0.25, 0.12, 20 + i), true);
        ctx.fillStyle = 'rgba(160,198,226,0.11)';
        ctx.fill();
      }
      glow(ctx, [W * 0.8, H * 0.24], H * 0.2, 'rgba(255,214,150,0.22)');
    } else {
      // 直接画在页面上：猫头右上方一片晕开的天色和一颗暖暖的太阳；尾巴上方再点一小朵
      const c = P([194, 164]);
      for (let i = 0; i < 3; i++) {
        poly(ctx, blob(c[0], c[1], 56 * k, 36 * k, 0.14, 20 + i), true);
        ctx.fillStyle = 'rgba(150,196,232,0.14)';
        ctx.fill();
      }
      const sun = P([232, 204]);
      glow(ctx, sun, 30 * k, 'rgba(255,200,130,0.30)');
      for (let i = 0; i < 2; i++) {
        poly(ctx, blob(sun[0], sun[1], 13 * k, 13 * k, 0.08, 24 + i, 48), true);
        ctx.fillStyle = 'rgba(255,170,90,0.36)';
        ctx.fill();
      }
      const d = P([58, 196]);
      for (let i = 0; i < 2; i++) {
        poly(ctx, blob(d[0], d[1], 26 * k, 13 * k, 0.16, 26 + i), true);
        ctx.fillStyle = 'rgba(150,196,232,0.13)';
        ctx.fill();
      }
    }
    for (let i = 0; i < 2; i++) {
      poly(ctx, blob(W * 0.5, G.oy + 3, W * 0.41, 6 * k, 0.16, 30 + i), true);
      ctx.fillStyle = 'rgba(140,150,185,0.17)';
      ctx.fill();
    }
    // 身体：三层晕染
    const shift = (pts, dx, dy) => pts.map(([x, y]) => [x + dx, y + dy]);
    for (const [amp, seed, col, dx, dy] of [[1.8, 41, 'rgba(242,150,80,0.32)', 1.6, 1.2], [2.6, 42, 'rgba(236,130,62,0.22)', 2.2, 0.6], [1.3, 43, 'rgba(250,178,112,0.26)', 0.8, 1.6]]) {
      poly(ctx, shift(wobble(G.even, amp, seed), dx, dy), true);
      ctx.fillStyle = col;
      ctx.fill();
    }
    poly(ctx, shift(wobble(G.even, 1.8, 41), 1.6, 1.2), true);
    ctx.strokeStyle = 'rgba(206,104,48,0.30)';
    ctx.lineWidth = 1.3;
    ctx.stroke();
    // 身上的花纹和水痕
    ctx.save();
    poly(ctx, G.outline, true);
    ctx.clip();
    for (const [x, len] of [[72, 15], [88, 18], [104, 18], [120, 16], [135, 12]]) {
      const yb = backY(G, x), a = P([x - 1, yb + 3]), b = P([x + 4, yb - len]);
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.quadraticCurveTo(a[0] + 4 * k, (a[1] + b[1]) / 2, b[0], b[1]);
      ctx.strokeStyle = 'rgba(214,104,44,0.30)';
      ctx.lineWidth = 4.4 * k;
      ctx.lineCap = 'round';
      ctx.stroke();
    }
    glow(ctx, P([96, 84]), 22 * k, 'rgba(255,242,224,0.45)');
    glow(ctx, P([150, 60]), 13 * k, 'rgba(255,242,224,0.38)');
    glow(ctx, P([112, 68]), 26 * k, 'rgba(255,234,208,0.30)');
    ctx.restore();
    for (const tri of G.ears) {
      poly(ctx, tri, true);
      ctx.fillStyle = 'rgba(236,128,140,0.40)';
      ctx.fill();
    }
    glow(ctx, P([187, 58]), 8 * k, 'rgba(240,110,120,0.34)');
    // 松松的墨线：稍微错开一点，留几个断口
    broken(ctx, G.even, 'rgba(74,52,42,0.85)', 1.5, 7, 190, 3, true);
    drawEye(ctx, G.eye, 1, 1.7, 'rgba(74,52,42,0.9)');
    if (!G.noBall) BALL.watercolor(ctx, G, G.ball, 0, 1);
  },

  // 蜡笔：橘色排线涂满，咖啡色描两遍，太阳、云和草地
  crayon(ctx, G) {
    const { W, H, k, P } = G;
    if (!G.bare) {
      ctx.fillStyle = '#FFF8EA';
      ctx.fillRect(0, 0, W, H);
      const r = rng(5);
      ctx.beginPath();
      for (let i = 0; i < 1300; i++) {
        const x = r() * W, y = r() * H, l = 1 + r() * 2.2;
        ctx.moveTo(x, y);
        ctx.lineTo(x + l * 0.5, y - l * 0.87);
      }
      ctx.strokeStyle = 'rgba(170,140,100,0.08)';
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }
    // 太阳
    const sx = W * 0.86, sy = H * 0.2, sr = 13;
    ctx.save();
    ctx.beginPath();
    ctx.arc(sx, sy, sr, 0, Math.PI * 2);
    ctx.clip();
    hatch(ctx, [sx - sr, sy - sr, sx + sr, sy + sr], -35, 2.6, 'rgba(255,200,60,0.9)', 2.3, 3, [9, 1.2, 6, 1]);
    ctx.restore();
    line(ctx, jitter(circlePts(sx, sy, sr, 40), 0.5, 4).concat([[sx + sr, sy]]), '#F5A623', 2, false);
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.2;
      ctx.moveTo(sx + Math.cos(a) * (sr + 5), sy + Math.sin(a) * (sr + 5));
      ctx.lineTo(sx + Math.cos(a) * (sr + 11), sy + Math.sin(a) * (sr + 11));
    }
    ctx.strokeStyle = '#F5A623';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.stroke();
    // 云
    const cx = W * 0.47, cy = H * 0.15;
    ctx.beginPath();
    ctx.moveTo(cx - 21, cy + 7);
    ctx.arc(cx - 11, cy + 1, 9, Math.PI * 0.8, Math.PI * 1.7);
    ctx.arc(cx + 2, cy - 4, 11, Math.PI * 1.1, Math.PI * 1.9);
    ctx.arc(cx + 14, cy + 1, 8, Math.PI * 1.35, Math.PI * 0.4);
    ctx.closePath();
    ctx.fillStyle = 'rgba(127,184,240,0.28)';
    ctx.fill();
    ctx.strokeStyle = '#7FB8F0';
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.stroke();
    // 草地
    {
      const r = rng(8), g = [];
      for (let x = W * 0.04; x <= W * 0.96; x += 5) g.push([x, G.oy + 1.2 + (r() - 0.5) * 1.6]);
      line(ctx, g, '#5DBB46', 2.6);
      line(ctx, jitter(g, 0.8, 9), 'rgba(93,187,70,0.5)', 1.6);
      ctx.beginPath();
      for (let i = 0; i < 16; i++) {
        const x = W * 0.06 + r() * W * 0.88, y = G.oy + 1;
        ctx.moveTo(x - 3, y - 5); ctx.lineTo(x - 1, y);
        ctx.moveTo(x, y - 7.5); ctx.lineTo(x, y);
        ctx.moveTo(x + 3.5, y - 5); ctx.lineTo(x + 1, y);
      }
      ctx.strokeStyle = '#5DBB46';
      ctx.lineWidth = 1.7;
      ctx.lineCap = 'round';
      ctx.stroke();
    }
    // 身体：两层排线
    const bb = bbox(G.outline);
    ctx.save();
    poly(ctx, G.outline, true);
    ctx.clip();
    hatch(ctx, bb, -58, 3.1, 'rgba(255,159,67,0.92)', 2.4, 21, [14, 1.4, 9, 1.1, 20, 1.6]);
    hatch(ctx, bb, -38, 5.5, 'rgba(255,128,32,0.42)', 1.6, 22, [10, 2, 7, 1.5]);
    for (const x of [74, 92, 110, 127]) {
      const yb = backY(G, x), a = P([x, yb + 3]), b = P([x + 3, yb - 13]);
      line(ctx, [a, [(a[0] + b[0]) / 2 + 2 * k, (a[1] + b[1]) / 2], b], 'rgba(226,106,24,0.85)', 3.4 * k);
    }
    ctx.restore();
    for (const [i, tri] of G.ears.entries()) {
      ctx.save();
      poly(ctx, tri, true);
      ctx.clip();
      hatch(ctx, bbox(tri), 30, 2, 'rgba(255,128,160,0.9)', 1.8, 30 + i);
      ctx.restore();
    }
    {
      const c = P([187, 58]), sp = [];
      for (let i = 0; i <= 26; i++) { const a = i * 0.62, rr = 0.6 + i * 0.17; sp.push([c[0] + Math.cos(a) * rr, c[1] + Math.sin(a) * rr * 0.8]); }
      line(ctx, sp, 'rgba(255,110,150,0.75)', 1.5);
    }
    // 描边：同一条线描两遍，带一点蜡笔的断续
    ctx.setLineDash([16, 1.3, 10, 0.9, 22, 1.6]);
    line(ctx, jitter(G.even, 0.45, 12), 'rgba(91,58,41,0.92)', 2.4, true);
    ctx.setLineDash([]);
    line(ctx, jitter(G.even, 0.9, 13), 'rgba(91,58,41,0.4)', 1.4, true);
    drawEye(ctx, G.eye, 1, 2.4, '#5B3A29');
    if (!G.noBall) BALL.crayon(ctx, G, G.ball, 0, 1);
  },

  // 像素：6px 一格的 8-bit 小画，渐变天空（直接画在页面上时没有天空）、像素太阳和云
  pixel(ctx, G) {
    const { W, H, k, ox, oy } = G;
    const { c, y0 } = G.pix, cols = Math.ceil(W / c), rows = Math.ceil((H - y0) / c);
    const cell = (i, j, col) => pixCell(ctx, G, i, j, col);
    const design = (i, j) => [(i * c + c / 2 - ox) / k, (oy - (y0 + j * c + c / 2)) / k];
    const g0 = Math.round((oy - y0) / c); // 地面那一行
    if (!G.bare) {
      // 天空：色带交界处用 Bayer 抖动过渡；地面三层紫
      const SKY = ['#C7B6F2', '#DDB9EE', '#F6C3D5', '#FFDCBF'];
      const cut = [0.26, 0.46, 0.64].map((f) => f * H);
      const BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]];
      for (let j = 0; j < rows; j++) {
        const top = y0 + j * c, mid = top + c / 2;
        for (let i = 0; i < cols; i++) {
          if (j >= g0) {
            const r = j - g0;
            cell(i, j, r === 0 ? (i % 7 === 3 ? '#9A8BDA' : '#7B6AC4') : r === 1 ? '#6A58B5' : '#5B4AA3');
            continue;
          }
          let b = 0;
          for (let q = 0; q < cut.length; q++) {
            const p = clamp((mid - cut[q]) / (c * 5) + 0.5, 0, 1); // 0 → 上面的颜色，1 → 下面的颜色
            if (p * 16 > BAYER[j % 4][i % 4] + 0.5) b = q + 1;
          }
          cell(i, j, SKY[b]);
        }
      }
    } else {
      // 没有天空：只铺一条像素地面，两头用格子抖散
      for (let i = 0; i < cols; i++) {
        const end = Math.min(i, cols - 1 - i);
        if (end < 5 && end % 2) continue;
        cell(i, g0, i % 7 === 3 ? '#9A8BDA' : '#7B6AC4');
        if (end >= 5 && i % 2 === 0) cell(i, g0 + 1, '#D6CFF4');
      }
    }
    // 太阳和云
    const si = Math.round((W * 0.82) / c), sj = Math.round((H * 0.24 - y0) / c);
    const SUN = G.bare ? ['#FFD873', '#FFBE55'] : ['#FFF6CF', '#FFE7A3'];
    for (let j = sj - 5; j <= sj + 5; j++) for (let i = si - 5; i <= si + 5; i++) {
      const d = Math.hypot(i - si, j - sj);
      if (d < 3.3) cell(i, j, SUN[0]);
      else if (d < 4.3) cell(i, j, SUN[1]);
    }
    const CLOUD = ['..####...', '.#######.', '#########'];
    const CC = G.bare ? ['#E7E1FB', '#D2C8F4'] : ['#FFFFFF', '#F1EAFF'];
    for (const [ci, cj] of [[Math.round(cols * 0.3), Math.round(rows * 0.08)], [Math.round(cols * 0.55), Math.round(rows * 0.2)]]) {
      CLOUD.forEach((row, dj) => [...row].forEach((ch, di) => { if (ch === '#') cell(ci + di, cj + dj, CC[dj === 2 ? 1 : 0]); }));
    }
    // 猫：轮廓往外胖一点再按格子取样（细的尾巴、前腿也能留出颜色），再描一圈深色边
    const O = G.dOutline, D = 3.4;
    const near = (x, y) => {
      for (let q = 0, n = O.length; q < n; q++) {
        const a = O[q], b = O[(q + 1) % n], vx = b[0] - a[0], vy = b[1] - a[1];
        const u = clamp(((x - a[0]) * vx + (y - a[1]) * vy) / (vx * vx + vy * vy || 1), 0, 1);
        const ex = a[0] + vx * u - x, ey = a[1] + vy * u - y;
        if (ex * ex + ey * ey < D * D) return true;
      }
      return false;
    };
    const inCat = [];
    for (let i = 0; i < cols; i++) {
      inCat.push([]);
      for (let j = 0; j < rows; j++) {
        const [dx, dy] = design(i, j);
        inCat[i].push(dy > 0 && dx > 8 && dx < 205 && dy < 145 && (inside(O, dx, dy) || near(dx, dy)));
      }
    }
    const at = (i, j) => i >= 0 && j >= 0 && i < cols && j < rows && inCat[i][j];
    const ears = EAR_TRI.map((t) => {
      const cx = (t[0][0] + t[1][0] + t[2][0]) / 3, cy = (t[0][1] + t[1][1] + t[2][1]) / 3;
      return t.map(([x, y]) => [cx + (x - cx) * 0.6, cy + (y - cy) * 0.6]);
    });
    const cellOf = (x, y) => [Math.floor((ox + x * k) / c), Math.floor((oy - y * k - y0) / c)];
    const eyeCells = new Set(quadPts(EYE, 2).map(([x, y]) => cellOf(x, y).join(',')));
    const cheek = cellOf(188, 57).join(',');
    const stripes = [74, 92, 110, 127].map((x) => [x, backY(G, x)]);
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      if (!inCat[i][j]) continue;
      const [dx, dy] = design(i, j), id = i + ',' + j;
      let col = '#FFB066';
      if (!at(i - 1, j) || !at(i + 1, j) || !at(i, j - 1) || !at(i, j + 1) || eyeCells.has(id)) col = '#3A2B4F';
      else if (ears.some((t) => inside(t, dx, dy))) col = '#FF8FB1';
      else if (id === cheek) col = '#FF9DBA';
      else if (stripes.some(([x, yb]) => dy > yb - 16 && Math.abs(dx - (x + (yb - dy) * 0.25)) < 3)) col = '#EC8A3E';
      else if (!at(i, j - 2)) col = '#FFCB8E';
      else if (!at(i, j + 2)) col = '#F29A52';
      cell(i, j, col);
    }
    if (!G.noBall) BALL.pixel(ctx, G, G.ball, 0, 1);
  },

  // 水墨：宣纸、浓淡墨色、飞白，朱红毛线球和一枚小印章
  ink(ctx, G) {
    const { W, H, k, P } = G;
    if (!G.bare) {
      ctx.fillStyle = '#F4EFE4';
      ctx.fillRect(0, 0, W, H);
      const r = rng(17);
      ctx.beginPath();
      for (let i = 0; i < 340; i++) {
        const x = r() * W, y = r() * H, a = r() * Math.PI, l = 3 + r() * 7;
        ctx.moveTo(x, y);
        ctx.quadraticCurveTo(x + Math.cos(a) * l * 0.5 + 1.5, y + Math.sin(a) * l * 0.5, x + Math.cos(a) * l, y + Math.sin(a) * l);
      }
      ctx.strokeStyle = 'rgba(120,98,70,0.07)';
      ctx.lineWidth = 0.6;
      ctx.stroke();
    }
    // 直接画在页面上：远处两道淡墨山，往下化进雾里
    if (G.bare) {
      const foot = P([0, 112])[1];
      for (const [ridge, a, seed] of [
        [[[92, 114], [110, 140], [128, 160], [145, 156], [169, 186], [192, 168], [214, 176], [236, 150], [258, 116]], 0.13, 71],
        [[[132, 112], [150, 136], [165, 146], [181, 141], [201, 162], [223, 146], [242, 130], [254, 112]], 0.2, 72]
      ]) {
        const r = rng(seed);
        const top = curve(ridge.map(P), 6).map(([x, y]) => [x, y + (r() - 0.5) * 1.2]);
        poly(ctx, top.concat([[top[top.length - 1][0], foot], [top[0][0], foot]]), true);
        const g = ctx.createLinearGradient(0, Math.min(...top.map((p) => p[1])), 0, foot);
        g.addColorStop(0, `rgba(36,36,36,${a})`);
        g.addColorStop(1, 'rgba(36,36,36,0)');
        ctx.fillStyle = g;
        ctx.fill();
      }
    }
    // 地面：几道干笔
    {
      const r = rng(23);
      for (let i = 0; i < 7; i++) {
        const y = G.oy + 1 + (i - 3) * 0.9 + (r() - 0.5);
        ctx.beginPath();
        ctx.moveTo(P([-8, 0])[0] + r() * 26, y);
        ctx.lineTo(P([252, 0])[0] - r() * 34, y + (r() - 0.5));
        ctx.setLineDash([30 + r() * 70, 2 + r() * 7, 20 + r() * 50, 1 + r() * 4]);
        ctx.strokeStyle = `rgba(40,40,40,${(0.1 + r() * 0.2).toFixed(3)})`;
        ctx.lineWidth = 0.7 + r() * 0.9;
        ctx.lineCap = 'round';
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }
    // 身体：上浓下淡的墨色，加一层晕开的边
    const grad = ctx.createLinearGradient(0, P([0, 108])[1], 0, G.oy);
    grad.addColorStop(0, 'rgba(28,28,28,0.62)');
    grad.addColorStop(0.45, 'rgba(28,28,28,0.30)');
    grad.addColorStop(1, 'rgba(28,28,28,0.05)');
    poly(ctx, G.outline, true);
    ctx.fillStyle = grad;
    ctx.fill();
    poly(ctx, wobble(G.even, 1.6, 61), true);
    ctx.fillStyle = 'rgba(28,28,28,0.07)';
    ctx.fill();
    // 飞白：沿着背的几道干笔留白
    ctx.save();
    poly(ctx, G.outline, true);
    ctx.clip();
    {
      const r = rng(81), back = G.druns[3];
      for (let j = 0; j < 7; j++) {
        const off = 3 + r() * 10, a = Math.floor(r() * 0.3 * back.length), b = Math.floor((0.45 + r() * 0.45) * back.length);
        const pts = back.slice(a, b).map(([x, y]) => P([x, y - off - Math.sin((x / 30) + j) * 1.2]));
        if (pts.length > 2) broken(ctx, resample(pts, 2, false), `rgba(244,239,228,${(0.22 + r() * 0.25).toFixed(2)})`, 0.7 + r() * 0.7, 80 + j, 14 + r() * 20, 3 + r() * 8, false);
      }
      for (let j = 0; j < 4; j++) glow(ctx, P([60 + r() * 100, 40 + r() * 50]), (10 + r() * 14) * k, 'rgba(20,20,20,0.10)');
    }
    ctx.restore();
    // 毛笔描边：每段两头细、中间粗
    const R = G.runs, base = 1.25 * k;
    const brush = (pts, a, b) => ribbon(ctx, resample(pts, 1.5, false), (u) => base * (a + b * Math.pow(Math.sin(Math.PI * u), 0.8)), 'rgba(20,20,20,0.9)');
    brush(R[1], 0.45, 0.8);
    brush(R[3], 0.6, 1.4);
    brush(R[4].concat(R[5].slice(1)), 0.5, 0.8);
    brush(R[6].concat(R[7].slice(1)), 0.5, 0.8);
    brush(R[8], 0.5, 0.9);
    brush(R[9], 0.4, 0.7);
    brush(R[11], 0.4, 0.9);
    poly(ctx, R[2], true);
    ctx.fillStyle = 'rgba(22,22,22,0.86)';
    ctx.fill();
    for (const tri of G.earsFull) {
      poly(ctx, tri, true);
      ctx.fillStyle = 'rgba(22,22,22,0.72)';
      ctx.fill();
    }
    ribbon(ctx, quadPts(G.eye, 14), (u) => k * (0.3 + 1.05 * Math.sin(Math.PI * u)), 'rgba(20,20,20,0.92)');
    if (!G.noBall) BALL.ink(ctx, G, G.ball, 0, 1);
    // 印章：卡片里落在右下角；直接画在页面上时落在远山右脚下
    const s = 19, sc = G.bare ? P([244, 126]) : [W - 22 - s / 2, H - 20 - s / 2];
    ctx.save();
    ctx.translate(sc[0], sc[1]);
    ctx.rotate(-0.05);
    rrect(ctx, -s / 2, -s / 2, s, s, 2.5);
    ctx.fillStyle = 'rgba(196,48,38,0.92)';
    ctx.fill();
    ctx.fillStyle = '#F8EFE6';
    ctx.font = 'bold 13px "STKaiti", "KaiTi", "Kaiti SC", "Songti SC", "Noto Serif CJK SC", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('画', 0, 0.8);
    const r = rng(31);
    ctx.fillStyle = 'rgba(244,239,228,0.55)';
    for (let i = 0; i < 14; i++) ctx.fillRect((r() - 0.5) * s, (r() - 0.5) * s, 0.8 + r(), 0.8 + r());
    ctx.restore();
  }
};

/* ---------- 五种毛线球 ----------
 * BALL[key](ctx, G, b, rot, rest)：b 是 { x, y, r }（球心、半径），rot 是滚动转角；
 * rest（0 ~ 1）是「停稳了」的程度：水彩和水墨的球停稳以后才拖出一根细线连到猫爪边上
 */
function pixCell(ctx, G, i, j, col) {
  const c = G.pix.c;
  ctx.fillStyle = col;
  ctx.fillRect(i * c, G.pix.y0 + j * c, c + 0.4, c + 0.4);
}
const PIX_BALL = ['.###.', '#wph#', '#php#', '#hpp#', '.###.']; // 5×5：左上一点高光，一道斜着绕的毛线
const PIX_PAL = { '#': '#3A2B4F', p: '#FF7EB0', w: '#FFC1DA', h: '#E0609A' };
// 球面上的几道毛线（相对球心、半径）
function yarnArcs(ctx, r, offs, a, b, c) {
  ctx.beginPath();
  for (const o of offs) {
    ctx.moveTo(-r, o * r - r * a);
    ctx.quadraticCurveTo(0, o * r + r * b, r, o * r + r * c);
  }
}
function thread(ctx, rest, draw) {
  if (!(rest > 0)) return;
  ctx.save();
  ctx.globalAlpha = rest;
  draw();
  ctx.restore();
}

const BALL = {
  line(ctx, G, b, rot) {
    drawBall(ctx, b.x, b.y, b.r, rot, G.lw);
  },

  // 粉色晕染，墨线留几个断口
  watercolor(ctx, G, b, rot, rest) {
    const r = b.r;
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.rotate(rot);
    for (let i = 0; i < 2; i++) {
      poly(ctx, blob(0, 0, r, r, 0.07, 50 + i, 48), true);
      ctx.fillStyle = 'rgba(236,122,150,0.42)';
      ctx.fill();
    }
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.clip();
    yarnArcs(ctx, r, [-0.55, -0.1, 0.35], 0.5, 0.35, 0.4);
    ctx.strokeStyle = 'rgba(186,70,104,0.45)';
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.restore();
    broken(ctx, resample(circlePts(-0.6, -0.6, r, 48), 2, true), 'rgba(74,52,42,0.72)', 1.3, 9, 60, 3, true);
    ctx.restore();
    thread(ctx, rest, () => {
      ctx.beginPath();
      ctx.moveTo(b.x - r * 0.85, b.y + r * 0.5);
      ctx.bezierCurveTo(b.x - r * 1.8, G.oy + 1, G.P([206, 0])[0], G.oy + 3.5, G.P([194, 0])[0], G.oy + 0.5);
      ctx.strokeStyle = 'rgba(196,84,114,0.55)';
      ctx.lineWidth = 1.1;
      ctx.stroke();
    });
  },

  // 蓝色蜡笔涂一涂
  crayon(ctx, G, b, rot, rest) {
    const r = b.r;
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.rotate(rot);
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.clip();
    hatch(ctx, [-r, -r, r, r], -20, 2.4, 'rgba(77,141,255,0.85)', 2.1, 40, [8, 1, 5, 1.2]);
    yarnArcs(ctx, r, [-0.45, 0.1, 0.6], 0.4, 0.3, 0.35);
    ctx.strokeStyle = 'rgba(200,225,255,0.9)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.restore();
    line(ctx, jitter(circlePts(0, 0, r, 36), 0.4, 41).concat([[r, 0]]), '#2F62D6', 2.2);
    ctx.restore();
    // 停稳以后拖出一根蜡笔线，连到猫爪边上（和水彩、水墨一样）
    thread(ctx, rest, () => {
      const x0 = b.x - r * 0.85, y0 = b.y + r * 0.5, x3 = G.P([194, 0])[0], y3 = G.oy - 1;
      const x1 = b.x - r * 1.8, y1 = G.oy - 1, x2 = G.P([206, 0])[0], y2 = G.oy - 2.5;
      const pts = [];
      for (let i = 0; i <= 18; i++) {
        const t = i / 18, v = 1 - t;
        pts.push([
          v * v * v * x0 + 3 * v * v * t * x1 + 3 * v * t * t * x2 + t * t * t * x3,
          v * v * v * y0 + 3 * v * v * t * y1 + 3 * v * t * t * y2 + t * t * t * y3
        ]);
      }
      line(ctx, jitter(pts, 0.35, 43), 'rgba(47,98,214,0.78)', 1.5);
    });
  },

  // 5×5 的小像素图，底边落在地面上；对齐格子，每滚四分之一圈转一下
  pixel(ctx, G, b, rot, rest) {
    const N = PIX_BALL.length, c = G.pix.c;
    const q = ((Math.round(rot / (Math.PI / 2)) % 4) + 4) % 4;
    const gj = Math.round((G.oy - G.pix.y0) / c); // 地面那一行
    const bi = Math.round(b.x / c) - (N >> 1), bj = gj - N - Math.round((b.lift || 0) / c); // 蹦起来也按整格走
    // 停稳以后从球的左下角拖出一排像素线，一格一格铺到猫爪边上（和水彩、水墨一样）
    if (rest > 0) {
      const pi = Math.round(G.P([196, 0])[0] / c), n = Math.max(0, bi - pi);
      const shown = Math.round(n * Math.min(1, rest * 1.6));
      for (let k = 0; k < shown; k++) pixCell(ctx, G, bi - 1 - k, gj - 1, k % 2 ? PIX_PAL.p : PIX_PAL.h); // 深浅相间，像一股拧着的毛线
      for (let j = bj + N - 1; j < gj; j++) pixCell(ctx, G, bi, j, PIX_PAL.h); // 球蹦起来时，线跟着竖上去
    }
    for (let dj = 0; dj < N; dj++) for (let di = 0; di < N; di++) {
      let si = di, sj = dj;
      for (let n = 0; n < q; n++) { const t = si; si = sj; sj = N - 1 - t; }
      const col = PIX_PAL[PIX_BALL[sj][si]];
      if (col) pixCell(ctx, G, bi + di, bj + dj, col);
    }
  },

  // 朱红毛线球
  ink(ctx, G, b, rot, rest) {
    const r = b.r;
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.rotate(rot);
    poly(ctx, blob(0, 0, r, r, 0.06, 90, 48), true);
    ctx.fillStyle = 'rgba(206,64,44,0.92)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(140,30,20,0.4)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.clip();
    yarnArcs(ctx, r, [-0.4, 0.15], 0.4, 0.3, 0.35);
    ctx.strokeStyle = 'rgba(250,228,215,0.45)';
    ctx.lineWidth = 0.9;
    ctx.stroke();
    ctx.restore();
    ctx.restore();
    thread(ctx, rest, () => {
      ctx.beginPath();
      ctx.moveTo(b.x - r * 0.9, b.y + r * 0.45);
      ctx.bezierCurveTo(b.x - r * 2, G.oy, G.P([200, 0])[0], G.oy + 2.5, G.P([192, 0])[0] - 2, G.oy + 1);
      ctx.strokeStyle = 'rgba(200,60,45,0.7)';
      ctx.lineWidth = 0.9;
      ctx.stroke();
    });
  }
};

export { STYLES, RENDER, BALL, geom, geomAt };
