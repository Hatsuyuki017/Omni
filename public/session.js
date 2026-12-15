// Load the active account before any app reads personal data. Keep synchronous
// storage semantics for the original editors, with versioned writes to SQLite.
import { $, local, t } from './shared.js';

export let user;
const keys = ['omni.blog.v1', ...['stats','history','notes','daily','round','prefs','banks'].map(k => 'quiz-ledger.'+k+'.v1')];
const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('omni-session') : null;
const dirty = new Set();
let records, saving, appearanceSaving, pendingAppearance, revision = 0, loading;

export function warning(message) {
  let el = $('sync-warning');
  if (!el) {
    el = document.createElement('div');
    el.id = 'sync-warning';
    el.className = 'fb fb--bad';
    el.setAttribute('role','alert');
    document.body.append(el);
  }
  el.textContent = message;
}

export async function api(path, method = 'GET', data) {
  const headers = user ? {'X-Omni-User':user.id} : {};
  const body = data === undefined ? undefined : JSON.stringify(data);
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch('api/' + path, {method, headers, body, cache:'no-store',
    keepalive: !!body && new Blob([body]).size < 60000});
  if (response.status === 204) return;
  const result = await response.json();
  if (!response.ok) {
    if (result.error === 'signed_out') location.reload();
    throw Error(result.error);
  }
  return result;
}

export function reloadSession(hash) {
  if (hash) history.replaceState(null,'',hash);
  channel?.postMessage({action:'session'});
  location.reload();
}

export async function openSession() {
  if (!local) return {staticMode:true};
  // A plain file server may also be used to preview public/. Never silently
  // fall back to another person's browser cache on a service or network error.
  const response = await fetch('api/session', {cache:'no-store'});
  if (response.status === 404 || (response.ok && response.headers.get('Content-Type')?.startsWith('text/html'))) {
    return {staticMode:true};
  }
  if (!response.ok) throw Error('storage');
  const session = await response.json();
  user = session.user;
  if (!user) return session;
  records = await api('documents');
  window.omniUser = user;
  window.omniStorage = {
    getItem(key) {
      return keys.includes(key) ? records[key]?.body ?? null : localStorage.getItem(key);
    },
    setItem(key, body) {
      if (!keys.includes(key)) throw Error('invalid_document');
      if (this.getItem(key) === body) return;
      records[key] = {body, version:records[key]?.version || 0};
      dirty.add(key);
      queueMicrotask(saveDocuments);
    },
    removeItem(key) { this.setItem(key, null); }
  };
  if (user.owner) {
    // A single migration per key. A tombstone is also a version and prevents
    // old localStorage copies from restoring content the user has deleted.
    const imported = new Map();
    for (const key of keys) {
      let raw;
      try { raw = localStorage.getItem(key); } catch { continue; }
      if (raw === null) continue;
      if (!records[key]) window.omniStorage.setItem(key,raw);
      if (records[key]?.body === raw) imported.set(key,raw);
    }
    if (imported.size) {
      await flushChanges();
      for (const [key,raw] of imported) {
        if (localStorage.getItem(key) === raw) localStorage.removeItem(key);
      }
    }
    if (user.protected) await migrateCalendar();
  }
  return session;
}

async function migrateCalendar() {
  let raw;
  try { raw = localStorage.getItem('study-ledger-v1'); } catch { return; }
  if (!raw) return;
  const headers = {'X-Omni-User':user.id};
  const current = await fetch('api/ledger',{headers,cache:'no-store'});
  if (!current.ok) throw Error('storage');
  if (await current.text() === 'null') {
    const saved = await fetch('api/ledger', {method:'PUT', body:raw, headers:{
      ...headers, 'Content-Type':'application/json', 'If-Match':current.headers.get('ETag')
    }});
    if (!saved.ok) throw Error('storage');
  }
  // The Mac ledger is authoritative whenever it exists.
  if (localStorage.getItem('study-ledger-v1') === raw) localStorage.removeItem('study-ledger-v1');
}

function saveDocuments() {
  if (!dirty.size || saving) return saving;
  saving = (async () => {
    try {
      while (dirty.size) {
        const changes = Object.fromEntries([...dirty].map(k => [k,records[k]]));
        const versions = await api('documents','PUT',changes);
        for (const [k,v] of Object.entries(versions)) {
          records[k].version = v;
          if (records[k].body === changes[k].body) dirty.delete(k);
        }
        channel?.postMessage({action:'documents',uid:user.id});
      }
    } catch (error) {
      warning(error.message === 'conflict'
        ? t('其他窗口已修改记录。本页更改未保存，请先导出备份。','Another window changed these records. Export your unsaved changes before reloading.')
        : t('本机数据库写入失败，请先导出备份。','Could not save to this Mac. Export a backup before reloading.'));
    } finally { saving = null; }
  })();
  return saving;
}

export function saveAppearance(value) {
  if (!user) return;
  pendingAppearance = value;
  revision++;
  if (appearanceSaving) return;
  appearanceSaving = (async () => {
    try {
      while (pendingAppearance) {
        const prefs = pendingAppearance;
        await api('appearance','PUT',prefs);
        channel?.postMessage({action:'appearance',uid:user.id,prefs});
        if (pendingAppearance === prefs) pendingAppearance = null;
      }
    } catch {
      warning(t('外观尚未同步到本机，请重新选择。','Appearance was not saved on this Mac. Please select it again.'));
    } finally { appearanceSaving = null; }
  })();
}

export async function flushChanges() {
  await Promise.all([saveDocuments(),appearanceSaving,window.omniResearchLeaving]);
  if (dirty.size || pendingAppearance) throw Error('storage');
}

export function watchSession(apply) {
  if (channel) channel.onmessage = async ({data}) => {
    if (data.action === 'session') return location.reload();
    if (!user || data.uid !== user.id) return;
    if (data.action === 'appearance' && !pendingAppearance) {
      revision++;
      apply(data.prefs);
    }
    if (data.action === 'documents') {
      try {
        const updates = await api('documents');
        for (const [key,item] of Object.entries(updates)) {
          if (!dirty.has(key) && item.version > (records[key]?.version || 0)) records[key] = item;
        }
      } catch { /* keep last confirmed state */ }
    }
  };
  if (!user) return;
  async function check() {
    if (document.hidden || loading) return;
    const stamp = revision;
    loading = true;
    try {
      const session = await api('session');
      if (session.user?.id !== user.id || session.user.protected !== user.protected) return location.reload();
      if (session.appearance && !pendingAppearance && stamp === revision) apply(session.appearance);
    } catch { /* a temporary outage should not discard work */ }
    finally { loading = false; }
  }
  document.addEventListener('visibilitychange', check);
  addEventListener('pageshow', e => { if (e.persisted) location.reload(); });
  setInterval(check, 5000);
}
