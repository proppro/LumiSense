// 首页 · 单屏：开场毛线球滚出一只线稿小猫；点一下毛线球（或左右滑），它就滚一趟，把小猫换一种画法
// （线稿 → 水彩 → 蜡笔 → 像素 → 水墨 → 线稿 …）。不点不换。
// 标题里「入画」下面的色块，会跟着毛线球滚回来的方向，刷成新画风的颜色。切到后台时动画停下省电。
// 画面绘制在 ./art（移植自首页动画设计稿）。
import { viewport, watchViewport, unwatchViewport, preferences } from '../../stores/state';
import { STYLES } from './art/styles';
import { createHero } from './art/hero';

const BRAND = '映感'; // 品牌名
const SWIPE = 36; // 左右滑超过多少 px 算一次滑动（左滑下一种，右滑上一种）
const SWEEP = 1000; // 色块刷过去要多久；和 index.wxss 里 home-sweep 动画的时长保持一致
const FALLBACK = 1500; // 画布没起来（低版本基础库、开发预览）时，多久后直接显示文案
const HINT_KEY = 'lumi_ball_hint_seen'; // 点中过一次毛线球以后，就不再显示「点我换个画风」

function buzz() {
  try {
    if (typeof wx.vibrateShort === 'function') wx.vibrateShort({ type: 'light' });
  } catch {}
}

Page({
  data: {
    ...viewport(),
    brand: BRAND,
    reduceMotion: false,
    ready: false, // 小猫画好了 → 文案和按钮浮现
    cur: 0, // 当前画风
    tintFrom: STYLES[0].tint as string, // 色块：底下那层（旧颜色）
    tintTo: STYLES[0].tint as string, // 色块：从左往右刷过来、刷完就留在上面的那层（新颜色）
    sweep: '' as '' | 'a' | 'b', // 上层这一笔用哪个动画名；每换一次在 a、b 之间切，动画一定从头刷
  },
  _hero: null as any,
  _pixelRatio: 2,
  _top: 88,
  _hintSeen: false,
  _sweepAt: 0,
  _fallbackTimer: 0 as any,
  _hidden: false,
  _dead: false,
  _touch: null as null | { x: number; y: number; at: number; onBall: boolean },

  onLoad() {
    try {
      const info: any = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
      this._pixelRatio = info.pixelRatio || 2;
    } catch {}
    try {
      const menu: any = wx.getMenuButtonBoundingClientRect?.();
      if (menu && menu.bottom) this._top = menu.bottom + 6; // 画面让出胶囊按钮
    } catch {}
    try {
      this._hintSeen = !!wx.getStorageSync(HINT_KEY);
    } catch {}
    this._fallbackTimer = setTimeout(() => {
      this._fallbackTimer = 0;
      if (!this._hero && !this.data.ready) this.setData({ ready: true });
    }, FALLBACK);
  },

  onReady() {
    try {
      this.createSelectorQuery()
        .select('#home-hero')
        .fields({ node: true, size: true })
        .exec((res: any) => this.mountHero(res && res[0]));
    } catch {
      this.reveal();
    }
  },

  mountHero(n: any) {
    if (this._dead) return; // 已经离开首页
    if (!n || !n.node) {
      this.reveal(); // 画布不可用时直接显示文案
      return;
    }
    try {
      this._hero = createHero(n.node, {
        width: n.width,
        height: n.height,
        dpr: Math.min(this._pixelRatio, 3),
        top: this._top,
        hint: !this._hintSeen,
        reduceMotion: this.data.reduceMotion,
        onReveal: () => this.reveal(),
        onStyle: (i: number) => this.onStyle(i),
      });
    } catch {
      this._hero = null;
      this.reveal();
      return;
    }
    if (!this._hidden) this._hero.start();
  },

  reveal() {
    if (this._fallbackTimer) clearTimeout(this._fallbackTimer);
    this._fallbackTimer = 0;
    if (!this.data.ready) this.setData({ ready: true });
  },

  onShow() {
    watchViewport(this, false);
    this._hidden = false;
    const reduceMotion = preferences().reduceMotion;
    if (reduceMotion !== this.data.reduceMotion) {
      if (this._hero) {
        this._hero.destroy();
        this._hero = null;
        this.setData({ reduceMotion }, () => this.onReady());
        return;
      }
      this.setData({ reduceMotion });
    }
    if (!this._hero) return;
    this._hero.start();
  },

  onHide() {
    unwatchViewport(this);
    this._hidden = true;
    if (this._hero) this._hero.stop();
  },

  onUnload() {
    unwatchViewport(this);
    this._hidden = true;
    this._dead = true;
    if (this._fallbackTimer) clearTimeout(this._fallbackTimer);
    this._fallbackTimer = 0;
    if (this._hero) this._hero.destroy();
    this._hero = null;
  },

  /* ---------- 毛线球换成了第 i 种画风：标题下面的色块跟着刷成新颜色 ---------- */
  onStyle(i: number) {
    this.setData({ cur: i });
    this.paintMark(STYLES[i].tint);
  },

  // 一次 setData 同时定下底层、上层和动画名，不靠定时器去等动画刷完：以前刷完要靠一个 1s 的定时器把底层换色、
  // 把上层收回，画布动画占着线程时动画会晚开始，被定时器半路收掉，「入画」下面就剩两种颜色。
  // 底层换成眼下看起来的颜色（上一笔刷过一半就算新颜色），上层换成新颜色从左边重新刷，刷完就停在那里。
  paintMark(color: string) {
    if (this.data.reduceMotion) {
      this.setData({ tintFrom: color, tintTo: color, sweep: '' });
      return;
    }
    const d = this.data,
      halfway = !d.sweep || Date.now() - this._sweepAt >= SWEEP / 2;
    this._sweepAt = Date.now();
    this.setData({ tintFrom: halfway ? d.tintTo : d.tintFrom, tintTo: color, sweep: d.sweep === 'a' ? 'b' : 'a' });
  },

  /* ---------- 手动换：点毛线球 / 左右滑 ---------- */
  pick(i: number) {
    if (!this._hero || !this._hero.go(i)) return false; // 开场还没画完时不换
    buzz();
    return true;
  },

  step(d: number) {
    if (!this._hero) return false;
    const n = STYLES.length;
    return this.pick((this._hero.target() + d + n) % n);
  },

  tapBall() {
    if (!this.step(1)) return;
    if (this._hintSeen) return;
    this._hintSeen = true;
    this._hero.hideHint();
    try {
      wx.setStorageSync(HINT_KEY, 1);
    } catch {}
  },

  onTouchStart(e: any) {
    const t = e.touches && e.touches[0];
    // 按下的那一刻有没有按在毛线球上（球在滚的时候，松手时它已经跑开了）
    this._touch = t
      ? { x: t.x, y: t.y, at: Date.now(), onBall: !!(this._hero && this._hero.hit(t.x, t.y)) }
      : null;
  },

  onTouchEnd(e: any) {
    const s = this._touch;
    const t = e.changedTouches && e.changedTouches[0];
    this._touch = null;
    if (!s || !t || !this._hero) return;
    const dx = t.x - s.x,
      dy = t.y - s.y;
    if (Math.abs(dx) > SWIPE && Math.abs(dx) > Math.abs(dy) * 1.2) {
      this.step(dx < 0 ? 1 : -1);
    } else if (Math.abs(dx) < 10 && Math.abs(dy) < 10 && Date.now() - s.at < 500) {
      if (s.onBall) this.tapBall(); // 点中毛线球：换下一种
      else this._hero.nudge(); // 点到别处：毛线球蹦两下，提醒点它
    }
  },

  onTouchCancel() {
    this._touch = null;
  },

  /* ---------- 开始作画：进入「灵感」选样式 ---------- */
  start() {
    buzz();
    wx.switchTab({ url: '/pages/inspiration/index' });
  },

  onShareAppMessage() {
    return { title: BRAND + '：随手一拍，皆可入画', path: '/pages/cover/index' };
  },
});
