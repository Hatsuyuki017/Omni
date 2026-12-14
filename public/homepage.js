import { validHomepageUrl } from './homepage-url.js';

// Keep the confirmed link in memory for this session only.
export function createHomepage({ t, uid, route, read, write }) {
  const accountId = uid();
  let record, reading, saving = false;
  const current = () => accountId && accountId === uid();
  const panel = () => document.getElementById('homepage-panel');

  function links() {
    const url = current() && record?.url;
    for (const link of document.querySelectorAll('[data-homepage-link]')) {
      link.setAttribute('href', url || route);
      if (url) {
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.title = t('在新标签页打开个人主页','Open homepage in a new tab');
      } else {
        for (const attr of ['target','rel','title']) link.removeAttribute(attr);
      }
    }
  }

  function render(message = '') {
    const host = panel();
    if (!host || !current()) return;
    if (!record) {
      host.innerHTML = `<p class="hint account-note" role="status">${t('正在读取主页链接…','Loading homepage…')}</p>`;
      return;
    }
    host.innerHTML = `<div class="panel__head">
      <h3 class="panel__title">${t('个人主页链接','Homepage link')}</h3>
      ${record.url ? `<a class="linkbtn" data-homepage-link>${t('打开主页','Open homepage')} ↗</a>` : ''}
      </div>
      <form id="homepage" class="account-form stack" novalidate autocomplete="off">
        <label class="account-field">${t('网址（选填）','URL (optional)')}
          <input type="url" name="url" placeholder="https://example.com" maxlength="2048"
            autocomplete="off" autocapitalize="none" spellcheck="false" dir="ltr" aria-describedby="homepage-note"></label>
        <p id="homepage-note" class="hint account-note">${t('链接仅自己可见。保存后，点击「个人主页」即可在新标签页打开。','Only you can see this link. Once saved, select Homepage to open it in a new tab.')}</p>
        <div class="row">
          <button type="submit" class="btn btn--solid">${t('保存链接','Save link')}</button>
          ${record.url ? `<button type="button" data-clear-homepage class="btn">${t('清除链接','Clear link')}</button>` : ''}
          <span class="account-note" role="status"></span>
        </div>
      </form>`;
    const form = host.querySelector('form');
    const input = form.querySelector('input');
    const status = form.querySelector('[role=status]');
    const {version} = record;
    input.value = record.url;
    status.textContent = message;
    const disable = flag => {
      for (const el of form.querySelectorAll('input,button')) el.disabled = flag;
    };
    disable(saving);
    input.oninput = () => {
      status.textContent = '';
      input.removeAttribute('aria-invalid');
    };
    form.onsubmit = event => {
      event.preventDefault();
      save(input.value.trim());
    };
    const clear = form.querySelector('[data-clear-homepage]');
    if (clear) clear.onclick = () => save('');
    async function save(url) {
      if (saving || !current() || !form.isConnected) return;
      if (!validHomepageUrl(url)) {
        status.textContent = t('请输入以 https:// 或 http:// 开头且不含用户名或密码的完整网址。','Enter a full https:// or http:// URL without a username or password.');
        input.setAttribute('aria-invalid','true');
        input.focus();
        return;
      }
      saving = true;
      disable(true);
      status.textContent = t('保存中…','Saving…');
      let failure;
      try {
        const nextVersion = await write(url, version);
        if (!current()) return;
        record = {url, version:nextVersion};
      } catch (error) {
        failure = error.message === 'conflict'
          ? t('其他窗口已更新链接，请刷新后重试。','The link changed in another window. Reload and try again.')
          : t('链接未保存，请检查网址和网络连接后重试。','Could not save the link. Check the URL and connection and try again.');
      } finally {
        saving = false;
        disable(false);
      }
      if (!current()) return;
      if (failure && form.isConnected) {
        status.textContent = failure;
        return;
      }
      // Navigation during the write may have mounted a different copy of the form.
      render(failure || (url ? t('已保存','Saved') : t('已清除','Cleared')));
      links();
    }
  }

  async function refresh() {
    if (!current() || reading || saving) return;
    reading = true;
    try {
      const next = await read();
      if (!current() || saving || (record && record.version >= next.version)) return;
      if (!validHomepageUrl(next.url) || !Number.isSafeInteger(next.version)) throw Error();
      const input = panel()?.querySelector('input');
      const editing = input && input.value !== record?.url;
      record = next;
      // Leave a draft and its original version intact, but update the navigation.
      if (!editing) render();
      links();
    } catch {
      const host = panel();
      if (current() && host && !record) {
        host.innerHTML = `<div class="row"><span role="alert">${t('无法读取主页链接。','Could not load your homepage.')}</span>
          <button class="btn" type="button">${t('重试','Retry')}</button></div>`;
        host.querySelector('button').onclick = mount;
      }
    } finally { reading = false; }
  }

  function mount() {
    render();
    links();
    refresh();
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refresh();
  });
  refresh();
  return { links, mount };
}
