import { readFile } from 'node:fs/promises';
import { connect } from './db.js';
import { schemaInfo, userIdType, wordColumns, existingDefinition, requireWritable } from './schema.js';

const pool = connect();
let db;
let locked = false;
try {
  db = await pool.getConnection();
  const [[lock]] = await db.query(
    "SELECT GET_LOCK(SHA2(CONCAT(DATABASE(), ':schema'), 256), 20) AS acquired"
  );
  if (Number(lock.acquired) !== 1) throw new Error('Another database migration is running');
  locked = true;

  async function apply(file, idType = '') {
    const sql = await readFile(new URL('../db/' + file, import.meta.url), 'utf8');
    await db.query(sql.replace('{{USER_ID_TYPE}}', idType));
  }

  let { users, words } = await schemaInfo(db);
  if (!users.size) {
    if (words.size) throw new Error('wordbook_items exists without users; review schema before migration');
    await apply('001_users.sql');
    ({ users } = await schemaInfo(db));
  }

  const idType = userIdType(users);
  for (const column of ['username', 'password_hash', 'created_at']) {
    if (!users.has(column)) throw new Error('Unsupported users table: missing ' + column);
  }
  const usernameSize = Number(users.get('username').maxLength);
  if (usernameSize < 32 || !Number.isInteger(usernameSize)) {
    throw new Error('users.username must accept at least 32 characters');
  }
  requireWritable(users, ['username', 'password_hash', 'created_at', 'updated_at'], 'users');
  if (words.size) {
    if (words.get('id')?.columnKey !== 'PRI' || !words.get('id')?.extra.includes('auto_increment') ||
        words.get('user_id')?.type !== idType ||
        !['word', 'created_at'].every(name => words.has(name))) {
      throw new Error('Unsupported wordbook_items table: review id, user_id, word and created_at');
    }
    requireWritable(words, [
      'user_id', 'word', 'label', 'lemma', words.has('part_of_speech') ? 'part_of_speech' : 'pos',
      existingDefinition(words), 'zh_context', 'created_at'
    ], 'wordbook_items');
  }

  const [tables] = await db.query(
    "SELECT TABLE_NAME AS name, ENGINE AS engine FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('users','wordbook_items')"
  );
  if (tables.some(table => table.engine !== 'InnoDB')) throw new Error('Existing account tables must use InnoDB');

  const [uniqueUsernames] = await db.query(`
    SELECT INDEX_NAME FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='users' AND NON_UNIQUE=0
    GROUP BY INDEX_NAME HAVING COUNT(*)=1 AND MAX(COLUMN_NAME)='username' AND MAX(SUB_PART) IS NULL`);
  const ciUsername = users.get('username').collation?.endsWith('_ci');
  if (!ciUsername || !uniqueUsernames.length || users.has('username_key')) {
    const [normalizedIndexes] = await db.query(`
      SELECT INDEX_NAME FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='users' AND NON_UNIQUE=0
      GROUP BY INDEX_NAME HAVING COUNT(*)=1 AND MAX(COLUMN_NAME)='username_key' AND MAX(SUB_PART) IS NULL`);
    if (users.has('username_key') && !/(?:VIRTUAL|STORED) GENERATED/i.test(users.get('username_key').extra)) {
      throw new Error('Existing users.username_key is not a generated column');
    }
    if (!normalizedIndexes.length) {
      const [conflicts] = await db.query(`
        SELECT 1 FROM users GROUP BY CAST(LOWER(username) AS BINARY) HAVING COUNT(*) > 1 LIMIT 1
      `);
      if (conflicts.length) throw new Error('Existing usernames differ only in case; resolve them before migrating');
      if (!users.has('username_key')) {
        if (usernameSize > 255) throw new Error('Review the username index for a column wider than 255 characters');
        await db.query(`ALTER TABLE users ADD COLUMN username_key VARCHAR(${usernameSize})
          CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin GENERATED ALWAYS AS (LOWER(username)) VIRTUAL,
          ALGORITHM=INSTANT`);
      }
      await db.query(`ALTER TABLE users ADD UNIQUE KEY users_username_key_unique (username_key),
        ALGORITHM=INPLACE, LOCK=NONE`);
    }
  }

  if (!words.size) {
    await apply('002_wordbook_items.sql', idType);
  } else {
    const fields = {
      label: "VARCHAR(256) NOT NULL DEFAULT ''",
      lemma: "VARCHAR(256) NOT NULL DEFAULT ''",
      zh_context: 'MEDIUMTEXT NULL'
    };
    if (!words.has('part_of_speech')) fields.pos = "VARCHAR(64) NOT NULL DEFAULT ''";
    if (!existingDefinition(words)) fields.gloss = 'VARCHAR(255) NULL';
    const missing = Object.entries(fields).filter(([name]) => !words.has(name));
    if (missing.length) {
      const additions = missing.map(([name, type]) => 'ADD COLUMN ' + name + ' ' + type);
      await db.query('ALTER TABLE wordbook_items ' + additions.join(', ') + ', ALGORITHM=INSTANT');
    }
  }
  ({ words } = await schemaInfo(db));
  wordColumns(words);

  await apply('003_sessions.sql', idType);
  await apply('004_wordbook_imports.sql', idType);
  console.log('MySQL schema ready');
} finally {
  if (db) {
    if (locked) await db.query("DO RELEASE_LOCK(SHA2(CONCAT(DATABASE(), ':schema'), 256))");
    db.release();
  }
  await pool.end();
}
