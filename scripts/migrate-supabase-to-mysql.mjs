/**
 * Full Supabase (Postgres + Storage) → Namecheap MySQL migration helper.
 *
 * Usage:
 *   1. Create .env.migrate.local (gitignored) with REAL values from
 *      Supabase / Vercel dashboards (do not paste secrets into chat):
 *
 *      SOURCE_DATABASE_URL=postgresql://postgres....@...pooler.supabase.com:6543/postgres
 *      SUPABASE_URL=https://xxxx.supabase.co
 *      SUPABASE_SERVICE_ROLE_KEY=...
 *      SUPABASE_STORAGE_BUCKET=ugo-media
 *
 *      # optional direct MySQL import if reachable:
 *      # TARGET_MYSQL_URL=mysql://uniqlaqx_ugo:PASS@127.0.0.1/uniqlaqx_ugo
 *
 *   2. npm run migrate:supabase-mysql
 *
 * Outputs (./migration-out/):
 *   - ugo-mysql-data.sql
 *   - media/ (+ media-manifest.json)
 *
 * Flags: --skip-storage | --local-media | --no-truncate
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import pg from 'pg';
import mysql from 'mysql2/promise';
import {
  detectDialect,
  mysqlConnectionUri,
  pgClientConfig,
} from '../server/db/connection.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const outDir = path.join(root, 'migration-out');

const args = new Set(process.argv.slice(2));
const skipStorage = args.has('--skip-storage');
const localMedia = args.has('--local-media');
const noTruncate = args.has('--no-truncate');

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const i = trimmed.indexOf('=');
    if (i < 0) continue;
    const key = trimmed.slice(0, i).trim();
    let val = trimmed.slice(i + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env) || !process.env[key]) process.env[key] = val;
  }
}

loadEnvFile(path.join(root, '.env.migrate.local'));
loadEnvFile(path.join(root, '.env.local'));
loadEnvFile(path.join(root, '.env.production.local'));

function resolveSourceUrl() {
  const candidates = [
    process.env.SOURCE_DATABASE_URL,
    process.env.DATABASE_URL_UNPOOLED,
    process.env.SUPABASE_DB_URL_DIRECT,
    process.env.SUPABASE_DB_URL,
    process.env.CMS_DATABASE_URL,
    process.env.DATABASE_URL,
  ];
  for (const raw of candidates) {
    const v = String(raw || '').trim();
    if (!v || v.includes('[SENSITIVE]')) continue;
    if (detectDialect(v) === 'postgres') return v;
  }
  return '';
}

function sqlString(value) {
  if (value == null) return 'NULL';
  if (value instanceof Date) {
    return "'" + value.toISOString().slice(0, 19).replace('T', ' ') + "'";
  }
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NULL';
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (typeof value === 'object') {
    return "'" + JSON.stringify(value).replace(/\\/g, '\\\\').replace(/'/g, "''") + "'";
  }
  return "'" + String(value).replace(/\\/g, '\\\\').replace(/'/g, "''") + "'";
}

function asMysqlDatetime(value) {
  if (value == null) return null;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

function normalizePayload(payload) {
  if (payload == null) return null;
  if (typeof payload === 'string') {
    try {
      return JSON.parse(payload);
    } catch {
      return payload;
    }
  }
  return payload;
}

function rewriteMediaUrl(url, filename) {
  if (!localMedia) return url;
  if (!filename) return url;
  return '/uploads/' + filename;
}

const TABLES = [
  { name: 'admins', columns: ['id', 'email', 'name', 'password_hash', 'created_at', 'updated_at'] },
  { name: 'sessions', columns: ['token', 'admin_id', 'created_at', 'expires_at'] },
  {
    name: 'site_content',
    columns: ['id', 'payload', 'updated_at', 'updated_by'],
    mapRow(row) {
      return { ...row, payload: normalizePayload(row.payload), updated_at: asMysqlDatetime(row.updated_at) };
    },
  },
  {
    name: 'content_revisions',
    columns: ['id', 'payload', 'note', 'created_at', 'created_by'],
    mapRow(row) {
      return {
        ...row,
        payload: normalizePayload(row.payload),
        note: row.note ?? '',
        created_at: asMysqlDatetime(row.created_at),
      };
    },
  },
  {
    name: 'media_assets',
    columns: ['id', 'filename', 'original_name', 'url', 'mime_type', 'size_bytes', 'created_at', 'uploaded_by'],
    mapRow(row) {
      return {
        ...row,
        url: rewriteMediaUrl(row.url, row.filename),
        created_at: asMysqlDatetime(row.created_at),
      };
    },
  },
  {
    name: 'contact_messages',
    columns: ['id', 'name', 'email', 'phone', 'subject', 'message', 'source', 'status', 'created_at', 'read_at'],
    mapRow(row) {
      return {
        ...row,
        created_at: asMysqlDatetime(row.created_at),
        read_at: asMysqlDatetime(row.read_at),
      };
    },
  },
];

async function fetchTable(client, table) {
  const res = await client.query('select * from ' + table.name + ' order by 1');
  return res.rows.map((row) => (table.mapRow ? table.mapRow(row) : row));
}

function emitDeletes() {
  if (noTruncate) return [];
  return [
    'SET FOREIGN_KEY_CHECKS=0;',
    'DELETE FROM contact_messages;',
    'DELETE FROM media_assets;',
    'DELETE FROM content_revisions;',
    'DELETE FROM site_content;',
    'DELETE FROM sessions;',
    'DELETE FROM admins;',
    'SET FOREIGN_KEY_CHECKS=1;',
    '',
  ];
}

function emitInserts(table, rows) {
  if (!rows.length) return ['-- ' + table.name + ': 0 rows', ''];
  const lines = ['-- ' + table.name + ': ' + rows.length + ' rows'];
  for (const row of rows) {
    const cols = table.columns;
    const vals = cols.map((c) => {
      let v = row[c];
      if (c.endsWith('_at')) v = asMysqlDatetime(v) ?? v;
      return sqlString(v);
    });
    lines.push('INSERT INTO ' + table.name + ' (' + cols.join(', ') + ') VALUES (' + vals.join(', ') + ');');
  }
  lines.push('');
  return lines;
}

function emitAutoIncrementFixes(data) {
  const lines = [];
  for (const [table, col] of [
    ['admins', 'id'],
    ['content_revisions', 'id'],
    ['media_assets', 'id'],
    ['contact_messages', 'id'],
  ]) {
    const rows = data[table] || [];
    const max = rows.reduce((m, r) => Math.max(m, Number(r[col]) || 0), 0);
    if (max > 0) lines.push('ALTER TABLE ' + table + ' AUTO_INCREMENT = ' + (max + 1) + ';');
  }
  lines.push('');
  return lines;
}

async function downloadStorage(mediaRows) {
  const supabaseUrl = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '';
  const bucket = process.env.SUPABASE_STORAGE_BUCKET?.trim() || 'ugo-media';
  if (!supabaseUrl || !key || supabaseUrl.includes('[SENSITIVE]') || key.includes('[SENSITIVE]')) {
    console.warn('[storage] SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing — skip file download');
    return { downloaded: 0, failed: [] };
  }
  const mediaDir = path.join(outDir, 'media');
  fs.mkdirSync(mediaDir, { recursive: true });
  const manifest = [];
  let downloaded = 0;
  const failed = [];
  for (const row of mediaRows) {
    const filename = row.filename;
    if (!filename) continue;
    const endpoint = supabaseUrl + '/storage/v1/object/' + bucket + '/uploads/' + filename;
    try {
      const res = await fetch(endpoint, { headers: { Authorization: 'Bearer ' + key, apikey: key } });
      if (!res.ok) {
        failed.push({ filename, status: res.status });
        continue;
      }
      const buf = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(path.join(mediaDir, filename), buf);
      downloaded += 1;
      manifest.push({ filename, bytes: buf.length, url: row.url, local: 'media/' + filename });
      console.log('[storage] saved ' + filename + ' (' + buf.length + ' bytes)');
    } catch (err) {
      failed.push({ filename, error: String(err.message || err) });
    }
  }
  fs.writeFileSync(path.join(outDir, 'media-manifest.json'), JSON.stringify({ bucket, downloaded, failed, files: manifest }, null, 2));
  return { downloaded, failed };
}

async function importMysql(sqlText) {
  const target =
    process.env.TARGET_MYSQL_URL?.trim() ||
    (detectDialect(process.env.CMS_DATABASE_URL || '') === 'mysql' ? process.env.CMS_DATABASE_URL.trim() : '');
  if (!target || target.includes('[SENSITIVE]')) {
    console.log('[mysql] No TARGET_MYSQL_URL — import ugo-mysql-data.sql via phpMyAdmin');
    return false;
  }
  const pool = mysql.createPool({ uri: mysqlConnectionUri(target), multipleStatements: true, connectionLimit: 2 });
  try {
    await pool.query(sqlText);
    console.log('[mysql] import applied via TARGET_MYSQL_URL');
    return true;
  } finally {
    await pool.end();
  }
}

async function main() {
  const sourceUrl = resolveSourceUrl();
  if (!sourceUrl) {
    console.error('Missing Supabase Postgres URL. Create .env.migrate.local with SOURCE_DATABASE_URL (+ SUPABASE_* for media), then re-run npm run migrate:supabase-mysql');
    process.exit(1);
  }
  fs.mkdirSync(outDir, { recursive: true });
  console.log('[source] host=' + new URL(sourceUrl.replace(/^postgresql/i, 'http')).host);
  const client = new pg.Client(pgClientConfig(sourceUrl));
  await client.connect();
  const data = {};
  try {
    for (const table of TABLES) {
      try {
        data[table.name] = await fetchTable(client, table);
        console.log('[export] ' + table.name + ': ' + data[table.name].length + ' rows');
      } catch (err) {
        console.warn('[export] ' + table.name + ' skipped: ' + err.message);
        data[table.name] = [];
      }
    }
  } finally {
    await client.end();
  }

  const body = [
    '-- UGO Supabase → MySQL data dump',
    '-- Generated ' + new Date().toISOString(),
    '-- Import in cPanel → phpMyAdmin → uniqlaqx_ugo → Import',
    'SET NAMES utf8mb4;',
    ...emitDeletes(),
  ];
  for (const table of TABLES) body.push(...emitInserts(table, data[table.name] || []));
  body.push(...emitAutoIncrementFixes(data));
  body.push('SET FOREIGN_KEY_CHECKS=1;');

  const sqlPath = path.join(outDir, 'ugo-mysql-data.sql');
  fs.writeFileSync(sqlPath, body.join('\n'), 'utf8');
  console.log('[write] ' + sqlPath);

  if (!skipStorage) {
    const result = await downloadStorage(data.media_assets || []);
    console.log('[storage] downloaded=' + result.downloaded + ' failed=' + result.failed.length);
    if (result.failed.length) fs.writeFileSync(path.join(outDir, 'media-failed.json'), JSON.stringify(result.failed, null, 2));
  }

  await importMysql(body.join('\n'));
  fs.writeFileSync(
    path.join(outDir, 'README.txt'),
    '1) phpMyAdmin → uniqlaqx_ugo → Import ugo-mysql-data.sql\n2) Optional: upload migration-out/media/* to public/uploads/\n3) Restart Node app\n4) Verify site + CMS\n',
  );
  console.log('\nDone. Import migration-out/ugo-mysql-data.sql in phpMyAdmin.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
