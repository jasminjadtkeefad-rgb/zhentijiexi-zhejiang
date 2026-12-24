import { cp, mkdir, copyFile, readFile, readdir, writeFile } from 'node:fs/promises';
import { buildProvinces } from './province-data.mjs';
import { fileURLToPath } from 'node:url';
import { buildEntrance } from './build-entrance.mjs';
import { bookletRegions } from '../server/booklets.js';

const output = new URL('../dist/', import.meta.url);
await mkdir(output, { recursive: true });
for (const name of [
  'index.html', 'icons.js', 'account.js', 'learning.js', 'app.js', 'wordcard.js', 'wordbook.js', 'review.js', 'styles.css', 'zhejiang.css',
  'province-data.js', 'practice-setup.js', 'practice.js', 'practice-store.js', 'ink.js', 'practice.css', 'word-marks.js',
  'font-faces.css', 'typography.css',
  'study-abroad-2019.png', 'legacy-wordbook.html', 'legacy-wordbook.js'
]) {
  await copyFile(new URL('../' + name, import.meta.url), new URL(name, output));
}
for (const name of ['data', 'dict', 'fonts', ...bookletRegions]) {
  await cp(new URL('../' + name, import.meta.url), new URL(name, output), { recursive: true });
}

// Older bookmarks saved only the translation. Never choose between different originals.
const catalog = JSON.parse(await readFile(new URL('data/catalog.json', output), 'utf8'));
const originals = new Map();
for (const [year, units] of Object.entries(catalog)) {
  for (const { id } of units) {
    const lesson = JSON.parse(await readFile(new URL('data/' + year + '/' + id + '.json', output), 'utf8'));
    for (const { zh, en } of lesson.passages.flatMap(passage => passage.sentences)) {
      if (!zh) continue;
      if (!originals.has(zh)) originals.set(zh, en);
      else if (originals.get(zh) !== en) originals.set(zh, null);
    }
  }
}
await writeFile(new URL('word-sources.json', output), JSON.stringify(Object.fromEntries(originals)));

// The new booklet has no token annotations. Link regular inflections back to
// unambiguous dictionary headwords, without modifying the dictionary or the saved spelling.
const entries = new Map();
for (const file of await readdir(new URL('dict/', output))) {
  if (!file.endsWith('.json')) continue;
  const shard = JSON.parse(await readFile(new URL('dict/' + file, output), 'utf8'));
  for (const [key, value] of Object.entries(shard)) entries.set(key, value);
}
const aliases = new Map();
function link(form, word) {
  if (entries.has(form)) return;
  aliases.set(form, aliases.has(form) && aliases.get(form) !== word ? null : word);
}
for (const [word, { senses = [] }] of entries) {
  if (!/^[a-z]{3,}$/.test(word)) continue;
  const verb = senses.some(s => /^v[ti]?\./.test(s));
  if (!verb && !senses.some(s => /^n\./.test(s))) continue;
  const y = /[^aeiou]y$/.test(word);
  link(y ? word.slice(0,-1)+'ies' : word + (/(s|x|z|ch|sh)$/.test(word) ? 'es' : 's'),word);
  if (verb) {
    link(y ? word.slice(0,-1)+'ied' : word.replace(/e$/,'')+'ed',word);
    link(word.replace(/([^e])e$/,'$1')+'ing',word);
    if (/^[^aeiou]+[aeiou][bdgmnpt]$/.test(word)) {
      link(word+word.at(-1)+'ing',word);
      link(word+word.at(-1)+'ed',word);
    }
  }
}
for (const region of bookletRegions) {
  const catalog = JSON.parse(await readFile(new URL(region+'/catalog.json', output), 'utf8'));
  for (const year of Object.keys(catalog)) {
    const file = new URL(region+'/' + year + '.json', output);
    const paper = JSON.parse(await readFile(file, 'utf8'));
    for (const unit of paper.units) {
      const tokens = new Set(JSON.stringify(unit).toLowerCase().match(/[a-z]+/g));
      unit.lemmas = Object.fromEntries([...tokens].filter(k=>aliases.get(k)).map(k=>[k,aliases.get(k)]));
    }
    await writeFile(file, JSON.stringify(paper));
  }
}

const versions = buildProvinces(fileURLToPath(output));
await buildEntrance(output,versions);
