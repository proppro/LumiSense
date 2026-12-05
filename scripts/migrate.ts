import { loadConfig } from '../packages/runtime/src/config.js';
import { database, migrate } from '../packages/runtime/src/database.js';
const db = await database(loadConfig());
await migrate(db);
await db.close();
console.log('Database migrations applied');
