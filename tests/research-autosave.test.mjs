// Autosave state machine (public/research/api.js) against an in-memory server with
// optimistic versions. Covers P0-1: a draft the user discarded must never be saved.
import test from 'node:test';
import assert from 'node:assert/strict';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const store = new Map();
globalThis.localStorage = {
  getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)),
  removeItem: k => store.delete(k), clear: () => store.clear(),
  get length() { return store.size; }, key: i => [...store.keys()][i] ?? null
};
globalThis.window = { omniUser: { id: 'u1' } };
globalThis.location = { reload() { throw new Error('unexpected reload'); } };

// One item on a fake server. `gate` holds a PUT open until released.
function server(initial) {
  const s = { item: { ...initial }, puts: [], offline: false, gate: null };
  globalThis.fetch = async (url, init = {}) => {
    const json = (status, value) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
    if (s.offline) throw new TypeError('network');
    if ((init.method || 'GET') === 'GET') return json(200, s.item);
    const body = JSON.parse(init.body);
    s.puts.push({ body, user: init.headers['X-Omni-User'] });
    if (s.gate) await s.gate;
    if (body.version !== s.item.version) return json(409, { error: 'conflict' });
    s.item = { ...s.item, title: body.title, body: body.body, version: s.item.version + 1, updated: 2 };
    return json(200, { version: s.item.version, updated: 2 });
  };
  // Another window saves a newer version.
  s.elsewhere = text => { s.item = { ...s.item, body: { text }, version: s.item.version + 1 }; };
  return s;
}

const R = await import('../public/research/api.js');
const entry = () => ({ id: 'note-autosave', kind: 'note', title: 'T', parent: null, body: { text: 'v1' }, version: 1 });
const draftKey = 'omni.research.draft.u1.note-autosave#' + R.draftTab;

test('loading the newer version discards the stale edit; leaving does not resubmit it', async () => {
  localStorage.clear(); window.omniUser = { id: 'u1' };
  const s = server(entry());
  const statuses = [];
  const saver = R.autosaver(entry(), { delay: 10, onStatus: x => statuses.push(x) });
  s.elsewhere('A saved this');                         // window A
  saver.update({ body: { text: 'B stale edit' } });    // window B edits the old version
  await saver.flush();
  assert.equal(saver.conflict, true);
  assert.equal(statuses.at(-1), 'conflict');
  assert.ok(localStorage.getItem(draftKey), 'unresolved edit is kept as a local draft');
  const fresh = await saver.reload();                  // 「载入新版本」
  assert.equal(fresh.body.text, 'A saved this');
  assert.equal(saver.dirty, false);
  assert.equal(saver.conflict, false);
  assert.equal(localStorage.getItem(draftKey), null, 'discarded draft is removed');
  const before = s.puts.length;
  await saver.flush();                                 // view.leave()
  await wait(40);
  assert.equal(s.puts.length, before, 'no request after the edit was discarded');
  assert.equal(s.item.body.text, 'A saved this');
  // New edits after loading are saved on top of the newer version.
  saver.update({ body: { text: 'A saved this + B' } });
  await saver.flush();
  assert.equal(s.item.body.text, 'A saved this + B');
  assert.equal(s.item.version, 3);
});

test('a retry timer from before a discard never fires', async () => {
  localStorage.clear();
  const s = server(entry());
  const saver = R.autosaver(entry(), { delay: 5, retry: 20 });
  s.offline = true;
  saver.update({ body: { text: 'will be discarded' } });
  await saver.flush();                                 // offline: retry scheduled
  s.offline = false;
  await saver.discard();
  await wait(120);
  assert.equal(s.puts.length, 0);
  assert.equal(s.item.body.text, 'v1');
  assert.equal(localStorage.getItem(draftKey), null);
});

test('edits typed while a save is in flight survive a conflict', async () => {
  localStorage.clear();
  const s = server(entry());
  let release;
  s.gate = new Promise(r => { release = r; });
  const saver = R.autosaver(entry(), { delay: 1000 });
  s.elsewhere('other window');
  saver.update({ body: { text: 'first' } });
  const pending = saver.flush();
  await wait(5);
  saver.update({ title: 'Typed meanwhile', body: { text: 'first second' } });
  release(); s.gate = null;
  await pending;
  assert.equal(saver.conflict, true);
  assert.equal(saver.current.body.text, 'first second');
  assert.equal(saver.current.title, 'Typed meanwhile');
  const draft = JSON.parse(localStorage.getItem(draftKey));
  assert.equal(draft.body.text, 'first second');
});

test('typing during a conflict keeps the conflict visible and saves nothing', async () => {
  localStorage.clear();
  const s = server(entry());
  const statuses = [];
  const saver = R.autosaver(entry(), { delay: 5, onStatus: x => statuses.push(x) });
  s.elsewhere('other');
  saver.update({ body: { text: 'x' } });
  await saver.flush();
  const puts = s.puts.length;
  saver.update({ body: { text: 'xy' } });
  await wait(30);
  assert.equal(statuses.at(-1), 'conflict');
  assert.equal(s.puts.length, puts);
  assert.equal(JSON.parse(localStorage.getItem(draftKey)).body.text, 'xy');
});

test('overwrite and save-as-copy are explicit', async () => {
  localStorage.clear();
  const s = server(entry());
  const saver = R.autosaver(entry(), { delay: 5 });
  s.elsewhere('theirs');
  saver.update({ body: { text: 'mine' } });
  await saver.flush();
  assert.equal(saver.conflict, true);
  await saver.overwrite();                             // 「用本页内容覆盖」
  assert.equal(s.item.body.text, 'mine');
  assert.equal(saver.conflict, false);
  assert.equal(saver.dirty, false);
  assert.equal(localStorage.getItem(draftKey), null);
});

test('a saver never writes into another account after a switch', async () => {
  localStorage.clear(); window.omniUser = { id: 'u1' };
  const s = server(entry());
  const statuses = [];
  const saver = R.autosaver(entry(), { delay: 5, onStatus: x => statuses.push(x) });
  saver.update({ body: { text: 'u1 text' } });
  window.omniUser = { id: 'u2' };
  await saver.flush();
  await wait(20);
  assert.equal(s.puts.length, 0, 'no request with the new account');
  assert.equal(statuses.at(-1), 'signed_out');
  assert.equal(JSON.parse(localStorage.getItem(draftKey)).body.text, 'u1 text', 'draft stays with the first account');
  assert.equal(localStorage.getItem('omni.research.draft.u2.note-autosave#' + R.draftTab), null);
  assert.equal(R.readDraft('note-autosave', 'u2'), null);
  window.omniUser = { id: 'u1' };
});

test('the server never sees a request after stop()', async () => {
  localStorage.clear();
  const s = server(entry());
  const saver = R.autosaver(entry(), { delay: 5 });
  saver.update({ body: { text: 'kept as draft only' } });
  saver.stop();
  await wait(30);
  await saver.flush();
  assert.equal(s.puts.length, 0);
  assert.equal(JSON.parse(localStorage.getItem(draftKey)).body.text, 'kept as draft only');
});

test('ink conflicts merge both windows\' strokes instead of dropping either', async () => {
  const { mergeStrokes, mergeInkBody } = await import('../public/research/ink.js');
  const s = (id, x = 0, color = '#000') => ({ id, color, points: [[x, 0, 0.5]] });
  const base = [s('a'), s('b'), s('c')];
  const ours = [s('a', 5), s('c'), s('n1')];                 // moved a, erased b, drew n1
  const theirs = [s('a'), s('b'), s('c', 0, '#f00'), s('t1')]; // recoloured c, drew t1
  assert.deepEqual(mergeStrokes(base, ours, theirs).map(x => [x.id, x.points[0][0], x.color]),
    [['a', 5, '#000'], ['c', 0, '#f00'], ['t1', 0, '#000'], ['n1', 0, '#000']]);
  const pdf = mergeInkBody({ mode: 'pdf', pages: { 7: [s('a')] } }, { mode: 'pdf', pages: { 7: [s('a'), s('o')] } },
    { mode: 'pdf', pages: { 7: [s('a')], 2: [s('t')] } });
  assert.deepEqual(Object.fromEntries(Object.entries(pdf.pages).map(([k, v]) => [k, v.map(x => x.id)])), { 2: ['t'], 7: ['a', 'o'] });
  const pages = mergeInkBody({ pages: [{ bg: 'lined', strokes: [] }] },
    { pages: [{ bg: 'lined', strokes: [s('o')] }, { bg: 'grid', strokes: [s('p')] }] },
    { pages: [{ bg: 'dots', strokes: [s('t')] }] });
  assert.deepEqual(pages.pages.map(p => [p.bg, p.strokes.map(x => x.id)]), [['dots', ['t', 'o']], ['grid', ['p']]]);
});

test('P1-03: drafts belong to one window; a save here never removes another window\'s draft', async () => {
  localStorage.clear(); window.omniUser = { id: 'u1' };
  const other = 'omni.research.draft.u1.note-autosave#othertab';
  const s = server(entry());
  // Another open window (alive) holds an unsaved conflict draft of the same item.
  localStorage.setItem('omni.research.live.othertab', JSON.stringify({ page: 'x', at: Date.now() }));
  localStorage.setItem(other, JSON.stringify({ body: { text: 'theirs pending' }, base: 1, at: 5 }));
  assert.equal(R.readDraft('note-autosave'), null, 'a live window\'s draft is not offered here');
  const saver = R.autosaver(entry(), { delay: 5 });
  saver.update({ body: { text: 'mine' } });
  assert.equal(JSON.parse(localStorage.getItem(draftKey)).body.text, 'mine');
  await saver.flush();
  assert.equal(s.item.body.text, 'mine');
  assert.equal(localStorage.getItem(draftKey), null, 'this window\'s confirmed draft is cleared');
  assert.equal(JSON.parse(localStorage.getItem(other)).body.text, 'theirs pending', 'the other window\'s draft is kept');
  // The other window closes: its draft is offered to the next window that opens the item.
  localStorage.removeItem('omni.research.live.othertab');
  const found = R.readDraft('note-autosave');
  assert.equal(found.body.text, 'theirs pending');
  assert.equal(found.key, other);
  // Parking moves it out of any window's slot until it is kept or discarded.
  const parked = R.parkDraft('note-autosave', found);
  assert.equal(localStorage.getItem(other), null);
  assert.equal(R.readDraft('note-autosave').key, parked.key);
  R.clearDraft('note-autosave', undefined, parked.key);
  assert.equal(R.readDraft('note-autosave'), null);
  // A draft written by an older Omni (one key per item) is still found.
  localStorage.setItem('omni.research.draft.u1.note-autosave', JSON.stringify({ body: { text: 'legacy' }, base: 1, at: 1 }));
  assert.equal(R.readDraft('note-autosave').body.text, 'legacy');
  // clearDraft refuses a key of another item.
  R.clearDraft('note-autosave', undefined, 'omni.research.draft.u1.note-other');
  assert.equal(R.readDraft('note-autosave').key, 'omni.research.draft.u1.note-autosave');
});

test('P1-07: out of storage stops automatic retries, keeps the draft and retries on the next edit', async () => {
  localStorage.clear(); window.omniUser = { id: 'u1' };
  const s = server(entry());
  const real = globalThis.fetch;
  let full = true, puts = 0;
  globalThis.fetch = async (url, init = {}) => {
    if ((init.method || 'GET') === 'PUT') { puts++; if (full) return new Response('{"error":"quota"}', { status: 507, headers: { 'Content-Type': 'application/json' } }); }
    return real(url, init);
  };
  const states = [];
  const saver = R.autosaver(entry(), { delay: 5, retry: 5, onStatus: st => states.push(st) });
  saver.update({ body: { text: 'big' } });
  await saver.flush();
  await wait(200);
  assert.equal(puts, 1, 'no automatic retry after 507');
  assert.equal(states.at(-1), 'quota');
  assert.equal(JSON.parse(localStorage.getItem(draftKey)).body.text, 'big');
  full = false;
  saver.update({ body: { text: 'big, after cleaning up' } });
  await saver.flush();
  assert.equal(puts, 2);
  assert.equal(s.item.body.text, 'big, after cleaning up');
  assert.equal(states.at(-1), 'saved');
  assert.equal(localStorage.getItem(draftKey), null);
  globalThis.fetch = real;
});
