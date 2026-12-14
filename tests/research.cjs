// End-to-end checks for 科研 with a temporary ledger and a synthetic ten-page PDF.
// Nothing leaves 127.0.0.1: the fixture aborts every other request, so Python runs
// from the vendored Pyodide (python3 tools/fetch_pyodide.py) or the test is skipped.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { existsSync, mkdtempSync, readFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { execFileSync } = require('node:child_process');
const { fixture } = require('./fixture.cjs');

const root = join(__dirname, '..');
const pyodide = existsSync(join(root, 'public/vendor/pyodide/pyodide.mjs'));
const ownerPassword = 'research owner password';
const memberPassword = 'research member password';

function makePdf(title = 'Synthetic Krill Acoustics Study') {
  const file = join(mkdtempSync(join(tmpdir(), 'omni-pdf-')), 'paper.pdf');
  execFileSync('python3', [join(__dirname, 'make_pdf.py'), file, '10', title]);
  return file;
}
const tab = (page, name) => page.locator('[data-tab="' + name + '"]').click();
async function submit(page, form, fields) {
  for (const [key, value] of Object.entries(fields)) await page.locator(form + ' [name=' + key + ']').fill(value);
  await page.locator(form + ' [type=submit]').click();
}
async function api(page, path) {
  return page.evaluate(async p => (await fetch('/api/research/' + p, { headers: { 'X-Omni-User': window.omniUser?.id || '' } })).json(), path);
}
async function importPdf(page, file) {
  await page.goto(page.url().replace(/#.*$/, '') + '#/research/library');
  const chooser = page.waitForEvent('filechooser');
  await page.locator('[data-act=pdf]').click();
  await (await chooser).setFiles(file);
  await page.locator('.rs-row').first().waitFor();
}
// Select a phrase inside the PDF text layer, as a mouse drag would.
async function selectText(page, pageNumber, phrase) {
  try { await page.locator(`.rs-page[data-page="${pageNumber}"] .textLayer span`, { hasText: phrase }).first().waitFor(); }
  catch (e) { if (process.env.RS_DEBUG) { await page.screenshot({ path: process.env.RS_DEBUG + '/fail.png' }); console.log(await page.locator(`.rs-page[data-page="${pageNumber}"]`).innerHTML()); } throw e; }
  await page.evaluate(([n, text]) => {
    const span = [...document.querySelectorAll(`.rs-page[data-page="${n}"] .textLayer span`)].find(s => s.textContent.includes(text));
    const node = span.firstChild, start = node.textContent.indexOf(text);
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, start + text.length);
    const sel = document.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    span.closest('.rs-pdf__pages').dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  }, [pageNumber, phrase]);
  await page.locator('.rs-selmenu:not([hidden])').waitFor();
}

test('paper → page 7 highlight → note with math and ink → notebook chart → restored after sign-in', { timeout: 240000 }, async t => {
  const { page, errors } = await fixture(t, false);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await tab(page, 'account');
  await submit(page, '#password', { password: ownerPassword, confirm: ownerPassword });
  await page.waitForURL(/overview/);

  // Import and edit metadata. The title and DOI are read from the PDF itself.
  await tab(page, 'research');
  await page.locator('.rs-root').waitFor();
  await importPdf(page, makePdf());
  const row = page.locator('.rs-row').first();
  assert.match(await row.innerText(), /Synthetic Krill Acoustics Study/);
  await row.locator('a').first().click();
  await page.locator('.rs-paper-head').waitFor();
  const paperId = page.url().match(/paper\/([^/]+)/)[1];
  await page.goto(page.url().replace(/#.*$/, '') + `#/research/paper/${paperId}/info/edit`);
  await page.locator('.rs-meta [name=year]').fill('2024');
  await page.locator('.rs-meta [name=authors]').fill('Ada Lovelace\nAlan Turing');
  await page.locator('.rs-meta [name=tags]').fill('acoustics, krill');
  await page.locator('.rs-meta [type=submit]').click();
  await page.locator('.rs-meta[data-readonly]').waitFor();
  assert.match(await page.locator('.rs-paper-head').innerText(), /Ada Lovelace.*2024/s);

  // Read: jump to page 7 and highlight one sentence.
  await page.locator('.rs-tabs a[href$="/read"]').click();
  await page.locator('.rs-reader[data-ready]').waitFor({ timeout: 10000 });
  assert.equal(await page.locator('[data-total]').innerText(), '/ 10');
  await page.locator('input[data-page]').fill('7');
  await page.locator('input[data-page]').press('Enter');
  await selectText(page, 7, 'Krill swarms scatter sound');
  await page.locator('.rs-selmenu [data-hl=green]').click();
  await page.locator('.rs-page[data-page="7"] .rs-hl--highlight').first().waitFor();

  // Quote another phrase into a new note, then add math.
  await selectText(page, 7, 'strongly at 120 kHz');
  await page.locator('.rs-selmenu [data-sel=quote]').click();
  const source = page.locator('.rs-notes-pane .rs-source');
  await source.waitFor();
  await page.waitForFunction(() => /omni:\/\//.test(document.querySelector('.rs-notes-pane .rs-source')?.value || ''));
  await source.press('End');
  await source.evaluate(el => { el.selectionStart = el.selectionEnd = el.value.length; });
  await source.pressSequentially('\nTarget strength: $TS = 10\\log_{10}\\sigma_{bs}$\n', { delay: 2 });
  await page.locator('.rs-notes-pane .rs-save[data-state=saved]').waitFor({ timeout: 10000 });

  // Handwriting on page 7.
  await page.locator('.rs-reader__bar [data-tool=pen]').click();
  const box = await page.locator('.rs-page[data-page="7"]').boundingBox();
  await page.mouse.move(box.x + 100, box.y + 200);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(box.x + 100 + i * 12, box.y + 200 + Math.sin(i) * 20);
  await page.mouse.up();
  await page.locator('.rs-reader__bar [data-tool=none]').click();
  await page.waitForFunction(async () => {
    const items = await (await fetch('/api/research/items', { headers: { 'X-Omni-User': window.omniUser?.id || '' } })).json();
    return items.items.some(i => i.kind === 'ink');
  }, null, { timeout: 8000 });

  // A linked notebook that makes a chart with real Python.
  if (pyodide) {
    await page.goto(page.url().replace(/#.*$/, '') + `#/research/notebook/new/${paperId}`);
    const cell = page.locator('.rs-cell--code textarea').first();
    await cell.waitFor();
    await cell.fill('import numpy as np, matplotlib.pyplot as plt\nx = np.linspace(0, 6, 50)\nplt.plot(x, np.sin(x))\nplt.title("TS")\nprint("sum", round(float(np.sin(x).sum()), 4))');
    await page.locator('[data-act=run]').click();
    await page.locator('.rs-out--rich img').first().waitFor({ timeout: 180000 });
    assert.match(await page.locator('.rs-cell--code .rs-outputs').first().innerText(), /sum \d/);
    await page.locator('.rs-nb-head [data-save]', { hasText: /已保存|Saved/ }).waitFor({ timeout: 10000 });
  }

  // Sign out and back in; everything is still there and linked.
  await page.goto(page.url().replace(/#.*$/, '') + '#/account');
  await page.locator('#logout').click();
  await page.locator('#login').waitFor();
  await submit(page, '#login', { username: 'jzshang', password: ownerPassword });
  await page.locator('#mail-panel').waitFor();
  await page.goto(page.url().replace(/#.*$/, '') + `#/research/paper/${paperId}/read`);
  await page.locator('.rs-reader[data-ready]').waitFor({ timeout: 10000 });
  try { await page.locator('.rs-page[data-page="7"] .rs-hl').first().waitFor({ timeout: 10000 }); }
  catch (e) { if (process.env.RS_DEBUG) await page.screenshot({ path: process.env.RS_DEBUG + '/fail2.png' }); throw e; }
  assert.equal(await page.locator('input[data-page]').inputValue(), '7');
  assert.equal(await page.locator('.rs-page[data-page="7"] .rs-hl').count() >= 2, true);
  assert.equal(await page.locator('.rs-page[data-page="7"] .rs-ink-layer').count(), 1);
  const preview = page.locator('.rs-notes-pane .rs-preview');
  await page.locator('.rs-notes-pane [data-mode=preview]').click();
  try { await preview.locator('.katex', { hasText: 'log' }).first().waitFor(); }
  catch (e) { if (process.env.RS_DEBUG) { await page.screenshot({ path: process.env.RS_DEBUG + '/fail3.png' }); console.log((await preview.innerHTML()).slice(0, 3000)); } throw e; }
  // The quote jumps back to page 7 after scrolling away.
  await page.locator('input[data-page]').fill('1');
  await page.locator('input[data-page]').press('Enter');
  await page.waitForFunction(() => document.querySelector('input[data-page]').value === '1');
  await preview.locator('a.omni-ref').first().click();
  await page.locator('.rs-page[data-page="7"] .rs-hl.is-flash').first().waitFor();
  await page.waitForFunction(() => document.querySelector('input[data-page]').value === '7');

  const items = (await api(page, 'items')).items;
  const note = items.find(i => i.kind === 'note');
  const ink = items.find(i => i.kind === 'ink');
  assert.equal(note.parent, paperId);
  assert.equal(ink.parent, paperId);
  if (pyodide) {
    const book = items.find(i => i.kind === 'notebook');
    const full = await api(page, 'items/' + book.id);
    assert.ok(full.body.links.includes(paperId));
    assert.ok(full.body.notebook.cells.find(c => c.cell_type === 'code').outputs.some(o => o.data?.['image/png']));
    await page.goto(page.url().replace(/#.*$/, '') + '#/research/notebook/' + book.id);
    await page.locator('.rs-out--rich img').first().waitFor();
    await page.locator('[data-act=restart-all]').click();
    await page.locator('.rs-prompt', { hasText: '[1]' }).waitFor({ timeout: 180000 });
    await page.locator('.rs-out--rich img').first().waitFor({ timeout: 60000 });
  }
  assert.deepEqual(errors, []);
});

test('research data stays with its account', { timeout: 60000 }, async t => {
  const { page, errors } = await fixture(t, false);
  await tab(page, 'account');
  await submit(page, '#password', { password: ownerPassword, confirm: ownerPassword });
  await page.waitForURL(/overview/);
  await tab(page, 'account');
  await page.locator('#connect').waitFor();
  await submit(page, '#member', { username: 'reader', password: memberPassword, confirm: memberPassword });
  await tab(page, 'research');
  await importPdf(page, makePdf('Owner Only Paper'));
  await page.goto(page.url().replace(/#.*$/, '') + '#/account');
  await page.locator('#logout').click();
  await submit(page, '#login', { username: 'reader', password: memberPassword });
  await page.locator('#mail-panel').waitFor();
  await page.goto(page.url().replace(/#.*$/, '') + '#/research/library');
  await page.locator('.rs-library .empty, .rs-list .empty').first().waitFor();
  assert.equal(await page.locator('.rs-row').count(), 0);
  assert.equal((await api(page, 'items')).items.length, 0);
  assert.deepEqual(errors, []);
});

test('research screens fit an iPad and a phone in every section', { timeout: 60000 }, async t => {
  const { page, errors } = await fixture(t, true);
  await page.setViewportSize({ width: 820, height: 1180 });
  await tab(page, 'research');
  await importPdf(page, makePdf());
  await page.locator('.rs-row a').first().click();
  await page.locator('.rs-paper-head').waitFor();
  const base = page.url().replace(/#.*$/, '');
  const paperId = page.url().match(/paper\/([^/]+)/)[1];
  for (const size of [{ width: 820, height: 1180 }, { width: 1180, height: 820 }, { width: 375, height: 812 }]) {
    await page.setViewportSize(size);
    for (const hash of ['', 'library', `paper/${paperId}`, `paper/${paperId}/read`, 'notes', 'docs', 'ink', 'notebooks', 'manage']) {
      await page.goto(base + '#/research/' + hash);
      await page.locator('.rs-stage > *').first().waitFor();
      const overflow = await page.locator('.rs-stage').evaluate(el => el.scrollWidth - el.clientWidth);
      assert.ok(overflow <= 1, `${hash} overflows by ${overflow}px at ${size.width}`);
    }
  }
  for (const palette of ['turing', 'midnight']) {
    await page.evaluate(p => document.documentElement.dataset.palette = p, palette);
    await page.goto(base + `#/research/paper/${paperId}/read`);
    await page.locator('.rs-page[data-page="1"] canvas').first().waitFor();
  }
  assert.deepEqual(errors, []);
});

test('BibTeX, search, Markdown, handwriting pages, notebook interrupt and backup', { timeout: 240000 }, async t => {
  const { page, errors } = await fixture(t, false);
  const base = page.url().replace(/#.*$/, '');
  await tab(page, 'research');
  await importPdf(page, makePdf());
  // BibTeX: one entry matches the imported PDF by DOI and is merged, one is new.
  const bib = join(mkdtempSync(join(tmpdir(), 'omni-bib-')), 'refs.bib');
  require('node:fs').writeFileSync(bib, `@article{krill2026, title={Synthetic Krill Acoustics Study}, author={Lovelace, Ada}, journal={J. Test}, year=2026, doi={10.5555/omni.test.2026}}
@inproceedings{other, title={A {Second} Paper on $\\alpha$ Sounds}, author={Turing, Alan and Hopper, Grace}, booktitle={Proc. Test}, year={2025}}`);
  let chooser = page.waitForEvent('filechooser');
  await page.locator('[data-act=bib-in]').click();
  await (await chooser).setFiles(bib);
  // Same DOI as the imported PDF: the review dialog asks first (default: merge into the existing paper).
  await page.locator("dialog.rs-sheet .rs-dup input[value=merge]").check();
  await page.locator("dialog.rs-sheet button[value=ok]").click();
  await page.locator('.rs-row').nth(1).waitFor();
  assert.equal(await page.locator('.rs-row').count(), 2);
  assert.match(await page.locator('.rs-list').innerText(), /J\. Test/);
  const download = page.waitForEvent('download');
  await page.locator('[data-act=bib-out-all]').click();
  const exported = readFileSync(await (await download).path(), 'utf8');
  assert.match(exported, /doi = \{10\.5555\/omni\.test\.2026\}/);
  assert.match(exported, /Alan Turing and Grace Hopper/);
  assert.match(exported, /title = \{\{A Second Paper on \$\\alpha\$ Sounds\}\}/);

  // Global search reaches papers.
  await page.locator('.rs-global-search input').fill('Second Paper');
  await page.locator('.rs-global-search input').press('Enter');
  await page.locator('.read-row', { hasText: 'Second' }).first().waitFor();

  // A Markdown document with a table, a task and math, exported as .md.
  await page.goto(base + '#/research/doc/new');
  const source = page.locator('.rs-source');
  await source.waitFor();
  await source.fill('# Plan\n\n- [x] read\n- [ ] write\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n$$\\int_0^1 x\\,dx$$\n');
  await page.locator('.rs-save[data-state=saved]').waitFor({ timeout: 10000 });
  await page.locator('.rs-modes [data-mode=preview]').click();
  await page.locator('.rs-preview table').waitFor();
  await page.locator('.rs-preview .katex-display').waitFor();
  assert.equal(await page.locator('.rs-preview .md-box').count(), 2);
  // Add an image stored in Omni, export as .zip and import it back as a new document.
  const sha = await page.evaluate(async () => {
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=='), c => c.charCodeAt(0));
    const r = await fetch('api/research/files', { method: 'POST', headers: { 'Content-Type': 'image/png', 'X-Omni-User': window.omniUser?.id || '' }, body: png });
    return (await r.json()).sha256;
  });
  await page.locator('.rs-modes [data-mode=source]').click();
  await source.press('Control+End');
  await source.evaluate((el, s) => { el.selectionStart = el.selectionEnd = el.value.length; }, sha);
  await source.pressSequentially(`\n![dot](omni-file:${sha})\n`, { delay: 1 });
  await page.locator('.rs-save[data-state=saved]').waitFor({ timeout: 10000 });
  const zipDownload = page.waitForEvent('download');
  await page.locator('.rs-editor [data-act=export]').click();
  const zipPath = await (await zipDownload).path();
  const zipFile = join(mkdtempSync(join(tmpdir(), 'omni-md-')), 'plan.zip');
  require('node:fs').copyFileSync(zipPath, zipFile);
  assert.ok(readFileSync(zipFile).includes(Buffer.from('images/' + sha.slice(0, 12) + '.png')));
  await page.goto(base + '#/research/docs');
  chooser = page.waitForEvent('filechooser');
  await page.locator('[data-act=import]').click();
  await (await chooser).setFiles(zipFile);
  await page.waitForURL(/#\/research\/doc\//);
  await page.locator('.rs-modes [data-mode=preview]').click();
  assert.match(await page.locator('.rs-source').inputValue(), /!\[dot\]\(images\/[0-9a-f]{12}\.png\)/);
  await page.waitForFunction(() => [...document.querySelectorAll('.rs-preview img')].some(i => i.complete && i.naturalWidth === 1));
  await page.locator('.rs-preview .katex-display').waitFor();

  // A standalone handwriting page keeps its strokes after a reload.
  await page.goto(base + '#/research/ink/new');
  await page.locator('.rs-ink-page canvas').first().waitFor();
  await page.locator('[data-tool=pen]').first().click();
  const box = await page.locator('.rs-ink-page canvas').first().boundingBox();
  await page.mouse.move(box.x + 60, box.y + 80);
  await page.mouse.down();
  for (let i = 1; i < 10; i++) await page.mouse.move(box.x + 60 + i * 15, box.y + 80 + i * 6);
  await page.mouse.up();
  await page.waitForFunction(async () => {
    const list = (await (await fetch('/api/research/items')).json()).items.filter(i => i.kind === 'ink');
    if (!list.length) return false;
    const ink = await (await fetch('/api/research/items/' + list[0].id)).json();
    return Object.values(ink.body.pages || {}).some(p => (p.strokes || p).length > 0);
  }, null, { timeout: 10000 });

  // Python can be interrupted, and the notebook exports as .ipynb.
  if (pyodide) {
    await page.goto(base + '#/research/notebook/new');
    const cell = page.locator('.rs-cell--code textarea').first();
    await cell.fill('import time\nwhile True:\n    time.sleep(0.01)');
    await page.locator('[data-act=run]').click();
    await page.locator('[data-kernel][data-state=busy]').waitFor({ timeout: 120000 });
    await page.locator('[data-act=stop]').click();
    await page.locator('.rs-out--err', { hasText: /KeyboardInterrupt|中断/ }).waitFor();
    await cell.fill('print(sum(range(10)))');
    await page.locator('[data-act=run]').click();
    await page.locator('.rs-cell--code .rs-outputs', { hasText: '45' }).waitFor({ timeout: 120000 });
    // Insert a Markdown cell below, move it to the top and delete the first Markdown cell.
    await page.locator('.rs-cell--code [data-cell-act=below]').click();
    assert.equal(await page.locator('.rs-cell').count(), 3);
    await page.locator('.rs-cell').nth(2).locator('select').selectOption('markdown');
    await page.locator('.rs-cell').nth(2).locator('[data-cell-act=up]').click();
    await page.locator('.rs-cell').nth(1).locator('[data-cell-act=up]').click();
    assert.match(await page.locator('.rs-cell').first().getAttribute('class'), /rs-cell--markdown/);
    page.once('dialog', d => d.accept());
    await page.locator('.rs-cell').nth(1).locator('[data-cell-act=delete]').click();
    await page.waitForFunction(() => document.querySelectorAll('.rs-cell').length === 2);
    assert.match(await page.locator('.rs-cell').nth(1).getAttribute('class'), /rs-cell--code/);
    const nb = page.waitForEvent('download');
    await page.locator('[data-act=export]').click();
    const ipynb = JSON.parse(readFileSync(await (await nb).path(), 'utf8'));
    assert.equal(ipynb.nbformat, 4);
    assert.ok(ipynb.cells.some(c => c.cell_type === 'code' && c.outputs.some(o => String(o.text).includes('45'))));
  }

  // The full backup is a zip with the manifest and the PDF.
  await page.goto(base + '#/research/manage');
  const backup = page.waitForEvent('download');
  await page.locator('a[href="api/research/export"]').click();
  const zip = readFileSync(await (await backup).path());
  assert.equal(zip.subarray(0, 2).toString(), 'PK');
  assert.ok(zip.includes(Buffer.from('manifest.json')));
  assert.deepEqual(errors, []);
});

test('same-title papers keep their own notes; Goodnotes versions, scans and imported notebooks', { timeout: 120000 }, async t => {
  const { page, errors } = await fixture(t, false);
  const base = page.url().replace(/#.*$/, '');
  await tab(page, 'research');
  await importPdf(page, makePdf());
  // The second copy is detected as a duplicate; keep it as a separate entry.
  let chooser = page.waitForEvent('filechooser');
  await page.locator('[data-act=pdf]').click();
  await (await chooser).setFiles(makePdf());
  await page.locator('dialog.rs-sheet input[value=__new]').check();
  await page.locator('dialog.rs-sheet button[value=ok]').click();
  await page.locator('.rs-row').nth(1).waitFor();
  const ids = await page.locator('.rs-row a[href*="/paper/"]').evaluateAll(as => [...new Set(as.map(a => a.getAttribute('href').match(/paper\/([^/]+)/)[1]))]);
  assert.equal(ids.length, 2);
  const [first, second] = ids;

  await page.goto(base + `#/research/paper/${first}/read/`);
  await page.locator('.rs-reader[data-ready]').waitFor({ timeout: 10000 });
  await page.locator('input[data-page]').fill('7');
  await page.locator('input[data-page]').press('Enter');
  await selectText(page, 7, 'Krill swarms');
  await page.locator('.rs-selmenu [data-sel=quote]').click();
  await page.waitForFunction(() => /omni:\/\//.test(document.querySelector('.rs-notes-pane .rs-source')?.value || ''));
  await page.locator('.rs-notes-pane .rs-save[data-state=saved]').waitFor({ timeout: 10000 });
  await page.goto(base + `#/research/paper/${second}/read`);
  await page.locator('.rs-reader[data-ready]').waitFor({ timeout: 10000 });
  assert.equal(await page.locator('.rs-notes-pane .rs-source').count(), 0);
  assert.match(await page.locator('.rs-notes-pane [data-note]').innerText(), /还没有笔记|no notes/);
  await page.reload();
  await page.goto(base + `#/research/paper/${first}/notes`);
  await page.locator('.rs-tabs a[href$="/notes"] b, .rs-tabs a[href$="/notes"]', { hasText: '1' }).first().waitFor();

  // Goodnotes: an exported PDF becomes a new version next to the untouched original.
  await page.goto(base + `#/research/paper/${first}/files`);
  chooser = page.waitForEvent('filechooser');
  await page.locator('[data-gn=import]').click();
  await (await chooser).setFiles(makePdf('Annotated copy'));
  await page.locator('.rs-versions a', { hasText: /对照|Compare/ }).first().click();
  await page.locator('.rs-compare .rs-page').first().waitFor({ timeout: 10000 });
  assert.equal(await page.locator('.rs-compare .rs-pdf__pages').count(), 2);

  // A scan without a text layer still opens page by page.
  chooser = page.waitForEvent('filechooser');
  await page.goto(base + '#/research/library');
  await page.locator('[data-act=pdf]').click();
  const scan = join(mkdtempSync(join(tmpdir(), 'omni-scan-')), 'scan.pdf');
  execFileSync('python3', [join(__dirname, 'make_pdf.py'), scan, '3', 'scan']);
  await (await chooser).setFiles(scan);
  await page.locator('.rs-row', { hasText: 'scan' }).first().locator('a').first().click();
  await page.locator('.rs-tabs a[href$="/read"]').click();
  await page.locator('.rs-reader[data-ready]').waitFor({ timeout: 10000 });
  assert.equal(await page.locator('[data-total]').innerText(), '/ 3');
  await page.locator('input[data-search]').fill('krill');
  await page.locator('.rs-side-body', { hasText: /没有找到|No matches/ }).waitFor();

  // Importing a notebook never runs it.
  const ipynb = join(mkdtempSync(join(tmpdir(), 'omni-nb-')), 'replicate.ipynb');
  require('node:fs').writeFileSync(ipynb, JSON.stringify({ nbformat: 4, nbformat_minor: 5, metadata: {}, cells: [
    { cell_type: 'markdown', metadata: {}, source: ['# Imported'] },
    { cell_type: 'code', metadata: {}, execution_count: null, outputs: [], source: ['print("should not run")'] }] }));
  await page.goto(base + '#/research/notebooks');
  chooser = page.waitForEvent('filechooser');
  await page.locator('[data-act=import]').click();
  await (await chooser).setFiles(ipynb);
  await page.locator('.rs-notebook').waitFor();
  await page.locator('.rs-cell--code textarea').first().waitFor();
  assert.equal(await page.locator('[data-kernel]').getAttribute('data-state'), null);
  assert.equal(await page.locator('.rs-cell--code .rs-out').count(), 0);
  assert.deepEqual(errors, []);
});

test('projects and filters, outline and search, note templates, notebook data, time limit and links', { timeout: 180000 }, async t => {
  const { page, errors } = await fixture(t, false);
  const base = page.url().replace(/#.*$/, '');
  await tab(page, 'research');
  await importPdf(page, makePdf());
  const paperId = await page.locator('.rs-row a[href*="/paper/"]').first().evaluate(a => a.getAttribute('href').match(/paper\/([^/]+)/)[1]);

  // A project, then the paper is added with the batch tools; combined filters narrow the list.
  await page.locator('[data-act=new-project]').click();
  await page.locator('dialog.rs-sheet [name=title]').fill('Krill acoustics');
  await page.locator('dialog.rs-sheet button[value=ok]').click();
  await page.locator('.rs-side__item', { hasText: 'Krill acoustics' }).waitFor();
  await page.locator('.rs-row input[type=checkbox]').first().check();
  await page.locator('[data-act=batch-project]').click();
  await page.locator('dialog.rs-sheet button[value=ok]').click();
  await page.locator('.rs-side__item', { hasText: 'Krill acoustics' }).click();
  await page.locator('.rs-row').first().waitFor();
  assert.equal(await page.locator('.rs-row').count(), 1);
  const filters = page.locator('.rs-filters');
  await filters.locator('[name=status]').selectOption('read');
  await page.locator('.rs-list .empty, .rs-list :text("没有")').first().waitFor();
  assert.equal(await page.locator('.rs-row').count(), 0);
  await filters.locator('[name=status]').selectOption('unread');
  await page.locator('.rs-row').first().waitFor();
  await filters.locator('[name=q]').fill('10.5555/omni');
  await page.waitForTimeout(400);
  assert.equal(await page.locator('.rs-row').count(), 1);
  await filters.locator('[name=q]').fill('nothing like this');
  await page.waitForFunction(() => document.querySelectorAll('.rs-row').length === 0);

  // Outline and full-text search in the reader.
  await page.goto(base + `#/research/paper/${paperId}/read`);
  await page.locator('.rs-reader[data-ready]').waitFor({ timeout: 10000 });
  await page.locator('[data-side=outline]').click();
  await page.locator('.rs-outline', { hasText: 'Results' }).click();
  await page.waitForFunction(() => document.querySelector('input[data-page]').value === '7');
  await page.locator('input[data-search]').fill('scatter sound');
  await page.locator('.rs-side-body [data-hit="7"]').waitFor();
  await page.locator('.textLayer .rs-match').first().waitFor();

  // A second note from the blank template sits next to the default one.
  await page.locator('.rs-notes-pane [data-new-note]').click();
  await page.locator('dialog.rs-sheet [name=title]').fill('Group meeting questions');
  await page.locator('dialog.rs-sheet [name=template]').selectOption('blank');
  await page.locator('dialog.rs-sheet button[value=ok]').click();
  const source = page.locator('.rs-notes-pane .rs-source');
  await source.waitFor();
  assert.doesNotMatch(await source.inputValue(), /## 1\./);
  const noteId = await page.evaluate(async () => (await (await fetch('/api/research/items')).json()).items.find(i => i.kind === 'note').id);

  // Notebook with a data file, a time limit and a link back from the note.
  if (pyodide) {
    await page.goto(base + `#/research/notebook/new/${paperId}`);
    await page.locator('.rs-notebook').waitFor();
    const nbId = page.url().match(/notebook\/([^/]+)/)[1];
    const csv = join(mkdtempSync(join(tmpdir(), 'omni-csv-')), 'ts.csv');
    require('node:fs').writeFileSync(csv, 'freq,ts\n38,-80\n120,-72\n200,-75\n');
    await page.locator('[data-act=add-data]').click();
    await page.locator('dialog.rs-sheet [name=upload]').check();
    const chooser = page.waitForEvent('filechooser');
    await page.locator('dialog.rs-sheet button[value=ok]').click();
    await (await chooser).setFiles(csv);
    try { await page.locator('[data-files]', { hasText: 'ts.csv' }).waitFor(); }
    catch (e) { if (process.env.RS_DEBUG) await page.screenshot({ path: process.env.RS_DEBUG + '/fail4.png' }); throw e; }
    const cell = page.locator('.rs-cell--code textarea').first();
    await cell.fill('import pandas as pd\ndf = pd.read_csv("/data/ts.csv")\nprint("max", df.ts.max())\ndf.to_csv("results/summary.csv")');
    await page.locator('[data-act=run]').click();
    await page.locator('.rs-cell--code .rs-outputs', { hasText: 'max -72' }).waitFor({ timeout: 120000 });
    await page.locator('[data-results]', { hasText: 'summary.csv' }).waitFor();
    await page.locator('[data-timeout]').fill('5');
    await page.locator('[data-timeout]').press('Tab');
    await cell.fill('while True:\n    pass');
    await page.locator('[data-act=run]').click();
    await page.locator('.rs-out--err', { hasText: /TimeoutError/ }).waitFor({ timeout: 30000 });
    const book = await page.evaluate(async id => (await fetch('/api/research/items/' + id)).json(), nbId);
    assert.equal(book.body.timeout, 5);
    assert.equal(book.body.data[0].name, 'ts.csv');
    assert.equal(book.body.environment.runtime, 'Pyodide');
    assert.ok(book.body.environment.packages.pandas);
    // The note links to the experiment; following the link opens it.
    await page.goto(base + `#/research/note/${noteId}`);
    const area = page.locator('.rs-source');
    await area.waitFor();
    await area.fill(`# Questions\n\nSee [the replication](omni://${nbId}).\n`);
    await page.locator('.rs-save[data-state=saved]').waitFor({ timeout: 10000 });
    await page.locator('.rs-modes [data-mode=preview]').click();
    await page.locator('.rs-preview a.omni-ref', { hasText: 'the replication' }).click();
    await page.waitForURL(new RegExp('notebook/' + nbId));
    await page.locator('.rs-notebook').waitFor();
  }
  assert.deepEqual(errors, []);
});
