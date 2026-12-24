import { verifyPracticeRoute, guestInk, accountInk } from './practice-browser.mjs';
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
const booklets = await Promise.all([
  ['henan','河南省专升本',21],['shandong','山东省专升本',23],['sichuan','四川省专升本',5],
  ['liaoning','辽宁省专升本',7],['jiangsu','江苏省专转本',19]
].map(async ([region,name,years]) => ({
  region,name,years,
  catalog:JSON.parse(await readFile(new URL('../'+region+'/catalog.json',import.meta.url),'utf8'))
})));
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

async function verifyExample(root, en, zh, label) {
  const example = root.locator(':is(.dict-senses, .study-definition) + .word-example');
  await example.locator('.example-translation').waitFor();
  assert.equal(await root.locator('.study-sentence').count(), 1);
  assert.equal(await example.locator('.study-sentence').textContent(), en);
  assert.equal(await example.locator('.study-sentence + .example-translation').textContent(), zh);
  const selected = example.locator('strong');
  assert.equal(await selected.textContent(), label);
  assert.ok(await selected.evaluate(el => Number(getComputedStyle(el).fontWeight) >= 700 &&
    getComputedStyle(el).color !== getComputedStyle(el.parentNode).color));
}

async function verifyBooklet(page, year, region, name, years) {
  const { units, selection } = JSON.parse(await readFile(new URL('../'+region+'/'+year+'.json', import.meta.url), 'utf8'));
  await page.goto(base+'/?province='+region+'&mode=practice&year='+year+'&unit='+units[0].id);
  await page.locator('#ink-open').waitFor();
  assert.equal(await page.locator('#province').inputValue(),region);
  assert.equal(await page.locator('#year option').count(),years);
  assert.equal(await page.locator('#year').inputValue(),year);
  assert.equal(await page.locator('.brand-name').textContent(),name+'英语历年真题');
  assert.doesNotMatch(await page.locator('#type-nav').textContent(), /\d|Passage/);
  for (const [index, unit] of units.entries()) {
    if (index) await page.locator('.exam-pager [data-unit='+unit.id+']').evaluate(b=>b.click());
    const paper=page.locator('#exam-paper.paper-'+unit.id);
    await paper.waitFor();
    await page.locator('#ink-open').waitFor();
    const state=await paper.evaluate(el=>({
      numbers:[...el.querySelectorAll('[data-question]')].map(n=>Number(n.dataset.question)),
      fields:[...el.querySelectorAll('[data-response]')].map(n=>n.dataset.response),
      choices:[...el.querySelectorAll('[data-pick] > span')].map(n=>n.textContent),
      overflow:el.scrollWidth-el.clientWidth
    }));
    const q=unit.questions;
    assert.deepEqual(state.numbers, unit.options ? [] : q.map(it=>it.n));
    assert.deepEqual(state.choices,q.flatMap(it=>Object.values(it.options||{})));
    const fields=q.filter(it=>!it.options).flatMap(it=>it.pair ? [String(it.n),it.n+'-2'] : [String(it.n)]);
    if (unit.id==='cloze') fields.push(...q.map(it=>String(it.n)));
    if ((unit.kind||unit.id)==='writing') fields.push('writing');
    fields.push(...q.filter(it=>it.correction).map(it=>it.n+'-fix'));
    assert.deepEqual(state.fields,fields,year+'/'+unit.id);
    assert.ok(state.overflow<=1,year+'/'+unit.id+' overflows');
    if (selection) {
      assert.ok((await page.locator('#lesson-kicker').textContent()).includes(selection));
      assert.equal(await paper.locator('.exam-direction').textContent(),unit.directions);
      if (unit.edition) assert.ok((await page.locator('#lesson-kicker').textContent()).includes(unit.edition));
      if (unit.prompt) {
        assert.deepEqual(await paper.locator('.exam-passage p').allTextContents(),unit.prompt);
      } else {
        assert.deepEqual(await paper.locator('.exam-stem>span').allTextContents(),q.map(it=>it.stem));
        assert.deepEqual(await paper.locator('.exam-stem>b').allTextContents(),q.map(it=>it.local?'选题 '+it.n:it.n+'.'));
        assert.equal(await paper.locator('.exam-heading>span').textContent(),'选录 '+q.length+' 题');
      }
    }
    if (region==='shandong') {
      assert.equal(await paper.locator('.paper-omission').count(),year<2020?1:0);
      assert.equal(await paper.locator('table').count(),unit.table?1:0);
      if (unit.groups) {
        const pools=await paper.locator('.exam-pool').evaluateAll(all=>all.map(el=>el.children.length));
        assert.deepEqual(pools,unit.groups.map(g=>Object.keys(g.options).length));
      }
    }
    await page.locator('.mode-nav [data-mode=analysis]').evaluate(b=>b.click());
    await page.locator('.original-sheet').waitFor();
    assert.equal(await page.locator('.original-sheet h2').textContent(),unit.heading);
    if (selection) {
      assert.ok((await page.locator('.original-guide').textContent()).includes(selection));
      assert.deepEqual(await page.locator('.original-sheet .exam-stem>span').allTextContents(),q.map(it=>it.stem));
      if (unit.prompt) assert.deepEqual(await page.locator('.original-sheet .exam-passage p').allTextContents(),unit.prompt);
    }
    if (unit.groups) assert.equal(await page.locator('.original-sheet .matching-row').count(),q.length);
    if (unit.table) assert.equal(await page.locator('.original-sheet table td').count(),4);
    assert.match(await page.locator('.original-guide').innerText(),/暂无答案/);
    await page.locator('.mode-nav [data-mode=practice]').evaluate(b=>b.click());
    await paper.waitFor();
  }
}

async function verifyEditions(page) {
  await page.goto(base+'/?province=jiangsu&year=2018&mode=practice');
  await page.locator('#ink-open').waitFor();
  assert.equal(await page.locator('#year').inputValue(),'2021');
  assert.equal(await page.locator('#year :is([value="2018"],[value="2019"])').count(),0);
  await page.selectOption('#year','2012');
  assert.deepEqual(await page.locator('.edition-title').allTextContents(),['沉迷电子书','网络聊天']);
  const essay=page.locator('[data-response=writing]');
  for (const name of ['沉迷电子书','网络聊天']) {
    await page.getByRole('button',{name:name+' · 写作',exact:true}).click();
    await page.locator('#ink-open').waitFor();
    assert.equal(await essay.inputValue(),'');
    await essay.fill(name);
    await page.locator('#draft-status').filter({hasText:'已保存到本机'}).waitFor();
  }
  await page.reload();
  await page.locator('#ink-open').waitFor();
  assert.equal(await essay.inputValue(),'网络聊天');
  await page.locator('#practice-actions [data-check]').click();
  await page.locator('#check-dialog').getByText('网络聊天',{exact:true}).waitFor();
  await page.locator('#check-dialog [data-close]').first().click();
  await page.locator('[data-type=writing]').click();
  await page.locator('#ink-open').waitFor();
  assert.equal(await essay.inputValue(),'沉迷电子书');
}

async function verifySharedBook(first,second,word) {
  const a=await first.newPage(), b=await second.newPage();
  await a.goto(base+'/?province=zhejiang');
  await a.locator('#practice-setup').waitFor();
  const sources=[
    ['henan','companions','Trees are close companions in our daily life.'],
    ['shandong','situation','Almost everyone has faced this situation.'],
    ['sichuan','umbrella',"You'd better __________ an umbrella with you."],
    ['liaoning','dictionary',"This dictionary doesn't belong to (I) __________."],
    ['jiangsu','art','His paintings have been __________ in art galleries all over the world.']
  ];
  for (const [province,token] of sources) {
    await a.locator('#profile-toggle').click();
    await a.selectOption('#province',province);
    await a.locator('#practice-setup').waitFor();
    const firstReading=a.locator('[data-passage=r1]');
    if(await firstReading.count())await firstReading.click();
    else await a.locator('#setup-choices input').first().check();
    await a.locator('#practice-start').click();
    await a.locator('#ink-open').waitFor();
    await a.locator('#practice-size').click();
    await a.locator('#exam-paper [data-word='+token+']').first().click();
    const reveal=a.locator('#dict-content .dict-reveal');
    await reveal.waitFor();
    assert.equal(await a.locator('#dict-content .dict-sense').count(),0);
    await reveal.click();
    await a.locator('#dict-content .dict-sense').first().waitFor();
    await a.locator('#wordbook-save').click();
    await a.getByText('已同步到云端。').waitFor();
    await a.locator('#dict-close').click();
  }
  await openLesson(b,2026,'r1');
  await b.locator('#wordbook-open').click();
  await b.locator('[data-book-view=plan]').click();
  await b.locator('[data-review-word=companions]').waitFor();
  assert.equal(await b.locator('[data-review-word='+JSON.stringify(word)+']').count(),1);
  for (const [,token,sentence] of sources) {
    await b.locator('[data-review-word='+token+']').click();
    const source=b.locator('#dict-content .study-sentence');
    await source.waitFor();
    assert.equal(await source.textContent(),sentence);
    assert.equal(await source.locator('strong').textContent(),token);
    await b.locator('#wordbook-save[aria-pressed=true]').click();
    await b.getByText('已移出单词本。').waitFor();
    await b.locator('#dict-close').click();
  }
  await a.close();
  await b.close();
}

async function verifyWordMarks(page) {
  await openLesson(page, 2026, 'bank');
  const original = await page.locator('#lesson-content').textContent();
  const idea = page.locator('#passage .word[data-word=idea]').first();
  await idea.click();
  assert.equal(await page.locator('#word-marks [data-mark]').count(), 5);
  const shades = new Set();
  for (const color of ['yellow','green','blue','purple','pink']) {
    await page.locator('#word-marks [data-mark=' + color + ']').click();
    assert.equal(await page.locator('#word-marks [aria-pressed=true]').getAttribute('data-mark'), color);
    assert.equal(await idea.getAttribute('data-mark'), color);
    shades.add(await idea.evaluate(el => getComputedStyle(el, '::before').backgroundColor));
  }
  assert.equal(shades.size, 5);
  assert.equal(await page.locator('#wordbook-save').getAttribute('aria-pressed'), 'false');
  await page.locator('#dict-close').click();
  await page.locator('#passage .article [data-word=classmates]').first().click();
  await page.locator('#word-marks [data-mark=blue]').click();
  await page.locator('#dict-close').click();
  await openLesson(page, 2026, 'bank');
  await page.locator('#s-1 .syntax-words [data-word=idea][data-mark=pink]').waitFor();
  assert.equal(await page.locator('#s-1 .sentence-line mark[data-mark=blue]').textContent(), 'classmates');
  assert.equal(await page.locator('#key-26 .key-word mark[data-mark=pink]').textContent(), 'idea');
  assert.equal(await page.locator('#lesson-content').textContent(), original);
  await page.locator('#passage .answer-word mark[data-mark=pink]').first().click();
  await page.locator('#answer-body [data-word=idea][data-mark=pink]').first().click();
  await page.locator('#mark-clear').click();
  await page.locator('#dict-close').click();
  assert.equal(await page.locator('#answer-dialog [data-mark=pink], #lesson-content [data-mark=pink]').count(), 0);
  await page.locator('[data-close=answer-dialog]').click();
  assert.equal(await page.locator('#lesson-content').textContent(), original);
  assert.equal(await page.locator('#s-1 .sentence-line mark[data-mark=blue]').count(), 1);
  await openLesson(page, 2026, 'bank');
  await page.locator('#passage [data-mark=blue]').first().waitFor();
  assert.equal(await idea.getAttribute('data-mark'), null);
  await openLesson(page, 2026, 'r1');
  for (const [word, color] of [['animal','yellow'], ['the','green']]) {
    await page.locator('#passage [data-word=' + word + ']').first().click();
    await page.locator('#word-marks [data-mark=' + color + ']').click();
    await page.locator('#dict-close').click();
  }
  assert.ok(await page.locator('#passage [data-word=animal][data-mark=yellow]').count() > 1);
  assert.equal(await page.locator('#passage [data-word=animals]').first().getAttribute('data-mark'), null);
  await page.goto(lessonURL(2026, 'r1') + '&province=henan');
  await page.locator('#lesson-content [data-word=The][data-mark=green]').first().waitFor();
  await page.locator('#lesson-content [data-word=the][data-mark=green]').first().waitFor();
  console.log('Verified five highlight colours, exact spelling across provinces, unchanged text, reload and clearing from answer dialog.');
}

try {
  const reader = await context();
  // The public lesson sweep is independent of account state and would otherwise consume the IP rate-limit budget.
  await reader.route('**/api/auth/me', route => route.fulfill({
    status: 401, json: { error: { code: 'AUTH_REQUIRED', message: '请先登录。' } }
  }));
  const marksPage = await reader.newPage();
  await verifyWordMarks(marksPage);
  await marksPage.close();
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
      await verifyPracticeRoute(page,year,id);
    }
    for (const {region,name,years,catalog} of booklets) {
      for (const y of Object.keys(catalog).filter((_y,i)=>i%workers.length===index)) {
        await verifyBooklet(page,y,region,name,years);
      }
    }
    assert.deepEqual(errors, []);
  }));
  await verifyEditions(workers[0]);
  await reader.close();
  await guestInk(base, context);
  for (const {region,catalog} of booklets) {
    console.log('Opened '+Object.values(catalog).flat().length+' '+region+' sections in practice and original-text views.');
  }
  console.log('Opened ' + lessons.length + ' analysis and practice routes each across ' + Object.keys(cat).length + ' years.');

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
  await page.locator('#mark-status').filter({hasText:'暂时无法确认登录状态'}).waitFor();
  assert.equal(await page.locator('#word-marks button:enabled').count(), 0);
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
  await page.route('**/api/word-marks', route =>
    route.request().method() === 'PUT' ? route.abort() : route.continue());
  await page.locator('#word-marks [data-mark=purple]').click();
  await page.locator('#mark-status').filter({ hasText:'标记保存失败' }).waitFor();
  assert.equal(await wordButton.getAttribute('data-mark'), null);
  await page.unroute('**/api/word-marks');
  const savedMark = page.waitForResponse(r => r.url().endsWith('/api/word-marks') && r.status() === 204);
  await page.locator('#mark-retry').click();
  await savedMark;
  assert.equal(await wordButton.getAttribute('data-mark'), 'purple');
  assert.equal(await page.evaluate(() => localStorage.getItem('zhejiang-guest-word-marks')), null);
  await page.route('**/api/wordbook', route =>
    route.request().method() === 'POST' ? route.abort() : route.continue());
  await page.locator('#wordbook-save').click();
  await page.locator('#wordbook-status').filter({hasText:'无法连接服务器，请检查网络后重试。'}).waitFor();
  assert.equal(await page.locator('#wordbook-save').getAttribute('aria-pressed'), 'false');
  await page.unroute('**/api/wordbook');
  await page.locator('#wordbook-save').click();
  await page.getByText('已同步到云端。').waitFor();
  await page.locator('#dict-close').click();

  const sentenceId = Number(await wordButton.getAttribute('data-sid'));
  const source = await page.locator('#sentences .sentence-line').nth(sentenceId).textContent();
  const sourceCard=page.locator('#sentences .sentence-card').nth(sentenceId);
  if(!await sourceCard.evaluate(row=>row.open))await sourceCard.locator('summary').click();
  const translation = await sourceCard.locator('.translation p').textContent();
  const label = await wordButton.textContent();
  await page.locator('#wordbook-open').click();
  const card = page.locator('#wordbook-content');
  await card.locator('.study-sentence strong').waitFor();
  assert.equal(await card.locator('.study-prompt h3').textContent(), await wordButton.textContent());
  assert.equal(await card.locator('.study-sentence').textContent(), source);
  assert.equal((await card.locator('strong').textContent()).toLowerCase(), word);
  assert.equal(await card.locator('.study-answer, .wordbook-entry-gloss').count(), 0);
  assert.equal(await card.locator('[data-grade]').count(), 3);
  await card.locator('[data-star]').click();
  await card.locator('[data-star][aria-pressed=true]').waitFor();
  await card.locator('[data-reveal]').click();
  await card.locator('.study-definition .dict-sense').first().waitFor();
  await verifyExample(card, source, translation, label);
  await card.locator('[data-dictionary]').click();
  await verifyExample(page.locator('#dict-content'), source, translation, label);
  await page.locator('#dict-close').click();
  await page.route('**/api/wordbook/*', route =>
    route.request().method() === 'PATCH' ? route.abort() : route.continue());
  await card.locator('[data-grade=again]').click();
  await page.locator('#wordbook-study-error').filter({hasText:'无法连接服务器'}).waitFor();
  assert.equal(await card.locator('.study-sentence').textContent(), source);
  await page.unroute('**/api/wordbook/*');
  await card.locator('[data-grade=again]').click();
  await card.locator('.study-result .rating-again').waitFor();
  await card.locator('[data-next]').click();
  assert.equal(await card.locator('.study-prompt h3').textContent(), 'Archive');
  assert.equal(await card.locator('.study-sentence').count(), 0);
  await card.locator('[data-grade=familiar]').click();
  await card.locator('[data-next]').click();
  await card.getByText('本轮已完成').waitFor();
  await page.locator('#wordbook-close').click();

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
  await other.locator('#passage [data-mark=purple]').first().waitFor();
  await accountInk(base, first, second);
  await verifySharedBook(first, second, word);
  await other.waitForFunction(()=>document.querySelector('#pos-labels')?.checked);
  await changePreference(other,()=>other.locator('#sidebar-toggle').click());
  await page.locator('#account-open').click();
  await page.locator('#account-sync').click();
  await page.waitForFunction(()=>!document.body.classList.contains('sidebar-collapsed'));
  await page.locator('#account-close').click();
  await other.locator('#wordbook-open').click();
  await other.getByText('当前没有待学单词').waitFor();
  await other.locator('[data-book-view=plan]').click();
  await other.locator('[data-filter=starred]').click();
  assert.equal(await other.locator('[data-review-word]').count(), 1);
  assert.equal(await other.locator('.plan-when .rating-again').textContent(), '不认识');
  await other.locator('[data-review-word]').click();
  await verifyExample(other.locator('#dict-content'), source, translation, label);
  assert.equal(await other.locator('#word-marks [aria-pressed=true]').getAttribute('data-mark'), 'purple');
  await other.locator('#dict-close').click();
  await other.locator('[data-practice]').click();
  assert.equal(await other.locator('#wordbook-content .study-sentence').textContent(), source);
  await other.locator('[data-grade=fuzzy]').click();
  await other.locator('[data-next]').click();
  await other.locator('[data-book-view=plan]').click();
  await other.locator('[data-filter=fuzzy]').click();
  assert.equal(await other.locator('.plan-when .rating-fuzzy').textContent(), '模糊');
  await other.locator('[data-review-word=' + JSON.stringify(word) + ']').click();
  await other.locator('#wordbook-save[aria-pressed=true]').click();
  await other.getByText('已移出单词本。').waitFor();
  await other.locator('#dict-close').click();
  await other.locator('#wordbook-close').click();
  await other.locator('#account-open').click();
  await other.locator('#account-logout').click();
  await other.getByRole('button', { name: '登录 / 注册' }).waitFor();
  assert.equal(await other.locator('#lesson-content [data-mark]').count(), 0);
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
  await page.locator('[data-book-view=plan]').click();
  await page.locator('[data-review-word=archive]').waitFor();
  assert.equal(await page.locator('[data-review-word=' + JSON.stringify(word) + ']').count(), 0);
  await page.locator('#passage [data-mark=purple]').first().waitFor();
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
  await page.locator('[data-book-view=plan]').click();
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
  await openLesson(mobilePage, 2026, 'bank');
  const repeated = mobilePage.locator('#passage .article [data-word="it\'s"]').nth(1);
  await repeated.click();
  await mobilePage.locator('#word-marks [data-mark=green]').tap();
  assert.ok(await mobilePage.locator('#passage .article .word[data-mark=green]').count() >= 2);
  await mobilePage.locator('#wordbook-save').click();
  await mobilePage.getByText('已保存到此浏览器。').waitFor();
  await mobilePage.locator('#dict-close').click();
  await mobilePage.locator('#sidebar-toggle').click();
  await mobilePage.locator('#wordbook-open').click();
  const prompt = mobilePage.locator('#wordbook-content .study-sentence');
  const sentenceText = await prompt.textContent();
  assert.equal(await prompt.locator('strong').count(), 1);
  assert.equal(await prompt.locator('strong').evaluate(el => el.previousSibling.textContent.length),
    sentenceText.lastIndexOf("it's"));
  assert.ok(await prompt.locator('strong').evaluate(el =>
    Number(getComputedStyle(el).fontWeight) >= 700 && getComputedStyle(el).color !== getComputedStyle(el.parentNode).color));
  assert.ok(await mobilePage.locator('#wordbook-dialog').evaluate(el => el.scrollWidth <= el.clientWidth));
  await mobilePage.locator('[data-grade=again]').click();
  const oldTranslation = await mobilePage.locator('#sentences .translation p').first().textContent();
  await verifyExample(mobilePage.locator('#wordbook-content'), sentenceText, oldTranslation, "it's");
  assert.equal(await prompt.locator('strong').evaluate(el => el.previousSibling.textContent.length),
    sentenceText.lastIndexOf("it's"));
  await mobilePage.locator('[data-next]').click();
  await mobilePage.getByText('本轮已完成').waitFor();
  await openLesson(mobilePage, 2026, 'bank');
  await mobilePage.locator('#sidebar-toggle').click();
  await mobilePage.locator('#wordbook-open').click();
  await mobilePage.getByText('当前没有待学单词').waitFor();
  await mobilePage.locator('[data-book-view=plan]').click();
  await mobilePage.locator('.plan-when .rating-again').waitFor();
  assert.ok(await mobilePage.locator('#wordbook-dialog').evaluate(el => el.scrollWidth <= el.clientWidth));
  await mobilePage.locator('[data-review-word]').click();
  await verifyExample(mobilePage.locator('#dict-content'), sentenceText, oldTranslation, "it's");
  assert.equal(await mobilePage.locator('#word-marks [aria-pressed=true]').getAttribute('data-mark'), 'green');
  assert.ok(await mobilePage.locator('#dictionary-dialog').evaluate(el => el.scrollWidth <= el.clientWidth));
  await mobilePage.locator('#dict-close').click();
  await mobilePage.evaluate(() => {
    const rows = JSON.parse(localStorage.getItem('zhejiang-wordbook'));
    rows[0].nextReviewAt = new Date(Date.now() - 1000).toISOString();
    delete rows[0].zhContext;
    rows.unshift({ word:'newest', label:'newest' });
    localStorage.setItem('zhejiang-wordbook', JSON.stringify(rows));
  });
  await mobilePage.locator('#wordbook-close').click();
  await mobilePage.locator('#wordbook-open').click();
  await prompt.locator('strong').waitFor();
  assert.equal(await prompt.textContent(), sentenceText);
  await mobilePage.locator('[data-grade=familiar]').click();
  await verifyExample(mobilePage.locator('#wordbook-content'), sentenceText, oldTranslation, "it's");
  await mobilePage.locator('[data-next]').click();
  assert.equal(await mobilePage.locator('.study-prompt h3').textContent(), 'newest');
  const original = await mobilePage.locator('#sentences .sentence-line').first().textContent();
  await mobilePage.evaluate(zhContext => {
    localStorage.setItem('zhejiang-wordbook', JSON.stringify([{word:'classmates', zhContext}]));
  }, oldTranslation);
  await openLesson(mobilePage, 2019, 'r1');
  await mobilePage.locator('#sidebar-toggle').click();
  await mobilePage.locator('#wordbook-open').click();
  await prompt.locator('strong').waitFor();
  assert.equal(await prompt.textContent(), original);
  assert.equal(await prompt.locator('strong').textContent(), 'classmates');
  assert.ok(!(await mobilePage.locator('#wordbook-content').textContent()).includes(oldTranslation));
  await mobilePage.locator('[data-book-view=plan]').click();
  await mobilePage.locator('[data-filter=new]').click();
  await mobilePage.locator('[data-review-word=classmates]').click();
  await verifyExample(mobilePage.locator('#dict-content'), original, oldTranslation, 'classmates');
  await mobilePage.locator('#dict-close').click();
  await mobilePage.locator('[data-practice]').click();
  await mobilePage.locator('[data-star]').click();
  await mobilePage.locator('[data-star][aria-pressed=true]').waitFor();
  await mobilePage.locator('[data-grade=fuzzy]').click();
  await mobilePage.locator('[data-next]').click();
  await mobilePage.getByText('本轮已完成').waitFor();
  await openLesson(mobilePage, 2026, 'c2e');
  await mobilePage.locator('.translated-fill [data-word=written]').first().click();
  await mobilePage.locator('#wordbook-save').click();
  await mobilePage.getByText('已保存到此浏览器。').waitFor();
  await mobilePage.locator('#dict-close').click();
  await mobilePage.locator('#sidebar-toggle').click();
  await mobilePage.locator('#wordbook-open').click();
  assert.equal(await prompt.textContent(), await mobilePage.locator('.full-answer').first().textContent());
  assert.equal(await prompt.locator('strong').textContent(), 'written');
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
  console.log('Verified accounts, source sentences, spaced reviews, marks, two-device sync, private backups, offline retry and answer dialog.');
} catch (error) {
  // The Windows launcher runs this suite in a child process. Surface the failing
  // assertion in Checks without including request headers, test data or screenshots.
  if (process.env.GITHUB_ACTIONS === 'true') {
    const frame = error.stack?.match(/tests[\\/](practice-browser|browser)\.mjs:(\d+):\d+/);
    const where = frame ? 'file=tests/' + frame[1] + '.mjs,line=' + frame[2] + ',' : '';
    const numbers = [error.actual,error.expected].every(Number.isFinite)
      ? ' (actual ' + error.actual + ', expected ' + error.expected + ')' : '';
    console.error('::error ' + where + 'title=Browser acceptance::' + error.name + numbers);
  }
  throw error;
} finally {
  await browser.close();
}
