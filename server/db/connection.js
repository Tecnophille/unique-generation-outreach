import dns from 'node:dns';

// Prefer IPv4 — some hosts cannot reach Supabase over IPv6 (ENETUNREACH).
try {
  dns.setDefaultResultOrder('ipv4first');
} catch {
  // older Node
}

/**
 * Resolve database connection settings.
 *
 * Precedence (first non-empty wins):
 *   1. CMS_DATABASE_URL     — preferred app secret
 *   2. SUPABASE_DB_URL      — explicit Supabase URI
 *   3. DATABASE_URL         — standard / Docker / platform-injected
 *
 * For migrations, prefer a direct (non-pooler) URI when available:
 *   DATABASE_URL_UNPOOLED or SUPABASE_DB_URL_DIRECT
 *
 * Supported schemes:
 *   - postgres / postgresql → pg (Supabase / Vercel)
 *   - mysql / mysql2 / mariadb → mysql2 (Namecheap cPanel MySQL)
 */

export function resolveDatabaseUrl({ forMigrate = false } = {}) {
  if (forMigrate) {
    const direct =
      process.env.DATABASE_URL_UNPOOLED?.trim() ||
      process.env.SUPABASE_DB_URL_DIRECT?.trim() ||
      '';
    if (direct) return direct;
  }

  return (
    process.env.CMS_DATABASE_URL?.trim() ||
    process.env.SUPABASE_DB_URL?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    ''
  );
}

export function detectDialect(url = '') {
  const raw = String(url || '').trim();
  if (!raw) return 'pglite';
  if (/^(mysql|mysql2|mariadb):\/\//i.test(raw)) return 'mysql';
  if (/^(postgres|postgresql):\/\//i.test(raw)) return 'postgres';
  // Fall back: pooler / supabase hosts imply postgres
  if (looksLikeSupabase(raw) || /[:@].+/.test(raw)) return 'postgres';
  return 'postgres';
}

export function looksLikeSupabase(url = '') {
  return /supabase\.(co|com)|pooler\.supabase/i.test(url);
}

export function pgSslOption(url = '') {
  const forcedOn = process.env.DB_SSL === '1' || process.env.DB_SSL === 'true';
  const forcedOff = process.env.DB_SSL === '0' || process.env.DB_SSL === 'false';
  if (forcedOff) return undefined;
  if (forcedOn || looksLikeSupabase(url) || /sslmode=require/i.test(url)) {
    const rejectUnauthorized =
      process.env.DB_SSL_REJECT_UNAUTHORIZED === '1' ||
      process.env.DB_SSL_REJECT_UNAUTHORIZED === 'true';
    return { rejectUnauthorized };
  }
  return undefined;
}

export function pgClientConfig(url, { max } = {}) {
  const config = {
    connectionString: url,
    ssl: pgSslOption(url),
  };
  if (max != null) config.max = max;
  return config;
}

/** mysql2 accepts mysql:// URIs; normalize mariadb/mysql2 → mysql */
export function mysqlConnectionUri(url = '') {
  return String(url).replace(/^(mariadb|mysql2):\/\//i, 'mysql://');
}

export function describeDbTarget(url = '') {
  const dialect = detectDialect(url);
  if (dialect === 'pglite') return 'pglite';
  if (dialect === 'mysql') return 'mysql';
  if (looksLikeSupabase(url)) return 'supabase';
  return 'postgres';
}
