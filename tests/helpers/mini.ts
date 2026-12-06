import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { vi } from 'vitest';

export function deferred<T = any>() {
  let resolve!: (value: T) => void, reject!: (reason: any) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
export class ClientError extends Error {
  constructor(
    public code: string,
    message = code,
    public details?: any,
  ) {
    super(message);
  }
}
export function miniHarness(
  options: {
    page?: string;
    apiBase?: string;
    cache?: Map<string, any>;
    request?: (...args: any[]) => any;
    upload?: (...args: any[]) => any;
    exportImage?: (...args: any[]) => any;
    wx?: Record<string, any>;
    pages?: any[];
  } = {},
) {
  const root = resolve('apps/miniprogram/src'),
    cache = options.cache || new Map<string, any>();
  const navigate = () => vi.fn((o: any) => o.success?.({}));
  const wx: any = {
    getStorageSync: (key: string) => structuredClone(cache.get(key) || ''),
    setStorageSync: (key: string, value: any) => cache.set(key, structuredClone(value)),
    removeStorageSync: (key: string) => cache.delete(key),
    showToast: vi.fn(),
    navigateTo: navigate(),
    redirectTo: navigate(),
    switchTab: navigate(),
    navigateBack: navigate(),
    pageScrollTo: vi.fn(),
    stopPullDownRefresh: vi.fn(),
    chooseMedia: (o: any) => o.success({ tempFiles: [{ tempFilePath: 'B-local.jpg', size: 1024 }] }),
    getImageInfo: (o: any) => o.success({ type: 'jpeg', width: 400, height: 300 }),
    showModal: (o: any) => o.success({ confirm: true, cancel: false }),
    ...options.wx,
  };
  const modules = new Map<string, any>();
  if (options.request)
    modules.set(resolve(root, 'services/client.ts'), {
      request: options.request,
      ApiClientError: ClientError,
      wait: async () => {},
    });
  if (options.upload) modules.set(resolve(root, 'services/upload.ts'), { uploadPhoto: options.upload });
  if (options.exportImage)
    modules.set(resolve(root, 'services/export.ts'), { exportImage: options.exportImage });
  let page: any;
  function load(file: string): any {
    const path = resolve(root, file);
    if (modules.has(path)) return modules.get(path);
    const module = { exports: {} as any };
    modules.set(path, module.exports);
    const code = ts.transpileModule(readFileSync(path, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    runInNewContext(
      code,
      {
        module,
        exports: module.exports,
        require: (name: string) => {
          const target = resolve(dirname(path), name);
          return load(existsSync(target) ? target : target + '.ts');
        },
        Page: (definition: any) => {
          page = definition;
        },
        App: (definition: any) => definition.onLaunch?.(),
        wx,
        console,
        setTimeout,
        clearTimeout,
        Date,
        Math,
        Intl,
        getCurrentPages: () => options.pages || (page ? [page] : []),
        __API_BASE__: options.apiBase ?? 'http://test.invalid',
        __DEV_AUTH__: true,
      },
      { filename: path },
    );
    return module.exports;
  }
  if (options.page) {
    load('pages/' + options.page + '/index.ts');
    page.data = structuredClone(page.data);
    page.setData = (patch: any, callback?: () => void) => {
      Object.assign(page.data, patch);
      callback?.();
    };
  }
  const settle = async () => {
    for (let n = 0; n < 20; n++) await Promise.resolve();
  };
  return { page, wx, cache, load, settle };
}
