import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from './db.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export async function migrate(log: (m: string) => void = console.log) {
  const dir = path.join(here, 'migrations');
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
  const lock = await pool.connect();
  try {
    await lock.query('SELECT pg_advisory_lock(424242)');
    const done = new Set((await lock.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
    const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
    for (const f of files) {
      if (done.has(f)) continue;
      const sql = await readFile(path.join(dir, f), 'utf8');
      log(`applying migration ${f}`);
      await lock.query('BEGIN');
      try {
        await lock.query(sql);
        await lock.query('INSERT INTO schema_migrations(name) VALUES ($1)', [f]);
        await lock.query('COMMIT');
      } catch (e) {
        await lock.query('ROLLBACK');
        throw e;
      }
    }
  } finally {
    await lock.query('SELECT pg_advisory_unlock(424242)').catch(() => {});
    lock.release();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  migrate()
    .then(() => {
      console.log('migrations complete');
      return pool.end();
    })
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}
