import { afterEach, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { database, type Database } from '../packages/runtime/src/database.js';
import { loadConfig } from '../packages/runtime/src/config.js';

const folders: string[] = [];
const connections: Database[] = [];
afterEach(async () => {
  await Promise.all(connections.splice(0).map(db => db.close()));
  await Promise.all(folders.splice(0).map(path => rm(path, { recursive: true, force: true })));
});

async function localConfig() {
  const folder = await mkdtemp(join(tmpdir(), 'lumisense-database-lifecycle-'));
  folders.push(folder);
  return loadConfig({ env: 'test', databaseUrl: '', localDbPath: join(folder, 'postgres') });
}

function serverProcess(path: string, port: number, signal?: string) {
  const source = "await import('./apps/api/src/server.ts');" + (signal ? `process.emit(${JSON.stringify(signal)});` : '');
  return new Promise<{ code: number | null; output: string }>((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', source], {
      cwd: process.cwd(),
      env: {
        ...process.env, APP_ENV: 'test', DATABASE_URL: '', LOCAL_DB_PATH: path,
        API_PORT: String(port), API_HOST: '127.0.0.1', GENERATION_ENABLED: 'false',
        PAYMENT_PROVIDER: 'none', EMBEDDED_WORKER: 'true',
      },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    const timeout = setTimeout(() => { child.kill(); reject(new Error('API process did not close')); }, 25000);
    child.once('error', error => { clearTimeout(timeout); reject(error); });
    child.once('exit', code => { clearTimeout(timeout); resolve({ code, output }); });
  });
}

it('rejects a second persistent database owner and reopens saved rows after close', async () => {
  const c = await localConfig();
  const first = await database(c);
  connections.push(first);
  await first.query('CREATE TABLE retained(value text)');
  await first.query("INSERT INTO retained VALUES('saved')");
  await expect(database(c)).rejects.toThrow('already in use');
  await first.close();
  const reopened = await database(c);
  connections.push(reopened);
  expect((await reopened.query('SELECT value FROM retained')).rows).toEqual([{ value: 'saved' }]);
}, 30000);

it('closes the database when the API cannot bind its port', async () => {
  const c = await localConfig();
  const busyPort = createServer();
  await new Promise<void>(resolve => busyPort.listen(0, '127.0.0.1', resolve));
  try {
    const port = (busyPort.address() as { port: number }).port;
    const result = await serverProcess(c.localDbPath, port);
    expect(result.code).toBe(1);
    expect(result.output).toContain('EADDRINUSE');
    const reopened = await database(c);
    connections.push(reopened);
    expect((await reopened.query('SELECT 1 AS ready')).rows).toEqual([{ ready: 1 }]);
  } finally {
    await new Promise<void>(resolve => busyPort.close(() => resolve()));
  }
}, 30000);

it('finishes database shutdown after the API receives an interrupt', async () => {
  const c = await localConfig();
  const result = await serverProcess(c.localDbPath, 0, 'SIGINT');
  expect(result.code, result.output).toBe(0);
  const reopened = await database(c);
  connections.push(reopened);
  expect((await reopened.query('SELECT 1 AS ready')).rows).toEqual([{ ready: 1 }]);
}, 30000);
