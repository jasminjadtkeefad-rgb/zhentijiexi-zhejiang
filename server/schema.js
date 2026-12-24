const metadataSql = `SELECT TABLE_NAME AS tableName, COLUMN_NAME AS name, COLUMN_TYPE AS type,
  CHARACTER_MAXIMUM_LENGTH AS maxLength, COLLATION_NAME AS collation, CHARACTER_SET_NAME AS charset,
  COLUMN_KEY AS columnKey, EXTRA AS extra, IS_NULLABLE AS nullable, COLUMN_DEFAULT AS defaultValue
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('users', 'wordbook_items')`;

export async function schemaInfo(db) {
  const [rows] = await db.query(metadataSql);
  return {
    users: new Map(rows.filter(row => row.tableName === 'users').map(row => [row.name, row])),
    words: new Map(rows.filter(row => row.tableName === 'wordbook_items').map(row => [row.name, row]))
  };
}

export async function wordbookConstraints(db) {
  const [indexes] = await db.query(`SELECT INDEX_NAME AS name, MIN(NON_UNIQUE) AS nonUnique,
    GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS columnsList, MAX(SUB_PART) AS prefixLength
    FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='wordbook_items'
    GROUP BY INDEX_NAME ORDER BY INDEX_NAME`);
  const [foreignKeys] = await db.query(`SELECT k.CONSTRAINT_NAME AS name, k.COLUMN_NAME AS columnName,
    k.REFERENCED_TABLE_SCHEMA=DATABASE() AS sameDatabase, k.REFERENCED_TABLE_NAME AS targetTable,
    k.REFERENCED_COLUMN_NAME AS targetColumn, r.DELETE_RULE AS onDelete
    FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r
    ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME
    WHERE k.TABLE_SCHEMA=DATABASE() AND k.TABLE_NAME='wordbook_items' ORDER BY k.CONSTRAINT_NAME, k.ORDINAL_POSITION`);
  return { indexes, foreignKeys };
}

export function userIdType(users) {
  const id = users.get('id');
  if (!id || id.columnKey !== 'PRI' || !id.extra.includes('auto_increment') ||
      !/^(tinyint|smallint|mediumint|int|bigint)( unsigned)?$/.test(id.type)) {
    throw new Error('users.id must be an auto-increment integer primary key');
  }
  return id.type;
}

export function existingDefinition(words) {
  return ['meaning', 'gloss', 'definition'].find(name => words.has(name));
}

export const reviewColumns = {
  source_sentence: 'TEXT NULL',
  source_offset: 'SMALLINT UNSIGNED NULL',
  starred: 'TINYINT UNSIGNED NOT NULL DEFAULT 0',
  review_rating: "ENUM('again','fuzzy','familiar') NULL",
  review_stage: 'TINYINT UNSIGNED NOT NULL DEFAULT 0',
  review_count: 'INT UNSIGNED NOT NULL DEFAULT 0',
  next_review_at: 'DATETIME(3) NULL'
};

export function wordColumns(words) {
  const definition = existingDefinition(words);
  const partOfSpeech = words.has('part_of_speech') ? 'part_of_speech' : 'pos';
  for (const name of ['id', 'user_id', 'word', 'created_at', 'label', 'lemma', definition, partOfSpeech, 'zh_context', ...Object.keys(reviewColumns)]) {
    if (!words.has(name)) throw new Error('Missing wordbook_items.' + name + '. Run npm run db:migrate.');
  }
  const max = (key, limit) => Math.min(Number(words.get(key).maxLength) || limit, limit);
  return {
    definition,
    partOfSpeech,
    limits: {
      word: max('word', 256), label: max('label', 256), lemma: max('lemma', 256), pos: max(partOfSpeech, 64),
      gloss: max(definition, 8192), zhContext: max('zh_context', 65536)
    }
  };
}

export function requireWritable(columns, supplied, table) {
  const unexpected = [...columns.values()].find(column =>
    !supplied.includes(column.name) && column.nullable === 'NO' &&
    column.defaultValue === null && !/auto_increment|GENERATED/i.test(column.extra)
  );
  if (unexpected) throw new Error('Unsupported required column: ' + table + '.' + unexpected.name);
}
