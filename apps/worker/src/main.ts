import { loadConfig } from '../../../packages/runtime/src/config.js';
import { database, migrate } from '../../../packages/runtime/src/database.js';
import { storage } from '../../../packages/storage/src/index.js';
import { AssetService } from '../../../packages/runtime/src/assets.js';
import { Worker } from './processor.js';
const c = loadConfig();
if (!c.databaseUrl)
  throw new Error('Separate worker requires DATABASE_URL; local PGlite uses pnpm dev embedded worker');
const db = await database(c);
await migrate(db);
const worker = new Worker(db, new AssetService(db, storage(c), c));
worker.start();
for (const event of ['SIGINT', 'SIGTERM'])
  process.once(event, async () => {
    await worker.stop();
    await db.close();
    process.exit(0);
  });
