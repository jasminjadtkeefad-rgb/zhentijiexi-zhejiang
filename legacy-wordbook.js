'use strict';
document.querySelector('#legacy-wordbook-export').addEventListener('click', () => {
  const status = document.querySelector('#legacy-wordbook-status');
  try {
    const saved = localStorage.getItem('zhejiang-wordbook');
    const words = JSON.parse(saved ?? '[]');
    if (!Array.isArray(words)) throw new Error('Invalid wordbook');
    if (!words.length) {
      status.textContent = '此网站在当前浏览器中没有旧单词记录。';
      return;
    }
    const url = URL.createObjectURL(new Blob([saved], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'zhejiang-wordbook.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    status.textContent = '已下载备份。请妥善保管并在新网站导入。';
  } catch {
    status.textContent = '暂时无法读取本机单词，请检查浏览器站点存储设置。';
  }
});
