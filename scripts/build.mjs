import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
execFileSync(process.execPath, ['scripts/assets.mjs'], { stdio: 'inherit' });
await build({
  entryPoints: ['apps/api/src/server.ts', 'apps/worker/src/main.ts'],
  outdir: 'dist/server',
  outbase: 'apps',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  packages: 'external',
  sourcemap: true,
  logLevel: 'info',
});
execFileSync(process.execPath, ['scripts/build-mini.mjs'], { stdio: 'inherit' });
execFileSync(process.execPath, ['scripts/build-preview.mjs'], { stdio: 'inherit' });
