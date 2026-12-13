export const $ = id => document.getElementById(id);
export const h = QL.esc;
export const t = (zh, en) => QL.lang === 'zh' ? zh : en;
export const local = ['127.0.0.1', 'localhost'].includes(location.hostname);

export function saved(key, fallback = null) {
  try { return JSON.parse((window.omniStorage || localStorage).getItem(key)) ?? fallback; }
  catch { return fallback; }
}

export function heading(title, subtitle = '', actions = '') {
  $('heading').hidden = false;
  $('title').textContent = title;
  $('subtitle').textContent = subtitle;
  $('subtitle').hidden = !subtitle;
  $('actions').innerHTML = actions;
}

export const pad = n => String(n).padStart(2,'0');
export const dayKey = d => [d.getFullYear(), pad(d.getMonth()+1), pad(d.getDate())].join('-');
export const clock = n => pad(Math.floor(n / 60)) + ':' + pad(n % 60);
export const duration = n => {
  const hr = Math.floor(n / 60), min = n % 60;
  return [hr && hr + t(' 小时', 'h'), (min || !hr) && min + t(' 分钟','m')].filter(Boolean).join(' ');
};
