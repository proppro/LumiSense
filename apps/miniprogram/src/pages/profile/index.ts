import { viewport, watchViewport, unwatchViewport } from '../../stores/state';
import { request, ApiClientError, wait } from '../../services/client';
import { preferences, newKey, toast } from '../../stores/state';
import {
  CREDIT_PACKAGES,
  type AccountDto,
  type CreateOrderResponse,
  type CreditCatalogDto,
  type CreditPackage,
  type LedgerEntryDto,
  type OrderStatusResponse,
  type PaymentProvider,
  type WechatPaymentParams,
} from '../../../../../packages/contracts/src/index';

type Sheet = '' | 'purchase' | 'paid' | 'ledger';
interface PackageCard {
  id: string;
  name: string;
  tag: string;
  total: number;
  price: string;
  priceFen: number;
  bonusText: string;
  bonusClass: string;
  unitText: string;
}

const yuan = (fen: number) => (fen % 100 ? (fen / 100).toFixed(2) : String(fen / 100));
const pad = (n: number) => String(n).padStart(2, '0');

function packageCards(list: CreditPackage[]): PackageCard[] {
  return list.map((p) => {
    const total = p.credits + p.bonus;
    return {
      id: p.id,
      name: p.name,
      tag: p.tag,
      total,
      price: yuan(p.priceFen),
      priceFen: p.priceFen,
      bonusText: p.bonus ? `含赠送 ${p.bonus} 次` : '基础次数',
      bonusClass: p.bonus ? 'bonus' : '',
      unitText: `约 ¥${(p.priceFen / 100 / Math.max(1, total)).toFixed(2)}/次`,
    };
  });
}

function payCopy(provider: PaymentProvider, enabled: boolean, card?: PackageCard) {
  if (!enabled || !card)
    return { payReady: false, payLabel: '支付暂未开通', payNote: '商户配置完成后即可购买' };
  if (provider === 'mock')
    return { payReady: true, payLabel: `模拟支付 ¥${card.price}`, payNote: '开发环境 · 不会产生真实扣款' };
  return { payReady: true, payLabel: `微信支付 ¥${card.price}`, payNote: '支付由微信支付安全处理' };
}

function accountCopy(a: AccountDto) {
  const since = new Date(a.memberSince).getTime();
  const days = Number.isFinite(since) ? Math.max(1, Math.floor((Date.now() - since) / 86400000) + 1) : 1;
  return {
    accountReady: true,
    accountError: '',
    unlimited: !a.creditsEnabled,
    amountText: a.creditsEnabled ? String(a.balance + a.freeRemaining) : '不限',
    paidText: `已购 ${a.balance}`,
    freeText: `今日免费 ${a.freeRemaining}/${a.freeDaily}`,
    showFree: a.freeDaily > 0,
    metaText: `已创作 ${a.worksCount} 件 · 加入第 ${days} 天`,
    joinText: `加入映感第 ${days} 天`,
    worksText: String(a.worksCount),
    generatedText: String(a.totalGenerated),
  };
}

const LEDGER_LOOK: Record<string, { icon: string; tone: string }> = {
  purchase: { icon: 'plus', tone: 'tone-in' },
  grant: { icon: 'gift', tone: 'tone-in' },
  free: { icon: 'gift', tone: 'tone-free' },
  generation: { icon: 'sparkles', tone: 'tone-use' },
  refund: { icon: 'refresh', tone: 'tone-use' },
};
function when(iso: string) {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  const time = pad(d.getHours()) + ':' + pad(d.getMinutes());
  return d.toDateString() === new Date().toDateString()
    ? '今天 ' + time
    : `${d.getMonth() + 1}月${d.getDate()}日 ${time}`;
}
function ledgerRows(entries: LedgerEntryDto[]) {
  return entries.map((e) => {
    const look = LEDGER_LOOK[e.kind] || LEDGER_LOOK.generation;
    return {
      id: e.id,
      label: e.label,
      time: when(e.createdAt),
      icon: look.icon,
      tone: look.tone,
      deltaText: e.delta > 0 ? '+' + e.delta : e.delta < 0 ? '−' + Math.abs(e.delta) : '免费',
    };
  });
}

function requestPayment(p: WechatPaymentParams) {
  return new Promise<void>((resolve, reject) =>
    wx.requestPayment({
      timeStamp: p.timeStamp,
      nonceStr: p.nonceStr,
      package: p.package,
      signType: p.signType,
      paySign: p.paySign,
      success: () => resolve(),
      fail: (e: any) =>
        reject(
          /cancel/.test(e?.errMsg || '')
            ? new ApiClientError('PAYMENT_CANCELLED', '已取消支付')
            : new ApiClientError('PAYMENT_FAILED', '支付未完成，请重试'),
        ),
    }),
  );
}

const initialCards = packageCards(CREDIT_PACKAGES);

Page({
  data: {
    ...viewport(true),
    reduceMotion: false,
    sheet: '' as Sheet,
    loading: true,
    accountReady: false,
    accountError: '',
    unlimited: false,
    amountText: '—',
    paidText: '已购 0',
    freeText: '今日免费 0/0',
    showFree: true,
    metaText: '每一次创作，都会收在这里',
    joinText: '每一次创作，都会收在这里',
    worksText: '—',
    generatedText: '—',
    roomy: false,
    packages: initialCards,
    selectedId: 'popular',
    provider: 'none' as PaymentProvider,
    purchaseEnabled: false,
    ...payCopy('none', false),
    paying: false,
    paidCredits: 0,
    ledger: [] as ReturnType<typeof ledgerRows>,
    ledgerLoading: false,
    ledgerError: '',
  },
  _epoch: 0,
  _ledgerEpoch: 0,
  _orderKeys: {} as Record<string, string>,
  onShow() {
    watchViewport(this, true);
    this.getTabBar?.()?.setData({ selected: 2, hidden: !!this.data.sheet });
    this.setData({ reduceMotion: preferences().reduceMotion });
    if (wx.getStorageSync('openPurchase')) {
      wx.removeStorageSync('openPurchase');
      this.openPurchase();
    }
    void this.load();
  },
  onHide() {
    unwatchViewport(this);
    // The WeChat Pay sheet can hide the page; keep an in-flight purchase intact.
    if (!this.data.paying) this.setSheet({ sheet: '' });
  },
  onUnload() {
    unwatchViewport(this);
    this._epoch++;
  },
  async load() {
    const epoch = ++this._epoch;
    this.setData({ loading: true });
    const [catalog, account] = await Promise.all([
      request<CreditCatalogDto>('/api/v1/credits/packages', 'GET', undefined, undefined, false).catch(
        () => null,
      ),
      request<AccountDto>('/api/v1/account').catch((e: any) => e as Error),
    ]);
    if (epoch !== this._epoch) return;
    if (catalog && Array.isArray(catalog.packages) && catalog.packages.length) {
      const packages = packageCards(catalog.packages);
      const selectedId = packages.some((p) => p.id === this.data.selectedId)
        ? this.data.selectedId
        : packages[0].id;
      this.setData({
        packages,
        selectedId,
        provider: catalog.paymentProvider,
        purchaseEnabled: catalog.purchaseEnabled,
        ...payCopy(
          catalog.paymentProvider,
          catalog.purchaseEnabled,
          packages.find((p) => p.id === selectedId),
        ),
      });
    }
    if (account && !(account instanceof Error) && typeof account.balance === 'number')
      this.setData({ loading: false, ...accountCopy(account) });
    else
      this.setData({
        loading: false,
        accountReady: false,
        amountText: '—',
        accountError: '暂未连接服务 · 轻点重试',
      });
  },
  viewportChanged() {
    // Tall screens have room for the creation summary tiles.
    this.setData({ roomy: !this.data.compact && this.data.viewHeight >= 600 });
  },
  openWorks() {
    wx.switchTab({ url: '/pages/works/index' });
  },
  cardAction() {
    if (this.data.unlimited) this.goCreate();
    else this.openPurchase();
  },
  openPurchase() {
    this.setSheet({ sheet: 'purchase' });
  },
  selectPackage(e: any) {
    const id = String(e.currentTarget.dataset.id || '');
    const card = this.data.packages.find((p) => p.id === id);
    if (!card || this.data.paying) return;
    this.setData({ selectedId: id, ...payCopy(this.data.provider, this.data.purchaseEnabled, card) });
  },
  async pay() {
    const card = this.data.packages.find((p) => p.id === this.data.selectedId);
    if (!card || this.data.paying || !this.data.payReady) return;
    this.setData({ paying: true });
    try {
      // One idempotency key per package keeps retries on the same pending order.
      const key = this._orderKeys[card.id] || (this._orderKeys[card.id] = newKey());
      const created = await request<CreateOrderResponse>(
        '/api/v1/credits/orders',
        'POST',
        { packageId: card.id },
        key,
      );
      if (created.order.status === 'closed') {
        delete this._orderKeys[card.id];
        throw new ApiClientError('ORDER_CLOSED', '订单已关闭，请重新购买');
      }
      if (created.order.status === 'pending') {
        if (created.payment) await requestPayment(created.payment);
        else if (created.order.provider === 'mock')
          await request(`/api/v1/credits/orders/${created.order.id}/mock-pay`, 'POST', {});
        else throw new ApiClientError('PAYMENT_UNAVAILABLE', '购买暂未开放');
      }
      const status = await this.confirm(created.order.id);
      if (status.order.status === 'paid') {
        delete this._orderKeys[card.id];
        this.setSheet({ sheet: 'paid', paidCredits: status.order.credits, ...accountCopy(status.account) });
      } else {
        this.setSheet({ sheet: '' });
        wx.showToast({ title: '支付结果确认中，稍后可在使用记录查看', icon: 'none', duration: 3000 });
      }
    } catch (e: any) {
      if (e?.code === 'PAYMENT_CANCELLED') wx.showToast({ title: '已取消支付', icon: 'none' });
      else toast(e);
    } finally {
      this.setData({ paying: false });
    }
  },
  async confirm(orderId: string) {
    let last = await request<OrderStatusResponse>(`/api/v1/credits/orders/${orderId}`);
    for (let i = 0; i < 4 && last.order.status === 'pending'; i++) {
      await wait(1200);
      last = await request<OrderStatusResponse>(`/api/v1/credits/orders/${orderId}`);
    }
    return last;
  },
  async openLedger() {
    const epoch = ++this._ledgerEpoch;
    this.setSheet({ sheet: 'ledger', ledgerLoading: true, ledgerError: '' });
    try {
      const r = await request<{ entries: LedgerEntryDto[] }>('/api/v1/credits/ledger');
      if (epoch === this._ledgerEpoch) this.setData({ ledger: ledgerRows(r?.entries || []), ledgerLoading: false });
    } catch (e: any) {
      if (epoch === this._ledgerEpoch)
        this.setData({ ledgerLoading: false, ledgerError: e?.message || '记录暂未打开，请重试' });
    }
  },
  openPrivacy() {
    if (wx.openPrivacyContract) wx.openPrivacyContract({ fail: () => toast({ message: '隐私指引暂未打开' }) });
    else toast({ message: '请升级微信后查看隐私指引' });
  },
  goCreate() {
    this.setSheet({ sheet: '' });
    wx.switchTab({ url: '/pages/inspiration/index' });
  },
  closeSheet() {
    if (this.data.paying) return;
    this._ledgerEpoch++;
    this.setSheet({ sheet: '' });
  },
  noop() {},
  setSheet(patch: Record<string, any>) {
    this.setData(patch);
    // The floating tab bar sits above page layers in WeChat, so hide it while a sheet is open.
    this.getTabBar?.()?.setData({ hidden: !!patch.sheet });
  },
  onShareAppMessage() {
    return { title: '映感 · 把喜欢，变成作品', path: '/pages/cover/index' };
  },
});
