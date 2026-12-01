/**
 * Convert offline Supabase table exports → MySQL SQL for phpMyAdmin.
 *
 * Drop files into migration-in/tables/ named:
 *   admins.csv|json
 *   sessions.csv|json
 *   site_content.csv|json
 *   content_revisions.csv|json
 *   media_assets.csv|json
 *   contact_messages.csv|json
 *
 * Optional media files → migration-in/media/ (copied to migration-out/media/)
 *
 * Run: node scripts/convert-exports-to-mysql.mjs
 * Out:  migration-out/ugo-mysql-data.sql
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const inDir = path.join(root, 'migration-in', 'tables');
const mediaIn = path.join(root, 'migration-in', 'media');
const outDir = path.join(root, 'migration-out');

const TABLES = [
  { name: 'admins', columns: ['id', 'email', 'name', 'password_hash', 'created_at', 'updated_at'] },
  { name: 'sessions', columns: ['token', 'admin_id', 'created_at', 'expires_at'] },
  { name: 'site_content', columns: ['id', 'payload', 'updated_at', 'updated_by'], jsonCols: ['payload'] },
  {
    name: 'content_revisions',
    columns: ['id', 'payload', 'note', 'created_at', 'created_by'],
    jsonCols: ['payload'],
  },
  {
    name: 'media_assets',
    columns: ['id', 'filename', 'original_name', 'url', 'mime_type', 'size_bytes', 'created_at', 'uploaded_by'],
  },
  {
    name: 'contact_messages',
    columns: [
      'id',
      'name',
      'email',
      'phone',
      'subject',
      'message',
      'source',
      'status',
      'created_at',
      'read_at',
    ],
  },
];

function sqlString(value) {
  if (value == null || value === '') return 'NULL';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NULL';
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (typeof value === 'object') {
    return `'${JSON.stringify(value).replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;
  }
  return `'${String(value).replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;
}

function asMysqlDatetime(value) {
  if (value == null || value === '') return null;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) {
    // already mysql-ish
    if (/^\d{4}-\d{2}-\d{2}/.test(String(value))) {
      return String(value).slice(0, 19).replace('T', ' ');
    }
    return null;
  }
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

function parseCsv(text) {
  const rows = [];
  let i = 0;
  let field = '';
  let row = [];
  let inQuotes = false;
  while (i < text.length) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      field += c;
      i += 1;
      continue;
    }
    if (c === '"') {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (c === ',') {
      row.push(field);
      field = '';
      i += 1;
      continue;
    }
    if (c === '\n' || (c === '\r' && text[i + 1] === '\n')) {
      row.push(field);
      field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
      i += c === '\r' ? 2 : 1;
      continue;
    }
    field += c;
    i += 1;
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  if (!rows.length) return [];
  const headers = rows[0].map((h) => h.trim());
  return rows.slice(1).map((cells) => {
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = cells[idx] ?? '';
    });
    return obj;
  });
}

function loadTable(name) {
  const candidates = [
    `${name}.json`,
    `${name}_rows.json`,
    `${name}.csv`,
    `${name}_rows.csv`, // Supabase Table Editor default export name
  ];
  for (const file of candidates) {
    const full = path.join(inDir, file);
    if (!fs.existsSync(full)) continue;
    if (file.endsWith('.json')) {
      const raw = JSON.parse(fs.readFileSync(full, 'utf8'));
      return Array.isArray(raw) ? raw : raw.data || raw.rows || [];
    }
    return parseCsv(fs.readFileSync(full, 'utf8'));
  }
  return null;
}

function normalizeRow(table, row) {
  const out = {};
  for (const col of table.columns) {
    let v = row[col];
    if (v === undefined) v = row[col.toUpperCase()];
    if ((table.jsonCols || []).includes(col)) {
      if (typeof v === 'string' && v.trim()) {
        try {
          v = JSON.parse(v);
        } catch {
          // keep string
        }
      }
    } else if (col.endsWith('_at')) {
      v = asMysqlDatetime(v === '' ? null : v);
    } else if (['id', 'admin_id', 'updated_by', 'created_by', 'uploaded_by', 'size_bytes'].includes(col)) {
      if (v === '' || v == null) v = null;
      else if (!Number.isNaN(Number(v))) v = Number(v);
    }
    // local media rewrite if file exists in migration-in/media
    if (table.name === 'media_assets' && col === 'url' && row.filename) {
      const local = path.join(mediaIn, row.filename);
      if (fs.existsSync(local)) v = `/uploads/${row.filename}`;
    }
    out[col] = v;
  }
  return out;
}

function emitDeletes() {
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

function main() {
  fs.mkdirSync(inDir, { recursive: true });
  fs.mkdirSync(mediaIn, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });

  const found = [];
  const missing = [];
  const data = {};

  for (const table of TABLES) {
    const rows = loadTable(table.name);
    if (rows == null) {
      missing.push(table.name);
      data[table.name] = [];
      continue;
    }
    data[table.name] = rows.map((r) => normalizeRow(table, r));
    found.push(`${table.name}(${data[table.name].length})`);
  }

  if (!found.length) {
    console.error(`No exports found in ${inDir}
Drop CSV/JSON exports named admins/sessions/site_content/content_revisions/media_assets/contact_messages then re-run.`);
    process.exit(1);
  }

  console.log('[found]', found.join(', '));
  if (missing.length) console.log('[missing optional]', missing.join(', '));

  const body = [
    '-- UGO offline export → MySQL',
    `-- Generated ${new Date().toISOString()}`,
    'SET NAMES utf8mb4;',
    ...emitDeletes(),
  ];

  for (const table of TABLES) {
    const rows = data[table.name] || [];
    body.push(`-- ${table.name}: ${rows.length} rows`);
    for (const row of rows) {
      const vals = table.columns.map((c) => sqlString(row[c]));
      body.push(
        `INSERT INTO ${table.name} (${table.columns.join(', ')}) VALUES (${vals.join(', ')});`,
      );
    }
    body.push('');
  }

  for (const [table, col] of [
    ['admins', 'id'],
    ['content_revisions', 'id'],
    ['media_assets', 'id'],
    ['contact_messages', 'id'],
  ]) {
    const rows = data[table] || [];
    const max = rows.reduce((m, r) => Math.max(m, Number(r[col]) || 0), 0);
    if (max > 0) body.push(`ALTER TABLE ${table} AUTO_INCREMENT = ${max + 1};`);
  }
  body.push('SET FOREIGN_KEY_CHECKS=1;');

  const sqlPath = path.join(outDir, 'ugo-mysql-data.sql');
  fs.writeFileSync(sqlPath, body.join('\n'), 'utf8');
  console.log('[write]', sqlPath);

  // copy media
  const mediaOut = path.join(outDir, 'media');
  fs.mkdirSync(mediaOut, { recursive: true });
  let copied = 0;
  for (const f of fs.readdirSync(mediaIn)) {
    const src = path.join(mediaIn, f);
    if (!fs.statSync(src).isFile()) continue;
    fs.copyFileSync(src, path.join(mediaOut, f));
    copied += 1;
  }
  console.log(`[media] copied ${copied} files to migration-out/media`);
  console.log('\nNext: phpMyAdmin → uniqlaqx_ugo → Import ugo-mysql-data.sql');
}

main();
