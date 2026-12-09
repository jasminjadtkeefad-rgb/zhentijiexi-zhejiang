import { cp, mkdir, copyFile } from 'node:fs/promises';

const output = new URL('../dist/', import.meta.url);
await mkdir(output, { recursive: true });
for (const name of [
  'index.html', 'icons.js', 'account.js', 'learning.js', 'app.js', 'wordcard.js', 'styles.css', 'zhejiang.css',
  'study-abroad-2019.png', 'legacy-wordbook.html', 'legacy-wordbook.js'
]) {
  await copyFile(new URL('../' + name, import.meta.url), new URL(name, output));
}
for (const name of ['data', 'dict']) {
  await cp(new URL('../' + name, import.meta.url), new URL(name, output), { recursive: true });
}
