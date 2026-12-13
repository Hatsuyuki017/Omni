const byId = id => document.getElementById(id);
function saved(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function save(key, value) {
  try { localStorage.setItem(key, value); } catch { /* Storage can be disabled. */ }
}
let lang = saved('profile-language') || saved('omni.lang') || 'zh';
const tr = (en, zh) => lang === 'en' ? en : zh;
const t = object => object[lang];
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const sections = [
  ['home','Home','首页'], ['about','About','简介'], ['research','Research','研究'],
  ['news','News','动态'], ['career','Career','经历'], ['publications','Publications','论文']
];
const labels = {
  all:['All','全部'], career:['Career','经历'], project:['Projects','项目'], paper:['Publications','论文'],
  award:['Awards','获奖'], manuscript:['Manuscripts','稿件']
};
const research = new Map(RESEARCH.filter(item => item.id).map(item => [item.id, item]));
const categories = new Set();
const years = new Set();
const newsYears = [...new Set(NEWS.map(item => item.date.slice(0,4)))].sort().reverse();
let limit = 3;
let pubType = 'all';
let allPapers = false;
let selectedAxis = 0;
let timer;

function typeInterests() {
  clearTimeout(timer);
  const words = t(INTERESTS);
  const typingDelay = tr(80, 110);
  const deletionDelay = tr(30, 45);
  const holdDelay = tr(1100, 1800);
  byId('interest-list').textContent = words.join(' · ');
  if (motion.matches) {
    byId('typed').textContent = words.join(' · ');
    return;
  }
  let index = 0, length = 0, deleting = false;
  function tick() {
    const word = words[index];
    length += deleting ? -1 : 1;
    byId('typed').textContent = word.slice(0,length);
    let delay = deleting ? deletionDelay : typingDelay;
    if (length === word.length) {
      deleting = true;
      delay = holdDelay;
    } else if (length === 0) {
      deleting = false;
      index = (index + 1) % words.length;
      delay = 220;
    }
    timer = setTimeout(tick,delay);
  }
  tick();
}

const axes = [
  {label:['Representation Learning','表征学习'], title:['Recovering stable factors','恢复稳定因子'],
    question:['When the same factors occur together at different rates, what lets a sparse autoencoder still recover them? I study the role of support coverage in this problem.','当因子共现的频率改变时，稀疏自编码器如何仍然恢复这些因子？我研究支撑覆盖在其中的作用。'], work:'sparse'},
  {label:['Computer Vision','计算机视觉'], title:['Reliable medical segmentation','可靠的医学图像分割'],
    question:['How much does a segmentation change when the prompt changes? I use ultrasound images to study the sensitivity of SAM models and test ways to make their predictions more consistent.','提示发生变化时，分割结果会改变多少？我用超声影像研究 SAM 模型对提示的敏感性，并测试提高预测一致性的方法。'], work:'sam'},
  {label:['Oceanic Ecology','海洋生态'], title:['Modelling marine ecosystems','海洋生态系统建模'],
    question:['How do environmental conditions relate to different age groups of bigeye tuna? Alongside this work, I use mathematical models to study the short-term transport of krill around the South Orkney Islands.','环境条件与不同年龄组的大眼金枪鱼有何关联？我也用数学模型研究南奥克尼群岛周边磷虾的短期输运。'], work:'tuna'}
];
function selectAxis(index, focus = false) {
  selectedAxis = (index + axes.length) % axes.length;
  const axis = axes[selectedAxis];
  const work = research.get(axis.work);
  const tabs = byId('axes').children;
  Array.from(tabs).forEach((tab,i) => {
    tab.tabIndex = i === selectedAxis ? 0 : -1;
    tab.setAttribute('aria-selected', String(i === selectedAxis));
    byId('rays').children[i].classList.toggle('selected', i === selectedAxis);
  });
  const panel = byId('axis-panel');
  panel.setAttribute('aria-labelledby', tabs[selectedAxis].id);
  const link = work.doi
    ? `<a class="work" href="https://doi.org/${work.doi}"><small>${tr('Representative paper','代表论文')}</small><strong>${work.title} ↗</strong><small>Fishes · 2026</small></a>`
    : `<details class="work"><summary><small>${tr('Research project','研究项目')}</small><strong>${work.title}</strong></summary><p>${t(work.desc)}</p></details>`;
  panel.innerHTML = `<span class="index">${tr('Axis','方向')} 0${selectedAxis+1} / 03</span><h3>${tr(...axis.title)}</h3><p>${tr(...axis.question)}</p>${link}`;
  if (focus) tabs[selectedAxis].focus({preventScroll:true});
}
function renderAxes() {
  byId('axes').innerHTML = axes.map((axis,i) => `<button class="axis" id="axis-${i}" role="tab" aria-controls="axis-panel"><small>0${i+1}</small>${tr(...axis.label)}</button>`).join('');
  Array.from(byId('axes').children).forEach((tab,i) => {tab.onclick = () => selectAxis(i);});
  selectAxis(selectedAxis);
}
byId('axes').onkeydown = e => {
  const indices = {ArrowRight:selectedAxis+1, ArrowDown:selectedAxis+1, ArrowLeft:selectedAxis-1, ArrowUp:selectedAxis-1, Home:0, End:axes.length-1};
  if (Object.hasOwn(indices,e.key)) { e.preventDefault(); selectAxis(indices[e.key],true); }
};
byId('prev').onclick = () => selectAxis(selectedAxis-1);
byId('next').onclick = () => selectAxis(selectedAxis+1);

function newsFilters(id, values, selection) {
  const container = byId(id);
  function updateButtons() {
    for (const button of container.children) {
      const active = button.value === 'all' ? !selection.size : selection.has(button.value);
      button.setAttribute('aria-pressed',String(active));
    }
  }
  container.replaceChildren(...['all',...values].map(value => {
    const button = document.createElement('button');
    button.value = value;
    button.textContent = labels[value] ? tr(...labels[value]) : value;
    if (id === 'news-filters' && value !== 'all') button.dataset.category = value;
    button.onclick = () => {
      if (value === 'all') selection.clear();
      else if (selection.has(value)) selection.delete(value);
      else selection.add(value);
      if (selection.size === values.length) selection.clear();
      limit = 3;
      updateButtons();
      renderNews();
    };
    return button;
  }));
  updateButtons();
}
function newsCard(item) {
  const date = new Intl.DateTimeFormat(lang,{month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(item.date+'-01T00:00:00Z'));
  const links = {
    research:`<a href="#research" data-work="sparse">${tr('Research','研究方向')} →</a>`,
    career:`<a href="#career">${tr('Career','学术经历')} →</a>`,
    publications:`<a href="#publications">${tr('Publications','论文')} →</a>`,
    'awards-section':`<a href="#awards-section">${tr('Awards','获奖荣誉')} →</a>`
  };
  links.doi = `<a class="external" href="https://doi.org/${research.get('tuna').doi}">DOI ↗</a>` + links.publications;
  return `<article class="news-item" data-category="${item.type}"><time datetime="${item.date}">${date}</time><i class="dot" aria-hidden="true"></i><div class="news-card"><span class="badge">${tr(...labels[item.type])}</span><h4>${t(item.title)}</h4><p>${t(item)}</p><div class="news-links">${links[item.target] || ''}</div></div></article>`;
}
function renderNews() {
  const matches = NEWS.filter(item => (!categories.size || categories.has(item.type)) && (!years.size || years.has(item.date.slice(0,4))));
  const visible = matches.slice(0,limit);
  byId('news-list').innerHTML = newsYears.map(year => {
    const cards = visible.filter(item => item.date.startsWith(year)).map(newsCard).join('');
    return cards ? `<div><h3 class="year">${year}</h3>${cards}</div>` : '';
  }).join('');
  byId('count').textContent = matches.length
    ? tr(`Showing ${visible.length} of ${matches.length}`,`已显示 ${visible.length} 条，共 ${matches.length} 条`)
    : tr('No news matches these filters.','当前筛选条件下没有动态。');
  byId('more').hidden = visible.length >= matches.length;
  byId('less').hidden = limit <= 3;
}
byId('news-list').onclick = event => {
  const work = event.target.closest('a[data-work]')?.dataset.work;
  const index = axes.findIndex(axis => axis.work === work);
  if (index >= 0) selectAxis(index);
};
byId('more').onclick = () => { limit += 3; renderNews(); if (byId('more').hidden) byId('less').focus({preventScroll:true}); };
byId('less').onclick = () => { limit = 3; renderNews(); byId('news-filters').firstElementChild.focus({preventScroll:true}); byId('news').scrollIntoView(); };

function renderPapers() {
  byId('pub-toggle').setAttribute('aria-checked', String(allPapers));
  byId('pub-label').textContent = allPapers ? tr('All publications','全部论文与稿件') : tr('Selected papers','代表作');
  byId('pub-filters').hidden = !allPapers;
  byId('pub-filters').replaceChildren(...['paper','manuscript','all'].map(kind => {
    const button = document.createElement('button');
    button.textContent = kind === 'paper' ? tr('Peer reviewed','已发表') : tr(...labels[kind]);
    button.setAttribute('aria-pressed', String(pubType === kind));
    button.onclick = () => { pubType = kind; renderPapers(); byId('pub-filters').querySelector('[aria-pressed=true]').focus({preventScroll:true}); };
    return button;
  }));
  function paperCard(r) {
    const authors = r.authors?.map(a => a === r.me ? `<strong>${a}</strong>` : a).join(', ');
    const title = r.doi ? `<a href="https://doi.org/${r.doi}">${r.title}</a>` : r.title;
    if (!allPapers) {
      const figure = r.figure ? `<figure><a href="${r.figure.file}" target="_blank" rel="noopener"><img src="${r.figure.file}" alt="${t(r.figure.alt)}"></a><figcaption><a href="https://doi.org/${r.doi}">${r.figure.credit}</a> · <a href="${r.figure.licenseUrl}">${r.figure.license}</a></figcaption></figure>` : '';
      return `<article class="entry featured">${figure}<div><span class="eyebrow">${t(r.venue)}</span><h3>${title}</h3><p>${t(r.summary || r.desc)}</p><p class="author-line">${authors || ''}</p><a class="textlink" href="https://doi.org/${r.doi}">${tr('Paper','论文')} ↗</a></div></article>`;
    }
    return `<article class="entry"><span class="eyebrow">${t(r.status)} · ${t(r.period)}</span><h3>${title}</h3>
      ${authors ? `<p>${authors}</p>` : ''}<p>${t(r.venue)}</p><p>${t(r.desc)}</p>
      ${r.doi ? `<a class="textlink" href="https://doi.org/${r.doi}">DOI ↗</a>` : ''}</article>`;
  }
  const papers = RESEARCH.filter(r => r.kind !== 'project');
  if (!allPapers) {
    byId('papers').innerHTML = papers.filter(r => r.featured).map(paperCard).join('');
    return;
  }
  byId('papers').innerHTML = ['paper','manuscript'].filter(kind => pubType === 'all' || kind === pubType).map(kind => {
    const entries = papers.filter(r => r.kind === kind);
    const label = kind === 'paper' ? tr('Peer reviewed','已发表') : tr(...labels.manuscript);
    return entries.length ? `<details class="archive-group" open><summary>${label} <small>(${entries.length})</small></summary>${entries.map(paperCard).join('')}</details>` : '';
  }).join('');
}
byId('pub-toggle').onclick = () => {
  allPapers = !allPapers;
  pubType = 'all';
  renderPapers();
};
function row(meta, title, text, extra = '') {
  return `<article class="row"><span class="eyebrow">${meta}</span><h4>${title}</h4><p>${text}</p>${extra ? `<p>${extra}</p>` : ''}</article>`;
}
const timeline = byId('background');
function updateCareer() {
  byId('earlier').disabled = timeline.scrollLeft <= 1;
  byId('later').disabled = timeline.scrollLeft >= timeline.scrollWidth-timeline.clientWidth-1;
}
function moveCareer(direction) {
  const cards = timeline.children;
  timeline.scrollBy({left:direction*(cards[1].offsetLeft-cards[0].offsetLeft), behavior:motion.matches?'instant':'smooth'});
}
timeline.onscroll = updateCareer;
byId('earlier').onclick = () => moveCareer(-1);
byId('later').onclick = () => moveCareer(1);
new ResizeObserver(updateCareer).observe(timeline);
function renderCareer() {
  const events = [...EDUCATION,...EXPERIENCE].sort((a,b) => a.period.zh.localeCompare(b.period.zh));
  timeline.innerHTML = events.map(e => `<article class="career-item"><time>${t(e.period)}</time><i class="career-line" aria-hidden="true"></i><div class="career-card"><h3>${t(e.degree || e.role)}</h3><strong>${t(e.institution)}</strong>${e.note ? `<p>${t(e.note)}</p>` : ''}</div></article>`).join('');
  timeline.scrollLeft = timeline.scrollWidth;
  updateCareer();
}
const fontDialog = byId('font-dialog');
function showFontOptions() {
  const selected = Fonts.plan(lang, Fonts.chosen()[lang]);
  byId('font-options').replaceChildren(...Fonts.plansFor(lang).map(plan => {
    const button = document.createElement('button');
    button.className = 'font-option';
    button.dataset.font = plan.id;
    button.setAttribute('aria-pressed', String(plan === selected));
    const example = document.createElement('span');
    example.className = 'font-example';
    example.style.fontFamily = plan.display;
    example.textContent = Fonts.specimen(lang);
    const name = document.createElement('span');
    name.className = 'font-name';
    name.style.fontFamily = plan.body;
    name.textContent = plan.name;
    const note = document.createElement('small');
    note.textContent = plan.note;
    button.append(example, name, note);
    button.onclick = () => {
      Fonts.choose(lang, plan.id);
      fontDialog.close();
    };
    return button;
  }));
}
byId('type').onclick = () => {
  Fonts.preloadAll(lang);
  showFontOptions();
  fontDialog.showModal();
  fontDialog.querySelector('[aria-pressed=true]').focus();
};
byId('font-close').onclick = () => fontDialog.close();
function render() {
  document.documentElement.lang = tr('en','zh-CN');
  Fonts.applyFor(lang);
  byId('font-close').setAttribute('aria-label', tr('Close','关闭'));
  document.querySelectorAll('[data-en]').forEach(el => el.textContent = el.dataset[lang]);
  byId('language').textContent = tr('中文','EN');
  byId('language').setAttribute('aria-label',tr('切换到中文','Switch to English'));
  for (const [id,en,zh] of [['prev','Previous axis','上一个研究方向'],['next','Next axis','下一个研究方向'],['earlier','Earlier positions','较早经历'],['later','Later positions','较近经历'],['menu','Menu','菜单'],['back','Back to top','返回顶部']]) byId(id).setAttribute('aria-label',tr(en,zh));
  byId('nav').innerHTML = sections.map(([id,en,zh]) => `<a href="#${id}">${tr(en,zh)}</a>`).join('');
  byId('role').textContent = tr('Undergraduate Research Fellow, Adelaide University','阿德莱德大学本科科研学者');
  byId('location').textContent = t(SITE.location);
  const about = t(SITE.about).replace(' I currently','\nI currently').replace('目前我','\n目前我');
  byId('intro').innerHTML = about.split('\n').map(text => `<p>${text}</p>`).join('');
  byId('links').innerHTML = [
    [tr('Email','邮箱'),'mailto:'+SITE.email,'✉'],
    ['GitHub',SITE.github,'<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 .8a11 11 0 0 0-3.48 21.44c.55.1.75-.24.75-.53v-2.06c-3.06.66-3.7-1.3-3.7-1.3-.5-1.27-1.22-1.61-1.22-1.61-1-.69.08-.68.08-.68 1.1.08 1.68 1.13 1.68 1.13.98 1.68 2.58 1.2 3.21.92.1-.72.38-1.2.7-1.48-2.44-.28-5.01-1.22-5.01-5.44 0-1.2.43-2.18 1.13-2.95-.11-.28-.49-1.4.11-2.91 0 0 .93-.3 3.02 1.12a10.5 10.5 0 0 1 5.5 0c2.1-1.42 3.02-1.12 3.02-1.12.6 1.5.22 2.63.11 2.91.7.77 1.13 1.75 1.13 2.95 0 4.23-2.57 5.16-5.03 5.43.4.35.75 1.01.75 2.04v3.05c0 .3.2.64.76.53A11 11 0 0 0 12 .8Z"/></svg>'],
    ['LinkedIn',SITE.linkedin,'in'],['ORCID',SITE.orcid,'iD']
  ].filter(([,url]) => url).map(([name,url,icon]) => `<a href="${url}" aria-label="${name}" title="${name}">${icon}</a>`).join('');
  typeInterests();
  renderAxes();
  newsFilters('news-filters',['career','paper','project','award'],categories);
  newsFilters('year-filters',newsYears,years);
  renderNews();
  renderCareer();
  renderPapers();
  byId('awards').innerHTML = AWARDS.map(a => row(t(a.period),t(a.title),t(a.issuer),a.rate && t(a.rate))).join('');
  byId('skills').innerHTML = SKILLS.map(s => `<div class="row"><h4>${t(s.group)}</h4><p>${s.items.join(' · ')}</p></div>`).join('');
  themePicker.localize();
  syncTheme();
  highlight();
}
function syncTheme() {
  const dark = document.documentElement.classList.contains('dark');
  byId('theme').textContent = dark ? '☾' : '☀';
  byId('theme').setAttribute('aria-label',tr('Dark mode','深色模式'));
  byId('theme').setAttribute('aria-pressed',String(dark));
}
function setMenu(open) {
  byId('nav').classList.toggle('open',open);
  byId('menu').setAttribute('aria-expanded',String(open));
}
function highlight() {
  let active = 'home';
  sections.forEach(([id]) => { if (byId(id).getBoundingClientRect().top <= 115) active = id; });
  byId('nav').querySelectorAll('a').forEach(a => a.classList.toggle('active',a.hash === '#'+active));
  document.querySelector('header').classList.toggle('scrolled',scrollY > 45);
  byId('back').hidden = scrollY < 300;
}
byId('language').onclick = () => { lang = tr('zh','en'); save('profile-language',lang); render(); };
byId('theme').onclick = () => {
  themePicker.toggleMode();
  syncTheme();
};
byId('menu').onclick = () => setMenu(!byId('nav').classList.contains('open'));
byId('nav').onclick = () => setMenu(false);
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && byId('nav').classList.contains('open')) { setMenu(false); byId('menu').focus(); }
});
window.addEventListener('scroll',highlight,{passive:true});
motion.addEventListener('change',typeInterests);
render();
