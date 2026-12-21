import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { randomBytes, randomUUID, pbkdf2Sync } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { test } from 'node:test';
import { connect } from '../server/db.js';

function cli(file, args, env, expected = 0) {
  const result = spawnSync(process.execPath, [file, ...args], {env, encoding:'utf8', timeout:30000});
  assert.equal(result.status, expected, result.stderr || result.stdout);
  return result.stdout;
}

test('Rehearse D1 cutover and additive MySQL schema migration', {timeout:90000}, async t => {
  const app = { ...process.env, ...parseEnv(await readFile(process.env.TEST_APP_ENV || '.cloud-mysql/app.env', 'utf8')) };
  const admin = { ...app, ...parseEnv(await readFile(process.env.TEST_MIGRATION_ENV || '.cloud-mysql/migration.env', 'utf8')) };
  assert.match(app.DB_NAME, /_test$/);
  for (const key of ['DB_HOST','DB_PORT','DB_NAME']) assert.equal(admin[key], app[key]);
  Object.assign(process.env, app);
  const pool = connect();
  const tmp = await mkdtemp(join(tmpdir(),'zhejiang-d1-'));
  const source = join(tmp,'synthetic.sql'), input = join(tmp,'d1-snapshot.json');
  const suffix = randomUUID().slice(0,8);
  const credentials = [
    { username:'Legacy-' + suffix, password:randomBytes(16).toString('hex'), iterations:100000 },
    { username:'旧学员' + suffix, password:'繁'.repeat(26) + suffix, iterations:310000 }
  ];
  const legacyIds = credentials.map(() => randomUUID());
  const native = 'Native-' + suffix;
  let child, exited;
  t.after(async () => {
    if (child) { child.kill(); await exited; }
    try {
      await pool.execute('DELETE FROM users WHERE id IN (SELECT user_id FROM d1_accounts WHERE legacy_id IN (?,?))', legacyIds);
      await pool.execute('DELETE FROM users WHERE username=?',[native]);
    } finally { await pool.end(); await rm(tmp,{recursive:true,force:true}); }
  });

  const [[grant]] = await pool.query('SELECT CURRENT_USER() AS name');
  assert.match(grant.name,/^exam_app@/);
  const [grants] = await pool.query('SHOW GRANTS');
  assert.ok(grants.every(row => !/CREATE|ALTER|ALL PRIVILEGES|GRANT OPTION/.test(Object.values(row)[0])));
  const [tables] = await pool.query("SHOW TABLES LIKE 'users'");
  if (!tables.length) {
    // Exercise the reported two-table schema before any application migrations on a fresh CI instance.
    const alternate = { ...admin, DB_USER:admin.MIGRATION_DB_USER, DB_PASSWORD:admin.MIGRATION_DB_PASSWORD };
    cli('--input-type=module', ['-e', `import {readFile} from 'node:fs/promises'; import {connect} from './server/db.js';
      const db=connect(); try {for(const sql of (await readFile('tests/fixtures/reported-mysql.sql','utf8')).split(';')) {
      if(sql.trim()) await db.query(sql); }} finally { await db.end(); }`], alternate);
  }
  const hashes = credentials.map(c => {
    const salt = randomBytes(16);
    return ['pbkdf2-sha256',c.iterations,salt.toString('base64url'),pbkdf2Sync(c.password,salt,c.iterations,32,'sha256').toString('base64url')].join('$');
  });
  const fixtureHash = await (await import('bcrypt')).default.hash(randomUUID(), 4);
  await pool.execute('INSERT INTO users(username,password_hash) VALUES (?,?)',[native,fixtureHash]);
  const [[before]] = await pool.execute('SELECT id,username,password_hash,created_at FROM users WHERE username=?',[native]);
  await pool.execute('INSERT INTO wordbook_items(user_id,word,label,gloss) VALUES (?,?,?,?)',
    [before.id,'native','Native','原有词条']);
  const readOriginalWord = async () => (await pool.execute(
    'SELECT id,user_id,word,label,gloss,created_at FROM wordbook_items WHERE user_id=CAST(? AS UNSIGNED)', [before.id]))[0];
  await t.test('schema dry-run is read-only, independent DDL is repeatable, original user is preserved', async () => {
    const [pre] = await pool.query('SHOW TABLES');
    const originalWord = await readOriginalWord();
    const inspect = () => JSON.parse(cli('server/check-db.js',[],app));
    const originalSchema = inspect();
    assert.equal(originalSchema.reviewPrivilegesBeyondApplicationDml,false);
    assert.ok(originalSchema.wordbookConstraints.foreignKeys.some(key => key.onDelete==='CASCADE'));
    cli('server/migrate.js',['--dry-run'],app);
    assert.deepEqual((await pool.query('SHOW TABLES'))[0],pre);
    cli('server/migrate.js',['--apply'],{...app,MIGRATION_DB_USER:app.DB_USER,MIGRATION_DB_PASSWORD:app.DB_PASSWORD},1);
    cli('server/migrate.js',['--apply'],admin);
    assert.match(cli('server/migrate.js',['--apply'],admin),/applied 0/);
    cli('server/migrate.js',['--verify'],app);
    const migrated = inspect();
    assert.deepEqual(migrated.wordbookConstraints, originalSchema.wordbookConstraints);
    assert.ok(migrated.tables.some(row => row.name === 'word_marks' && row.engine === 'InnoDB'));
    assert.deepEqual(await readOriginalWord(), originalWord);
    const [[oldProgress]] = await pool.execute(
      'SELECT source_sentence, review_rating, review_count, next_review_at, starred FROM wordbook_items WHERE user_id=CAST(? AS UNSIGNED)',
      [before.id]);
    assert.deepEqual(oldProgress, { source_sentence:null, review_rating:null, review_count:0, next_review_at:null, starred:0 });
    assert.deepEqual((await pool.execute('SELECT id,username,password_hash,created_at FROM users WHERE username=?',[native]))[0][0],before);
  });

  const sqlLiteral = s => "'" + String(s).replaceAll("'", "''") + "'";
  const epoch = 1700000000;
  let sql = 'PRAGMA defer_foreign_keys=TRUE;\n' + await readFile('tests/fixtures/cloudflare-d1.sql','utf8');
  for (const [i,c] of credentials.entries()) {
    sql += 'INSERT INTO users(id,username,username_norm,password_hash,email,email_verified_at,created_at,updated_at,last_login_at) VALUES (' + [legacyIds[i],c.username,c.username.toLowerCase(),hashes[i],'learner'+i+'@example.invalid'].map(sqlLiteral).join(',') + ',NULL,'+epoch+','+(epoch+1)+',NULL);\n';
    const state = {schema:1,wordbook:[{word:"can't",label:"Can’t",gloss:'不能'}, {word:'resume',label:'Resume',gloss:'继续'}],
      settings:{sidebar:'collapsed',pos:'on'}};
    sql += 'INSERT INTO user_data VALUES ('+sqlLiteral(legacyIds[i])+','+sqlLiteral(JSON.stringify(state))+',1,7,'+(epoch+2)+');\n';
  }
  sql += "INSERT INTO sessions VALUES ('synthetic-session-digest',"+sqlLiteral(legacyIds[0])+","+epoch+","+(epoch+60)+");\n";
  await writeFile(source,sql,{mode:0o600});
  const convert = spawnSync(process.env.PYTHON || 'python3',['scripts/migration/d1-snapshot.py',source,'--output',input],{encoding:'utf8'});
  assert.equal(convert.status,0,convert.stderr);
  assert.deepEqual(JSON.parse(convert.stdout),{users:2,user_data:2});
  const sqlite=join(tmp,'offline.sqlite');
  const python=process.env.PYTHON || 'python3';
  const copy=spawnSync(python,['-c','import sqlite3,sys,pathlib; db=sqlite3.connect(sys.argv[2]); db.executescript(pathlib.Path(sys.argv[1]).read_text(encoding="utf-8")); db.close()',source,sqlite],{encoding:'utf8'});
  assert.equal(copy.status,0,copy.stderr);
  const count=spawnSync(python,['scripts/migration/d1-snapshot.py',sqlite],{encoding:'utf8'});
  assert.equal(count.status,0,count.stderr);
  assert.deepEqual(JSON.parse(count.stdout),{users:2,user_data:2});
  const snapshot = JSON.parse(await readFile(input,'utf8'));
  assert.deepEqual(Object.keys(snapshot).sort(),['format','user_data','users']);
  assert.ok(!Object.hasOwn(snapshot.users[0],'password_reset_token_hash'));
  const command = (mode, target=input, expected=0) => JSON.parse(cli('scripts/migration/d1-import.mjs',
    ['--input',target,'--'+mode],mode==='apply'?admin:app,expected));

  await t.test('duplicate names and malformed source block the whole batch, including new identities', async () => {
    const conflict = structuredClone(snapshot);
    conflict.users[0].username=native; conflict.users[0].username_norm=native.toLowerCase();
    const bad=join(tmp,'conflict.json'); await writeFile(bad,JSON.stringify(conflict),{mode:0o600});
    assert.equal(command('dry-run',bad,1).issues[0].reason,'username_conflict');
    assert.equal(command('apply',bad,1).inserted,0);
    conflict.users[0].password_hash='invalid';
    await writeFile(bad,JSON.stringify(conflict));
    assert.equal(command('dry-run',bad,1).issues[0].reason,'unsupported_password_hash');
    const wordColumn=JSON.parse(cli('server/check-db.js',[],app)).wordbookItems.find(column=>column.name==='word');
    if (wordColumn.collation.endsWith('_ai_ci')) {
      const colliding=structuredClone(snapshot);
      const state=JSON.parse(colliding.user_data[0].data_json);
      state.wordbook.push({word:'résumé',label:'Résumé'});
      colliding.user_data[0].data_json=JSON.stringify(state);
      await writeFile(bad,JSON.stringify(colliding));
      assert.equal(command('dry-run',bad,1).issues[0].reason,'target_word_collation_conflict');
    }
    assert.equal(command('dry-run').pending,2);
  });
  await t.test('full snapshot, identity mapping, times, settings and wordbook verify and replay', async () => {
    assert.equal(command('apply').inserted,2);
    assert.equal(command('verify').verified,2);
    assert.equal(command('apply').mapped,2);
    const [[nativeAfter]]=await pool.execute('SELECT id,username,password_hash,created_at FROM users WHERE username=?',[native]);
    assert.deepEqual(nativeAfter,before);
  });

  child=spawn(process.execPath,['server/index.js'],{env:{...app,HOST:'127.0.0.1',PORT:'0',NODE_ENV:'development'},stdio:['ignore','pipe','inherit']});
  exited=once(child,'exit');
  const [out]=await Promise.race([once(child.stdout,'data'),exited.then(()=>{throw new Error('Server startup failed')})]);
  const url='http://127.0.0.1:'+String(out).match(/port (\d+)/)[1]+'/api';
  async function login(c,password) {
    return fetch(url+'/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:c.username,password})});
  }
  await t.test('both historical hashes upgrade after verification; long passwords use all UTF-8 bytes', async () => {
    for (const [i,c] of credentials.entries()) {
      const hash = async () => (await pool.execute('SELECT u.password_hash AS hash FROM users u JOIN d1_accounts d ON d.user_id=u.id WHERE d.legacy_id=?',[legacyIds[i]]))[0][0].hash;
      assert.equal((await login(c,c.password+'x')).status,401);
      assert.equal(await hash(),hashes[i]);
      const response=await login(c,c.password);
      assert.equal(response.status,200);
      const cookie=response.headers.get('set-cookie').split(';')[0];
      const {user}=await response.json();
      assert.equal(user.legacyId,legacyIds[i]); assert.equal(user.username,c.username);
      assert.equal(new Date(user.createdAt).getTime(),epoch*1000);
      const prefs=await (await fetch(url+'/settings',{headers:{Cookie:cookie}})).json();
      assert.deepEqual(prefs,{sidebar:'collapsed',pos:'on',revision:7});
      const {items}=await (await fetch(url+'/wordbook',{headers:{Cookie:cookie}})).json();
      assert.deepEqual(items.map(item=>item.word),["can't",'resume']); assert.equal(items[0].gloss,'不能');
      assert.match(await hash(),i===0?/^\$2b\$12\$/:/^bcrypt-sha384-v1\$\$2b\$12\$/);
      assert.equal((await login(c,c.password+'x')).status,401);
      assert.equal((await login(c,c.password)).status,200);
    }
    const throttleName='Rate-'+suffix;
    for(let i=0;i<8;i++) assert.equal((await login({username:throttleName},'unknown-password')).status,401);
    assert.equal((await login({username:throttleName},'unknown-password')).status,429);
    assert.equal(command('apply').inserted,0);
    assert.equal(command('verify',input,1).issues[0].reason,'destination_account_changed');
  });
});
