// Study Ledger's existing native interface lets the calendar keep its schema
// and synchronous Store API while the local server handles durable writes.
(() => {
  'use strict';
  if (window.LedgerNative) return;

  const key = 'study-ledger-v1';
  const endpoint = new URL('api/ledger', document.currentScript.src);
  const local = ['127.0.0.1', 'localhost'].includes(endpoint.hostname);
  const user = parent.omniUser;
  const headers = user ? { 'X-Omni-User': user.id } : {};
  const bridge = window.LedgerNative = { initialData: cached(), save };
  let tag = null;
  let pending = null;
  let writing = false;
  let conflict = false;
  let reading = false;
  let warning;

  function cached() {
    try { return user?.protected ? null : localStorage.getItem(key); }
    catch { return null; }
  }

  function publish(text) {
    bridge.initialData = text;
    try {
      if (!user?.protected) {
        if (text) localStorage.setItem(key, text);
        else localStorage.removeItem(key);
      } else if (!tag) throw Error();
    } catch (error) {
      // In static mode the browser is the only copy. Let Store show its error.
      if (!tag) throw error;
    }
    if (parent !== window) {
      try {
        parent.dispatchEvent(new parent.CustomEvent('omni:ledger-change', {
          detail: JSON.parse(text)
        }));
      } catch { /* No cross-origin communication. */ }
    }
  }

  function warn(zh, en, retry) {
    let lang = window.Store?.data?.settings?.lang;
    if (!lang) {
      try { lang = JSON.parse(cached())?.settings?.lang || localStorage.getItem('omni.lang'); }
      catch { /* Use the default language when storage is unavailable. */ }
    }
    const english = lang === 'en';
    warning?.remove();
    warning = document.createElement('div');
    warning.setAttribute('role', 'alert');
    warning.style.cssText = 'position:fixed;z-index:1000;bottom:16px;left:16px;right:16px;' +
      'margin:auto;width:fit-content;padding:12px 16px;background:#752f20;color:white;' +
      'border-radius:10px;font:14px/1.6 system-ui;box-shadow:0 4px 16px #0002';
    warning.textContent = english ? en : zh;
    if (retry) {
      const button = document.createElement('button');
      button.textContent = english ? 'Retry' : '重试';
      button.style.cssText = 'color:inherit;text-decoration:underline;margin-left:12px;cursor:pointer';
      button.onclick = retry;
      warning.append(button);
    }
    document.body.append(warning);
  }

  async function start() {
    if (!local) return;
    try {
      const response = await fetch(endpoint, { cache: 'no-store', headers });
      if (response.status === 404 || response.headers.get('Content-Type')?.startsWith('text/html')) return;
      if (!response.ok || !response.headers.has('ETag')) throw Error();
      const text = await response.text();
      tag = response.headers.get('ETag');
      // A first launch may already have a browser-only copy. Keep it available
      // for the first edit, without creating a data file on a read.
      if (text !== 'null') publish(text);
    } catch {
      if (user?.protected) return warn('无法读取本机日历，请刷新后再编辑。',
        'Could not load your calendar. Reload before editing.');
      warn('无法读取 Mac 日历。当前仅在浏览器保存，请导出更改后刷新。',
        'Cannot read the Mac calendar. Changes are saved in this browser only. Export them before refreshing.');
    }
  }

  function save(text) {
    if (!tag) return publish(text);
    bridge.initialData = pending = text;
    // One editor action can issue several saves, e.g. a midnight split.
    queueMicrotask(flush);
  }

  async function flush() {
    if (writing || conflict || !pending) return;
    writing = true;
    try {
      while (pending) {
        const body = pending;
        const response = await fetch(endpoint, {
          method: 'PUT',
          headers: { ...headers, 'Content-Type': 'application/json', 'If-Match': tag },
          body,
          keepalive: new Blob([body]).size < 60000
        });
        if (response.status === 412) {
          conflict = true;
          warn('另一处已更新日历，本页更改未保存。请先在设置中导出，再刷新查看最新版本。',
            'The calendar changed elsewhere. Your changes were not saved. Export them in Settings before refreshing.');
          return;
        }
        if (!response.ok || !response.headers.has('ETag')) throw Error();
        tag = response.headers.get('ETag');
        warning?.remove();
        if (pending === body) {
          pending = null;
          publish(body);
        }
      }
    } catch {
      warn('尚未保存到 Mac。可以重试，或在设置中导出备份。',
        'Changes were not saved on your Mac. Retry or export a backup in Settings.', flush);
    } finally {
      writing = false;
    }
  }

  function busy() {
    return pending || !window.Store?.data || document.querySelector('dialog[open]');
  }

  async function refresh() {
    if (busy() || reading) return;
    reading = true;
    try {
      const previous = tag;
      let text;
      if (tag) {
        const response = await fetch(endpoint, {
          cache: 'no-store', headers: { ...headers, 'If-None-Match': previous }
        });
        if (!response.ok || !response.headers.has('ETag')) return;
        text = await response.text();
        if (busy() || tag !== previous) return;
        tag = response.headers.get('ETag');
        if (text === 'null') text = null;
        publish(text);
      } else {
        text = cached();
        if (!text || text === bridge.initialData) return;
        bridge.initialData = text;
      }
      const lang = Store.settings.lang;
      Store.load();
      if (lang !== Store.settings.lang) return location.reload();
      Fonts.apply(lang, Store.settings.fonts[lang]);
      Theme.init();
      App.render();
    } catch {
      // A transient read failure leaves the current view and ETag intact.
      // A later write still requires the disk version we last observed.
    } finally {
      reading = false;
    }
  }

  bridge.ready = start();
  window.addEventListener('beforeunload', event => {
    if (pending) { event.preventDefault(); event.returnValue = true; }
  });
  window.addEventListener('storage', event => {
    if (event.key === key) refresh();
  });
  window.addEventListener('focus', refresh);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refresh();
  });
  setInterval(() => { if (tag && !document.hidden) refresh(); }, 30000);
})();
