import { ratings, intervalLabel, nextReview, validReview } from './review.js';

const marks = { all: '全部', due: '待复习', new: '新词', starred: '重点', ...ratings };
const ratingIcons = { again: 'close', fuzzy: 'help', familiar: 'check' };
const keyOf = item => String(item.id || item.word);
const asCard = item => validReview(item) ? item : { ...item, rating: null, reviewCount: 0 };
const isDue = (item, now) => item.reviewCount > 0 && Date.parse(item.nextReviewAt) <= now;
let originals;

// Older bookmarks sometimes have only one side of the original sentence pair.
async function sourceIndex() {
  originals ??= fetch('word-sources.json').then(async response => {
    if (!response.ok) throw new Error('原句索引暂时无法加载');
    const byZh = new Map(Object.entries(await response.json()));
    const byEn = new Map();
    for (const [zh, en] of byZh) {
      if (en) byEn.set(en, byEn.has(en) ? null : zh);
    }
    return { byEn, byZh };
  }).catch(error => {
    originals = undefined;
    throw error;
  });
  return originals;
}

function highlightedSentence(text, {label, sourceOffset}) {
  const normalize = word => word.toLowerCase().replaceAll('’', "'");
  const key = normalize(label);
  const start = Number.isInteger(sourceOffset) && sourceOffset >= 0 ? sourceOffset : -1;
  const exact = start >= 0 && normalize(text.slice(start, start + label.length)) === key;
  // Prefer the clicked occurrence. Without a saved position only highlight whole words.
  const positions = exact ? [start] : [...text.matchAll(/(?:[A-Za-z]\.){2,}|[A-Za-z]+(?:[’'-][A-Za-z]+)*/g)]
    .filter(match => normalize(match[0]) === key).map(match => match.index);
  if (!positions.length) return null;
  const sentence = document.createElement('p');
  sentence.className = 'study-sentence';
  sentence.lang = 'en';
  let offset = 0;
  for (const index of positions) {
    const strong = document.createElement('strong');
    strong.textContent = text.slice(index, index + label.length);
    sentence.append(text.slice(offset, index), strong);
    offset = index + label.length;
  }
  sentence.append(text.slice(offset));
  return sentence;
}

export async function renderExample(target, item, translated = true) {
  let en = typeof item.sourceSentence === 'string' ? item.sourceSentence : '';
  let zh = typeof item.zhContext === 'string' ? item.zhContext : '';
  if (!en && !zh) return;
  // Show a saved sentence immediately, even if its translation needs the index.
  let sentence = en && highlightedSentence(en, item);
  if (sentence) target.append(sentence);
  let offline = false;
  if (!en || (translated && !zh)) {
    try {
      const { byEn, byZh } = await sourceIndex();
      if (!target.isConnected) return;
      if (!en) {
        en = byZh.get(zh);
        sentence = en && highlightedSentence(en, item);
        if (sentence) target.append(sentence);
      }
      zh ||= byEn.get(en);
    } catch {
      offline = true;
    }
  }
  if (!target.isConnected) return;
  if (!translated || (!zh && !sentence)) return;
  const translation = document.createElement('p');
  translation.className = 'example-translation';
  translation.lang = 'zh-CN';
  translation.textContent = zh || (offline ? '暂时无法加载原句译文。' : '原题未附此句译文。');
  target.append(translation);
}

function timeLabel(value, now) {
  const date = new Date(value);
  const today = new Date(now);
  const tomorrow = new Date(now);
  tomorrow.setDate(today.getDate() + 1);
  let day = (date.getMonth() + 1) + '月' + date.getDate() + '日';
  if (date.toDateString() === today.toDateString()) day = '今天';
  if (date.toDateString() === tomorrow.toDateString()) day = '明天';
  return day + ' ' + date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
}

function starButton(item) {
  const label = item.starred ? '取消重点' : '标记重点';
  return '<button class="study-star" type="button" data-star="' + escapeHTML(keyOf(item)) +
    '" aria-pressed="' + Boolean(item.starred) + '" aria-label="' + label + ' ' + escapeHTML(item.label) +
    '" title="' + label + '">' + icon('star') + '</button>';
}

function ratingButtons(item, now) {
  return '<div class="study-ratings" role="group" aria-label="自评熟悉程度">' +
    Object.entries(ratings).map(([value, label]) => {
      const { reviewStage } = nextReview(item, value, now);
      return '<button type="button" class="rating-' + value + '" data-grade="' + value + '">' +
        '<span>' + icon(ratingIcons[value]) + label + '</span><small>' +
        intervalLabel(reviewStage) + '后</small></button>';
    }).join('') + '</div>';
}

function planEntry(item, now) {
  const rating = item.rating || 'new';
  const time = !item.reviewCount ? '随时学习' : isDue(item, now) ? '现在复习' : timeLabel(item.nextReviewAt, now);
  return '<li><button type="button" class="wordbook-entry" data-review-word="' + escapeHTML(item.word) + '">' +
    '<span class="plan-word"><span class="wordbook-entry-word" lang="en">' + escapeHTML(item.label) + '</span>' +
    (item.gloss ? '<span class="wordbook-entry-gloss">' + escapeHTML(item.gloss) + '</span>' : '') + '</span>' +
    '<span class="plan-when"><span class="rating-' + rating + '">' + marks[rating] + '</span>' +
    '<small>' + time + '</small></span></button>' + starButton(item) + '</li>';
}

export function createWordbook({ change, prepare, definition, openDictionary }) {
  const book = $('#wordbook-page');
  const heading = $('.wordbook-heading', book);
  const overview = $('#wordbook-overview');
  const actions = $('.book-views', book);
  const content = $('#wordbook-content');
  const error = $('#wordbook-study-error');
  const views = $$('[data-book-view]', book);
  let words = new Map();
  let ready = false;
  let filter, group, completed, current, remaining, revealed, graded, pending, timer;
  let visible = [];

  function switchView(view) {
    book.dataset.view = view;
    const home = view === 'overview';
    const target = home ? overview : heading;
    if (actions.parentNode !== target) target.append(actions);
    for (const button of views) {
      if (home) button.removeAttribute('aria-pressed');
      else button.setAttribute('aria-pressed', String(button.dataset.bookView === view));
    }
    if (!book.hidden) window.scrollTo({ top:0, behavior:'instant' });
  }

  function start(cards = null, view = 'learn') {
    // A selected group is a snapshot. A new rating must not put the same card back into that round.
    group = cards && new Map(cards.map(item => [keyOf(item), item.reviewCount]));
    completed = 0;
    current = null;
    revealed = false;
    graded = false;
    switchView(view);
  }

  function reset(view = 'overview') {
    clearTimeout(timer);
    words.clear();
    visible = [];
    pending = null;
    ready = false;
    filter = 'all';
    start(null, view);
    overview.hidden = true;
    $('#book-studied').textContent = $('#book-total').textContent = '0';
    content.replaceChildren();
    content.removeAttribute('aria-busy');
    error.textContent = '';
  }

  function render(items, loaded) {
    ready = loaded;
    words = new Map();
    for (const item of items) {
      if (words.has(keyOf(item))) continue;
      words.set(keyOf(item), asCard(item));
    }
    draw();
  }

  function draw() {
    clearTimeout(timer);
    overview.hidden = !ready || book.dataset.view !== 'overview';
    if (!ready) {
      content.replaceChildren();
      return;
    }
    if (!overview.hidden) {
      let studied = 0;
      for (const item of words.values()) if (item.reviewCount > 0) studied++;
      $('#book-studied').textContent = String(studied);
      $('#book-total').textContent = String(words.size);
      content.replaceChildren();
      return;
    }
    if (!words.size) {
      content.innerHTML = '<div class="study-empty">' + icon('book') +
        '<p class="wordbook-empty">暂无收藏单词</p></div>';
      return;
    }
    const now = Date.now();
    const rows = [...words.values()];
    const reviews = rows.filter(item => item.reviewCount).sort((a,b) => Date.parse(a.nextReviewAt) - Date.parse(b.nextReviewAt));
    const due = reviews.filter(item => isDue(item, now));
    const fresh = rows.filter(item => !item.reviewCount);
    const upcoming = reviews[due.length];
    if (upcoming) {
      const delay = Math.min(Date.parse(upcoming.nextReviewAt) - now, 2147483647);
      timer = setTimeout(draw, delay);
    }
    if (book.dataset.view === 'plan') {
      renderPlan(rows, due, fresh, now);
      return;
    }
    const queue = group
      ? [...group.keys()].map(key => words.get(key)).filter(row => row && row.reviewCount === group.get(keyOf(row)))
      : [...due, ...fresh];
    const active = current && words.get(keyOf(current));
    if (!active || active.reviewCount !== current.reviewCount) {
      graded = false;
      revealed = false;
      current = null;
    } else {
      current = active;
    }
    if (!current) current = queue[0];
    if (!current) return renderFinish(upcoming, now, due.length + fresh.length);
    remaining = queue.length;
    renderCard(now);
    // Fetch at most the current and next cards, never the whole collection.
    if (!revealed) prepare(current);
    const next = queue.find(item => keyOf(item) !== keyOf(current));
    if (next) prepare(next);
  }

  function renderCard(now) {
    const item = current;
    const total = completed + remaining;
    const position = graded ? completed : completed + 1;
    const label = group ? '分组练习' : '本轮学习';
    const actions = graded ? '<div class="study-result" role="status"><span class="rating-' + item.rating + '">' +
      ratings[item.rating] + '</span><span>' + timeLabel(item.nextReviewAt, now) + ' 复习' +
      '</span><button type="button" class="study-primary" data-next>' + (remaining ? '下一词' : '完成本轮') + icon('arrow') +
      '</button></div>' : ratingButtons(item, now);
    content.innerHTML = '<div class="study-progress"><span>' + label + '</span><progress aria-label="当前词卡" max="' + total +
      '" value="' + position + '"></progress><span>' + position + ' / ' + total + '</span>' + starButton(item) + '</div>' +
      '<div class="study-prompt" aria-live="polite"><h3 lang="en">' + escapeHTML(item.label) + '</h3></div>' +
      (revealed ? '<div class="study-answer"><div class="study-definition" role="status"></div>' +
        '<div class="word-example"></div>' +
        '<button class="study-link" type="button" data-dictionary>查看词卡' + icon('arrow') + '</button></div>'
        : '<button class="study-reveal" type="button" data-reveal>' + icon('eye') + '查看释义</button>') +
      actions;
    if (revealed) {
      const target = $('.study-definition', content);
      definition(item, target).catch(() => {
        if (target.isConnected && !target.querySelector('.dict-sense')) target.textContent = item.gloss || '词典暂时无法加载。';
      });
    }
    void renderExample($(revealed ? '.word-example' : '.study-prompt', content), item, revealed);
  }

  function renderFinish(upcoming, now, available) {
    const title = completed ? '本轮已完成' : '当前没有待学单词';
    const next = available ? '还有 ' + available + ' 个待学单词' : upcoming && '下次复习 · ' + timeLabel(upcoming.nextReviewAt, now);
    content.innerHTML = '<div class="study-empty" role="status">' + icon(completed ? 'check' : 'clock') +
      '<h3>' + title + '</h3>' + (next ? '<p>' + next + '</p>' : '') +
      (available ? '<button type="button" class="study-primary" data-continue>继续学习' :
        '<button type="button" class="study-primary" data-plan>查看计划') + icon('arrow') + '</button></div>';
  }

  function renderPlan(rows, due, fresh, now) {
    const groups = { all: rows, due, new: fresh, starred: rows.filter(item => item.starred) };
    for (const value of Object.keys(ratings)) groups[value] = rows.filter(item => item.rating === value);
    visible = groups[filter];
    const filters = Object.entries(marks).map(([value, name]) =>
      '<button type="button" data-filter="' + value + '" aria-pressed="' + (filter === value) + '">' +
      '<span class="mark-' + value + '">' + name + '</span><b>' + groups[value].length + '</b></button>').join('');
    const showIntervals = Boolean($('.plan-intervals[open]', content));
    content.innerHTML = '<div class="plan-filters" role="group" aria-label="按标记筛选">' + filters + '</div>' +
      '<div class="plan-bar"><details class="plan-intervals"' + (showIntervals ? ' open' : '') + '>' +
      '<summary>' + icon('clock') + '艾宾浩斯复习间隔' + icon('chevron') + '</summary>' +
      '<p class="plan-rule">不认识的词隔 5 分钟再学，模糊的词隔 30 分钟。熟悉的新词 1 天后复习，重新记起的词先隔 12 小时。到期复习时连续选「熟悉」，间隔按 1、2、4、7、15、30 天逐步延长。</p></details>' +
      '<button type="button" class="study-link" data-practice ' + (visible.length ? '' : 'disabled') + '>' +
      (filter === 'all' ? '练习全部' : '练习这组') + icon('arrow') + '</button></div>' +
      (visible.length ? '<ul class="wordbook-list">' + visible.map(item => planEntry(item, now)).join('') + '</ul>'
        : '<p class="plan-empty">暂无「' + marks[filter] + '」单词</p>');
  }

  async function saveProgress(item, patch) {
    if (pending) return;
    error.textContent = '';
    const task = change(item, patch);
    pending = task;
    content.setAttribute('aria-busy', 'true');
    try {
      const updated = await task;
      if (pending !== task || !updated) return;
      words.set(keyOf(updated), asCard(updated));
      if (patch.rating) {
        current = updated;
        revealed = true;
        graded = true;
        completed++;
      }
      draw();
      if (patch.rating) $('[data-next]', content)?.focus({preventScroll:true});
    } catch (reason) {
      if (pending === task) error.textContent = reason.message;
    } finally {
      if (pending === task) {
        pending = null;
        content.removeAttribute('aria-busy');
      }
    }
  }

  book.addEventListener('pointerdown', event => {
    const button=event.target.closest('[data-review-word]');
    if (!button) return;
    const item=visible.find(row=>row.word===button.dataset.reviewWord);
    if (item) prepare(item);
  }, {passive:true});

  book.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || pending) return;
    const previous = book.dataset.view;
    const data = button.dataset;
    if (data.bookView || button.hasAttribute('data-plan')) {
      switchView(data.bookView || 'plan');
    } else if (data.filter) {
      filter = data.filter;
    } else if (button.hasAttribute('data-practice')) {
      start(visible);
    } else if (button.hasAttribute('data-continue')) {
      start();
    } else if (button.hasAttribute('data-reveal')) {
      revealed = true;
      // The queue is unchanged. Avoid sorting every review date on this tap.
      return renderCard(Date.now());
    } else if (button.hasAttribute('data-next')) {
      current = null;
      revealed = false;
      graded = false;
      window.scrollTo({ top:0, behavior:'instant' });
    } else if (data.grade && current && !graded) {
      return void saveProgress(current, { rating: data.grade });
    } else if (data.star) {
      const item = words.get(data.star);
      if (item) void saveProgress(item, { starred: !item.starred });
      return;
    } else if (data.reviewWord || button.hasAttribute('data-dictionary')) {
      const item = data.reviewWord ? visible.find(row => row.word === data.reviewWord) : current;
      if (item) openDictionary(item);
      return;
    } else return;
    draw();
    if (previous !== book.dataset.view) {
      book.dispatchEvent(new CustomEvent('wordbook-view', { detail:book.dataset.view }));
      if (previous === 'overview') button.focus({ preventScroll:true });
    }
  });

  reset();
  return { render, reset };
}
