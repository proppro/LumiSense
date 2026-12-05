import { describe, it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';
import { parseHTML } from 'linkedom';
async function harness(dataFor?: (url: string) => any) {
  const html = await readFile('dist/preview/index.html', 'utf8');
  const { document } = parseHTML(html);
  const metadata = JSON.parse(html.match(/window\.__preview=(.*?);<\/script>/s)![1]);
  const cache = new Map<string, string>(),
    pending: Array<() => void> = [];
  const scope: any = {
    document,
    __preview: metadata,
    location: { origin: 'http://localhost:3000' },
    localStorage: {
      getItem: (k: string) => cache.get(k),
      setItem: (k: string, v: string) => cache.set(k, v),
      removeItem: (k: string) => cache.delete(k),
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
    queueMicrotask: (f: () => void) => pending.push(f),
    confirm: () => false,
    prompt: () => null,
    scrollTo: () => {},
    fetch: async (url: string) => ({
      status: 200,
      json: async () => ({
        data: dataFor ? dataFor(url) : { styles: [], generationEnabled: false, notice: '创作服务尚未启用' },
      }),
    }),
    Image: class {},
    FormData: class {},
  };
  scope.window = scope;
  const context = createContext(scope);
  runInContext(await readFile('dist/preview/runtime.js', 'utf8'), context);
  runInContext(await readFile('dist/preview/pages.js', 'utf8'), context);
  const settle = async () => {
    for (let i = 0; i < 40; i++) {
      await Promise.resolve();
      const callbacks = pending.splice(0);
      callbacks.forEach((f) => f());
      if (!callbacks.length && i > 20) break;
    }
  };
  const navigate = async (p: string, query = '') => {
    scope.lumiNavigate('pages/' + p + '/index' + query);
    await settle();
  };
  return { scope, document, navigate, settle };
}
describe('actual mini-program page templates and logic', () => {
  it('renders beyond self-closing native component tags and navigates into styles', async () => {
    const h = await harness();
    await h.navigate('cover');
    const root = h.document.querySelector('#page-root')!;
    expect(root.textContent).toContain('随手一拍');
    expect(root.textContent).toContain('入画');
    expect(root.textContent).toContain('映感');
    const start = root.querySelector('.home-cta')!;
    expect(start.textContent).toContain('开始作画');
    (start as any).onclick({ stopPropagation() {} });
    await h.settle();
    expect(root.textContent).toContain('水彩留白');
    expect(root.textContent).toContain('线稿手账');
    expect(root.textContent).not.toContain('风景成诗');
    expect(root.textContent).not.toContain('显示设置');
    expect(h.document.querySelector('#tab-root')!.textContent).toContain('作品');
  });
  it('selects the line-art style, renders upload state and disables unavailable generation', async () => {
    const h = await harness();
    await h.navigate('inspiration');
    const button = [...h.document.querySelectorAll('#page-root .style-tile')].find((b) =>
      b.textContent?.includes('线稿手账'),
    )!;
    (button as any).onclick({ stopPropagation() {} });
    await h.settle();
    const root = h.document.querySelector('#page-root')!;
    expect(root.textContent).toContain('上传照片');
    expect(root.textContent).toContain('心动画页');
    expect(root.textContent).toContain('选择一张照片');
    // Output is painting-only at the photo's own ratio: no form or ratio choices remain.
    expect(root.textContent).not.toContain('成品形式');
    expect(root.textContent).not.toContain('画幅比例');
    const generate = [...root.querySelectorAll('button')].find((b) => b.textContent?.includes('生成作品'))!;
    expect((generate as any).disabled).toBe(true);
    expect(h.document.querySelector('#tab-root')!.textContent).toBe('');
  });
  it('keeps the profile free of display settings', async () => {
    const h = await harness();
    await h.navigate('profile');
    expect(h.document.querySelector('#page-root')!.textContent).not.toContain('显示设置');
    expect(h.document.querySelector('#page-root')!.textContent).toContain('使用记录');
  });
  it('opens blackboard from the same style tile and renders its existing upload controls', async () => {
    const h = await harness();
    await h.navigate('inspiration');
    const tiles = [...h.document.querySelectorAll('#page-root .style-tile:not(.soon)')];
    expect(tiles).toHaveLength(16);
    const tile = tiles.find((b) => b.textContent?.includes('黑板粉笔画'))!;
    expect(tile.querySelector('img')?.getAttribute('src')).toBe('/assets/blackboard.jpg');
    (tile as any).onclick({ stopPropagation() {} });
    await h.settle();
    const root = h.document.querySelector('#page-root')!;
    expect(root.querySelector('.create')?.className).toContain('tint-blackboard');
    expect(root.textContent).toContain('粉笔旧时');
    expect(root.textContent).toContain('生成作品');
    expect(root.textContent).toContain('选择一张照片');
  });
  it('opens the crayon tile with the existing one-photo creation flow', async () => {
    const h = await harness();
    await h.navigate('inspiration');
    const root = h.document.querySelector('#page-root')!;
    expect(root.querySelectorAll('.style-tile:not(.soon)')).toHaveLength(16);
    expect(root.querySelectorAll('.style-tile.soon')).toHaveLength(0);
    const tile = [...root.querySelectorAll('.style-tile')].find(b => b.textContent?.includes('粗蜡笔手账'))!;
    expect(tile.querySelector('img')?.getAttribute('src')).toBe('/assets/crayon.jpg');
    (tile as any).onclick({ stopPropagation() {} });
    await h.settle();
    expect(root.querySelector('.create')?.className).toContain('tint-crayon');
    expect(root.textContent).toContain('蜡笔拾光');
    expect(root.textContent).toContain('选择一张照片');
    expect(root.textContent).toContain('生成作品');
    expect(root.textContent).not.toContain('面部定位');
    expect(root.textContent).not.toContain('裁切人脸');
  });
  it('opens the oilpaint tile with the existing one-photo creation flow', async () => {
    const h = await harness();
    await h.navigate('inspiration');
    const root = h.document.querySelector('#page-root')!;
    expect(root.querySelectorAll('.style-tile:not(.soon)')).toHaveLength(16);
    expect(root.querySelectorAll('.style-tile.soon')).toHaveLength(0);
    const tile = [...root.querySelectorAll('.style-tile')].find(b => b.textContent?.includes('颜料油画'))!;
    expect(tile.querySelector('img')?.getAttribute('src')).toBe('/assets/oilpaint.jpg');
    (tile as any).onclick({ stopPropagation() {} });
    await h.settle();
    expect(root.querySelector('.create')?.className).toContain('tint-oilpaint');
    expect(root.textContent).toContain('油彩留光');
    expect(root.textContent).toContain('选择一张照片');
    expect(root.textContent).toContain('生成作品');
    expect(root.textContent).not.toContain('面部定位');
    expect(root.textContent).not.toContain('裁切人脸');
  });
  it.each([['tag', '北欧手绘吊牌', '纸间心意'], ['tile', '彩色玻璃窗', '窗映旅途'], ['newspaper', '报纸风', '小事头版'], ['gentle-sign', '温柔警示牌', '路边小事'], ['comic-angel', '实景漫画天使', '天使入镜'], ['red-masthead', '红字杂志封面', '红字封面'], ['sugar-rush', '糖分过载海报', '糖分过载'], ['sketch-diary', '手绘小记', '手绘小记'], ['geometric-storybook', 'Q 版手绘胸像', '蜡笔小像']])('opens %s with the existing single-photo controls', async (style, subtitle, name) => {
    const h = await harness();
    await h.navigate('inspiration');
    const root = h.document.querySelector('#page-root')!;
    expect(root.querySelectorAll('.style-tile:not(.soon)')).toHaveLength(16);
    expect(root.querySelectorAll('.style-tile.soon')).toHaveLength(0);
    const tile = root.querySelector(`.style-tile[data-style="${style}"]`)!;
    expect(tile.textContent).toContain(style === 'geometric-storybook' ? name : subtitle);
    expect(tile.querySelector('img')?.getAttribute('src')).toBe('/assets/' + style + '.jpg');
    (tile as any).onclick({ stopPropagation() {} });
    await h.settle();
    expect(root.querySelector('.create')?.className).toContain('tint-' + style);
    expect(root.textContent).toContain(name);
    expect(root.textContent).toContain(subtitle);
    expect(root.textContent).toContain('选择一张照片');
    expect(root.textContent).toContain('生成作品');
    expect(root.textContent).not.toContain('裁切人脸');
  });
  const works = ['A', 'B', 'C'].map((letter) => ({
    id: 'work-' + letter,
    styleId: 'watercolor',
    styleName: '风景成诗',
    styleSubtitle: '水彩留白',
    createdAt: '2026-10-13T00:00:00Z',
    sourceAssetId: 'source-A',
    preferredExportVariant: 'composite',
    compositeUrl: '/composite-' + letter + '.jpg',
    paintingUrl: '/painting-' + letter + '.jpg',
    thumbnailUrl: '/thumbnail-' + letter + '.jpg',
  }));
  const dataFor = (url: string): any => {
    const path = new URL(url).pathname;
    if (path.endsWith('/auth/dev'))
      return { token: 'fixture-session', expiresAt: new Date(Date.now() + 3600000).toISOString() };
    if (path.endsWith('/styles')) return { generationEnabled: false, styles: [] };
    if (path.endsWith('/works/groups'))
      return {
        groups: [
          {
            dateKey: '2026-10-13',
            dateLabel: '10月13日',
            relativeLabel: '今天',
            weekdayLabel: '周二',
            count: 3,
            coverWork: works[0],
          },
          {
            dateKey: '2026-10-12',
            dateLabel: '10月12日',
            relativeLabel: '昨天',
            weekdayLabel: '周一',
            count: 2,
            coverWork: works[1],
          },
        ],
      };
    if (path.endsWith('/works'))
      return { works, total: 3, nextCursor: null, dateLabel: '10月13日', weekdayLabel: '周二' };
    if (path.includes('/works/')) return works[0];
    if (path.includes('/generations/'))
      return {
        id: 'job-A',
        status: 'failed',
        styleId: 'watercolor',
        sourceAssetId: 'source-A',
        sourceUrl: '/source.jpg',
        error: { message: '网络未完成', retryable: true },
      };
    if (path.endsWith('/generations')) return null;
    if (path.includes('/assets/')) return { id: 'source-A', state: 'ready', previewUrl: '/source.jpg' };
    throw new Error('Missing preview fixture: ' + path);
  };
  it('renders real date groups with truthful counts and at most two back cards', async () => {
    const h = await harness(dataFor);
    await h.navigate('works');
    const root = h.document.querySelector('#page-root')!;
    expect(root.textContent).toContain('3 件作品');
    expect(root.textContent).toContain('2 件作品');
    expect(root.querySelectorAll('.date-group')).toHaveLength(2);
    expect(root.querySelectorAll('.stack-back')).toHaveLength(3);
  });
  it('renders the album as a card deck with both neighbours under the front card and loops previous/next', async () => {
    const h = await harness(dataFor);
    await h.navigate('album', '?date=2026-10-13&timeZone=UTC');
    const root = h.document.querySelector('#page-root')!;
    const shown = () => root.querySelector('.album-front img')!.getAttribute('src');
    const under = () => [...root.querySelectorAll('.album-under img')].map((img) => img.getAttribute('src'));
    expect(root.textContent).toContain('1 / 3');
    expect(shown()).toBe('/composite-A.jpg');
    // The next and previous works wait under the front card with their real pictures, so a drag
    // lifts a picture out from under it instead of an empty card.
    expect(under()).toEqual(['/composite-B.jpg', '/composite-C.jpg']);
    expect(root.querySelectorAll('.album-back')).toHaveLength(1);
    expect(root.querySelectorAll('.album-card button')).toHaveLength(1);
    const page = h.scope.getCurrentPages().at(-1);
    // Dragging left lifts the next work; dragging right lifts the previous one.
    page.touchStart({ touches: [{ clientX: 200, clientY: 300 }] });
    page.touchMove({ touches: [{ clientX: 140, clientY: 300 }] });
    await h.settle();
    expect(root.querySelector('.album-deck.dragging')).not.toBeNull();
    expect(root.querySelector('.album-under.peek img')!.getAttribute('src')).toBe('/composite-B.jpg');
    page.touchMove({ touches: [{ clientX: 260, clientY: 300 }] });
    await h.settle();
    expect(root.querySelector('.album-under.peek img')!.getAttribute('src')).toBe('/composite-C.jpg');
    page.touchCancel();
    await h.settle();
    expect(root.querySelector('.album-deck.dragging')).toBeNull();
    await page.next();
    await h.settle();
    expect(root.textContent).toContain('2 / 3');
    expect(shown()).toBe('/composite-B.jpg');
    await page.next();
    await h.settle();
    expect(root.textContent).toContain('3 / 3');
    // The deck loops: next from the last work returns to the first, previous wraps back.
    await page.next();
    await h.settle();
    expect(root.textContent).toContain('1 / 3');
    await page.previous();
    await h.settle();
    expect(root.textContent).toContain('3 / 3');
    expect(shown()).toBe('/composite-C.jpg');
    const next = [...root.querySelectorAll('button')].find((b) => b.textContent?.includes('下一张'))!;
    expect((next as any).disabled).toBe(false);
  });
  it('renders the painting only, without an export-form toggle', async () => {
    const h = await harness(dataFor);
    await h.navigate('result', '?workId=work-A');
    const root = h.document.querySelector('#page-root')!;
    expect(root.textContent).toContain('已加入作品库');
    expect(root.textContent).not.toContain('完整作品');
    expect(root.querySelector('.result-art img')!.getAttribute('src')).toBe('/painting-A.jpg');
  });
  it('surfaces a failed image load through the actual template binding', async () => {
    const h = await harness(dataFor);
    await h.navigate('result', '?workId=work-A');
    const root = h.document.querySelector('#page-root')!;
    const image = root.querySelector('.result-art img') as any;
    expect(typeof image.onerror).toBe('function');
    image.onerror();
    await h.settle();
    expect(root.textContent).toContain('图片未加载，点击重试');
  });
  it('keeps the style heading and shows only film until this job has a work image', async () => {
    let status = 'generating';
    const h = await harness(url => {
      const data = dataFor(url);
      return new URL(url).pathname.endsWith('/generations/job-A')
        ? { ...data, styleId: 'lineart', status, workId: status === 'succeeded' ? 'work-A' : null }
        : data;
    });
    await h.navigate('generating', '?jobId=job-A');
    const page = h.scope.getCurrentPages().at(-1);
    const root = h.document.querySelector('#page-root')!;
    try {
      const heading = root.querySelector('.spring-header')!.textContent!.trim();
      expect(heading).toContain('心动画页');
      expect(heading).toContain('线稿手账');
      expect(root.querySelector('.print-window .film')).not.toBeNull();
      expect(root.querySelector('.print-window img')).toBeNull();
      status = 'succeeded';
      await page.poll();
      await h.settle();
      expect(root.querySelector('.spring-header')!.textContent!.trim()).toBe(heading);
      const images = root.querySelectorAll('.print-window img');
      expect(images).toHaveLength(1);
      expect(images[0].getAttribute('src')).toBe(works[0].thumbnailUrl);
      expect(images[0].classList.contains('developed')).toBe(false);
    } finally {
      page.onUnload();
    }
  });
  it('renders a failed creation and reaches photo replacement from its visible control', async () => {
    const h = await harness(dataFor);
    await h.navigate('generating', '?jobId=job-A');
    const root = h.document.querySelector('#page-root')!;
    expect(root.textContent).toContain('网络未完成');
    expect(root.querySelector('.print-window img')).toBeNull();
    const change = [...root.querySelectorAll('button')].find((b) => b.textContent?.includes('返回更换照片'))!;
    (change as any).onclick({ stopPropagation() {} });
    await h.settle();
    expect(root.textContent).toContain('上传照片');
    // Replacing the photo starts from the empty photo slot, ready for a new photo.
    expect(root.querySelector('.photo-frame img')).toBeNull();
    expect(root.querySelector('.photo-frame .upload-placeholder')!.textContent).toContain('选择一张照片');
  });
  it('keeps uncertain submission recovery reachable when new generation is disabled', async () => {
    const h = await harness(dataFor);
    await h.navigate('create');
    h.scope
      .getCurrentPages()
      .at(-1)
      .setData({ state: 'empty', generationEnabled: false, pendingSubmission: true });
    await h.settle();
    const root = h.document.querySelector('#page-root')!;
    const submit = [...root.querySelectorAll('button')].find((b) => b.textContent?.includes('确认上次提交'))!;
    expect((submit as any).disabled).not.toBe(true);
    expect((root.querySelector('.change-style') as any).disabled).toBe(true);
  });
  it('keeps the uploaded photo when a style prompt is rejected and the user changes style', async () => {
    const h = await harness(url => {
      const fixture = dataFor(url);
      return new URL(url).pathname.endsWith('/generations/job-A')
        ? {
            ...fixture,
            styleId: 'sketch-diary',
            error: { code: 'PROVIDER_TEXT_REJECTED', message: '这款样式的创作指令未通过审核', retryable: false },
          }
        : fixture;
    });
    await h.navigate('generating', '?jobId=job-A');
    const root = h.document.querySelector('#page-root')!;
    expect(root.textContent).toContain('这款样式的创作指令未通过审核');
    expect(root.textContent).not.toContain('重新创作');
    const change = [...root.querySelectorAll('button')].find(button => button.textContent?.includes('返回更换样式'))!;
    (change as any).onclick({ stopPropagation() {} });
    await h.settle();
    expect(root.querySelector('.style-options')).not.toBeNull();
    expect(root.querySelector('.photo-frame img')?.getAttribute('src')).toBe('/source.jpg');
  });
});
