import assert from 'node:assert/strict';
import {after,test} from 'node:test';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {extname} from 'node:path';
import {chromium} from 'playwright-core';
import {regions} from './regions.mjs';

const prefix='/zhentijiexi-zhejiang/';
const file=name=>readFile(new URL('../'+name,import.meta.url));
const types={'.html':'text/html','.js':'application/javascript','.json':'application/json','.png':'image/png','.woff2':'font/woff2'};
const requests=[];
const upgrade=new Map();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium'});
const server=createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost');
  const path=url.pathname.slice(prefix.length)||'index.html';
  if(!url.pathname.startsWith(prefix)||!/^[\w./-]+$/.test(path)||path.includes('..')||!types[extname(path)])return res.writeHead(404).end();
  requests.push(path+url.search);
  try{
    const body=upgrade.get(path)??await file(path);
    res.writeHead(200,{'Content-Type':types[extname(path)],'Cache-Control':'max-age=600'});
    res.end(body);
  }catch{res.writeHead(404).end()}
});
await new Promise(done=>server.listen(0,'127.0.0.1',done));
const base='http://127.0.0.1:'+server.address().port+prefix;
after(async()=>{await browser.close();server.close()});

const subjectRE=new RegExp('^(?:'+regions.map(r=>r.folder||r.key).join('|')+')/');
function exams(){
  return requests.filter(r=>subjectRE.test(r)).map(path=>{
    assert.match(path,/\?v=[a-f0-9]{24}$/);
    return path.split('?')[0];
  });
}
async function fresh(t,mobile=false,worker=false){
  requests.length=0;
  const ctx=await browser.newContext({serviceWorkers:worker?'allow':'block',
    viewport:mobile?{width:390,height:844}:{width:1366,height:870},isMobile:mobile,hasTouch:mobile});
  await ctx.route('https://static.cloudflareinsights.com/**',r=>r.abort());
  const page=await ctx.newPage();
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(7000);
  t.after(async()=>{await ctx.close();assert.deepEqual(errors,[])});
  return page;
}
const picked=p=>p.waitForSelector('#practice-setup');
const ready=p=>p.waitForSelector('#main[aria-busy="false"]');
async function choose(p,key){
  await p.goto(base);
  await p.click('[data-region='+key+']');
  await picked(p);
}

async function switchRegion(p,key){
  await p.click('#profile-toggle');
  await p.selectOption('#province',key);
}

test('An undecided homepage never starts the study application or downloads any exam data',async t=>{
  const p=await fresh(t,true,true);
  await p.goto(base);
  await p.waitForSelector('#province-chooser');
  await p.evaluate(async()=>{await navigator.serviceWorker.ready;await document.fonts.ready});
  await p.waitForTimeout(650);
  assert.equal(await p.locator('.region-card').count(),6);
  assert.deepEqual(exams(),[]);
  assert.ok(!requests.some(r=>r.startsWith('study.js') || r.endsWith('.json')));
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),390);
  const html=await file('index.html');
  assert.ok(html.length<75000);
  assert.doesNotMatch(html.toString(),/Jane Goodall|普及基础教育|"questions"|"sheetId"|data\/\d{4}\//);
  await p.click('.entrance-book');
  await p.waitForSelector('#wordbook-overview');
  assert.deepEqual(exams(),[]);
  await p.click('#wordbook-close');
  await p.waitForSelector('#province-chooser');
});

for(const {key,name,folder=key} of regions)test(key+' gets just its own catalog and the selected section, including after a reload',async t=>{
  const p=await fresh(t,['shandong','jiangsu','liaoning'].includes(key),true);
  const source=JSON.parse(await file(folder+'/catalog.json'));
  const year=Object.keys(source).find(y=>source[y].some(u=>u.id==='r2'))||Object.keys(source)[0];
  const id=source[year].find(u=>u.id==='r2')?.id || source[year][0].id;
  await choose(p,key);
  assert.ok((await p.textContent('.brand-name')).startsWith(name+'省'));
  await p.selectOption('#practice-year',year);
  if(id==='r2')await p.click('[data-passage=r2]');
  else await p.check('#setup-choices input[value='+id+']');
  assert.deepEqual(exams(),[folder+'/catalog-v1.json']);
  await p.reload();
  await picked(p);
  assert.equal(await p.inputValue('#practice-year'),year);
  assert.equal(await p.inputValue('#province'),key);
  assert.equal(await p.isEnabled('#practice-start'),true);
  await p.click('#practice-start');
  await p.waitForSelector('.paper-'+id);
  await p.waitForTimeout(520);
  assert.deepEqual(exams(),[folder+'/catalog-v1.json',folder+'/'+year+'/'+id+'.json']);
  await p.reload();
  await p.waitForSelector('.paper-'+id);
  await p.goto(base);
  await picked(p);
  assert.equal(await p.inputValue('#province'),key);
  assert.deepEqual(exams(),[folder+'/catalog-v1.json',folder+'/'+year+'/'+id+'.json']);
});

test('A saved preference never shadows old Zhejiang or province links. Expanded rows and answers render on demand',async t=>{
  const p=await fresh(t);
  await choose(p,'liaoning');
  await p.goto(base+'?year=2026&unit=r1#s-4');
  await p.waitForSelector('#s-4[open] .grammar-content');
  assert.equal(await p.inputValue('#province'),'zhejiang');
  const count=await p.locator('#sentences .sentence-card').count();
  assert.ok(count>5);
  assert.equal(await p.locator('#sentences .grammar-content').count(),2);
  assert.equal(await p.locator('#answers .explanation').count(),1);
  await p.locator('.key-row summary').nth(1).click();
  await p.locator('.key-row .explanation').nth(1).waitFor();
  await p.click('#expand-all');
  assert.equal(await p.locator('#sentences .grammar-content').count(),count);
  await p.goto(base+'?province=shandong&year=2009&unit=match');
  await p.waitForSelector('.original-sheet');
  assert.equal(await p.locator('#answers,#sentences').count(),0);
  assert.deepEqual(exams(),['liaoning/catalog-v1.json','data/catalog-v1.json','data/2026/r1.json','shandong/catalog-v1.json','shandong/2009/match.json']);
});

test('Switching while a catalog or a lesson is pending cannot overwrite a newer selection',async t=>{
  const p=await fresh(t);
  await choose(p,'zhejiang');
  let resume;
  const until=new Promise(resolve=>{resume=resolve});
  for(const path of ['henan/catalog-v1','data/2026/r1']){
    await p.route('**/'+path+'.json?*',async r=>{await until;await r.continue().catch(()=>{})});
  }
  const sent=p.waitForRequest('**/henan/catalog-v1.json?*');
  await switchRegion(p,'henan');
  await sent;
  await switchRegion(p,'zhejiang');
  await picked(p);
  await p.click('[data-mode=analysis]');
  await p.waitForSelector('[data-browse=r1]');
  await p.selectOption('#practice-year','2024');
  await p.selectOption('#practice-year','2026');
  assert.deepEqual(exams().filter(s=>s.includes('/2026/')),[]);
  const slow=p.waitForRequest('**/data/2026/r1.json?*');
  await p.click('[data-browse=r1]');
  await slow;
  for(const region of ['shandong','sichuan','jiangsu','liaoning'])await switchRegion(p,region);
  await picked(p);
  resume();
  await p.waitForTimeout(400);
  assert.equal(await p.inputValue('#province'),'liaoning');
  assert.match(await p.title(),/辽宁/);
  assert.equal(await p.locator('#passage,.original-sheet,#exam-paper').count(),0);
  await switchRegion(p,'zhejiang');
  await picked(p);
  await p.click('[data-browse=r1]');
  await p.waitForSelector('#passage');
  assert.equal(exams().filter(s=>s==='data/catalog-v1.json').length,1);
});

test('Invalid catalogs and failed sections are never cached. Both retry controls work.',async t=>{
  const p=await fresh(t);
  await p.route('**/data/catalog-v1.json?*',r=>r.fulfill({json:{wrong:true}}),{times:1});
  await p.route('**/data/2026/r1.json?*',r=>r.fulfill({status:503}),{times:1});
  await p.goto(base+'?year=2026&unit=r1');
  await p.click('#retry-catalog');
  await p.click('#retry-unit');
  await p.waitForSelector('#passage');
  await p.reload();
  await p.waitForSelector('#passage');
  assert.deepEqual(exams(),['data/catalog-v1.json','data/2026/r1.json']);
});

test('Real worker: previously opened lesson remains usable offline including a direct first visit',async t=>{
  const p=await fresh(t,true,true);
  await p.goto(base+'?year=2026&unit=r2');
  await ready(p);
  await p.waitForSelector('#passage');
  const before=await p.textContent('#passage');
  await p.waitForFunction(async()=>{
    const names=await caches.keys();
    const shell=names.find(n=>n.startsWith('exam-static:'));
    if(!shell)return false;
    const cached=await (await caches.open(shell)).keys();
    return cached.some(r=>r.url.includes('/study.js?v=')) && cached.some(r=>r.url===location.origin+location.pathname);
  });
  await p.context().setOffline(true);
  await p.reload();
  await p.waitForSelector('#passage');
  assert.equal(await p.textContent('#passage'),before);
  await p.context().setOffline(false);
  assert.deepEqual(exams(),['data/catalog-v1.json','data/2026/r2.json']);
});

test('An old public revision is never used as a new one. Background checks update the shell without clearing personal data',async t=>{
  const p=await fresh(t,false,true);
  const url=base+'?year=2026&unit=r1';
  await p.goto(url);
  await p.waitForSelector('#passage');
  await p.waitForFunction(()=>navigator.serviceWorker.controller!==null);
  const lesson='data/2026/r1.json', manifest='data/catalog-v1.json';
  const digest=data=>createHash('sha256').update(data).digest('hex').slice(0,24);
  const body=await file(lesson);
  const index=await file(manifest);
  const old=(JSON.parse(await file('version.json'))).release;
  const next='b01d12345678eeff';
  const changed=body.toString()+'\n'; // Exercise different bytes without editing any answers.
  const catalog=index.toString().replace(digest(body),digest(changed));
  assert.notEqual(digest(index),digest(catalog));
  await p.evaluate(()=>{
    localStorage.setItem('zhejiang-wordbook',JSON.stringify([{word:'example',label:'example'}]));
    localStorage.setItem('zhejiang-guest-word-positions','[]');
  });
  t.after(()=>upgrade.clear());
  for(const name of ['index.html','wordbook.html','sw.js']){
    upgrade.set(name,(await file(name)).toString().replaceAll(old,next).replace(digest(index),digest(catalog)));
  }
  upgrade.set(lesson,changed);
  upgrade.set(manifest,catalog);
  // Warm navigation revalidates HTML, with no forced refresh of the active study session.
  await p.goto(url);
  await p.waitForSelector('#passage');
  await p.waitForFunction(async id=>(await caches.keys()).some(k=>k.endsWith(':'+id)),next,{timeout:12000});
  await p.waitForFunction(async id=>!(await caches.keys()).some(k=>k.endsWith(':'+id)),old);
  await p.goto(url);
  await p.waitForSelector('#passage');
  assert.equal(await p.getAttribute('[name=exam-release]','content'),next);
  assert.ok(requests.includes(lesson+'?v='+digest(changed)));
  assert.ok(requests.includes(manifest+'?v='+digest(catalog)));
  assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem('zhejiang-wordbook'))[0].word),'example');
  assert.equal(await p.evaluate(()=>localStorage.getItem('zhejiang-guest-word-positions')),'[]');
});

test('Five-colour marks in unopened sentences keep the legacy per-section occurrence index',async t=>{
  const p=await fresh(t);
  await p.goto(base+'?year=2026&unit=r1');
  await p.waitForSelector('#s-4');
  const card=p.locator('#s-4');
  await card.locator('summary').click();
  const word=card.locator('.word').first();
  await word.click();
  await p.click('#word-marks [data-mark=purple]');
  await p.click('#dict-close');
  await p.click('#expand-all');
  const index=await word.evaluate(el=>[...document.querySelectorAll('#sentences .word')].indexOf(el));
  const stored=await p.evaluate(()=>JSON.parse(localStorage.getItem('zhejiang-guest-word-positions')));
  assert.ok(stored[0][0].includes('/analysis/sentences/'+index+'/'));
  await p.reload();
  await card.locator('summary').click();
  assert.equal(await word.getAttribute('data-mark'),'purple');
  assert.equal(await p.locator('#sentences .word[data-mark]').count(),1);
});

test('A failed study script has a retry action and cannot strand the chooser',async t=>{
  const p=await fresh(t);
  await p.route('**/study.js?*',route=>route.abort(),{times:1});
  await p.goto(base);
  await p.click('[data-region=jiangsu]');
  await p.click('#opening button');
  await picked(p);
  assert.equal(await p.inputValue('#province'),'jiangsu');
  assert.ok(exams().every(path=>path==='jiangsu/catalog-v1.json'));
});
