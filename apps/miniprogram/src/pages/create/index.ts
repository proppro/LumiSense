import { viewport, watchViewport, unwatchViewport } from '../../stores/state';
import {
  STYLE_COPY,
  type StyleId,
  type JobDto,
  type AccountDto,
} from '../../../../../packages/contracts/src/index';
import {
  draft,
  saveDraft,
  newKey,
  toast,
  privacyHandlers,
  askToBuyCredits,
  openPurchase,
  formatRetryAt,
} from '../../stores/state';
import { request, ApiClientError } from '../../services/client';
import { uploadPhoto, resumeUpload } from '../../services/upload';
interface Submission {
  key: string;
  input: {
    sourceAssetId: string;
    styleId: StyleId;
  };
  previewUrl?: string;
}
function creditCopy(a: Pick<AccountDto, 'creditsEnabled' | 'freeRemaining' | 'balance' | 'purchaseEnabled' | 'freeResetsAt'>) {
  if (!a.creditsEnabled) return { creditHint: '', creditTone: '', creditsLeft: -1 };
  if (a.freeRemaining > 0)
    return {
      creditHint: `今日免费剩余 ${a.freeRemaining} 次 · 生成成功才计次`,
      creditTone: 'tone-ok',
      creditsLeft: a.freeRemaining + a.balance,
    };
  if (a.balance > 0)
    return { creditHint: `剩余 ${a.balance} 次 · 本次生成使用 1 次`, creditTone: 'tone-ok', creditsLeft: a.balance };
  const resets = formatRetryAt(a.freeResetsAt);
  return {
    creditHint: a.purchaseEnabled ? '今日免费次数已用完 · 点此购买次数'
      : '今日免费次数已用完' + (resets ? ' · ' + resets + ' 刷新' : ''),
    creditTone: 'tone-warn',
    creditsLeft: 0,
  };
}
function knownStyle(id: unknown): id is StyleId {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(STYLE_COPY, id);
}
/** Styles may run on different suppliers, so availability is checked per style when the server says so. */
function styleAvailability(data: any, style: StyleId) {
  const catalog = Array.isArray(data?.styles) ? data.styles : undefined;
  const own = catalog?.find((s: any) => s?.id === style);
  const generationEnabled = typeof own?.enabled === 'boolean'
    ? own.enabled
    : !!data?.generationEnabled && (!catalog || !!own);
  return {
    generationEnabled,
    notice: !generationEnabled && data?.generationEnabled ? '这款样式暂未开放，可以先换个样式' : data?.notice,
  };
}
function pendingSubmission(): Submission | null {
  const s = wx.getStorageSync('generationSubmission');
  return s &&
    typeof s.key === 'string' &&
    typeof s.input?.sourceAssetId === 'string' &&
    knownStyle(s.input.styleId)
    ? s
    : null;
}
Page({
  ...privacyHandlers,
  data: {
    ...viewport(false),
    style: STYLE_COPY.watercolor as (typeof STYLE_COPY)[StyleId],
    styles: Object.values(STYLE_COPY),
    preview: '',
    state: 'empty',
    progress: 0,
    sheet: '',
    viewPart: 'photo',
    busy: false,
    error: '',
    generationEnabled: false,
    notice: '',
    privacyRequested: false,
    activeJobId: '',
    pendingSubmission: false,
    creditHint: '',
    purchaseEnabled: false,
    uploadWaiting: false,
    previousPhotoAvailable: false,
    creditTone: '',
    creditsLeft: -1,
  },
  _selection: 0,
  _refresh: 0,
  _visible: false,
  _choosing: false,
  _uploading: false,
  _submission: null as Submission | null,
  _styles: null as any,
  _unloaded: false,
  onLoad(q: any) {
    // Entering from the style grid always starts with a blank photo slot.
    if (!pendingSubmission() && knownStyle(q.styleId))
      saveDraft({ styleId: q.styleId, sourceAssetId: undefined, previewUrl: undefined });
    if (q.changeStyle) this.setData({ sheet: 'style' });
  },
  async onShow() {
    watchViewport(this, false);
    this._visible = true;
    if (wx.getStorageSync('pendingPhotoUpload') && !this._uploading) void this.retryUpload();
    this._submission = pendingSubmission();
    if (this._submission) saveDraft({ ...this._submission.input, previewUrl: this._submission.previewUrl });
    const refresh = ++this._refresh,
      selection = this._selection,
      d = draft();
    const current = () => this._visible && refresh === this._refresh;
    const currentPhoto = () =>
      current() &&
      !this._uploading &&
      selection === this._selection &&
      draft().sourceAssetId === d.sourceAssetId;
    this.setData({
      style: STYLE_COPY[d.styleId],
      ...(!this._uploading
        ? { preview: d.previewUrl || '', state: d.sourceAssetId ? 'ready' : 'empty' }
        : {}),
      activeJobId: d.activeJobId || '',
      pendingSubmission: !!this._submission,
    });
    try {
      const data = await request('/api/v1/styles', 'GET', undefined, undefined, false);
      if (!current()) return;
      this._styles = data;
      this.setData(styleAvailability(data, draft().styleId));
      if (d.sourceAssetId && currentPhoto()) {
        try {
          const a = await request('/api/v1/assets/' + d.sourceAssetId);
          if (currentPhoto() && a.state === 'ready') {
            saveDraft({ previewUrl: a.previewUrl });
            this.setData({ preview: a.previewUrl, state: 'ready' });
          } else if (currentPhoto()) this.clearUnavailablePhoto();
        } catch (e) {
          if (currentPhoto() && e instanceof ApiClientError && e.code === 'RESOURCE_NOT_FOUND')
            this.clearUnavailablePhoto();
          else throw e;
        }
      }
      if (wx.getStorageSync('session')) {
        const job = await request<JobDto | null>('/api/v1/generations?scope=active');
        if (!current()) return;
        saveDraft({ activeJobId: job?.id });
        this.setData({ activeJobId: job?.id || '' });
        void this.loadCredits(current);
      }
    } catch (e) {
      if (current()) this.setData({ notice: '服务连接未完成，照片和样式会为你保留。' });
    }
  },
  onHide() {
    unwatchViewport(this);
    this.declinePrivacy();
    this._visible = false;
    this._refresh++;
  },
  onUnload() {
    unwatchViewport(this);
    this.declinePrivacy();
    this._unloaded = true;
    this._visible = false;
    this._refresh++;
    this._selection++;
  },
  async choose() {
    if (this.data.busy || this._choosing || this._uploading || this.data.uploadWaiting || pendingSubmission()) return;
    this._choosing = true;
    let selection = this._selection;
    try {
      if (wx.requirePrivacyAuthorize)
        await new Promise<void>((resolve, reject) =>
          wx.requirePrivacyAuthorize({ success: () => resolve(), fail: reject }),
        );
      const r = await new Promise<WechatMiniprogram.ChooseMediaSuccessCallbackResult>((resolve, reject) =>
        wx.chooseMedia({
          count: 1,
          mediaType: ['image'],
          sourceType: ['album', 'camera'],
          success: resolve,
          fail: reject,
        }),
      );
      const f = r.tempFiles[0];
      if (this._unloaded) return;
      if (f.size > 10_000_000) throw new Error('照片大小不能超过 10MB');
      selection = ++this._selection;
      this._uploading = true;
      this.setData({ preview: f.tempFilePath, state: 'uploading', progress: 0, error: '', uploadWaiting: false });
      const info = await new Promise<WechatMiniprogram.GetImageInfoSuccessCallbackResult>((resolve, reject) =>
        wx.getImageInfo({ src: f.tempFilePath, success: resolve, fail: reject }),
      );
      if (info.width && info.height && Math.min(info.width, info.height) < 256)
        throw new Error('照片分辨率太低（短边至少 256 像素），请换一张更清晰的照片');
      const mime = info.type === 'png' ? 'image/png' : 'image/jpeg';
      const a = await uploadPhoto(f.tempFilePath, f.size, mime, (n) => {
        if (selection === this._selection && this._visible) this.setData({ progress: n });
      });
      if (selection !== this._selection) return;
      saveDraft({ sourceAssetId: a.id, previewUrl: a.previewUrl });
      if (this._visible) this.setData({ preview: a.previewUrl || f.tempFilePath, state: 'ready' });
    } catch (e: any) {
      if (e?.errMsg?.includes('cancel')) return;
      if (selection !== this._selection || !this._visible) return;
      this.setData({
        state: 'uploadFailed',
        uploadWaiting: !!wx.getStorageSync('pendingPhotoUpload'),
        previousPhotoAvailable: !!draft().sourceAssetId,
        error: (e.message || '上传未完成，请重试') + (draft().sourceAssetId ? '。可以恢复上一张照片。' : ''),
        preview: this.data.preview,

      });
      toast(e);
    } finally {
      this._uploading = false;
      this._choosing = false;
    }
  },
  async retryUpload() {
    const uploadId = wx.getStorageSync('pendingPhotoUpload');
    if (!uploadId || this._uploading) return;
    const selection = ++this._selection;
    this._uploading = true;
    this.setData({ state: 'uploading', uploadWaiting: false, progress: 100, error: '' });
    try {
      const asset = await resumeUpload(uploadId);
      if (selection !== this._selection) return;
      saveDraft({ sourceAssetId: asset.id, previewUrl: asset.previewUrl });
      if (this._visible) this.setData({ state: 'ready', preview: asset.previewUrl || '' });
    } catch (error: any) {
      if (selection === this._selection && this._visible)
        this.setData({ state: 'uploadFailed', uploadWaiting: !!wx.getStorageSync('pendingPhotoUpload'), previousPhotoAvailable: !!draft().sourceAssetId, error: error.message || '照片检查未完成' });
    } finally {
      this._uploading = false;
    }
  },
  usePreviousPhoto() {
    const previous = draft();
    if (previous.sourceAssetId && !this._uploading && !this.data.uploadWaiting)
      this.setData({ state: 'ready', preview: previous.previewUrl || '', error: '' });
  },
  async loadCredits(current: () => boolean) {
    try {
      const a = await request<AccountDto>('/api/v1/account');
      if (current() && a && typeof a.balance === 'number') this.setData({ ...creditCopy(a), purchaseEnabled: a.purchaseEnabled });
    } catch {
      // The hint is optional; generation remains authoritative on the server.
    }
  },
  creditTap() {
    if (this.data.creditsLeft === 0 && this.data.purchaseEnabled) openPurchase();
  },
  openStyle() {
    if (this.data.busy || pendingSubmission()) return;
    this.setData({ sheet: 'style' });
  },
  closeSheet() {
    this.setData({ sheet: '' });
  },
  noop() {},
  selectViewPart(e: any) {
    const value = e.currentTarget.dataset.part;
    if (value === 'photo' || value === 'settings') this.setData({ viewPart: value });
  },
  showError() {
    wx.showModal({ title: '照片与创作提示', content: this.data.error, showCancel: false });
  },
  selectStyle(e: any) {
    if (this.data.busy || pendingSubmission()) return;
    const style = e.currentTarget.dataset.id as StyleId;
    saveDraft({ styleId: style });
    this.setData({
      style: STYLE_COPY[style],
      sheet: '',
      ...(this._styles ? styleAvailability(this._styles, style) : {}),
    });
  },
  resume() {
    wx.navigateTo({ url: '/pages/generating/index?jobId=' + this.data.activeJobId });
  },
  clearUnavailablePhoto() {
    saveDraft({ sourceAssetId: undefined, previewUrl: undefined });
    this.setData({ state: 'empty', preview: '', error: '照片已过期或不可用，请重新选择照片。' });
  },
  clearSubmission() {
    wx.removeStorageSync('generationSubmission');
    this._submission = null;
    this.setData({ pendingSubmission: false });
  },
  async generate() {
    if (this.data.busy) return;
    this._submission = this._submission || pendingSubmission();
    if (!this._submission && this.data.activeJobId) {
      this.resume();
      return;
    }
    if (!this._submission && this.data.state !== 'ready') return;
    this.setData({ busy: true, error: '' });
    try {
      const d = draft();
      if (!this._submission)
        this._submission = {
          key: newKey(),
          previewUrl: d.previewUrl,
          input: {
            sourceAssetId: d.sourceAssetId!,
            styleId: d.styleId,
          },
        };
      const submission = this._submission;
      wx.setStorageSync('generationSubmission', submission);
      this.setData({ pendingSubmission: true, sheet: '' });
      const job = await request<JobDto>('/api/v1/generations', 'POST', submission.input, submission.key);
      this.clearSubmission();
      // The photo now belongs to this creation: coming back here starts the next one from an
      // empty photo slot, in the same style. The page still shows it while the next page opens.
      this._selection++;
      saveDraft({ activeJobId: job.id, sourceAssetId: undefined, previewUrl: undefined });
      this.setData({ activeJobId: job.id });
      if (!this._unloaded) wx.navigateTo({ url: '/pages/generating/index?jobId=' + job.id });
    } catch (e) {
      if (
        e instanceof ApiClientError &&
        [
          'GENERATION_UNAVAILABLE',
          'GENERATION_CONFIG_UNAVAILABLE',
          'RESOURCE_NOT_FOUND',
          'ASSET_NOT_READY',
          'INVALID_INPUT',
          'RATE_LIMITED',
          'USER_CREATION_LIMIT',
          'ACTIVE_JOB_EXISTS',
          'CREDITS_REQUIRED',
        ].includes(e.code)
      )
        this.clearSubmission();
      if (e instanceof ApiClientError && e.code === 'ACTIVE_JOB_EXISTS' && e.details?.jobId) {
        saveDraft({ activeJobId: e.details.jobId });
        this.setData({ activeJobId: e.details.jobId });
      } else if (e instanceof ApiClientError && e.code === 'CREDITS_REQUIRED') {
        const purchaseEnabled = e.details?.purchaseEnabled !== false;
        this.setData({ ...creditCopy({ creditsEnabled: true, freeRemaining: 0, balance: 0, purchaseEnabled,
          freeResetsAt: e.details?.retryAt }), purchaseEnabled });
        askToBuyCredits(e.message, e.details);
      } else {
        this.setData({ error: (e as Error).message });
        toast(e);
      }
    } finally {
      this.setData({ busy: false });
    }
  },
});
