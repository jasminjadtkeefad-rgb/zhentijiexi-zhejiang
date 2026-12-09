const metadataSql = `SELECT TABLE_NAME AS tableName, COLUMN_NAME AS name, COLUMN_TYPE AS type,
  CHARACTER_MAXIMUM_LENGTH AS maxLength, COLLATION_NAME AS collation, CHARACTER_SET_NAME AS charset,
  COLUMN_KEY AS columnKey, EXTRA AS extra
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('users', 'wordbook_items')`;

export async function schemaInfo(db) {
  const [rows] = await db.query(metadataSql);
  return {
    users: new Map(rows.filter(row => row.tableName === 'users').map(row => [row.name, row])),
    words: new Map(rows.filter(row => row.tableName === 'wordbook_items').map(row => [row.name, row]))
  };
}

export function userIdType(users) {
  const id = users.get('id');
  if (!id || id.columnKey !== 'PRI' || !id.extra.includes('auto_increment') ||
      !/^(tinyint|smallint|mediumint|int|bigint)( unsigned)?$/.test(id.type)) {
    throw new Error('users.id must be an auto-increment integer primary key');
  }
  return id.type;
}

export function wordColumns(words) {
  const definition = words.has('meaning') ? 'meaning' : 'gloss';
  const partOfSpeech = words.has('part_of_speech') ? 'part_of_speech' : 'pos';
  for (const name of ['id', 'user_id', 'word', 'created_at', 'label', 'lemma', definition, partOfSpeech, 'zh_context']) {
    if (!words.has(name)) throw new Error('Missing wordbook_items.' + name + '. Run npm run db:migrate.');
  }
  const max = key => Math.min(Number(words.get(key).maxLength) || Infinity, 65536);
  return {
    definition,
    partOfSpeech,
    limits: {
      word: max('word'), label: max('label'), lemma: max('lemma'), pos: max(partOfSpeech),
      gloss: Math.min(8192, max(definition)), zhContext: max('zh_context')
    }
  };
}
