'use strict';
const Learning = (() => {
  const ownerKey = 'zhejiang-cloud-account';
  const valid = { sidebar: ['expanded','collapsed'], pos: ['on','off'] };
  const defaults = { sidebar: 'expanded', pos: 'off' };
  function guestKey(name) {
    return (localStorage.getItem(ownerKey) ? 'zhejiang-guest-' : 'zhejiang-') + name;
  }
  function source(user) {
    const owner = localStorage.getItem(ownerKey);
    if (owner && user?.legacyId && user.legacyId !== owner) {
      const saved = JSON.parse(localStorage.getItem('zhejiang-local-backup:' + user.legacyId) || 'null');
      return saved ?? { wordbook: [], settings: {} };
    }
    const prefix = owner && !user?.legacyId ? 'zhejiang-guest-' : 'zhejiang-';
    return {
      wordbook: JSON.parse(localStorage.getItem(prefix + 'wordbook') || '[]'),
      settings: { sidebar: localStorage.getItem(prefix + 'sidebar'), pos: localStorage.getItem(prefix + 'pos') }
    };
  }
  function localSettings(user) {
    try { return source(user).settings || {}; } catch { return {}; }
  }
  const pendingKey = (id, key) => 'zhejiang-pending-setting:' + id + ':' + key;
  function context(user) {
    const pending = new Map();
    if (user) {
      try {
        for (const key of Object.keys(valid)) {
          const value = localStorage.getItem(pendingKey(user.id, key));
          if (valid[key].includes(value)) pending.set(key, value);
        }
      } catch {}
    }
    return { user, values: Object.fromEntries(pending), pending, running: null };
  }
  let current = context(Account.user);
  const status = document.querySelector('#settings-status');
  function render() {
    document.dispatchEvent(new CustomEvent('settings-render', { detail: values() }));
  }
  function values() {
    const prefs = current.user ? current.values : localSettings(null);
    return { sidebar: prefs.sidebar || defaults.sidebar, pos: prefs.pos || defaults.pos };
  }
  async function importMissing(userId, prefs) {
    for (const key of Object.keys(valid)) {
      if (!valid[key].includes(prefs?.[key])) continue;
      if (Account.user?.id !== userId) throw new Error('登录账号已变更。');
      await Account.request('/settings', { method:'PATCH', body:{ key, value:prefs[key], ifUnset:true } });
    }
  }
  async function synchronize(state) {
    const userId = state.user.id;
    let remote = await Account.request('/settings');
    if (state !== current) return;
    const local = localSettings(state.user);
    for (const key of Object.keys(valid)) {
      if (!remote[key] && valid[key].includes(local[key]) && !state.pending.has(key)) {
        remote = await Account.request('/settings', {method:'PATCH', body:{key, value:local[key], ifUnset:true}});
        if (state !== current) return;
      }
    }
    while (state.pending.size) {
      const [key, value] = state.pending.entries().next().value;
      remote = await Account.request('/settings', {method:'PATCH', body:{key, value}});
      if (state !== current || Account.user?.id !== userId) return;
      if (state.pending.get(key) === value) {
        state.pending.delete(key);
        try {
          const keyOnDevice = pendingKey(userId, key);
          if (localStorage.getItem(keyOnDevice) === value) localStorage.removeItem(keyOnDevice);
        } catch {}
      }
    }
    state.values = remote;
    status.textContent = '';
    render();
    return true;
  }
  function refresh() {
    const state = current;
    if (!state.user || state.running) return state.running;
    state.running = synchronize(state).catch(error => {
      if (state !== current) return;
      status.textContent = '学习设置同步失败。' + error.message;
      if (error.status === 401 || error.code === 'ACCOUNT_CHANGED') void Account.refresh();
      return false;
    }).finally(() => { state.running = null; });
    return state.running;
  }
  function set(key, value) {
    if (Account.user === undefined) {
      status.textContent = Account.error || '正在确认登录状态，请稍后重试。';
      render();
      return;
    }
    if (!current.user) {
      try { localStorage.setItem(guestKey(key), value); }
      catch { status.textContent = '无法保存本机学习设置。'; }
      return;
    }
    current.values = { ...current.values, [key]:value };
    current.pending.set(key, value);
    try { localStorage.setItem(pendingKey(current.user.id, key), value); } catch {}
    void refresh();
  }
  document.addEventListener('account-change', () => {
    if (current.user?.id === Account.user?.id && current.user === Account.user) return;
    if (current.user?.id !== Account.user?.id || !current.user) {
      current = context(Account.user);
      status.textContent = '';
      render();
      void refresh();
    }
  });
  document.addEventListener('learning-refresh', event => event.detail.tasks.push(refresh()));
  if (current.user) void refresh();
  return { source, guestKey, values, set, refresh, importMissing };
})();
