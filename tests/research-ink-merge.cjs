// Round 2, P1-01 and P1-02: handwriting saved from two windows of one account.
// P1-01  B draws and saves, A draws and saves, B draws again: after the automatic merge
//        all three strokes are on the server and still there after reopening.
// P1-02  After that merge, one undo in B removes only B's last stroke; A's stroke stays.
// Both for handwriting pages and for ink on a PDF. Every check re-reads the server.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { execFileSync } = require('node:child_process');
const { fixture } = require('./fixture.cjs');

const password = 'research ink merge password';
const tab = (page, name) => page.locator('[data-tab="' + name + '"]').click();
const base = page => page.url().replace(/#.*$/, '');
const api = (page, path, init) => page.evaluate(async ([p, i]) => {
  const r = await fetch('/api/research/' + p, { ...i, headers: { 'Content-Type': 'application/json', 'X-Omni-User': window.omniUser?.id || '' } });
  return r.status === 204 ? null : r.json();
}, [path, init || {}]);

async function twoWindows(t) {
  const { page: a, errors } = await fixture(t, false);
  await tab(a, 'account');
  for (const [k, v] of Object.entries({ password, confirm: password })) await a.locator('#password [name=' + k + ']').fill(v);
  await a.locator('#password [type=submit]').click();
  await a.waitForURL(/overview/);
  await tab(a, 'research');
  await a.locator('.rs-root').waitFor();
  const b = await a.context().newPage();
  b.setDefaultTimeout(5000);
  const errorsB = [];
  b.on('pageerror', e => errorsB.push(e.message));
  return { a, b, errors, errorsB };
}

async function stroke(page, canvas, y) {
  const box = await page.locator(canvas).boundingBox();
  await page.mouse.move(box.x + 40, box.y + y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(box.x + 40 + i * 10, box.y + y + i);
  await page.mouse.up();
}

// Wait until the server holds exactly `count` strokes and return their IDs.
async function serverIds(page, read, count) {
  let ids = [];
  for (let i = 0; i < 75; i++) {
    ids = (await read()).map(s => s.id);
    if (ids.length === count) return ids;
    await page.waitForTimeout(200);
  }
  assert.fail(`expected ${count} strokes on the server, found ${JSON.stringify(ids)}`);
}
const settled = page => page.locator('[data-save][data-state=saved]').waitFor({ timeout: 10000 });

test('handwriting pages: B→A→B keeps all strokes, undo after a merge keeps the other window', { timeout: 150000 }, async t => {
  const { a, b, errors, errorsB } = await twoWindows(t);
  await api(a, 'items/ink-merge0001', { method: 'PUT', body: JSON.stringify({ kind: 'ink', title: 'Ink',
    body: { mode: 'pages', pages: [{ bg: 'plain', strokes: [] }] }, version: 0 }) });
  for (const p of [a, b]) {
    await p.goto(base(a) + '#/research/ink/ink-merge0001');
    await p.locator('.rs-ink-page canvas').first().waitFor();
  }
  const canvas = '.rs-ink-page canvas >> nth=0';
  const read = async () => (await api(a, 'items/ink-merge0001')).body.pages[0].strokes;
  await stroke(b, canvas, 60);
  const [b1] = await serverIds(a, read, 1);
  await settled(b);
  await stroke(a, canvas, 160);
  const a1 = (await serverIds(a, read, 2)).find(id => id !== b1);
  await settled(a);
  await stroke(b, canvas, 260);
  const three = await serverIds(a, read, 3);
  await settled(b);
  const b3 = three.find(id => id !== b1 && id !== a1);
  assert.ok(b3, 'B\'s third stroke reached the server');
  // Reopening shows the same three strokes.
  await b.reload();
  await b.locator('.rs-ink-page canvas').first().waitFor();
  assert.deepEqual((await serverIds(a, read, 3)).sort(), [b1, a1, b3].sort());

  // P1-02: undo in B after a merge. Fresh windows, so the merge happens with history in B.
  await b.goto(base(a) + '#/research/library');
  await b.goto(base(a) + '#/research/ink/ink-merge0001');
  await a.goto(base(a) + '#/research/library');
  await a.goto(base(a) + '#/research/ink/ink-merge0001');
  await b.locator('.rs-ink-page canvas').first().waitFor();
  await a.locator('.rs-ink-page canvas').first().waitFor();
  await stroke(b, canvas, 360);              // B4, saved
  const four = await serverIds(a, read, 4);
  const b4 = four.find(id => ![b1, a1, b3].includes(id));
  await settled(b);
  await stroke(a, canvas, 460);              // A5 from the other window (A merges)
  const five = await serverIds(a, read, 5);
  const a5 = five.find(id => ![b1, a1, b3, b4].includes(id));
  await settled(a);
  await stroke(b, canvas, 560);              // B6: conflict in B, merged with A5
  const six = await serverIds(a, read, 6);
  const b6 = six.find(id => ![b1, a1, b3, b4, a5].includes(id));
  await settled(b);
  await b.locator('.rs-ink-bar [data-ink=undo]').click();   // removes B6 only
  assert.deepEqual((await serverIds(a, read, 5)).sort(), [b1, a1, b3, b4, a5].sort());
  await settled(b);
  await b.locator('.rs-ink-bar [data-ink=undo]').click();   // removes B4 only, A5 stays
  assert.deepEqual((await serverIds(a, read, 4)).sort(), [b1, a1, b3, a5].sort());
  await settled(b);
  await b.locator('.rs-ink-bar [data-ink=redo]').click();
  await b.locator('.rs-ink-bar [data-ink=redo]').click();
  assert.deepEqual((await serverIds(a, read, 6)).sort(), [b1, a1, b3, b4, a5, b6].sort());
  await settled(b);
  await b.reload();
  await b.locator('.rs-ink-page canvas').first().waitFor();
  assert.equal(await b.evaluate(() => document.querySelectorAll('.rs-ink-page').length), 1);
  assert.deepEqual((await serverIds(a, read, 6)).sort(), [b1, a1, b3, b4, a5, b6].sort());
  assert.deepEqual([...errors, ...errorsB], []);
});

test('PDF ink: B→A→B keeps all strokes, undo after a merge keeps the other window', { timeout: 150000 }, async t => {
  const { a, b, errors, errorsB } = await twoWindows(t);
  const pdf = join(mkdtempSync(join(tmpdir(), 'omni-ink-merge-')), 'paper.pdf');
  execFileSync('python3', [join(__dirname, 'make_pdf.py'), pdf, '2', 'Synthetic Merge Study']);
  await a.goto(base(a) + '#/research/library');
  const chooser = a.waitForEvent('filechooser');
  await a.locator('[data-act=pdf]').click();
  await (await chooser).setFiles(pdf);
  await a.locator('.rs-row').first().waitFor();
  const paperId = (await api(a, 'items')).items.find(i => i.kind === 'paper').id;
  const openReader = async p => {
    await p.goto(base(a) + `#/research/paper/${paperId}/read`);
    await p.locator('.rs-reader[data-ready]').waitFor({ timeout: 15000 });
    await p.locator('.rs-reader__bar [data-tool=pen]').click();
  };
  const canvas = '.rs-page[data-page="1"] .rs-ink-layer';
  const read = async () => {
    const ink = (await api(a, 'items')).items.find(x => x.kind === 'ink');
    return ink ? (await api(a, 'items/' + ink.id)).body.pages?.['1'] || [] : [];
  };
  const saved = p => p.waitForFunction(() => !document.querySelector('.rs-reader [data-save]')
    || document.querySelector('.rs-reader [data-save]').dataset.state !== 'saving', null, { timeout: 10000 });
  await openReader(b);
  await stroke(b, canvas, 60);
  const [b1] = await serverIds(a, read, 1);
  await openReader(a);
  await stroke(a, canvas, 160);
  const a1 = (await serverIds(a, read, 2)).find(id => id !== b1);
  await stroke(b, canvas, 260);
  const three = await serverIds(a, read, 3);
  const b3 = three.find(id => id !== b1 && id !== a1);
  assert.ok(b3);
  await saved(b);
  // Undo in B after the merge removes B3 only.
  await b.locator('.rs-reader__bar [data-ink=undo]').click();
  assert.deepEqual((await serverIds(a, read, 2)).sort(), [b1, a1].sort());
  await b.locator('.rs-reader__bar [data-ink=redo]').click();
  assert.deepEqual((await serverIds(a, read, 3)).sort(), [b1, a1, b3].sort());
  // One ink item for the PDF, and the strokes survive reopening.
  await openReader(b);
  assert.equal((await api(a, 'items')).items.filter(x => x.kind === 'ink').length, 1);
  assert.deepEqual((await serverIds(a, read, 3)).sort(), [b1, a1, b3].sort());
  assert.deepEqual([...errors, ...errorsB], []);
});
