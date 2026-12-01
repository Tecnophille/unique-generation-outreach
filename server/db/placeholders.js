/**
 * Convert Postgres-style $1,$2 placeholders to mysql2 `?` placeholders.
 * Also strips PG-only casts (::jsonb, ::int) that MySQL does not need.
 */
export function toMysqlSql(text) {
  return String(text)
    .replace(/::jsonb\b/gi, '')
    .replace(/::int\b/gi, '')
    .replace(/\$(\d+)/g, '?');
}
