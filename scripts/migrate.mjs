import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';
import mysql from 'mysql2/promise';
import {
  describeDbTarget,
  detectDialect,
  mysqlConnectionUri,
  pgClientConfig,
  resolveDatabaseUrl,
} from '../server/db/connection.js';

const url = resolveDatabaseUrl({ forMigrate: true }) || resolveDatabaseUrl();
const dialect = detectDialect(url);

if (!url) {
  console.log('migrate: nothing to do (no database URL)');
  process.exit(0);
}

console.log(`migrate: target=${describeDbTarget(url)} dialect=${dialect}`);

if (dialect === 'mysql') {
  const pool = mysql.createPool({
    uri: mysqlConnectionUri(url),
    waitForConnections: true,
    connectionLimit: 2,
  });
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name VARCHAR(255) NOT NULL PRIMARY KEY,
        applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    const [doneRows] = await pool.query('SELECT name FROM schema_migrations');
    const done = new Set(doneRows.map((r) => r.name));
    const files = (await readdir('migrations/mysql').catch(() => []))
      .filter((f) => f.endsWith('.sql'))
      .sort();
    if (!files.length) {
      console.log('migrate: no mysql migration files');
      process.exit(0);
    }
    for (const file of files.filter((f) => !done.has(f))) {
      const sqlText = await readFile(`migrations/mysql/${file}`, 'utf8');
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        for (const statement of sqlText
          .split(/;\s*\n/)
          .map((s) => s.trim())
          .filter((s) => s && !s.startsWith('--'))) {
          await conn.query(statement);
        }
        await conn.query('INSERT INTO schema_migrations (name) VALUES (?)', [file]);
        await conn.commit();
        console.log(`migrate: applied ${file}`);
      } catch (error) {
        await conn.rollback();
        throw error;
      } finally {
        conn.release();
      }
    }
    if (files.every((f) => done.has(f))) {
      console.log('migrate: already up to date');
    }
  } finally {
    await pool.end();
  }
  process.exit(0);
}

const files = (await readdir('migrations').catch(() => []))
  .filter((f) => f.endsWith('.sql'))
  .sort();

if (files.length === 0) {
  console.log('migrate: nothing to do (no migration files)');
  process.exit(0);
}

const client = new pg.Client(pgClientConfig(url));
await client.connect();
try {
  await client.query("set lock_timeout = '60s'");
  await client.query('select pg_advisory_lock(7272741)');
  await client.query(
    'create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())',
  );
  const done = new Set(
    (await client.query('select name from schema_migrations')).rows.map((r) => r.name),
  );
  for (const file of files.filter((f) => !done.has(f))) {
    await client.query('begin');
    try {
      await client.query(await readFile(`migrations/${file}`, 'utf8'));
      await client.query('insert into schema_migrations (name) values ($1)', [file]);
      await client.query('commit');
      console.log(`migrate: applied ${file}`);
    } catch (error) {
      await client.query('rollback');
      throw error;
    }
  }
  if (files.every((f) => done.has(f))) {
    console.log('migrate: already up to date');
  }
} finally {
  await client.end();
}
