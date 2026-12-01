import { toMysqlSql } from '../server/db/placeholders.js';
import { detectDialect } from '../server/db/connection.js';

const s = toMysqlSql('select count(*)::int as c from t where id = $1 and p = $2::jsonb');
if (s !== 'select count(*) as c from t where id = ? and p = ?') {
  console.error('FAIL', JSON.stringify(s));
  process.exit(1);
}
if (detectDialect('mysql://u:p@localhost/db') !== 'mysql') process.exit(1);
if (detectDialect('') !== 'pglite') process.exit(1);
console.log('ok', s);
