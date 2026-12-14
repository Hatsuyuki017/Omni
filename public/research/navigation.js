// Both hosts replace #view on every route. Keep the bar next to it so focus,
// horizontal scroll and the search field survive a switch, even on a slow load.
export function createResearchNavigation(t, experimentsHref) {
  const sections = [
    ['overview', '科研总览', 'Overview'], ['library', '文献库', 'Library'], ['notes', '阅读笔记', 'Notes'],
    ['docs', 'Markdown 文档', 'Markdown'], ['ink', '手写笔记', 'Handwriting'], ['notebooks', 'Jupyter Notebook', 'Notebooks'],
    ['manage', '管理', 'Manage'], ['experiments', '实验监控', 'Experiments']
  ];
  let bar, owner, language;
  function build() {
    const nav = document.createElement('nav');
    nav.className = 'rs-subnav';
    nav.setAttribute('aria-label', t('科研', 'Research'));
    nav.innerHTML = `
      <span class="rs-subnav__title">${t('科研', 'Research')}</span>
      ${sections.map(([key, zh, en]) => `<a data-section="${key}" href="${key === 'experiments' ? experimentsHref : '#/research' + (key === 'overview' ? '' : '/' + key)}">${t(zh, en)}</a>`).join('')}
      <span class="spacer"></span>
      <form class="rs-global-search" role="search"><input type="search" name="q" placeholder="${t('搜索全部科研资料', 'Search all research')}" aria-label="${t('搜索全部科研资料', 'Search all research')}"></form>`;
    nav.querySelector('form').addEventListener('submit', event => {
      event.preventDefault();
      const q = event.target.elements.q.value.trim();
      if (q) location.hash = '#/research/search/' + encodeURIComponent(q);
    });
    document.getElementById('view').before(nav);
    return nav;
  }

  return (parts, uid) => {
    const [page, sub, id, project] = parts;
    const lang = t('zh', 'en');
    const visible = uid != null && (page === 'research' || page === 'experiments');
    if (!visible || owner !== uid || language !== lang) {
      bar?.remove();
      bar = null;
      if (!visible) return;
      owner = uid;
      language = lang;
    }
    bar ||= build();
    const section = page === 'experiments' ? page :
      ({paper:'library', note:'notes', doc:'docs', notebook:'notebooks', search:'overview'})[sub] || sub || 'overview';
    const ref = page !== 'research' ? '' : sub === 'library' && id === 'project' ? project :
      ['paper','doc','note','notebook','ink'].includes(sub) ? id : '';
    for (const tab of bar.querySelectorAll('a')) {
      if (tab.dataset.section === 'experiments') {
        const linked = ref && ref !== 'new';
        tab.href = experimentsHref + (linked ? '/' + encodeURIComponent(ref) : '');
        const title = linked ? t('关联实验', 'Linked runs') : t('实验监控', 'Experiments');
        if (tab.textContent !== title) tab.textContent = title;
      }
      if (tab.dataset.section !== section) tab.removeAttribute('aria-current');
      else {
        tab.setAttribute('aria-current', 'page');
        const bounds = bar.getBoundingClientRect(), rect = tab.getBoundingClientRect();
        if (rect.left < bounds.left) bar.scrollLeft += rect.left - bounds.left;
        if (rect.right > bounds.right) bar.scrollLeft += rect.right - bounds.right;
      }
    }
  };
}
