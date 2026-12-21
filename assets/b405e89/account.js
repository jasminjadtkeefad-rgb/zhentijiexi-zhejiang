'use strict';
// GitHub Pages serves the existing guest mode only. Never submit credentials to a static origin.
const Account = Object.freeze({
  user:null,
  error:'',
  open() { document.getElementById('account-dialog').showModal(); },
  async refresh() {},
  async request() { throw new Error('此版本仅支持本机保存。'); }
});
document.getElementById('account-open').addEventListener('click', Account.open);
