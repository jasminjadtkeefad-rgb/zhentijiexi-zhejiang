import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {regions} from './regions.mjs';

const revision = bytes => createHash('sha256').update(bytes).digest('hex').slice(0,24);

// Original catalogs and year booklets remain the single source of truth. Compile
// *after* adding any deployment-specific lemma aliases. No browser joins years.
export function buildProvinces(root) {
  const versions = {};
  const sheets = new Set();
  for (const {key,folder=key} of regions) {
    const dir = join(root,folder);
    const read = path => JSON.parse(readFileSync(join(dir,path),'utf8'));
    const catalog = read('catalog.json');
    const manifest = {};
    for (const [year,rows] of Object.entries(catalog)) {
      assert.match(year,/^\d{4}$/);
      const annual = key==='zhejiang' ? null : read(year+'.json');
      if (annual) {
        assert.equal(String(annual.year),year);
        assert.deepEqual(annual.units.map(u=>u.id),rows.map(u=>u.id));
        mkdirSync(join(dir,year),{recursive:true});
      }
      manifest[year] = rows.map((row,i)=>{
        assert.match(row.id,/^[a-z0-9-]+$/);
        const file = join(dir,year,row.id+'.json');
        if (annual) {
          const {notice,omission,selection} = annual;
          writeFileSync(file,JSON.stringify({...annual.units[i],notice,omission,selection}));
        }
        const raw = readFileSync(file);
        const unit = JSON.parse(raw);
        assert.equal(unit.id,row.id);
        assert.equal(unit.sheetId,row.sheetId);
        // These identifiers are existing IndexedDB and account keys. Never renumber them.
        const sheet = year+'/'+(unit.sheetId || unit.id);
        assert(!sheets.has(sheet),'Duplicate sheet '+sheet);
        sheets.add(sheet);
        if (annual) {
          const {notice,omission,selection,...rest} = unit;
          assert.deepEqual(rest,annual.units[i]);
          assert.deepEqual([notice,omission,selection],[annual.notice,annual.omission,annual.selection]);
        }
        return {...row,rev:revision(raw)};
      });
    }
    const bytes = JSON.stringify(manifest);
    writeFileSync(join(dir,'catalog-v1.json'),bytes);
    versions[key]={folder,rev:revision(bytes)};
  }
  console.log('Checked',sheets.size,'distinct sheets in',regions.length,'provinces');
  return versions;
}
