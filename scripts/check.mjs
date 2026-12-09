import { execFileSync } from 'node:child_process';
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
