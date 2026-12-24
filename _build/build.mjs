// Run "npm ci && npm run build" in _build. No runtime dependencies on Pages.
import {buildProvinces} from './province-data.mjs';
import {entrance,choices} from './entrance.mjs';
import {build,transform} from 'esbuild';
import {readFileSync,writeFileSync,mkdirSync,readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';

process.chdir(fileURLToPath(new URL('../',import.meta.url)));
const read = name => readFileSync(name,'utf8');
const readJSON = name => JSON.parse(read(name));
const digest = data => createHash('sha256').update(data).digest('hex').slice(0,16);
const version = readJSON('version.json');
const assets = 'assets/' + version.commit.slice(0,7) + '/';
const versions = buildProvinces(process.cwd());

// Keep the original dictionary as fallback. Bound the bytes needed for any single lookup.
const entries = {};
for (const name of readdirSync('dict').filter(name=>name.endsWith('.json')).sort()) {
  for (const [word,entry] of Object.entries(readJSON('dict/'+name))) {
    assert.ok(!Object.hasOwn(entries,word));
    entries[word] = entry;
  }
}
mkdirSync('lexicon',{recursive:true});
const shards = [];
let rows = [], bytes = 2;
function flush() {
  if (!rows.length) return;
  const body = JSON.stringify(Object.fromEntries(rows));
  const key = digest(body);
  shards.push([rows[0][0],key]);
  writeFileSync('lexicon/'+key+'.json',body);
  rows=[];bytes=2;
}
for (const word of Object.keys(entries).sort()) {
  const size = Buffer.byteLength(JSON.stringify([word,entries[word]]));
  if (bytes+size > 18*1024) flush();
  rows.push([word,entries[word]]);
  bytes+=size;
}
flush();
const merged = Object.assign({},...shards.map(([,name])=>readJSON('lexicon/'+name+'.json')));
assert.deepEqual(merged,entries);
// Most inflections share a file with the base form. Only the exceptions
// need a hint to start both requests in the same network round trip.
const part = word => shards.findLastIndex(([first])=>first<=word);
const otherBases = {};
for (const [word,row] of Object.entries(entries)) {
  const base = row.prototype?.toLowerCase();
  if (base && Object.hasOwn(entries,base) && part(word)!==part(base)) otherBases[word]=base;
}
const compact = {target:'es2020',minify:true,charset:'utf8',legalComments:'none'};
const fontFiles = [...read('font-faces.css').matchAll(/url\("(fonts\/[a-z0-9-]+\.woff2)"\)/g)].map(match=>match[1]);
assert.ok(fontFiles.length > 0, 'Missing local fonts');
fontFiles.push('fonts/entrance.woff2');
const styles = ['font-faces.css', ...['styles','zhejiang','practice'].map(n=>assets+n+'.css'), 'typography.css'];
const css = (await transform(styles.map(read).join('\n'),
  {...compact,loader:'css'})).code;
const modules = await build({
  absWorkingDir:process.cwd(),
  entryPoints:[assets+'app.js'],bundle:true,format:'iife',write:false,charset:'utf8',target:'es2020'
});
const globals = ['icons','account','legacy-wordbook','learning'].map(n=>read(assets+n+'.js')).join('\n');
const code = (await transform('(()=>{\n'+globals+'\n'+modules.outputFiles[0].text+'\n})();',compact)).code;
assert.doesNotMatch(code,/<\/script/i);
assert.doesNotMatch(css,/<\/style/i);
// The study bundle is fetched only after a choice or an explicit deep link.
const markup=read('_build/template.html').replace('<!-- OPTIONS -->',choices());
const dict=JSON.stringify({shards,otherBases}).replaceAll('<','\\u003c');
const studyShell='<style>'+css+'</style>'+markup+
  '<script type="application/json" id="initial-exams">'+dict+'</script>';
const study=[
  'document.body.insertAdjacentHTML("beforeend",'+JSON.stringify(studyShell)+');',
  'document.querySelector("#province-chooser").remove();',
  'document.querySelector("#opening").remove();',
  code,
  'window.dispatchEvent(new Event("study-ready"));'
].join('\n');
const script='study.js?v='+digest(study);
const integrity='sha256-'+createHash('sha256').update(study).digest('base64');
// The entire chooser uses a 9 KiB local face. Inline only this subset to save
// a network round trip. Study faces are still fetched by unicode-range on use.
const entryStyle=read('_build/entrance.css').replace('fonts/entrance.woff2',
  'data:font/woff2;base64,'+readFileSync('fonts/entrance.woff2').toString('base64'));
const landing=(await transform(entryStyle,{...compact,loader:'css'})).code;
const early=await build({
  absWorkingDir:process.cwd(),entryPoints:[assets+'province-data.js'],
  write:false,bundle:true,format:'iife',globalName:'ExamData',...compact
});
const boot=early.outputFiles[0].text+(await transform(read('_build/entrance.js'),compact)).code;
assert.doesNotMatch(boot,/<\/script/i);
const template=read('_build/home.html')
  .replace('/* LANDING */',()=>landing)
  .replace('<!-- ENTRANCE -->',()=>entrance(versions,'./wordbook.html'))
  .replace('__STUDY__',script)
  .replace('__FONT__',fontFiles.find(name=>name.includes('/han-00-')))
  .replace('__INTEGRITY__',integrity)
  .replace('/* BOOT */',()=>boot);
const worker=read('_build/worker.js').replace('__LEXICON_KEYS__',JSON.stringify(shards.map(([,key])=>key)))
  .replace('__FONT_FILES__',JSON.stringify(fontFiles)).replace('__STUDY__',script);
const fingerprint=createHash('sha256').update(template).update(worker);
for (const file of [...fontFiles,'study-abroad-2019.png','word-sources.json']) {
  const data=readFileSync(file);
  if(file.endsWith('.woff2'))assert.equal(data.toString('ascii',0,4),'wOF2',file);
  fingerprint.update(file).update(data);
}
writeFileSync('study.js',study);
const release=fingerprint.digest('hex').slice(0,16);
const html=template.replace('__RELEASE__',release);
writeFileSync('index.html',html);
// A real file bypasses older workers that map every homepage query to a cached index.
// Both entry points run the same code and share the same origin and study data.
writeFileSync('wordbook.html',html);
writeFileSync('sw.js',worker.replace('__RELEASE__',release));
writeFileSync('version.json',JSON.stringify({...version,release})+'\n');
console.log('Static release',release,'home gzip bytes',gzipSync(html).length,'dictionary words',Object.keys(entries).length,'shards',shards.length);
