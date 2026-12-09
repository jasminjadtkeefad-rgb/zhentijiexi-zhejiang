'use strict';
document.querySelector('#legacy-wordbook-export').addEventListener('click', async () => {
  const status = document.querySelector('#legacy-wordbook-status');
  try {
    const owner = localStorage.getItem('zhejiang-cloud-account');
    let backup;
    if (owner) {
      const response = await fetch('/api/auth/me', { credentials:'same-origin', cache:'no-store' });
      if (!response.ok) throw new Error('请先在旧站登录原账号，再导出该账号的学习数据。');
      const {user} = await response.json();
      const id = user?.legacyId || user?.id;
      if (!id) throw new Error('请先在旧站登录原账号。');
      if (id !== owner) {
        backup = JSON.parse(localStorage.getItem('zhejiang-local-backup:' + id) || 'null');
        if (!backup || !Array.isArray(backup.wordbook)) throw new Error('此浏览器没有当前账号的有效旧备份。');
      }
      backup = { ...backup, ownerId:id };
    }
    if (!backup?.wordbook) {
      backup = {
        ...backup, schema:1, wordbook:JSON.parse(localStorage.getItem('zhejiang-wordbook') || '[]'),
        settings:{ sidebar:localStorage.getItem('zhejiang-sidebar'), pos:localStorage.getItem('zhejiang-pos') }
      };
    }
    if (!Array.isArray(backup.wordbook)) throw new Error('备份格式无效。');
    if (!backup.wordbook.length && !backup.settings?.pos && !backup.settings?.sidebar) {
      status.textContent = '此浏览器没有可导出的学习数据。';
      return;
    }
    const url = URL.createObjectURL(new Blob([JSON.stringify(backup)], {type:'application/json'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'zhejiang-wordbook.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    status.textContent = '备份已导出，可在新站登录后导入。';
  } catch (error) {
    status.textContent = error.message || '暂时无法读取本机数据。';
  }
});
