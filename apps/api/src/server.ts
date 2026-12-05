import { loadConfig } from '../../../packages/runtime/src/config.js';
import { database, migrate, type Database } from '../../../packages/runtime/src/database.js';
import { storage } from '../../../packages/storage/src/index.js';
import { createApp } from './app.js';
import { Worker } from '../../worker/src/processor.js';
const c = loadConfig();
let db: Database | undefined;
let app: Awaited<ReturnType<typeof createApp>>['app'] | undefined;
let worker: Worker | undefined;
let stopping = false;
let closing: Promise<void> | undefined;

async function start() {
  db = await database(c);
  if (stopping) return;
  await migrate(db);
  const context = await createApp(c, db, storage(c));
  app = context.app;
  if (stopping) return;
  const host = process.env.API_HOST?.trim() || (c.env === 'production' ? '0.0.0.0' : '127.0.0.1');
  await app.listen({ port: c.port, host });
  worker = c.embeddedWorker ? new Worker(db, context.assets) : undefined;
  worker?.start();
}

const startup = start();
function shutdown() {
  stopping = true;
  return closing ??= (async () => {
    await startup.catch(() => {});
    try {
      await app?.close();
    } finally {
      try {
        await worker?.stop();
      } finally {
        await db?.close();
      }
    }
  })();
}

for (const event of ['SIGINT', 'SIGTERM', ...(process.platform === 'win32' ? ['SIGBREAK'] : [])])
  process.on(event, () => {
    void shutdown().catch(error => {
      console.error('Server shutdown failed:', error);
      process.exitCode = 1;
    });
  });

try {
  await startup;
} catch (error) {
  console.error('Server startup failed:', error);
  process.exitCode = 1;
  await shutdown();
}
