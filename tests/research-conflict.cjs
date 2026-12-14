// P0-1: two windows edit the same note. A draft the user explicitly discarded is never
// saved again, unresolved edits survive, and handwriting from both windows is merged.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./fixture.cjs');

const password = 'research conflict password';
const tab = (page, name) => page.locator('[data-tab="' + name + '"]').click();

async function signIn(page) {
  await tab(page, 'account');
  for (const [k, v] of Object.entries({ password, confirm: password })) await page.locator('#password [name=' + k + ']').fill(v);
  await page.locator('#password [type=submit]').click();
  await page.waitForURL(/overview/);
}
const api = (page, path, init) => page.evaluate(async ([p, i]) => {
  const r = await fetch('/api/research/' + p, { ...i, headers: { 'Content-Type': 'application/json', 'X-Omni-User': window.omniUser?.id || '' } });
  return r.status === 204 ? null : r.json();
}, [path, init || {}]);
const base = page => page.url().replace(/#.*$/, '');

async function twoWindows(t) {
  const { page: a, errors } = await fixture(t, false);
  await signIn(a);
  await tab(a, 'research');
  await a.locator('.rs-root').waitFor();
  const b = await a.context().newPage();
  b.setDefaultTimeout(5000);
  await b.goto(base(a) + '#/research/library');
  await b.locator('.rs-root').waitFor();
  const errorsB = [];
  b.on('pageerror', e => errorsB.push(e.message));
  return { a, b, errors, errorsB };
}

async function openNote(page, id) {
  await page.goto(base(page) + '#/research/note/' + id);
  await page.locator('.rs-editor .rs-source').waitFor();
}
async function type(page, text) {
  const area = page.locator('.rs-editor .rs-source');
  await area.evaluate(el => { el.focus(); el.selectionStart = el.selectionEnd = el.value.length; });
  await area.pressSequentially(text, { delay: 2 });
}

test('loading the newer version discards the stale draft for good', { timeout: 120000 }, async t => {
  const { a, b, errors, errorsB } = await twoWindows(t);
  await api(a, 'items/note-conflict01', { method: 'PUT', body: JSON.stringify({ kind: 'note', title: 'Shared', body: { text: 'start' }, version: 0 }) });
  await openNote(a, 'note-conflict01');
  await b.goto(base(a) + '#/research/note/note-conflict01');
  await b.locator('.rs-editor .rs-source').waitFor();

  await type(a, ' + A new');
  await a.locator('.rs-editor .rs-save[data-state=saved]').waitFor({ timeout: 8000 });
  await a.waitForFunction(() => document.querySelector('.rs-save')?.dataset.state === 'saved');
  await type(b, ' + B stale');
  await b.locator('.rs-conflict:not([hidden])').waitFor({ timeout: 8000 });

  // Typing on keeps the conflict visible and sends nothing.
  const puts = [];
  b.on('request', r => { if (r.method() === 'PUT' && r.url().includes('/api/research/items/')) puts.push(r.postData()); });
  await type(b, '!');
  await b.waitForTimeout(1500);
  assert.equal(await b.locator('.rs-conflict').isHidden(), false);
  assert.equal(puts.length, 0);

  await b.locator('.rs-conflict [data-act=theirs]').click();
  await b.locator('dialog.rs-sheet [value=ok]').click();
  await b.waitForFunction(() => document.querySelector('.rs-editor .rs-source').value === 'start + A new');
  assert.equal(await b.locator('.rs-conflict').isHidden(), true);
  assert.equal(await b.evaluate(() => Object.keys(localStorage).filter(k => k.includes('note-conflict01')).length), 0);

  // B leaves; A reloads and still has its own text.
  await b.goto(base(b) + '#/research/library');
  await b.locator('.rs-root').waitFor();
  await b.waitForTimeout(2500);
  assert.equal(puts.length, 0, 'no save after the stale draft was discarded');
  await a.reload();
  await a.locator('.rs-editor .rs-source').waitFor();
  assert.equal(await a.locator('.rs-editor .rs-source').inputValue(), 'start + A new');
  const saved = await api(a, 'items/note-conflict01');
  assert.equal(saved.body.text, 'start + A new');
  assert.equal(saved.version, 2);
  assert.deepEqual([...errors, ...errorsB], []);
});

test('overwrite and save-as-copy are explicit; an open conflict survives closing the window', { timeout: 120000 }, async t => {
  const { a, b, errors, errorsB } = await twoWindows(t);
  for (const id of ['note-conflict02', 'note-conflict03', 'note-conflict04'])
    await api(a, 'items/' + id, { method: 'PUT', body: JSON.stringify({ kind: 'note', title: id, body: { text: 'start' }, version: 0 }) });

  // Overwrite: B's text replaces A's after confirmation; A's version stays in history.
  await openNote(a, 'note-conflict02'); await openNote(b, 'note-conflict02');
  await type(a, ' A'); await a.locator('.rs-save[data-state=saved]').waitFor({ timeout: 8000 });
  await type(b, ' B'); await b.locator('.rs-conflict:not([hidden])').waitFor({ timeout: 8000 });
  await b.locator('.rs-conflict [data-act=mine]').click();
  await b.locator('dialog.rs-sheet [value=ok]').click();
  await b.locator('.rs-save[data-state=saved]').waitFor({ timeout: 8000 });
  assert.equal((await api(a, 'items/note-conflict02')).body.text, 'start B');
  assert.ok((await api(a, 'items/note-conflict02/history')).some(v => v.version === 2));

  // Save a copy: the original keeps A's text, the copy has B's.
  await openNote(a, 'note-conflict03'); await openNote(b, 'note-conflict03');
  await type(a, ' A'); await a.locator('.rs-save[data-state=saved]').waitFor({ timeout: 8000 });
  await type(b, ' B'); await b.locator('.rs-conflict:not([hidden])').waitFor({ timeout: 8000 });
  await b.locator('.rs-conflict [data-act=copy]').click();
  await b.waitForURL(u => !u.href.endsWith('note-conflict03'));
  await b.waitForTimeout(1500);
  assert.equal((await api(a, 'items/note-conflict03')).body.text, 'start A');
  const copies = (await api(a, 'items')).items.filter(i => i.kind === 'note' && i.title.startsWith('note-conflict03') && i.id !== 'note-conflict03');
  assert.equal(copies.length, 1);
  assert.equal((await api(a, 'items/' + copies[0].id)).body.text, 'start B');

  // Unresolved: B closes with the conflict open. Nothing is saved; reopening offers the edit.
  await openNote(a, 'note-conflict04'); await openNote(b, 'note-conflict04');
  await type(a, ' A'); await a.locator('.rs-save[data-state=saved]').waitFor({ timeout: 8000 });
  await type(b, ' B unresolved'); await b.locator('.rs-conflict:not([hidden])').waitFor({ timeout: 8000 });
  b.on('dialog', d => d.accept());
  await b.goto(base(b) + '#/research/notes');
  await b.locator('.rs-root').waitFor();
  await b.waitForTimeout(1500);
  assert.equal((await api(a, 'items/note-conflict04')).body.text, 'start A');
  await openNote(b, 'note-conflict04');
  await b.locator('.rs-stale-draft').waitFor();
  assert.equal(await b.locator('.rs-editor .rs-source').inputValue(), 'start A');
  await b.locator('.rs-stale-draft [data-act=stale-copy]').click();
  await b.locator('.rs-stale-draft').waitFor({ state: 'detached' });
  const kept = (await api(a, 'items')).items.filter(i => i.kind === 'note' && i.title.startsWith('note-conflict04') && i.id !== 'note-conflict04');
  assert.equal(kept.length, 1);
  assert.equal((await api(a, 'items/' + kept[0].id)).body.text, 'start B unresolved');
  assert.equal((await api(a, 'items/note-conflict04')).body.text, 'start A');
  assert.deepEqual([...errors, ...errorsB], []);
});

test('handwriting from two windows is merged, not overwritten', { timeout: 120000 }, async t => {
  const { a, b, errors, errorsB } = await twoWindows(t);
  await api(a, 'items/ink-conflict01', { method: 'PUT', body: JSON.stringify({ kind: 'ink', title: 'Ink',
    body: { mode: 'pages', pages: [{ bg: 'plain', strokes: [] }] }, version: 0 }) });
  for (const p of [a, b]) {
    await p.goto(base(a) + '#/research/ink/ink-conflict01');
    await p.locator('.rs-ink-page canvas').first().waitFor();
  }
  async function draw(page, y) {
    const box = await page.locator('.rs-ink-page canvas').first().boundingBox();
    await page.mouse.move(box.x + 40, box.y + y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) await page.mouse.move(box.x + 40 + i * 10, box.y + y + i);
    await page.mouse.up();
  }
  await draw(a, 60);
  await a.locator('[data-save][data-state=saved]').waitFor({ timeout: 8000 });
  await draw(b, 160);
  await b.waitForFunction(async () => {
    const r = await fetch('/api/research/items/ink-conflict01', { headers: { 'X-Omni-User': window.omniUser.id } });
    return (await r.json()).body.pages[0].strokes.length === 2;
  }, null, { timeout: 10000 });
  await b.locator('[data-save][data-state=saved]').waitFor({ timeout: 8000 });
  assert.deepEqual([...errors, ...errorsB], []);
});
