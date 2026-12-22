const E = escapeHTML;
export const typeOf = id => /^r\d+$/.test(id) ? 'reading' : id;
export const passageLabel = id => typeOf(id) === 'reading' ? 'Passage ' + id.slice(1) : '';

// Keep old links with "reading" for a complete set. A subset uses the actual
// paper ids (e.g. r2,r4,writing) so bookmarks and drafts retain their identity.
export function sectionsFor(rows, keys) {
  return rows.filter(row => keys.includes(row.id) || keys.includes(typeOf(row.id)));
}

// Keep topics in the original catalog for analysis only. Number editions before
// filtering so selecting just the second edition still shows Passage 2.
export function practiceSections(rows, keys) {
  const editions = [...new Set(rows.map(row => row.edition).filter(Boolean))];
  return sectionsFor(rows,keys).map(({id,title,kind,edition}) => ({
    id, title, kind, edition:edition ? 'Passage ' + (editions.indexOf(edition)+1) : ''
  }));
}

export const sectionName = row => passageLabel(row.id) || row.title + (row.edition ? ' · ' + row.edition : '');

export function selectionFor(rows, keys) {
  const picked = sectionsFor(rows,keys);
  const fullReading = rows.every(row => typeOf(row.id) !== 'reading' || picked.includes(row));
  return [...new Set(picked.map(row => fullReading ? typeOf(row.id) : row.id))];
}

export function choosePaper({root, catalog, year, selected, styles, start, onYear}) {
  root.innerHTML = '<form id="practice-setup" aria-labelledby="setup-title">' +
    '<div class="setup-heading"><span class="setup-icon">' + icon('practice') +
    '</span><h1 id="setup-title">选择试卷</h1>' +
    '<div class="setup-year"><label for="practice-year">选择年份</label>' +
    '<span class="setup-select">' + icon('calendar') + '<select id="practice-year">' +
    Object.keys(catalog).sort().reverse().map(y => '<option value="' + y + '">' + y + ' 年</option>').join('') +
    '</select>' + icon('chevron') + '</span></div></div>' +
    '<div class="setup-types"><h2 id="setup-label">选择题型</h2>' +
    '<button type="button" id="setup-all" class="text-button"></button></div>' +
    '<div id="setup-choices" role="group" aria-labelledby="setup-label"></div>' +
    '<div class="setup-foot"><span role="status" id="setup-count"></span>' +
    '<button type="submit" class="exam-primary" id="practice-start">开始做题</button></div></form>';
  const form = $('#practice-setup'), years = $('#practice-year'), grid = $('#setup-choices');
  const all = $('#setup-all'), submit = $('#practice-start');
  const groups = new Map();
  const chosen = new Set();
  years.value = year;
  let rows;
  const keys = () => selectionFor(rows,[...chosen]);

  function update() {
    let typeCount = 0;
    for (const box of $$('input',grid)) {
      const group = groups.get(box.value);
      const count = group.filter(row => chosen.has(row.id)).length;
      box.checked = count > 0;
      if (box.checked) typeCount++;
      if (group.length === 1) continue;
      const whole = count === group.length;
      $('small',box.parentElement).textContent = (count && !whole ? count + ' / ' : '') + group.length + ' 篇';
      const panel = box.closest('.passage-group');
      $('.passage-all',panel).setAttribute('aria-pressed',String(whole));
      for (const button of $$('[data-passage]',panel)) {
        button.setAttribute('aria-pressed',String(!whole && chosen.has(button.dataset.passage)));
      }
    }
    all.textContent = chosen.size === rows.length ? '取消全选' : '全选';
    submit.disabled = !chosen.size;
    $('#setup-count').textContent = chosen.size ?
      years.value + ' 年 · 已选 ' + typeCount + ' 种题型 · 共 ' + chosen.size + ' 节' : '';
  }

  function draw(keep) {
    rows = catalog[years.value];
    groups.clear();
    chosen.clear();
    for (const row of sectionsFor(rows,keep)) chosen.add(row.id);
    for (const row of rows) {
      // Different editions of the same question type still have separate ids.
      const type = row.kind || typeOf(row.id);
      if (!groups.has(type)) groups.set(type,[]);
      groups.get(type).push(row);
    }
    grid.innerHTML = [...groups].map(([id,group]) => {
      const [,,style,glyph] = styles.find(s => s[0] === id);
      const option = '<label class="setup-option type-' + style + '">' +
        '<input type="checkbox" name="type" value="' + E(id) + '">' +
        icon(glyph) + '<span>' + E(group[0].title) + (group.length > 1 ? '<small></small>' : '') + '</span>' +
        '<span class="setup-tick">' + icon('check') + '</span></label>';
      if (group.length === 1) return option;
      const title = id === 'reading' ? '阅读篇目' : group[0].title + '篇目';
      return '<div class="passage-group" id="parts-' + E(id) + '" data-group="' + E(id) +
        '" role="group" aria-label="' + E(title) + '"><div class="passage-head type-' + style + '">' + option +
        '<button type="button" class="passage-all">' + icon('check') + '全部篇目</button></div>' +
        '<div class="passage-options">' + group.map((row,i) =>
          '<button type="button" data-passage="' + E(row.id) + '">' +
          (passageLabel(row.id) || 'Passage ' + (i+1)) + icon('check') + '</button>'
        ).join('') + '</div></div>';
    }).join('');
    update();
  }

  function toggleGroup(group,checked) {
    for (const row of group) {
      if (checked) chosen.add(row.id);
      else chosen.delete(row.id);
    }
  }
  years.onchange = () => { draw(keys()); onYear(years.value); };
  grid.onchange = e => {
    toggleGroup(groups.get(e.target.value),e.target.checked);
    update();
  };
  grid.onclick = e => {
    const button = e.target.closest('button');
    if (!button) return;
    const group = groups.get(button.closest('[data-group]').dataset.group);
    const id = button.dataset.passage;
    const active = button.getAttribute('aria-pressed') === 'true';
    if (!id) toggleGroup(group,!active);
    else if (active) chosen.delete(id);
    else {
      // From "全部篇目", one tap selects just that passage. Subsequent taps add more.
      if (group.every(row => chosen.has(row.id))) toggleGroup(group,false);
      chosen.add(id);
    }
    update();
  };
  all.onclick = () => {
    toggleGroup(rows,chosen.size !== rows.length);
    update();
  };
  form.onsubmit = e => {
    e.preventDefault();
    const first = rows.find(row => chosen.has(row.id));
    if (first) start(years.value,first.id,keys());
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
    const position = rows.length > 1 ? (i+1) + ' / ' + rows.length + '　' : '';
    return new Option(position + sectionName(row),row.id);
  }));
  menu.value = id;
  showFocus(document.body.classList.contains('practice-full'));
}
