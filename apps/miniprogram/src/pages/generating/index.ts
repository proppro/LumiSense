import { viewport, watchViewport, unwatchViewport } from '../../stores/state';
import { request, ApiClientError, imagePath } from '../../services/client';
import { FEED_TIME_MS, WAIT_TIME_MS, stillPoses, springPose } from './spring-motion';
import { newKey, saveDraft, draft, toast, preferences, askToBuyCredits } from '../../stores/state';
import {
  STYLE_COPY,
  STAGE_COPY,
  type JobDto,
  type StyleId,
  type WorkDto,
} from '../../../../../packages/contracts/src/index';
const STEP_INDEX: Record<string, number> = {
  queued: 0,
  preparing: 0,
  generating: 1,
  persisting: 2,
  composing: 3,
  succeeded: 4,
};
// Polaroid bottom-right date formatted as MM.DD (matching the finished print layout).
const formatPrintDate = (d = new Date()) =>
  ('0' + (d.getMonth() + 1)).slice(-2) + '.' + ('0' + d.getDate()).slice(-2);
// Develop the loaded work after the final feed drops and settles cleanly below the camera.
const DEVELOP_AFTER_MS = 1800;
Page({
  data: {
    ...viewport(false),
    jobId: '',
    job: null as JobDto | null,
    stage: '连接创作服务',
    style: null as (typeof STYLE_COPY)[StyleId] | null,
    error: '',
    reduceMotion: false,
    busy: false,
    longWait: false,
    // -1 until the first status arrives: the print waits inside the camera, then starts feeding out.
    stepIndex: -1,
    motionLeg: 'still',
    motionStyle: springPose(0),
    printDate: formatPrintDate(),
    // Only a completed job can open the result.
    done: false,
    workRemoved: false,
    // True once the paper finishes feeding all the way out of the slot and triggers the silky drop.
    docked: false,
    // Keep the paper undeveloped until this work's own image has loaded.
    art: '',
    developed: false,
  },
  _timer: 0 as any,
  _doneAt: 0,
  _developTimer: 0 as any,
  _fetchingArt: false,
  _visible: false,
  _started: 0,
  _attempt: 0,
  _opening: false,
  _retryKey: '',
  _pollEpoch: 0,
  _feedTimer: 0 as any,
  _feedMs: 0,
  _feedSince: null as number | null,
  _feedStarted: false,
  _artReady: false,
  feedPositionMs() {
    if (this._feedSince === null) return this._feedMs;
    const end = this.data.motionLeg === 'finish' ? FEED_TIME_MS : WAIT_TIME_MS;
    return Math.min(end, this._feedMs + Math.max(0, Date.now() - this._feedSince));
  },
  holdFeed(at: number) {
    clearTimeout(this._feedTimer);
    this._feedSince = null;
    this._feedMs = at;
    const motionStyle = springPose(at / FEED_TIME_MS);
    const docked = at >= FEED_TIME_MS && this.data.done;
    if (this.data.motionLeg !== 'still' || this.data.motionStyle !== motionStyle || this.data.docked !== docked)
      this.setData({ motionLeg: 'still', motionStyle, docked });
  },
  pauseFeed() {
    this.holdFeed(this.feedPositionMs());
  },
  advanceFeed(phase: number) {
    if (phase < 0 || !this._visible || this._feedSince !== null) return;
    const restored = !this._feedStarted && this.data.done;
    this._feedStarted = true;
    if (restored || this.data.reduceMotion) {
      this.holdFeed(restored ? FEED_TIME_MS : FEED_TIME_MS * stillPoses[phase]);
      this.developWhenReady();
      return;
    }
    const finishing = this._feedMs >= WAIT_TIME_MS;
    if (this._feedMs >= FEED_TIME_MS) {
      this.developWhenReady();
      return;
    }
    if (finishing && !this.data.done) return;
    const start = finishing ? WAIT_TIME_MS : 0;
    const end = finishing ? FEED_TIME_MS : WAIT_TIME_MS;
    // Only start or resume a leg across the JS/view bridge. The view renders
    // every intermediate frame even when polling or the logic thread is busy.
    this._feedSince = Date.now();
    this.setData({
      motionLeg: finishing ? 'finish' : 'feed',
      motionStyle: `--travel-time:${end - start}ms;--travel-delay:${start - this._feedMs}ms`,
    });
    this._feedTimer = setTimeout(() => {
      this._feedMs = end;
      this._feedSince = null;
      if (!finishing && this.data.done) this.advanceFeed(4);
      else {
        this.holdFeed(end);
        this.developWhenReady();
      }
    }, end - this._feedMs);
  },
  onLoad(q: any) {
    this.setData({
      jobId: q.jobId || draft().activeJobId || '',
      reduceMotion: preferences().reduceMotion,
      printDate: formatPrintDate(),
    });
    this._started = Date.now();
  },
  onShow() {
    watchViewport(this, false);
    this._visible = true;
    void this.poll();
  },
  onHide() {
    unwatchViewport(this);
    this._visible = false;
    this._pollEpoch++;
    clearTimeout(this._timer);
    this.pauseFeed();
  },
  onUnload() {
    unwatchViewport(this);
    this._visible = false;
    this._pollEpoch++;
    clearTimeout(this._timer);
    this.pauseFeed();
    clearTimeout(this._developTimer);
  },
  async poll() {
    clearTimeout(this._timer);
    if (!this._visible) return;
    const epoch = ++this._pollEpoch,
      jobId = this.data.jobId;
    const current = () => this._visible && epoch === this._pollEpoch && jobId === this.data.jobId;
    if (!this.data.jobId) {
      this.setData({ error: '创作记录不存在' });
      return;
    }
    try {
      const job = await request<JobDto>('/api/v1/generations/' + jobId + '?summary=1');
      if (!current()) return;
      // A job may return to the queue for a retry while the print is feeding.
      const stepIndex = Math.max(this.data.stepIndex, STEP_INDEX[job.status] ?? -1);
      const longWait = Date.now() - this._started > 60000;
      if (this.data.error || this.data.stepIndex !== stepIndex || this.data.longWait !== longWait ||
          JSON.stringify(this.data.job) !== JSON.stringify(job)) {
        this.setData({ job, stage: STAGE_COPY[job.status], stepIndex, style: STYLE_COPY[job.styleId], error: '', longWait });
      }
      if (job.workRemoved) {
        if (draft().activeJobId === job.id) saveDraft({ activeJobId: undefined });
        this.pauseFeed();
        this.setData({ workRemoved: true, done: false, docked: false, developed: false, art: '' });
        return;
      }
      if (job.status === 'succeeded' && job.workId) {
        if (!this.data.done) {
          saveDraft({ activeJobId: undefined });
          this._doneAt = Date.now();
          this.setData({ done: true });
        }
        this.advanceFeed(4);
        if (!this.data.art) void this.fetchArt(job.workId);
        return;
      }
      if (job.status === 'superseded' && job.supersededByJobId) {
        this.setData({ jobId: job.supersededByJobId });
        saveDraft({ activeJobId: job.supersededByJobId });
        this._timer = setTimeout(() => void this.poll(), 100);
        return;
      }
      if (['failed', 'outcome_unknown'].includes(job.status)) {
        this.pauseFeed();
        return;
      }
      this.advanceFeed(this.data.stepIndex);
      this._attempt++;
    } catch (e) {
      if (current()) {
        this.pauseFeed();
        this.setData({ error: (e as Error).message });
      }
    }
    if (current())
      this._timer = setTimeout(() => void this.poll(), Math.min(5000, 2000 + this._attempt * 150));
  },
  // Looks up the finished work's picture for the print. If it cannot be fetched the print stays
  // undeveloped; tapping it still opens the work.
  async fetchArt(workId: string) {
    if (this._fetchingArt) return;
    this._fetchingArt = true;
    try {
      const w = await request<WorkDto>('/api/v1/works/' + workId + '?preview=1');
      const url = w.thumbnailUrl || w.paintingUrl || w.compositeUrl;
      const art = url && (imagePath ? await imagePath(url, workId + ':thumbnailUrl') : url);
      if (art && this.data.done && this.data.job?.workId === workId) this.setData({ art });
    } catch {
      // The film simply stays undeveloped.
    } finally {
      this._fetchingArt = false;
    }
  },
  // Keep the image registered to the paper as it develops at the mouth.
  artLoaded() {
    this._artReady = true;
    this.developWhenReady();
  },
  developWhenReady() {
    if (!this._artReady || this._feedMs < FEED_TIME_MS || !this.data.done || this.data.developed || this._developTimer) return;
    const wait = this.data.reduceMotion ? 0 : Math.max(0, DEVELOP_AFTER_MS - (Date.now() - this._doneAt));
    this._developTimer = setTimeout(() => {
      this._developTimer = 0;
      this.setData({ developed: true });
    }, wait);
  },
  // Tapping the developed print opens the finished work.
  openWork() {
    const workId = this.data.done ? this.data.job?.workId : '';
    if (!workId || this._opening) return;
    this._opening = true;
    wx.redirectTo({
      url: '/pages/result/index?workId=' + workId,
      fail: () => {
        this._opening = false;
      },
    });
  },
  refresh() {
    if (this.data.busy) return;
    void this.poll();
  },
  async retry() {
    if (this.data.busy) return;
    this.setData({ busy: true });
    this._pollEpoch++;
    clearTimeout(this._timer);
    const unknown = this.data.job?.status === 'outcome_unknown';
    try {
      if (unknown) {
        const r = await new Promise<WechatMiniprogram.ShowModalSuccessCallbackResult>((resolve, reject) =>
          wx.showModal({
            title: '重新创作',
            content: '上次结果尚未确认，重新创作可能再次消耗额度。',
            success: resolve,
            fail: () => reject(new Error('确认提示未打开，请重试')),
          }),
        );
        if (!r.confirm) return;
      }
      if (!this._retryKey) this._retryKey = newKey();
      const j = await request<JobDto>(
        `/api/v1/generations/${this.data.jobId}/retry`,
        'POST',
        { acknowledgeUnknownOutcome: unknown },
        this._retryKey,
      );
      saveDraft({ activeJobId: j.id });
      this._pollEpoch++;
      clearTimeout(this._timer);
      // A new creation: the failed print goes back into the camera and a fresh one feeds out.
      clearTimeout(this._developTimer);
      this._developTimer = 0;
      this._artReady = false;
      this.holdFeed(0);
      this._feedStarted = false;
      this.setData({ jobId: j.id, job: j, stepIndex: -1, done: false, workRemoved: false, docked: false, art: '', developed: false });
      this._retryKey = '';
      this._started = Date.now();
      void this.poll();
    } catch (e) {
      if (e instanceof ApiClientError && e.code === 'CREDITS_REQUIRED') askToBuyCredits(e.message, e.details);
      else toast(e);
    } finally {
      this.setData({ busy: false });
    }
  },
  openLibrary() {
    wx.switchTab({ url: '/pages/works/index' });
  },
  abandon() {
    if (this.data.busy) return;
    wx.showModal({
      title: '放弃本次创作',
      content: '此操作会关闭这次任务，你可以随后使用另一张照片开始创作。',
      confirmText: '放弃本次',
      success: async choice => {
        if (!choice.confirm || this.data.busy) return;
        const jobId = this.data.jobId;
        this.setData({ busy: true });
        try {
          await request('/api/v1/generations/' + jobId + '/abandon', 'POST', {});
          if (draft().activeJobId === jobId) saveDraft({ activeJobId: undefined });
          this.changePhoto(true);
        } catch (error) {
          toast(error);
        } finally {
          this.setData({ busy: false });
        }
      },
    });
  },
  // Text rejection can be resolved by changing styles with the same photo.
  changePhoto(afterAbandon?: boolean | WechatMiniprogram.BaseEvent) {
    if (this.data.busy && afterAbandon !== true) return;
    const job = this.data.job;
    if (job?.error?.code === 'PROVIDER_TEXT_REJECTED') {
      saveDraft({ styleId: job.styleId, sourceAssetId: job.sourceAssetId, previewUrl: job.sourceUrl, activeJobId: undefined });
      wx.redirectTo({ url: '/pages/create/index?changeStyle=1' });
      return;
    }
    saveDraft({ ...(job ? { styleId: job.styleId } : {}), sourceAssetId: undefined, previewUrl: undefined });
    const pages = getCurrentPages();
    for (let i = pages.length - 2; i >= 0; i--) {
      if (pages[i].route === 'pages/create/index') {
        wx.navigateBack({ delta: pages.length - 1 - i });
        return;
      }
    }
    wx.redirectTo({ url: '/pages/create/index' });
  },
});
