import { viewport, watchViewport, unwatchViewport } from '../../stores/state';
import { STYLE_COPY, type StyleId, type JobDto } from '../../../../../packages/contracts/src/index';
import { request } from '../../services/client';
import { preferences, saveDraft } from '../../stores/state';
function placeholdersFor(count: number) {
  const empty = count < 4 ? 4 - count : count % 2;
  return Array.from({ length: empty }, (_, i) => i);
}
Page({
  onUnload() {
    unwatchViewport(this);
  },
  onHide() {
    unwatchViewport(this);
  },
  data: {
    ...viewport(true),
    styles: Object.values(STYLE_COPY),
    visibleStyles: Object.values(STYLE_COPY),
    placeholders: placeholdersFor(Object.values(STYLE_COPY).length),
    reduceMotion: false,
    activeJobId: '',
    notice: '',
  },
  onShow() {
    watchViewport(this, true);
    this.getTabBar?.()?.setData({ selected: 0 });
    this.setData({ reduceMotion: preferences().reduceMotion });
    void this.load();
  },
  async load() {
    try {
      const data = await request('/api/v1/styles', 'GET', undefined, undefined, false);
      this.setData({ notice: data.generationEnabled ? '' : data.notice });
      if (wx.getStorageSync('session')) {
        const j = await request<JobDto | null>('/api/v1/generations?scope=active');
        this.setData({ activeJobId: j?.id || '' });
      }
    } catch {
      this.setData({ notice: '样式示例可浏览，连接服务后即可创作。' });
    }
  },
  // The list scrolls, so every style stays visible on any screen size; only an odd
  // count gets a placeholder so the two-column grid never ends with a gap.
  viewportChanged() {
    const styles = this.data.styles;
    this.setData({ visibleStyles: styles, placeholders: placeholdersFor(styles.length) });
  },
  choose(e: any) {
    const style = e.currentTarget.dataset.style as StyleId;
    saveDraft({ styleId: style });
    wx.navigateTo({ url: '/pages/create/index?styleId=' + style });
  },
  resume() {
    wx.navigateTo({ url: '/pages/generating/index?jobId=' + this.data.activeJobId });
  },
  onShareAppMessage() {
    return { title: '映感 · 选一种喜欢的样子', path: '/pages/inspiration/index' };
  },
});
