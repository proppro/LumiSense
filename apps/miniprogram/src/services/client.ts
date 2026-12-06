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
    if (e instanceof ApiClientError && e.code === 'SESSION_EXPIRED' && !retried) {
      wx.removeStorageSync('session');
      return request(path, method, data, key, authenticated, true);
    }
    throw e;
  }
  return localImages(body);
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
const downloads = new Map<string, Promise<string>>();
function download(url: string) {
  let p = downloads.get(url);
  if (!p) {
    p = new Promise<string>((resolve) =>
      wx.downloadFile({
        url,
        success: (r) => resolve(r.statusCode === 200 ? r.tempFilePath : url),
        fail: () => resolve(url),
      }),
    );
    downloads.set(url, p);
    if (downloads.size > 200) downloads.delete(downloads.keys().next().value!);
  }
  return p;
}
/**
 * Local debugging only: on a phone, <image> does not load plain-http LAN addresses, while
 * wx.downloadFile does. Image URLs (`…Url` fields) are fetched to temporary files first.
 * HTTPS (production), the developer tool and the browser preview are left untouched.
 */
async function localImages<T>(value: T): Promise<T> {
  if (!API_BASE.startsWith('http://') || !onRealDevice()) return value;
  const walk = async (v: any): Promise<any> => {
    if (Array.isArray(v)) return Promise.all(v.map(walk));
    if (!v || typeof v !== 'object') return v;
    const out: any = {};
    await Promise.all(
      Object.keys(v).map(async (k) => {
        const x = v[k];
        out[k] =
          typeof x === 'string' && /Url$/.test(k) && k !== 'uploadUrl' && x.startsWith('http://')
            ? await download(x)
            : await walk(x);
      }),
    );
    return out;
  };
  return walk(value);
}
export const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
