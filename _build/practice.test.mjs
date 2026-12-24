import {after, test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';

const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium'});
after(() => browser.close());
const base = 'https://exam.test/zhentijiexi-zhejiang/';

async function open(t, mobile) {
  const context = await browser.newContext({
    serviceWorkers:'block', hasTouch:mobile, isMobile:mobile,
    viewport:mobile ? {width:390,height:844} : {width:1280,height:890}
  });
  const errors = [];
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors,[]);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    const url = route.request().url();
    if (!url.startsWith(base)) return route.abort();
    const name = new URL(url).pathname.slice(new URL(base).pathname.length) || 'index.html';
    if (name.includes('..') || !/^[a-z0-9_./-]+$/.test(name)) return route.abort();
    return route.fulfill({path:fileURLToPath(new URL('../'+name,import.meta.url))});
  });
  if (mobile) await page.addInitScript(() => {
    Element.prototype.requestFullscreen = () => Promise.reject(new Error('No element fullscreen'));
  });
  await page.goto(base);
  await page.click('[data-region=zhejiang]');
  await page.locator('#practice-setup').waitFor();
  return page;
}

for (const mobile of [false,true]) test('Local fonts and reading metrics on '+(mobile?'mobile':'desktop'), async t=>{
  const page=await open(t,mobile);
  const size=(desktop,phone)=>mobile?phone:desktop;
  const justified=async selector=>{
    const align=await page.locator(selector).first().evaluate(el=>getComputedStyle(el).textAlign);
    assert.equal(align,'justify',selector);
  };
  const check=async (selector,px,family,line,weight)=>{
    const style=await page.locator(selector).first().evaluate(el=>{
      const s=getComputedStyle(el);
      return [s.fontFamily,s.fontSize,parseFloat(s.lineHeight),Number(s.fontWeight)];
    });
    assert.match(style[0],family,selector);
    assert.equal(style[1],px+'px',selector);
    if (line) assert.ok(Math.abs(style[2]-px*line)<0.05,selector+' line height');
    if (weight) assert.equal(style[3],weight,selector+' weight');
  };
  const han=/Source Han Sans SC/, english=/^Georgia, "Times New Roman"/;
  const headerHeight=size(56,52);
  assert.equal((await page.locator('.topbar').boundingBox()).height,headerHeight);
  await check('.brand-name',size(24,20),han);
  await check('#practice-year',size(16,15),han);
  await page.evaluate(()=>document.fonts.ready);
  const loaded=await page.evaluate(()=>[...document.fonts].filter(f=>f.status==='loaded').map(f=>f.family));
  assert.ok(loaded.some(f=>f.includes('Source Han Sans SC')));
  assert.ok(!loaded.some(f=>f.includes('Inter')));
  await page.click('[data-passage=r1]');
  await page.click('#practice-start');
  await check('.exam-heading h2',size(22,20),english,1.3,700);
  assert.equal((await page.locator('#practice-bar').boundingBox()).height,46);
  for (const selector of ['#practice-size','#practice-reselect','#practice-jump']) {
    const {y,height}=await page.locator(selector).boundingBox();
    assert.ok(y>=0 && y+height<=46 && height>=(selector==='#practice-jump'?36:44),selector);
  }
  await check('.exam-passage',size(20,18),english,1.8);
  await check('.exam-stem',size(19,18),english,1.65);
  await check('.exam-choices button',size(19,18),english,1.65);
  for (const selector of ['.exam-passage p','.exam-stem > span','.exam-choices button > span']) await justified(selector);
  const gaps=await page.locator('.exam-passage p').first().evaluate(p=>{
    const edge=p.getBoundingClientRect().right;
    const words=[...p.querySelectorAll(':scope > [data-pin]')].map(el=>el.getBoundingClientRect());
    const firstLine=words.filter(r=>Math.abs(r.top-words[0].top)<2);
    return [edge-firstLine.at(-1).right,edge-words.at(-1).right];
  });
  assert.ok(Math.abs(gaps[0])<1 && gaps[1]>1,'Align the first line and keep the final line natural');
  await page.goto(base+'?year=2026&unit=r1');
  await check('.reading-subnav-label',size(22,20),english,1.3,700);
  await check('.article .word',size(20,18),english,1.8);
  await check('.sentence-line',size(20,18),english,1.8);
  await check('.choice-text',size(19,18),english,1.65);
  await check('.grammar-content p',16,han,1.8,400);
  await check('.explanation p',16,han,1.8,400);
  await check('.translation p',size(17,16),han,1.8);
  await check('.key-word',size(18,17),english);
  for (const selector of ['.article p','.choice-text','.sentence-line','.grammar-content p','.explanation p','.translation p']) await justified(selector);
  const answerOffset=await page.locator('.comprehension-answer-letter').first().evaluate(el=>{
    const range=document.createRange();
    range.selectNodeContents(el);
    const letter=range.getBoundingClientRect(),box=el.getBoundingClientRect();
    return (letter.left+letter.right-box.left-box.right)/2;
  });
  assert.ok(Math.abs(answerOffset)<1,'The answer letter stays centered over its underline');
  assert.equal(await page.locator('.article p+p').first().evaluate(el=>getComputedStyle(el).marginTop),'16px');
  await page.click('.section-tabs a[href="#sentences"]');
  const top=(await page.locator('#sentences').boundingBox()).y;
  assert.ok(Math.abs(top-headerHeight-16)<1,'Only one header offset above the selected section');
  await page.click('.section-tabs a[href="#passage"]');
  await page.locator('#passage .word[data-word=behavior]').first().click();
  await check('#dict-word',size(26,24),/^Inter/,1.3,600);
  await check('.phonetic-ipa',size(16,15),/^Arial/);
  await check('.dict-sense',16,han,1.8);
  await page.click('#wordbook-save');
  await page.click('#dict-close');
  if (mobile) await page.click('#sidebar-toggle');
  await page.click('#wordbook-open');
  await page.click('[data-book-view=learn]');
  await check('.study-prompt h3',size(26,24),/^Inter/,1.3,600);
  await check('.study-sentence',size(20,18),english,1.8);
  await justified('.study-sentence');
  await page.click('[data-book-view=plan]');
  await check('.wordbook-entry-word',size(26,24),/^Inter/,1.3,600);
  await page.evaluate(()=>document.fonts.ready);
  assert.ok(await page.evaluate(()=>[...document.fonts].some(f=>f.family.includes('Inter')&&f.status==='loaded')));
  assert.ok(await page.evaluate(()=>performance.getEntriesByType('resource')
    .filter(r=>r.initiatorType==='css' || r.name.endsWith('.woff2')).every(r=>r.name.startsWith(location.origin+'/'))));
});

test('My settings keep the existing collapsed preference and local wordbook export', async t=>{
  const page=await open(t,false);
  assert.equal(await page.locator('.topbar #province,.topbar #account-open').count(),0);
  assert.equal(await page.locator('#wordbook-open + #profile-toggle').innerText(),'我的');
  assert.equal(await page.locator('#province').isVisible(),false);
  await page.click('#sidebar-toggle');
  await page.waitForSelector('body.sidebar-collapsed');
  await page.getByRole('button',{name:'我的',exact:true}).click();
  await page.waitForSelector('#profile-settings:not([hidden])');
  assert.equal(await page.getAttribute('#profile-toggle','aria-expanded'),'true');
  assert.equal(await page.getByRole('combobox',{name:'地区更改'}).inputValue(),'zhejiang');
  assert.equal(await page.locator('#province option').count(),6);
  await page.getByRole('button',{name:'本地记录保存'}).click();
  await page.waitForSelector('#account-dialog[open]');
  assert.equal(await page.innerText('#account-title'),'本地记录保存');
  const data=[{word:'book',label:'book',gloss:'书'}];
  await page.evaluate(words=>localStorage.setItem('zhejiang-wordbook',JSON.stringify(words)),data);
  const event=page.waitForEvent('download');
  await page.click('#legacy-wordbook-export');
  const download=await event;
  const backup=JSON.parse(await readFile(await download.path(),'utf8'));
  assert.deepEqual(backup.wordbook,data);
  assert.equal(backup.settings.sidebar,'collapsed');
  await page.keyboard.press('Escape');
  await page.locator('#account-dialog').waitFor({state:'hidden'});
  assert.equal(await page.locator('#province').isVisible(),true);
  await page.keyboard.press('Escape');
  await page.waitForSelector('body.sidebar-collapsed');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'profile-toggle');
  assert.equal(await page.getAttribute('#profile-toggle','aria-expanded'),'false');
  await page.click('#profile-toggle');
  await page.selectOption('#province','jiangsu');
  await page.waitForSelector('body.sidebar-collapsed #practice-setup');
  assert.match(await page.innerText('.brand-name'),/江苏省专转本/);
  await page.reload();
  await page.waitForSelector('body.sidebar-collapsed #practice-setup');
  assert.equal(await page.inputValue('#province'),'jiangsu');
  assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('zhejiang-wordbook'))),data);
});

test('Mobile settings are reachable without clipping and close with the sidebar',async t=>{
  const page=await open(t,true);
  for(const width of [320,390,768]){
    await page.setViewportSize({width,height:568});
    await page.tap('#sidebar-toggle');
    await page.tap('#profile-toggle');
    assert.ok(await page.locator('#profile-settings').evaluate(async el=>{
      await document.fonts.ready;
      return [el,...el.children].every(row=>row.clientWidth>=row.scrollWidth && row.clientHeight>=44);
    }));
    await page.tap('.local-records');
    await page.waitForSelector('#account-dialog[open]');
    await page.tap('[data-close=account-dialog]');
    await page.tap('#sidebar-backdrop',{position:{x:width-12,y:20}});
    assert.equal(await page.getAttribute('#profile-toggle','aria-expanded'),'false');
    assert.equal(await page.getAttribute('#sidebar-toggle','aria-expanded'),'false');
  }
});

test('Narrow screens keep matching sentences inline and word banks inside their columns',async t=>{
  const page=await open(t,true);
  for (const width of [320,390,768]) {
    await page.setViewportSize({width,height:844});
    for (const path of ['?province=shandong&year=2009&unit=match','?year=2013&unit=bank','?year=2026&unit=bank']) {
      await page.goto(base+path);
      await page.locator('.matching-group,.word-bank').first().waitFor();
      const clipped=await page.evaluate(async()=>{
        await document.fonts.ready;
        const elems=document.querySelectorAll('.word-bank-wrap,.matching-group,.bank-item,.bank-item .word,.matching-row,.exam-pool b');
        return [...elems].filter(el=>el.clientWidth && el.scrollWidth>el.clientWidth+2).map(el=>el.textContent.slice(0,40));
      });
      assert.deepEqual(clipped,[],width+' '+path);
    }
  }
  await page.goto(base+'?year=2026&unit=r1');
  const end=page.locator('#s-1 .word-tail').filter({hasText:'activist'}).first();
  await end.scrollIntoViewIfNeeded();
  assert.equal(await end.locator('.word').textContent(),'activist');
  assert.ok((await end.textContent()).endsWith(','));
  assert.equal(await end.evaluate(el=>el.getClientRects().length),1);
});

async function overview(page,studied,total) {
  const home=page.locator('#wordbook-overview');
  await home.waitFor();
  assert.deepEqual(await home.locator('dt').allTextContents(),['已背单词','已加入单词']);
  assert.deepEqual(await home.locator('dd').allTextContents(),[String(studied),String(total)]);
  assert.deepEqual(await home.locator('button:visible').allTextContents(),['学习','计划']);
  assert.equal(await page.locator('#wordbook-content > *, .wordbook-heading .book-views').count(),0);
  assert.equal(await page.locator('#wordbook-page button:visible').count(),3);
}

test('Colors belong to individual occurrences and survive reload without recoloring other lessons', async t => {
  const page = await open(t,false);
  const legacy = JSON.stringify([{word:'the',color:'blue'}]);
  await page.evaluate(value => localStorage.setItem('zhejiang-guest-word-marks',value),legacy);
  const lesson = base+'?year=2026&unit=r1';
  await page.goto(lesson);
  const tokens = page.locator('#passage .article .word[data-word=the]');
  const marked = page.locator('#lesson-content [data-mark]');
  const colors = () => tokens.evaluateAll(words => words.map(b => b.dataset.mark || null));
  await tokens.first().waitFor();
  const original = await page.locator('#lesson-content').textContent();
  const expected = Array(await tokens.count()).fill(null);
  assert.ok(expected.length > 4);
  assert.equal(await marked.count(),0);
  await tokens.nth(3).click();
  for (const color of ['yellow','green','blue','purple','pink']) {
    await page.click('#word-marks [data-mark='+color+']');
    expected[3] = color;
    assert.deepEqual(await colors(),expected);
    assert.equal(await marked.count(),1);
  }
  await page.click('#dict-close');
  await tokens.nth(1).click();
  assert.ok(await page.isDisabled('#mark-clear'));
  await page.click('#word-marks [data-mark=green]');
  expected[1] = 'green';
  await page.click('#dict-close');
  await page.reload();
  await tokens.first().waitFor();
  assert.deepEqual(await colors(),expected);
  assert.equal(await marked.count(),2);
  await tokens.nth(3).click();
  await page.click('#mark-clear');
  await page.click('#dict-close');
  expected[3] = null;
  assert.deepEqual(await colors(),expected);
  assert.equal(await marked.count(),1);
  assert.equal(await page.locator('#lesson-content').textContent(),original);
  assert.equal(await page.evaluate(() => localStorage.getItem('zhejiang-guest-word-marks')),legacy);
  for (const query of ['?year=2026&unit=r2','?year=2025&unit=r1','?province=henan&year=2026&unit=r1']) {
    await page.goto(base+query);
    await page.locator('#lesson-content .word[data-word=the]').first().waitFor();
    assert.equal(await marked.count(),0);
  }
  await page.goto(lesson);
  await tokens.first().waitFor();
  assert.deepEqual(await colors(),expected);

  // Spelling-only marks can still be used on the wordbook card.
  await tokens.nth(1).click();
  await page.click('#wordbook-save');
  await page.locator('#wordbook-save[aria-pressed=true]').waitFor();
  await page.click('#dict-close');
  await page.click('#wordbook-open');
  await overview(page,0,1);
  await page.click('[data-book-view=learn]');
  await page.click('[data-reveal]');
  await page.click('[data-dictionary]');
  assert.equal(await page.getAttribute('#word-marks [data-mark=blue]','aria-pressed'),'true');
  await page.click('#mark-clear');
  await page.click('#dict-close');
  await page.click('#wordbook-close');
  await overview(page,0,1);
  await page.click('#wordbook-close');
  await page.locator('#passage').waitFor();
  assert.deepEqual(await colors(),expected);
});

test('Wordbook is a standalone page; return restores the expanded analysis and scroll position', async t => {
  const page = await open(t,false);
  await page.goto(base+'?year=2026&unit=r1');
  await page.click('.section-tabs [href="#sentences"]');
  await page.click('#s-3 summary');
  const previous = page.url();
  const top = await page.evaluate(()=>scrollY);
  assert.ok(top>0);
  await page.click('#wordbook-open');
  assert.equal(page.url(),base+'wordbook.html');
  assert.match(await page.title(),/^我的单词本/);
  assert.equal(await page.locator('main h1:visible').innerText(),'我的单词本');
  assert.equal(await page.locator('dialog[open],#passage,#exam-paper,#practice-setup').count(),0);
  assert.equal(await page.locator('.lesson-hero:visible,#year:visible,#type-nav:visible,#practice-bar:visible,#ink-tools:visible').count(),0);
  assert.equal(await page.locator('.mode-nav [aria-current=page]').getAttribute('id'),'wordbook-open');
  assert.equal(await page.locator('.mode-nav [aria-pressed=true]').count(),0);
  assert.equal(await page.evaluate(()=>scrollY),0);
  await overview(page,0,0);
  for (const view of ['learn','plan']) {
    await page.click('[data-book-view='+view+']');
    assert.ok(await page.isVisible('#wordbook-page .study-empty'));
    assert.equal(await page.isVisible('#wordbook-overview'),false);
    await page.goBack();
    await overview(page,0,0);
  }
  await page.click('#wordbook-close');
  await page.locator('#s-3[open]').waitFor();
  assert.equal(page.url(),previous);
  assert.equal(await page.getAttribute('.section-tabs a.active','href'),'#sentences');
  await page.waitForFunction(y=>Math.abs(scrollY-y)<2,top);
  await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
  assert.ok(Math.abs(await page.evaluate(()=>scrollY)-top)<2);
  await page.goForward();
  await page.locator('#wordbook-page').waitFor();
  await page.reload();
  await page.locator('#wordbook-page').waitFor();
  await page.click('.mode-nav [data-mode=analysis]');
  await page.locator('#s-3[open]').waitFor();
  assert.equal(page.url(),previous);
  await page.click('.section-tabs [href="#answers"]');
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('#answers')?.getBoundingClientRect().top < innerHeight);
  assert.equal(await page.getAttribute('.section-tabs a.active','href'),'#answers');
});

test('Wordbook counts distinct graded words across sessions, repeat reviews and removals', async t => {
  const page=await open(t,false);
  const nextReviewAt='2099-01-01T00:00:00Z';
  const words=[
    {word:'time',label:'time',reviewCount:7,rating:'again',reviewStage:0,nextReviewAt},
    {word:'different',label:'different',reviewCount:1,rating:'fuzzy',reviewStage:1,nextReviewAt},
    {word:'difficult',label:'difficult',reviewCount:5,rating:'familiar',reviewStage:4,nextReviewAt},
    {word:'school',label:'school',starred:true}
  ];
  await page.evaluate(data=>localStorage.setItem('zhejiang-wordbook',data),JSON.stringify(words));
  await page.goto(base+'wordbook.html');
  await overview(page,3,4);
  assert.equal(await page.evaluate(()=>localStorage.getItem('zhejiang-wordbook')),JSON.stringify(words));
  await page.click('[data-book-view=learn]');
  assert.equal(await page.innerText('.study-prompt h3'),'school');
  await page.click('[data-reveal]');
  await page.goBack();
  await overview(page,3,4);
  await page.goForward();
  await page.click('[data-grade=again]');
  await page.locator('.study-result').waitFor();
  await page.click('#wordbook-close');
  await overview(page,4,4);
  await page.reload();
  await overview(page,4,4);
  await page.click('[data-book-view=plan]');
  assert.equal(await page.locator('.study-prompt').count(),0);
  assert.equal(await page.locator('.wordbook-entry').count(),4);
  await page.click('[data-practice]');
  assert.equal(await page.innerText('.study-prompt h3'),'time');
  await page.click('[data-grade=familiar]');
  await page.locator('.study-result').waitFor();
  await page.click('#wordbook-open');
  await overview(page,4,4);
  await page.click('[data-book-view=plan]');
  await page.click('[data-review-word=time]');
  await page.click('#wordbook-save');
  await page.locator('#wordbook-save[aria-pressed=false]').waitFor();
  await page.click('#dict-close');
  await page.click('#wordbook-close');
  await overview(page,3,3);
});

test('Mobile wordbook keeps the shared collection, examples, ratings and plan when switching provinces', async t => {
  const page = await open(t,true);
  const saved = {word:'learn',label:'learn',pos:'v',gloss:'学习',sourceSentence:'We learn together.',zhContext:'我们一起学习。'};
  await page.evaluate(item=>localStorage.setItem('zhejiang-wordbook',JSON.stringify([item])),saved);
  const requests = [];
  page.on('request',r=>{if (/\/(data|henan)\/\d{4}/.test(r.url())) requests.push(r.url());});
  await page.goto(base+'?mode=wordbook&province=henan');
  await overview(page,0,1);
  await page.tap('[data-book-view=learn]');
  assert.equal(await page.innerText('.study-prompt strong'),saved.label);
  assert.equal(await page.locator('#wordbook-open').evaluate(a=>a.href),base+'wordbook.html?province=henan');
  assert.deepEqual(requests,[]);
  assert.equal(await page.locator('#wordbook-page dialog,#practice-setup,#exam-paper,#passage').count(),0);
  await page.tap('[data-reveal]');
  assert.equal(await page.innerText('.study-answer .example-translation'),saved.zhContext);
  await page.tap('[data-star]');
  await page.tap('[data-grade=fuzzy]');
  await page.locator('.study-result').waitFor();
  await page.tap('[data-book-view=plan]');
  await page.tap('[data-filter=starred]');
  await page.tap('#sidebar-toggle');
  await page.tap('#profile-toggle');
  await page.selectOption('#province','zhejiang');
  assert.equal(await page.getAttribute('#sidebar-toggle','aria-expanded'),'false');
  assert.equal(page.url(),base+'wordbook.html');
  assert.equal(await page.getAttribute('[data-book-view=plan]','aria-pressed'),'true');
  assert.equal(await page.innerText('.wordbook-entry-word'),saved.label);
  assert.equal(await page.innerText('.plan-when .rating-fuzzy'),'模糊');
  await page.tap('[data-review-word=learn]');
  await page.locator('#dictionary-dialog[open]').waitFor();
  await page.tap('#dict-close');
  await page.tap('#sidebar-toggle');
  await page.tap('#wordbook-open');
  await overview(page,1,1);
  assert.equal(await page.getAttribute('#sidebar-toggle','aria-expanded'),'false');
  assert.equal(await page.inputValue('#province'),'zhejiang');
  await page.reload();
  await overview(page,1,1);
  await page.tap('[data-book-view=plan]');
  assert.equal(await page.getAttribute('[data-star]','aria-pressed'),'true');
  assert.equal(await page.innerText('.plan-when .rating-fuzzy'),'模糊');
  await page.tap('#wordbook-close');
  await overview(page,1,1);
  await page.tap('#wordbook-close');
  await page.locator('#practice-setup').waitFor();
  assert.equal(new URL(page.url()).pathname,new URL(base).pathname);
  await page.reload();
  await page.locator('#practice-setup').waitFor();
});

async function dictionaryFiles(page,words) {
  return page.evaluate(list=>{
    const {shards}=JSON.parse(document.getElementById('initial-exams').textContent);
    return list.map(word=>'lexicon/'+shards.findLast(([key])=>key<=word)[1]+'.json');
  },words);
}

test('A slow dictionary or translation does not hold back a saved meaning or sentence', async t => {
  const page=await open(t,true);
  const pending=Promise.withResolvers();
  t.after(()=>pending.resolve());
  const item={word:'experience',label:'experience',pos:'n',gloss:'经历',sourceSentence:'I have experience.'};
  await page.evaluate(item=>localStorage.setItem('zhejiang-wordbook',JSON.stringify([item])),item);
  let requests=0;
  await page.route('**/lexicon/*.json',async route=>{
    requests++;
    await pending.promise;
    await route.fallback();
  });
  await page.route('**/word-sources.json',async route=>{
    await pending.promise;
    await route.fulfill({json:{'我有经验。':item.sourceSentence}});
  });
  const warm=page.waitForRequest('**/lexicon/*.json');
  await page.tap('#sidebar-toggle');
  await page.tap('#wordbook-open');
  await overview(page,0,1);
  assert.equal(requests,0);
  await page.tap('[data-book-view=learn]');
  await warm;
  assert.equal(await page.locator('.study-definition').count(),0);
  const first=await page.evaluate(()=>{
    document.querySelector('[data-reveal]').click();
    return [document.querySelector('.study-definition').textContent,document.querySelector('.word-example strong').textContent];
  });
  assert.match(first[0],/名词.*经历/);
  assert.equal(first[1],'experience');
  pending.resolve();
  await page.locator('.study-definition').filter({hasText:'经验'}).waitFor();
  assert.equal(await page.innerText('.word-example .example-translation'),'我有经验。');
  assert.equal(await page.locator('.word-example .study-sentence').count(),1);
  assert.equal(requests,1);
});

test('Prime only the active and next words, fetch the base in parallel and ignore late answers', async t => {
  const page=await open(t,false);
  const primary=Promise.withResolvers();
  const pending=Promise.withResolvers();
  t.after(()=>{primary.resolve();pending.resolve()});
  const words=['took','important','experience'];
  await page.evaluate(words=>localStorage.setItem('zhejiang-wordbook',JSON.stringify(
    words.map(word=>({word,label:word})))),words);
  const [first,baseForm,next,third]=await dictionaryFiles(page,['took','take','important','experience']);
  assert.notEqual(first,baseForm);
  const hits=[];
  await page.route('**/lexicon/*.json',async route=>{
    const path=route.request().url().slice(base.length);
    hits.push(path);
    if(path===first)await primary.promise;
    if(path===baseForm)await pending.promise;
    await route.fallback();
  });
  const warming=Promise.all([page.waitForRequest(base+first),page.waitForRequest(base+baseForm),page.waitForResponse(base+next)]);
  await page.click('#wordbook-open');
  await overview(page,0,3);
  assert.deepEqual(hits,[]);
  await page.click('[data-book-view=learn]');
  await warming;
  assert.deepEqual(hits.slice().sort(),[first,baseForm,next].sort());
  await page.click('[data-reveal]');
  primary.resolve();
  assert.match(await page.innerText('.study-definition .dict-sense'),/拿/);
  await page.click('[data-grade=fuzzy]');
  const thirdReady=page.waitForRequest(base+third);
  await page.click('[data-next]');
  await thirdReady;
  const meaning=await page.evaluate(()=>{
    document.querySelector('[data-reveal]').click();
    return document.querySelector('.study-definition').textContent;
  });
  assert.match(meaning,/重要/);
  const late=page.waitForResponse(base+baseForm);
  pending.resolve();
  await late;
  await page.click('[data-dictionary]');
  assert.equal(await page.innerText('#dict-word'),'important');
  assert.equal(await page.textContent('.study-definition'),meaning);
  assert.equal(hits.length,4);
});

test('Data saver postpones dictionary downloads until reveal; failed requests can be retried', async t => {
  const page=await open(t,false);
  await page.evaluate(()=>{
    Object.defineProperty(navigator,'connection',{value:{saveData:true},configurable:true});
    localStorage.setItem('zhejiang-wordbook',JSON.stringify([{word:'learn',label:'learn'}]));
  });
  let calls=0;
  await page.route('**/lexicon/*.json',route=>++calls===1 ? route.abort() : route.fallback());
  await page.route('**/dict/l.json',route=>route.abort());
  await page.click('#wordbook-open');
  await page.click('[data-book-view=learn]');
  await page.locator('[data-reveal]').waitFor();
  assert.equal(calls,0);
  await page.click('[data-reveal]');
  await page.locator('.study-definition .dict-fallback').waitFor();
  await page.click('[data-dictionary]');
  assert.match(await page.innerText('#dict-content .dict-senses'),/学习/);
  assert.equal(calls,2);
});

test('The dedicated URL escapes an old cached homepage, upgrades the worker and survives offline reloads', async t => {
  const file = name => readFile(new URL('../'+name,import.meta.url),'utf8');
  const [home,book,worker,study] = await Promise.all(['index.html','wordbook.html','sw.js','study.js'].map(file));
  assert.equal(book,home);
  // Requests intercepted by Playwright routing disable the real HTTP cache.
  // Exercise ordinary link navigation on a private loopback origin instead.
  const prefix = new URL(base).pathname;
  const legacy = `
    self.onactivate = event => event.waitUntil(self.clients.claim());
    self.onfetch = event => {
      if (new URL(event.request.url).pathname === new URL(self.registration.scope).pathname)
        event.respondWith(new Response('<title>old homepage</title>',{headers:{'Content-Type':'text/html'}}));
    };
  `;
  let navigations = 0;
  const server = createServer((req,res)=>{
    const url = new URL(req.url,base);
    const path = url.pathname.slice(prefix.length);
    const js = path==='sw.js';
    const body = js ? (url.search ? worker : legacy) : path==='study.js' ? study :
      path==='wordbook.html' ? book : path==='start.html' ? '<title>start</title>' : path==='' ? home : null;
    if (path==='wordbook.html') navigations++;
    res.writeHead(body ? 200 : 404,{
      'Content-Type':(js || path==='study.js')?'application/javascript':'text/html; charset=utf-8',
      'Content-Security-Policy':"script-src 'self' 'unsafe-inline'",
      'Cache-Control':'max-age=600'
    });
    res.end(body || '');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const context = await browser.newContext({serviceWorkers:'allow'});
  t.after(async()=>{await context.close();server.close()});
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const root = 'http://127.0.0.1:'+server.address().port+prefix;
  const follow = path => Promise.all([page.waitForNavigation(),page.evaluate(href=>{
    const a=document.createElement('a');
    a.href=href;
    document.body.append(a);
    a.click();
  },root+path)]);
  await page.goto(root+'start.html');
  const [filename]=await dictionaryFiles(await open(t,false),['learn']);
  await page.evaluate(async ({directory,filename,body})=>{
    const cache=await caches.open('exam-static:'+directory+':previous');
    await cache.put(filename,new Response(body,{headers:{'Content-Type':'application/json'}}));
  },{directory:prefix,filename,body:await file(filename)});
  await page.evaluate(async()=>{
    localStorage.setItem('zhejiang-wordbook',JSON.stringify([{word:'learn',label:'learn'}]));
    await navigator.serviceWorker.register('sw.js');
  });
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
  await follow('?mode=wordbook');
  assert.equal(await page.title(),'old homepage');
  await follow('wordbook.html');
  await overview(page,0,1);
  await page.click('[data-book-view=learn]');
  assert.equal(await page.innerText('#wordbook-page .study-prompt h3'),'learn');
  await page.waitForFunction(()=>navigator.serviceWorker.controller?.scriptURL.endsWith(
    '?v='+document.querySelector('meta[name=exam-release]').content));
  await follow('wordbook.html?province=henan');
  assert.equal(navigations,2);
  assert.equal(await page.inputValue('#province'),'henan');
  await context.setOffline(true);
  await page.reload();
  await overview(page,0,1);
  await page.click('[data-book-view=learn]');
  assert.equal(await page.innerText('#wordbook-page .study-prompt h3'),'learn');
  await page.click('[data-reveal]');
  assert.match(await page.innerText('.study-definition .dict-sense'),/学习/);
  assert.equal(await page.locator('dialog[open],#exam-paper,#passage').count(),0);
});

test('Opening the wordbook from the picker and a live paper retains tap order, answers and ink', async t => {
  const page = await open(t,true);
  const book = async () => {
    await page.tap('#sidebar-toggle');
    await page.tap('#wordbook-open');
    await page.locator('#wordbook-page').waitFor();
    assert.equal(await page.locator('#practice-setup,#exam-paper,dialog[open],.ink-open,.ink-locked,.sidebar-open').count(),0);
    assert.equal(await page.locator('#ink-tools:visible,#practice-bar:visible').count(),0);
  };
  await page.tap('[data-passage=r1]');
  await page.tap('input[value=writing]');
  await page.tap('[data-passage=r3]');
  await book();
  await page.goBack();
  await page.locator('#practice-setup').waitFor();
  assert.equal(await page.textContent('[data-passage=r3] .passage-order'),'3');
  await page.tap('#practice-start');
  await page.locator('#ink-open').waitFor();
  const answer = page.locator('[data-pick="1"][data-value="B"]');
  await answer.tap();
  await page.tap('#practice-size');
  await page.evaluate(()=>scrollTo({top:0,behavior:'instant'}));
  await page.tap('#ink-open');
  await page.locator('.ink-layer').tap({position:{x:84,y:130}});
  await page.locator('.ink-layer path').waitFor({state:'attached'});
  await book();
  await page.tap('[data-book-view=plan]');
  await page.tap('#sidebar-toggle');
  await page.tap('.mode-nav [data-mode=practice]');
  await page.locator('#ink-open.has-notes').waitFor();
  assert.equal(await answer.getAttribute('aria-pressed'),'true');
  assert.deepEqual(await page.locator('#practice-jump option').evaluateAll(a=>a.map(o=>o.value)),['r1','writing','r3']);
  assert.equal(await page.locator('.ink-layer path').count(),1);
});

test('Marking a word in an answer dialog affects only this question and location', async t => {
  const page = await open(t,false);
  await page.goto(base+'?year=2026&unit=r1');
  await page.locator('#questions [data-answer]').first().click();
  const word = page.locator('#answer-body .word').first();
  await word.click();
  await page.click('#word-marks [data-mark=yellow]');
  await page.click('#dict-close');
  assert.equal(await page.locator('#answer-body [data-mark]').count(),1);
  assert.equal(await page.locator('#lesson-content [data-mark]').count(),0);
  await page.click('#next-q');
  assert.equal(await page.locator('#answer-body [data-mark]').count(),0);
  await page.click('#prev-q');
  assert.equal(await word.getAttribute('data-mark'),'yellow');
});

for (const mobile of [false,true]) test('Practice covers each lookup until revealed on '+(mobile?'touch':'desktop'),async t=>{
  const page=await open(t,mobile);
  const press=selector=>mobile?page.tap(selector):page.click(selector);
  await press('[data-passage=r1]');
  await press('#practice-start');
  const word='.exam-passage [data-word=behavior]';
  const reveal='#dict-content .dict-reveal';
  const definition='#dict-content .dict-sense';
  await press(word);
  await page.waitForSelector('#dict-content .phonetic-ipa');
  assert.equal(await page.locator(definition).count(),0);
  assert.doesNotMatch(await page.innerText('#dict-content'),/行为|举止/);
  assert.equal(await page.locator('#dict-content .audio-button').count(),2);
  await press('#word-marks [data-mark=blue]');
  await press('#wordbook-save');
  await page.waitForSelector('#wordbook-save[aria-pressed=true]');
  assert.equal(await page.locator(definition).count(),0);
  if(mobile)await page.tap(reveal,{position:{x:12,y:20}});
  else await page.locator(reveal).press('Enter');
  await page.waitForSelector(definition);
  assert.match(await page.innerText('#dict-content'),/行为/);
  await press('#dict-close');
  await press(word);
  await page.waitForSelector(reveal);
  assert.equal(await page.locator(definition).count(),0);
  await press('#dict-close');
  await press('.exam-passage [data-word=Jane]');
  await page.waitForSelector(reveal);
  assert.doesNotMatch(await page.innerText('#dict-content'),/简（人名）/);
  await press(reveal);
  assert.match(await page.innerText('#dict-content'),/简（人名）/);
  await press('#dict-close');
  await press('.exam-choices [data-pick="1"][data-value=B]');
  assert.equal(await page.isVisible('#dictionary-dialog'),false);
  await page.waitForSelector('[data-pick="1"][data-value=B][aria-pressed=true]');
  await page.goto(base+'?year=2026&unit=r1');
  await press('#passage [data-word=behavior][data-mark=blue]');
  await page.waitForSelector(definition);
  assert.equal(await page.locator(reveal).count(),0);
  await press('#dict-close');
  await page.goto(base+'wordbook.html');
  await press('[data-book-view=plan]');
  await press('[data-review-word=behavior]');
  await page.waitForSelector(definition);
  assert.equal(await page.locator(reveal).count(),0);
  assert.match(await page.innerText('#dict-content .study-sentence'),/animal behavior/);
});

test('A tap during a delayed dictionary request reveals only that opening',async t=>{
  const page=await open(t,false);
  await page.click('[data-passage=r1]');
  await page.click('#practice-start');
  let release;
  const slow=new Promise(resolve=>{release=resolve});
  t.after(release);
  await page.route('**/lexicon/*.json',async route=>{await slow;await route.fallback()});
  await page.click('.exam-passage [data-word=behavior]');
  await page.click('.dict-reveal');
  assert.equal(await page.locator('.dict-reveal').count(),0);
  release();
  await page.waitForSelector('#dict-content .phonetic-ipa');
  assert.match(await page.innerText('#dict-content'),/行为/);
  await page.click('#dict-close');
  await page.click('.exam-passage [data-word=behavior]');
  await page.waitForSelector('#dict-content .phonetic-ipa');
  assert.equal(await page.locator('#dict-content .dict-sense').count(),0);
  await page.click('.dict-reveal');
  assert.match(await page.innerText('#dict-content'),/行为/);
});

test('Touch marks stay on the same occurrence across practice and original text', async t => {
  const page = await open(t,true);
  const lesson = base+'?year=2026&province=henan&unit=r1';
  await page.goto(lesson+'&mode=practice');
  await page.tap('#practice-start');
  const word = page.locator('.exam-passage .word[data-word=the]').nth(2);
  await word.tap();
  await page.waitForSelector('#dict-content .dict-reveal');
  assert.equal(await page.locator('#dict-content .dict-sense').count(),0);
  await page.tap('#dict-content .dict-reveal');
  await page.waitForSelector('#dict-content .dict-sense');
  await page.tap('#word-marks [data-mark=blue]');
  await page.tap('#dict-close');
  assert.equal(await word.getAttribute('data-mark'),'blue');
  assert.equal(await page.locator('#exam-paper [data-mark]').count(),1);
  await page.goto(lesson);
  await word.waitFor();
  assert.equal(await word.getAttribute('data-mark'),'blue');
  assert.equal(await page.locator('#lesson-content [data-mark]').count(),1);
  await word.tap();
  await page.tap('#mark-clear');
  await page.tap('#dict-close');
  assert.equal(await page.locator('#lesson-content [data-mark]').count(),0);
});

test('The practice picker fills the available pane and has a text-only start control', async t => {
  const page = await open(t,false);
  const picker = page.locator('#practice-setup');
  assert.doesNotMatch(await picker.innerText(),/可多选|请至少选择一种题型/);
  assert.equal(await page.locator('#practice-start').innerText(),'开始做题');
  assert.equal(await page.locator('#practice-start svg').count(),0);
  assert.equal(await page.locator('#setup-count').textContent(),'');
  for (const [width,height] of [[1366,842],[1024,768],[768,1024],[390,844],[320,568]]) {
    await page.setViewportSize({width,height});
    await page.waitForFunction(() => {
      const rect = sel => document.querySelector(sel).getBoundingClientRect();
      const panel = rect('#practice-setup');
      return panel.left === (innerWidth>960 ? rect('#study-sidebar').right : 0) &&
        panel.top === rect('.topbar').bottom && panel.right === innerWidth &&
        panel.bottom >= innerHeight && rect('#practice-start').bottom <= innerHeight &&
        document.documentElement.scrollWidth === innerWidth;
    });
    const reading = await page.locator('#setup-choices [value=reading]').boundingBox();
    const passages = await page.locator('#parts-reading .passage-options').boundingBox();
    const next = await page.locator('#setup-choices [value=gap]').boundingBox();
    const spacing = passages.y - (reading.y + reading.height);
    assert.ok(spacing >= 0 && spacing <= 12,'Passage buttons immediately follow reading at width '+width);
    assert.ok(passages.y + passages.height <= next.y,'Passages appear before the next question type');
  }
});

test('Choose one or several passages, keep their original numbers and reuse the selection', async t => {
  const page = await open(t,true);
  const choices = page.locator('#parts-reading [data-passage]');
  const values = () => page.locator('#practice-jump option').evaluateAll(o => o.map(x=>x.value));
  assert.deepEqual(await choices.allTextContents(),['Passage 1','Passage 2','Passage 3','Passage 4']);
  await page.tap('#setup-choices [value=reading]');
  assert.equal(await page.getAttribute('.passage-all','aria-pressed'),'true');
  await page.tap('[data-passage=r2]');
  assert.equal(await page.locator('#setup-count').textContent(),'2026 年 · 已选 1 种题型 · 共 1 节');
  await page.tap('#parts-reading .passage-all');
  assert.equal(await page.locator('#setup-count').textContent(),'2026 年 · 已选 1 种题型 · 共 4 节');
  await page.tap('#parts-reading .passage-all');
  assert.ok(await page.isDisabled('#practice-start'));
  await page.tap('[data-passage=r2]');
  await page.tap('[data-passage=r4]');
  await page.tap('#setup-choices [value=cloze]');
  await page.selectOption('#practice-year','2025');
  await page.tap('#practice-start');
  await page.locator('.paper-r2').waitFor();
  assert.equal(await page.locator('.exam-heading h2').textContent(),'Passage 2');
  assert.deepEqual(await values(),['r2','r4','cloze']);
  assert.equal(await page.locator('.exam-pager [data-unit]').count(),1);
  await page.tap('.exam-pager [data-unit=r4]');
  await page.locator('.paper-r4').waitFor();
  await page.reload();
  await page.locator('.paper-r4').waitFor();
  assert.deepEqual(await values(),['r2','r4','cloze']);
  await page.tap('#practice-reselect');
  assert.deepEqual(await page.locator('[data-passage][aria-pressed=true] .passage-name').allTextContents(),['Passage 2','Passage 4']);
  assert.deepEqual(await page.locator('[data-passage][aria-pressed=true] .passage-order').allTextContents(),['1','2']);
  await page.tap('[data-passage=r2]');
  await page.tap('#setup-choices [value=cloze]');
  await page.tap('#practice-start');
  await page.locator('.paper-r4').waitFor();
  assert.deepEqual(await values(),['r4']);
  assert.equal(await page.locator('.exam-pager [data-unit]').count(),0);
  await page.goBack();
  await page.locator('#practice-setup').waitFor();
  assert.equal(await page.getAttribute('[data-passage=r4]','aria-pressed'),'true');
  await page.tap('[data-passage=r4]');
  assert.ok(await page.isDisabled('#practice-start'));
});

test('Number taps across types and individual passages, including a full set picked out of order', async t => {
  const page = await open(t,true);
  const choice = key => /^r\d+$/.test(key) ? '[data-passage='+key+']' : '#setup-choices input[value='+key+']';
  const checkRanks = async keys => {
    for (const [i,key] of keys.entries()) {
      const button = choice(key);
      const badge = button + (button.includes('input') ? ' ~ .setup-tick' : ' .passage-order');
      assert.ok(await page.isVisible(badge));
      assert.equal(await page.textContent(badge),String(i+1));
      assert.equal(await page.getAttribute(button,'aria-description'),'第 '+(i+1)+' 项');
    }
  };
  const order = ['r4','writing','r2','r1','r3'];
  for (const key of order) await page.tap(choice(key));
  await checkRanks(order);
  await page.selectOption('#practice-year','2025');
  await checkRanks(order);
  await page.tap('#practice-start');
  await page.locator('.paper-r4').waitFor();
  assert.equal(new URL(page.url()).searchParams.get('types'),order.join(','));
  assert.deepEqual(await page.locator('#type-nav [data-type]').evaluateAll(a=>a.map(b=>b.dataset.type)),order);
  await page.tap('.exam-pager [data-unit=writing]');
  await page.locator('.paper-writing').waitFor();
  await page.tap('.exam-pager [data-unit=r2]');
  await page.locator('.paper-r2').waitFor();
  await page.reload();
  await page.locator('.paper-r2').waitFor();
  assert.deepEqual(await page.locator('#practice-jump option').evaluateAll(a=>a.map(o=>o.value)),order);
  await page.tap('.exam-pager [data-unit=writing]');
  await page.locator('.paper-writing').waitFor();
  await page.tap('#practice-reselect');
  await checkRanks(order);
  await page.tap(choice('writing'));
  await checkRanks(['r4','r2','r1','r3']);
  await page.tap(choice('r2'));
  await page.tap(choice('writing'));
  await page.tap(choice('r2'));
  const edited = ['r4','r1','r3','writing','r2'];
  await checkRanks(edited);
  await page.tap('#practice-start');
  await page.locator('.paper-r4').waitFor();
  assert.deepEqual(await page.locator('#practice-jump option').evaluateAll(a=>a.map(o=>o.value)),edited);
});

test('Select all appends missing sections and never duplicates early picks or changes their ranks', async t => {
  const page = await open(t,false);
  await page.goto(base+'?mode=setup&year=2026&types=writing,r1');
  await page.click('#practice-start');
  await page.locator('.paper-writing').waitFor();
  await page.click('#practice-reselect');
  await page.click('#setup-all');
  const ranks = await page.locator('#setup-choices :is(.setup-tick,.passage-order):visible').allTextContents();
  assert.deepEqual(ranks.map(Number).sort((a,b)=>a-b),[1,2,3,4,5,6,7,8,9,10,11]);
  await page.click('#practice-start');
  await page.locator('.paper-writing').waitFor();
  const sections = await page.locator('#practice-jump option').evaluateAll(a=>a.map(o=>o.value));
  assert.deepEqual(sections.slice(0,2),['writing','r1']);
  assert.equal(sections.length,11);
  assert.equal(new Set(sections).size,11);
  await page.click('#practice-reselect');
  await page.click('#setup-all');
  assert.ok(await page.isDisabled('#practice-start'));
});

test('Change years and provinces without carrying unavailable passages into the paper', async t => {
  const page = await open(t,false);
  await page.click('#profile-toggle');
  await page.selectOption('#province','shandong');
  await page.locator('#parts-reading [data-passage=r3]').waitFor();
  assert.equal(await page.locator('[data-passage]').count(),3);
  await page.click('[data-passage=r3]');
  await page.selectOption('#practice-year','2004');
  assert.deepEqual(await page.locator('[data-passage]').allTextContents(),['Passage 1','Passage 2']);
  assert.ok(await page.isDisabled('#practice-start'));
  await page.click('[data-passage=r2]');
  await page.check('#setup-choices [value=vocab]');
  await page.click('#practice-start');
  await page.locator('.paper-r2').waitFor();
  await page.selectOption('#practice-jump','vocab');
  await page.locator('.paper-vocab').waitFor();
  await page.click('#practice-size');
  await page.click('[data-type=reading]');
  await page.locator('.paper-r2').waitFor();
  assert.equal(await page.locator('#reading-menu [data-unit]').count(),1);
  await page.click('#practice-reselect');
  await page.click('#profile-toggle');
  await page.selectOption('#province','jiangsu');
  await page.selectOption('#practice-year','2012');
  await page.click('[data-passage=writing-b]');
  await page.click('#practice-start');
  await page.locator('.paper-writing-b').waitFor();
  assert.equal(await page.locator('#practice-jump option').count(),1);
  assert.match(await page.locator('#lesson-kicker').textContent(),/Passage 2/);
  assert.doesNotMatch([await page.title(),...await page.locator('#type-nav,#practice-jump,#lesson-kicker').allTextContents()].join(' '),/网络聊天|沉迷电子书/);
});

test('Justified passages preserve saved paragraph pins and attach new ink to words', async t=>{
  const page=await open(t,true);
  await page.goto(base+'?year=2026&unit=r1&province=henan&mode=practice');
  await page.tap('#practice-start');
  await page.locator('#ink-open').waitFor();
  // Seed an old-style horizontal stroke against the left-aligned first paragraph.
  const old=await page.evaluate(async()=>{
    await document.fonts.ready;
    const p=document.querySelector('.exam-passage p');
    const pins=[...document.querySelectorAll('#exam-paper [data-pin]')];
    const words=[...p.querySelectorAll('.word')];
    const left=words.map(el=>el.getBoundingClientRect().left);
    p.style.textAlign='start';
    const i=words.findIndex((el,i)=>left[i]-el.getBoundingClientRect().left>6);
    if(i<0)throw new Error('Test needs a word shifted by justification');
    const r=words[i].getBoundingClientRect(),box=p.getBoundingClientRect();
    const scale=1000/parseFloat(getComputedStyle(p).fontSize);
    const x=Math.round((r.left-box.left)*scale),y=Math.round((r.top+r.height/2-box.top)*scale);
    p.style.removeProperty('text-align');
    const stroke={pin:pins.indexOf(p),color:0,width:2,points:[x,y,x+Math.round(r.width*scale),y+10]};
    await new Promise((resolve,reject)=>{
      const db=indexedDB.open('zhejiang-practice');
      db.onsuccess=()=>{
        const tx=db.result.transaction('sheets','readwrite');
        tx.objectStore('sheets').put({revision:0,sheet:{answers:{},strokes:[stroke]}},'guest/practice/2026/hn-r1');
        tx.oncomplete=()=>{db.result.close();resolve()};
        tx.onabort=()=>reject(tx.error);
      };
      db.onerror=()=>reject(db.error);
    });
    return {i,stroke};
  });
  await page.reload();
  await page.waitForSelector('#ink-open.has-notes');
  await page.evaluate(()=>document.fonts.ready);
  await page.tap('#ink-open');
  const word=page.locator('.exam-passage p').first().locator('.word').nth(old.i);
  const box=await word.boundingBox();
  const path=await page.locator('.ink-layer path').first().boundingBox();
  assert.ok(Math.abs(path.x-box.x)<2 && Math.abs(path.y-box.y-box.height/2)<2);
  await page.mouse.move(box.x+1,box.y+4);
  await page.mouse.down();
  await page.mouse.move(box.x+box.width-1,box.y+6,{steps:5});
  await page.mouse.up();
  await page.tap('[data-tool=back]');
  const saved=await page.evaluate(()=>new Promise((resolve,reject)=>{
    const db=indexedDB.open('zhejiang-practice');
    db.onsuccess=()=>{
      const read=db.result.transaction('sheets').objectStore('sheets').get('guest/practice/2026/hn-r1');
      read.onsuccess=()=>{db.result.close();resolve(read.result.sheet.strokes)};
      read.onerror=()=>reject(read.error);
    };
    db.onerror=()=>reject(db.error);
  }));
  assert.deepEqual(saved[0],old.stroke);
  assert.equal(saved[1].pin,await word.evaluate(w=>[...document.querySelectorAll('#exam-paper [data-pin]')].indexOf(w)));
});

test('Practice hides themes and routine hints, preserves ink and leaves analysis titles intact', async t => {
  const page = await open(t,true);
  await page.tap('[data-passage=r1]');
  await page.tap('[data-passage=r3]');
  await page.tap('#setup-choices [value=bank]');
  await page.tap('#practice-start');
  await page.locator('#ink-open').waitFor();
  assert.deepEqual(await page.locator('#reading-menu [data-unit]').allTextContents(),['Passage 1','Passage 3']);
  assert.deepEqual(await page.locator('#practice-jump option').allTextContents(),
    ['1 / 3　Passage 1','2 / 3　Passage 3','3 / 3　选词填空']);
  const notices = [];
  await page.exposeFunction('recordNotice', text => notices.push(text));
  await page.evaluate(() => {
    for (const status of document.querySelectorAll('#draft-status,#ink-status')) {
      new MutationObserver(events => events.forEach(event => {
        for (const el of event.addedNodes) if (el.textContent) window.recordNotice(el.textContent);
      })).observe(status,{childList:true,subtree:true});
    }
  });
  const answer = page.locator('[data-pick="1"][data-value="B"]');
  await answer.tap();
  await page.evaluate(() => scrollTo({top:0,behavior:'instant'}));
  await page.tap('#ink-open');
  assert.doesNotMatch(await page.locator('body').innerText(),/珍·古道尔与黑猩猩|双指移动|本机保存|保存中/);
  await page.locator('.ink-layer').tap({position:{x:84,y:130}});
  await page.locator('.ink-layer path').waitFor({state:'attached'});
  await page.tap('[data-tool=back]');
  assert.deepEqual(notices,[]);
  await page.reload();
  await page.locator('#ink-open.has-notes').waitFor();
  assert.equal(await answer.getAttribute('aria-pressed'),'true');
  assert.deepEqual(await page.locator('#draft-status,#ink-status').allTextContents(),['','']);
  await page.selectOption('#practice-jump','bank');
  await page.locator('.paper-bank').waitFor();
  assert.equal(await page.locator('#exam-paper .exam-direction').count(),0);
  await page.selectOption('#practice-jump','r1');
  await page.locator('.exam-end [data-mode=analysis]').tap();
  await page.locator('#passage').waitFor();
  assert.match(await page.locator('#passage h2').innerText(),/珍·古道尔与黑猩猩/);
});

test('A failed write still offers retry and a successful retry clears the warning', async t => {
  const page = await open(t,false);
  await page.click('[data-passage=r1]');
  await page.click('#practice-start');
  await page.locator('#ink-open').waitFor();
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(...args) {
      if (this.name !== 'sheets') return put.apply(this,args);
      IDBObjectStore.prototype.put = put;
      throw new DOMException('Test write failure','QuotaExceededError');
    };
  });
  await page.click('[data-pick="1"][data-value="A"]');
  await page.locator('#draft-status button').click();
  await page.locator('#draft-status:empty').waitFor({state:'attached'});
  await page.reload();
  await page.locator('#ink-open').waitFor();
  assert.equal(await page.getAttribute('[data-pick="1"][data-value="A"]','aria-pressed'),'true');
  assert.equal(await page.locator('#draft-status').textContent(),'');
});

test('WebKit keeps a visible viewport during loading, fullscreen toggles and ink', async t => {
  const page = await open(t,true);
  await page.emulateMedia({colorScheme:'dark'});
  await page.evaluate(() => {
    Object.defineProperty(navigator,'vendor',{value:'Apple Computer, Inc.'});
    window.fullscreenRequests = 0;
    Element.prototype.requestFullscreen = () => { window.fullscreenRequests++; };
  });
  const load = Promise.withResolvers();
  await page.route('**/data/2026/r1.json*',async route => {
    await load.promise;
    await route.fallback();
  });
  await page.tap('[data-passage=r1]');
  await page.tap('#practice-start');
  try {
    await page.locator('.load-line').waitFor();
    assert.equal(await page.evaluate(()=>window.fullscreenRequests),0);
    assert.equal(await page.locator('html').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(245, 245, 247)');
    assert.equal(await page.locator('#practice-size').isVisible(),true);
  } finally { load.resolve(); }
  await page.locator('#ink-open').waitFor();
  await page.tap('#practice-size');
  await page.locator('.topbar').waitFor();
  await page.tap('#practice-size');
  await page.locator('.topbar').waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>window.fullscreenRequests),0);
  const paperOnTop = () => page.evaluate(()=>!!document.elementFromPoint(innerWidth/2,innerHeight/2)?.closest('#exam-paper'));
  assert.ok(await paperOnTop());
  await page.tap('#ink-open');
  assert.ok(await paperOnTop());
  await page.tap('[data-tool=back]');
  await page.keyboard.press('Escape');
  await page.locator('.topbar').waitFor();
});

test('Choose a year, filter the paper, switch sections, exit fullscreen and reselect', async t => {
  const page = await open(t,false);
  const choose = value => page.locator('#setup-choices input[value="'+value+'"]').check();
  assert.equal(await page.locator('#exam-paper').count(),0);
  assert.equal(await page.locator('#practice-start').isDisabled(),true);
  await page.selectOption('#practice-year','2025');
  await page.click('#setup-all');
  assert.equal(await page.locator('#setup-choices :checked').count(),8);
  await page.click('#setup-all');
  await choose('writing');
  await choose('reading');
  assert.equal(await page.textContent('input[value=writing] ~ .setup-tick'),'1');
  assert.equal(await page.textContent('input[value=reading] ~ .setup-tick'),'2');
  await page.click('#practice-start');
  await page.waitForFunction(() => !!document.fullscreenElement);
  await page.locator('.paper-writing').waitFor();
  assert.equal(await page.evaluate(()=>getComputedStyle(document.fullscreenElement).backgroundColor),'rgb(245, 245, 247)');
  assert.ok(await page.locator('#practice-size').isVisible());
  assert.equal(new URL(page.url()).searchParams.get('year'),'2025');
  assert.deepEqual(await page.locator('#practice-jump option').evaluateAll(a=>a.map(o=>o.value)),
    ['writing','r1','r2','r3','r4']);
  await page.selectOption('#practice-jump','r1');
  await page.click('.exam-pager [data-unit=writing]');
  await page.locator('#ink-open').waitFor();
  await page.fill('textarea','Keep this draft');
  assert.equal(await page.locator('#draft-status').textContent(),'');
  await page.click('#practice-size');
  await page.waitForFunction(() => !document.fullscreenElement);
  await page.click('#practice-reselect');
  assert.equal(await page.locator('#practice-year').inputValue(),'2025');
  assert.equal(await page.locator('#setup-choices :checked').count(),2);
  assert.equal(await page.textContent('input[value=reading] ~ .setup-tick'),'2');
  await page.click('#practice-start');
  await page.locator('.paper-writing').waitFor();
  await page.locator('#ink-open').waitFor();
  assert.equal(await page.locator('textarea').inputValue(),'Keep this draft');
  await page.click('#practice-reselect');
  await page.click('#profile-toggle');
  await page.selectOption('#province','sichuan');
  await page.selectOption('#practice-year','2026');
  assert.deepEqual(await page.locator('#setup-choices input').evaluateAll(a=>a.map(o=>o.value)),['vocab']);
});

test('New practice links confirm the selection; reload resumes a started session', async t => {
  const page = await open(t,false);
  const setup = page.locator('#practice-setup');
  const chosen = () => page.locator('#setup-choices input:checked').evaluateAll(a=>a.map(o=>o.value));
  const requests = [];
  page.on('request', r => { if (r.url().includes('/data/2023/')) requests.push(r.url()); });
  await page.goto(base+'?mode=practice&year=2023&unit=r3');
  await setup.waitFor();
  assert.equal(await page.locator('#exam-paper').count(),0);
  assert.equal(await page.locator('#practice-year').inputValue(),'2023');
  assert.deepEqual(await chosen(),['reading']);
  assert.deepEqual(requests,[]);
  await page.click('#practice-start');
  await page.locator('.paper-r3').waitFor();
  await page.waitForFunction(() => !!document.fullscreenElement);
  await page.reload();
  await page.locator('.paper-r3').waitFor();
  const link = page.url();
  await page.goto(base);
  await page.goto(link);
  await setup.waitFor();
  assert.equal(await page.locator('#exam-paper').count(),0);
  await page.selectOption('#practice-year','2024');
  await page.check('#setup-choices input[value=writing]');
  await page.click('#practice-start');
  await page.locator('.paper-r1').waitFor();
  assert.equal(await page.locator('#practice-jump option').count(),5);
  await page.goBack();
  await setup.waitFor();
  assert.equal(await page.locator('#practice-year').inputValue(),'2024');
  assert.deepEqual(await chosen(),['reading','writing']);
  assert.equal(await page.locator('#exam-paper').count(),0);
});

test('From analysis, practice first offers a year and multiple types', async t => {
  const page = await open(t,false);
  await page.goto(base+'?year=2019&unit=bank');
  await page.locator('#passage').waitFor();
  await page.click('.mode-nav [data-mode=practice]');
  assert.equal(await page.locator('#practice-year').inputValue(),'2019');
  assert.equal(await page.locator('#practice-start').isDisabled(),true);
  await page.selectOption('#practice-year','2022');
  await page.check('#setup-choices input[value=writing]');
  await page.check('#setup-choices input[value=cloze]');
  await page.click('.mode-nav [data-mode=practice]');
  assert.equal(await page.locator('#setup-choices :checked').count(),2);
  assert.equal(await page.locator('#exam-paper').count(),0);
  await page.click('#practice-start');
  await page.locator('.paper-writing').waitFor();
  assert.deepEqual(await page.locator('#practice-jump option').evaluateAll(a=>a.map(o=>o.value)),['writing','cloze']);
  await page.waitForFunction(() => !!document.fullscreenElement);
});

test('Touch ink is stationary even under a scroll attempt, two fingers pan, closing restores native scroll', async t => {
  const page = await open(t,true);
  const session = await page.context().newCDPSession(page);
  const touch = async (action,...points) => {
    await session.send('Input.dispatchTouchEvent',{
      type:'touch'+action, touchPoints:points.map(([id,x,y])=>({id,x,y}))
    });
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>resolve())));
  };
  const top = () => page.locator('#exam-paper').evaluate(p=>p.getBoundingClientRect().top);
  const count = () => page.locator('.ink-layer path').count();
  await page.tap('#setup-choices input[value=reading]');
  await page.tap('#practice-start');
  await page.locator('#ink-open').waitFor();
  assert.equal(await page.locator('.topbar').isVisible(),false);
  await page.evaluate(()=>scrollTo({top:320,behavior:'instant'}));
  const initial = await top();
  await page.tap('#ink-open');
  assert.equal(await top(),initial);
  await touch('Start',[1,184,480]);
  for (const y of [445,415,380,336]) {
    await touch('Move',[1,184,y]);
    await page.evaluate(()=>scrollBy({top:85,behavior:'instant'}));
    assert.equal(await top(),initial);
  }
  await touch('End');
  assert.equal(await count(),1);
  // Exercise a primary-contact change without lifting the first finger.
  await page.evaluate(() => {
    window.addEventListener('pointerdown',e=>{
      if (e.pointerType==='touch' && !e.isPrimary) Object.defineProperty(e,'isPrimary',{value:true});
    },true);
  });
  await touch('Start',[1,115,435]);
  await touch('Move',[1,120,420]);
  await touch('Start',[1,120,420],[2,228,430]);
  await touch('Move',[1,120,300],[2,228,310]);
  assert.equal(await top(),initial-120);
  await touch('End',[2,228,310]);
  await touch('Move',[1,120,238]);
  await touch('End');
  assert.equal(await top(),initial-120);
  assert.equal(await count(),1);
  await page.tap('[data-tool=back]');
  assert.equal(await top(),initial-120);
  await touch('Start',[1,112,480]);
  for (const y of [430,390,350,300]) await touch('Move',[1,112,y]);
  await touch('End');
  await page.waitForFunction(()=>scrollY>500);
  await page.tap('#ink-open');
  await page.tap('#practice-reselect');
  await page.locator('#practice-setup').waitFor();
  assert.equal(await page.locator('html.ink-locked,body.ink-open,body.practice-full').count(),0);
});
