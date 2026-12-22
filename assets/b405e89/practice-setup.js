const E = escapeHTML;
export const typeOf = id => /^r[1-4]$/.test(id) ? 'reading' : id;

// The catalog is the source of truth for both the picker and the pager.
// A reading choice covers every passage; different editions keep their own ids.
export function sectionsFor(rows, types) {
  return rows.filter(row => types.includes(typeOf(row.id)));
}

export function choosePaper({root, catalog, year, selected, styles, start, onYear}) {
  root.innerHTML = '<form id="practice-setup" aria-labelledby="setup-title">' +
    '<div class="setup-heading"><span class="setup-icon">' + icon('practice') +
    '</span><h1 id="setup-title">选择试卷</h1></div>' +
    '<div class="setup-year"><label for="practice-year">选择年份</label>' +
    '<span class="setup-select">' + icon('calendar') + '<select id="practice-year">' +
    Object.keys(catalog).sort().reverse().map(y => '<option value="' + y + '">' + y + ' 年</option>').join('') +
    '</select>' + icon('chevron') + '</span></div>' +
    '<div class="setup-types"><h2 id="setup-label">选择题型</h2><span>可多选</span>' +
    '<button type="button" id="setup-all" class="text-button"></button></div>' +
    '<div id="setup-choices" role="group" aria-labelledby="setup-label"></div>' +
    '<div class="setup-foot"><span role="status" id="setup-count"></span>' +
    '<button type="submit" class="exam-primary" id="practice-start">' + icon('fullscreen') + '开始全屏刷题</button></div></form>';
  const form = $('#practice-setup'), years = $('#practice-year'), grid = $('#setup-choices');
  const all = $('#setup-all'), submit = $('#practice-start');
  years.value = year;
  const picked = () => $$('input:checked',grid).map(box => box.value);
  function update() {
    const types = picked();
    all.textContent = types.length === grid.childElementCount ? '取消全选' : '全选';
    submit.disabled = types.length === 0;
    $('#setup-count').textContent = types.length ?
      years.value + ' 年 · 已选 ' + types.length + ' 种题型 · 共 ' + sectionsFor(catalog[years.value],types).length + ' 节' :
      '请至少选择一种题型';
  }
  function draw(keep) {
    const rows = catalog[years.value];
    const groups = new Map(rows.map(row => [typeOf(row.id),row]));
    grid.innerHTML = [...groups].map(([id,row]) => {
      const [,,style,glyph] = styles.find(s => s[0] === (row.kind || id));
      const count = id === 'reading' ? sectionsFor(rows,[id]).length + ' 篇' : row.edition;
      return '<label class="setup-option type-' + style + '">' +
        '<input type="checkbox" name="type" value="' + E(id) + '"' + (keep.includes(id) ? ' checked' : '') + '>' +
        icon(glyph) + '<span>' + E(row.title) + (count ? '<small>' + E(count) + '</small>' : '') + '</span>' +
        '<span class="setup-tick">' + icon('check') + '</span></label>';
    }).join('');
    update();
  }
  years.onchange = () => { draw(picked()); onYear(years.value); };
  grid.onchange = update;
  all.onclick = () => {
    const check = picked().length !== grid.childElementCount;
    for (const box of $$('input',grid)) box.checked = check;
    update();
  };
  form.onsubmit = e => {
    e.preventDefault();
    const types = picked();
    const first = sectionsFor(catalog[years.value],types)[0];
    if (first) start(years.value, first.id, types);
  };
  draw(selected);
}

const bar = $('#practice-bar');
const sizeButton = $('#practice-size');
function showFocus(focus) {
  document.body.classList.toggle('practice-full',focus);
  sizeButton.innerHTML = icon(focus ? 'close' : 'fullscreen') + (focus ? '退出全屏' : '全屏');
}
function nativeElement() {
  return document.fullscreenElement || document.webkitFullscreenElement;
}
// Call directly from the user's tap, before any fetch. On iPhones without
// element fullscreen the same controls stay available within the viewport.
export function focusPaper() {
  showFocus(true);
  const root = document.documentElement;
  const request = root.requestFullscreen || root.webkitRequestFullscreen;
  if (request && !nativeElement()) {
    try { request.call(root)?.catch(() => {}); } catch {}
  }
}
export function leavePaper() {
  showFocus(false);
  if (nativeElement() === document.documentElement) {
    const exit = document.exitFullscreen || document.webkitExitFullscreen;
    try { exit?.call(document)?.catch(() => {}); } catch {}
  }
}
for (const event of ['fullscreenchange','webkitfullscreenchange']) {
  document.addEventListener(event, () => {
    if (!nativeElement()) showFocus(false);
    else if (bar.hidden) leavePaper();
  });
}
sizeButton.onclick = () => document.body.classList.contains('practice-full') ? leavePaper() : focusPaper();
document.addEventListener('keydown',e => {
  if (e.key === 'Escape' && document.body.classList.contains('practice-full') &&
      !document.body.classList.contains('ink-open') && !$('dialog[open]')) leavePaper();
});

export function sessionBar(rows,id) {
  bar.hidden = !rows;
  if (!rows) {
    if (document.body.classList.contains('practice-full')) leavePaper();
    return;
  }
  const menu = $('#practice-jump');
  menu.replaceChildren(...rows.map((row,i) => {
    const suffix = row.topic || row.edition;
    return new Option((i+1) + ' / ' + rows.length + '　' + row.title + (suffix ? ' · ' + suffix : ''),row.id);
  }));
  menu.value = id;
  showFocus(document.body.classList.contains('practice-full'));
}
