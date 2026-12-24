import { sheetStore } from './practice-store.js';
import { createInk } from './ink.js';

const E = escapeHTML;
const ranges = {
  r1:'1–5', r2:'6–10', r3:'11–15', r4:'16–20', gap:'21–25', bank:'26–35', cloze:'36–55',
  short:'56–60', c2e:'61–65', e2c:'66–70', writing:'作文'
};
const passages = { r1:'Passage One', r2:'Passage Two', r3:'Passage Three', r4:'Passage Four' };
const sectionName = item => passages[item.id] ? item.title + ' ' + item.id.slice(1) :
  (item.edition ? item.edition+' · ' : '') + item.title;

export function questionLabel(q) {
  return q.local ? '选题 '+q.n : q.n+'.';
}

function sectionRange(unit) {
  const id = unit.kind || unit.id;
  if (id==='writing') return unit.writingNumber ? '第 '+unit.writingNumber+' 题' : '书面表达';
  // A selection may have no source numbers or omit questions between two numbers.
  if (unit.selection) return '选录 '+unit.questions.length+' 题';
  const q = unit.questions;
  const range = unit.sheetId ? (q.length===1 ? q[0].n : q[0].n+'–'+q.at(-1).n) : ranges[id];
  return '第 '+range+' 题';
}

// Anchors are stable across line wrapping, sidebar toggles and screen rotation.
const pinned = text => String(text ?? '').split(/(\s+)/).map(t => !t.trim() ? t : '<span data-pin>' + E(t) + '</span>').join('');
function blank(number, opts, label=number, description='第 ' + number + ' 题') {
  return '<label class="exam-blank" data-pin><b>' + label + '</b>' +
    '<select data-response="' + number + '" aria-label="' + E(description) + '"><option value="">—</option>' +
    Object.entries(opts).map(([k,v]) => '<option value="' + E(k) + '">' + E(k + '. ' + v) + '</option>').join('') +
    '</select><span aria-hidden="true">—</span>' + icon('chevron') + '</label>';
}

function article(unit, lookupText, original=false) {
  const questions = new Map(unit.questions.map(q => [q.n,q]));
  const underlined = new Set(unit.underlined || []);
  for (const q of unit.questions) {
    const part = q.stem?.match(/underlined (?:word|expression|phrase|sentence)\s*["“'‘]([^"'”’]+)["”'’]/i);
    if (part) underlined.add(part[1]);
  }
  return '<div class="exam-passage" lang="en">' + unit.passages.map(p => {
    const fragment=(start,end)=>lookupText ? lookupText(p.en,null,-1,start,end,p) : pinned(p.en.slice(start,end));
    const marks = original ? [] : p.spans.map(([start,end,n]) => ({start,end,n,blank:true}));
    for (const [start,end,n] of p.targets || []) marks.push({start,end,n});
    for (const word of underlined) {
      const start = p.en.toLowerCase().indexOf(word.toLowerCase());
      if (start >= 0) marks.push({start, end:start + word.length});
    }
    let html = '', cursor = 0;
    for (const m of marks.sort((a,b) => a.start - b.start)) {
      if (m.start < cursor) continue;
      html += fragment(cursor,m.start);
      if (m.blank) html += blank(m.n, unit.options || questions.get(m.n).options);
      else html += (m.n ? '<b class="exam-tag" data-pin>' + m.n + '</b> ' : '') +
        '<u>' + fragment(m.start,m.end) + '</u>';
      cursor = m.end;
    }
    return (unit.sheetId || original ? '<p data-pin>' : '<p>') + html + fragment(cursor,p.en.length) + '</p>';
  }).join('') + '</div>';
}
function prompt(unit, text) {
  const figure = unit.figure ? '<figure><img data-pin class="source-figure" src="' + E(unit.figure.src) +
    '" alt="' + E(unit.figure.alt) + '"></figure>' : '';
  const cell = unit.sheetId ? pinned : text;
  const table = unit.table ? '<figure><table class="source-table"><thead><tr>' +
    unit.table.headers.map(t => '<th>' + cell(t) + '</th>').join('') + '</tr></thead><tbody>' +
    unit.table.rows.map(row => '<tr>' + row.map(t => '<td>' + cell(t) + '</td>').join('') + '</tr>').join('') +
    '</tbody></table></figure>' : '';
  return unit.prompt.map((t,i) => '<p>' + text(t) + '</p>' + (!i ? figure + table : '')).join('');
}
function optionList(unit, render) {
  return '<div class="exam-pool" lang="en">' + Object.entries(unit.options).map(([letter,text]) =>
    '<div><b data-pin>' + letter + '.</b><span>' + render(text) + '</span></div>').join('') + '</div>';
}
function matching(unit, render, original=false) {
  return unit.groups.map((group, index) => {
    const rows = unit.questions.filter(q=>q.group===index).map(q=>{
      let body;
      if (original) {
        body = '<b>'+q.n+'.</b> '+render(q.stem);
      } else if (q.pair) {
        body = q.stem.split('\t').map((part,i)=>{
          const term = part.replace(/^（\s*）/,'');
          return '<div>'+blank(i ? q.n+'-2' : q.n, group.options, q.n+'·'+(i+1),
            '第 '+q.n+' 题第 '+(i+1)+' 空 '+term)+' '+render(term)+'</div>';
        }).join('');
      } else {
        body = blank(q.n,group.options)+'<span>'+render(q.stem)+'</span>';
      }
      return '<div data-question="'+q.n+'" class="matching-row">'+body+'</div>';
    }).join('');
    return '<section class="matching-group">'+(group.label?'<h3 data-pin>'+E(group.label)+'</h3>':'')+
      optionList(group,render)+(unit.example?'<p class="exam-direction">'+render(unit.example)+'</p>':'')+
      rows+'</section>';
  }).join('');
}
function instructions(unit, original=false) {
  const intro = unit.notice ? '<p>'+E(unit.notice)+'</p>' : '';
  const gap = unit.omission ? '<span class="paper-omission">'+E(unit.omission)+'</span>' : '';
  const section = original ? '' : '<p>'+E(unit.heading)+'</p>'+
    (unit.subheading ? '<p>'+E(unit.subheading)+'</p>' : '')+
    (unit.directions ? '<p>'+E(unit.directions)+'</p>' : '');
  if (!intro && !section) return '';
  return '<details class="paper-instructions"><summary>原卷说明'+gap+'</summary>'+section+intro+'</details>';
}
export function originalMaterial(unit, render) {
  let html = instructions(unit,true);
  if (unit.prompt) html += '<div class="exam-passage">'+prompt(unit,render)+'</div>';
  else if (unit.groups) html += matching(unit,render,true);
  else html += article(unit,render,true);
  return html;
}
function answerBox(number, label='第 '+number+' 题') {
  const writing = number === 'writing';
  return '<textarea data-pin class="written-response" aria-label="' + (writing ? '作文' : label+'作答') +
    '" data-response="' + number + '" maxlength="' + (writing ? 20000 : 3000) + '" rows="' + (writing ? 17 : 3) +
    '" placeholder="' + (writing ? '在此输入作文…' : '在此作答…') + '" spellcheck="false"></textarea>' +
    (writing ? '<div id="writing-count" aria-live="polite"></div>' : '');
}
function question(q, render) {
  const label=q.local ? questionLabel(q) : '第 '+q.n+' 题';
  const fix=q.correction ? '<input data-pin class="exam-fix" data-response="'+q.n+'-fix" maxlength="3000" '+
    'aria-label="第 '+q.n+' 题改正内容" placeholder="请输入改正后的内容">' : '';
  return '<article class="exam-question" data-question="' + q.n + '"><div class="exam-stem">' +
    '<b data-pin>' + questionLabel(q) + '</b>' + (q.stem ? '<span>' + render(q.stem) + '</span>' : '') + '</div>' +
    (q.options ? '<div class="exam-choices" role="group" aria-label="' + label + '选项">' +
      Object.entries(q.options).map(([k,v]) => '<button type="button" data-pick="' + q.n +
        '" data-value="' + E(k) + '" aria-pressed="false"><b data-pin>' + E(k) + '</b><span lang="en">' +
        pinned(v) + '</span></button>').join('') + '</div>' : answerBox(q.n,label)) + fix + '</article>';
}
function paperContent(unit, lookupText) {
  const id = unit.kind || unit.id;
  const render=lookupText || pinned;
  if (unit.note) return '<p class="exam-note" data-pin>' + E(unit.note) + '</p>';
  const directions = unit.directions || ({
    bank:'从词库中选择合适的单词，点击文中空格作答。',
    gap:'从下方七个选项中选出五项，点击文中空格作答。',
    cloze:'选择最合适的选项填入空格，可在文中或下方作答。'
  })[id];
  let html = directions ? '<p class="exam-direction">' + pinned(directions) + '</p>' : '';
  if (unit.sheetId) {
    if (!unit.selection) html = instructions(unit);
    if (unit.groups) return html + matching(unit,render);
    if (id==='error' && !unit.questions[0].options) {
      html+='<p class="exam-direction">原卷未标出分项，请直接写出错误部分和改正内容。</p>';
    }
  }
  if (id === 'writing') return html + '<div class="exam-passage">' + prompt(unit,render) + '</div>' + answerBox('writing');
  if (id === 'bank') html += optionList(unit,render);
  if (id !== 'c2e') html += article(unit,lookupText);
  if (id === 'gap') html += optionList(unit,render);
  if (!unit.options) html += unit.questions.map(q=>question(q,render)).join('');
  return html;
}
function results(unit, answers) {
  if (unit.sheetId) {
    const intro='<p class="exam-score">本卷仅收录题目，以下为你的作答，暂不评分。</p>';
    if((unit.kind||unit.id)==='writing')return intro+'<h3>我的作文</h3><p>'+E(answers.writing||'未作答')+'</p>';
    return intro + unit.questions.map(q=>{
      const options=q.options||unit.options||unit.groups?.[q.group].options;
      const response=(key,label='')=>{
        const value=answers[key], option=options?.[value];
        return '<p>'+E(label+(value ? value+(option?' · '+option:''):'未作答'))+'</p>';
      };
      const body=q.pair ? q.stem.split('\t').map((part,i)=>
        response(i ? q.n+'-2' : q.n,part.replace(/^（\s*）/,'')+'　')).join('') : response(q.n);
      const fix=answers[q.n+'-fix'];
      return '<div class="exam-result"><b>'+questionLabel(q)+'</b><div>'+body+
        (q.correction?'<p>改正　'+E(fix||'未填写')+'</p>':'')+'</div></div>';
    }).join('');
  }
  if (unit.id === 'writing') {
    return '<h3>我的作文</h3><p>' + E(answers.writing || '未作答') + '</p><h3>参考范文</h3><p>' +
      E(unit.essayTitle) + '</p>' + unit.passages.map(p => '<p>' + E(p.en) + '</p>').join('');
  }
  let correct = 0, graded = 0;
  const rows = unit.questions.map(q => {
    const answer = answers[q.n]?.trim();
    const accepted = q.a ? [q.a, ...(q.alternative || [])] : [];
    const match = accepted.includes(answer);
    if (match) correct++;
    if (q.a) graded++;
    const status = !q.a ? '对照' : !answer ? '未答' : match ? '正确' : '错误';
    const reference = q.a ? accepted.join(' / ') : q.answerText;
    return '<div class="exam-result"><b>' + q.n + '.</b><div><p>作答　' + E(answer || '未作答') +
      '</p><p>参考　' + E(reference) + '</p></div><span class="' + (match ? 'match' : q.a && answer ? 'wrong' : '') +
      '">' + status + '</span></div>';
  });
  const score = graded ? '<p class="exam-score">答对 <b>' + correct + '</b> / ' + graded + ' 道客观题</p>' : '';
  return score + (graded < unit.questions.length ? '<p>主观题和无确定选项的题目请对照解析，不计入自动评分。</p>' : '') + rows.join('');
}

export function createPractice({year, unit, sections, lookupText}) {
  const id = unit.kind || unit.id, index = sections.findIndex(s => s.id === unit.id);
  const root = $('#lesson-content'), actions = $('#practice-actions'), dialog = $('#check-dialog');
  const hasQuestions = Boolean(unit.questions?.length || id === 'writing');
  const total = unit.questions?.reduce((n,q)=>n+(q.pair?2:1),0) || 1;
  const review = unit.sheetId ? '查看作答' : '核对答案';
  const detail = unit.sheetId ? '原文查词' : '查看详细解析';
  const showCheck = '<button type="button" class="exam-primary" data-check>' + icon(unit.sheetId?'file':'check') + review+'</button>';
  const navButton = (offset, text) => {
    const to = sections[index + offset];
    return to ? '<button type="button" data-unit="' + to.id + '" title="' + sectionName(to) + '">' +
      (offset < 0 ? icon('back') : '') + text + (offset > 0 ? icon('arrow') : '') + '</button>' : '<span></span>';
  };
  $('#lesson-title').textContent = unit.title;
  actions.hidden = !hasQuestions;
  actions.innerHTML = '<span class="exam-progress"></span>' + showCheck;
  root.innerHTML = '<div class="exam-meta"><span>' + icon('file') + '第 ' + (index+1) + ' / ' + sections.length +
    ' 节</span><div id="draft-status" role="status"></div></div>' +
    '<section id="exam-paper" class="paper-' + unit.id + '" aria-label="真题试卷"><div class="exam-heading">' +
    '<h2 data-pin>' + (passages[id] || (id === 'writing' ? 'Writing' : unit.title)) + '</h2>' +
    '<span data-pin>' + sectionRange(unit) +
    '</span></div>' + paperContent(unit,lookupText) + '<svg class="ink-layer" aria-hidden="true"></svg></section>' +
    '<nav class="exam-pager" aria-label="切换试题">' + navButton(-1,'上一节') + (hasQuestions ? showCheck :
      '<button type="button" data-mode="analysis">查看解析</button>') + navButton(1,'下一节') + '</nav>' +
    (hasQuestions ? '<div class="exam-end"><button data-reset type="button">清除本节作答</button>' +
      '<button data-mode="analysis" type="button">' + (unit.sheetId ? detail : '查看本节解析') + ' ' + icon('arrow') + '</button></div>' : '');
  if (!hasQuestions) return {destroy() {}};

  const paper = $('#exam-paper');
  let answers = {}, store, ready = false;
  const pins = createInk(paper, $('#ink-tools'), save);
  function save() {
    if (ready) store.edit({answers:{...answers}, strokes:pins.strokes()});
  }
  function update() {
    const n = Object.entries(answers).filter(([key,v]) => !key.endsWith('-fix') && v.trim()).length;
    $('.exam-progress', actions).innerHTML = '已答 <b>' + n + '</b> / ' + total +
      '<progress value="' + n + '" max="' + total + '" aria-label="本节作答进度"></progress>';
    for (const el of $$('[data-response]', paper)) {
      const value = answers[el.dataset.response] || '';
      if (el.value !== value) el.value = value;
      if (el.tagName === 'SELECT') {
        el.nextElementSibling.textContent = value || '—';
        el.parentElement.classList.toggle('filled', Boolean(value));
      }
    }
    for (const el of $$('[data-pick]', paper)) {
      el.setAttribute('aria-pressed', String(answers[el.dataset.pick] === el.dataset.value));
    }
    if (id === 'writing') $('#writing-count').textContent = ((answers.writing || '').match(/[a-z]+(?:['’-][a-z]+)*/gi) || []).length + ' 词';
    $('[data-reset]', root).disabled = !Object.keys(answers).length;
  }
  function respond(key, value) {
    if (!ready) return;
    pins.close();
    if (value) answers[key] = value;
    else delete answers[key];
    update();
    save();
  }
  function check() {
    if (!ready) return;
    pins.close();
    dialog.innerHTML = '<div class="answer-modal-heading"><h2 id="check-title">'+review+'</h2>' +
      '<button type="button" class="icon-button" data-close="check-dialog" aria-label="关闭'+review+'">' + icon('close') +
      '</button></div><div class="answer-modal-content">' + results(unit,answers) +
      '</div><div class="answer-modal-footer"><button type="button" data-close="check-dialog">返回作答</button>' +
      '<button type="button" class="exam-primary" data-mode="analysis">'+detail + icon('arrow') + '</button></div>';
    dialog.showModal();
    dialog.scrollTop = 0;
  }
  function report(message, state) {
    const status = $('#draft-status');
    status.textContent = message;
    status.classList.toggle('warn', Boolean(state));
    const button = (label, action) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.onclick = action;
      status.append(b);
    };
    if (state === 'retry') button('重试', () => store.retry());
    if (state === 'conflict') {
      button('载入云端', () => store.resolveConflict(false));
      button('保留本次', () => store.resolveConflict(true));
    }
    pins.status(message, state);
  }
  function setReady(value) {
    ready = value;
    paper.inert = !ready;
    $('#ink-tools').hidden = !ready;
    for (const button of $$('[data-check]')) button.disabled = !ready;
  }
  function apply(sheet) {
    dialog.close();
    dialog.replaceChildren();
    answers = {...sheet.answers};
    pins.replace(sheet.strokes);
    setReady(true);
    update();
  }
  function openStore() {
    pins.close();
    store?.destroy();
    apply({answers:{},strokes:[]});
    setReady(false);
    report('正在载入作答…');
    if (Account.user !== undefined || Account.error) store = sheetStore(year,unit.sheetId || id,{apply,report});
  }
  const events = new AbortController();
  const options = {signal:events.signal};
  document.addEventListener('account-change', openStore, options);
  actions.addEventListener('click', e => { if (e.target.closest('[data-check]')) check(); }, options);
  root.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || !ready) return;
    if (b.hasAttribute('data-check')) check();
    if (b.dataset.pick) {
      const {pick, value} = b.dataset;
      respond(pick, answers[pick] === value ? '' : value);
    }
    if (b.hasAttribute('data-reset') && window.confirm('清除本节的所有作答？手写笔迹将保留。')) {
      answers = {};
      update();
      save();
    }
  }, options);
  paper.addEventListener('input', e => {
    if (e.target.dataset.response) respond(e.target.dataset.response, e.target.value);
  }, options);
  openStore();
  return {destroy() {
    events.abort();
    store?.destroy();
    pins.destroy();
  }};
}
