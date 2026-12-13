window.omniLang = 'zh';
try {
  const lang = parent !== window ? parent.QL?.lang : localStorage.getItem('omni.lang');
  if (lang === 'en') window.omniLang = lang;
} catch { /* optional */ }
if (window.Fonts && parent === window) {
  // Standalone Quiz Ledger. Embedded documents receive the shell's live plan.
  let plans = {};
  try { plans = JSON.parse(localStorage.getItem('omni.fonts')) || {}; } catch { /* defaults */ }
  const script = window.omniLang === 'zh' ? 'zh-Hans' : 'en';
  const plan = Fonts.apply(script, plans[script]);
  if (plan.id === 'song') document.documentElement.style.removeProperty('--mono');
}

if (parent !== window) {
  if (window.Fonts && parent.omniStorage) {
    // Quiz Ledger uses the same getters to render and select the palette.
    // Keep these two keys outside the question-bank settings document so that
    // another browser tab accepting a remote appearance never writes it back.
    document.addEventListener('DOMContentLoaded', () => {
      const appearance = { lang: window.omniLang, palette: parent.document.documentElement.dataset.palette };
      const store = window.QL.store;
      const read = store.pref, write = store.setPref;
      store.pref = (key, fallback) => Object.hasOwn(appearance, key) ? appearance[key] : read(key, fallback);
      store.setPref = (key, value) => {
        if (Object.hasOwn(appearance, key)) appearance[key] = value;
        else write(key, value);
      };
    }, { once: true });
  }
  const style = document.createElement('link');
  style.rel = 'stylesheet';
  style.href = '../../embed.css';
  document.head.append(style);

  function updateLayout() {
    document.documentElement.classList.toggle('palette-only', location.hash === '#palette');
  }
  updateLayout();
  window.addEventListener('hashchange', updateLayout);
  window.addEventListener('calendar-ready', () => {
    // Calendar's settings sheet is rebuilt whenever its local language changes.
    // Keep its other options intact, including the multilingual presets.
    const body = document.getElementById('utilSheetBody');
    new MutationObserver(() => {
      const plans = body.querySelector('.fplans');
      if (!plans) return;
      const link = document.createElement('button');
      link.type = 'button';
      link.className = 'btn btn--ghost';
      link.dataset.omniFonts = '';
      link.textContent = 'Omni · ' + window.T('set.typography') + ' →';
      if (plans.previousElementSibling?.matches('.field__hint')) plans.previousElementSibling.remove();
      plans.replaceWith(link);
    }).observe(body, { childList: true });
    // The original '5' shortcut opens the standalone palette page.
    window.addEventListener('hashchange', event => {
      if (location.hash !== '#/palette') return;
      location.replace(new URL(event.oldURL).hash || '#/calendar');
      parent.location.hash = '#/palette';
    });
  });
  document.addEventListener('input', event => {
    if (event.target.closest('#entrySheet')) document.getElementById('entrySheet').dataset.changed = 'true';
  });
  document.addEventListener('close', event => {
    if (event.target.id === 'entrySheet') delete event.target.dataset.changed;
  }, true);
  // Signal readiness without waiting for web fonts or external resources.
  for (const event of ['calendar-ready','quiz-ready']) {
    window.addEventListener(event, () => {
      window.omniReady = true;
      window.frameElement?.dispatchEvent(new Event('omni-ready'));
    });
  }
}
