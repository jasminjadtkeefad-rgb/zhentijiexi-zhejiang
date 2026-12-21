'use strict';
document.querySelector('#legacy-wordbook-export').addEventListener('click', async () => {
  const status = document.querySelector('#legacy-wordbook-status');
  try {
    const prefix = localStorage.getItem('zhejiang-cloud-account') ? 'zhejiang-guest-' : 'zhejiang-';
    const backup = { schema:1, wordbook:JSON.parse(localStorage.getItem(prefix+'wordbook') || '[]'),
      settings:{ sidebar:localStorage.getItem(prefix+'sidebar'), pos:localStorage.getItem(prefix+'pos') } };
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
    status.textContent = '已导出单词本备份，请妥善保管。';
  } catch (error) {
    status.textContent = error.message || '暂时无法读取本机数据。';
  }
});
