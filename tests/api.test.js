import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { test } from 'node:test';
import bcrypt from 'bcrypt';
import { connect } from '../server/db.js';
import { nextReview } from '../review.js';

const password = 'test-password-123';
const entry = {
  word: 'Sustain', pos: 'v', gloss: '维持', label: 'Sustain', lemma: 'sustain', zhContext: '可持续发展',
  sourceSentence: 'Can we sustain this effort?', sourceOffset: 7
};

test('spaced reviews advance only when due, restart after a lapse and stop at 30 days', () => {
  let now = Date.UTC(2026, 0, 1);
  let card = {};
  for (const days of [1, 2, 4, 7, 15, 30, 30]) {
    card = nextReview(card, 'familiar', now);
    assert.equal(Date.parse(card.nextReviewAt), now + days * 86400000);
    assert.equal(nextReview(card, 'familiar', now + 5000).reviewStage, card.reviewStage);
    now = Date.parse(card.nextReviewAt);
  }
  const lapse = nextReview(card, 'again', now);
  assert.equal(Date.parse(lapse.nextReviewAt), now + 5 * 60000);
  const fuzzy = nextReview(lapse, 'fuzzy', now);
  assert.equal(Date.parse(fuzzy.nextReviewAt), now + 30 * 60000);
  assert.equal(Date.parse(nextReview(fuzzy, 'familiar', now).nextReviewAt), now + 12 * 3600000);
});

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

  await call('/wordbook', { method: 'POST', body: {...entry, sourceOffset:0}, cookie:alice, status:400 });
  const { data: { item } } = await call('/wordbook', { method: 'POST', body: entry, cookie: alice, status: 201 });
  assert.equal(item.word, 'sustain');
  assert.equal(item.sourceSentence, entry.sourceSentence);
  assert.equal(item.sourceOffset, entry.sourceOffset);
  assert.equal(item.reviewCount, 0);
  assert.equal(item.nextReviewAt, null);
  const { data: { item: existing } } = await call('/wordbook', {
    method: 'POST', body: { word: 'sustain' }, cookie: otherDevice
  });
  assert.equal(existing.id, item.id);
  assert.equal((await call('/wordbook', { cookie: otherDevice })).data.items[0].id, item.id);

  const bob = (await call('/auth/register', {
    method: 'POST', body: { username: usernames[1], password }, status: 201
  })).cookie;
  assert.deepEqual((await call('/wordbook', { cookie: bob })).data.items, []);
  await t.test('word highlights are independent of the wordbook, scoped per user and synced per spelling', async () => {
    const path = '/word-marks';
    const list = async cookie => (await call(path, {cookie})).data.marks;
    const put = (cookie, word, color, status = 204) =>
      call(path, { method:'PUT', body:{word, color}, cookie, status });
    await call(path, {status:401});
    await put(null, 'sustain', 'yellow', 401);
    await call(path, {cookie:bob, method:'PUT', headers:{'X-Wordbook-Account':account.id},
      body:{word:'sustain', color:'pink'}, status:409});
    for (const word of ['', 'a'.repeat(81), 'a b', '<img>', null, ['word']]) await put(alice, word, 'green', 400);
    for (const color of [undefined, 'red', 'url(unsafe)', ['pink']]) await put(alice, 'sustain', color, 400);
    for (const color of ['yellow','green','blue','purple','pink']) {
      await put(alice, 'Sustain', color);
      assert.deepEqual(await list(otherDevice), [{word:'sustain', color}]);
    }
    assert.deepEqual(await list(bob), []);
    await put(bob, 'sustain', 'yellow');
    await put(otherDevice, 'It’s', 'green');
    assert.equal((await list(alice)).length, 2);
    await put(alice, 'sustain', null);
    await put(alice, 'sustain', null);
    assert.deepEqual(await list(alice), [{word:"it's", color:'green'}]);
    assert.deepEqual(await list(bob), [{word:'sustain', color:'yellow'}]);
    assert.deepEqual((await call('/wordbook', {cookie:alice})).data.items, [item]);
    assert.deepEqual((await call('/wordbook', {cookie:bob})).data.items, []);
  });
  await t.test('practice is scoped by account, year and section, with safe retries and independent clearing', async () => {
    const path = '/practice/2026/r1';
    const answers = { 1:'B' };
    const strokes = [{ pin:7, color:2, width:4, points:[0,0,20,30] }];
    const draft = { revision:0, answers, strokes };
    const empty = { revision:0, sheet:{answers:{}, strokes:[]} };
    const put = (body, status = 200, cookie = alice, url = path) => call(url, {method:'PUT', body, cookie, status});
    await call(path,{status:401});
    await call(path,{method:'PUT',body:draft,status:401});
    await call(path,{cookie:bob,headers:{'X-Wordbook-Account':account.id},status:409});
    await call('/practice/2012/r1',{cookie:alice,status:404});
    await call('/practice/2026/missing',{cookie:alice,status:404});
    await put({...draft,answers:{6:'A'}},400);
    await put({...draft,answers:{1:'E'}},400);
    await put({...draft,strokes:[{...strokes[0],color:'<svg>'}]},400);
    await put({...draft,strokes:[{...strokes[0],points:[1]}]},400);
    await put({...draft,strokes:[{...strokes[0],points:Array(240002).fill(0)}]},400);
    await put({...draft,answers:{writing:'English practice.'}},200,alice,'/practice/2019/writing');
    assert.deepEqual((await put(draft)).data,{revision:1});
    assert.deepEqual((await put(draft)).data,{revision:1});
    assert.deepEqual((await call(path,{cookie:otherDevice})).data,{revision:1,sheet:{answers,strokes}});
    assert.deepEqual((await call(path,{cookie:bob})).data,empty);
    assert.deepEqual((await call('/practice/2025/r1',{cookie:alice})).data,empty);
    assert.deepEqual((await call('/practice/2026/r2',{cookie:alice})).data,empty);
    const henan = '/practice/2026/hn-r1';
    assert.deepEqual((await call(henan,{cookie:alice})).data,empty);
    await put({...draft,answers:{1:'D'},strokes:[]},200,alice,henan);
    assert.deepEqual((await call(henan,{cookie:otherDevice})).data,{revision:1,sheet:{answers:{1:'D'},strokes:[]}});
    assert.deepEqual((await call(henan,{cookie:bob})).data,empty);
    const shandong = '/practice/2026/sd-r1';
    const sdSheet = {answers:{11:'A'},strokes:[{...strokes[0],color:4}]};
    assert.deepEqual((await call(shandong,{cookie:alice})).data,empty);
    await put({...draft,answers:{1:'A'}},400,alice,shandong);
    await put({revision:0,...sdSheet},200,alice,shandong);
    assert.deepEqual((await call(shandong,{cookie:otherDevice})).data,{revision:1,sheet:sdSheet});
    assert.deepEqual((await call(shandong,{cookie:bob})).data,empty);
    assert.deepEqual((await call(henan,{cookie:alice})).data.sheet,{answers:{1:'D'},strokes:[]});
    await put({...draft,answers:{51:'A','51-2':'S'}},200,alice,'/practice/2004/sd-terms');
    await put({...draft,answers:{61:'A','61-2':'S'}},400,alice,'/practice/2005/sd-terms');
    await put({...draft,answers:{63:'D',67:'B'}},200,alice,'/practice/2012/sd-match');
    await put({...draft,answers:{'63-2':'B'}},400,alice,'/practice/2012/sd-match');
    await put({...draft,answers:{1:'J'}},200,alice,'/practice/2026/sd-bank');
    await put({...draft,answers:{writing:'A letter.'}},200,alice,'/practice/2026/sd-write');
    await call('/practice/2003/sd-r1',{cookie:alice,status:404});
    await call('/practice/2013/sd-match',{cookie:alice,status:404});
    // Only the questions printed in a selection can be submitted.
    await call('/practice/2018/js-vocab',{cookie:alice,status:404});
    await call('/practice/2019/js-vocab',{cookie:alice,status:404});
    await call('/practice/2026/sc-r1',{cookie:alice,status:404});
    await put({...draft,answers:{8:'A'}},400,alice,'/practice/2026/sc-vocab');
    await put({...draft,answers:{6:'E'}},400,alice,'/practice/2026/sc-vocab');
    await put({...draft,answers:{6:'A',7:'B',22:'C'}},200,alice,'/practice/2026/sc-vocab');
    await put({...draft,answers:{46:'me'}},200,alice,'/practice/2023/ln-form');
    await put({...draft,answers:{1:'B'}},200,alice,'/practice/2021/js-vocab');
    await put({...draft,answers:{86:'test'}},400,alice,'/practice/2012/js-c2eb');
    await put({...draft,answers:{89:'test'}},200,alice,'/practice/2012/js-c2eb');
    const editions = ['/practice/2012/js-write','/practice/2012/js-writb'];
    await put({...draft,answers:{writing:'First essay'}},200,alice,editions[0]);
    await put({...draft,answers:{writing:'Second essay'},strokes:[]},200,alice,editions[1]);
    assert.deepEqual((await call(editions[0],{cookie:otherDevice})).data.sheet,{answers:{writing:'First essay'},strokes});
    assert.deepEqual((await call(editions[1],{cookie:otherDevice})).data.sheet,{answers:{writing:'Second essay'},strokes:[]});
    assert.deepEqual((await call(editions[0],{cookie:bob})).data,empty);
    for(const prefix of ['sc','ln','js','hn','sd']) {
      const url='/practice/2020/'+prefix+'-write';
      if(prefix==='sc') {
        await call(url,{cookie:alice,status:404});
        continue;
      }
      await put({...draft,answers:{writing:prefix}},200,alice,url);
      assert.equal((await call(url,{cookie:otherDevice})).data.sheet.answers.writing,prefix);
    }
    assert.deepEqual((await call(path,{cookie:alice})).data,{revision:1,sheet:{answers,strokes}});
    await put({...draft,answers:{1:'A'}},400,alice,'/practice/2006/hn-r1');
    await put({...draft,answers:{51:'C'}},200,alice,'/practice/2006/hn-r1');
    await put({...draft,answers:{41:'C'}},400,alice,'/practice/2026/hn-judge');
    await put({...draft,answers:{41:'B'}},200,alice,'/practice/2026/hn-judge');
    await put({...draft,answers:{51:'J'}},200,alice,'/practice/2026/hn-bank');
    await put({...draft,answers:{91:'B','91-fix':'to'}},200,alice,'/practice/2011/hn-error');
    await put({...draft,answers:{writing:'My essay'}},200,alice,'/practice/2026/hn-write');
    await call('/practice/2026/hn-talk',{cookie:alice,status:404});
    await put({...draft,answers:{}},409,otherDevice);
    await put({...draft,revision:1,strokes:[]},200,otherDevice);
    await put({...draft,revision:1,answers:{}},409);
    assert.deepEqual((await call(path,{cookie:alice})).data,{revision:2,sheet:{answers,strokes:[]}});
    await put({...draft,revision:2,answers:{},strokes:[]});
    assert.deepEqual((await call(path,{cookie:otherDevice})).data,{...empty,revision:3});
  });

  const reviewPath = '/wordbook/' + item.id;
  const grade = { word: item.word, reviewCount:0, rating:'again' };
  await call(reviewPath, { method:'PATCH', body:grade, status:401 });
  await call(reviewPath, { method:'PATCH', body:grade, cookie:bob, status:404 });
  await call(reviewPath, { method:'PATCH', body:{...grade,rating:'not-valid'}, cookie:alice, status:400 });
  await call(reviewPath, { method:'PATCH', body:{...grade,starred:true}, cookie:alice, status:400 });
  const marked = await call(reviewPath, {
    method:'PATCH', cookie:alice, body:{word:item.word, reviewCount:0, starred:true}
  });
  assert.equal(marked.data.item.starred, true);
  assert.equal(marked.data.item.reviewCount, 0);
  const before = Date.now();
  const attempts = await Promise.all([alice,otherDevice].map(cookie => fetch(origin + reviewPath, {
    method:'PATCH', headers:{Cookie:cookie,'Content-Type':'application/json'}, body:JSON.stringify(grade)
  })));
  assert.deepEqual(attempts.map(response => response.status).sort(), [200,409]);
  const [reviewed] = (await call('/wordbook', {cookie:otherDevice})).data.items;
  assert.equal(reviewed.reviewCount, 1);
  assert.equal(reviewed.rating, 'again');
  assert.ok(Date.parse(reviewed.nextReviewAt) >= before + 5 * 60000);
  assert.ok(Date.parse(reviewed.nextReviewAt) <= Date.now() + 5 * 60000);
  assert.equal(reviewed.starred, true);
  assert.equal(reviewed.sourceSentence, entry.sourceSentence);
  assert.deepEqual((await call('/wordbook', {cookie:bob})).data.items, []);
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
    method: 'PUT', body: { word: entry.word, gloss: '支持' }, cookie: alice
  });
  assert.equal(updated.data.item.gloss, '支持');
  assert.equal(updated.data.item.sourceSentence, entry.sourceSentence);
  assert.equal(updated.data.item.reviewCount, 1);

  const guest = {word:'archive', sourceSentence:'An archive.', sourceOffset:3, starred:true, ...nextReview({}, 'fuzzy')};
  const request = { importId: randomUUID(), items: [entry, guest, { word: 'Archive' }] };
  const results = await Promise.all([alice, otherDevice].map(cookie =>
    call('/wordbook/import', { method: 'POST', cookie, body: request })));
  assert.deepEqual(results.map(({ data }) => data.alreadyImported).sort(), [false, true]);
  assert.ok(results.every(({ data }) => data.added === 1));
  const [archived, sustained] = (await call('/wordbook', { cookie: otherDevice })).data.items;
  assert.equal(archived.word, 'archive');
  assert.equal(archived.sourceSentence, guest.sourceSentence);
  assert.equal(archived.rating, 'fuzzy');
  assert.equal(archived.nextReviewAt, guest.nextReviewAt);
  assert.equal(archived.starred, true);
  assert.equal(sustained.reviewCount, 1);
  assert.equal(sustained.gloss, '支持');
  await call('/wordbook/' + archived.id, { method: 'DELETE', cookie: alice, status: 204 });
  await call('/wordbook/import', { method: 'POST', cookie: otherDevice, body: request });
  assert.equal((await call('/wordbook', { cookie: alice })).data.items.length, 1);
  const renamed = await call(reviewPath, {method:'PUT', cookie:alice, body:{word:'renew'}});
  assert.equal(renamed.data.item.reviewCount, 0);
  assert.equal(renamed.data.item.sourceSentence, null);
  assert.equal(renamed.data.item.starred, false);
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
