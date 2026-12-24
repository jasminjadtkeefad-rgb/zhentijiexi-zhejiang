// Guests keep their sheets here. For an account, only unsent changes are kept locally.
let database;
function openDB() {
  if (!database) database = new Promise((resolve, reject) => {
    const request = indexedDB.open('zhejiang-practice', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('sheets');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  return database;
}

async function local(key, value, removeToken) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('sheets', value || removeToken ? 'readwrite' : 'readonly');
    const store = tx.objectStore('sheets');
    const request = value ? store.put(value, key) : store.get(key);
    if (removeToken) request.onsuccess = () => {
      // An earlier request must never remove a newer draft.
      if (request.result?.token === removeToken) store.delete(key);
    };
    // Start committing before a pointer action can be followed by an immediate reload.
    if (value) tx.commit?.();
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
  });
}

const empty = () => ({answers:{}, strokes:[]});
export function sheetStore(year, unit, {apply, report}) {
  const path = '/practice/' + year + '/' + unit;
  const owner = Account.user?.id;
  const key = (owner || 'guest') + path;
  let disposed = false, pending, revision = 0, timer, running, conflict, loading = true;
  const valid = () => !disposed && Account.user?.id === owner;
  const status = (...args) => { if (valid()) report(...args); };

  async function backup(draft) {
    try {
      await local(key, draft);
      if (pending === draft && !owner) status('已保存到本机');
    } catch {
      if (pending === draft) status(owner ? '本机暂存失败，正在同步' : '本机保存失败，请检查存储空间', 'retry');
    }
  }
  function edit(sheet) {
    if (loading || !valid()) return;
    pending = {revision, token:Date.now() + '-' + Math.random(), sheet};
    void backup(pending);
    if (conflict) return;
    status('保存中…');
    if (owner) {
      clearTimeout(timer);
      timer = setTimeout(flush, 700);
    }
  }
  function flush() {
    clearTimeout(timer);
    if (!owner || !pending || conflict || !valid()) return;
    if (running) return running;
    running = send().finally(() => { running = null; });
    return running;
  }
  async function send() {
    const draft = pending;
    try {
      const saved = await Account.request(path, {method:'PUT',body:{...draft.sheet,revision:draft.revision}});
      revision = saved.revision;
      if (pending !== draft) {
        pending.revision = revision;
        await backup(pending);
        if (valid()) timer = setTimeout(flush, 350);
        return;
      }
      pending = null;
      await local(key, null, draft.token).catch(() => {});
      if (!pending) status('已保存到云端');
      return true;
    } catch (error) {
      if (!valid()) return false;
      if (error.code === 'SHEET_CHANGED') {
        conflict = true;
        status('其他设备已更新本节，请选择要保留的版本。', 'conflict');
      } else if (error.status === 401 || error.code === 'ACCOUNT_CHANGED') {
        void Account.refresh();
      } else {
        status('尚未同步。' + error.message, 'retry');
      }
      return false;
    }
  }
  async function load() {
    let draft, storageError = false;
    try {
      draft = await local(key);
    } catch {
      storageError = true;
    }
    if (!valid()) return;
    if (draft) {
      revision = draft.revision;
      pending = draft;
      loading = false;
      apply(draft.sheet);
      if (owner) { status('同步本机草稿…'); await flush(); }
      else status('已保存到本机');
    } else if (owner) {
      await refresh();
    } else {
      loading = false;
      apply(empty());
      if (storageError) status('本机存储不可用，本次作答无法保存。', 'warning');
      else if (Account.error) status('暂时无法确认账号，当前使用本机访客记录。', 'warning');
      else status('作答与笔迹保存在本机');
    }
  }
  async function refresh() {
    if (!owner || !valid() || conflict) return false;
    if (pending) return flush();
    const before = revision;
    try {
      const data = await Account.request(path);
      if (!valid() || pending || before !== revision) return;
      if (loading || revision !== data.revision) {
        revision = data.revision;
        loading = false;
        apply(data.sheet);
      }
      status('已保存到云端');
      return true;
    } catch (error) {
      if (!valid() || pending) return false;
      if (error.status === 401 || error.code === 'ACCOUNT_CHANGED') void Account.refresh();
      else status('暂时无法读取云端记录。' + error.message, 'retry');
      return false;
    }
  }
  async function resolveConflict(keepLocal) {
    if (!conflict || !valid()) return;
    const draft = pending;
    try {
      const remote = await Account.request(path);
      if (!valid() || !conflict || draft !== pending) return;
      if (!window.confirm(keepLocal ? '用本页作答和笔迹替换云端的本节记录？' : '放弃本机未同步的修改，载入云端作答和笔迹？')) return;
      conflict = false;
      revision = remote.revision;
      if (keepLocal) {
        edit(draft.sheet);
        void flush();
      } else {
        pending = null;
        apply(remote.sheet);
        status('已载入云端记录');
        await local(key, null, draft.token);
      }
    } catch (error) {
      status(error.message, conflict ? 'conflict' : 'retry');
    }
  }

  const onRefresh = e => { if (owner) e.detail.tasks.push(refresh()); };
  const onHide = () => { if (document.hidden) void flush(); };
  document.addEventListener('learning-refresh', onRefresh);
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('pagehide', flush);
  void load();
  return {
    edit, resolveConflict,
    retry() {
      if (owner) void refresh();
      else if (pending) void backup(pending);
    },
    destroy() {
      document.removeEventListener('learning-refresh', onRefresh);
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', flush);
      void flush();
      disposed = true;
    }
  };
}
