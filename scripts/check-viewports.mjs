import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { deviceProfiles } from './device-profiles.mjs';
import sharp from 'sharp';
import { createHash } from 'node:crypto';

let playwright;
try {
  playwright = createRequire(import.meta.url)('playwright');
} catch {
  const dir =
    process.env.LUMI_PLAYWRIGHT_DIR ||
    join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules');
  playwright = createRequire(join(dir, '..', 'package.json'))('playwright');
}
const browserPath =
  process.env.LUMI_BROWSER_PATH ||
  [
    join(
      process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)',
      'Microsoft/Edge/Application/msedge.exe',
    ),
    join(process.env.ProgramFiles || 'C:/Program Files', 'Google/Chrome/Application/chrome.exe'),
  ].find(existsSync);
const output = resolve(process.env.LUMI_CHECK_OUTPUT || '.local/viewport-check');
await mkdir(output, { recursive: true });
const coverBuffer = await readFile('apps/miniprogram/src/assets/cover-cutout.png');
const { data: coverPixels, info: coverInfo } = await sharp(coverBuffer)
  .ensureAlpha()
  .raw()
  .toBuffer({ resolveWithObject: true });
const coverBounds = { left: coverInfo.width, top: coverInfo.height, right: 0, bottom: 0 };
for (let y = 0; y < coverInfo.height; y++)
  for (let x = 0; x < coverInfo.width; x++) {
    if (coverPixels[(y * coverInfo.width + x) * coverInfo.channels + 3] < 48) continue;
    coverBounds.left = Math.min(coverBounds.left, x);
    coverBounds.top = Math.min(coverBounds.top, y);
    coverBounds.right = Math.max(coverBounds.right, x + 1);
    coverBounds.bottom = Math.max(coverBounds.bottom, y + 1);
  }
const coverAsset = {
  width: coverInfo.width,
  height: coverInfo.height,
  bounds: coverBounds,
  bottomMargin: coverInfo.height - coverBounds.bottom,
  sha256: createHash('sha256').update(coverBuffer).digest('hex'),
};
if (coverAsset.bottomMargin < 12)
  throw Error(
    'Cover paper label reaches the canvas bottom; repair the illustration before running layout checks.',
  );
const work = {
  id: 'layout-work',
  styleId: 'watercolor',
  styleName: '风景成诗',
  styleSubtitle: '水彩留白',
  createdAt: '2026-10-13T00:00:00Z',
  sourceAssetId: 'layout-source',
  preferredExportVariant: 'composite',
  compositeUrl: '/assets/cover.jpg',
  paintingUrl: '/assets/watercolor.jpg',
  thumbnailUrl: '/assets/cover.jpg',
};
const groups = Array.from({ length: 31 }, (_, i) => ({
  dateKey: '2026-10-' + String(31 - i).padStart(2, '0'),
  dateLabel: '10月' + (31 - i) + '日',
  weekdayLabel: '周二',
  relativeLabel: '',
  count: 3,
  coverWork: { ...work, id: 'layout-' + i },
}));
const account = {
  creditsEnabled: true,
  freeDaily: 3,
  freeRemaining: 2,
  balance: 32,
  totalGenerated: 15,
  worksCount: 12,
  memberSince: '2026-09-01T00:00:00Z',
  paymentProvider: 'mock',
  purchaseEnabled: true,
};
const creditPackages = [
  { id: 'starter', name: '轻享', credits: 10, bonus: 0, priceFen: 600, tag: '' },
  { id: 'popular', name: '畅享', credits: 30, bonus: 5, priceFen: 1500, tag: '最受欢迎' },
  { id: 'pro', name: '尽享', credits: 80, bonus: 20, priceFen: 3500, tag: '更划算' },
];
const ledger = Array.from({ length: 12 }, (_, i) => ({
  id: 'ledger-' + i,
  kind: i % 4 === 0 ? 'purchase' : i % 2 ? 'generation' : 'free',
  delta: i % 4 === 0 ? 35 : i % 2 ? -1 : 0,
  balanceAfter: 32,
  label: i % 4 === 0 ? '购买畅享套餐' : i % 2 ? '生成作品' : '每日免费创作',
  createdAt: new Date(Date.UTC(2026, 9, 13, 12 - i)).toISOString(),
}));
function fixture(path) {
  if (path.endsWith('/account')) return account;
  if (path.endsWith('/credits/packages'))
    return {
      packages: creditPackages,
      paymentProvider: 'mock',
      purchaseEnabled: true,
      creditsEnabled: true,
      freeDaily: 3,
    };
  if (path.endsWith('/credits/ledger')) return { entries: ledger };
  if (path.endsWith('/styles')) return { generationEnabled: false, notice: '创作服务配置完成后开放生成' };
  if (path.endsWith('/auth/dev'))
    return { token: 'layout-only-token', expiresAt: new Date(Date.now() + 3600000).toISOString() };
  if (path.endsWith('/calendar')) return { month: '2026-10', date: '2026-10-13' };
  if (path.endsWith('/works/groups')) return { groups };
  if (path.endsWith('/works'))
    return {
      works: [work, { ...work, id: 'layout-second' }],
      total: 2,
      nextCursor: null,
      dateLabel: '10月13日',
      weekdayLabel: '周二',
    };
  if (path.includes('/works/')) return work;
  if (path.includes('/generations/'))
    return {
      id: 'layout-job',
      status: 'failed',
      styleId: 'watercolor',
      sourceUrl: '/assets/photo.jpg',
      sourceAssetId: 'layout-source',
      preferredExportVariant: 'composite',
      error: { message: '连接未完成，请重试。', retryable: true },
    };
  if (path.endsWith('/generations')) return null;
  if (path.includes('/assets/'))
    return { id: 'layout-source', state: 'ready', previewUrl: '/assets/photo.jpg' };
  return null;
}
const server = createServer(async (req, res) => {
  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path.startsWith('/api/')) {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ data: fixture(path) }));
      return;
    }
    if (path.startsWith('/assets/')) {
      const name = path.slice(8);
      if (
        ![
          'cover-cutout.png',
          'cover.jpg',
          'paper.jpg',
          'photo.jpg',
          'lineart.jpg',
          'watercolor.jpg',
          'collage.jpg',
          'doodle.jpg',
          'blackboard.jpg',
          'crayon.jpg',
          'oilpaint.jpg',
          'tag.jpg',
          'tile.jpg',
          'newspaper.jpg',
          'gentle-sign.jpg',
          'comic-angel.jpg',
          'red-masthead.jpg',
          'sugar-rush.jpg',
          'sketch-diary.jpg',
          'geometric-storybook.jpg',
          'logo.png',
        ].includes(name)
      )
        throw Error('asset');
      res.setHeader('Content-Type', name.endsWith('.png') ? 'image/png' : 'image/jpeg');
      res.end(await readFile(join('apps/miniprogram/src/assets', name)));
      return;
    }
    const files = {
      '/preview': 'index.html',
      '/preview/runtime.js': 'runtime.js',
      '/preview/pages.js': 'pages.js',
    };
    if (!files[path]) {
      res.statusCode = 404;
      res.end();
      return;
    }
    res.setHeader('Content-Type', path === '/preview' ? 'text/html' : 'application/javascript');
    res.end(await readFile(join('dist/preview', files[path])));
  } catch (e) {
    res.statusCode = 500;
    res.end(String(e.message));
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + server.address().port;
const browser = await playwright.chromium.launch({ headless: true, executablePath: browserPath });
const results = [];
try {
  const selectedDevices = process.env.LUMI_CHECK_DEVICES?.split(',');
  const selectedScenarios = process.env.LUMI_CHECK_SCENARIOS?.split(',');
  for (const device of deviceProfiles.filter((d) => !selectedDevices || selectedDevices.includes(d.id))) {
    const context = await browser.newContext({
      viewport: { width: 1300, height: 1250 },
      timezoneId: 'Asia/Shanghai',
    });
    const page = await context.newPage();
    const errors = [];
    let missingImageRequests = 0;
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (req) => {
      if (req.url().includes('/assets/missing.jpg')) missingImageRequests++;
    });
    await page.goto(base + '/preview');
    await page.evaluate((id) => window.lumiSetDevice(id), device.id);
    const scenarios = [
      ['cover', 'pages/cover/index'],
      ['inspiration', 'pages/inspiration/index'],
      ['crayon-style', 'pages/inspiration/index'],
      ['oilpaint-style', 'pages/inspiration/index'],
      ['oilpaint-create', 'pages/create/index?styleId=oilpaint'],
      ['gentle-sign-style', 'pages/inspiration/index'],
      ['gentle-sign-create', 'pages/create/index?styleId=gentle-sign'],
      ['comic-angel-style', 'pages/inspiration/index'],
      ['comic-angel-create', 'pages/create/index?styleId=comic-angel'],
      ['red-masthead-style', 'pages/inspiration/index'],
      ['red-masthead-create', 'pages/create/index?styleId=red-masthead'],
      ['sketch-diary-style', 'pages/inspiration/index'],
      ['sketch-diary-create', 'pages/create/index?styleId=sketch-diary'],
      ['sugar-rush-style', 'pages/inspiration/index'],
      ['sugar-rush-create', 'pages/create/index?styleId=sugar-rush'],
      ['geometric-storybook-style', 'pages/inspiration/index'],
      ['geometric-storybook-create', 'pages/create/index?styleId=geometric-storybook'],
      ['geometric-storybook-ready', 'pages/create/index?styleId=geometric-storybook'],
      ['geometric-storybook-sheet', 'pages/create/index?styleId=geometric-storybook'],
      ['newspaper-style', 'pages/inspiration/index'],
      ['newspaper-create', 'pages/create/index?styleId=newspaper'],
      ['tile-style', 'pages/inspiration/index'],
      ['tile-create', 'pages/create/index?styleId=tile'],
      ['tag-style', 'pages/inspiration/index'],
      ['tag-create', 'pages/create/index?styleId=tag'],
      ['tag-ready', 'pages/create/index?styleId=tag'],
      ['tag-sheet', 'pages/create/index?styleId=tag'],
      ['create', 'pages/create/index'],
      ['blackboard-create', 'pages/create/index?styleId=blackboard'],
      ['crayon-create', 'pages/create/index?styleId=crayon'],
      ['generating', 'pages/generating/index?jobId=layout-job'],
      ['result', 'pages/result/index?workId=layout-work'],
      ['works', 'pages/works/index'],
      ['album', 'pages/album/index?date=2026-10-13&timeZone=Asia%2FShanghai'],
      ['create-error', 'pages/create/index'],
      ['create-settings', 'pages/create/index'],
      ['create-ready', 'pages/create/index'],
      ['style-sheet', 'pages/create/index'],
      ['privacy-sheet', 'pages/create/index'],
      ['date-sheet', 'pages/album/index?date=2026-10-13&timeZone=Asia%2FShanghai'],
      ['cover-scroll', 'pages/cover/index'],
      ['cover-start', 'pages/cover/index'],
      ['result-image-error', 'pages/result/index?workId=layout-work'],
      ['profile', 'pages/profile/index'],
      ['purchase-sheet', 'pages/profile/index'],
      ['paid-sheet', 'pages/profile/index'],
      ['ledger-sheet', 'pages/profile/index'],
    ];
    for (const [name, route] of scenarios) {
      if (selectedScenarios && !selectedScenarios.includes(name)) continue;
      await page.evaluate((route) => window.lumiNavigate(route), route);
      await page.waitForTimeout(80);
      if (['crayon-style', 'oilpaint-style', 'tag-style', 'tile-style', 'newspaper-style', 'gentle-sign-style', 'comic-angel-style', 'red-masthead-style', 'sugar-rush-style', 'sketch-diary-style', 'geometric-storybook-style'].includes(name))
        await page.locator(`.style-tile[data-style="${name.replace('-style', '')}"]`).scrollIntoViewIfNeeded();
      if (name === 'cover-start') {
        await page.locator('.home-cta').click();
        await page.waitForFunction(() => window.getCurrentPages().at(-1).route === 'pages/inspiration/index');
      }
      if (name === 'cover-scroll') {
        const phone = await page.locator('.phone-content').boundingBox();
        await page.mouse.move(phone.x + phone.width / 2, phone.y + phone.height / 2);
        await page.mouse.wheel(0, 600);
        await page.waitForTimeout(80);
      }
      if (name === 'result-image-error')
        await page.waitForFunction(() => {
          const p = window.getCurrentPages().at(-1);
          return p.data.work?.id && p.data.loading === false;
        });
      await page.evaluate(async (name) => {
        const p = window.getCurrentPages().at(-1);
        if (name === 'create-error')
          p.setData({ error: '网络连接未完成，请稍后重试或更换照片。', state: 'uploadFailed' });
        if (name === 'create-settings') p.setData({ viewPart: 'settings' });
        if (name === 'create-ready' || name === 'tag-ready' || name === 'geometric-storybook-ready') p.setData({ state: 'ready', preview: '/assets/photo.jpg' });
        if (name === 'style-sheet' || name === 'tag-sheet' || name === 'geometric-storybook-sheet') p.openStyle();
        if (name === 'privacy-sheet') p.setData({ privacyRequested: true });
        if (name === 'date-sheet') await p.openDate();
        if (name === 'purchase-sheet') p.openPurchase();
        if (name === 'paid-sheet') p.setData({ sheet: 'paid', paidCredits: 35 });
        if (name === 'ledger-sheet') await p.openLedger();
        if (name === 'result-image-error')
          p.setData({ work: { ...p.data.work, paintingUrl: '/assets/missing.jpg' } });
      }, name);
      await page.waitForTimeout(80);
      await page.evaluate(() => document.fonts.ready);
      // Measure the settled layout: entrance transforms are decorative.
      await page.evaluate(() => {
        for (const a of document.getAnimations?.() || [])
          if (a.effect?.getComputedTiming().endTime !== Infinity) a.finish();
      });
      if (['crayon-style', 'oilpaint-style', 'tag-style', 'tile-style', 'newspaper-style', 'gentle-sign-style', 'comic-angel-style', 'red-masthead-style', 'sugar-rush-style', 'sketch-diary-style', 'geometric-storybook-style'].includes(name)) {
        await page.locator('.inspiration-scroll').evaluate(el => { el.scrollTop = el.scrollHeight; });
        await page.waitForTimeout(40);
      }
      if (name === 'tag-sheet' || name === 'geometric-storybook-sheet') {
        await page.locator('.style-options').evaluate(el => { el.scrollTop = el.scrollHeight; });
        await page.waitForTimeout(40);
      }
      let imageReady = true;
      let imageFailureStable = true;
      if (name === 'result-image-error') {
        await page.waitForFunction(() => window.getCurrentPages().at(-1).data.imageFailed);
        const count = missingImageRequests;
        await page.waitForTimeout(400);
        imageFailureStable = missingImageRequests === count && count <= 3;
      }
      try {
        if (name !== 'result-image-error')
          await page.waitForFunction(
            () =>
              [...document.querySelectorAll('.phone-content img')].every(
                (img) => !img.getBoundingClientRect().width || (img.complete && img.naturalWidth > 0),
              ),
            {},
            { timeout: 5000 },
          );
      } catch {
        imageReady = false;
      }
      const geometry = await page.evaluate(
        ({ asset, imageReady, imageFailureStable }) => {
          const root = document.querySelector('.phone-content'),
            pageRoot = document.querySelector('#page-root .page');
          const r = root.getBoundingClientRect(),
            main = pageRoot.getBoundingClientRect();
          const issues = [];
          if (root.scrollTop || pageRoot.scrollTop)
            issues.push({ problem: 'fixed phone page scrolled vertically' });
          if (!imageReady) issues.push({ problem: 'image did not load completely' });
          if (!imageFailureStable) issues.push({ problem: 'failed image entered a redraw/request loop' });
          for (const button of root.querySelectorAll('button')) {
            const b = button.getBoundingClientRect(),
              style = getComputedStyle(button);
            if (!b.width || !b.height || style.display === 'none' || style.visibility === 'hidden') continue;
            const scroll = button.closest('.style-options');
            if (scroll) {
              const clip = scroll.getBoundingClientRect();
              // Native scroll-view deliberately contains options outside its visible area.
              if (b.top < clip.top || b.bottom > clip.bottom) continue;
            }
            const label = button.textContent.trim();
            if (b.left < r.left - 1 || b.right > r.right + 1 || b.top < r.top - 1 || b.bottom > r.bottom + 1)
              issues.push({
                label,
                problem: 'outside viewport',
                box: { left: b.left - r.left, top: b.top - r.top, width: b.width, height: b.height },
              });
            if (button.scrollHeight > button.clientHeight + 2)
              issues.push({
                label,
                problem: 'clipped button text',
                scroll: button.scrollHeight,
                client: button.clientHeight,
              });
            const sheet = button.closest('.sheet');
            if (sheet) {
              const s = sheet.getBoundingClientRect();
              if (b.top < s.top - 1 || b.bottom > s.bottom + 1)
                issues.push({ label, problem: 'clipped by fixed sheet' });
            }
          }
          if (pageRoot.scrollHeight > pageRoot.clientHeight + 2)
            issues.push({
              problem: 'page contents exceed fixed height',
              scroll: pageRoot.scrollHeight,
              client: pageRoot.clientHeight,
            });
          for (const style of ['tag', 'comic-angel', 'red-masthead', 'sugar-rush', 'sketch-diary', 'geometric-storybook']) {
            const label = root.querySelector(`.style-tile[data-style="${style}"] .tile-label`);
            if (label && label.scrollWidth > label.clientWidth + 1)
              issues.push({ problem: `${style} style name is truncated`, scroll: label.scrollWidth, client: label.clientWidth });
          }
          const inspirationScroll = root.querySelector('.inspiration-scroll');
          const lastTile = [...root.querySelectorAll('.style-tile[data-style]')].at(-1);
          if (lastTile && inspirationScroll && inspirationScroll.scrollTop >= inspirationScroll.scrollHeight - inspirationScroll.clientHeight - 2) {
            const tile = lastTile.getBoundingClientRect(), clip = inspirationScroll.getBoundingClientRect();
            const tab = root.querySelector('.tabbar')?.getBoundingClientRect();
            if (tile.top < Math.max(r.top, clip.top) - 1 || tile.bottom > Math.min(r.bottom, clip.bottom, tab?.top ?? r.bottom) + 1)
              issues.push({ problem: 'last style card is clipped at end of style list' });
          }
          let coverDensity;
          if (pageRoot.classList.contains('cover')) {
            const visual = pageRoot.querySelector('.cover-visual').getBoundingClientRect();
            const art = pageRoot.querySelector('.cover-visual img');
            const a = art.getBoundingClientRect();
            const scale = Math.min(a.width / art.naturalWidth, a.height / art.naturalHeight);
            const paintedHeight = art.naturalHeight * scale,
              paintedWidth = art.naturalWidth * scale;
            const emptyBand = Math.max(0, visual.height - paintedHeight);
            const emptySides = Math.max(0, visual.width - paintedWidth);
            coverDensity = {
              emptyBand: Math.round(emptyBand),
              emptySides: Math.round(emptySides),
              fittedWidth: Math.round(paintedWidth),
              fittedHeight: Math.round(paintedHeight),
              fraction: Number((emptyBand / main.height).toFixed(4)),
            };
            if (coverDensity.fraction > (pageRoot.classList.contains('cover-wide') ? 0.3 : 0.08))
              issues.push({ problem: 'excess cover letterboxing', ...coverDensity });
            if (a.width > visual.width + 1) issues.push({ problem: 'cover artwork cropped horizontally' });
            const content = {
              left: a.left + (a.width - paintedWidth) / 2 + asset.bounds.left * scale,
              top: a.top + (a.height - paintedHeight) / 2 + asset.bounds.top * scale,
              right: a.left + (a.width - paintedWidth) / 2 + asset.bounds.right * scale,
              bottom: a.top + (a.height - paintedHeight) / 2 + asset.bounds.bottom * scale,
            };
            if (
              content.left < main.left - 1 ||
              content.right > main.right + 1 ||
              content.top < main.top - 1 ||
              content.bottom > main.bottom + 1
            )
              issues.push({ problem: 'visible cover content clipped' });
            const footer = pageRoot.querySelector('.page-footer').getBoundingClientRect();
            if (!pageRoot.classList.contains('cover-wide') && content.bottom > footer.top - 4)
              issues.push({ problem: 'paper label overlaps creation footer' });
            const caption = pageRoot.querySelector('.page-footer .caption');
            if (caption.getBoundingClientRect().height === 0)
              issues.push({ problem: 'cover footer caption missing' });
            if (pageRoot.querySelector('.hero-title').getBoundingClientRect().height === 0)
              issues.push({ problem: 'cover title missing' });
          }
          for (const sheet of root.querySelectorAll('.sheet')) {
            if (sheet.scrollHeight > sheet.clientHeight + 2)
              issues.push({
                problem: 'sheet contents exceed fixed height',
                scroll: sheet.scrollHeight,
                client: sheet.clientHeight,
              });
          }
          return {
            issues,
            height: main.height,
            pageScroll: pageRoot.scrollHeight,
            bodyHeight: r.height,
            coverDensity,
          };
        },
        { asset: coverAsset, imageReady, imageFailureStable },
      );
      await page
        .locator('.phone-content')
        .screenshot({ path: join(output, device.id + '-' + name + '.png') });
      results.push({
        device: device.id,
        width: device.width,
        height: device.height,
        scenario: name,
        ...geometry,
        errors: [...errors],
      });
    }
    await context.close();
  }
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
const failed = results.filter((r) => r.issues.length || r.errors.length);
await writeFile(
  join(output, 'results.json'),
  JSON.stringify(
    {
      profiles: deviceProfiles.length,
      scenarios: results.length,
      failed: failed.length,
      coverAsset,
      results,
    },
    null,
    2,
  ),
);
console.log(
  JSON.stringify(
    {
      profiles: deviceProfiles.length,
      scenarios: results.length,
      failed: failed.length,
      failures: failed
        .slice(0, 16)
        .map((r) => ({ device: r.device, scenario: r.scenario, issues: r.issues, errors: r.errors })),
    },
    null,
    2,
  ),
);
if (failed.length) process.exitCode = 1;
