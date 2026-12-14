import { $, t, saved, dayKey } from './shared.js';
import { initAppearance, setAppearance, changeAppearanceLanguage, trackFrame, chooseFont, fonts } from './appearance.js';
import { initialData, overview, selectDay, meter, setLedger, readLedger } from './overview.js';
import { learning, loadNotes } from './records.js';
import { account, login, readMail } from './account.js';
import { user, api, openSession, saveAppearance, watchSession, warning } from './session.js';
import { createHomepage } from './homepage.js';
import { listPosts } from './blog.js';
import { experiments, closeExperiments } from './experiment-page.js';

const tabs = [
  ['overview', '总览','Overview'],
  ['calendar','日历','Calendar'],
  ['learning','学习记录','Learning log'],
  ['research','科研','Research'],
  ['practice','练习','Practice'],
  ['customize','自定义','Customize'],
  ['account','我的账户','My account']
];
const customPages = [['palette','配色','Palettes'],['fonts','字体','Typography']];
const profile = ['profile','个人主页','Homepage'];
const pages = [...tabs, ...customPages, profile, ['experiments','实验监控','Experiments']];
const roman = ['i','ii','iii','iv','v','vi','vii'];
const frames = new Map();
let active, routeVersion = 0, lastQuiz = '#home', category;
let measured, notesReady, dataReady, homepage, researchModule;

function navigation() {
  document.documentElement.lang = t('zh-CN','en');
  $('skip').textContent = t('跳到正文','Skip to content');
  $('nav').innerHTML = tabs.map(([key,zh,en],i) => `
    <a class="nav__item" href="#/${key}" data-tab="${key}" data-view="${key}">
      <span class="nav__idx">${roman[i]}</span><span class="nav__label">${t(zh,en)}</span>
    </a>`).join('');
  $('homepage-link').dataset.tab = profile[0];
  $('homepage-link').textContent = t(profile[1],profile[2]);
  homepage?.links();
  $('customize-nav').setAttribute('aria-label', t('自定义','Customize'));
  $('customize-nav').innerHTML = customPages.map(([key,zh,en]) =>
    `<a href="#/${key}" data-tab="${key}" data-page="${key}">${t(zh,en)}</a>`).join('');
  for (const button of document.querySelectorAll('[data-lang]')) {
    button.setAttribute('aria-pressed', button.dataset.lang === QL.lang);
  }
}

// Frame documents keep their original scripts, forms and tab state alive.
function showFrame(name, src, title, onReady = () => {}) {
  $('heading').hidden = $('view').hidden = true;
  let frame = frames.get(name);
  if (frame && name === 'neurips' && frame.contentDocument?.URL !== new URL(src, document.baseURI).href) {
    frame.remove();
    frame = null;
  }
  if (!frame) {
    frame = document.createElement('iframe');
    frame.className = 'project';
    frame.name = name;
    frame.src = src;
    trackFrame(frame, name);
    frames.set(name, frame);
    $('workspace').append(frame);
  }
  frame.hidden = false;
  frame.title = title;
  const version = routeVersion;
  const init = () => {
    if (version === routeVersion) onReady(frame);
  };
  if (name === 'calendar' || name === 'quiz') {
    if (frame.contentWindow.omniReady) init();
    else frame.addEventListener('omni-ready', init, {once:true});
  } else if (frame.contentDocument?.URL === 'about:blank' || frame.contentDocument?.readyState !== 'complete') {
    frame.onload = init;
  } else init();
}

function projectMeter(frame) {
  const source = frame.contentDocument.querySelector('.spine__meter');
  if (!source) return;
  const update = () => $('meter').replaceChildren(...Array.from(source.children, el => el.cloneNode(true)));
  measured = new MutationObserver(update);
  measured.observe(source, { childList:true });
  update();
}

function openCalendar(parts) {
  const version = routeVersion;
  showFrame('calendar', 'apps/calendar/index.html', t('日历','Calendar'), async frame => {
    const win = frame.contentWindow, app = win.App;
    projectMeter(frame);
    // A hidden grid has zero geometry, so redraw on return unless editing.
    const dialog = win.document.querySelector('dialog[open]');
    if (dialog && !parts[1]) return;
    if (dialog) {
      if (dialog.dataset.changed && !window.confirm(t('放弃尚未保存的日程修改？', 'Discard your unsaved calendar changes?'))) {
        history.replaceState(null, '', '#/calendar');
        return;
      }
      // The ledger clears its edit ID on the previous sheet's asynchronous close.
      const closed = new Promise(resolve => dialog.addEventListener('close', resolve, {once:true}));
      dialog.close('cancel');
      await closed;
      if (routeVersion !== version) return;
    }
    const value = parts[2];
    if (!parts[1]) return app.render();
    const day = /^\d{4}-\d{2}-\d{2}$/.test(value) && !isNaN(Date.parse(value)) ? value : dayKey(new Date());
    if (parts[1] === 'day') app.goDay(day);
    else {
      const entry = parts[1] === 'edit' && win.Store.entry(value);
      app.state.anchor = win.U.date(entry?.day || day);
      app.go('calendar');
      if (parts[1] === 'new') app.newEntry({day});
      if (entry) app.editEntry(value);
    }
    history.replaceState(null, '', '#/calendar');
  });
}

function openQuiz(parts) {
  const library = active === 'palette';
  let desired = library ? '#palette' : lastQuiz;
  if (parts[1] === 'course') desired = '#home';
  if (['stats','quiz','wrong','home'].includes(parts[1])) desired = '#' + parts[1];
  showFrame('quiz', 'apps/quiz/index.html' + desired, library ? t('配色','Palettes') : 'Quiz Ledger', frame => {
    const win = frame.contentWindow;
    const quiz = win.QL;
    quiz.app.setLanguage(QL.lang);
    if (win.location.hash !== desired) win.location.replace(new URL(desired, win.location.href).href);
    if (!library) {
      lastQuiz = desired;
      projectMeter(frame);
      if (parts[1] === 'course' && Object.hasOwn(quiz.catalog.courses, parts[2])) {
        quiz.ui.selected = [parts[2]];
        quiz.store.setPref('selected',quiz.ui.selected);
        quiz.rerender();
      }
      if (parts[1]) history.replaceState(null,'','#/quiz');
    }
    win.onhashchange = () => {
      if (active !== 'quiz' && active !== 'palette') return;
      if (win.location.hash === '#palette') {
        if (active !== 'palette') location.hash = '#/palette';
      } else {
        lastQuiz = win.location.hash || '#home';
        if (active === 'palette') location.hash = '#/quiz';
      }
    };
  });
}

async function route() {
  const version = ++routeVersion;
  const parts = location.hash.replace(/^#\/?/, '').split('/').map(s => {
    try { return decodeURIComponent(s); } catch { return ''; }
  });
  // Keep existing links to individual tools and courses working.
  let page = parts[0];
  if (page === 'quiz') page = 'practice';
  if (page === 'customize') page = parts[1] === 'fonts' ? 'fonts' : 'palette';
  const tab = pages.find(row => row[0] === page) || tabs[0];
  active = tab[0] === 'practice' ? 'quiz' : tab[0];
  const custom = customPages.some(row => row[0] === active);
  closeExperiments();
  const section = custom ? 'customize' : active === 'profile' ? 'account' :
    active === 'experiments' ? 'research' : tab[0];
  $('customize-nav').hidden = !custom;
  for (const link of $('customize-nav').children) {
    if (link.dataset.tab === active) link.setAttribute('aria-current','page');
    else link.removeAttribute('aria-current');
  }
  measured?.disconnect();
  document.title = t(tab[1],tab[2]) + ' · Omni';
  for (const link of $('nav').children) {
    const on = link.dataset.tab === section;
    link.classList.toggle('is-on', on);
    if (on) {
      link.setAttribute('aria-current','page');
      link.scrollIntoView({block:'nearest',inline:'nearest'});
    } else link.removeAttribute('aria-current');
  }
  if (active !== 'research') researchModule?.leaveResearch();
  $('view').classList.remove('rs-view');
  $('archive-nav')?.remove();
  for (const frame of frames.values()) frame.hidden = true;
  $('view').replaceChildren();
  $('view').classList.remove('is-still');
  $('view').hidden = false;
  $('view').scrollTop = 0;
  $('heading').hidden = true;
  meter();

  if (active === 'account' || active === 'profile') {
    account(parts[1], active === 'profile' || !user);
    return homepage?.mount();
  }
  if (active === 'calendar') return openCalendar(parts);
  if (active === 'quiz' || active === 'palette') return openQuiz(parts);
  if (active === 'fonts') return fonts();
  if (active === 'experiments') return experiments(null, parts[1]);
  if (active === 'research') {
    researchModule = await import('./research/index.js');
    if (routeVersion !== version) return;
    await researchModule.research(parts);
    if (routeVersion !== version || !user) return;
    const ref = parts[1] === 'library' && parts[2] === 'project' ? parts[3] :
      ['paper','doc','note','notebook','ink'].includes(parts[1]) ? parts[2] : '';
    const anchor = document.createElement('a');
    anchor.href = '#/experiments' + (ref && ref !== 'new' ? '/' + encodeURIComponent(ref) : '');
    anchor.dataset.tab = 'experiments';
    anchor.textContent = ref && ref !== 'new' ? t('关联实验','Linked runs') : t('实验监控','Experiments');
    $('view').querySelector('.rs-subnav .spacer')?.before(anchor);
    return;
  }
  if (active === 'learning') {
    if (!parts[1]) parts[1] = category || (listPosts().length ? 'blog' : 'conference');
    category = parts[1];
    if (category !== 'blog') await notesReady;
    if (routeVersion === version) learning(parts, showFrame);
    return;
  }
  await Promise.all([dataReady,notesReady]);
  if (routeVersion !== version) return;
  meter();
  overview();
  readMail();
}

$('skip').onclick = e => { e.preventDefault(); $('workspace').focus(); };
function updateLanguage() {
  notesReady = loadNotes();
  navigation();
  route();
}

document.addEventListener('click', event => {
  const el = event.target.closest('button');
  if (!el || !active) return;
  if (el.id === 'refresh-mail') {
    el.disabled = true;
    readMail(true);
  }
  const data = el.dataset;
  if (data.to) location.hash = data.to;
  if (data.font) chooseFont(data.font);
  if (data.day || data.step) selectDay(el);
  if (data.lang) changeAppearanceLanguage(data.lang);
});

function refresh() {
  if (active !== 'calendar' && active !== 'quiz') meter();
  if (active === 'overview' && $('view').firstElementChild) overview(true);
}

addEventListener('omni:ledger-change', event => { setLedger(event.detail); refresh(); });
addEventListener('storage', event => {
  if (!active || user?.protected) return;
  if (event.key === 'study-ledger-v1') setLedger(saved(event.key));
  if (active === 'overview') refresh();
});
async function tick() {
  if (!document.hidden && active === 'overview') {
    readMail();
    await readLedger();
    refresh();
  }
}
document.addEventListener('visibilitychange', tick);
setInterval(tick, 60000);
async function start() {
  const session = await openSession();
  if (!session.staticMode && !user) {
    watchSession();
    return login();
  }
  if (user) {
    document.querySelector('.spine__sub').textContent = user.username;
    homepage = createHomepage({
      t, uid: () => user.id, route: '#/profile',
      read: () => api('homepage'),
      write: async (url, version) => (await api('homepage', 'PUT', {url, version})).version
    });
  }
  const initial = session.appearance || (user?.protected ? {} : null);
  let current = initAppearance(initial, next => {
    const redraw = current.lang !== next.lang;
    current = next;
    saveAppearance(next);
    if (redraw) updateLanguage();
  });
  if (!session.appearance) saveAppearance(current);
  watchSession(next => {
    const redraw = current.lang !== next.lang;
    current = setAppearance(next);
    if (redraw) updateLanguage();
  });
  dataReady = initialData();
  addEventListener('hashchange', route);
  updateLanguage();
}
start().catch(() => warning(t('本机账户载入失败，请检查服务后刷新。','Could not load your local account. Check the service and reload.')));
