import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { sql } from '../db/index.js';
import { config } from '../config.js';

const EXT_TO_MIME = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.jfif': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
};

export function resolveImageMime(file) {
  const raw = String(file?.mimetype || '').trim().toLowerCase();
  if (raw.startsWith('image/')) return raw.slice(0, 120);
  const ext = path.extname(String(file?.originalname || '')).toLowerCase();
  return EXT_TO_MIME[ext] || 'image/jpeg';
}

export function buildSafeFilename(originalname) {
  const raw = String(originalname || 'upload.jpg');
  const ext = path.extname(raw).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 16);
  const base = path
    .basename(raw, path.extname(raw))
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 140) || 'image';
  const rand = crypto.randomBytes(3).toString('hex');
  return `${Date.now()}-${rand}-${base}${ext}`;
}

export function ensureUploadsDir() {
  if (config.onVercel) return;
  fs.mkdirSync(config.uploadsDir, { recursive: true });
}

function saveToLocalDisk(file) {
  ensureUploadsDir();
  const body = file.buffer || (file.path ? fs.readFileSync(file.path) : null);
  if (!body) {
    const err = new Error('Missing upload body');
    err.status = 400;
    throw err;
  }
  const filename = file.filename || buildSafeFilename(file.originalname);
  if (!file.filename) {
    fs.writeFileSync(path.join(config.uploadsDir, filename), body);
  }
  return { filename, url: `/uploads/${filename}` };
}

async function uploadToSupabase(file) {
  const filename = buildSafeFilename(file.originalname);
  const objectPath = `uploads/${filename}`;
  const endpoint = `${config.supabaseUrl}/storage/v1/object/${config.supabaseBucket}/${objectPath}`;

  const body = file.buffer || (file.path ? fs.readFileSync(file.path) : null);
  if (!body) {
    const err = new Error('Missing upload body');
    err.status = 400;
    throw err;
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.supabaseServiceKey}`,
      apikey: config.supabaseServiceKey,
      'Content-Type': resolveImageMime(file),
      'x-upsert': 'true',
    },
    body,
    signal: AbortSignal.timeout(10_000),
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    const err = new Error(`Supabase Storage upload failed (${res.status}): ${detail.slice(0, 200)}`);
    err.status = 502;
    err.expose = true;
    throw err;
  }

  const publicUrl = `${config.supabaseUrl}/storage/v1/object/public/${config.supabaseBucket}/${objectPath}`;
  return { filename, url: publicUrl };
}

export async function recordUpload(file, adminId = null) {
  let filename;
  let url;

  if (config.useSupabaseStorage) {
    try {
      ({ filename, url } = await uploadToSupabase(file));
    } catch (err) {
      if (config.onVercel) throw err;
      console.warn('[media] Supabase upload failed, falling back to local disk:', err?.message || err);
      ({ filename, url } = saveToLocalDisk(file));
    }
  } else {
    ({ filename, url } = saveToLocalDisk(file));
  }

  const originalName = String(file.originalname || filename).slice(0, 250);
  const mimeType = resolveImageMime(file);
  const sizeBytes = Number(file.size || file.buffer?.length || 0);

  await sql(
    `insert into media_assets (filename, original_name, url, mime_type, size_bytes, uploaded_by)
     values ($1, $2, $3, $4, $5, $6)`,
    [filename, originalName, url, mimeType, sizeBytes, adminId],
  );
  const rows = await sql(
    `select id, filename, original_name, url, mime_type, size_bytes, created_at
     from media_assets where filename = $1 limit 1`,
    [filename],
  );
  return rows[0];
}

export async function listMedia() {
  const rows = await sql(
    `select id, filename, original_name, url, mime_type, size_bytes, created_at
     from media_assets
     order by created_at desc`,
  );
  if (rows.length) return rows;

  if (config.useSupabaseStorage || config.onVercel) return [];

  ensureUploadsDir();
  return fs
    .readdirSync(config.uploadsDir)
    .filter((f) => !f.startsWith('.'))
    .map((f) => {
      const full = path.join(config.uploadsDir, f);
      const st = fs.statSync(full);
      return {
        id: null,
        filename: f,
        original_name: f,
        url: `/uploads/${f}`,
        mime_type: 'image/*',
        size_bytes: st.size,
        created_at: st.mtime.toISOString(),
      };
    });
}

export async function deleteMedia(id) {
  const rows = await sql(`select id, filename, url from media_assets where id = $1 limit 1`, [id]);
  const asset = rows[0];
  if (!asset) {
    const err = new Error('Media not found');
    err.status = 404;
    throw err;
  }

  const isLocalAsset = String(asset.url || '').startsWith('/uploads/');
  if (isLocalAsset && asset.filename) {
    const full = path.join(config.uploadsDir, asset.filename);
    if (fs.existsSync(full)) fs.unlinkSync(full);
  } else if (config.hasSupabaseStorageCreds && asset.filename) {
    const objectPath = `uploads/${asset.filename}`;
    const endpoint = `${config.supabaseUrl}/storage/v1/object/${config.supabaseBucket}/${objectPath}`;
    await fetch(endpoint, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${config.supabaseServiceKey}`,
        apikey: config.supabaseServiceKey,
      },
      signal: AbortSignal.timeout(8_000),
    }).catch(() => null);
  } else if (asset.filename) {
    const full = path.join(config.uploadsDir, asset.filename);
    if (fs.existsSync(full)) fs.unlinkSync(full);
  }

  await sql(`delete from media_assets where id = $1`, [id]);
  return { ok: true, id };
}
