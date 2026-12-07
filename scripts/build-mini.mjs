import { build, context } from 'esbuild';
import { readdir, mkdir, copyFile, readFile, rm, stat } from 'node:fs/promises';
import { join, resolve, relative } from 'node:path';
import 'dotenv/config';
import { validateMiniTemplates } from './validate-wxml.mjs';
import { miniProgramRoot } from './devtools-project.mjs';
const src = 'apps/miniprogram/src',
  out = 'dist/miniprogram';
const app = JSON.parse(await readFile(join(src, 'app.json'), 'utf8'));
const watch = process.argv.includes('--watch');
const apiBase = (process.env.MINI_API_BASE_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
if (process.env.APP_ENV === 'production') {
  if (process.env.MINI_DEV_AUTH !== 'false') throw new Error('Production mini build requires MINI_DEV_AUTH=false');
  const url = new URL(apiBase);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      /^(?:localhost|.*\.localhost|127\.|0\.|\[::1\]$)/i.test(url.hostname))
    throw new Error('Production mini build requires a public HTTPS MINI_API_BASE_URL');
}
const project = JSON.parse(await readFile('project.config.json', 'utf8'));
if (miniProgramRoot(process.cwd(), project) !== resolve(out))
  throw new Error('project.config.json must point miniprogramRoot to dist/miniprogram/');
async function walk(dir) {
  const files = [];
  for (const item of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, item.name);
    if (item.isDirectory()) files.push(...(await walk(p)));
    else files.push(p);
  }
  return files;
}
const files = await walk(src);
await validateMiniTemplates(src);
// Validate page files before replacing a previous build.
for (const page of app.pages)
  for (const ext of ['ts', 'json', 'wxml', 'wxss']) await readFile(join(src, page + '.' + ext));
if (!watch) await rm(out, { recursive: true, force: true });
for (const file of files.filter((file) => !file.endsWith('.ts'))) {
  const dest = join(out, relative(src, file));
  await mkdir(join(dest, '..'), { recursive: true });
  await copyFile(file, dest);
}
// Helper modules are bundled into app, page and component entry points.
const entryPoints = [
  join(src, 'app.ts'),
  ...app.pages.map((page) => join(src, page + '.ts')),
  ...Object.values(app.usingComponents ?? {}).map((component) => join(src, component.replace(/^\//, '') + '.ts')),
  ...(app.tabBar?.custom ? [join(src, 'custom-tab-bar/index.ts')] : []),
];
async function checkPackageSize() {
  const sizes = await Promise.all(
    (await walk(out)).map(async (file) => ({ file: relative(out, file), bytes: (await stat(file)).size })),
  );
  const total = sizes.reduce((sum, item) => sum + item.bytes, 0);
  // This checks local build files, not WeChat's final compiled upload size.
  // Leave headroom for native compilation before the 2 MiB upload limit.
  const budget = Math.floor(1.8 * 1024 * 1024);
  if (total > budget) {
    const largest = sizes.sort((a, b) => b.bytes - a.bytes).slice(0, 5);
    throw new Error(
      `Mini program files ${(total / 1024).toFixed(1)} KiB exceed the 1.8 MiB build budget. ` +
        'Reduce assets or split packages before device preview. Largest files: ' +
        largest.map((item) => `${item.file} (${(item.bytes / 1024).toFixed(1)} KiB)`).join(', '),
    );
  }
  console.log(`Mini program files: ${(total / 1024).toFixed(1)} KiB / 1843.2 KiB build budget`);
}
const options = {
  entryPoints,
  outdir: out,
  outbase: src,
  bundle: true,
  platform: 'neutral',
  format: 'cjs',
  target: 'es2018',
  define: {
    __API_BASE__: JSON.stringify(apiBase),
    __DEV_AUTH__: String(process.env.MINI_DEV_AUTH !== 'false'),
  },
  logLevel: 'info',
  plugins: [
    {
      name: 'mini-package-budget',
      setup(build) {
        build.onEnd(async (result) => {
          if (!result.errors.length) await checkPackageSize();
        });
      },
    },
  ],
};
if (watch) {
  const ctx = await context(options);
  await ctx.watch();
  console.log('Watching TypeScript. Rebuild after WXML/WXSS changes.');
} else await build(options);
console.log('Mini program ready: dist/miniprogram');
