// Fallback tokenization for text without a supplied vocabulary index.
export const englishWords = /(?:[A-Za-z]\.){2,}|[A-Za-z]+(?:[’'-][A-Za-z]+)*/g;
const guestKey = 'zhejiang-guest-word-marks';
const positionKey = () => Account.user ? 'zhejiang-word-positions:' + Account.user.id : 'zhejiang-guest-word-positions';
const validWord = /^[a-z](?:[a-z.'-]{0,78}[a-z])?$/;

export function createWordMarks(normalize) {
  const card = $('#dictionary-dialog');
  const buttons = $$('#word-marks [data-mark]');
  const colors = new Set(buttons.map(button => button.dataset.mark));
  const clear = $('#mark-clear');
  const status = $('#mark-status');
  const retry = $('#mark-retry');
  const locations = new WeakMap();
  let selected;
  let positions = new Map();
  // Existing spelling-only marks have no location. Keep them for wordbook
  // cards, but never apply them to an arbitrary occurrence in a paper.
  let marks = new Map();
  let revision = 0;
  let ready = false;
  let saving = false;
  let failure;

  function controls() {
    const color = selected?.location ? positions.get(selected.location) : marks.get(selected?.word);
    if (color) card.dataset.mark = color;
    else delete card.dataset.mark;
    const disabled = !ready || saving || !selected?.key || !validWord.test(selected.word);
    $('#word-marks').setAttribute('aria-busy', String(saving || (!ready && !failure)));
    for (const button of buttons) {
      button.setAttribute('aria-pressed', String(button.dataset.mark === color));
      button.disabled = disabled;
    }
    clear.disabled = disabled || !color;
    const error = failure && (!failure.key || failure.key === selected?.key);
    status.hidden = !error;
    $('span', status).textContent = error ? failure.message : '';
  }

  function paint(root, lesson, view, start=0) {
    const words = $$('.word[data-word]', root);
    if (lesson) {
      // Each rendered section has its own token order. The same sentence can
      // also occur in the syntax view, a question and several answer dialogs.
      const counters = new Map();
      const paragraphs = new Map($$('.exam-passage > p', root).map((p,i)=>[p,i]));
      const prefix = lesson.join('/') + '/';
      for (const button of words) {
        const paragraph = button.closest('.exam-passage > p');
        let slot;
        if (lesson[0]==='zhejiang' && view==='practice' &&
            button.closest('.exam-passage, .paper-bank .exam-pool')) {
          // The Zhejiang passage (including its word bank) follows the same
          // token order as #passage in analysis. Reuse its occurrence keys.
          const index=counters.get('passage') ?? 0;
          counters.set('passage',index+1);
          slot='analysis/passage/'+index;
        } else if (paragraph) {
          // Booklet passages use the same paragraph and character offsets in
          // practice and original text, even where one view has blanks.
          slot = 'text/' + paragraphs.get(paragraph) + '/' + button.dataset.offset;
        } else {
          const section = button.closest('.section-anchor')?.id || 'body';
          const index = counters.get(section) ?? start;
          counters.set(section,index+1);
          slot = view + '/' + section + '/' + index;
        }
        locations.set(button,prefix + slot + '/' + normalize(button.dataset.word));
      }
    }
    for (const button of words) {
      const color = positions.get(locations.get(button));
      if (color === button.dataset.mark) continue;
      if (color) button.dataset.mark = color;
      else delete button.dataset.mark;
    }
  }

  function repaint() {
    controls();
    paint($('#lesson-content'));
    paint($('#answer-dialog'));
  }

  function readGuest() {
    return JSON.parse(localStorage.getItem(guestKey) || '[]');
  }

  function readPositions() {
    const rows = JSON.parse(localStorage.getItem(positionKey()) || '[]');
    const result = new Map();
    for (const [location, color] of rows) {
      if (typeof location !== 'string' || !colors.has(color)) throw new Error();
      result.set(location,color);
    }
    return result;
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
      positions = readPositions();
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
    if (saving || !ready || !selected?.key || !validWord.test(selected.word)) return;
    const {word, location, key} = selected;
    const stamp = ++revision;
    failure = null;
    saving = true;
    const previous = marks;
    try {
      if (location) {
        const next = readPositions();
        if (color === null) next.delete(location);
        else next.set(location,color);
        localStorage.setItem(positionKey(), JSON.stringify([...next]));
        positions = next;
        repaint();
        return;
      }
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
      failure = { key, color, message:Account.user && !location ? '标记保存失败，请检查网络。' : '标记未保存，请检查浏览器存储空间。' };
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
    positions = new Map();
    failure = Account.error ? { message:'暂时无法确认登录状态，单词标记已暂停。' } : null;
    ready = saving = false;
    repaint();
    void refresh();
  }

  for (const button of buttons) button.addEventListener('click', () => change(button.dataset.mark));
  clear.addEventListener('click', () => change(null));
  retry.addEventListener('click', () => {
    if (Account.user === undefined) void Account.refresh();
    else if (failure?.key && failure.key === selected?.key) void change(failure.color);
    else void refresh();
  });
  window.addEventListener('storage', event => {
    if (event.key === positionKey() || event.key === null || (Account.user === null && event.key === guestKey)) void refresh();
  });
  document.addEventListener('account-change', reset);
  document.addEventListener('learning-refresh', event => event.detail.tasks.push(refresh()));
  reset();
  return {
    select(value,button) {
      const word = normalize(value);
      const location = button && locations.get(button);
      selected = {word, location, key:button ? location : word};
      controls();
    },
    paint
  };
}
