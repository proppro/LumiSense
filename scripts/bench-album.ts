// Run with pnpm exec tsx scripts/bench-album.ts. No external storage, API or database.
import { performance } from 'node:perf_hooks';
import { WorkService } from '../apps/api/src/services/works.js';
import { AssetService } from '../packages/runtime/src/assets.js';
import { loadConfig } from '../packages/runtime/src/config.js';
import { database, migrate, type Database, type Sql } from '../packages/runtime/src/database.js';
import { id } from '../packages/domain/src/index.js';

const config = loadConfig({ env: 'test', localDbPath: 'memory', databaseUrl: '' });
const db = await database(config);
try {
  await migrate(db);
  const owner = id();
  await db.query('INSERT INTO users(id,wechat_open_id) VALUES($1,$2)', [owner, owner]);
  await db.query(`CREATE TEMP TABLE sample AS SELECT n,gen_random_uuid() AS job,
    gen_random_uuid() AS thumb,gen_random_uuid() AS art FROM generate_series(1,50) n`);
  await db.query(
    `INSERT INTO assets(id,owner_id,role,object_key,mime_type,state)
    SELECT thumb,$1::uuid,'thumbnail',thumb::text,'image/jpeg','ready' FROM sample UNION ALL
    SELECT art,$1::uuid,'painting',art::text,'image/jpeg','ready' FROM sample`,
    [owner],
  );
  await db.query(
    `INSERT INTO generation_jobs(id,owner_id,source_asset_id,style_id,style_version,
    template_version,prompt_version,model,seed,generation_config,status,idempotency_key,request_hash)
    SELECT job,$1,art,'watercolor','1','1','1','mock',1,'{}','succeeded',job::text,'test' FROM sample`,
    [owner],
  );
  await db.query(
    `INSERT INTO works(id,owner_id,generation_job_id,source_asset_id,painting_asset_id,
    composite_asset_id,thumbnail_asset_id,style_id,style_name_snapshot,style_subtitle_snapshot,template_version,created_at)
    SELECT gen_random_uuid(),$1,job,art,art,art,thumb,'watercolor','水彩','水彩画','1','2026-12-01T12:00Z' FROM sample`,
    [owner],
  );

  let queries = 0,
    assetQueries = 0;
  const counted = (sql: Sql): Sql => ({
    query(statement, params) {
      queries++;
      if (/FROM assets/i.test(statement)) assetQueries++;
      return sql.query(statement, params);
    },
  });
  const measured: Database = {
    ...counted(db),
    transaction: (fn, ro) => db.transaction((tx) => fn(counted(tx)), ro),
    close: db.close,
  };
  const unused = async (): Promise<never> => {
    throw new Error('Unexpected storage access');
  };
  const service = new WorkService(
    measured,
    new AssetService(measured, { get: unused, put: unused, delete: unused }, config),
  );
  for (const limit of [1, 20, 50]) {
    const times: number[] = [];
    for (let i = 0; i < 35; i++) {
      queries = assetQueries = 0;
      const start = performance.now();
      const result = await service.album(owner, '2026-12-01', 'UTC', limit);
      if (i >= 5) times.push(performance.now() - start);
      if (result.works.length !== limit || result.total !== 50) throw new Error('Unexpected page');
    }
    times.sort((a, b) => a - b);
    console.log({
      limit,
      queries,
      assetQueries,
      medianMs: ((times[14] + times[15]) / 2).toFixed(3),
      p95Ms: times[28].toFixed(3),
    });
  }
} finally {
  await db.close();
}
