import { $, saved, t, h, heading } from './shared.js';

// Only the shell owns these choices. In particular a calendar reload must not
// replace them with the theme saved inside an imported Study Ledger file.
const paletteById = new Map(QL.PALETTES.map(p => [p.id, p]));
const frames = new Map();
const documents = new WeakMap();
let prefs, changed, palette, font;
const script = () => t('zh-Hans', 'en');

function normalize(value) {
  return {
    palette: paletteById.has(value?.palette) ? value.palette : 'warm',
    fonts: {
      'zh-Hans': Fonts.plan('zh-Hans', value?.fonts?.['zh-Hans']).id,
      en: Fonts.plan('en', value?.fonts?.en).id
    },
    lang: value?.lang === 'en' ? 'en' : 'zh'
  };
}

export function initAppearance(initial, onChange) {
  changed = onChange;
  if (!initial && (!window.omniUser || window.omniUser.owner)) {
    let lang;
    try { lang = localStorage.getItem('omni.lang'); } catch { /* Browser storage is optional. */ }
    initial = { lang, palette: saved('quiz-ledger.prefs.v1', {}).palette, fonts: saved('omni.fonts') };
  }
  return setAppearance(initial);
}

export function setAppearance(value) {
  const next = normalize(value);
  if (prefs && next.lang === prefs.lang && next.palette === prefs.palette &&
      next.fonts['zh-Hans'] === prefs.fonts['zh-Hans'] && next.fonts.en === prefs.fonts.en) return prefs;
  prefs = next;
  QL.lang = prefs.lang;
  if (!window.omniUser?.protected) {
    try {
      localStorage.setItem('omni.lang', prefs.lang);
      localStorage.setItem('omni.fonts', JSON.stringify(prefs.fonts));
    } catch { /* The server copy and this session still work. */ }
  }

  palette = paletteById.get(prefs.palette);
  const plan = Fonts.apply(script(), prefs.fonts[script()]);
  // Quiz Ledger uses sans-serif CJK glyphs for small labels on the default plan.
  font = { ...plan, href: $('fontPlan').href };
  if (font.id === 'song') {
    font.mono = "'IBM Plex Mono', ui-monospace, 'SF Mono', Menlo, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', monospace";
  }
  paint(document, 'omni');
  for (const id of ['spineIcon', 'spineMotif']) $(id).innerHTML = icon(id);
  for (const frame of frames.values()) documents.get(frame.contentDocument)?.();
  if ($('view').querySelector('.fplans')) fonts();
  return prefs;
}

function commit(delta) {
  const next = setAppearance({ ...prefs, ...delta });
  changed?.(next);
}

export function changeAppearanceLanguage(lang) {
  if (lang !== prefs.lang) commit({ lang });
}

function icon(prefix) {
  return `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${palette.icon.replaceAll('~', prefix + '-')}</svg>`;
}

function paint(doc, name) {
  const root = doc.documentElement;
  const win = doc.defaultView;
  if (name === 'quiz' || name === 'calendar') win.omniLang = prefs.lang;
  if (name === 'profile') {
    // Homepage derives accessible link, hero and text colours from the seven
    // pigments. Use its own contrast calculations without saving a second copy.
    win.omniProfilePalette(palette);
  } else if (name === 'quiz') {
    const quiz = win.QL;
    const different = quiz.store.pref('palette', 'warm') !== prefs.palette;
    if (different) quiz.store.setPref('palette', prefs.palette);
    quiz.app.applyPalette(prefs.palette);
    quiz.app.setLanguage(prefs.lang);
    if (different && win.location.hash === '#palette') quiz.render(true);
  } else if (name === 'calendar') {
    root.dataset.theme = prefs.palette;
  } else if (name === 'neurips') {
    const motif = doc.getElementById('heroMotif');
    if (motif) motif.innerHTML = prefs.palette === 'zima-blue' ? '' : icon('hero');
    doc.querySelector('meta[name=theme-color]')?.setAttribute('content', palette.bg);
    const style = getComputedStyle(document.documentElement);
    for (const prop of ['--tex', '--tex-pos', '--tex-size', '--tex-mask', '--tex-mask-size']) {
      root.style.setProperty(prop, style.getPropertyValue(prop));
    }
  }

  const pigments = [palette.bg, palette.ink, ...palette.cats];
  ['bg', 'ink', 'a', 'b', 'c', 'd', 'e'].forEach((key, i) => root.style.setProperty('--p-' + key, pigments[i]));
  root.dataset.palette = palette.id;
  root.dataset.tex = palette.tex;
  if (palette.dark) root.dataset.paper = 'dark';
  else delete root.dataset.paper;
  root.style.colorScheme = palette.dark ? 'dark' : 'light';
  root.dataset.omniFont = font.id;
  root.style.setProperty('--display', font.display);
  // On Homepage --body is the text COLOUR.
  root.style.setProperty(name === 'profile' ? '--body-font' : '--body', font.body);
  root.style.setProperty('--mono', font.mono);
  root.style.setProperty('--display-vf', document.documentElement.style.getPropertyValue('--display-vf'));
  if (name === 'omni') return;
  let link = doc.getElementById('fontPlan');
  if (!link) {
    link = doc.createElement('link');
    link.rel = 'stylesheet';
    link.id = 'fontPlan';
    doc.head.append(link);
  }
  if (link.href !== font.href) link.href = font.href;
}

function redirectSettings(doc, name) {
  if (name === 'profile') doc.getElementById('theme').hidden = true;
  for (const control of doc.querySelectorAll('#type, #palette-button, #custom')) {
    for (const attr of ['aria-haspopup', 'aria-controls', 'aria-expanded']) control.removeAttribute(attr);
  }
  doc.addEventListener('click', event => {
    const button = event.target.closest('#type, #palette-button, #custom, [data-view=palette], [data-omni-fonts], [data-act=lang]');
    if (!button) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (button.dataset.act === 'lang') {
      document.querySelector(`[data-lang="${button.dataset.arg}"]`)?.click();
      return;
    }
    if (button.hasAttribute('data-omni-fonts')) doc.defaultView.App.closeSheet();
    location.hash = button.matches('#type, [data-omni-fonts]') ? '#/fonts' : '#/palette';
  }, true);
}

function bind(doc, name) {
  if (name === 'quiz' && window.omniUser && !window.omniUser.owner) {
    const { zh, en } = doc.defaultView.QL.langs;
    zh.dict['palette.sub'] += ' · 桌面小组件跟随所有者的配色';
    en.dict['palette.sub'] += ' · The desktop widget uses the owner’s palette';
  }
  if (name === 'neurips') {
    const css = doc.createElement('link');
    css.rel = 'stylesheet';
    css.href = new URL('appearance-notes.css', import.meta.url).href;
    doc.head.append(css);
  }
  redirectSettings(doc, name);
  const root = doc.documentElement;
  const observer = new MutationObserver(() => {
    if (doc.defaultView?.document !== doc) return;
    // Only Quiz Ledger's real palette page can publish a new choice. Its
    // built-in wipe and hover preview are untouched. The other apps can
    // re-apply their own defaults on data reload, locale or system changes.
    if (name === 'quiz') {
      const id = root.dataset.palette;
      if (id !== prefs.palette && paletteById.has(id)) commit({ palette: id });
    } else update();
  });
  function update() {
    observer.disconnect();
    paint(doc, name);
    observer.observe(root, {
      attributes: true,
      attributeFilter: name === 'quiz' ? ['data-palette'] : ['data-palette', 'data-paper', 'data-theme', 'style']
    });
  }
  documents.set(doc, update);
  update();
}

export function trackFrame(frame, name) {
  frames.set(name, frame);
  // The ledger apps signal readiness before optional web fonts finish loading.
  function ready() {
    const doc = frame.contentDocument;
    if (!doc || doc.URL === 'about:blank' || documents.has(doc)) return;
    if ((name === 'quiz' || name === 'calendar') && !doc.defaultView.omniReady) return;
    if (name === 'profile' && (!doc.defaultView.omniProfilePalette || !doc.defaultView.syncTheme)) return;
    bind(doc, name);
    if (name === 'neurips') {
      doc.defaultView.addEventListener('pagehide', () => discover(doc), { once: true });
    }
  }
  // A portrait or a slide may take much longer than the HTML. Subscribe to
  // DOMContentLoaded as soon as the new document replaces its predecessor.
  function discover(previous) {
    requestAnimationFrame(() => {
      const doc = frame.contentDocument;
      if (!frame.isConnected || !doc || (documents.has(doc) && doc !== previous)) return;
      if (doc === previous || doc.URL === 'about:blank') return discover(previous);
      doc.addEventListener('DOMContentLoaded', ready, { once: true });
      if (doc.readyState !== 'loading') ready();
    });
  }
  frame.addEventListener('omni-ready', ready);
  frame.addEventListener('load', ready);
  if (name === 'profile' || name === 'neurips') discover();
  else if (frame.contentDocument?.readyState === 'complete') ready();
}

export function fonts() {
  const code = script();
  const description = window.omniUser?.owner
    ? t('所有选项卡和桌面小组件共用此设置。中英文分别记忆。', 'One choice per language, shared by every tab and the desktop widget.')
    : t('所有选项卡共用此设置。中英文分别记忆。', 'One choice per language, shared by every tab.');
  const memberNote = window.omniUser && !window.omniUser.owner
    ? t('桌面小组件跟随所有者的字体。', ' The desktop widget uses the owner’s fonts.') : '';
  heading(t('字体','Typography'), description + memberNote);
  Fonts.preloadAll(code);
  $('view').innerHTML = `<div class="pad stack"><section class="panel">
    <header class="panel__head">
      <h3 class="panel__title">${t('简体中文','English')}</h3>
      <span class="panel__note">Omni</span>
    </header>
    <div class="fplans">${Fonts.plansFor(code).map(fp => `<button type="button"
      class="fplan${fp.id === font.id ? ' is-on' : ''}" data-font="${fp.id}" aria-pressed="${fp.id === font.id}">
      <span class="fplan__spec" style="font-family:${fp.display}">${h(Fonts.specimen(code))}</span>
      <span class="fplan__name" style="font-family:${fp.body}">${h(fp.name)}</span>
      <span class="fplan__note">${h(fp.note)}</span></button>`).join('')}</div>
    </section></div>`;
}

export function chooseFont(id) {
  commit({ fonts: { ...prefs.fonts, [script()]: id } });
  $('view').querySelector('.fplan.is-on')?.focus();
}
