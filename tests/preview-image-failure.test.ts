import { describe, it, expect, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';
import { build } from 'esbuild';
import { parseHTML } from 'linkedom';

async function harness() {
  const html = await readFile('dist/preview/index.html', 'utf8');
  const { document } = parseHTML(html);
  const metadata = JSON.parse(html.match(/window\.__preview=(.*?);<\/script>/s)![1]);
  const pending: Array<() => void> = [],
    cache = new Map<string, string>();
  const work = {
    id: 'image-work',
    styleId: 'watercolor',
    styleName: '风景成诗',
    styleSubtitle: '水彩留白',
    createdAt: '2026-10-14T00:00:00Z',
    sourceAssetId: 'image-source',
    preferredExportVariant: 'painting',
    compositeUrl: '/persistent-404.jpg',
    paintingUrl: '/persistent-404.jpg',
    thumbnailUrl: '/persistent-404.jpg',
  };
  const fixture = (url: string) => {
    const path = new URL(url).pathname;
    if (path.endsWith('/auth/dev'))
      return { token: 'image-fixture', expiresAt: new Date(Date.now() + 3600000).toISOString() };
    if (path.endsWith('/styles')) return { generationEnabled: false, notice: '尚未启用' };
    if (path.includes('/works/')) return structuredClone(work);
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
  runInContext(await readFile('scripts/preview-runtime.js', 'utf8'), context);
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
  const navigate = async (route: string) => {
    scope.lumiNavigate(route);
    await settle();
  };
  return { scope, document, pending, navigate, settle };
}

describe('preview image failures settle without replacing a failed image forever', () => {
  it('keeps the failed img after the first error state update and offers a retry', async () => {
    const h = await harness();
    await h.navigate('pages/result/index?workId=image-work');
    const page = h.scope.getCurrentPages().at(-1),
      root = h.document.querySelector('#page-root')!;
    const original = root.querySelector('.result-art img') as any;
    expect(original.getAttribute('src')).toBe('/persistent-404.jpg');
    original.onerror();
    await h.settle();
    expect(page.data.imageFailed).toBe(true);
    expect(root.textContent).toContain('图片未加载，点击重试');
    const failed = root.querySelector('.result-art img') as any;
    expect(failed).not.toBe(original);
    for (let i = 0; i < 5; i++) {
      failed.onerror();
      expect(h.pending).toHaveLength(0);
      await h.settle();
      expect(root.querySelector('.result-art img')).toBe(failed);
    }
    expect([...root.querySelectorAll('button')].some((button) => button.textContent === '仅画作')).toBe(false);
    const retry = [...root.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('点击重试'),
    )!;
    (retry as any).onclick({ stopPropagation() {} });
    await h.settle();
    expect(page.data.imageFailed).toBe(false);
  });

  it('runs a same-value setData completion callback without scheduling another DOM replacement', async () => {
    const h = await harness();
    await h.navigate('pages/result/index?workId=image-work');
    const page = h.scope.getCurrentPages().at(-1),
      image = h.document.querySelector('.result-art img');
    const done = vi.fn();
    page.setData({ loading: false, imageFailed: false, busy: false, error: '' }, done);
    expect(done).toHaveBeenCalledOnce();
    expect(h.pending).toHaveLength(0);
    await h.settle();
    expect(h.document.querySelector('.result-art img')).toBe(image);
  });

  it('renders an object patch after its contents were changed in place', async () => {
    const h = await harness();
    await h.navigate('pages/result/index?workId=image-work');
    const page = h.scope.getCurrentPages().at(-1),
      work = page.data.work;
    work.styleName = '已更新的样式';
    page.setData({ work });
    expect(h.pending).toHaveLength(1);
    await h.settle();
    expect(h.document.querySelector('#page-root')!.textContent).toContain('已更新的样式');
    expect(page.data.work).toBe(work);
  });

  it('renders an array patch after its elements were changed in place', async () => {
    const h = await harness();
    await h.navigate('pages/inspiration/index');
    const page = h.scope.getCurrentPages().at(-1),
      styles = page.data.visibleStyles;
    styles[0] = { ...styles[0], subtitle: '更新后的灵感' };
    page.setData({ visibleStyles: styles });
    expect(h.pending).toHaveLength(1);
    await h.settle();
    expect(h.document.querySelector('#page-root .tile-label')!.textContent).toBe('更新后的灵感');
    expect(page.data.visibleStyles).toBe(styles);
  });
});
