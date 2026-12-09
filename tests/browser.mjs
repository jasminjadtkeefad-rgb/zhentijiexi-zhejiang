import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const base = process.env.TEST_URL || 'http://127.0.0.1:3000';
const target = new URL(base);
assert.ok(target.protocol === 'http:' && ['127.0.0.1','localhost','[::1]'].includes(target.hostname) &&
  !target.username && !target.password, 'Browser acceptance requires the local dedicated test server.');
const health = await fetch(new URL('/api/health', target), {redirect:'error', signal:AbortSignal.timeout(5000)});
assert.ok(health.ok && (await health.json()).isolatedTest === true,
  'Use the test server connected to zhejiang_exam_test. No browser test accounts were created.');
const cat = JSON.parse(await readFile(new URL('../data/catalog.json', import.meta.url), 'utf8'));
const lessons = Object.entries(cat).flatMap(([year, units]) => units.map(unit => ({ year, ...unit })));
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
  args: ['--disable-dev-shm-usage']
});

function lessonURL(year, id) {
  return base + '/?year=' + year + '&unit=' + id;
}
async function openLesson(page, year, id) {
  await page.goto(lessonURL(year, id), { waitUntil: 'domcontentloaded' });
  await page.locator('#main[aria-busy="false"]').waitFor();
}

async function context(options) {
  const device = await browser.newContext(options);
  await device.route('https://static.cloudflareinsights.com/**', route => route.abort());
  return device;
}

async function authenticate(page, username, register) {
  await page.locator('#account-open').click();
  if (register) await page.locator('#account-mode').click();
  await page.locator('#account-form [name=username]').fill(username);
  await page.locator('#account-form [name=password]').fill('Browser-test-password');
  if (register) await page.locator('#account-form [name=confirmation]').fill('Browser-test-password');
  await page.locator('#account-submit').click();
  await page.locator('#account-dialog').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('#account-open').innerText(), username);
}

try {
  const reader = await context();
  // The public lesson sweep is independent of account state and would otherwise consume the IP rate-limit budget.
  await reader.route('**/api/auth/me', route => route.fulfill({
    status: 401, json: { error: { code: 'AUTH_REQUIRED', message: '请先登录。' } }
  }));
  const workers = await Promise.all(Array.from({ length: 4 }, () => reader.newPage()));
  await Promise.all(workers.map(async (page, index) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    for (const { year, id, title } of lessons.filter((_item, i) => i % workers.length === index)) {
      await openLesson(page, year, id);
      assert.equal(await page.locator('#lesson-title').innerText(), title);
      const content = page.locator('#lesson-content');
      assert.equal(await content.locator('[role=alert]').count(), 0, year + '/' + id);
      assert.ok(await content.locator('section, .editor-note').count(), year + '/' + id);
    }
    assert.deepEqual(errors, []);
  }));
  await reader.close();
  console.log('Opened ' + lessons.length + ' lesson routes across ' + Object.keys(cat).length + ' years.');

  const username = 'Browser-' + randomUUID().slice(0, 14);
  const first = await context();
  await first.addInitScript(() => {
    if (!localStorage.getItem('zhejiang-wordbook')) {
      localStorage.setItem('zhejiang-wordbook', JSON.stringify([
        { word: 'archive', label: 'Archive', pos: 'n', lemma: 'archive', gloss: '档案' },
        { word: 'archive', pos: 'n', lemma: 'archive', gloss: '档案' }
      ]));
    }
  });
  const page = await first.newPage();
  await openLesson(page, 2026, 'bank');
  await authenticate(page, username, true);
  await page.locator('#wordbook-dialog[open]').waitFor();
  await page.locator('#wordbook-import-button').click();
  await page.getByText('导入完成，新增 1 个单词。').waitFor();
  await page.getByRole('button', { name: 'Archive 档案' }).waitFor();
  assert.equal(await page.locator('[data-review-word=archive]').count(), 1);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('zhejiang-wordbook')).length), 2);
  await page.locator('#wordbook-close').click();

  const previousGuestWords = await page.evaluate(() => localStorage.getItem('zhejiang-wordbook'));
  await page.route('**/api/auth/me', route => route.abort());
  await openLesson(page, 2026, 'bank');
  await page.locator('#wordbook-open').click();
  await page.locator('#wordbook-sync-status').filter({hasText:'无法连接服务器'}).waitFor();
  await page.locator('#wordbook-close').click();
  await page.locator('#lesson-content #passage button.word').first().click();
  await page.locator('#wordbook-save').click();
  await page.locator('#wordbook-status').filter({hasText:'无法连接服务器'}).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('zhejiang-wordbook')), previousGuestWords);
  await page.locator('#dict-close').click();
  await page.unroute('**/api/auth/me');
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.getByRole('button', { name: username }).waitFor();

  const wordButton = page.locator('#lesson-content #passage button.word').first();
  await wordButton.click();
  const word = (await wordButton.getAttribute('data-word')).toLowerCase().replaceAll('’', "'").replace(/^[^a-z]+|[^a-z]+$/g, '');
  await page.locator('#dict-word').waitFor();
  await page.locator('#dict-content .phonetic-ipa').first().waitFor();
  assert.ok((await page.locator('#dict-content .dict-sense').first().innerText()).trim());
  assert.equal(await page.locator('#dict-content [data-voice]').count(), 2);
  const dictionaryLink = new URL(await page.locator('#youdao-link').getAttribute('href'));
  assert.equal(dictionaryLink.origin, 'https://dict.youdao.com');
  assert.equal(dictionaryLink.searchParams.get('word'), word);
  await page.route('**/api/wordbook', route =>
    route.request().method() === 'POST' ? route.abort() : route.continue());
  await page.locator('#wordbook-save').click();
  await page.locator('#wordbook-status').filter({hasText:'无法连接服务器，请检查网络后重试。'}).waitFor();
  assert.equal(await page.locator('#wordbook-save').getAttribute('aria-pressed'), 'false');
  await page.unroute('**/api/wordbook');
  await page.locator('#wordbook-save').click();
  await page.getByText('已同步到云端。').waitFor();
  await page.locator('#dict-close').click();

  async function changePreference(page, action) {
    const saved=page.waitForResponse(response=>response.url().endsWith('/api/settings') && response.request().method()==='PATCH' && response.ok());
    await action();
    await saved;
  }
  await changePreference(page,()=>page.locator('#sidebar-toggle').click());
  await changePreference(page,()=>page.locator('#pos-labels').check());

  const second = await context();
  const other = await second.newPage();
  await openLesson(other, 2026, 'bank');
  await authenticate(other, username, false);
  await other.reload({ waitUntil: 'domcontentloaded' });
  await other.getByRole('button', { name: username }).waitFor();
  await other.locator('body.sidebar-collapsed').waitFor();
  await other.waitForFunction(()=>document.querySelector('#pos-labels')?.checked);
  await changePreference(other,()=>other.locator('#sidebar-toggle').click());
  await page.locator('#account-open').click();
  await page.locator('#account-sync').click();
  await page.waitForFunction(()=>!document.body.classList.contains('sidebar-collapsed'));
  await page.locator('#account-close').click();
  await other.locator('#wordbook-open').click();
  await other.locator('[data-review-word=' + JSON.stringify(word) + ']').click();
  await other.locator('#wordbook-save[aria-pressed=true]').click();
  await other.getByText('已移出单词本。').waitFor();
  await other.locator('#dict-close').click();
  await other.locator('#wordbook-close').click();
  await other.locator('#account-open').click();
  await other.locator('#account-logout').click();
  await other.getByRole('button', { name: '登录 / 注册' }).waitFor();
  await authenticate(other, 'Switch-' + randomUUID().slice(0, 14), true);
  await other.waitForFunction(() => !document.querySelector('#pos-labels').checked);
  await other.locator('#wordbook-open').click();
  await other.getByText('还没有收藏的单词。打开任意词卡，点「加入单词本」开始收集。').waitFor();
  assert.equal(await other.locator('[data-review-word=archive]').count(), 0);
  await other.locator('#wordbook-close').click();

  await page.route('**/api/settings', route =>
    route.request().method() === 'PATCH' ? route.abort() : route.continue());
  await page.locator('#pos-labels').uncheck();
  await page.waitForFunction(() => document.querySelector('#settings-status').textContent.includes('同步失败'));
  await page.unroute('**/api/settings');
  await changePreference(page, () => page.reload({ waitUntil: 'domcontentloaded' }));
  await page.getByRole('button', { name: username }).waitFor();
  await page.waitForFunction(() => !document.querySelector('#pos-labels').checked &&
    !Object.keys(localStorage).some(key => key.startsWith('zhejiang-pending-setting:')));
  await page.locator('#wordbook-open').click();
  await page.locator('[data-review-word=archive]').waitFor();
  assert.equal(await page.locator('[data-review-word=' + JSON.stringify(word) + ']').count(), 0);
  assert.equal(await page.locator('#wordbook-import-button').isVisible(), false);
  await page.locator('#wordbook-close').click();

  const oldOrigin = new URL(base);
  oldOrigin.hostname = oldOrigin.hostname === 'localhost' ? '127.0.0.1' : 'localhost';
  const legacy = await context();
  await legacy.addInitScript(() => {
    localStorage.setItem('zhejiang-wordbook', JSON.stringify([{ word: 'portable', label: 'Portable', gloss: '便携的 <b>示例</b>' }]));
  });
  const oldPage = await legacy.newPage();
  await oldPage.goto(new URL('/legacy-wordbook.html', oldOrigin).href);
  const downloadEvent = oldPage.waitForEvent('download');
  await oldPage.locator('#legacy-wordbook-export').click();
  const download = await downloadEvent;
  const backup = await download.path();
  await page.locator('#wordbook-open').click();
  await page.evaluate(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key.includes('-file-')) throw new DOMException('Storage full', 'QuotaExceededError');
      return set.call(this,key,value);
    };
  });
  await page.locator('#wordbook-file').setInputFiles(backup);
  await page.getByText('导入完成，新增 1 个单词。').waitFor();
  const portable=page.locator('[data-review-word=portable]');
  await portable.waitFor();
  assert.equal(await portable.locator('.wordbook-entry-gloss').textContent(),'便携的 <b>示例</b>');
  assert.equal(await portable.locator('b').count(),0);
  await page.locator('#wordbook-file').setInputFiles({
    name: 'zhejiang-wordbook.json', mimeType: 'application/json', buffer: await readFile(backup)
  });
  await page.getByText('该备份已导入。').waitFor({ timeout: 5000 }).catch(async error => {
    throw new Error((await page.locator('#wordbook-import-status').textContent()) || error.message);
  });
  await page.locator('#wordbook-close').click();

  const mobile = await context({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const mobilePage = await mobile.newPage();
  await openLesson(mobilePage, 2019, 'e2c');
  await mobilePage.locator('#sidebar-toggle').click();
  assert.equal(await mobilePage.locator('#sidebar-toggle').getAttribute('aria-expanded'), 'true');
  await mobilePage.keyboard.press('Escape');
  assert.equal(await mobilePage.locator('#sidebar-toggle').getAttribute('aria-expanded'), 'false');
  await mobile.close();

  const shared = await context();
  await shared.addInitScript(() => {
    localStorage.setItem('zhejiang-cloud-account','00000000-0000-4000-8000-000000000001');
    localStorage.setItem('zhejiang-wordbook',JSON.stringify([{word:'owned',label:'Owned'}]));
    localStorage.setItem('zhejiang-sidebar','collapsed');
  });
  const guest=await shared.newPage();
  await openLesson(guest,2026,'bank');
  await guest.locator('#wordbook-open').click();
  await guest.locator('#wordbook-login').waitFor();
  assert.equal(await guest.locator('[data-review-word=owned]').count(),0);
  assert.equal(await guest.locator('body.sidebar-collapsed').count(),0);
  const differentOwner='00000000-0000-4000-8000-000000000002';
  await guest.evaluate(id=>localStorage.setItem('zhejiang-local-backup:'+id,JSON.stringify({schema:1})),differentOwner);
  await guest.route('**/api/auth/me',route=>route.fulfill({json:{user:{id:differentOwner}}}));
  await guest.goto(base + '/legacy-wordbook.html');
  await guest.locator('#legacy-wordbook-export').click();
  await guest.getByText('此浏览器没有当前账号的有效旧备份。').waitFor();
  await shared.close();

  const sentence = page.locator('#sentences .sentence-card').first();
  assert.ok(await sentence.locator('.syntax-group').count());
  assert.ok((await sentence.locator('.translation p').innerText()).trim());
  assert.ok((await sentence.locator('.grammar-content p').innerText()).trim());
  await page.locator('#lesson-content [data-answer]').first().evaluate(node => node.click());
  await page.locator('#answer-dialog[open] #answer-body').waitFor();
  assert.ok((await page.locator('#answer-body').innerText()).trim());
  console.log('Verified accounts, vocabulary, settings on two devices, private backups, offline recovery and answer dialog.');
} finally {
  await browser.close();
}
