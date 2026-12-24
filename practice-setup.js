const E = escapeHTML;
export const typeOf = id => /^r\d+$/.test(id) ? 'reading' : id;
export const passageLabel = id => typeOf(id) === 'reading' ? 'Passage ' + id.slice(1) : '';

const groupOf = row => row.kind || typeOf(row.id);
const batchKey = type => type === 'reading' ? 'reading' : 'all-' + type;

// One choice can stand for a whole type. Explicit passage ids stay separate,
// even if the user eventually picks every passage in a different order.
function orderedPicks(rows, keys) {
  const picks = new Map(), used = new Set();
  for (const key of keys) {
    const group = rows.filter(row => row.id === key || batchKey(groupOf(row)) === key);
    const remaining = group.filter(row => !used.has(row.id));
    if (group.length > 1 && remaining.length === group.length) picks.set(key,group);
    else for (const row of remaining) picks.set(row.id,[row]);
    for (const row of remaining) used.add(row.id);
  }
  return picks;
}

export function sectionsFor(rows, keys) {
  return [...orderedPicks(rows,keys).values()].flat();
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
  return [...orderedPicks(rows,keys).keys()];
}

export function choosePaper({root, catalog, year, selected, styles, start, onYear, onSelection, browse}) {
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
  if(browse){
    form.classList.add('browse-index');
    $('#setup-title').textContent=browse.title;
    $('.setup-icon',form).innerHTML=icon('reading');
    $('.setup-foot',form).remove();
    all.remove();
  }
  const groups = new Map();
  const chosen = new Set();
  years.value = year;
  let rows;
  function number(control, badge, rank) {
    badge.textContent = rank || '';
    if (rank) control.setAttribute('aria-description','第 ' + rank + ' 项');
    else control.removeAttribute('aria-description');
  }

  function update(notify=true) {
    const order = [...chosen];
    if(notify)onSelection(years.value,order);
    let typeCount = 0, sectionCount = 0;
    for (const box of $$('input',grid)) {
      const group = groups.get(box.value);
      const key = group.length > 1 ? batchKey(box.value) : group[0].id;
      const count = chosen.has(key) ? group.length : group.filter(row => chosen.has(row.id)).length;
      sectionCount += count;
      box.checked = count > 0;
      if (box.checked) typeCount++;
      const badge = $('.setup-tick',box.parentElement);
      badge.hidden = box.checked && !chosen.has(key);
      number(box,badge,order.indexOf(key)+1);
      if (group.length === 1) continue;
      const whole = count === group.length;
      $('small',box.parentElement).textContent = (count && !whole ? count + ' / ' : '') + group.length + ' 篇';
      const panel = box.closest('.passage-group');
      $('.passage-all',panel).setAttribute('aria-pressed',String(whole));
      for (const button of $$('[data-passage]',panel)) {
        const rank = order.indexOf(button.dataset.passage)+1;
        button.setAttribute('aria-pressed',String(Boolean(rank)));
        number(button,$('.passage-order',button),rank);
      }
    }
    all.textContent = sectionCount === rows.length ? '取消全选' : '全选';
    submit.disabled = !chosen.size;
    $('#setup-count').textContent = sectionCount ?
      years.value + ' 年 · 已选 ' + typeCount + ' 种题型 · 共 ' + sectionCount + ' 节' : '';
  }

  function draw(keep,notify=true) {
    rows = catalog[years.value];
    groups.clear();
    chosen.clear();
    for (const key of selectionFor(rows,keep)) chosen.add(key);
    for (const row of rows) {
      // Different editions of the same question type still have separate ids.
      const type = groupOf(row);
      if (!groups.has(type)) groups.set(type,[]);
      groups.get(type).push(row);
    }
    if(browse){
      grid.innerHTML=[...groups].map(([id,group])=>{
        const [,,style,glyph]=styles.find(row=>row[0]===id);
        const label=icon(glyph)+'<span>'+E(group[0].title)+'</span>';
        if(group.length===1)return '<button type="button" class="setup-option type-'+style+'" data-browse="'+group[0].id+'">'+label+'</button>';
        return '<div class="passage-group"><div class="setup-option type-'+style+'">'+label+'</div>'+
          '<div class="passage-options">'+group.map((row,i)=>'<button type="button" data-browse="'+row.id+'">'+
            '<span class="passage-name">'+(passageLabel(row.id)||'Passage '+(i+1))+'</span></button>').join('')+'</div></div>';
      }).join('');
      return;
    }
    grid.innerHTML = [...groups].map(([id,group]) => {
      const [,,style,glyph] = styles.find(s => s[0] === id);
      const option = '<label class="setup-option type-' + style + '">' +
        '<input type="checkbox" name="type" value="' + E(id) + '">' +
        icon(glyph) + '<span>' + E(group[0].title) + (group.length > 1 ? '<small></small>' : '') + '</span>' +
        '<span class="setup-tick" aria-hidden="true"></span></label>';
      if (group.length === 1) return option;
      const title = id === 'reading' ? '阅读篇目' : group[0].title + '篇目';
      return '<div class="passage-group" id="parts-' + E(id) + '" data-group="' + E(id) +
        '" role="group" aria-label="' + E(title) + '"><div class="passage-head type-' + style + '">' + option +
        '<button type="button" class="passage-all">' + icon('check') + '全部篇目</button></div>' +
        '<div class="passage-options">' + group.map((row,i) =>
          '<button type="button" data-passage="' + E(row.id) + '">' +
          '<span class="passage-name">' + (passageLabel(row.id) || 'Passage ' + (i+1)) + '</span>' +
          '<span class="passage-order" aria-hidden="true"></span></button>'
        ).join('') + '</div></div>';
    }).join('');
    update(notify);
  }

  function toggleGroup(type,checked) {
    const group = groups.get(type);
    const key = batchKey(type);
    if (!checked) {
      chosen.delete(key);
      for (const row of group) chosen.delete(row.id);
    } else if (group.length > 1 && !group.some(row => chosen.has(row.id))) {
      chosen.add(key);
    } else {
      for (const row of group) chosen.add(row.id);
    }
  }
  years.onchange = () => { draw([...chosen]); onYear(years.value); };
  grid.onchange = e => {
    toggleGroup(e.target.value,e.target.checked);
    update();
  };
  grid.onclick = e => {
    const button = e.target.closest('button');
    if (!button) return;
    if(browse)return browse.open(years.value,button.dataset.browse);
    const type = button.closest('[data-group]').dataset.group;
    const id = button.dataset.passage;
    const active = button.getAttribute('aria-pressed') === 'true';
    if (!id) toggleGroup(type,!active);
    else if (active) chosen.delete(id);
    else if (chosen.has(batchKey(type))) {
      // Narrowing a whole group keeps the chosen spot in the queue.
      const keys = [...chosen];
      chosen.clear();
      for (const key of keys) chosen.add(key === batchKey(type) ? id : key);
    } else chosen.add(id);
    update();
  };
  all.onclick = () => {
    if (sectionsFor(rows,chosen).length === rows.length) chosen.clear();
    else {
      // Append only missing sections. Keep the paper order for interleaved editions.
      for (const row of rows) {
        const type = groupOf(row), group = groups.get(type);
        if (chosen.has(batchKey(type))) continue;
        const together = rows.indexOf(group.at(-1)) - rows.indexOf(group[0]) === group.length - 1;
        if (together) toggleGroup(type,true);
        else chosen.add(row.id);
      }
    }
    update();
  };
  form.onsubmit = e => {
    e.preventDefault();
    const [first] = sectionsFor(rows,chosen);
    if (first) start(years.value,first.id,[...chosen]);
  };
  draw(selected,false);
  return () => ({year:years.value,types:[...chosen]});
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
// Keep Safari and iOS WebViews in the page. Switching their native fullscreen
// surface while the picker is replaced by the paper can leave a black screen.
export function focusPaper() {
  showFocus(true);
  if (navigator.vendor === 'Apple Computer, Inc.' || CSS.supports('-webkit-touch-callout','none')) return;
  const root = document.documentElement;
  if (root.requestFullscreen && document.fullscreenEnabled !== false && !nativeElement()) {
    try { root.requestFullscreen()?.catch(() => {}); } catch {}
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
