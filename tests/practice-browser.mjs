import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

export async function verifyPracticeRoute(page, year, id) {
  const paper = page.locator('#exam-paper');
  const lesson = JSON.parse(await readFile(new URL('../data/'+year+'/'+id+'.json', import.meta.url), 'utf8'));
  const source = year + '/' + id;
  await page.locator('.mode-nav [data-mode=practice]').evaluate(button => button.click());
  await paper.waitFor();
  assert.equal(new URL(page.url()).searchParams.get('mode'), 'practice');
  const summary = await paper.evaluate(root => ({
    choiceNumbers:[...root.querySelectorAll('[data-question]')].map(el => el.dataset.question),
    fields:[...root.querySelectorAll('[data-response]')].map(el => el.dataset.response),
    options:root.querySelectorAll('[data-pick]').length,
    targets:root.querySelectorAll('.exam-tag').length,
    text:[...root.querySelectorAll('.exam-passage p')].map(el => {
      const copy = el.cloneNode(true);
      for (const blank of copy.querySelectorAll('.exam-blank')) blank.replaceWith('[' + blank.querySelector('select').dataset.response + ']');
      for (const number of copy.querySelectorAll('.exam-tag')) number.remove();
      for (const graphic of copy.querySelectorAll('table,figure')) graphic.remove();
      return copy.textContent.replace(/\s/g,'');
    }),
    leaks:document.querySelectorAll('#lesson-content :is(.answer-word,.full-answer,.sentence-card,[data-answer],.key-row,#model)').length,
    selected:root.querySelectorAll('[aria-pressed=true]').length,
    overflow:root.scrollWidth - root.clientWidth
  }));
  assert.equal(summary.leaks + summary.selected,0,source);
  assert.ok(summary.overflow <= 1,source + ' overflow ' + summary.overflow);
  const numbers = lesson.questions?.map(q => String(q.n)) ?? [];
  if (id === 'writing') {
    assert.deepEqual(summary.fields,['writing']);
    assert.deepEqual(summary.text,lesson.prompt.map(p => p.replace(/\s/g,'')),source);
    assert.equal(await paper.locator('img').count(),Number(Boolean(lesson.figure)));
    assert.equal(await paper.locator('table').count(),Number(Boolean(lesson.table)));
    return;
  }
  assert.deepEqual(summary.choiceNumbers, ['bank','gap'].includes(id) ? [] : numbers,source);
  assert.deepEqual(summary.fields, id.startsWith('r') ? [] : numbers,source);
  assert.equal(summary.options,lesson.questions.reduce((n,q) => n + Object.keys(q.options || {}).length, 0),source);
  if (id === 'e2c') assert.equal(summary.targets,5,source);
  if (lesson.note) assert.equal(await paper.locator('.exam-note').textContent(),lesson.note);
  const paragraphs = id === 'c2e' ? [] : lesson.passages.map(p => {
    let en = p.en;
    for (const [a,b,n] of [...p.spans].sort((a,b)=>b[0]-a[0])) en = en.slice(0,a)+'['+n+']'+en.slice(b);
    return en.replace(/\s/g,'');
  });
  assert.deepEqual(summary.text,paragraphs,source);
}

async function draw(page, locator, offset = 0) {
  await locator.scrollIntoViewIfNeeded();
  const {x,y,width,height} = await locator.boundingBox();
  const start = x + 2, top = y + height/2 + offset;
  await page.mouse.move(start,top);
  await page.mouse.down();
  await page.mouse.move(x+width-2,top+1,{steps:10});
  await page.mouse.up();
}
const practiceURL = (base, year, id) => base + '/?mode=practice&year=' + year + '&unit=' + id;
async function practice(page, base, year, id) {
  await page.goto(practiceURL(base,year,id), {waitUntil:'domcontentloaded'});
  await page.locator('#ink-open').waitFor();
}
const saved = page => page.locator('#draft-status').filter({hasText:'已保存到云端'}).waitFor();
const lines = page => page.locator('.ink-layer path');

export async function guestInk(base, context) {
  const device = await context({viewport:{width:1240,height:870},hasTouch:true});
  const page = await device.newPage();
  await page.route('**/api/auth/me',route => route.fulfill({status:401,json:{}}));
  const errors = [];
  page.on('pageerror',e => errors.push(e.message));
  await page.goto(base);
  await page.locator('[data-region=zhejiang]').click();
  await page.locator('#practice-setup').waitFor();
  assert.equal((await page.locator('.topbar').boundingBox()).height,56);
  assert.equal(await page.locator('#exam-paper').count(),0);
  await page.goto(practiceURL(base,2026,'r1'));
  await page.locator('#ink-open').waitFor();
  assert.equal(await page.locator('.brand-name').textContent(),'浙江省专升本英语历年真题');
  assert.deepEqual(await page.locator('.mode-nav .type-card-name').allTextContents(),['刷题','历年真题解析','我的单词本','我的']);
  assert.equal(await page.locator('.topbar #province').count(),0);
  assert.equal(await page.locator('#profile-settings').isVisible(),false);
  await page.locator('#profile-toggle').click();
  await page.locator('#local-records').click();
  await page.locator('#local-dialog[open] #legacy-wordbook-export').waitFor();
  await page.locator('[data-close=local-dialog]').click();
  await page.locator('#profile-toggle').click();
  assert.equal(await page.locator('#year option').count(),14);
  const directory = page.locator('#type-nav');
  const colors = () => directory.locator('[data-type]').evaluateAll(rows =>
    rows.map(row => getComputedStyle(row).backgroundColor));
  assert.deepEqual(await directory.locator('.type-card-name').allTextContents(),
    ['选词填空','阅读理解','七选五','完形填空','简答题','汉译英','英译汉','写作']);
  assert.doesNotMatch(await directory.textContent(), /\d|Passage/);
  assert.equal(await directory.locator('#reading-menu [data-unit]:visible').count(),4);
  const palette = await colors();
  assert.equal(new Set(palette).size,8);
  await directory.locator('[data-unit=r2]').click();
  await page.locator('#exam-paper.paper-r2').waitFor();
  await directory.locator('[data-unit=r1]').click();
  await page.locator('#exam-paper.paper-r1').waitFor();
  const lookup=page.locator('.exam-passage [data-word=behavior]').first();
  await lookup.click();
  await page.locator('#dict-content .phonetic-ipa').first().waitFor();
  assert.equal(await page.locator('#dict-content .dict-sense').count(),0);
  await page.locator('#dict-content .dict-reveal').click();
  await page.locator('#dict-content .dict-sense').first().waitFor();
  await page.locator('#dict-close').click();
  await lookup.click();
  await page.locator('#dict-content .dict-reveal').waitFor();
  await page.locator('#dict-close').click();
  assert.equal(await page.locator('#ink-panel').isVisible(),false);
  await page.getByRole('button',{name:'笔迹', exact:true}).click();
  const word = page.locator('.exam-passage [data-pin]').nth(12);
  await page.locator('[data-color="2"]').click();
  await page.locator('[data-width="4"]').click();
  await draw(page,word);
  assert.equal(await lines(page).first().getAttribute('stroke-width'),'4');
  assert.equal(await lines(page).first().getAttribute('stroke'),'#dc3645');
  await page.locator('[data-tool=marker]').click();
  const other = page.locator('.exam-passage [data-pin]').nth(1);
  await draw(page,other);
  assert.equal(await lines(page).count(),2);
  await page.locator('[data-tool=eraser]').click();
  await draw(page,other);
  assert.equal(await lines(page).count(),1);
  await page.locator('[data-tool=undo]').click();
  assert.equal(await lines(page).count(),2);
  await page.locator('[data-tool=redo]').click();
  assert.equal(await lines(page).count(),1);
  await page.locator('[data-tool=back]').click();
  assert.ok(await lines(page).first().isHidden());
  await page.locator('#ink-open').click();
  assert.ok(await lines(page).first().isVisible());
  await page.locator('[data-tool=move]').click();
  await page.locator('[data-pick="1"][data-value=B]').click();
  assert.ok(await page.locator('#ink-panel').isHidden());
  assert.ok(await lines(page).first().isHidden());
  await page.locator('#draft-status').filter({hasText:'已保存到本机'}).waitFor();
  await page.reload();
  await page.locator('#ink-open').waitFor();
  assert.equal(await lines(page).count(),1);
  assert.ok(await lines(page).first().isHidden());
  assert.equal(await page.locator('[data-pick="1"][aria-pressed=true]').getAttribute('data-value'),'B');
  async function switchToReading(region){
    await page.locator('#profile-toggle').click();
    await page.selectOption('#province',region);
    await page.locator('#practice-setup').waitFor();
    assert.equal(await page.locator('#exam-paper').count(),0);
    await page.locator('[data-passage=r1]').click();
    await page.locator('#practice-start').click();
    await page.locator('#ink-open').waitFor();
    assert.equal(await page.locator('html').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(245, 245, 247)');
    assert.ok(await page.locator('#exam-paper').isVisible());
    assert.equal(await page.locator('.exam-passage p').first().evaluate(el=>getComputedStyle(el).textAlign),'justify');
    assert.ok(await page.locator('#practice-size').isVisible());
    assert.equal((await page.locator('#practice-bar').boundingBox()).height,46);
    assert.ok((await page.locator('#practice-size').boundingBox()).height>=44);
    await page.locator('#practice-size').click();
    await page.locator('#profile-toggle').waitFor();
  }
  await switchToReading('henan');
  await page.locator('.exam-passage [data-word=Trees]').first().waitFor();
  await page.locator('#ink-open').waitFor();
  assert.equal(await lines(page).count(),0);
  assert.equal(await page.locator('[data-pick][aria-pressed=true]').count(),0);
  await page.locator('[data-pick="1"][data-value=C]').click();
  await page.locator('#draft-status').filter({hasText:'已保存到本机'}).waitFor();
  await page.locator('#practice-actions [data-check]').click();
  await page.locator('#check-dialog').getByText(/暂不评分/).waitFor();
  await page.locator('#check-dialog [data-close]').first().click();
  await page.goBack();
  await page.locator('#practice-setup').waitFor();
  await page.goBack();
  await page.locator('#ink-open').waitFor();
  assert.equal(await page.locator('#province').inputValue(),'zhejiang');
  assert.equal(await lines(page).count(),1);
  assert.equal(await page.locator('[data-pick="1"][aria-pressed=true]').getAttribute('data-value'),'B');
  await page.goForward();
  await page.locator('#practice-setup').waitFor();
  await page.goForward();
  await page.locator('#ink-open').waitFor();
  assert.equal(await page.locator('[data-pick="1"][aria-pressed=true]').getAttribute('data-value'),'C');
  await switchToReading('shandong');
  await page.locator('#ink-open').waitFor();
  assert.equal(await lines(page).count(),0);
  assert.equal(await page.locator('[data-pick][aria-pressed=true]').count(),0);
  await page.locator('[data-pick="11"][data-value=D]').click();
  await page.locator('#draft-status').filter({hasText:'已保存到本机'}).waitFor();
  await page.selectOption('#year','2004');
  await page.locator('[data-type=terms]').click();
  await page.locator('#ink-open').waitFor();
  await page.selectOption('[data-response="51"]','A');
  await page.selectOption('[data-response="51-2"]','S');
  await page.locator('#draft-status').filter({hasText:'已保存到本机'}).waitFor();
  await page.reload();
  await page.locator('#ink-open').waitFor();
  assert.equal(await page.locator('[data-response="51"]').inputValue(),'A');
  assert.equal(await page.locator('[data-response="51-2"]').inputValue(),'S');
  assert.match(await page.locator('.exam-progress').textContent(),/2\s*\/\s*10/);
  await page.locator('#practice-actions [data-check]').click();
  assert.match(await page.locator('.exam-result').first().textContent(),/A · Television Engineering.*S · Types Of Historical Carriages/);
  await page.locator('#check-dialog [data-close]').first().click();
  await page.selectOption('#year','2026');
  await page.locator('[data-type=reading]').click();
  await page.locator('#ink-open').waitFor();
  assert.equal(await page.locator('[data-pick="11"][aria-pressed=true]').getAttribute('data-value'),'D');
  await switchToReading('zhejiang');
  await page.locator('#ink-open').waitFor();
  await page.setViewportSize({width:390,height:844});
  await page.waitForFunction(() => {
    const word = document.querySelectorAll('.exam-passage [data-pin]')[12].getBoundingClientRect();
    const path = document.querySelector('.ink-layer path').getBoundingClientRect();
    return Math.abs(path.x - word.x) < 4 && Math.abs(path.y-word.y-word.height/2) < 2;
  });
  assert.ok(await page.evaluate(() => document.querySelector('#ink-open').getBoundingClientRect().left >=
    document.querySelector('.exam-passage').getBoundingClientRect().right));
  // Windows Chrome can restore the previous question's scroll position on reload.
  // Let the desktop sidebar's resize animation finish before using touch coordinates.
  await page.evaluate(async () => {
    window.scrollTo({top:0,behavior:'instant'});
    await Promise.allSettled(document.querySelector('#main-shell').getAnimations().map(animation => animation.finished));
  });
  await page.locator('#ink-open').click();
  assert.ok(await lines(page).first().isVisible());
  await other.scrollIntoViewIfNeeded();
  const pos = await other.boundingBox();
  await page.touchscreen.tap(pos.x + 6, pos.y + 8);
  assert.equal(await lines(page).count(),2);
  await page.locator('[data-tool=clear]').click();
  assert.equal(await lines(page).count(),0);
  await page.locator('[data-tool=undo]').click();
  assert.equal(await lines(page).count(),2);
  await page.locator('[data-tool=clear]').click();
  await page.keyboard.press('Escape');
  await page.locator('#draft-status').filter({hasText:'已保存到本机'}).waitFor();
  await page.reload();
  await page.locator('#ink-open').waitFor();
  assert.equal(await lines(page).count(),0);
  await page.locator('#practice-actions [data-check]').click();
  await page.locator('#check-dialog .exam-score b').filter({hasText:'1'}).waitFor();
  await page.locator('#check-dialog [data-mode=analysis]').click();
  await page.locator('#answers').waitFor();
  assert.equal(await page.locator('#ink-open').count(),0);
  assert.deepEqual(await colors(),palette);
  assert.match(await directory.textContent(), /Passage One/);
  await page.goBack();
  await page.locator('#ink-open').waitFor();
  assert.equal(await page.locator('[data-pick="1"][aria-pressed=true]').count(),1);
  await practice(page,base,2026,'cloze');
  await page.selectOption('[data-response="36"]','A');
  assert.equal(await page.locator('[data-pick="36"][data-value=A]').getAttribute('aria-pressed'),'true');
  await page.locator('[data-pick="36"][data-value=C]').click();
  assert.equal(await page.locator('[data-response="36"]').inputValue(),'C');
  await practice(page,base,2023,'r2');
  await page.locator('[data-pick="6"][data-value=C]').click();
  await page.locator('.exam-pager [data-check]').click();
  assert.equal(await page.locator('#check-dialog .match').count(),1);
  await practice(page,base,2016,'cloze');
  await page.locator('#practice-actions [data-check]').click();
  assert.equal(await page.locator('.exam-result').nth(16).locator('span').textContent(),'对照');
  await practice(page,base,2018,'writing');
  await page.locator('textarea').fill('My writing <script>test</script>');
  await page.locator('#practice-actions [data-check]').click();
  assert.equal(await page.locator('#check-dialog script').count(),0);
  await page.locator('#draft-status').filter({hasText:'已保存到本机'}).waitFor();
  await page.reload();
  await page.locator('#ink-open').waitFor();
  assert.equal(await page.locator('textarea').inputValue(),'My writing <script>test</script>');
  await page.locator('#sidebar-toggle').click();
  await page.selectOption('#year','2019');
  await page.locator('#type-nav [data-type=writing]').click();
  await page.locator('#ink-open').waitFor();
  assert.equal(await page.locator('textarea').inputValue(),'');
  await page.locator('.source-figure').waitFor();
  assert.deepEqual(errors,[]);
  await device.close();
}

export async function accountInk(base, first, second) {
  const a = await first.newPage(), b = await second.newPage();
  await practice(a,base,2026,'bank');
  await a.route('**/api/practice/**',route => route.request().method()==='PUT' ? route.abort() : route.continue());
  await a.selectOption('[data-response="26"]','B');
  await a.locator('#ink-open').click();
  await draw(a,a.locator('.exam-pool [data-pin]').nth(1));
  await a.locator('#draft-status button').filter({hasText:'重试'}).waitFor();
  await a.unroute('**/api/practice/**');
  await a.locator('#draft-status button').click();
  await saved(a);
  await practice(b,base,2026,'bank');
  assert.equal(await b.locator('[data-response="26"]').inputValue(),'B');
  assert.equal(await lines(b).count(),1);
  assert.ok(await lines(b).first().isHidden());
  await b.locator('#ink-open').click();
  assert.ok(await lines(b).first().isVisible());
  await b.locator('[data-tool=clear]').click();
  await saved(b);
  await a.selectOption('[data-response="26"]','C');
  await a.locator('#draft-status button').filter({hasText:'载入云端'}).waitFor();
  a.once('dialog', dialog => dialog.accept());
  await a.getByRole('button',{name:'载入云端'}).click();
  await a.locator('#draft-status').filter({hasText:'已载入云端记录'}).waitFor();
  assert.equal(await lines(a).count(),0);
  assert.equal(await a.locator('[data-response="26"]').inputValue(),'B');
  await a.close();
  await b.close();
}
