import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { connect } from '../../server/db.js';
import { verifySchema } from '../../server/migrations.js';
import { schemaInfo, wordColumns } from '../../server/schema.js';
import { parseWord, insertWords } from '../../server/wordbook.js';
import { legacyHash } from '../../server/passwords.js';
import { settingValues } from '../../server/settings.js';

const { values } = parseArgs({ options: {
  input: { type: 'string' }, apply: { type: 'boolean' }, verify: { type: 'boolean' }, 'dry-run': { type: 'boolean' }
}});
if (!values.input || [values.apply, values.verify, values['dry-run']].filter(Boolean).length > 1) {
  throw new Error('Specify --input PATH and one of --dry-run (default), --apply or --verify');
}
const mode = values.apply ? 'apply' : values.verify ? 'verify' : 'dry-run';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fail = reason => { throw new Error(reason); };

function textRules(column) {
  if (![column.charset, column.collation].every(name => typeof name === 'string' && /^[a-z0-9_]+$/.test(name))) {
    fail('unknown_target_collation');
  }
  return { charset: column.charset, collation: column.collation };
}

function time(value, nullable = false) {
  if (value === null && nullable) return null;
  if (!Number.isSafeInteger(value) || value < 1 || value > 2147483647) fail('invalid_source_timestamp');
  return new Date(value * 1000);
}

function prepare(user, data, columns, usernameColumn) {
  if (!uuid.test(user.id) || typeof user.username !== 'string' ||
      user.username !== user.username.normalize('NFKC').trim() || !/^[\p{L}\p{N}_-]{3,24}$/u.test(user.username) ||
      user.username.toLowerCase() !== user.username_norm) fail('invalid_source_identity');
  if (!legacyHash(user.password_hash)) fail('unsupported_password_hash');
  if (user.email !== null && (typeof user.email !== 'string' || user.email.length > 254)) fail('invalid_email');
  const createdAt = time(user.created_at), updatedAt = time(user.updated_at);
  const emailVerifiedAt = time(user.email_verified_at, true), lastLoginAt = time(user.last_login_at, true);
  let state = { settings: {}, wordbook: [] };
  if (data) {
    if (data.schema_version !== 1 || !Number.isInteger(data.revision) || data.revision < 1 ||
        data.revision > 4294967295 || typeof data.data_json !== 'string') fail('unsupported_data_version');
    try { state = JSON.parse(data.data_json); } catch { fail('invalid_learning_json'); }
    if (state?.schema !== 1 || !Array.isArray(state.wordbook) ||
        state.wordbook.length > 5000 || Object.keys(state).some(k => !['schema','settings','wordbook'].includes(k))) {
      fail('unknown_learning_data');
    }
  }
  const settings = state.settings ?? {};
  if (typeof settings !== 'object' || Array.isArray(settings) || Object.keys(settings).some(key =>
    !Object.hasOwn(settingValues, key) || (settings[key] != null && !settingValues[key].includes(settings[key])))) {
    fail('unknown_settings');
  }
  const seen = new Set();
  const words = state.wordbook.map(item => {
    if (!item || Object.keys(item).some(key => !Object.hasOwn(columns.limits, key))) fail('unknown_word_fields');
    const parsed = parseWord(item, columns.limits);
    for (const key of ['label','lemma','pos','gloss','zhContext']) {
      if (typeof item[key] === 'string') parsed[key] = item[key];
    }
    if (seen.has(parsed.word)) fail('duplicate_source_word');
    seen.add(parsed.word);
    return parsed;
  });
  // Some existing MySQL installations have an ASCII username column. Keep the display/login name in the mapping.
  const alias = usernameColumn.charset !== 'utf8mb4' && Buffer.byteLength(user.username) !== user.username.length
    ? '~d1~' + digest(user.id).slice(0, 28) : user.username;
  const dataAt = data ? time(data.updated_at) : null;
  const sidebar = settings.sidebar ?? null, pos = settings.pos ?? null;
  const revision = data?.revision ?? null;
  const sourceDigest = digest([user.id, user.username, user.password_hash, user.email, emailVerifiedAt,
    createdAt, updatedAt, lastLoginAt, revision, dataAt, words, sidebar, pos]);
  return { user, alias, createdAt, updatedAt, emailVerifiedAt, lastLoginAt, revision, dataAt, words, sidebar, pos, sourceDigest };
}

async function insertAccount(db, a, users, columns) {
  const { user } = a;
  const row = {username: a.alias, password_hash: user.password_hash, created_at: a.createdAt};
  if (users.has('updated_at')) row.updated_at = a.updatedAt;
  if (users.has('email')) row.email = user.email;
  if (users.has('email_verified_at')) row.email_verified_at = a.emailVerifiedAt;
  const fields = Object.keys(row);
  await db.execute(`INSERT INTO users(${fields.join(',')}) VALUES (${fields.map(() => '?').join(',')})`, Object.values(row));
  const [[{ id }]] = await db.query('SELECT CAST(LAST_INSERT_ID() AS CHAR) AS id');
  await db.execute(`INSERT INTO d1_accounts(legacy_id,user_id,username,username_norm,source_digest,source_updated_at,
    last_login_at,email,email_verified_at,data_revision,data_updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
  [user.id, id, user.username, user.username_norm, a.sourceDigest, a.updatedAt, a.lastLoginAt, user.email,
    a.emailVerifiedAt, a.revision, a.dataAt]);
  if (a.revision !== null) {
    await db.execute('INSERT INTO user_settings(user_id,sidebar,pos,revision,updated_at) VALUES (?,?,?,?,?)',
      [id, a.sidebar, a.pos, a.revision, a.dataAt]);
  }
  const oldestFirst = [...a.words].reverse();
  for (let i = 0; i < oldestFirst.length; i += 100) {
    await insertWords(db, id, oldestFirst.slice(i, i + 100), columns, a.dataAt ?? a.createdAt);
  }
  return id;
}

async function verifyAccount(db, id, a, columns, users) {
  const optional = ['updated_at','email','email_verified_at'].filter(key => users.has(key))
    .map(key => ', u.' + key + ' AS stored_' + key).join('');
  const [[r]] = await db.execute(`SELECT u.username AS storageName, u.password_hash, u.created_at, d.*${optional} FROM users u
    JOIN d1_accounts d ON d.user_id=u.id WHERE u.id=CAST(? AS UNSIGNED)`, [id]);
  if (!r || r.storageName !== a.alias || r.source_digest !== a.sourceDigest || r.legacy_id !== a.user.id || r.username_norm !== a.user.username_norm ||
      r.username !== a.user.username || r.email !== a.user.email ||
      +r.created_at !== +a.createdAt || +r.source_updated_at !== +a.updatedAt || +r.last_login_at !== +a.lastLoginAt ||
      +r.email_verified_at !== +a.emailVerifiedAt || +r.data_updated_at !== +a.dataAt || r.data_revision !== a.revision ||
      (users.has('updated_at') && +r.stored_updated_at !== +a.updatedAt) ||
      (users.has('email') && r.stored_email !== a.user.email) ||
      (users.has('email_verified_at') && +r.stored_email_verified_at !== +a.emailVerifiedAt) ||
      r.password_hash !== a.user.password_hash) fail('destination_account_changed');
  const [[prefs]] = await db.execute('SELECT sidebar,pos,revision FROM user_settings WHERE user_id=CAST(? AS UNSIGNED)', [id]);
  if ((prefs?.sidebar ?? null) !== a.sidebar || (prefs?.pos ?? null) !== a.pos || (prefs?.revision ?? null) !== a.revision) {
    fail('destination_settings_changed');
  }
  const [items] = await db.execute(`SELECT word,label,lemma,${columns.partOfSpeech} AS pos,${columns.definition} AS gloss,
    zh_context AS zhContext,created_at FROM wordbook_items WHERE user_id=CAST(? AS UNSIGNED) ORDER BY id DESC`, [id]);
  if (items.length !== a.words.length || items.some((item, i) =>
    +item.created_at !== +(a.dataAt ?? a.createdAt) || Object.keys(a.words[i]).some(k => item[k] !== a.words[i][k]))) {
    fail('destination_wordbook_changed');
  }
}

async function migrate(snapshot) {
  if (snapshot?.format !== 'zhejiang-d1-v1' || !Array.isArray(snapshot.users) || !Array.isArray(snapshot.user_data)) {
    fail('invalid_snapshot_format');
  }
  const issues = [];
  const data = new Map();
  for (const row of snapshot.user_data) {
    if (!uuid.test(row?.user_id) || data.has(row.user_id)) fail('invalid_or_duplicate_user_data');
    data.set(row.user_id, row);
  }
  const pool = connect({ migration: mode === 'apply' });
  let db, locked = false, inTransaction = false;
  try {
    db = await pool.getConnection();
    if (mode === 'apply') {
      const [[lock]] = await db.query("SELECT GET_LOCK(SHA2(CONCAT(DATABASE(), ':schema'),256),20) AS ok");
      if (Number(lock.ok) !== 1) fail('migration_busy');
      locked = true;
    }
    await db.query(mode === 'apply' ? 'START TRANSACTION' : 'START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
    inTransaction = true;
    await verifySchema(db);
    const {users, words} = await schemaInfo(db);
    const columns = wordColumns(words), usernameColumn = users.get('username');
    const { charset, collation } = textRules(usernameColumn);
    const wordRules = textRules(words.get('word'));
    const seenIds = new Set(), seenNames = new Set(), storageNames = new Set();
    const pending = [];
    let mapped = 0, verified = 0;
    for (const [index, user] of snapshot.users.entries()) {
      const ref = uuid.test(user?.id) ? user.id : 'row-' + (index + 1);
      try {
        const a = prepare(user, data.get(ref), columns, usernameColumn);
        if (seenIds.has(ref) || seenNames.has(user.username_norm)) fail('duplicate_source_identity');
        seenIds.add(ref);
        seenNames.add(user.username_norm);
        const [[{ weight }]] = await db.execute(`SELECT HEX(WEIGHT_STRING(CONVERT(? USING ${charset}) COLLATE ${collation})) AS weight`, [a.alias]);
        if (storageNames.has(weight)) fail('target_username_collation_conflict');
        storageNames.add(weight);
        if (a.words.length > 1) {
          const [wordConflicts] = await db.execute(`SELECT 1 FROM JSON_TABLE(?, '$[*]'
            COLUMNS (entry VARCHAR(256) CHARACTER SET utf8mb4 PATH '$')) AS source_words
            GROUP BY CONVERT(entry USING ${wordRules.charset}) COLLATE ${wordRules.collation}
            HAVING COUNT(*) > 1 LIMIT 1`, [JSON.stringify(a.words.map(item => item.word))]);
          if (wordConflicts.length) fail('target_word_collation_conflict');
        }
        const [[receipt]] = await db.execute('SELECT CAST(user_id AS CHAR) AS id,source_digest FROM d1_accounts WHERE legacy_id=?', [ref]);
        if (receipt) {
          if (receipt.source_digest !== a.sourceDigest) fail('mapped_source_changed');
          mapped++;
          if (mode === 'verify') { await verifyAccount(db, receipt.id, a, columns, users); verified++; }
          continue;
        }
        const [names] = await db.execute('SELECT 1 FROM users WHERE username=? LIMIT 1', [a.alias]);
        const [legacyNames] = await db.execute('SELECT 1 FROM d1_accounts WHERE username_norm=?', [user.username_norm]);
        if (names.length || legacyNames.length) fail('username_conflict');
        if (users.has('username_key')) {
          const [keys] = await db.execute('SELECT 1 FROM users WHERE username_key=?', [a.alias.toLowerCase()]);
          if (keys.length) fail('username_conflict');
        }
        if (mode === 'verify') fail('account_not_mapped');
        pending.push(a);
      } catch (error) {
        // Keep database details, credentials and profile values out of reports.
        if (error.sqlState) throw error;
        issues.push({ source: ref, reason: error.message });
      }
    }
    for (const id of data.keys()) if (!seenIds.has(id)) issues.push({ source: id, reason: 'orphan_user_data' });
    if (mode === 'apply' && !issues.length) {
      for (const a of pending) {
        try {
          const id = await insertAccount(db, a, users, columns);
          await verifyAccount(db, id, a, columns, users);
          verified++;
        } catch (error) {
          issues.push({source:a.user.id, reason:error.code ?? error.message});
          break;
        }
      }
    }
    if (issues.length) await db.rollback();
    else await db.commit();
    inTransaction = false;
    console.log(JSON.stringify({ mode, users:snapshot.users.length, pending:pending.length, mapped,
      inserted:mode === 'apply' && !issues.length ? pending.length : 0, verified, issues }));
    if (issues.length) process.exitCode = 1;
  } finally {
    try {
      if (inTransaction) await db.rollback();
      if (locked) await db.query("DO RELEASE_LOCK(SHA2(CONCAT(DATABASE(), ':schema'),256))");
    } finally { db?.release(); await pool.end(); }
  }
}

try {
  let source;
  try { source = JSON.parse(await readFile(values.input, 'utf8')); } catch { fail('unreadable_snapshot'); }
  await migrate(source);
} catch (error) {
  console.error('D1 migration failed:', error.sqlState ? error.code : error.message);
  process.exitCode = 1;
}
