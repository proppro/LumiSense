import { viewport, watchViewport, unwatchViewport } from '../../stores/state';
import { request, ApiClientError, imagePath, lanImagesEnabled } from '../../services/client';
import { exportImage } from '../../services/export';
import { preferences, toast, privacyHandlers } from '../../stores/state';
import type { WorkDto, AlbumResponse, GroupResponse } from '../../../../../packages/contracts/src/index';
// A visible work keeps the same slot, so a card keeps its element (and its loaded
// picture) while it moves from under the stack to the front and back again.
type Card = {
  key: string;
  i: number;
  url: string;
  title: string;
  ready: boolean;
  // front: the card being shown. under: a neighbour waiting under it. gone: a card that left the
  // neighbourhood and is still landing under the stack. hidden: every other work, an empty card.
  role: 'front' | 'under' | 'gone' | 'hidden';
  // Which neighbour an under card is; with only two works the other one is both.
  side: '' | 'next' | 'prev' | 'both';
  // A card that was just turned away: flying out to the side, then landing under the stack.
  fly: '' | 'out-left' | 'out-right' | 'land';
};
// How long a turned card flies out to the side, and then how long it takes to tuck in under.
const INITIAL_SLOTS = 6,
  OUT_MS = 300,
  LAND_MS = 450;
Page({
  ...privacyHandlers,
  data: {
    ...viewport(false),
    date: '',
    timeZone: '',
    dateLabel: '',
    weekdayLabel: '',
    active: null as WorkDto | null,
    index: 0,
    total: 0,
    loading: true,
    error: '',
    busy: false,
    nextCursor: '',
    reduceMotion: false,
    dateSheet: false,
    month: '',
    availableDates: [] as any[],
    visibleDates: [] as any[],
    datePage: 0,
    datePages: 1,
    datesLoading: false,
    datesError: '',
    cardDate: '',
    paging: false,
    imageFailed: false,
    // Card deck: the front card follows the finger while the neighbour it would turn to (peek)
    // lifts out from under it with its real picture, so a swipe never reveals an empty card.
    cards: [] as Card[],
    peek: 'next' as 'next' | 'prev',
    deckX: 0,
    deckRotate: 0,
    backLift: 0,
    dragging: false,
    // The deck turned onto a work whose page is still being fetched.
    waiting: false,
    preloadUrls: [] as string[],
    privacyRequested: false,
  },
  // Only the active work and nearby images are needed by WXML.
  _works: [] as WorkDto[],
  _epoch: 0,
  _failed: {} as Record<string, boolean>,
  _localImages: {} as Record<string, string>,
  _localPending: new Set<string>(),
  _flights: new Map<number, { dir: 'left' | 'right'; at: number }>(),
  _flightTimer: 0 as any,
  _touch: null as { x: number; y: number; t: number } | null,
  // The newest drag position still waiting to be drawn, and whether a drag frame is being drawn.
  _drag: null as Record<string, any> | null,
  _dragBusy: false,
  _pageRequest: null as { epoch: number; promise: Promise<void> } | null,
  _datesEpoch: 0,
  onLoad(q: any) {
    this._flights = new Map();
    this.setData({
      date: q.date || '',
      timeZone: decodeURIComponent(q.timeZone || ''),
      month: (q.date || '').slice(0, 7),
      reduceMotion: preferences().reduceMotion,
    });
  },
  onShow() {
    watchViewport(this, false);
    this.setData({ reduceMotion: preferences().reduceMotion });
    void this.load(this.data.active?.id);
  },
  onHide() {
    unwatchViewport(this);
    this.declinePrivacy();
    this._epoch++;
    this._datesEpoch++;
    this._pageRequest = null;
    this.touchCancel();
    this.land();
    this.setData({ dateSheet: false, datesLoading: false, waiting: false });
  },
  onUnload() {
    unwatchViewport(this);
    this.declinePrivacy();
    this._epoch++;
    this._datesEpoch++;
    this._pageRequest = null;
    clearTimeout(this._flightTimer);
    this._flights = new Map();
  },
  async load(keepId?: string) {
    if (typeof keepId !== 'string') keepId = undefined;
    const epoch = ++this._epoch;
    this._pageRequest = null;
    this._touch = null;
    this._drag = null;
    this._failed = {};
    this._localImages = {};
    this._localPending = new Set();
    clearTimeout(this._flightTimer);
    this._flights = new Map();
    this.setData({
      loading: true,
      error: '',
      imageFailed: false,
      paging: false,
      waiting: false,
      deckX: 0,
      deckRotate: 0,
      backLift: 0,
      dragging: false,
    });
    try {
      const data = await request<AlbumResponse>(
        `/api/v1/works?date=${this.data.date}&timeZone=${encodeURIComponent(this.data.timeZone)}`,
      );
      if (epoch !== this._epoch) return;
      this._works = data.works.slice();
      this.setData({
        cards: [],
        total: data.total,
        nextCursor: data.nextCursor || '',
        dateLabel: data.dateLabel,
        weekdayLabel: data.weekdayLabel,
        cardDate: this.data.date.replace(/-/g, '.'),
      });
      this.show(0);
      if (keepId) {
        let i = this._works.findIndex((w) => w.id === keepId);
        const visited = new Set<string>();
        while (i < 0 && this.data.nextCursor) {
          const cursor = this.data.nextCursor,
            count = this._works.length;
          if (visited.has(cursor)) throw new ApiClientError('PAGING_STALLED', '卡册暂未整理完成，请重试');
          visited.add(cursor);
          await this.loadMore();
          if (epoch !== this._epoch) return;
          const offset = this._works.slice(count).findIndex((w) => w.id === keepId);
          if (offset >= 0) i = count + offset;
          if (i < 0 && this.data.nextCursor === cursor && this._works.length === count)
            throw new ApiClientError('PAGING_STALLED', '卡册暂未整理完成，请重试');
        }
        if (i >= 0) this.activate(i);
      }
    } catch (e) {
      if (epoch === this._epoch) this.setData({ error: (e as Error).message });
    } finally {
      if (epoch === this._epoch) this.setData({ loading: false });
    }
  },
  loadMore(): Promise<void> {
    if (this._pageRequest?.epoch === this._epoch) return this._pageRequest.promise;
    if (!this.data.nextCursor) return Promise.resolve();
    const epoch = this._epoch,
      cursor = this.data.nextCursor;
    const pending = { epoch, promise: null as unknown as Promise<void> };
    this._pageRequest = pending;
    this.setData({ paging: true });
    pending.promise = (async () => {
      try {
        const data = await request<AlbumResponse>(
          `/api/v1/works?date=${this.data.date}&timeZone=${encodeURIComponent(this.data.timeZone)}&cursor=${encodeURIComponent(cursor)}`,
        );
        if (epoch === this._epoch) {
          this._works.push(...data.works);
          this.setData({ nextCursor: data.nextCursor || '' });
          // A card that was waiting for this page gets its picture in place.
          if (this.data.cards.some((c) => c.role !== 'hidden' && !c.ready && c.i < this._works.length))
            this.deal();
        }
      } catch (e) {
        if (epoch !== this._epoch) return;
        if (e instanceof ApiClientError && e.code === 'LIBRARY_CHANGED') {
          toast(new Error('作品库已更新，正在重新整理'));
          void this.load(this.data.active?.id);
        } else throw e;
      } finally {
        if (this._pageRequest === pending) {
          this._pageRequest = null;
          if (epoch === this._epoch) this.setData({ paging: false });
        }
      }
    })();
    return pending.promise;
  },
  // Lays the deck out around the front work: both neighbours wait under it with their pictures,
  // and cards that were just turned away keep flying until they have tucked in under the stack.
  // Moving a keyed node cuts its flight short. Recycle only slots whose works are no
  // longer visible or flying. Grow for overlapping fast turns, never reorder live slots.
  cardsFor(front: number): Card[] {
    const n = this.data.total,
      now = Date.now();
    const at = new Map<number, Pick<Card, 'role' | 'side' | 'fly'>>([[front, { role: 'front', side: '', fly: '' }]]);
    if (n === 2) at.set(this.step(1, front), { role: 'under', side: 'both', fly: '' });
    else if (n > 2) {
      at.set(this.step(1, front), { role: 'under', side: 'next', fly: '' });
      at.set(this.step(-1, front), { role: 'under', side: 'prev', fly: '' });
    }
    this._flights.forEach((f, i) => {
      const age = now - f.at,
        card = at.get(i);
      // Turned back to the front, or finished landing: it is an ordinary card again.
      if (card?.role === 'front' || age >= OUT_MS + LAND_MS || i >= n) return this._flights.delete(i);
      const fly = age < OUT_MS ? (f.dir === 'left' ? 'out-left' : 'out-right') : 'land';
      at.set(i, { role: card?.role || 'gone', side: card?.side || '', fly });
    });
    if (!n) return [];
    const previous = this.data.cards;
    const size = Math.min(n, Math.max(INITIAL_SLOTS, previous.length, at.size));
    const remaining = new Set(at.keys());
    const slots = Array.from({ length: size }, (_, slot) => {
      if (n <= INITIAL_SLOTS) return slot;
      const i = previous[slot]?.i;
      return i !== undefined && remaining.delete(i) ? i : undefined;
    });
    const incoming = remaining.values();
    return slots.map((kept, slot): Card => {
      const i = kept ?? incoming.next().value ?? -1;
      const place = at.get(i);
      const key = 'w' + slot;
      if (!place)
        return { key, i, url: '', title: '', ready: false, role: 'hidden', side: '', fly: '' };
      const w = this._works[i];
      return { key, i, url: w ? this.cardUrl(w) : '', title: w?.styleName || '', ready: !!w, ...place };
    });
  },
  cardUrl(work: WorkDto) {
    return lanImagesEnabled?.() ? this._localImages[work.id] || '' : work.compositeUrl;
  },
  warmCards() {
    if (!lanImagesEnabled?.()) return;
    const epoch = this._epoch;
    const front = this.data.index;
    const nearby = new Set([front, this.step(1, front), this.step(-1, front)]);
    for (const index of nearby) {
      const work = this._works[index];
      if (!work || this._localImages[work.id] || this._localPending.has(work.id)) continue;
      this._localPending.add(work.id);
      void imagePath(work.compositeUrl, work.id + ':compositeUrl').then(path => {
        if (epoch !== this._epoch) return;
        this._localPending.delete(work.id);
        this._localImages[work.id] = path;
        this.setData({ cards: this.cardsFor(this.data.index) });
      });
    }
  },
  deal() {
    this.setData({ cards: this.cardsFor(this.data.index) });
    this.warmCards();
    this.planFlights();
  },
  // Wakes up when the next turned card changes from flying out to landing, or has landed.
  planFlights() {
    clearTimeout(this._flightTimer);
    const now = Date.now();
    let wake = Infinity;
    this._flights.forEach((f) => {
      const age = now - f.at;
      wake = Math.min(wake, age < OUT_MS ? OUT_MS - age : OUT_MS + LAND_MS - age);
    });
    if (wake < Infinity) this._flightTimer = setTimeout(() => this.deal(), Math.max(16, wake));
  },
  // Ends every flight at once (the page is going away); the cards settle without animating.
  land() {
    clearTimeout(this._flightTimer);
    if (!this._flights.size) return;
    this._flights = new Map();
    if (this.data.cards.length) this.deal();
  },
  // Shows work i at the front without turning the deck.
  show(i: number) {
    const work = this._works[i];
    this.setData({
      index: i,
      active: work || (this.data.total ? this.data.active : null),
      waiting: this.data.total > 0 && !work,
      imageFailed: !!(work && this._failed[this.cardUrl(work)]),
      deckX: 0,
      deckRotate: 0,
      backLift: 0,
      dragging: false,
      peek: 'next',
      cards: this.cardsFor(i),
      // Warm the pictures two cards away, so they are ready by the time they slide under the deck.
      preloadUrls: Array.from(
        new Set(
          [this.step(2, i), this.step(-2, i)]
            .filter(() => this.data.total > 3)
            .map((n) => !lanImagesEnabled?.() ? this._works[n]?.compositeUrl : undefined)
            .filter((u): u is string => !!u),
        ),
      ),
    });
    this.warmCards();
    this.planFlights();
  },
  activate(i: number) {
    this.show(i);
    if (i >= this._works.length - 3 && this.data.nextCursor) void this.loadMore().catch(toast);
  },
  // Turns the deck to work i: the front card flies out towards `dir` and tucks in under the stack
  // while the card that was waiting under it, picture already loaded, rises to the front.
  turn(i: number, dir: 'left' | 'right') {
    const from = this.data.index;
    if (from !== i && !this.data.reduceMotion) this._flights.set(from, { dir, at: Date.now() });
    this.activate(i);
  },
  // The deck loops: stepping past either end wraps around to the other one.
  step(dir: number, from?: number) {
    const n = this.data.total,
      f = from ?? this.data.index;
    return n < 2 ? f : (((f + dir) % n) + n) % n;
  },
  // Makes sure card i has been fetched, paging forward if the wrap reaches unloaded cards.
  async ensure(i: number) {
    const epoch = this._epoch;
    while (epoch === this._epoch && i >= this._works.length && this.data.nextCursor) {
      const count = this._works.length;
      await this.loadMore();
      if (this._works.length === count) break;
    }
    return epoch === this._epoch && i < this._works.length;
  },
  // Turns one card forwards (1) or backwards (-1). A card whose page is not fetched yet turns
  // anyway and shows its placeholder until the page arrives; if it cannot be fetched, the work
  // that was showing comes back to the front.
  async go(dir: 1 | -1) {
    if (this.data.total < 2 || this.data.waiting) return;
    const from = this.data.index,
      target = this.step(dir),
      epoch = this._epoch;
    this.turn(target, dir > 0 ? 'left' : 'right');
    if (!this.data.waiting) return;
    const ready = await this.ensure(target).catch((e) => {
      toast(e);
      return false;
    });
    if (epoch !== this._epoch || this.data.index !== target) return;
    this.activate(ready ? target : from);
  },
  async previous() {
    await this.go(-1);
  },
  async next() {
    await this.go(1);
  },
  touchStart(e: any) {
    if (this.data.total < 2 || this.data.busy || this.data.waiting || e.touches?.length !== 1) return;
    const t = e.touches[0];
    this._touch = { x: t.clientX, y: t.clientY, t: Date.now() };
    this._drag = null;
    this._dragBusy = false;
    this.setData({ dragging: !this.data.reduceMotion });
  },
  touchMove(e: any) {
    if (!this._touch || this.data.reduceMotion || !e.touches?.length) return;
    const t = e.touches[0],
      dx = t.clientX - this._touch.x,
      dy = t.clientY - this._touch.y;
    if (Math.abs(dx) > Math.abs(dy) * 1.2) {
      // Follows the finger 1:1, then gives way gently past 120px instead of stopping dead.
      const far = Math.abs(dx),
        x = Math.sign(dx) * (far <= 120 ? far : 120 + (far - 120) * 0.4);
      // Lift the card the swipe would turn to: the next one going left, the previous one going right.
      this.drag({
        deckX: x,
        deckRotate: Math.max(-4, Math.min(4, x / 40)),
        backLift: Math.min(1, Math.abs(x) / 120),
        peek: x > 0 ? 'prev' : x < 0 ? 'next' : this.data.peek,
      });
    }
  },
  // Sends the newest drag position once the previous one has been drawn, so a fast swipe never
  // queues stale frames behind the finger.
  drag(patch: Record<string, any>) {
    this._drag = patch;
    if (this._dragBusy) return;
    this._dragBusy = true;
    const flush = () => {
      const next = this._drag;
      this._drag = null;
      if (next) this.setData(next, flush);
      else this._dragBusy = false;
    };
    flush();
  },
  async touchEnd(e: any) {
    if (!this._touch) return;
    this._drag = null;
    if (!e.changedTouches?.length) {
      this.touchCancel();
      return;
    }
    const dx = e.changedTouches[0].clientX - this._touch.x,
      dy = e.changedTouches[0].clientY - this._touch.y,
      fast = Math.abs(dx) >= 20 && Math.abs(dx) / Math.max(1, Date.now() - this._touch.t) > 0.6;
    this._touch = null;
    const flick = Math.abs(dx) >= Math.abs(dy) * 1.2 && (Math.abs(dx) >= 50 || fast);
    if (!flick || this.data.total < 2 || this.data.waiting) {
      this.setData({ deckX: 0, deckRotate: 0, backLift: 0, dragging: false });
      return;
    }
    await this.go(dx < 0 ? 1 : -1);
  },
  touchCancel() {
    this._touch = null;
    this._drag = null;
    this.setData({ deckX: 0, deckRotate: 0, backLift: 0, dragging: false });
  },
  async save() {
    await this.export('save');
  },
  async share() {
    await this.export('share');
  },
  async export(action: 'save' | 'share') {
    if (this.data.busy || this.data.waiting || !this.data.active) return;
    const id = this.data.active.id;
    this.setData({ busy: true });
    try {
      await exportImage(id, 'painting', action);
    } catch (e) {
      toast(e);
    } finally {
      this.setData({ busy: false });
    }
  },
  async openDate() {
    this.setData({ dateSheet: true });
    await this.loadDates();
  },
  closeDate() {
    this._datesEpoch++;
    this.setData({ dateSheet: false, datesLoading: false });
  },
  noop() {},
  viewportChanged() {
    this.paginateDates();
  },
  paginateDates(anchor?: string) {
    anchor = anchor ?? this.data.visibleDates[0]?.dateKey;
    const size = this.data.datePageSize || 6,
      count = Math.max(1, Math.ceil(this.data.availableDates.length / size));
    const i = anchor ? this.data.availableDates.findIndex((date) => date.dateKey === anchor) : -1;
    const page = Math.max(0, Math.min(count - 1, i >= 0 ? Math.floor(i / size) : this.data.datePage));
    this.setData({
      datePage: page,
      datePages: count,
      visibleDates: this.data.availableDates.slice(page * size, (page + 1) * size),
    });
  },
  previousDatePage() {
    if (this.data.datePage > 0) {
      this.setData({ datePage: this.data.datePage - 1 });
      this.paginateDates('');
    }
  },
  nextDatePage() {
    if (this.data.datePage + 1 < this.data.datePages) {
      this.setData({ datePage: this.data.datePage + 1 });
      this.paginateDates('');
    }
  },
  async loadDates() {
    const epoch = ++this._datesEpoch,
      month = this.data.month,
      tz = this.data.timeZone;
    this.setData({
      datesLoading: true,
      datesError: '',
      availableDates: [],
      visibleDates: [],
      datePage: 0,
      datePages: 1,
    });
    try {
      const r = await request<GroupResponse>(
        `/api/v1/works/groups?month=${month}&timeZone=${encodeURIComponent(tz)}`,
      );
      if (epoch === this._datesEpoch && month === this.data.month && tz === this.data.timeZone) {
        this.setData({ availableDates: r.groups });
        this.paginateDates();
      }
    } catch (e) {
      if (epoch === this._datesEpoch) this.setData({ datesError: (e as Error).message });
    } finally {
      if (epoch === this._datesEpoch) this.setData({ datesLoading: false });
    }
  },
  monthChange(e: any) {
    this.setData({ month: e.detail.value });
    void this.loadDates();
  },
  selectDate(e: any) {
    const date = e.currentTarget.dataset.date;
    if (this.data.datesLoading || !this.data.availableDates.some((d) => d.dateKey === date)) return;
    this.closeDate();
    this.setData({ date });
    void this.load();
  },
  detail() {
    if (this.data.active) wx.navigateTo({ url: '/pages/result/index?workId=' + this.data.active.id });
  },
  reloadImage() {
    void this.load(this.data.active?.id);
  },
  imageError(e: any) {
    const url = e?.currentTarget?.dataset?.url || this.data.active?.compositeUrl;
    if (!url) return;
    this._failed = { ...this._failed, [url]: true };
    if (this.data.active && url === this.cardUrl(this.data.active) && !this.data.waiting) this.setData({ imageFailed: true });
  },
});
