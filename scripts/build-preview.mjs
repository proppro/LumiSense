import { build } from 'esbuild';
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { validateMiniTemplates } from './validate-wxml.mjs';
import { deviceProfiles } from './device-profiles.mjs';
const pages = ['cover', 'inspiration', 'create', 'generating', 'result', 'works', 'album', 'profile'].map(
  (n) => 'pages/' + n + '/index',
);
const components = ['app-nav', 'state-panel', 'privacy-dialog']
  .map((n) => 'components/' + n + '/index')
  .concat('custom-tab-bar/index');
const src = 'apps/miniprogram/src';
await validateMiniTemplates(src);
await mkdir('dist/preview', { recursive: true });
const templates = {},
  styles = {};
for (const p of [...pages, ...components]) {
  templates[p] = await readFile(join(src, p + '.wxml'), 'utf8');
  styles[p] = await readFile(join(src, p + '.wxss'), 'utf8');
  if (p === 'pages/generating/index') {
    styles[p] = styles[p].replace('@import "./spring-travel.wxss";', await readFile(join(src, 'pages/generating/spring-travel.wxss'), 'utf8'));
  }
}
let base = await readFile(join(src, 'app.wxss'), 'utf8');
base = base.replace('@import "styles/tokens.wxss";', await readFile(join(src, 'styles/tokens.wxss'), 'utf8'));
base = base.replace(
  '@import "styles/components.wxss";',
  await readFile(join(src, 'styles/components.wxss'), 'utf8'),
);
base = base.replace('@import "styles/icons.wxss";', await readFile(join(src, 'styles/icons.wxss'), 'utf8'));
const css = (s) =>
  s
    .replace(/@import[^;]+;/g, '')
    .replace(/(-?\d*\.?\d+)rpx/g, (_, n) => 'calc(' + Number(n) + ' * var(--rpx, .5px))')
    .replace(/(^|[{},\s>+~])image(?=[{,\s>:.#])/g, '$1img')
    .replace(/(^|[{},\s>+~])view(?=[{,\s>:.#])/g, '$1div')
    .replace(/(^|[{},\s>+~])text(?=[{,\s>:.#])/g, '$1span')
    .replace(/(^|[{},\s])page(?=[{,\s])/g, '$1.phone-content');
const html = `<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>映感 · 工程预览</title><style>body{margin:0;background:#EAE6DF;font-family:system-ui}.shell{display:flex;justify-content:center;gap:40px;padding:28px;align-items:flex-start}.notes{width:240px;position:sticky;top:28px;color:#746D63}.notes h1{font-size:28px;color:#181818}.notes p{font-size:14px;line-height:1.8}.notes button{display:block;border:0;background:none;padding:9px 0;color:#817B74;cursor:pointer}.phone{width:393px;min-height:852px;background:#F5F5F7;border:7px solid #242424;border-radius:42px;box-shadow:0 25px 90px #9B918655;overflow:hidden;position:relative}.phone-content{width:393px;min-height:852px;position:relative;overflow:hidden}.system-bar{height:22px;display:flex;justify-content:space-between;padding:16px 27px 0;font-size:14px;font-weight:650}.capsule{position:absolute;right:14px;top:48px;width:82px;height:30px;border:1px solid #DDD;border-radius:30px;background:#F5F5F7;z-index:25;text-align:center;line-height:30px;font-size:20px}.toast{position:fixed;bottom:80px;left:50%;transform:translateX(-50%);background:#222;color:white;padding:12px 20px;border-radius:12px;z-index:120;max-width:280px}.phone-content div,.phone-content button,.phone-content img{box-sizing:border-box}button{cursor:pointer;border:0}img{object-fit:contain}picker{cursor:pointer}switch{display:inline-block}button[disabled]{cursor:default}.tabbar{position:sticky!important;bottom:0}.sheet-shade{position:absolute!important}.shell a{color:#675842}@media(max-width:740px){.shell{padding:0}.notes{display:none}.phone{border:0;width:100vw;border-radius:0;min-height:100vh}.phone-content{width:100%;min-height:100vh}}</style><style>${css(base)}</style><style>.phone{width:390px;min-height:0}.phone-content{width:var(--phone-width,390px);height:var(--phone-height,844px);min-height:0!important;overflow:hidden;--rpx:.52px}.system-bar{position:absolute;top:0;left:0;right:0;height:var(--status-height,44px);padding:0 20px;align-items:center;z-index:21;font-size:11px;pointer-events:none}.capsule{top:calc(var(--status-height,44px) + 6px);height:32px;line-height:30px;right:12px}.tabbar{position:absolute!important;bottom:0}.sheet-shade{position:absolute!important;inset:0}.notes select{display:block;width:100%;margin:8px 0 16px;padding:8px;border-radius:8px}.notes label{font-size:13px;color:#665D54}.phone-content input[type=checkbox]{appearance:none;-webkit-appearance:none;position:relative;flex:none;width:51px;height:31px;margin:0;border-radius:16px;background:#E9E9EB;transition:background .25s;cursor:pointer}.phone-content input[type=checkbox]::after{content:'';position:absolute;top:2px;left:2px;width:27px;height:27px;border-radius:50%;background:#fff;box-shadow:0 3px 8px rgba(0,0,0,.15),0 1px 1px rgba(0,0,0,.16);transition:transform .3s cubic-bezier(.32,.72,0,1)}.phone-content input[type=checkbox]:checked{background:#34C759}.phone-content input[type=checkbox]:checked::after{transform:translateX(20px)}@media(max-width:740px){.phone{width:var(--phone-width,390px)!important}.phone-content{width:var(--phone-width,390px);min-height:0!important}}</style><style id="route-style"></style><div class="shell"><aside class="notes"><h1>映感 LumiSense</h1><label>屏幕尺寸<select id="device-picker" onchange="lumiSetDevice(this.value)">${deviceProfiles.map((d) => '<option value="' + d.id + '" ' + (d.id === 'iphone' ? 'selected' : '') + '>' + d.name + '</option>').join('')}</select></label><p>微信小程序的开发预览。页面使用实际 WXML、WXSS 与 TypeScript 逻辑，接口连接本地服务。</p><button onclick="lumiNavigate('pages/cover/index')">00 · 品牌封面</button><button onclick="lumiNavigate('pages/inspiration/index')">01 · 灵感样式</button><button onclick="lumiNavigate('pages/create/index')">02 · 上传创作</button><button onclick="lumiNavigate('pages/works/index')">05 · 我的作品</button><button onclick="lumiNavigate('pages/profile/index')">06 · 个人中心</button><p>生图服务只有配置火山方舟（Seedream）密钥后才开放。此预览不模拟生成成功。</p><p>微信相册、隐私授权、手势与分享需另做真机验证。</p></aside><main class="phone"><div class="phone-content"><div class="system-bar"><span>9:41</span><span>▮▮▮　◉　▰</span></div><div class="capsule">•••　◉</div><div id="page-root"></div><div id="tab-root"></div></div></main></div><script>window.__preview=${JSON.stringify({ pages, components, templates, devices: deviceProfiles, styles: Object.fromEntries(Object.entries(styles).map(([k, v]) => [k, css(v)])) })};</script><script src="/preview/runtime.js"></script><script src="/preview/pages.js"></script><script>lumiSetDevice('iphone');lumiNavigate('pages/cover/index');</script></html>`;
await writeFile(
  'dist/preview/index.html',
  html
    .replace('<div id="page-root"></div>', '<div id="page-root"></div><div id="home-indicator"></div>')
    .replace(
      '<div class="shell">',
      '<style>.capsule{background:transparent}#home-indicator{position:absolute;bottom:8px;left:50%;transform:translateX(-50%);width:32%;height:4px;border-radius:6px;background:#181818;z-index:22;pointer-events:none}</style><div class="shell">',
    ),
);
// Bundle page artwork for the engineering preview. A phone reads these files
// from its local package; previewing them should not require an API deployment.
const localImages = {};
for (const match of templates['pages/generating/index'].matchAll(/src="(\/assets\/spring-[^"]+)"/g)) {
  const path = match[1];
  if (!(path in localImages)) {
    const mime = path.endsWith('.png') ? 'image/png' : 'image/jpeg';
    const bytes = await readFile(join(src, path.slice(1)));
    localImages[path] = 'data:' + mime + ';base64,' + bytes.toString('base64');
  }
}
await writeFile('dist/preview/runtime.js',
  'window.__preview.localImages=' + JSON.stringify(localImages) + ';\n' +
  await readFile('scripts/preview-runtime.js', 'utf8'));
const imports = ['app', ...pages, ...components]
  .map((p) => `import '../apps/miniprogram/src/${p}.ts';`)
  .join('\n');
await writeFile('scripts/.preview-entry.ts', imports);
await build({
  entryPoints: ['scripts/.preview-entry.ts'],
  outfile: 'dist/preview/pages.js',
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: 'es2020',
  define: { __API_BASE__: 'location.origin', __DEV_AUTH__: 'true' },
  logLevel: 'warning',
});
console.log('Browser engineering preview: /preview');
