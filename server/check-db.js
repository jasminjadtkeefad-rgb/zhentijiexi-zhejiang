import { supportedHash } from './passwords.js';
import { connect } from './db.js';
import { schemaInfo, userIdType, wordbookConstraints } from './schema.js';

const pool = connect();
try {
  const [[{ version }]] = await pool.query('SELECT VERSION() AS version');
  const { users, words } = await schemaInfo(pool);
  const [tables] = await pool.query(`
    SELECT TABLE_NAME AS name, ENGINE AS engine FROM information_schema.TABLES
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('users','wordbook_items','sessions','wordbook_imports','user_settings','d1_accounts','auth_throttle','practice_sheets','word_marks')`);
  const [grants] = await pool.query('SHOW GRANTS');
  const allowed = new Set(['USAGE','SELECT','INSERT','UPDATE','DELETE']);
  const reviewGrants = grants.some(row => {
    const line = Object.values(row)[0];
    const match = /^GRANT (.+?) ON /i.exec(line);
    return !match || /WITH GRANT OPTION/i.test(line) || match[1].split(', ').some(privilege => !allowed.has(privilege));
  });
  const report = {
    reviewPrivilegesBeyondApplicationDml: reviewGrants,
    version,
    tables,
    users: [...users.values()].map(({ defaultValue, ...column }) => column),
    wordbookItems: [...words.values()].map(({ defaultValue, ...column }) => column)
  };
  if (words.size) report.wordbookConstraints = await wordbookConstraints(pool);
  if (users.size) {
    userIdType(users);
    const [credentials] = await pool.query('SELECT password_hash FROM users');
    const unsupportedHashes = credentials.filter(row => !supportedHash(row.password_hash)).length;
    const [[{ duplicateUsernameGroups }]] = await pool.query(`
      SELECT COUNT(*) AS duplicateUsernameGroups FROM (
        SELECT 1 FROM users GROUP BY CAST(LOWER(username) AS BINARY) HAVING COUNT(*) > 1
      ) AS conflicts`);
    report.unsupportedPasswordHashCount = Number(unsupportedHashes);
    report.caseInsensitiveUsernameConflictCount = Number(duplicateUsernameGroups);
  }
  console.log(JSON.stringify(report, null, 2));
} finally {
  await pool.end();
}
