import { $, t, h, local, heading, dayKey } from './shared.js';
import { listPosts, renderBlog } from './blog.js';

const base = '#/learning';
const conference = base + '/conference';
const repo = 'https://github.com/Hatsuyuki017/NeurIPS26';
const folder = 'apps/neurips/';
let notes = [];
let available = false;

// Read the actual private index at runtime. No private HTML or note text in public/.
export async function loadNotes() {
  const lang = QL.lang;
  notes = [];
  available = false;
  if (!local || window.omniUser?.owner === false) return;
  try {
    const response = await fetch(folder + t('index.zh.html', 'index.html'));
    if (!response.ok || lang !== QL.lang) return;
    const source = await response.text();
    if (lang !== QL.lang) return;
    const page = document.createElement('template');
    page.innerHTML = source;
    if (!page.content.querySelector('#notes')) return;
    available = true;
    for (const article of page.content.querySelectorAll('article.note')) {
      const link = article.querySelector('h3 a');
      const id = link?.getAttribute('href')?.match(/^([\w-]+)\/index(?:\.zh)?\.html$/)?.[1];
      if (!id) continue;
      const query = key => article.querySelector(key)?.textContent.trim() || '';
      const date = query('.eb').match(/\d{1,2} [A-Za-z]{3} 20\d\d/)?.[0];
      const cn = query('.eb').match(/(20\d\d) 年 (\d+) 月 (\d+) 日/);
      const day = cn ? new Date(+cn[1], cn[2] - 1, +cn[3]) : new Date(date);
      notes.push({
        id, title: link.textContent.trim(), subtitle: query('.sub'),
        date: isNaN(day) ? query('.meta span') : dayKey(day), type: 'NeurIPS 2026',
        url: conference + '/neurips26/' + id
      });
    }
  } catch { /* Keep the repository link visible in static mode. */ }
}

export function allRecords() {
  const posts = listPosts().map(p => ({
    title: p.title, date: dayKey(new Date(p.updated)), type: 'Blog', url: base + '/blog/' + p.id
  }));
  return [...posts, ...notes].sort((a,b) => b.date.localeCompare(a.date));
}

export function recordList(rows, full = false) {
  return rows.map(r => `<a class="read-row" href="${r.url}">
    <span class="tag tag--course" style="--c:var(--cat-${r.type === 'Blog' ? 1 : 2})">${r.type}</span>
    <span class="read-title">${h(r.title)}${full && r.subtitle ? '<small>' + h(r.subtitle) + '</small>' : ''}</span>
    <time class="when">${h(r.date)}</time>
  </a>`).join('');
}

export function learning(parts, showFrame) {
  const blog = parts[1] === 'blog';
  const open = !blog && parts[2] === 'neurips26' && available;
  const id = parts[3];
  const page = t('index.zh.html', 'index.html');
  if (open) {
    const note = notes.find(n => n.id === id);
    const file = note ? note.id + '/' + page : id === 'handbook' ? 'handbook/index.html' : page;
    const bar = document.createElement('div');
    bar.className = 'archive-nav';
    bar.id = 'archive-nav';
    bar.innerHTML = `<a class="linkbtn" href="${conference}">← ${t('会议记录','Conferences')}</a>
      <span>NeurIPS 2026</span>
      <a class="linkbtn" target="_blank" rel="noopener" id="original" href="${conference}/neurips26">${t('在新标签页打开','Open in new tab')} ↗</a>`;
    $('workspace').insertBefore(bar, $('view'));
    showFrame('neurips', folder + file, 'NeurIPS 2026', frame => {
      const update = () => {
        const doc = frame.contentDocument;
        if (!doc) return;
        const section = doc.URL.split('/neurips/')[1]?.split('/')[0];
        bar.querySelector('#original').href = conference + '/neurips26' +
          (section === 'handbook' || notes.some(n => n.id === section) ? '/' + section : '');
        for (const link of doc.links) {
          if (link.origin !== location.origin) {
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
          }
        }
      };
      update();
      frame.onload = update;
    });
    return;
  }
  heading(t('学习记录与反思', 'Learning & reflections'), blog ? 'Blog' : t('会议记录','Conferences'),
    `<div class="segmented">
      <button data-to="${base}/blog" aria-pressed="${blog}">Blog</button>
      <button data-to="${conference}" aria-pressed="${!blog}">${t('会议记录','Conferences')}</button>
    </div>`);
  if (blog) return renderBlog($('view'), { lang: QL.lang, id: parts[2] || '' });
  $('view').innerHTML = `<div class="pad stack">
    <section class="panel">
      <header class="panel__head">
        <h3 class="panel__title">NeurIPS 2026</h3>
        <span class="panel__note">${t('悉尼 · 2026 年 12 月 6–13 日','Sydney · 6–13 December 2026')}</span>
      </header>
      <div class="row">
        ${available ? `<a class="btn btn--solid" href="${conference}/neurips26">${t('参会笔记','Conference notes')} →</a>
        <a class="btn" href="${conference}/neurips26/handbook">${t('参会手册','Field handbook')}</a>` :
        `<span class="panel__note">${t('私有参会笔记未在本机加载。','Private notes are not loaded here.')}</span>`}
        <a class="btn btn--ghost" href="${repo}" target="_blank" rel="noopener">GitHub ↗</a>
      </div>
      ${notes.length ? '<div class="notes-list">' + recordList(notes, true) + '</div>' : ''}
    </section>
  </div>`;
}
