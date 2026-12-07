import type { StyleId } from '../../../../packages/contracts/src/index';
export { viewport, watchViewport, unwatchViewport } from '../services/viewport';
export interface Preferences {
  reduceMotion: boolean;
  timeZone: string;
  autoTimeZone: boolean;
  photoConsent: boolean;
}
export interface Draft {
  styleId: StyleId;
  sourceAssetId?: string;
  previewUrl?: string;
  activeJobId?: string;
}
export function preferences(): Preferences {
  const saved = wx.getStorageSync('preferences') as Partial<Preferences>;
  return { timeZone: '', autoTimeZone: true, photoConsent: false, reduceMotion: false, ...saved };
}
export function savePreferences(p: Partial<Preferences>) {
  wx.setStorageSync('preferences', { ...preferences(), ...p });
}
export function draft(): Draft {
  const saved = wx.getStorageSync('draft') as Partial<Draft>;
  return { styleId: 'watercolor', ...saved };
}
export function saveDraft(p: Partial<Draft>) {
  const previous = draft();
  wx.setStorageSync('draft', {
    ...previous,
    ...('sourceAssetId' in p && p.sourceAssetId !== previous.sourceAssetId ? { previewUrl: undefined } : {}),
    ...p,
  });
}
export function newKey() {
  return (
    'lumi_' +
    Date.now().toString(36) +
    '_' +
    Math.random().toString(36).slice(2) +
    Math.random().toString(36).slice(2)
  );
}
export function timeZone() {
  const p = preferences();
  if (!p.autoTimeZone && p.timeZone) return p.timeZone;
  try {
    const z = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (z) return z;
  } catch {}
  return p.timeZone || '';
}
export function currentMonth(tz: string) {
  if (!tz) return '';
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
    }).formatToParts(new Date());
    return `${parts.find((x) => x.type === 'year')!.value}-${parts.find((x) => x.type === 'month')!.value}`;
  } catch {
    return '';
  }
}
export const TIME_ZONES = [
  'Asia/Shanghai',
  'Asia/Tokyo',
  'Asia/Singapore',
  'Europe/London',
  'Europe/Paris',
  'America/New_York',
  'America/Los_Angeles',
  'Australia/Sydney',
  'Pacific/Auckland',
  'UTC',
];
export function backTo(tab = 'inspiration') {
  if (getCurrentPages().length > 1) wx.navigateBack();
  else wx.switchTab({ url: `/pages/${tab}/index` });
}
// Purchases live in the profile tab; a flag asks it to open the package sheet.
export function openPurchase() {
  wx.setStorageSync('openPurchase', true);
  wx.switchTab({ url: '/pages/profile/index' });
}
export function formatRetryAt(value: unknown) {
  const retry = typeof value === 'string' ? new Date(value) : null;
  return retry && Number.isFinite(retry.getTime()) ? retry.toLocaleString() : '';
}
export function askToBuyCredits(message?: string, details?: Record<string, unknown>) {
  const enabled = details?.purchaseEnabled !== false;
  const retryAt = formatRetryAt(details?.retryAt);
  const content = message || '今日免费次数已用完，购买次数后即可继续创作。';

  wx.showModal({
    title: '生成次数不足',
    content: retryAt && !enabled ? content + '。下次刷新 ' + retryAt : content,
    confirmText: enabled ? '去购买' : '知道了',
    showCancel: enabled,
    cancelText: '稍后',
    success: (r) => {
      if (enabled && r.confirm) openPurchase();
    },
  });
}
export function toast(e: any) {
  const retryAt = formatRetryAt(e?.details?.retryAt);
  if (retryAt) {
    wx.showModal({ title: '请稍后再试', content: (e?.message || '操作暂不可用') + '。可再试时间 ' + retryAt, showCancel: false });
    return;
  }
  wx.showToast({ title: e?.message || '操作未完成，请重试', icon: 'none', duration: 2500 });
}
// Every page that invokes a privacy API must offer a visible way to settle it.
export const privacyHandlers = {
  agreePrivacy(this: any) {
    const callbacks = this._privacyResolvers || [];
    this._privacyResolvers = [];
    this.setData({ privacyRequested: false });
    callbacks.forEach((resolve: any) => resolve({ event: 'agree', buttonId: 'privacy-agree' }));
  },
  declinePrivacy(this: any) {
    const callbacks = this._privacyResolvers || [];
    this._privacyResolvers = [];
    this.setData({ privacyRequested: false });
    callbacks.forEach((resolve: any) => resolve({ event: 'disagree' }));
  },
};
