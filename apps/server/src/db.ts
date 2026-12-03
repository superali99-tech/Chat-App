import pg from 'pg';
import { config } from './config.js';

// bigint (int8) → number (safe for our sequence ranges), numeric left as string
pg.types.setTypeParser(20, (v) => Number(v));
// date → 'YYYY-MM-DD' string: a JS Date at server-local midnight shifts the day when serialized as UTC
pg.types.setTypeParser(1082, (v) => v);

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: Number(process.env.DB_POOL_MAX ?? 20) });

export type Queryable = Pick<pg.PoolClient, 'query'>;

export async function q<T = any>(sql: string, params: unknown[] = [], client: Queryable = pool): Promise<T[]> {
  const r = await client.query(sql, params as any[]);
  return r.rows as T[];
}

export async function one<T = any>(sql: string, params: unknown[] = [], client: Queryable = pool): Promise<T | undefined> {
  const rows = await q<T>(sql, params, client);
  return rows[0];
}

export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
