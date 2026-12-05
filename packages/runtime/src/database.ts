import { Pool } from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { readFile, readdir, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { lock } from 'proper-lockfile';
import type { Config } from './config.js';
export type Row = Record<string, any>;
export interface Sql {
  query<T extends Row = Row>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}
export interface Database extends Sql {
  transaction<T>(fn: (tx: Sql) => Promise<T>, readOnly?: boolean): Promise<T>;
  close(): Promise<void>;
}
export async function database(c: Config): Promise<Database> {
  if (c.databaseUrl) {
    const pool = new Pool({ connectionString: c.databaseUrl });
    return {
      query: async (sql, p = []) => pool.query(sql, p),
      transaction: async (fn, ro = false) => {
        const client = await pool.connect();
        try {
          await client.query(ro ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN');
          const r = await fn(client);
          await client.query('COMMIT');
          return r;
        } catch (e) {
          await client.query('ROLLBACK');
          throw e;
        } finally {
          client.release();
        }
      },
      close: () => pool.end(),
    };
  }
  let release: (() => Promise<void>) | undefined;
  if (c.localDbPath !== 'memory') {
    await mkdir(c.localDbPath, { recursive: true });
    try {
      release = await lock(c.localDbPath, { stale: 30000, update: 10000, retries: 0 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ELOCKED')
        throw new Error(`Local database is already in use: ${c.localDbPath}. Stop the existing API before starting another instance.`, { cause: error });
      throw error;
    }
  }
  let db: PGlite;
  try {
    db = new PGlite(c.localDbPath === 'memory' ? 'memory://' : c.localDbPath);
    await db.waitReady;
  } catch (error) {
    await release?.();
    throw new Error(`Local database could not be opened: ${c.localDbPath}. Preserve this directory for recovery.`, { cause: error });
  }
  let closing: Promise<void> | undefined;
  return {
    query: async (sql, p = []) => db.query(sql, p),
    transaction: async (fn, ro = false) =>
      db.transaction(async (tx) => {
        if (ro) await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
        return fn({ query: (sql, p = []) => tx.query(sql, p) });
      }),
    close: () => closing ??= (async () => {
      await db.close();
      await release?.();
    })(),
  };
}
export async function migrate(db: Database) {
  await db.query(
    'CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz DEFAULT now())',
  );
  for (const name of (await readdir(resolve('db/migrations'))).filter((n) => n.endsWith('.sql')).sort()) {
    if ((await db.query('SELECT name FROM schema_migrations WHERE name=$1', [name])).rows.length) continue;
    const sql = await readFile(resolve('db/migrations', name), 'utf8');
    await db.transaction(async (tx) => {
      await tx.query('LOCK TABLE schema_migrations IN EXCLUSIVE MODE');
      if ((await tx.query('SELECT name FROM schema_migrations WHERE name=$1', [name])).rows.length) return;
      for (const statement of sql
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean))
        await tx.query(statement);
      await tx.query('INSERT INTO schema_migrations(name) VALUES($1)', [name]);
    });
  }
}
