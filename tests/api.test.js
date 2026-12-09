import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { test } from 'node:test';
import bcrypt from 'bcrypt';
import { connect } from '../server/db.js';

const password = 'test-password-123';
const entry = { word: 'Sustain', pos: 'v', gloss: '维持', label: 'Sustain', lemma: 'sustain', zhContext: '可持续发展' };

test('MySQL-backed authentication, vocabulary and legacy import', { timeout: 45000 }, async t => {
  assert.match(process.env.DB_NAME ?? '', /_test$/, 'Use a disposable database named *_test.');
  const child = spawn(process.execPath, ['server/index.js'], {
    env: { ...process.env, NODE_ENV: 'development', HOST: '127.0.0.1', PORT: '0' },
    stdio: ['ignore', 'pipe', 'inherit']
  });
  const exit = once(child, 'exit');
  const pool = connect();
  const usernames = ['ApiA', 'ApiB'].map(prefix => prefix + randomUUID().slice(0, 12));
  t.after(async () => {
    child.kill('SIGTERM');
    await exit;
    try {
      const [users] = await pool.execute('SELECT id FROM users WHERE username IN (?, ?)', usernames);
      for (const { id } of users) {
        await pool.execute('DELETE FROM wordbook_items WHERE user_id = CAST(? AS UNSIGNED)', [String(id)]);
      }
      await pool.execute('DELETE FROM users WHERE username IN (?, ?)', usernames);
    } finally {
      await pool.end();
    }
  });
  const startup = once(child.stdout, 'data').then(([out]) => {
    const match = String(out).match(/listening on port (\d+)/);
    assert.ok(match, String(out));
    return 'http://127.0.0.1:' + match[1] + '/api';
  });
  const origin = await Promise.race([startup, exit.then(([code]) => {
    throw new Error('Server exited before readiness: ' + code);
  })]);
  async function call(path, { method = 'GET', body, cookie, headers = {}, status = 200 } = {}) {
    const response = await fetch(origin + path, {
      method, headers: {
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...(cookie && { Cookie: cookie }),
        ...headers
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(10000)
    });
    const data = response.status === 204 ? null : await response.json();
    assert.equal(response.status, status, method + ' ' + path + ' ' + JSON.stringify(data));
    return { data, cookie: response.headers.get('set-cookie')?.split(';')[0], headers: response.headers };
  }

  assert.deepEqual((await call('/health')).data, {status:'ok', database:'connected'});
  await call('/wordbook', { status: 401 });
  await call('/auth/register', { method: 'POST', body: { username: 'a!', password }, status: 400 });
  await call('/auth/register', { method: 'POST', body: { username: usernames[0], password: '中文'.repeat(15) }, status: 400 });

  const registration = await call('/auth/register', {
    method: 'POST', body: { username: usernames[0], password }, status: 201
  });
  const alice = registration.cookie;
  const account = registration.data.user;
  assert.match(registration.headers.get('set-cookie'), /HttpOnly/i);
  assert.match(registration.headers.get('set-cookie'), /SameSite=Lax/i);
  assert.equal(Object.hasOwn(account, 'password_hash'), false);
  const [[stored]] = await pool.execute('SELECT password_hash FROM users WHERE username = ?', [usernames[0]]);
  assert.match(stored.password_hash, /^\$2[ab]\$/);
  assert.ok(await bcrypt.compare(password, stored.password_hash));
  await call('/auth/register', {
    method: 'POST', body: { username: usernames[0].toLowerCase(), password }, status: 409
  });
  await call('/auth/login', {
    method: 'POST', body: { username: usernames[0], password: 'not-the-password' }, status: 401
  });
  const otherDevice = (await call('/auth/login', {
    method: 'POST', body: { username: usernames[0].toLowerCase(), password }
  })).cookie;
  assert.equal((await call('/auth/me', { cookie: alice })).data.user.id, account.id);

  const { data: { item } } = await call('/wordbook', { method: 'POST', body: entry, cookie: alice, status: 201 });
  assert.equal(item.word, 'sustain');
  const { data: { item: existing } } = await call('/wordbook', {
    method: 'POST', body: { word: 'sustain' }, cookie: otherDevice
  });
  assert.equal(existing.id, item.id);
  assert.equal((await call('/wordbook', { cookie: otherDevice })).data.items[0].id, item.id);

  const bob = (await call('/auth/register', {
    method: 'POST', body: { username: usernames[1], password }, status: 201
  })).cookie;
  assert.deepEqual((await call('/wordbook', { cookie: bob })).data.items, []);
  await call('/settings',{status:401});
  await call('/settings',{method:'PATCH',cookie:alice,body:{key:'sidebar',value:'collapsed'}});
  await call('/settings',{method:'PATCH',cookie:otherDevice,body:{key:'pos',value:'on'}});
  assert.deepEqual((await call('/settings',{cookie:alice})).data,{sidebar:'collapsed',pos:'on',revision:2});
  assert.deepEqual((await call('/settings',{cookie:bob})).data,{sidebar:null,pos:null,revision:0});
  await call('/settings',{method:'PATCH',cookie:bob,headers:{'X-Wordbook-Account':account.id},body:{key:'pos',value:'off'},status:409});
  await call('/settings',{method:'PATCH',cookie:alice,body:{key:'pos',value:'invalid'},status:400});
  await call('/settings',{method:'PATCH',cookie:alice,body:{key:'pos',value:'off',ifUnset:true}});
  assert.equal((await call('/settings',{cookie:otherDevice})).data.pos,'on');
  await call('/wordbook/' + item.id, { method: 'DELETE', cookie: bob, status: 404 });
  await call('/wordbook/' + item.id, { method: 'PUT', body: entry, cookie: bob, status: 404 });
  await call('/wordbook', { cookie: bob, headers: { 'X-Wordbook-Account': account.id }, status: 409 });
  await call('/wordbook', {
    method: 'POST', body: entry, cookie: alice, headers: { Origin: 'https://untrusted.example' }, status: 403
  });
  const updated = await call('/wordbook/' + item.id, {
    method: 'PUT', body: { ...entry, gloss: '支持' }, cookie: alice
  });
  assert.equal(updated.data.item.gloss, '支持');

  const request = { importId: randomUUID(), items: [entry, { word: 'archive' }, { word: 'Archive' }] };
  const results = await Promise.all([alice, otherDevice].map(cookie =>
    call('/wordbook/import', { method: 'POST', cookie, body: request })));
  assert.deepEqual(results.map(({ data }) => data.alreadyImported).sort(), [false, true]);
  assert.ok(results.every(({ data }) => data.added === 1));
  const [archived, sustained] = (await call('/wordbook', { cookie: otherDevice })).data.items;
  assert.equal(archived.word, 'archive');
  assert.equal(sustained.gloss, '支持');
  await call('/wordbook/' + archived.id, { method: 'DELETE', cookie: alice, status: 204 });
  await call('/wordbook/import', { method: 'POST', cookie: otherDevice, body: request });
  assert.equal((await call('/wordbook', { cookie: alice })).data.items.length, 1);
  await call('/wordbook/' + item.id, { method: 'DELETE', cookie: alice, status: 204 });
  assert.deepEqual((await call('/wordbook', { cookie: otherDevice })).data.items, []);

  await call('/auth/logout', { method: 'POST', cookie: alice, status: 403 });
  await call('/auth/logout', { method: 'POST', cookie: alice, headers: { 'X-Zhejiang-Request':'1' }, status: 204 });
  await call('/auth/me', { cookie: alice, status: 401 });
  assert.equal((await call('/auth/me', { cookie: otherDevice })).data.user.id, account.id);

  // Two invalid registrations, three valid/duplicate registrations and two login attempts used seven slots.
  for (let i = 0; i < 13; i++) {
    await call('/auth/register', { method: 'POST', body: {}, status: 400 });
  }
  const limited = await call('/auth/register', { method: 'POST', body: {}, status: 429 });
  assert.equal(limited.data.error.code, 'RATE_LIMIT');
});
