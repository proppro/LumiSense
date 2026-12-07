import { request, imagePath, lanImagesEnabled } from '../../services/client';
import {
  timeZone,
  currentMonth,
  TIME_ZONES,
  savePreferences,
  preferences,
  viewport,
  watchViewport,
  unwatchViewport,
} from '../../stores/state';
import { backCardCount, type GroupResponse, type JobDto } from '../../../../../packages/contracts/src/index';
Page({
  data: {
    ...viewport(true),
    month: '',
    monthLabel: '',
    timeZone: '',
    groups: [] as any[],
    visibleGroups: [] as any[],
    groupPage: 0,
    groupPages: 1,
    loading: true,
    error: '',
    reduceMotion: false,
    activeJobId: '',
    failedJobId: '',
    zoneRequired: false,
    zones: TIME_ZONES,
    zoneIndex: 0,
  },
  _epoch: 0,
  _anchorDate: '',
  _loadedPeriod: '',
  async onShow() {
    watchViewport(this, true);
    this.getTabBar?.()?.setData({ selected: 1 });
    const tz = timeZone(),
      saved = wx.getStorageSync('libraryView');
    this.setData({ reduceMotion: preferences().reduceMotion });
    if (!tz) {
      this._epoch++;
      this.setData({ zoneRequired: true, loading: false, groups: [], visibleGroups: [] });
      return;
    }
    let month = saved?.timeZone === tz ? saved.month : currentMonth(tz);
    if (!month) {
      try {
        month = (
          await request(
            '/api/v1/calendar?timeZone=' + encodeURIComponent(tz),
            'GET',
            undefined,
            undefined,
            false,
          )
        ).month;
      } catch (e) {
        this.setData({ error: (e as Error).message, loading: false });
        return;
      }
    }
    this._anchorDate = saved?.month === month && saved.timeZone === tz ? saved.anchorDate || '' : '';
    this.setData({
      timeZone: tz,
      month,
      monthLabel: month.replace('-', '年') + '月',
      zoneRequired: false,
      groupPage: saved?.month === month && saved.timeZone === tz ? saved.groupPage || 0 : 0,
    });
    void this.load();
  },
  async load() {
    const epoch = ++this._epoch,
      period = this.data.month + '/' + this.data.timeZone;
    this.setData({
      loading: true,
      error: '',
      ...(period !== this._loadedPeriod ? { groups: [], visibleGroups: [] } : {}),
    });
    void this.loadJobs(epoch);
    try {
      const data = await request<GroupResponse>(
        '/api/v1/works/groups?month=' +
          this.data.month +
          '&timeZone=' +
          encodeURIComponent(this.data.timeZone),
      );
      if (epoch !== this._epoch) return;
      this._loadedPeriod = period;
      this.setData({
        groups: data.groups.map((g) => ({
          ...g,
          backCards: Array.from({ length: backCardCount(g.count) }, (_, i) => i),
          label: g.relativeLabel ? g.relativeLabel + ' · ' + g.dateLabel : g.dateLabel,
        })),
      });
      this.paginate(this._anchorDate);

    } catch (e) {
      if (epoch === this._epoch) this.setData({ error: (e as Error).message });
    } finally {
      if (epoch === this._epoch) this.setData({ loading: false });
    }
  },
  async loadJobs(epoch: number) {
    try {
      const job = await request<JobDto | null>('/api/v1/generations?scope=active');
      if (epoch !== this._epoch) return;
      this.setData({ activeJobId: job?.id || '', failedJobId: '' });
      if (!job) {
        const failed = await request<JobDto | null>('/api/v1/generations/recent-failure');
        if (epoch === this._epoch) this.setData({ failedJobId: failed?.status === 'failed' ? failed.id : '' });
      }
    } catch {
      // The library remains usable if the creation service cannot report status.
    }
  },
  viewportChanged() {
    this.paginate(this.data.visibleGroups[0]?.dateKey);
  },
  paginate(anchor?: string) {
    const size = this.data.groupPageSize || 1,
      groups = this.data.groups;
    const total = Math.max(1, Math.ceil(groups.length / size));
    const i = anchor ? groups.findIndex((g) => g.dateKey === anchor) : -1;
    const page = Math.max(0, Math.min(total - 1, i >= 0 ? Math.floor(i / size) : this.data.groupPage));
    const visible = groups.slice(page * size, (page + 1) * size);
    this.setData({ groupPage: page, groupPages: total, visibleGroups: visible });
    if (lanImagesEnabled?.()) {
      const epoch = this._epoch;
      void Promise.all(visible.map(async group => ({
        ...group,
        coverWork: { ...group.coverWork,
          thumbnailUrl: await imagePath(group.coverWork.thumbnailUrl, group.coverWork.id + ':thumbnailUrl') },
      }))).then(result => {
        if (epoch === this._epoch && page === this.data.groupPage) this.setData({ visibleGroups: result });
      });
    }
  },
  previousGroupPage() {
    if (this.data.groupPage > 0) {
      this._anchorDate = '';
      this.setData({ groupPage: this.data.groupPage - 1 });
      this.paginate();
      this.remember();
    }
  },
  nextGroupPage() {
    if (this.data.groupPage + 1 < this.data.groupPages) {
      this._anchorDate = '';
      this.setData({ groupPage: this.data.groupPage + 1 });
      this.paginate();
      this.remember();
    }
  },
  onHide() {
    unwatchViewport(this);
    this._epoch++;
    this.remember();
  },
  onUnload() {
    unwatchViewport(this);
    this._epoch++;
  },
  remember(anchor?: string) {
    if (anchor) this._anchorDate = anchor;
    else this._anchorDate = this.data.visibleGroups[0]?.dateKey || '';
    wx.setStorageSync('libraryView', {
      month: this.data.month,
      timeZone: this.data.timeZone,
      groupPage: this.data.groupPage,
      anchorDate: this._anchorDate,
    });
  },
  open(e: any) {
    const date = e.currentTarget.dataset.date;
    this.remember(date);
    wx.navigateTo({
      url: '/pages/album/index?date=' + date + '&timeZone=' + encodeURIComponent(this.data.timeZone),
    });
  },
  monthChange(e: any) {
    const month = e.detail.value;
    this._anchorDate = '';
    this.setData({
      month,
      monthLabel: month.replace('-', '年') + '月',
      groupPage: 0,
      groups: [],
      visibleGroups: [],
    });
    this.remember();
    void this.load();
  },
  create() {
    wx.switchTab({ url: '/pages/inspiration/index' });
  },
  resume() {
    wx.navigateTo({ url: '/pages/generating/index?jobId=' + (this.data.activeJobId || this.data.failedJobId) });
  },
  async chooseZone(e: any) {
    const i = Number(e.detail.value),
      tz = TIME_ZONES[i];
    savePreferences({ timeZone: tz, autoTimeZone: false });
    let month = currentMonth(tz);
    if (!month) {
      try {
        month = (
          await request(
            '/api/v1/calendar?timeZone=' + encodeURIComponent(tz),
            'GET',
            undefined,
            undefined,
            false,
          )
        ).month;
      } catch (e) {
        this.setData({ error: (e as Error).message });
        return;
      }
    }
    this._anchorDate = '';
    this.setData({
      zoneIndex: i,
      timeZone: tz,
      zoneRequired: false,
      month,
      monthLabel: month.replace('-', '年') + '月',
      groupPage: 0,
    });
    void this.load();
  },
});
