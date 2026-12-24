import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Published source and runtime assets common to main@081d73d and cloudflare-deploy@adc3716.
const assets = {
  content:'c61bdc5521f3f4fc9d76bec6e77c1b8d5b49e8e2',
  data:'ca4daf47fb6d987aa3424eb0c23146db974930ae',
  dict:'d5098a17f840f0de7653def59a824d21336b9859',
  'study-abroad-2019.png':'f8bf3b8c0dd4a984a66ddc1fd7d09626b3bef3ab'
};
for (const [path,expected] of Object.entries(assets)) {
  assert.equal(execFileSync('git',['rev-parse','HEAD:'+path],{encoding:'utf8'}).trim(),expected,path);
  execFileSync('git',['diff','--quiet','HEAD','--',path]);
  assert.equal(execFileSync('git',['ls-files','--others','--exclude-standard','--',path],{encoding:'utf8'}),'',path);
}
const catalog = JSON.parse(await readFile('data/catalog.json','utf8'));
assert.equal(Object.keys(catalog).length,14);
let total = 0;
for (let year=2013; year<=2026; year++) {
  for (const {id} of catalog[year]) {
    assert.ok(JSON.parse(await readFile('data/'+year+'/'+id+'.json','utf8')));
    total++;
  }
}
assert.equal(total,154);
console.log('Verified 14 years, 154 lessons, source texts, dictionary and image against both baselines.');

// Fingerprint the question-only conversion after round-tripping it against the DOCX.
const papers = JSON.parse(await readFile('henan/catalog.json', 'utf8'));
const digest = createHash('sha256');
assert.equal(Object.keys(papers).length,21);
let numbered=0;
for (let year=2006;year<=2026;year++){
  const { units, ...info } = JSON.parse(await readFile('henan/'+year+'.json','utf8'));
  digest.update(JSON.stringify({...info,units}));
  assert.equal(info.year,year);
  assert.deepEqual(units.map(({id,sheetId,title,topic})=>({id,sheetId,title,...(topic?{topic}:{})})),papers[year]);
  const keys=new Set(units.map(u=>u.sheetId));
  assert.equal(keys.size,units.length);
  for(const key of keys)assert.match(key,/^hn-[a-z0-9]{1,5}$/);
  assert.equal(units.filter(u=>u.id==='writing' && u.prompt.length).length,1);
  const numbers=units.flatMap(u=>u.questions.map(q=>q.n));
  assert.deepEqual(numbers,Array.from({length:year<=2020?100:70},(_,i)=>i+1));
  numbered+=numbers.length;
}
digest.update(JSON.stringify(papers));
assert.equal(digest.digest('hex'),'f226c4d9dd49d5a17990f4468ffaee15bc7dbc4e61cc0d50868048a9481b10de');
assert.equal(numbered,1920);
console.log('Verified all 21 Henan papers, 1,920 numbered questions, 21 writing prompts and separate sheet identifiers.');

// Shandong's omissions and numbering vary by year; never renumber a skipped section.
const shandong = JSON.parse(await readFile('shandong/catalog.json', 'utf8'));
const sdDigest = createHash('sha256');
assert.equal(Object.keys(shandong).length, 23);
let count = 0, pairs = 0, underlines = 0;
for (let year=2004;year<=2026;year++) {
  const paper = JSON.parse(await readFile('shandong/'+year+'.json','utf8'));
  sdDigest.update(JSON.stringify(paper));
  const { units } = paper;
  assert.equal(paper.year,year);
  assert.equal(Boolean(paper.omission),year<2020);
  assert.deepEqual(units.map(({id,sheetId,title,topic})=>({id,sheetId,title,...(topic?{topic}:{})})),shandong[year]);
  assert.equal(new Set(units.map(u=>u.sheetId)).size,units.length);
  assert.equal(units.filter(u=>u.id==='writing' && u.prompt.length).length,1);
  const numbers = units.flatMap(u=>u.questions.map(q=>q.n));
  const [start,end] = year===2004 ? [11,70] : year===2005 ? [21,80] :
    year<2009 ? [16,65] : year<2020 ? [21,80] : [1,32];
  const expected = Array.from({length:end-start+1},(_,i)=>start+i)
    .filter(n=>year<2013 || year>=2020 || n<63 || n>70);
  assert.deepEqual(numbers,expected);
  count+=numbers.length;
  for (const u of units) {
    assert.match(u.sheetId,/^sd-[a-z0-9]{1,5}$/);
    if (u.groups) {
      for (const q of u.questions) {
        assert.ok(u.groups[q.group].options.A);
        if (q.pair) pairs++;
      }
    }
    if (u.options) assert.deepEqual(u.passages.flatMap(p=>p.spans.map(s=>s[2])),u.questions.map(q=>q.n));
    for (const p of u.passages) {
      for (const [a,b] of p.targets||[]) {
        assert.ok(a>=0 && b>a && b<=p.en.length);
        underlines++;
      }
    }
  }
}
sdDigest.update(JSON.stringify(shandong));
assert.equal(sdDigest.digest('hex'),'1a058ea560c2ce4bf2c1e153024176e53dcb413c948827fed70a7837a94fd398');
assert.deepEqual([count,pairs,underlines],[1098,10,27]);
console.log('Verified all 23 Shandong papers, 1,098 numbered questions, 23 writing tasks and 27 underlined ranges.');

// These booklets are excerpts. A gap is intentional, never pad a missing year or question.
const selections = [
  ['sichuan','sc',2022,2026,[10,10,4,0],'628ae4f1d14ea615230604c862de852802a4fffac249d1e1576c7dd3adbfa9b0'],
  ['liaoning','ln',2017,2023,[16,16,7,0],'ca680c4b75b2b28dce378ef5c666ff011c405b310fb5d090702985ce19c60a15'],
  ['jiangsu','js',2001,2021,[42,37,18,13],'0cf2120a2c7e2671d617789cc32165cc3772db8530d8a1189d92bf5ada181945']
];
for (const [region,prefix,start,end,expected,hash] of selections) {
  const contents = JSON.parse(await readFile(region+'/catalog.json','utf8'));
  const years = Array.from({length:end-start+1},(_,i)=>start+i)
    .filter(y=>region!=='jiangsu' || (y!==2018 && y!==2019));
  assert.deepEqual(Object.keys(contents).map(Number),years);
  const checksum = createHash('sha256').update(JSON.stringify(contents));
  let sections=0, questions=0, writing=0, local=0;
  for (const year of years) {
    const paper = JSON.parse(await readFile(region+'/'+year+'.json','utf8'));
    checksum.update(JSON.stringify(paper));
    assert.equal(paper.year,year);
    assert.ok(paper.selection && paper.units.length);
    const ids = new Set(), sheets = new Set();
    for (const {questions:items, prompt, heading, directions, passages, writingNumber, ...entry} of paper.units) {
      const {id,sheetId,kind} = entry;
      assert.deepEqual(contents[year][ids.size],entry);
      assert.ok(sheetId.startsWith(prefix+'-') && /^[a-z]{2}-[a-z0-9]{1,5}$/.test(sheetId));
      assert.ok(!ids.has(id) && !sheets.has(sheetId));
      ids.add(id);
      sheets.add(sheetId);
      sections++;
      if ((kind||id)==='writing') {
        assert.ok(prompt?.length>=2 && directions && items.length===0);
        writing++;
      } else {
        assert.ok(items.length && new Set(items.map(q=>q.n)).size===items.length);
        for (const q of items) {
          assert.ok(q.stem.trim() && Number.isInteger(q.n));
          if (id==='vocab') assert.deepEqual(Object.keys(q.options),['A','B','C','D']);
          if (q.local) local++;
          questions++;
        }
      }
    }
    assert.equal(ids.size,contents[year].length);
  }
  assert.deepEqual([sections,questions,writing,local],expected);
  assert.equal(checksum.digest('hex'),hash,region);
  console.log('Verified '+region+': '+sections+' selections, '+questions+' questions and '+writing+' writing prompts.');
}
