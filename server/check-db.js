import { supportedHash } from './passwords.js';
import { connect } from './db.js';
import { schemaInfo, userIdType } from './schema.js';

const pool = connect();
try {
  const [[{ version }]] = await pool.query('SELECT VERSION() AS version');
  const { users, words } = await schemaInfo(pool);
  const [tables] = await pool.query(`
    SELECT TABLE_NAME AS name, ENGINE AS engine FROM information_schema.TABLES
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('users','wordbook_items','sessions','wordbook_imports','user_settings','d1_accounts','auth_throttle')`);
  const report = {
    version,
    tables,
    users: [...users.values()].map(({ defaultValue, ...column }) => column),
    wordbookItems: [...words.values()].map(({ defaultValue, ...column }) => column)
  };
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
