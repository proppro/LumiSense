import { viewport, watchViewport, unwatchViewport } from '../../stores/state';
import { request, ApiClientError } from '../../services/client';
import { exportImage } from '../../services/export';
import { saveDraft, newKey, toast, privacyHandlers, askToBuyCredits } from '../../stores/state';
import type { WorkDto, JobDto, ExportVariant } from '../../../../../packages/contracts/src/index';
Page({
  ...privacyHandlers,
  data: {
    ...viewport(false),
    workId: '',
    work: null as WorkDto | null,
    // Works are painting-only; the variant stays fixed for saving and regenerating.
    variant: 'painting' as ExportVariant,
    busy: false,
    loading: true,
    error: '',
    imageFailed: false,
    privacyRequested: false,
  },
  _regenerateIntent: null as { workId: string; preferredExportVariant: ExportVariant; key: string } | null,
  _loadEpoch: 0,
  onLoad(q: any) {
    this.setData({ workId: q.workId || '' });
  },
  onShow() {
    watchViewport(this, false);
    void this.load();
  },
  onHide() {
    unwatchViewport(this);
    this._loadEpoch++;
    this.declinePrivacy();
  },
  onUnload() {
    unwatchViewport(this);
    this._loadEpoch++;
    this.declinePrivacy();
  },
  async load() {
    const epoch = ++this._loadEpoch;
    this.setData({ loading: true, error: '', imageFailed: false });
    try {
      const w = await request<WorkDto>('/api/v1/works/' + this.data.workId);
      if (epoch !== this._loadEpoch) return;
      this.setData({ work: w });
    } catch (e) {
      if (epoch === this._loadEpoch) this.setData({ error: (e as Error).message });
    } finally {
      if (epoch === this._loadEpoch) this.setData({ loading: false });
    }
  },
  imageError() {
    this.setData({ imageFailed: true });
  },
  async save() {
    if (this.data.busy) return;
    const id = this.data.workId,
      v = this.data.variant;
    this.setData({ busy: true });
    try {
      await exportImage(id, v, 'save');
    } catch (e) {
      toast(e);
    } finally {
      this.setData({ busy: false });
    }
  },
  async regenerate() {
    if (this.data.busy) return;
    this.setData({ busy: true });
    try {
      if (!this._regenerateIntent) {
        const saved = wx.getStorageSync('regenerate:' + this.data.workId);
        this._regenerateIntent =
          saved?.workId === this.data.workId &&
          typeof saved.key === 'string' &&
          ['composite', 'painting'].includes(saved.preferredExportVariant)
            ? saved
            : { workId: this.data.workId, preferredExportVariant: this.data.variant, key: newKey() };
      }
      const intent = this._regenerateIntent!;
      wx.setStorageSync('regenerate:' + intent.workId, intent);
      const j = await request<JobDto>(
        `/api/v1/works/${intent.workId}/regenerate`,
        'POST',
        { preferredExportVariant: intent.preferredExportVariant },
        intent.key,
      );
      wx.removeStorageSync('regenerate:' + intent.workId);
      saveDraft({ activeJobId: j.id });
      wx.redirectTo({ url: '/pages/generating/index?jobId=' + j.id });
    } catch (e) {
      if (
        e instanceof ApiClientError &&
        [
          'GENERATION_UNAVAILABLE',
          'GENERATION_CONFIG_UNAVAILABLE',
          'RESOURCE_NOT_FOUND',
          'INVALID_INPUT',
          'RATE_LIMITED',
          'USER_CREATION_LIMIT',
          'CREDITS_REQUIRED',
        ].includes(e.code)
      ) {
        wx.removeStorageSync('regenerate:' + this.data.workId);
        this._regenerateIntent = null;
      }
      if (e instanceof ApiClientError && e.code === 'CREDITS_REQUIRED') askToBuyCredits(e.message, e.details);
      else toast(e);
    } finally {
      this.setData({ busy: false });
    }
  },
  // "再生成一张" starts a new creation in this work's style: the create page opens with the style
  // preset and an empty photo slot.
  recreate() {
    if (!this.data.work || this.data.busy) return;
    wx.redirectTo({ url: '/pages/create/index?styleId=' + encodeURIComponent(this.data.work.styleId) });
  },
  async more() {
    if (this.data.busy) return;
    const r = await new Promise<WechatMiniprogram.ShowActionSheetSuccessCallbackResult | null>((resolve) =>
      wx.showActionSheet({
        itemList: ['去作品库', '删除这件作品'],
        success: resolve,
        fail: () => resolve(null),
      }),
    );
    if (!r) return;
    if (r.tapIndex === 0) {
      wx.switchTab({ url: '/pages/works/index' });
      return;
    }
    const c = await new Promise<WechatMiniprogram.ShowModalSuccessCallbackResult | null>((resolve) =>
      wx.showModal({
        title: '删除作品',
        content: '作品将从作品库移除，已保存或分享的图片不受影响。',
        confirmText: '删除',
        success: resolve,
        fail: () => resolve(null),
      }),
    );
    if (c?.confirm) {
      try {
        await request('/api/v1/works/' + this.data.workId, 'DELETE');
        wx.switchTab({ url: '/pages/works/index' });
      } catch (e) {
        toast(e);
      }
    }
  },
});
