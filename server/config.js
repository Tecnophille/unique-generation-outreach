import path from 'path';
import { fileURLToPath } from 'url';
import { describeDbTarget, resolveDatabaseUrl } from './db/connection.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const root = path.resolve(__dirname, '..');

const nodeEnv = process.env.NODE_ENV || 'development';
const isProd = nodeEnv === 'production';

function parseOrigins(raw) {
  if (!raw || !raw.trim()) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

const corsOrigins = parseOrigins(process.env.CORS_ORIGIN || process.env.APP_ORIGIN || '');
const siteUrl = (process.env.SITE_URL || process.env.APP_ORIGIN || '').replace(/\/$/, '');

const adminPasswordFromEnv = Boolean(process.env.CMS_ADMIN_PASSWORD?.trim());
const defaultPassword = process.env.CMS_ADMIN_PASSWORD?.trim() || 'ugoadmin2026';
const databaseUrl = resolveDatabaseUrl();
const dbTarget = describeDbTarget(databaseUrl);

function isPlaceholderValue(val) {
  const s = String(val || '').trim().toLowerCase();
  if (!s) return true;
  return (
    s.includes('xxxx.supabase.co') ||
    s.includes('your_project_ref') ||
    s.includes('your-service-role-key') ||
    s === '[sensitive]' ||
    s === '[redacted]'
  );
}

const rawSupabaseUrl = (process.env.SUPABASE_URL || '').trim().replace(/\/$/, '');
const rawSupabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '';
const supabaseUrl = isPlaceholderValue(rawSupabaseUrl) ? '' : rawSupabaseUrl;
const supabaseServiceKey = isPlaceholderValue(rawSupabaseKey) ? '' : rawSupabaseKey;
const supabaseBucket = process.env.SUPABASE_STORAGE_BUCKET?.trim() || 'ugo-media';
const hasSupabaseStorageCreds = Boolean(supabaseUrl && supabaseServiceKey);
const onVercel = process.env.VERCEL === '1' || Boolean(process.env.VERCEL_ENV);
const mediaStorageEnv = (process.env.MEDIA_STORAGE || '').trim().toLowerCase();
// On Namecheap/cPanel MySQL (non-Vercel), prefer persistent local disk by default
// unless MEDIA_STORAGE=supabase is explicitly requested.
const useSupabaseStorage =
  mediaStorageEnv === 'local'
    ? false
    : mediaStorageEnv === 'supabase'
      ? hasSupabaseStorageCreds
      : hasSupabaseStorageCreds && (onVercel || dbTarget !== 'mysql');

export const config = {
  nodeEnv,
  isProd: isProd || onVercel,
  onVercel,
  port: Number(process.env.PORT || (isProd || onVercel ? 8080 : 5173)),
  host: process.env.HOST || '0.0.0.0',
  databaseUrl,
  dbTarget,
  supabaseUrl,
  supabaseServiceKey,
  supabaseBucket,
  hasSupabaseStorageCreds,
  useSupabaseStorage,
  siteUrl,
  corsOrigins,
  trustProxy:
    process.env.TRUST_PROXY === '1' ||
    process.env.TRUST_PROXY === 'true' ||
    isProd ||
    onVercel,
  cookieSecure:
    process.env.COOKIE_SECURE === '1' ||
    process.env.COOKIE_SECURE === 'true' ||
    ((isProd || onVercel) && process.env.COOKIE_SECURE !== '0'),
  contentSeedPath: path.join(root, 'public/cms/content.json'),
  contentMirrorPath: path.join(root, 'public/cms/content.json'),
  uploadsDir: onVercel ? '/tmp/ugo-uploads' : path.join(root, 'public/uploads'),
  distDir: path.join(root, 'dist'),
  pgliteDataDir: path.join(root, 'data/pglite'),
  sessionDays: Number(process.env.SESSION_DAYS || 7),
  adminPasswordFromEnv,
  defaultAdmin: {
    email: process.env.CMS_ADMIN_EMAIL || 'admin@ugo.local',
    name: process.env.CMS_ADMIN_NAME || 'UGO Admin',
    password: defaultPassword,
  },
};

export function validateConfig() {
  const warnings = [];
  if (config.isProd && !config.adminPasswordFromEnv) {
    warnings.push(
      'CMS_ADMIN_PASSWORD is unset — using the local default. Set this secret before going public.',
    );
  }
  if ((config.isProd || config.onVercel) && !config.databaseUrl) {
    warnings.push(
      'No CMS_DATABASE_URL set — using on-disk PGlite. On Namecheap use mysql://user:pass@localhost/db; on Vercel use Supabase postgres://…',
    );
  }
  if (config.onVercel && !config.useSupabaseStorage) {
    warnings.push(
      'SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY unset — CMS image uploads will fail on Vercel (ephemeral disk). Create a public Storage bucket (default: ugo-media).',
    );
  }
  if (config.isProd && config.corsOrigins.length === 0 && !config.siteUrl) {
    warnings.push(
      'CORS_ORIGIN / SITE_URL unset — same-origin browser traffic still works; set them if the API is called cross-origin.',
    );
  }
  return warnings;
}

function expandOriginVariants(origins) {
  const out = new Set();
  for (const raw of origins) {
    const clean = String(raw || '').trim().replace(/\/$/, '');
    if (!clean) continue;
    out.add(clean);
    try {
      const u = new URL(clean);
      if (u.hostname.startsWith('www.')) {
        u.hostname = u.hostname.slice(4);
        out.add(u.origin);
      } else if (u.hostname.includes('.') && !/^\d+\.\d+\.\d+\.\d+$/.test(u.hostname)) {
        u.hostname = `www.${u.hostname}`;
        out.add(u.origin);
      }
    } catch {
      /* ignore non-URL entries */
    }
  }
  return out;
}

export function getAllowedOrigins() {
  return expandOriginVariants([...config.corsOrigins, config.siteUrl]);
}

export function cookieOptions(maxAgeMs) {
  const opts = {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: config.cookieSecure,
  };
  if (maxAgeMs != null) opts.maxAge = maxAgeMs;
  return opts;
}
