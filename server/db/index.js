import fs from 'fs';
import path from 'path';
import { readdir, readFile } from 'fs/promises';
import pg from 'pg';
import mysql from 'mysql2/promise';
import { config, root } from '../config.js';
import {
  describeDbTarget,
  detectDialect,
  mysqlConnectionUri,
  pgClientConfig,
  resolveDatabaseUrl,
} from './connection.js';
import { toMysqlSql } from './placeholders.js';

const databaseUrl = resolveDatabaseUrl();
const dialect = detectDialect(databaseUrl);

let pgPool;
let mysqlPool;
let local;
let migrated;

export function dbDialect() {
  return dialect;
}

export async function sql(text, params = []) {
  if (dialect === 'mysql') {
    await ensureMysqlMigrated();
    mysqlPool ??= mysql.createPool({
      uri: mysqlConnectionUri(databaseUrl),
      waitForConnections: true,
      connectionLimit: 5,
      namedPlaceholders: false,
    });
    const [rows] = await mysqlPool.query(toMysqlSql(text), params);
    return normalizeRows(rows);
  }

  if (databaseUrl) {
    pgPool ??= new pg.Pool(pgClientConfig(databaseUrl, { max: 5 }));
    return (await pgPool.query(text, params)).rows;
  }

  local ??= startLocal().catch((error) => {
    local = undefined;
    throw error;
  });
  const db = await local;
  const result = await db.query(text, params);
  return result.rows;
}

function normalizeRows(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.map((row) => {
    if (!row || typeof row !== 'object') return row;
    const out = { ...row };
    if (typeof out.payload === 'string') {
      try {
        out.payload = JSON.parse(out.payload);
      } catch {
        // leave as string
      }
    }
    if (typeof out.count === 'string' && /^-?\d+$/.test(out.count)) {
      out.count = Number(out.count);
    }
    return out;
  });
}

async function ensureMysqlMigrated() {
  if (migrated) return;
  mysqlPool ??= mysql.createPool({
    uri: mysqlConnectionUri(databaseUrl),
    waitForConnections: true,
    connectionLimit: 5,
  });
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name VARCHAR(255) NOT NULL PRIMARY KEY,
      applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
  const [doneRows] = await mysqlPool.query('SELECT name FROM schema_migrations');
  const done = new Set(doneRows.map((r) => r.name));
  const migrationsDir = path.join(root, 'migrations', 'mysql');
  const files = (await readdir(migrationsDir).catch(() => []))
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    if (done.has(file)) continue;
    const sqlText = await readFile(path.join(migrationsDir, file), 'utf8');
    const conn = await mysqlPool.getConnection();
    try {
      await conn.beginTransaction();
      for (const statement of splitMysqlStatements(sqlText)) {
        await conn.query(statement);
      }
      await conn.query('INSERT INTO schema_migrations (name) VALUES (?)', [file]);
      await conn.commit();
      console.log(`[db] mysql applied ${file}`);
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally {
      conn.release();
    }
  }
  migrated = true;
}

function splitMysqlStatements(sqlText) {
  return String(sqlText)
    .split(/;\s*\n/)
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith('--'));
}

async function startLocal() {
  const { PGlite } = await import('@electric-sql/pglite');
  fs.mkdirSync(config.pgliteDataDir, { recursive: true });
  const db = new PGlite(config.pgliteDataDir);
  const migrationsDir = path.join(root, 'migrations');
  const files = (await readdir(migrationsDir).catch(() => []))
    .filter((f) => f.endsWith('.sql'))
    .sort();
  await db.exec(`
    create table if not exists schema_migrations (
      name text primary key,
      applied_at timestamptz not null default now()
    );
  `);
  const done = new Set(
    (await db.query('select name from schema_migrations')).rows.map((r) => r.name),
  );
  for (const file of files) {
    if (done.has(file)) continue;
    const sqlText = await readFile(path.join(migrationsDir, file), 'utf8');
    await db.exec(sqlText);
    await db.query('insert into schema_migrations (name) values ($1)', [file]);
    console.log(`[db] applied ${file}`);
  }
  return db;
}

export function dbMode() {
  return describeDbTarget(databaseUrl);
}

export async function closeDb() {
  if (pgPool) {
    await pgPool.end();
    pgPool = undefined;
  }
  if (mysqlPool) {
    await mysqlPool.end();
    mysqlPool = undefined;
  }
}
