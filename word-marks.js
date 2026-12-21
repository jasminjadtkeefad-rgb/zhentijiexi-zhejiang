// Use the same token boundaries for plain explanations and the clickable text.
export const englishWords = /(?:[A-Za-z]\.){2,}|[A-Za-z]+(?:[’'-][A-Za-z]+)*/g;
const plainText = '.sentence-line, .explanation p, .grammar-content p, .editor-note, .answer-word, .key-word, #answer-result';
const guestKey = 'zhejiang-guest-word-marks';
const validWord = /^[a-z](?:[a-z.'-]{0,78}[a-z])?$/;

export function createWordMarks(normalize) {
  const card = $('#dictionary-dialog');
  const buttons = $$('#word-marks [data-mark]');
  const colors = new Set(buttons.map(button => button.dataset.mark));
  const clear = $('#mark-clear');
  const status = $('#mark-status');
  const retry = $('#mark-retry');
  let selected = '';
  let marks = new Map();
  let revision = 0;
  let ready = false;
  let saving = false;
  let failure;

  function controls() {
    const color = marks.get(selected);
    if (color) card.dataset.mark = color;
    else delete card.dataset.mark;
    const disabled = !ready || saving || !validWord.test(selected);
    $('#word-marks').setAttribute('aria-busy', String(saving || (!ready && !failure)));
    for (const button of buttons) {
      button.setAttribute('aria-pressed', String(button.dataset.mark === color));
      button.disabled = disabled;
    }
    clear.disabled = disabled || !color;
    const error = failure && (!failure.word || failure.word === selected);
    status.hidden = !error;
    $('span', status).textContent = error ? failure.message : '';
  }

  function paint(root) {
    if (!marks.size && !root.querySelector('[data-mark]')) return;
    for (const button of $$('.word[data-word]', root)) {
      const color = marks.get(normalize(button.dataset.word));
      if (color === button.dataset.mark) continue;
      if (color) button.dataset.mark = color;
      else delete button.dataset.mark;
    }
    // Keep the original summary/answer controls intact, including their focus and open state.
    for (const line of $$(plainText, root)) {
      if (line.querySelector(':scope > :not(mark[data-mark])')) continue;
      const text = line.textContent;
      const answer = line.matches('.answer-word, .key-word, #answer-result');
      const parts = [];
      let start = 0;
      for (const match of text.matchAll(englishWords)) {
        if (answer && match[0].length === 1 && /^[A-Z]$/.test(match[0])) continue;
        const color = marks.get(normalize(match[0]));
        if (!color) continue;
        const mark = document.createElement('mark');
        mark.dataset.mark = color;
        mark.textContent = match[0];
        parts.push(text.slice(start, match.index), mark);
        start = match.index + match[0].length;
      }
      if (parts.length || line.childElementCount) line.replaceChildren(...parts, text.slice(start));
    }
  }

  function repaint() {
    controls();
    if (!document.body.classList.contains('practicing')) paint($('#lesson-content'));
    paint($('#answer-dialog'));
  }

  function readGuest() {
    return JSON.parse(localStorage.getItem(guestKey) || '[]');
  }

  function parse(rows) {
    const result = new Map();
    for (const { word, color } of rows) {
      if (typeof word !== 'string' || !validWord.test(word) || !colors.has(color)) throw new Error();
      result.set(word, color);
    }
    return result;
  }

  function checkSession(error) {
    if (error.status === 401 || error.code === 'ACCOUNT_CHANGED') void Account.refresh();
  }

  async function refresh() {
    if (saving || Account.user === undefined) return false;
    const stamp = ++revision;
    try {
      const rows = Account.user ? (await Account.request('/word-marks')).marks : readGuest();
      if (stamp !== revision) return false;
      marks = parse(rows);
      ready = true;
      failure = null;
      repaint();
      return true;
    } catch (error) {
      if (stamp === revision) {
        failure = { message:Account.user ? '标记同步失败，请检查网络。' : '无法读取标记，请检查浏览器存储权限。' };
        controls();
        checkSession(error);
      }
      return false;
    }
  }

  async function change(color) {
    if (saving || !ready || !validWord.test(selected)) return;
    const word = selected;
    const stamp = ++revision;
    failure = null;
    saving = true;
    const previous = marks;
    try {
      // Re-read guest storage so two open tabs can mark different words.
      const next = Account.user ? new Map(marks) : parse(readGuest());
      if (color === null) next.delete(word);
      else next.set(word, color);
      if (!Account.user) {
        localStorage.setItem(guestKey, JSON.stringify(Array.from(next, ([word, color]) => ({ word, color }))));
      }
      marks = next;
      repaint();
      if (Account.user) await Account.request('/word-marks', { method:'PUT', body:{ word, color } });
    } catch (error) {
      if (stamp !== revision) return;
      marks = previous;
      failure = { word, color, message:Account.user ? '标记保存失败，请检查网络。' : '标记未保存，请检查浏览器存储空间。' };
      repaint();
      checkSession(error);
    } finally {
      if (stamp === revision) {
        saving = false;
        controls();
      }
    }
  }

  function reset() {
    // Invalidate reads and writes from the previous account before showing any new data.
    ++revision;
    marks = new Map();
    failure = Account.error ? { message:'暂时无法确认登录状态，单词标记已暂停。' } : null;
    ready = saving = false;
    repaint();
    void refresh();
  }

  for (const button of buttons) button.addEventListener('click', () => change(button.dataset.mark));
  clear.addEventListener('click', () => change(null));
  retry.addEventListener('click', () => {
    if (Account.user === undefined) void Account.refresh();
    else if (failure?.word === selected) void change(failure.color);
    else void refresh();
  });
  window.addEventListener('storage', event => {
    if (Account.user === null && (event.key === guestKey || event.key === null)) void refresh();
  });
  document.addEventListener('account-change', reset);
  document.addEventListener('learning-refresh', event => event.detail.tasks.push(refresh()));
  reset();
  return { select(word) { selected = normalize(word); controls(); }, paint };
}
