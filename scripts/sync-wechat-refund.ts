import { CreditService } from '../packages/runtime/src/credits.js';
import { loadConfig } from '../packages/runtime/src/config.js';
import { database, migrate } from '../packages/runtime/src/database.js';

const outRefundNo = process.argv[2];
if (!outRefundNo) throw new Error('Usage: pnpm payments:sync-refund <merchant-refund-number>');
const config = loadConfig();
const db = await database(config);
try {
  await migrate(db);
  const order = await new CreditService(db, config).syncRefund(outRefundNo);
  console.log(JSON.stringify({ orderId: order.id, refundedFen: order.refundedFen }));
} finally {
  await db.close();
}
