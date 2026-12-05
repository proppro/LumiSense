import { build, context } from 'esbuild';
import { readdir, mkdir, copyFile, readFile, writeFile, rm, stat } from 'node:fs/promises';
import { join, resolve, relative } from 'node:path';
import 'dotenv/config';
import { validateMiniTemplates } from './validate-wxml.mjs';
import { miniProgramRoot } from './devtools-project.mjs';
const src = 'apps/miniprogram/src',
  out = 'dist/miniprogram';
// The homepage now draws on Canvas. Keep these legacy/preview fixtures in
// source for browser checks, but do not ship them to WeChat devices.
const previewOnly = new Set(['assets/cover-cutout.png', 'assets/cover.jpg', 'assets/photo.jpg']);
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
await mkdir(out, { recursive: true });
// Remove copies left by an earlier build as well as excluding new copies.
for (const file of previewOnly) await rm(join(out, file), { force: true });
for (const file of files.filter(
  (f) => !f.endsWith('.ts') && !previewOnly.has(relative(src, f).replaceAll('\\', '/')),
)) {
  const dest = join(out, file.slice(src.length + 1));
  await mkdir(join(dest, '..'), { recursive: true });
  if (file.endsWith('.wxss')) {
    let text = await readFile(file, 'utf8');
    if (text.includes("url('/assets/paper.jpg')")) {
      const paper = await readFile(join(src, 'assets/paper.jpg'));
      text = text.replaceAll(
        "url('/assets/paper.jpg')",
        `url('data:image/jpeg;base64,${paper.toString('base64')}')`,
      );
    }
    await writeFile(dest, text);
  } else await copyFile(file, dest);
}
const entryPoints = files.filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts'));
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
    __API_BASE__: JSON.stringify(process.env.MINI_API_BASE_URL || 'http://127.0.0.1:3000'),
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
if (process.env.APP_ENV === 'production' && process.env.MINI_DEV_AUTH !== 'false')
  throw new Error('Production mini build requires MINI_DEV_AUTH=false');
if (process.argv.includes('--watch')) {
  const ctx = await context(options);
  await ctx.watch();
  console.log('Watching TypeScript. Rebuild after WXML/WXSS changes.');
} else await build(options);
// Structural checks catch missing pages/components independently of a WeChat installation.
const app = JSON.parse(await readFile(join(src, 'app.json'), 'utf8'));
for (const p of app.pages)
  for (const ext of ['ts', 'json', 'wxml', 'wxss']) await readFile(join(src, p + '.' + ext));
console.log('Mini program ready: dist/miniprogram');
