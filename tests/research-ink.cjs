// P2-2: handwriting tools and the annotated PDF export. Pen, pressure and palm checks here
// use synthetic pointer events in Chromium: they are not an iPad + Apple Pencil test.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, readFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { execFileSync } = require('node:child_process');
const { fixture } = require('./fixture.cjs');

const password = 'research ink password';
const tab = (page, name) => page.locator('[data-tab="' + name + '"]').click();
const base = page => page.url().replace(/#.*$/, '');
const api = (page, path) => page.evaluate(async p => (await fetch('/api/research/' + p, { headers: { 'X-Omni-User': window.omniUser?.id || '' } })).json(), path);

async function selectText(page, n, phrase) {
  await page.locator(`.rs-page[data-page="${n}"] .textLayer span`, { hasText: phrase }).first().waitFor();
  await page.evaluate(([n, text]) => {
    const span = [...document.querySelectorAll(`.rs-page[data-page="${n}"] .textLayer span`)].find(s => s.textContent.includes(text));
    const node = span.firstChild, start = node.textContent.indexOf(text);
    const range = document.createRange();
    range.setStart(node, start); range.setEnd(node, start + text.length);
    document.getSelection().removeAllRanges(); document.getSelection().addRange(range);
    span.closest('.rs-pdf__pages').dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  }, [n, phrase]);
  await page.locator('.rs-selmenu:not([hidden])').waitFor();
}

// The saved strokes of page 7, once the autosave has caught up with `ok`.
async function savedStrokes(page, ok) {
  let strokes = null;
  for (let i = 0; i < 60; i++) {
    const ink = (await api(page, 'items')).items.find(x => x.kind === 'ink');
    if (ink) {
      strokes = (await api(page, 'items/' + ink.id)).body.pages?.['7'] || [];
      if (ok(strokes)) return strokes;
    }
    await page.waitForTimeout(200);
  }
  assert.fail('ink not saved as expected: ' + JSON.stringify(strokes));
}

test('partial eraser, undo/redo, lasso scaling, palm rejection and the annotated PDF export', { timeout: 180000 }, async t => {
  const { page, errors } = await fixture(t, false);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await tab(page, 'account');
  for (const [k, v] of Object.entries({ password, confirm: password })) await page.locator('#password [name=' + k + ']').fill(v);
  await page.locator('#password [type=submit]').click();
  await page.waitForURL(/overview/);
  await tab(page, 'research');
  const pdf = join(mkdtempSync(join(tmpdir(), 'omni-ink-')), 'paper.pdf');
  execFileSync('python3', [join(__dirname, 'make_pdf.py'), pdf, '10', 'Synthetic Ink Study']);
  await page.goto(base(page) + '#/research/library');
  const chooser = page.waitForEvent('filechooser');
  await page.locator('[data-act=pdf]').click();
  await (await chooser).setFiles(pdf);
  await page.locator('.rs-row').first().waitFor();
  const paperId = (await api(page, 'items')).items.find(i => i.kind === 'paper').id;
  await page.goto(base(page) + `#/research/paper/${paperId}/read`);
  await page.locator('.rs-reader[data-ready]').waitFor({ timeout: 15000 });
  await page.locator('input[data-page]').fill('7');
  await page.locator('input[data-page]').press('Enter');
  await page.waitForFunction(() => document.querySelector('input[data-page]').value === '7');

  await selectText(page, 7, 'Krill swarms scatter sound');
  await page.locator('.rs-selmenu [data-hl=yellow]').click();
  await page.locator('.rs-page[data-page="7"] .rs-hl--highlight').first().waitFor();
  await selectText(page, 7, 'strongly at 120 kHz');
  await page.locator('.rs-selmenu [data-sel=underline]').click();
  await page.locator('.rs-page[data-page="7"] .rs-hl--underline').first().waitFor();

  // One straight pen stroke across the lower part of page 7.
  await page.locator('.rs-page[data-page="7"]').scrollIntoViewIfNeeded();
  const box = await page.locator('.rs-page[data-page="7"] .rs-ink-layer').boundingBox();
  const y = box.y + box.height * 0.75, x0 = box.x + 80;
  await page.locator('.rs-reader__bar [data-tool=pen]').click();
  await page.mouse.move(x0, y);
  await page.mouse.down();
  for (let i = 1; i <= 24; i++) await page.mouse.move(x0 + i * 8, y);
  await page.mouse.up();
  let strokes = await savedStrokes(page, s => s.length === 1);
  const firstPoints = strokes[0].points.length;

  // The partial eraser cuts it in two; the whole-stroke eraser would remove it.
  await page.locator('.rs-reader__bar [data-tool="erase-part"]').click();
  await page.mouse.click(x0 + 96, y);
  strokes = await savedStrokes(page, s => s.length === 2);
  assert.ok(strokes.every(s => s.points.length > 1 && s.points.length < firstPoints));
  assert.notEqual(strokes[0].id, strokes[1].id);

  // Undo restores the single stroke, redo cuts it again.
  await page.locator('.rs-reader__bar [data-ink=undo]').click();
  await savedStrokes(page, s => s.length === 1 && s[0].points.length === firstPoints);
  await page.locator('.rs-reader__bar [data-ink=redo]').click();
  await savedStrokes(page, s => s.length === 2);

  // Lasso both pieces and enlarge them: the selection grows around its centre.
  await page.locator('.rs-reader__bar [data-tool=lasso]').click();
  await page.mouse.move(x0 - 20, y - 30);
  await page.mouse.down();
  for (const [dx, dy] of [[230, -30], [230, 30], [-20, 30], [-20, -30]]) await page.mouse.move(x0 + dx, y + dy, { steps: 4 });
  await page.mouse.up();
  await page.locator('.rs-reader__bar [data-ink=grow]:not([hidden])').click();
  const grown = await savedStrokes(page, s => s.length === 2 && s.every(x => x.width > 2.2));
  const span = s => Math.max(...s.flatMap(x => x.points.map(p => p[0]))) - Math.min(...s.flatMap(x => x.points.map(p => p[0])));
  assert.ok(span(grown) > span(strokes) * 1.1, 'the selection was scaled');

  // Synthetic pen with pressure, and a resting palm while the pen is down (非实机).
  await page.locator('.rs-reader__bar [data-tool=pen]').click();
  await page.evaluate(([x, y]) => {
    const c = document.querySelector('.rs-page[data-page="7"] .rs-ink-layer');
    const fire = (type, pointerType, px, py, pressure, pointerId) =>
      c.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType, pointerId, clientX: px, clientY: py, pressure, isPrimary: true }));
    fire('pointerdown', 'pen', x, y - 60, 0.8, 7);
    for (let i = 1; i <= 10; i++) fire('pointermove', 'pen', x + i * 6, y - 60, 0.8, 7);
    // The palm lands while the pen is down, and again just after it lifts.
    fire('pointerdown', 'touch', x + 40, y - 20, 0.5, 9);
    for (let i = 1; i <= 5; i++) fire('pointermove', 'touch', x + 40 + i * 6, y - 20, 0.5, 9);
    fire('pointerup', 'touch', x + 70, y - 20, 0, 9);
    fire('pointerup', 'pen', x + 60, y - 60, 0, 7);
    fire('pointerdown', 'touch', x + 40, y - 10, 0.5, 10);
    fire('pointermove', 'touch', x + 90, y - 10, 0.5, 10);
    fire('pointerup', 'touch', x + 90, y - 10, 0, 10);
  }, [x0, y]);
  strokes = await savedStrokes(page, s => s.length === 3);
  assert.ok(strokes[2].points.every(p => p[2] === 0.8), 'pen pressure is stored');
  await page.waitForTimeout(400);
  assert.equal((await savedStrokes(page, s => s.length >= 3)).length, 3, 'the palm drew nothing');
  await page.locator('.rs-reader__bar [data-tool=none]').click();

  // Export: a new PDF whose page 7 carries Highlight and Ink annotations; the stored file is unchanged.
  const download = page.waitForEvent('download');
  await page.locator('.rs-reader__bar [data-act=export-pdf]').click();
  const file = await download;
  assert.match(file.suggestedFilename(), /批注版\.pdf$|annotated\.pdf$/);
  const bytes = readFileSync(await file.path());
  assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
  const sha = (await api(page, 'items')).items.find(i => i.kind === 'attachment').id;
  const check = await page.evaluate(async ([b64, attachmentId]) => {
    const { open } = await import(new URL('research/pdf.js', location.href).href);
    const kinds = async data => {
      const doc = await open(data).promise;
      const list = await (await doc.getPage(7)).getAnnotations();
      return list.map(a => a.subtype).sort();
    };
    const exported = await kinds(Uint8Array.from(atob(b64), c => c.charCodeAt(0)));
    const att = await (await fetch('/api/research/items/' + attachmentId, { headers: { 'X-Omni-User': window.omniUser.id } })).json();
    const original = await (await fetch('/api/research/files/' + att.body.sha256, { headers: { 'X-Omni-User': window.omniUser.id } })).arrayBuffer();
    return { exported, original: await kinds(new Uint8Array(original)) };
  }, [bytes.toString('base64'), sha]);
  assert.ok(check.exported.includes('Highlight'), check.exported.join(','));
  assert.equal(check.exported.filter(k => k === 'Ink').length, 3 + 1, 'three strokes and one underline: ' + check.exported.join(','));
  assert.deepEqual(check.original, [], 'the stored PDF has no annotations added');
  assert.deepEqual(errors, []);
});
