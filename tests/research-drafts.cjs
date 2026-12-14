// Round 2, P1-03: local drafts belong to one window. A successful save in window A never
// deletes the unsaved conflict draft of window B; B gets it back after a reload, and a new
// window gets it back after B was closed. Notes, Markdown documents and notebooks.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./fixture.cjs');

const password = 'research drafts password';
const tab = (page, name) => page.locator('[data-tab="' + name + '"]').click();
const base = page => page.url().replace(/#.*$/, '');
const api = (page, path, init) => page.evaluate(async ([p, i]) => {
  const r = await fetch('/api/research/' + p, { ...i, headers: { 'Content-Type': 'application/json', 'X-Omni-User': window.omniUser?.id || '' } });
  return r.status === 204 ? null : r.json();
}, [path, init || {}]);

async function windows(t) {
  const { page: a, errors } = await fixture(t, false);
  await tab(a, 'account');
  for (const [k, v] of Object.entries({ password, confirm: password })) await a.locator('#password [name=' + k + ']').fill(v);
  await a.locator('#password [type=submit]').click();
  await a.waitForURL(/overview/);
  await tab(a, 'research');
  await a.locator('.rs-root').waitFor();
  const all = [...errors];
  const open = async () => {
    const p = await a.context().newPage();
    p.setDefaultTimeout(5000);
    p.on('pageerror', e => all.push(e.message));
    p.on('dialog', d => d.accept());
    return p;
  };
  return { a, open, errors: () => [...errors, ...all] };
}
// Drafts of an item, as stored in this browser (all windows share localStorage).
const drafts = (page, id) => page.evaluate(id => Object.keys(localStorage).filter(k => k.includes('.' + id + '#') || k.endsWith('.' + id))
  .map(k => JSON.parse(localStorage.getItem(k))), id);

async function type(page, text) {
  const area = page.locator('.rs-editor .rs-source');
  await area.evaluate(el => { el.focus(); el.selectionStart = el.selectionEnd = el.value.length; });
  await area.pressSequentially(text, { delay: 2 });
}

for (const [kind, route, reopen] of [['note', 'note', 'reload'], ['doc', 'doc', 'new window']]) {
  test(`${kind}: a save in another window keeps this window's conflict draft (${reopen})`, { timeout: 150000 }, async t => {
    const { a, open, errors } = await windows(t);
    const id = `${kind}-drafts0001`;
    await api(a, 'items/' + id, { method: 'PUT', body: JSON.stringify({ kind, title: 'Shared ' + kind, body: { text: 'start' }, version: 0 }) });
    let b = await open();
    for (const p of [a, b]) {
      await p.goto(base(a) + `#/research/${route}/${id}`);
      await p.locator('.rs-editor .rs-source').waitFor();
    }
    await type(a, ' A1');
    await a.locator('.rs-save[data-state=saved]').waitFor({ timeout: 8000 });
    await type(b, ' B pending');
    await b.locator('.rs-conflict:not([hidden])').waitFor({ timeout: 8000 });
    assert.ok((await drafts(a, id)).some(d => d.body?.text === 'start B pending'));
    // A saves again, successfully: B's draft must survive.
    await type(a, ' A2');
    await a.waitForFunction(() => document.querySelector('.rs-save')?.dataset.state === 'dirty' || document.querySelector('.rs-save')?.dataset.state === 'saving');
    await a.locator('.rs-save[data-state=saved]').waitFor({ timeout: 8000 });
    await a.waitForTimeout(500);
    assert.equal((await api(a, 'items/' + id)).body.text, 'start A1 A2');
    assert.ok((await drafts(a, id)).some(d => d.body?.text === 'start B pending'), 'B\'s draft survived A\'s save');
    if (reopen === 'reload') await b.reload();
    else { await b.close(); b = await open(); await b.goto(base(a) + `#/research/${route}/${id}`); }
    await b.locator('.rs-stale-draft').waitFor();
    assert.equal(await b.locator('.rs-editor .rs-source').inputValue(), 'start A1 A2');
    await b.locator('.rs-stale-draft [data-act=stale-copy]').click();
    await b.locator('.rs-stale-draft').waitFor({ state: 'detached' });
    const copies = (await api(a, 'items')).items.filter(i => i.kind === kind && i.id !== id);
    assert.equal(copies.length, 1);
    assert.equal((await api(a, 'items/' + copies[0].id)).body.text, 'start B pending');
    assert.equal((await api(a, 'items/' + id)).body.text, 'start A1 A2');
    assert.deepEqual(await drafts(a, id), [], 'the kept draft is gone once it was saved as a copy');
    // A draft of the current version (unsaved, no conflict) is restored after a reload.
    await type(b, ' B offline');
    await b.evaluate(() => { window.__fetch = window.fetch; window.fetch = () => Promise.reject(new TypeError('offline')); });
    await b.locator('.rs-save[data-state=offline]').waitFor({ timeout: 8000 });
    await b.reload();
    await b.locator('.rs-restored').waitFor();
    assert.equal(await b.locator('.rs-editor .rs-source').inputValue(), 'start A1 A2 B offline');
    await b.locator('.rs-save[data-state=saved]').waitFor({ timeout: 8000 });
    assert.equal((await api(a, 'items/' + id)).body.text, 'start A1 A2 B offline');
    assert.deepEqual(await drafts(a, id), []);
    assert.deepEqual(errors(), []);
  });
}

test('notebook: a conflict keeps the draft, offers explicit choices and survives closing the window', { timeout: 150000 }, async t => {
  const { a, open, errors } = await windows(t);
  const id = 'nbk-drafts0001';
  const notebook = { nbformat: 4, nbformat_minor: 5, metadata: {}, cells: [
    { id: 'c1', cell_type: 'code', metadata: {}, execution_count: null, outputs: [], source: 'start' }] };
  await api(a, 'items/' + id, { method: 'PUT', body: JSON.stringify({ kind: 'notebook', title: 'Shared notebook', body: { notebook }, version: 0 }) });
  let b = await open();
  const cell = '.rs-cell--code textarea >> nth=0';
  const typeCell = async (p, text) => {
    await p.locator(cell).evaluate(el => { el.focus(); el.selectionStart = el.selectionEnd = el.value.length; });
    await p.locator(cell).pressSequentially(text, { delay: 2 });
  };
  const source = async () => (await api(a, 'items/' + id)).body.notebook.cells[0].source;
  for (const p of [a, b]) {
    await p.goto(base(a) + '#/research/notebook/' + id);
    await p.locator(cell).waitFor({ timeout: 20000 });
  }
  await typeCell(a, ' A1');
  for (let i = 0; i < 50 && await source() !== 'start A1'; i++) await a.waitForTimeout(200);
  assert.equal(await source(), 'start A1');
  await typeCell(b, ' B pending');
  await b.locator('.rs-conflict:not([hidden])').waitFor({ timeout: 10000 });
  await typeCell(a, ' A2');
  for (let i = 0; i < 50 && await source() !== 'start A1 A2'; i++) await a.waitForTimeout(200);
  assert.equal(await source(), 'start A1 A2');
  await a.waitForTimeout(500);
  assert.ok((await drafts(a, id)).some(d => d.body?.notebook?.cells?.[0]?.source === 'start B pending'), 'B\'s draft survived A\'s save');
  await b.close();
  b = await open();
  await b.goto(base(a) + '#/research/notebook/' + id);
  await b.locator('.rs-stale-draft').waitFor({ timeout: 20000 });
  assert.equal(await b.locator(cell).inputValue(), 'start A1 A2');
  await b.locator('.rs-stale-draft [data-act=stale-copy]').click();
  await b.locator('.rs-stale-draft').waitFor({ state: 'detached' });
  const copies = (await api(a, 'items')).items.filter(i => i.kind === 'notebook' && i.id !== id);
  assert.equal(copies.length, 1);
  assert.equal((await api(a, 'items/' + copies[0].id)).body.notebook.cells[0].source, 'start B pending');
  assert.deepEqual(await drafts(a, id), []);
  // In-session conflict: "overwrite with mine" saves this window's version on top.
  await typeCell(a, ' A3');
  for (let i = 0; i < 50 && await source() !== 'start A1 A2 A3'; i++) await a.waitForTimeout(200);
  await typeCell(b, ' B4');
  await b.locator('.rs-conflict:not([hidden])').waitFor({ timeout: 10000 });
  await b.locator('.rs-conflict [data-act=nb-mine]').click();
  await b.locator('dialog.rs-sheet [value=ok]').click();
  for (let i = 0; i < 50 && await source() !== 'start A1 A2 B4'; i++) await a.waitForTimeout(200);
  assert.equal(await source(), 'start A1 A2 B4');
  assert.deepEqual(errors(), []);
});
