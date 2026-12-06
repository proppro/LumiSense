import 'dotenv/config';
import { execFileSync, spawn } from 'node:child_process';
import { planLanEnv } from './lan-ip.mjs';

const mode = process.argv[2];
if (mode !== 'build' && mode !== 'dev') throw new Error('Usage: node scripts/run-lan.mjs <build|dev>');
const lan = planLanEnv();
const env = { ...process.env, ...lan };
// Print origins only, not URL credentials, queries, or environment values such as API keys.
const apiOrigin = new URL(lan.MINI_API_BASE_URL).origin;
const publicOrigin = new URL(lan.PUBLIC_BASE_URL).origin;
execFileSync(process.execPath, ['scripts/build-mini.mjs'], { stdio: 'inherit', env });
console.log(`LAN Mini Program build ready: API origin ${apiOrigin}`);

if (mode === 'dev') {
  console.log(`Starting the LAN API (${publicOrigin}). Use only on a trusted local network.`);
  const child = spawn(process.execPath, ['--import', 'tsx', 'apps/api/src/server.ts'], { stdio: 'inherit', env });
  // On Windows the shared console delivers Ctrl+C / Ctrl+Break to the API directly.
  // Sending these with child.kill() on Windows would force termination instead.
  const signals = process.platform === 'win32' ? ['SIGINT', 'SIGBREAK'] : ['SIGINT', 'SIGTERM'];
  const handlers = signals.map((signal) => {
    const handle = () => {
      if (process.platform !== 'win32') child.kill(signal);
    };
    process.on(signal, handle);
    return [signal, handle];
  });
  const result = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code) => resolve(code ?? 1));
  }).finally(() => {
    for (const [signal, handle] of handlers) process.off(signal, handle);
  });
  process.exitCode = result;
}
