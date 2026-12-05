import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { readFile as readFileAsync } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createContext, runInContext, runInNewContext } from 'node:vm';
import ts from 'typescript';
import { build } from 'esbuild';
import { parseHTML } from 'linkedom';
import { computeViewport } from '../packages/contracts/src/viewport.js';
import { miniHarness } from './helpers/mini.js';

const iphone = {
  windowWidth: 390,
  windowHeight: 844,
  statusBarHeight: 44,
  safeArea: { bottom: 810 },
};
const small = {
  windowWidth: 320,
  windowHeight: 568,
  statusBarHeight: 20,
  safeArea: { bottom: 568 },
};

function componentHarness(file: string, metrics: () => typeof iphone) {
  let definition: any;
  const module = { exports: {} };
  const code = ts.transpileModule(readFileSync(resolve('apps/miniprogram/src', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  runInNewContext(code, {
    module,
    exports: module.exports,
    require: (name: string) =>
      name.endsWith('/viewport')
        ? { viewport: (tabbed = false) => computeViewport(metrics(), undefined, tabbed) }
        : { backTo() {} },
    Component: (value: any) => {
      definition = value;
    },
  });
  const component = { ...definition, ...definition.methods, data: structuredClone(definition.data) };
  component.setData = (patch: any) => Object.assign(component.data, patch);
  definition.lifetimes.attached.call(component);
  return component;
}

async function previewHarness() {
  const html = await readFileAsync('dist/preview/index.html', 'utf8');
  const { document } = parseHTML(html);
  const metadata = JSON.parse(html.match(/window\.__preview=(.*?);<\/script>/s)![1]);
  const cache = new Map<string, string>(),
    pending: Array<() => void> = [];
  const fixture = (url: string) => {
    const path = new URL(url).pathname;
    if (path.endsWith('/auth/dev'))
      return { token: 'resize-fixture', expiresAt: new Date(Date.now() + 3600000).toISOString() };
    if (path.endsWith('/styles')) return { generationEnabled: false, notice: '尚未启用' };
    if (path.includes('/generations/'))
      return { id: 'resize-job', status: 'failed', styleId: 'watercolor', error: { message: '未完成' } };
    if (path.endsWith('/generations')) return null;
    return null;
  };
  const scope: any = {
    document,
    __preview: metadata,
    location: { origin: 'http://fixture.invalid' },
    localStorage: {
      getItem: (key: string) => cache.get(key),
      setItem: (key: string, value: string) => cache.set(key, value),
      removeItem: (key: string) => cache.delete(key),
    },
    structuredClone,
    URL,
    URLSearchParams,
    Intl,
    Date,
    Math,
    console,
    setTimeout,
    clearTimeout,
    queueMicrotask: (callback: () => void) => pending.push(callback),
    confirm: () => false,
    prompt: () => null,
    scrollTo() {},
    fetch: async (url: string) => ({ status: 200, json: async () => ({ data: fixture(url) }) }),
    Image: class {},
    FormData: class {},
  };
  scope.window = scope;
  const context = createContext(scope);
  runInContext(await readFileAsync('scripts/preview-runtime.js', 'utf8'), context);
  const imports = ['app', ...metadata.pages, ...metadata.components]
    .map((path) => `import './apps/miniprogram/src/${path}.ts';`)
    .join('\n');
  const source = await build({
    stdin: { contents: imports, resolveDir: process.cwd() },
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    target: 'es2020',
    define: { __API_BASE__: 'location.origin', __DEV_AUTH__: 'true' },
    logLevel: 'silent',
  });
  runInContext(source.outputFiles![0].text, context);
  const settle = async () => {
    for (let i = 0; i < 40; i++) {
      await Promise.resolve();
      const callbacks = pending.splice(0);
      callbacks.forEach((callback) => callback());
      if (!callbacks.length && i > 20) break;
    }
  };
  return { scope, document, settle };
}

describe('viewport metrics resume with the page', () => {
  it.each([
    ['components/app-nav/index.ts', 'navigation'],
    ['components/privacy-dialog/index.ts', 'privacy'],
    ['custom-tab-bar/index.ts', 'tabs'],
  ])('refreshes %s after a hidden-page size change', (file, kind) => {
    let window = iphone;
    const component = componentHarness(file, () => window);
    const first = structuredClone(component.data);
    window = small;
    expect(component.data).toEqual(first);
    component.pageLifetimes.show.call(component);
    if (kind === 'navigation') expect(component.data.top).toBe(20);
    if (kind === 'privacy') {
      expect(component.data.safeBottom).toBe(0);
      expect(component.data.frameStyle).toContain('--window-height:568px');
    }
    if (kind === 'tabs') {
      expect(component.data.safeBottom).toBe(0);
      expect(component.data.tabHeight).toBe(60);
    }
    window = iphone;
    component.pageLifetimes.resize.call(component);
    expect(component.data).toEqual(first);
  });

  it('updates a cached creation page and its privacy component after push → resize → back', async () => {
    const h = await previewHarness();
    h.scope.lumiNavigate('pages/create/index');
    await h.settle();
    const page = h.scope.getCurrentPages().at(-1);
    const nav = page._components['components/app-nav/index'];
    const privacy = page._components['components/privacy-dialog/index'];
    expect(nav.data.top).toBe(44);
    h.scope.wx.navigateTo({ url: '/pages/generating/index?jobId=resize-job' });
    await h.settle();
    h.scope.lumiSetDevice('small-se');
    await h.settle();
    expect(nav.data.top).toBe(44);
    h.scope.wx.navigateBack({});
    await h.settle();
    expect(h.scope.getCurrentPages().at(-1)).toBe(page);
    expect(nav.data.top).toBe(20);
    expect(page.data.viewHeight).toBe(504);
    expect(privacy.data.frameStyle).toContain('--window-height:568px');
    expect(privacy.data.safeBottom).toBe(0);
    expect(h.document.querySelector('#page-root .nav')!.getAttribute('style')).toContain('padding-top:20px');
  });

  it('updates the cached custom tab bar when returning from a smaller screen', async () => {
    const h = await previewHarness();
    h.scope.lumiNavigate('pages/inspiration/index');
    await h.settle();
    const page = h.scope.getCurrentPages().at(-1),
      tab = page._tabbar;
    expect(tab.data.tabHeight).toBe(94);
    h.scope.wx.navigateTo({ url: '/pages/create/index' });
    await h.settle();
    h.scope.lumiSetDevice('small-se');
    await h.settle();
    h.scope.wx.navigateBack({});
    await h.settle();
    expect(h.scope.getCurrentPages().at(-1)).toBe(page);
    expect(tab.data.tabHeight).toBe(60);
    expect(tab.data.safeBottom).toBe(0);
    expect(page.data.viewHeight).toBe(444);
    expect(h.document.querySelector('#tab-root .tabbar')!.getAttribute('style')).toContain('height:60px');
  });
});

describe('date sheet retains its visible date when capacity changes', () => {
  const dates = Array.from({ length: 31 }, (_, i) => ({ dateKey: 'day-' + i }));
  it.each([3, 9])('keeps the current date visible when changing from 6 to %i dates per page', (size) => {
    const h = miniHarness({ page: 'album' });
    h.page.setData({ availableDates: dates, datePageSize: 6 });
    h.page.paginateDates();
    h.page.nextDatePage();
    const anchor = h.page.data.visibleDates[0].dateKey;
    expect(anchor).toBe('day-6');
    h.page.setData({ datePageSize: size });
    h.page.viewportChanged();
    expect(h.page.data.visibleDates.some((date: any) => date.dateKey === anchor)).toBe(true);
    const oldPage = h.page.data.datePage;
    h.page.nextDatePage();
    expect(h.page.data.datePage).toBe(oldPage + 1);
    expect(h.page.data.visibleDates[0].dateKey).toBe('day-' + (oldPage + 1) * size);
    h.page.previousDatePage();
    expect(h.page.data.datePage).toBe(oldPage);
  });

  it('keeps the last date, clamps bounds, and starts a new month without the old anchor', async () => {
    const h = miniHarness({ page: 'album', request: async () => ({ groups: [{ dateKey: 'new-month' }] }) });
    h.page.setData({ availableDates: dates, datePageSize: 6, datePage: 5 });
    h.page.paginateDates();
    expect(h.page.data.visibleDates[0].dateKey).toBe('day-30');
    h.page.setData({ datePageSize: 3 });
    h.page.viewportChanged();
    expect(h.page.data.datePage).toBe(10);
    h.page.nextDatePage();
    expect(h.page.data.datePage).toBe(10);
    h.page.previousDatePage();
    expect(h.page.data.visibleDates[0].dateKey).toBe('day-27');
    await h.page.loadDates();
    expect(h.page.data.datePage).toBe(0);
    expect(h.page.data.visibleDates[0].dateKey).toBe('new-month');
  });
});
