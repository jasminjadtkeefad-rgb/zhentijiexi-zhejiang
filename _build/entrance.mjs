import {regions} from './regions.mjs';
import {landscape} from './landscapes.mjs';

export function choices(){
  return regions.map(({key,name,exam})=>`<option value="${key}"${exam?' data-exam="'+exam+'"':''}>${name}省</option>`).join('');
}

export function entrance(versions,bookURL){
  const cards=regions.map((row,i)=>`<a class="region-card" href="?province=${row.key}" data-region="${row.key}">
    ${landscape(row,i).replace('<svg ','<svg preserveAspectRatio="xMidYMid slice" ')}
    <span class="region-label">${row.name}省<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg></span></a>`).join('');
  return `<div id="province-chooser" hidden>
    <header><div class="entrance-bar">
      <div class="entrance-brand"><svg viewBox="0 0 32 32" aria-hidden="true"><path d="M5 6Q11 4 16 9Q21 4 27 6V26Q21 24 16 28Q11 24 5 26Z M16 9V28M9 12l3 1M9 17l3 1M20 13l3-1M20 18l3-1"/></svg>专升本英语历年真题</div>
      <a class="entrance-book" href="${bookURL}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 20V5a2 2 0 0 1 2-2h12v18H7a2 2 0 1 1 0-4h12M10 3v8l2-2 2 2V3"/></svg>我的单词本</a>
    </div></header>
    <main class="entrance-main"><h1>选择省份</h1><nav aria-label="选择省份" class="region-grid">${cards}</nav></main>
  </div>
  <div id="opening" hidden><p role="status">正在载入…</p><button type="button" hidden>重新载入</button></div>
  <script type="application/json" id="province-versions">${JSON.stringify(versions)}</script>`;
}
