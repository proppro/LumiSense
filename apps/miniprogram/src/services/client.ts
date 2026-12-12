import { newKey } from '../stores/state';
export const API_BASE = __API_BASE__;
export class ApiClientError extends Error {
  constructor(
    public code: string,
    message: string,
    public details?: any,
  ) {
    super(message);
  }
}
let loginPending: Promise<string> | undefined;
let warnedLoopback = false;
function raw(
  path: string,
  method: WechatMiniprogram.RequestOption['method'] = 'GET',
  data?: any,
  header: Record<string, string> = {},
): Promise<any> {
  if (!warnedLoopback && /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/i.test(API_BASE) && onRealDevice()) {
    warnedLoopback = true;
    console.warn('[LumiSense] The API points to loopback on this phone. Use a WeChat-registered HTTPS API domain or pnpm dev:lan for local Wi-Fi debugging where supported.');
  }
  return new Promise((resolve, reject) =>
    wx.request({
      url: path.startsWith('http') ? path : API_BASE + path,
      method,
      data,
      header,
      success: (r) => {
        const body = r.data as any;
        if (r.statusCode >= 200 && r.statusCode < 300) resolve(body.data);
        else
          reject(
            new ApiClientError(
              body?.error?.code || 'NETWORK_ERROR',
              body?.error?.message || '服务暂不可用',
              body?.error?.details,
            ),
          );
      },
      fail: () => reject(new ApiClientError('NETWORK_ERROR', '网络连接未完成，请重试')),
    }),
  );
}
export async function session(): Promise<string> {
  const saved = wx.getStorageSync('session');
  if (saved?.token && new Date(saved.expiresAt).getTime() > Date.now() + 60000) return saved.token;
  if (loginPending) return loginPending;
  loginPending = (async () => {
    let result: any;
    if (__DEV_AUTH__) {
      let device = wx.getStorageSync('deviceId');
      if (!device) {
        device = newKey();
        wx.setStorageSync('deviceId', device);
      }
      result = await raw('/api/v1/auth/dev', 'POST', { deviceId: device });
    } else {
      const code = await new Promise<string>((resolve, reject) =>
        wx.login({
          success: (r) => (r.code ? resolve(r.code) : reject(new Error('登录失败'))),
          fail: reject,
        }),
      );
      result = await raw('/api/v1/auth/wechat', 'POST', { code });
    }
    wx.setStorageSync('session', result);
    return result.token;
  })().finally(() => {
    loginPending = undefined;
  });
  return loginPending;
}
export async function request<T = any>(
  path: string,
  method: WechatMiniprogram.RequestOption['method'] = 'GET',
  data?: unknown,
  key?: string,
  authenticated = true,
  retried = false,
): Promise<T> {
  const token = authenticated ? await session() : '';
  let body: T;
  try {
    body = await raw(path, method, data, {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(key ? { 'Idempotency-Key': key } : {}),
    });
  } catch (e) {
    if (e instanceof ApiClientError && e.code === 'SESSION_EXPIRED' && authenticated && !retried) {
      // A concurrent request may have already refreshed this expired token.
      if (wx.getStorageSync('session')?.token === token) wx.removeStorageSync('session');
      return request(path, method, data, key, authenticated, true);
    }
    throw e;
  }
  const isAsset = path.startsWith('/api/v1/assets/');
  const isWork = method === 'GET' && /^\/api\/v1\/works\/[^/?]+$/.test(path);
  if (body && (isAsset || isWork) && lanImagesEnabled()) {
    const resource = body as unknown as { id?: string; previewUrl?: string; paintingUrl?: string; compositeUrl?: string };
    const field = resource.previewUrl ? 'previewUrl' : resource.paintingUrl ? 'paintingUrl' : 'compositeUrl';
    const url = resource[field];
    if (url && resource.id) resource[field] = await imagePath(url, resource.id + ':' + field);
  }
  return body;
}
let realDevice: boolean | undefined;
function onRealDevice() {
  if (realDevice === undefined)
    try {
      const info = (wx as any).getDeviceInfo ? (wx as any).getDeviceInfo() : wx.getSystemInfoSync();
      realDevice = ['ios', 'android', 'ohos'].includes(String(info?.platform || '').toLowerCase());
    } catch {
      realDevice = false;
    }
  return realDevice;
}
export function lanImagesEnabled() {
  return API_BASE.startsWith('http://') && onRealDevice();
}
const downloads = new Map<string, { until: number; promise: Promise<string> }>();
export function imagePath(url: string, key = url) {
  if (!lanImagesEnabled() || !url?.startsWith('http://')) return Promise.resolve(url);
  const cached = downloads.get(key);
  if (cached && cached.until > Date.now()) return cached.promise;
  const entry = {
    until: Date.now() + 300000,
    promise: new Promise<string>(resolve => {
      wx.downloadFile({
        url,
        success: response => resolve(response.statusCode === 200 ? response.tempFilePath : url),
        fail: () => resolve(url),
      });
    }),
  };
  downloads.set(key, entry);
  if (downloads.size > 200) downloads.delete(downloads.keys().next().value!);
  void entry.promise.then(path => {
    if (path === url && downloads.get(key) === entry) downloads.delete(key);
  });
  return entry.promise;
}
export const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
