import { experiments } from './experiment-page.js';
import { $, h, t, heading, local, dayKey, clock, duration, saved } from './shared.js';
import { allRecords, recordList } from './records.js';

import { mailPanel } from './account.js';
import { user } from './session.js';

let ledger;
let catalog;
let selected = dayKey(new Date());
let lastToday = selected;
let version = 0;

export async function initialData() {
  catalog = await fetch('apps/courses.json').then(r => r.json()).catch(() => null);
  await readLedger();
}

export async function readLedger() {
  const stamp = ++version;
  let next;
  if (local) {
    try {
      const response = await fetch('api/ledger', {cache:'no-store', headers:user ? {'X-Omni-User':user.id} : {}});
      if (response.ok) next = await response.json();
    } catch { /* A static preview or an offline copy can use the browser cache. */ }
  }
  if (stamp === version) ledger = user?.protected ? next : next || saved('study-ledger-v1');
}

export function setLedger(next) {
  version++;
  ledger = next;
}

const entriesOn = day => (ledger?.entries || []).filter(e => e.day === day && e.end > e.start)
  .sort((a,b) => a.start - b.start || a.end - b.end);
const minutes = list => list.reduce((sum, row) => sum + row.end - row.start, 0);

function courseData() {
  const stats = saved('quiz-ledger.stats.v1', {});
  const sem = saved('quiz-ledger.prefs.v1', {}).semester || catalog?.default_semester;
  const term = catalog?.semesters.find(s => s.id === sem) || catalog?.semesters[0];
  const banks = sem === 'local-banks' && saved('quiz-ledger.banks.v1', []);
  const imported = Array.isArray(banks) && banks.filter(b => b?.course && typeof b.id === 'string' &&
    Array.isArray(b.questions) && b.questions.length).map(b => {
    const counts = {};
    for (const q of b.questions) {
      if (QL.types.get(q?.type)) counts[q.type] = (counts[q.type] || 0) + 1;
    }
    return {id:b.id,code:b.course.code,title:b.course.title,counts,local:true};
  });
  return (imported?.length ? imported : term?.courses || []).map(course => {
    const rows = Object.entries(stats).filter(([key, s]) => key.startsWith(course.id+':') && s.a > 0);
    const total = Object.values(course.counts).reduce((a,b) => a+b, 0);
    const attempts = rows.reduce((n,[,s]) => n+s.a, 0);
    const correct = rows.reduce((n,[,s]) => n+s.c, 0);
    const wrong = rows.filter(([,s]) => (s.a-s.c)/s.a > .3).length;
    return { ...course, total, done: rows.length, attempts, correct, wrong };
  });
}

export function meter() {
  const today = dayKey(new Date());
  if (lastToday !== today) {
    if (selected === lastToday) selected = today;
    lastToday = today;
  }
  const week = new Date();
  week.setDate(week.getDate() - (week.getDay() + 7 - (ledger?.settings?.weekStart ?? 1)) % 7);
  let total = 0;
  for (let i=0; i<7; i++) {
    total += minutes(entriesOn(dayKey(week)));
    week.setDate(week.getDate()+1);
  }
  const time = minutes(entriesOn(today)), goal = ledger?.settings?.goal ?? 240;
  $('meter').innerHTML = `<div class="meter__row"><span class="meter__k">${t('今日','Today')}</span>
    <span class="meter__v">${duration(time)}</span></div>
    <div class="meter__row"><span class="meter__k">${t('本周','This week')}</span>
    <span class="meter__v">${duration(total)}</span></div>
    ${goal ? `<div class="meter__bar"><i style="width:${Math.min(100,time/goal*100)}%"></i></div>
    <div class="meter__note">${t('每日目标','Daily goal')} · ${duration(goal)}</div>` : ''}`;
}

function tile(href,label,value,detail) {
  return `<a class="tile" href="${href}"><div class="tile__k">${label}</div>
    <div class="tile__v">${value}</div><div class="tile__d">${detail}</div></a>`;
}

function courseCard(c, i) {
  const meta = Object.entries(c.counts).filter(([,n])=>n).map(([type,n]) => QL.t('type.'+type) + ' ' + n).join(' · ');
  return `<a class="course" href="#/quiz/course/${encodeURIComponent(c.id)}" style="--c:var(--cat-${i%5+1})">
    <span class="course__top"><span class="course__code">${h(c.code)}</span></span>
    <span class="course__title">${h(c.title)}</span>
    <span class="course__meta">${meta}</span>
    <span class="course__bar"><i style="width:${100*c.done/c.total}%"></i></span>
    <span class="course__stats">
      <span><b>${c.done}</b>/ ${c.total} ${QL.t('home.done')}</span>
      <span><b>${c.attempts ? Math.round(c.correct/c.attempts*100)+'%' : '—'}</b>${QL.t('home.accuracy')}</span>
      <span><b>${c.wrong}</b>${QL.t('home.wrong')}</span>
    </span></a>`;
}

function schedule(now) {
  const today = dayKey(now), active = selected === today;
  const time = active ? now.getHours()*60 + now.getMinutes() : -1;
  const start = new Date(selected+'T12:00:00');
  start.setDate(start.getDate() - (start.getDay() + 7 - (ledger?.settings?.weekStart ?? 1)) % 7);
  const days = Array.from({ length:7 }, (_,i) => {
    const day = new Date(start);
    day.setDate(day.getDate()+i);
    const key = dayKey(day);
    const name = day.toLocaleDateString(t('zh-CN','en-AU'), {weekday:'short'});
    return `<button class="day" aria-label="${key} ${name}" data-day="${key}" aria-pressed="${selected===key}"
       ${today === key ? 'aria-current="date"' : ''}><span>${name}</span>
       <b>${day.getDate()}</b>${entriesOn(key).length ? '<i></i>' : ''}</button>`;
  });
  const list = entriesOn(selected);
  const next = list.find(item => item.start > time);
  const rows = list.map(item => {
    const current = item.start <= time && time < item.end;
    const state = !active ? '' : current ? t('进行中','Now') : item === next ? t('下一项','Next') : '';
    const details = [item.activityName,item.note].filter(Boolean).join(' · ');
    return `<a class="read-row${current ? ' current':''}" href="#/calendar/edit/${encodeURIComponent(item.id)}">
      <span class="when">${clock(item.start)}–${clock(item.end)}</span>
      <span class="read-title">${h(item.itemName || item.activityName || t('记录','Entry'))}
      ${details ? '<small>'+h(details)+'</small>' : ''}</span>
      ${state ? '<span class="tag tag--course">'+state+'</span>' : ''}</a>`;
  }).join('');
  return `<section class="panel" id="schedule">
    <div class="panel__head">
      <h3 class="panel__title">${active ? t('今日计划','Today’s schedule') : selected}</h3>
      <div class="record-links"><div class="segmented">
        <button data-step="-7" aria-label="${t('上周','Previous week')}">‹</button>
        <button data-step="0">${t('今天','Today')}</button>
        <button data-step="7" aria-label="${t('下周','Next week')}">›</button>
      </div><a class="linkbtn" href="#/calendar/day/${selected}">${t('打开日历','Calendar')} →</a></div>
    </div>
    <div class="week">${days.join('')}</div>
    <div class="agenda">${rows || `<div class="no-entries">${t('暂无安排','Nothing scheduled')}
      <a class="linkbtn" href="#/calendar/new/${selected}">＋ ${t('添加计划','Add entry')}</a></div>`}</div>
  </section>`;
}

export function selectDay(el) {
  if (el.dataset.day) selected = el.dataset.day;
  else {
    const d = new Date(selected+'T12:00:00');
    const shift = Number(el.dataset.step);
    d.setDate(d.getDate()+shift);
    selected = dayKey(shift ? d : new Date());
  }
  overview(true);
  const selector = el.dataset.day ? '[data-day="'+selected+'"]' : '[data-step="'+el.dataset.step+'"]';
  $('view').querySelector(selector)?.focus({preventScroll:true});
}

export function overview(keep = false) {
  const now = new Date();
  const date = now.toLocaleDateString(t('zh-CN','en-AU'), {dateStyle:'full'});
  const courses = courseData();
  const total = courses.reduce((n,c) => n+c.total, 0);
  const solved = courses.reduce((n,c) => n+c.done, 0);
  const round = saved('quiz-ledger.round.v1');
  const records = allRecords();
  const wrong = courses.reduce((n,c) => n+c.wrong, 0);
  heading(t('总览','Overview'), date,
    `<a class="btn" href="#/learning/blog/new">${t('写 Blog','Write a post')}</a>
     <a class="btn btn--solid" href="#/calendar/new/${selected}">＋ ${t('新建计划','New entry')}</a>`);
  const view = $('view');
  view.classList.toggle('is-still', keep);
  view.innerHTML = `<div class="pad stack">
    ${schedule(now)}
    ${mailPanel()}
    <div id="experiment-summary"></div>
    <section class="panel" id="learning">
      <div class="panel__head"><h3 class="panel__title">${t('学习记录与反思','Learning & reflections')}</h3>
        <div class="record-links"><a class="linkbtn" href="#/learning/blog">Blog →</a>
        <a class="linkbtn" href="#/learning/conference">${t('会议记录','Conferences')} →</a></div>
      </div>
      ${recordList(records.slice(0,5)) || '<a class="read-row" href="#/learning/conference">NeurIPS 2026 →</a>'}
    </section>
    <section class="panel" id="practice">
      <div class="panel__head"><h3 class="panel__title">${t('刷题平台','Practice')}</h3>
        <div class="record-links">${round ? `<a class="btn btn--sm btn--solid" href="#/quiz/quiz">${QL.t('home.resumeBtn')}</a>` : ''}
          <a class="linkbtn" href="#/quiz/home">${t('进入题库','Question banks')} →</a>
        </div>
      </div>
      <div class="tiles">
        ${tile('#/quiz/home', t('课程','Courses'), courses.length, courses[0]?.local ? t('我的题库','My banks') : t('本学期','This semester'))}
        ${tile('#/quiz/home', QL.t('home.total'), total, t('当前题库','Current banks'))}
        ${tile('#/quiz/stats', QL.t('home.attempted'), solved, QL.t('home.ofTotal', {p:total ? Math.round(100*solved/total) : 0}))}
        ${tile('#/quiz/wrong', t('错题','Mistakes'), wrong, t('查看错题集','Review mistakes'))}
      </div>
      <div class="courses">${courses.map(courseCard).join('')}</div>
    </section>
    </div>`;
  experiments($('experiment-summary'));
}
