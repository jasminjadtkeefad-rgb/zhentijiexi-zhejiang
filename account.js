'use strict';
const Account = (() => {
  const dialog = document.querySelector('#account-dialog');
  const form = document.querySelector('#account-form');
  const profile = document.querySelector('#account-profile');
  const status = document.querySelector('#account-status');
  const opener = document.querySelector('#account-open');
  const mode = document.querySelector('#account-mode');
  const submit = document.querySelector('#account-submit');
  const logout = document.querySelector('#account-logout');
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('zhejiang-session') : null;
  let registering = false;
  let user;
  let sessionError = '';
  let busy = false;
  let revision = 0;

  async function request(path, { method = 'GET', body } = {}) {
    let response;
    try {
      const headers = new Headers();
      if (body !== undefined) headers.set('Content-Type', 'application/json');
      if (method !== 'GET') headers.set('X-Zhejiang-Request', '1');
      if (user && (path.startsWith('/wordbook') || path.startsWith('/practice/') || path === '/word-marks' || path === '/settings' || path === '/auth/logout')) headers.set('X-Wordbook-Account', user.id);
      response = await fetch('/api' + path, {
        method, credentials: 'same-origin',
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(15000)
      });
    } catch {
      throw new Error('无法连接服务器，请检查网络后重试。');
    }
    if (response.status === 204) return;
    const json = await response.json().catch(() => null);
    if (!response.ok || !json) {
      const error = new Error(json?.error?.message || '服务暂时不可用，请稍后重试。');
      error.status = response.status;
      error.code = json?.error?.code;
      throw error;
    }
    return json;
  }

  function render() {
    const title = registering ? '注册' : '登录';
    document.querySelector('#account-title').textContent = user ? '我的账号' : title;
    document.querySelector('#account-username').textContent = user?.username ?? '';
    opener.textContent = user?.username ?? '登录 / 注册';
    form.hidden = Boolean(user);
    profile.hidden = !user;
    submit.textContent = title;
    mode.textContent = registering ? '已有账号，去登录' : '注册新账号';
    document.querySelector('#account-confirm-row').hidden = !registering;
    form.elements.confirmation.required = registering;
    form.elements.password.minLength = registering ? 8 : 1;
    if (registering) form.elements.username.setAttribute('pattern', '[A-Za-z0-9_\\-]{3,32}');
    else form.elements.username.removeAttribute('pattern');
    form.elements.password.autocomplete = registering ? 'new-password' : 'current-password';
    for (const control of form.elements) control.disabled = busy;
    logout.disabled = busy;
  }

  function setUser(next, login = false, errorMessage = '') {
    const changed = next?.id !== user?.id || user === undefined || Boolean(sessionError);
    sessionError = errorMessage;
    user = next;
    render();
    if (changed || errorMessage) document.dispatchEvent(new CustomEvent('account-change', { detail: { login } }));
  }

  async function refresh() {
    const stamp = ++revision;
    try {
      const data = await request('/auth/me');
      if (stamp === revision) setUser(data.user);
    } catch (error) {
      if (stamp !== revision) return;
      if (error.status === 401 || error.status === 404) setUser(null);
      else setUser(undefined, false, error.message);
    }
  }

  function open() {
    status.textContent = sessionError;
    if (!dialog.open) dialog.showModal();
    if (!busy) void refresh();
  }

  opener.addEventListener('click', open);
  document.querySelector('#account-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { form.elements.password.value = ''; form.elements.confirmation.value = ''; });
  mode.addEventListener('click', () => {
    registering = !registering;
    form.elements.password.value = '';
    status.textContent = '';
    render();
    form.elements.username.focus();
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    const body = { username:form.elements.username.value, password:form.elements.password.value };
    if (registering && form.elements.confirmation.value !== body.password) {
      status.textContent = '两次输入的密码不一致。';
      return;
    }
    ++revision;
    busy = true;
    status.textContent = '';
    render();
    try {
      const data = await request(registering ? '/auth/register' : '/auth/login', {
        method: 'POST', body
      });
      form.reset();
      dialog.close();
      setUser(data.user, true);
      channel?.postMessage('changed');
    } catch (error) {
      status.textContent = error.message;
    } finally {
      busy = false;
      render();
    }
  });
  logout.addEventListener('click', async () => {
    ++revision;
    busy = true;
    status.textContent = '';
    render();
    try {
      await request('/auth/logout', { method: 'POST' });
      setUser(null);
      channel?.postMessage('changed');
      dialog.close();
    } catch (error) {
      status.textContent = error.message;
      if (error.code === 'ACCOUNT_CHANGED') void refresh();
    } finally {
      busy = false;
      render();
    }
  });
  async function sync(event) {
    if (busy) return;
    await refresh();
    if (!user || sessionError) {
      if (event?.type==='click') status.textContent=sessionError || '请先登录。';
      return;
    }
    const tasks=[];
    document.dispatchEvent(new CustomEvent('learning-refresh',{detail:{tasks}}));
    const results=await Promise.all(tasks);
    if (event?.type==='click') status.textContent=results.every(Boolean)?'单词本、单词标记和学习设置已同步。':'请检查网络后重试同步。';
  }
  if (channel) channel.onmessage = () => {
    ++revision;
    setUser(undefined);
    void sync();
  };
  document.querySelector('#account-sync').addEventListener('click', sync);
  window.addEventListener('focus', sync);
  window.addEventListener('online', sync);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void sync(); });
  void refresh();
  return { request, open, refresh, get user() { return user; }, get error() { return sessionError; } };
})();
