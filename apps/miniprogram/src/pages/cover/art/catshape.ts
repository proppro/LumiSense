// @ts-nocheck
// 画布绘制代码原样移植自首页动画设计稿，只把 require/module.exports 换成了 import/export。
// pages/cover/art/catshape.ts
// 那只伸懒腰的猫的形状（设计坐标：地面 y = 0，向上为正，猫头朝右，单位约等于 1px）
// 首屏动画和「五种画风」卡片共用同一只猫

import { curve, sstep } from './kit';

const XB = 236; // 毛线球停下的位置
const BALL_R = 12;
const CAT_L = 17, CAT_R = 196; // 猫身体的左右范围
const EYE = [[176, 69], [180, 65.2], [184, 69]]; // 眯起的眼睛（二次曲线控制点）

// 尾巴：一根往上翘、尖上带钩的细管（来回两条边 + 圆头），curl 越大钩得越弯
function tail(curl) {
  const N = 34, L = 74, cl = [];
  let x = 42, y = 78;
  for (let i = 0; i <= N; i++) {
    const u = i / N;
    const th = ((104 + 14 * Math.sin(Math.PI * u) - (120 + 60 * curl) * sstep(0.5, 1, u)) * Math.PI) / 180;
    cl.push([x, y, th, u]);
    x += (Math.cos(th) * L) / N;
    y += (Math.sin(th) * L) / N;
  }
  const left = [], right = [];
  for (const [px, py, th, u] of cl) {
    const w = 4.4 * (1 - 0.3 * u), nx = -Math.sin(th), ny = Math.cos(th);
    left.push([px + nx * w, py + ny * w]);
    right.push([px - nx * w, py - ny * w]);
  }
  const [px, py, th] = cl[N], w = 4.4 * 0.7, cap = [];
  for (let k = 1; k < 10; k++) {
    const a = th + Math.PI / 2 - (Math.PI * k) / 10;
    cap.push([px + Math.cos(a) * w, py + Math.sin(a) * w]);
  }
  return left.concat(cap, right.reverse());
}

// 一整笔分成几段：地面 → 后腿 → 尾巴 → 弓起的背 → 耳朵 → 脸 → 前腿 → 肚子 → 后腿 → 地面 → 毛线球
// 地面上来回重叠的几段看不出来，线拱起来时它们才分开，这样一笔就能画出腿和肚子
// ear：0 ~ 1，耳朵抖一下时前面那只耳朵往后压
function catRuns(xl, curl, ear) {
  const e = ear || 0;
  const tip = [181 + 2.5 * e, 97 - 5 * e];
  return [
    [[xl, 0], [50, 0], [22, 0]],
    curve([[22, 0], [19, 10], [17, 24], [19, 40], [24, 54], [31, 66], [37, 74]]),
    tail(curl || 0),
    curve([[48, 80], [60, 90], [78, 100], [100, 104], [120, 99], [137, 88], [148, 76], [153, 68]]),
    curve([[153, 68], [154, 75], [156, 82], [160, 96]]),
    curve([[160, 96], [165, 88], [170, 84]]),
    curve([[170, 84], [175 + e, 90 - 2 * e], tip]),
    curve([tip, [184 + e, 88 - e], [187, 80]]),
    curve([[187, 80], [191, 74], [195, 66], [194, 60], [189, 55], [182, 51], [177, 47]]),
    curve([[177, 47], [180, 32], [182, 16], [183, 6], [186, 1.5], [192, 0]]),
    [[192, 0], [172, 0]],
    curve([[172, 0], [172, 10], [170, 26], [166, 40], [158, 48], [140, 55], [115, 62], [90, 64], [68, 58], [54, 48], [47, 34], [44, 18], [43, 6], [45, 1.5], [50, 0]]),
    [[50, 0], [XB, 0]]
  ];
}

const flat = (runs) => { const out = []; for (const r of runs) for (const p of r) out.push(p); return out; };

// 一笔画的完整路径（从 xl 开始的地面一直到毛线球）
function catPath(xl, curl, ear) { return flat(catRuns(xl, curl, ear)); }

// 猫的轮廓（闭合，不含地面线和毛线球）：用来上色、做纹理
function catOutline(curl, ear) { return flat(catRuns(0, curl, ear).slice(1, 12)); }

// 两只耳朵内侧（上色用的小三角）
const EARS = [[[156.5, 76], [159.5, 91], [166, 85]], [[173, 85], [180, 93], [184, 81]]];

export { XB, BALL_R, CAT_L, CAT_R, EYE, EARS, tail, catRuns, catPath, catOutline };
