import { $, h, t, heading } from './shared.js';
import { user, api, flushChanges, reloadSession, warning } from './session.js';

const messages = {
  bad_credentials: ['用户名或密码不正确。','Incorrect username or password.'],
  invalid_password: ['密码需要 12 到 256 个字符。','Use 12–256 characters for your password.'],
  mismatch: ['两次输入的密码不一致。','Passwords do not match.'],
  invalid_username: ['用户名可用 2 到 40 个英文字母、数字、点、下划线或短横线。','Use 2–40 letters, numbers, dots, underscores or hyphens.'],
  username_taken: ['该用户名已被使用。','This username is taken.'],
  too_many_attempts: ['登录尝试过多，请一分钟后重试。','Too many attempts. Try again in a minute.'],
  invalid_client_id: ['请输入有效的 Microsoft 应用程序 ID。','Enter a valid Microsoft application ID.'],
  invalid_state: ['授权请求已失效，请重新连接。','This authorization has expired. Please reconnect.'],
  access_denied: ['未完成授权，请检查 Microsoft 权限。','Access denied. Check your Microsoft permissions.'],
  reauthorize: ['授权已过期，请重新连接。','Authorization expired. Please reconnect.'],
  outlook_unavailable: ['暂时无法更新 Outlook，请稍后重试。','Outlook could not update. Try again later.'],
  callback_host: ['请从 http://127.0.0.1:4173/ 发起连接。','Start the connection at http://127.0.0.1:4173/.'],
  connected: ['Outlook 已授权。','Outlook authorized.'],
  signed_out: ['请登录后再连接 Outlook。','Sign in to connect Outlook.']
};

function message(code) {
  return Object.hasOwn(messages,code) ? t(...messages[code]) :
    t('操作未完成，请检查本机服务后重试。','Could not complete this action. Check the local service and retry.');
}

function input(name, label, type = 'password', autocomplete = 'new-password') {
  return `<label>${label}<input name="${name}" type="${type}" autocomplete="${autocomplete}"
    ${autocomplete === 'new-password' ? 'minlength="12"' : ''} maxlength="${type === 'text' ? '40' : '256'}" required></label>`;
}

const username = () => input('username',t('用户名','Username'),'text','username');
const newPassword = () => input('password',t('新密码 · 至少 12 个字符','New password · at least 12 characters')) +
  input('confirm',t('确认密码','Confirm password'));
const submit = label => `<div class="row"><button type="submit" class="btn btn--solid">${label}</button>
  <span role="status"></span></div>`;

function handle(id, action) {
  const form = $(id);
  if (!form) return;
  form.onsubmit = async event => {
    event.preventDefault();
    const button = form.querySelector('[type=submit]');
    const status = form.querySelector('[role=status]');
    const values = Object.fromEntries(new FormData(form));
    button.disabled = true;
    status.textContent = '';
    try {
      if ('confirm' in values && values.password !== values.confirm) throw Error('mismatch');
      delete values.confirm;
      status.textContent = await action(values) || '';
      form.reset();
    } catch (error) {
      status.textContent = message(error.message);
    } finally { button.disabled = false; }
  };
}

const cloudEntry = () => `<a class="btn" href="https://hatsuyuki-backend.onrender.com/omni/#account" target="_blank" rel="noopener noreferrer">${t('使用 Quiz Ledger 账号进入云端 Omni','Open cloud Omni with Quiz Ledger')} ↗</a>`;

export function login() {
  document.title = t('登录','Sign in') + ' · Omni';
  $('heading').hidden = true;
  document.querySelector('.spine').hidden = true;
  document.body.classList.add('locked');
  $('view').innerHTML = `<form class="panel account-form" id="login">
    <header class="panel__head"><h1>Omni</h1><span class="panel__note">${t('本机账户','Local account')}</span></header>
    ${cloudEntry()}
    ${username()}${input('password',t('密码','Password'),'password','current-password')}
    ${submit(t('登录','Sign in'))}</form>`;
  handle('login',async data => {
    await api('login','POST',data);
    reloadSession();
  });
}

let mail, reading;
const stamp = value => value ? new Date(value).toLocaleString(t('zh-CN','en-AU'), {
  month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false
}) : '';

function mailStatus() {
  if (!mail) return t('正在读取…','Loading…');
  const label = mail.connected ? t('Outlook 已连接','Connected to Outlook') :
    mail.source === 'snapshot' ? t('Outlook 本机摘要','Outlook snapshot') : t('未连接','Not connected');
  return [label, stamp(mail.updatedAt), mail.error && message(mail.error)].filter(Boolean).map(h).join(' · ');
}

function mailEntry(item) {
  const url = /^https:\/\/outlook\.(live\.com|office\.com|office365\.com|cloud\.microsoft)\//i.test(item.webLink)
    ? item.webLink : null;
  const title = url ? `<a target="_blank" rel="noopener noreferrer" href="${h(url)}">${h(item.subject)} ↗</a>` : h(item.subject);
  return `<article class="mail-entry">
    <div class="mail-meta"><span>${h(item.sender || 'Outlook')}</span>
      <time datetime="${h(item.receivedDateTime)}">${stamp(item.receivedDateTime)}</time></div>
    <div><h4>${title}</h4><p>${h(item.summary || item.reason)}</p></div></article>`;
}

export function mailPanel() {
  if (!user) return '';
  const enabled = user.protected;
  const items = mail?.items || [];
  const label = !enabled ? t('设置密码','Set password') : mail?.connected ? t('管理邮箱','Manage') : t('连接 Outlook','Connect Outlook');
  return `<section class="panel" id="mail-panel">
    <div class="panel__head"><h3 class="panel__title">${t('重要邮件','Important mail')}</h3>
      <div class="record-links">
        ${mail?.connected ? `<button class="linkbtn" id="refresh-mail">${t('刷新','Refresh')}</button>` : ''}
        <a href="#/account" class="linkbtn">${label} →</a></div>
    </div>
    ${!enabled ? `<p class="hint">${t('设置本机账户密码后即可查看个人邮件摘要。','Set a local account password to view your private mail summaries.')}</p>` :
      `<div class="panel__note">${mailStatus()}</div>
      ${items.slice(0,4).map(mailEntry).join('')}
      ${items.length > 4 ? `<details><summary>${t('更多邮件','More messages')} · ${items.length - 4}</summary>${items.slice(4).map(mailEntry).join('')}</details>` : ''}
      ${mail && !items.length && !mail.error ? `<p class="hint">${mail.connected ?
        t('近期没有筛选出需要处理的邮件。','No recent messages matched your priorities.') :
        t('连接后可查看标记、截止日期和待回复邮件。','Connect to see flagged messages, deadlines and requests for a reply.')}</p>` : ''}`}
    </section>`;
}

export async function readMail(refresh = false) {
  if (!user?.protected || reading) return reading;
  reading = (async () => {
    try {
      mail = refresh ? await api('mail/refresh','POST',{}) : await api('mail');
    } catch (error) { mail = {...mail,error:error.message}; }
    finally { reading = null; }
    if ($('mail-panel')) $('mail-panel').outerHTML = mailPanel();
  })();
  return reading;
}

function mailbox() {
  const slot = $('mailbox');
  if (!slot) return;
  slot.innerHTML = `<header class="panel__head"><h3 class="panel__title">Outlook</h3>
    <span class="panel__note">${mailStatus()}</span></header>
    ${mail?.connected ? `<p class="hint">${t('总览打开时，每 15 分钟检查一次收件箱。可点击邮件标题阅读原信。','Overview checks your inbox every 15 minutes while open. Select a subject to read the original.')}</p>` :
     `<form class="account-form" id="connect">
        <p class="hint">${mail?.source === 'snapshot' ? t('当前摘要保存在本机，尚未自动更新。','The saved summaries do not update automatically.') : ''}
          ${t('使用 Microsoft 只读授权，按标记、重要性、截止日期和回复请求筛选邮件。','Grant read-only access to find flags, important messages, deadlines and reply requests.')}</p>
        ${!mail?.configured ? `<details><summary>${t('如何获取应用程序 ID','How to get an application ID')}</summary>
          <p class="hint">${t('在','In')} <a class="linkbtn" href="https://entra.microsoft.com/" target="_blank" rel="noopener">Microsoft Entra ↗</a>
          ${t('注册支持个人账户的公共客户端，添加 Microsoft Graph 委托权限 Mail.Read。将以下地址加入清单的 publicClient.redirectUris，然后复制应用程序 ID。','register a public client supporting personal accounts. Add delegated Mail.Read, include this URI in publicClient.redirectUris and copy the application ID.')}</p>
          <code>http://127.0.0.1:4173/api/mail/callback</code></details>
          ${input('clientId',t('Microsoft 应用程序（客户端）ID','Microsoft application (client) ID'),'text','off')}` : ''}
        ${submit(t('连接 Outlook','Connect Outlook'))}
      </form>`}
    <div class="row">
      <a href="#/overview" class="linkbtn">${t('查看总览','Overview')} →</a>
      ${mail?.source && mail.source !== 'none' ? `<button class="linkbtn" id="disconnect">${mail.source === 'snapshot' ?
        t('移除本机摘要','Remove snapshot') : t('断开连接','Disconnect')}</button>` : ''}</div>`;
  handle('connect',async data => {
    await flushChanges();
    const result = await api('mail/connect','POST',data);
    location.assign(result.url);
  });
  if ($('disconnect')) $('disconnect').onclick = async () => {
    if (!confirm(t('移除此账户的本机邮件摘要和授权？邮箱中的原信会保留。','Remove the local summaries and connection? Your original messages will stay in Outlook.'))) return;
    try {
      mail = await api('mail/disconnect','POST',{});
      mailbox();
    } catch (error) { warning(message(error.message)); }
  };
}

export function account(result, profileOnly = false) {
  const homepage = '<section class="panel" id="homepage-panel"></section>';
  if (profileOnly) {
    heading(t('个人主页','Homepage'), user?.username);
    $('view').innerHTML = `<div class="pad stack account">${user ? homepage : `<section class="panel stack">
      <p class="hint">${t('静态预览不保存主页链接。请登录云端 Omni 或启动本机服务。','Sign in to cloud Omni or start the local service to set your homepage.')}</p>
      <div class="row">${cloudEntry()}</div></section>`}</div>`;
    return;
  }
  const locked = user.protected;
  const action = locked ? t('修改密码','Change password') : t('设置密码','Set password');
  heading(t('账户','Account'), user.username + ' · ' + (user.owner ? t('所有者','Owner') : t('成员','Member')),
    locked ? `<button class="btn" id="logout">${t('退出登录','Sign out')}</button>` : '');
  $('view').innerHTML = `<div class="pad stack account">
    <div class="row">${cloudEntry()}<span class="panel__note">${t('本机记录不会自动上传。','Local records are not uploaded automatically.')}</span></div>
    ${result ? `<p role="status">${message(result)}</p>` : ''}
    ${homepage}
    ${locked ? `<section class="panel" id="mailbox"><h3 class="panel__title">Outlook</h3><p class="hint">${t('读取中…','Loading…')}</p></section>` : ''}
    <section class="panel">
      <header class="panel__head"><h3 class="panel__title">${action}</h3><span class="panel__note">${t('本机账户','Local account')}</span></header>
      <form class="account-form" id="password">
        ${locked ? input('current',t('当前密码','Current password'),'password','current-password') :
          `<p class="hint">${t('目前本机浏览器可直接进入 Omni。设置密码后，使用 jzshang 登录即可查看 Outlook 摘要、连接邮箱和添加其他账户。','Omni currently opens on this Mac without sign-in. Set a password for jzshang to unlock mail summaries, connect Outlook and add accounts.')}</p>`}
        ${newPassword()}${submit(action)}
      </form>
    </section>
    ${user.owner && locked ? `<section class="panel">
      <header class="panel__head"><h3 class="panel__title">${t('添加账户','Add an account')}</h3></header>
      <form class="account-form" id="member"><p class="hint">${t('成员有独立的日历、刷题记录、Blog、邮箱和外观。桌面小组件只跟随所有者。','Members have separate calendars, practice, posts, mail and preferences. The desktop widget follows the owner.')}</p>
      ${username()}${newPassword()}${submit(t('添加账户','Create account'))}</form>
    </section>` : ''}
    </div>`;
  if (locked) {
    readMail().then(mailbox);
    $('logout').onclick = async () => {
      try {
        await flushChanges();
        await api('logout','POST',{});
        reloadSession('#/overview');
      } catch (error) { warning(message(error.message)); }
    };
  }
  handle('password',async data => {
    await flushChanges();
    await api('password','POST',data);
    reloadSession(locked ? '#/account' : '#/overview');
  });
  handle('member',async data => {
    await api('members','POST',data);
    return t('已添加账户','Added account') + ' · ' + data.username;
  });
}
