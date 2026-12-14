// Notebook reliability with the real Pyodide kernel (NumPy + Matplotlib):
// outputs are saved while a cell runs, survive reload / navigation / sign-out, .ipynb
// import and export keep attachments and metadata, and outputs and run time are capped.
// Requires public/vendor/pyodide (python3 tools/fetch_pyodide.py); never skipped.
// The .ipynb check needs nbformat: set OMNI_PYTHON to an interpreter that has it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { existsSync, mkdtempSync, readFileSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');
const { fixture } = require('./fixture.cjs');

const root = join(__dirname, '..');
const password = 'notebook owner password';
const python = process.env.OMNI_PYTHON || 'python3';
const richFixture = join(__dirname, 'fixtures', 'rich-attachments.ipynb');

function requirePyodide() {
  assert.ok(existsSync(join(root, 'public/vendor/pyodide/pyodide.mjs')),
    'public/vendor/pyodide is missing: run `python3 tools/fetch_pyodide.py` first (these tests need the real kernel)');
}

async function signIn(page) {
  await page.locator('[data-tab="account"]').click();
  for (const [k, v] of Object.entries({ password, confirm: password })) await page.locator(`#password [name=${k}]`).fill(v);
  // Setting the password reloads the page; wait for the new document before going on,
  // or the reload lands in the middle of the next step.
  const reloaded = page.waitForEvent('load');
  await page.locator('#password [type=submit]').click();
  await reloaded;
  await page.waitForURL(/overview/);
  await page.waitForFunction(() => window.omniUser?.protected === true);
}

async function api(page, path) {
  return page.evaluate(async p => (await fetch('/api/research/' + p, { headers: { 'X-Omni-User': window.omniUser?.id || '' } })).json(), path);
}

// Record every moment the header shows the plain "saved" state while a cell is running.
async function watchSaveLabel(page) {
  await page.addInitScript(() => {
    window.__saveViolations = [];
    const check = () => {
      const save = document.querySelector('.rs-nb-head [data-save]');
      if (!save) return;
      const busy = document.querySelector('[data-kernel]')?.dataset.state === 'busy'
        || [...document.querySelectorAll('.rs-prompt')].some(p => p.textContent === '[*]');
      const plain = save.dataset.state === 'saved' || /^(已保存|Saved)$/.test(save.textContent.trim());
      if (busy && plain) window.__saveViolations.push(save.dataset.state + ':' + save.textContent);
    };
    new MutationObserver(check).observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['data-state'] });
  });
}
const violations = page => page.evaluate(() => window.__saveViolations || []);

const FIGURE_THEN_COMPUTE = seconds => [
  'import time, numpy as np, matplotlib.pyplot as plt',
  'x = np.linspace(0, 6, 50)',
  'plt.plot(x, np.sin(x)); plt.title("P04")',
  'plt.show()',
  'print("figure shown", flush=True)',
  't0 = time.time()',
  `while time.time() - t0 < ${seconds}:`,
  '    sum(i * i for i in range(2000))',
  'print("finished")'
].join('\n');

async function newNotebook(page, base) {
  await page.goto(base + '#/research/notebook/new');
  await page.locator('.rs-cell--code textarea').first().waitFor({ timeout: 10000 });
  return page.url().match(/notebook\/([^/?#]+)/)[1];
}

// Run the first code cell; return once its figure is on screen while it still runs and
// the header confirms the outputs so far are saved.
async function runUntilFigureSaved(page, code) {
  await page.locator('.rs-cell--code textarea').first().fill(code);
  await page.locator('[data-act=run]').click();
  await page.locator('.rs-out--rich img').first().waitFor({ timeout: 180000 });
  assert.equal(await page.locator('[data-kernel]').getAttribute('data-state'), 'busy', 'the figure appears while the cell still runs');
  await page.locator('.rs-nb-head [data-save][data-state=running-saved]').waitFor({ timeout: 8000 });
  assert.equal(await page.locator('.rs-prompt', { hasText: '[*]' }).count(), 1);
}

async function storedCell(page, id) {
  const book = await api(page, 'items/' + id);
  return book.body.notebook.cells.find(c => c.cell_type === 'code');
}
const hasFigure = cell => cell.outputs.some(o => o.data?.['image/png']);

test('outputs are saved while running and survive reload, navigation, sign-out and completion', { timeout: 600000 }, async t => {
  requirePyodide();
  const { page, errors, url: base } = await fixture(t, false);
  page.setDefaultTimeout(10000);
  await watchSaveLabel(page);
  await page.reload();
  await signIn(page);
  const dialogs = [];
  page.on('dialog', dialog => { dialogs.push(dialog.type()); dialog.accept(); });

  // (a) Reload right after the figure is shown and saved: the figure comes back.
  const a = await newNotebook(page, base);
  await runUntilFigureSaved(page, FIGURE_THEN_COMPUTE(10));
  assert.deepEqual(await violations(page), []);
  await page.reload();
  assert.deepEqual(dialogs, ['beforeunload'], 'reloading during a run asks first');
  await page.locator('.rs-out--rich img').first().waitFor();
  await page.locator('[data-interrupted]').waitFor();
  assert.equal(await page.locator('.rs-nb-head [data-save]').getAttribute('data-state'), 'interrupted');
  assert.ok(hasFigure(await storedCell(page, a)));

  // (b) Leave for another research page mid-run, then come back.
  dialogs.length = 0;
  const b = await newNotebook(page, base);
  await runUntilFigureSaved(page, FIGURE_THEN_COMPUTE(10));
  await page.goto(base + '#/research/notebooks');
  await page.locator(`a[href="#/research/notebook/${b}"]`).waitFor();
  await page.goto(base + '#/research/notebook/' + b);
  await page.locator('.rs-out--rich img').first().waitFor();
  await page.locator('.rs-out--err', { hasText: /离开此页面|left this page/ }).waitFor();
  assert.match(await page.locator('.rs-cell--code .rs-outputs').first().innerText(), /figure shown/);
  const cellB = await storedCell(page, b);
  assert.ok(hasFigure(cellB));
  assert.equal(cellB.metadata.omni.status, 'interrupted');
  assert.ok(Number.isInteger(cellB.execution_count));
  assert.equal(await page.locator('[data-kernel]').getAttribute('data-state'), null);

  // (c) Sign out mid-run, sign in again: what was saved is restored.
  const c = await newNotebook(page, base);
  await runUntilFigureSaved(page, FIGURE_THEN_COMPUTE(10));
  assert.deepEqual(await violations(page), []);
  await page.goto(base + '#/account');
  await page.locator('#logout').click();
  await page.locator('#login').waitFor();
  await page.locator('#login [name=username]').fill('jzshang');
  await page.locator('#login [name=password]').fill(password);
  await page.locator('#login [type=submit]').click();
  await page.locator('#mail-panel').waitFor();
  await page.goto(base + '#/research/notebook/' + c);
  await page.locator('.rs-out--rich img').first().waitFor();
  assert.ok(hasFigure(await storedCell(page, c)));

  // (d) A run that completes: final outputs are saved and restored; no prompt on reload.
  dialogs.length = 0;
  const d = await newNotebook(page, base);
  await page.locator('.rs-cell--code textarea').first().fill(FIGURE_THEN_COMPUTE(3));
  await page.locator('[data-act=run]').click();
  await page.locator('.rs-cell--code .rs-outputs', { hasText: 'finished' }).waitFor({ timeout: 180000 });
  await page.locator('.rs-nb-head [data-save][data-state=saved]').waitFor();
  assert.equal(await page.locator('.rs-prompt', { hasText: '[1]' }).count(), 1);
  assert.deepEqual(await violations(page), []);
  await page.reload();
  await page.locator('.rs-out--rich img').first().waitFor();
  assert.match(await page.locator('.rs-cell--code .rs-outputs').first().innerText(), /figure shown[\s\S]*finished/);
  assert.equal(await page.locator('[data-interrupted]').count(), 0);
  assert.deepEqual(dialogs, [], 'nothing pending after a finished, saved run');
  const cellD = await storedCell(page, d);
  assert.equal(cellD.metadata.omni.status, 'ok');
  assert.equal(cellD.execution_count, 1);
  assert.ok(hasFigure(cellD));
  assert.deepEqual(await violations(page), []);
  assert.deepEqual(errors, []);
});

test('.ipynb import keeps attachments, metadata and outputs, renders attachment images and runs nothing', { timeout: 120000 }, async t => {
  const check = spawnSync(python, ['-c', 'import nbformat'], { encoding: 'utf8' });
  assert.equal(check.status, 0, `nbformat is needed to validate exported notebooks: install it for ${python} or set OMNI_PYTHON (${check.stderr || check.error})`);
  const { page, errors, url: base } = await fixture(t, false);
  page.setDefaultTimeout(10000);
  await signIn(page);
  await page.goto(base + '#/research/notebooks');
  const chooser = page.waitForEvent('filechooser');
  await page.locator('[data-act=import]').click();
  await (await chooser).setFiles(richFixture);
  await page.locator('.rs-notebook').waitFor();
  const id = page.url().match(/notebook\/([^/?#]+)/)[1];

  // The attachment image is rendered from the cell's own data; SVG and scripts are not.
  const img = page.locator('.rs-cell--markdown .rs-md img[alt="inline plot"]');
  await img.waitFor();
  assert.match(await img.getAttribute('src'), /^data:image\/png;base64,/);
  assert.ok(await img.evaluate(i => i.decode().then(() => i.naturalWidth === 3)));
  assert.equal(await page.locator('.rs-md img[src^="data:image/svg"]').count(), 0);
  assert.equal(await page.locator('.rs-md .md-missing', { hasText: 'svg' }).count(), 1);
  // Nothing ran: no kernel, the stored outputs are shown, unexecuted cells stay empty.
  assert.equal(await page.locator('[data-kernel]').getAttribute('data-state'), null);
  assert.equal(await page.locator('iframe.rs-kernel-frame').count(), 0);
  assert.equal(await page.evaluate(() => window.__pwned), undefined);
  await page.locator('.rs-out--rich b', { hasText: 'bold' }).waitFor();
  assert.equal(await page.locator('.rs-outputs script').count(), 0);
  assert.equal(await page.locator('[data-cell="code-not-run"] .rs-out').count(), 0);
  assert.equal(await page.locator('[data-cell="code-not-run"] .rs-prompt').innerText(), '[ ]');
  assert.equal(await page.locator('.rs-prompt', { hasText: '[3]' }).count(), 1);

  const exportTo = async name => {
    const download = page.waitForEvent('download');
    await page.locator('[data-act=export]').click();
    const file = join(mkdtempSync(join(tmpdir(), 'omni-ipynb-')), name);
    writeFileSync(file, readFileSync(await (await download).path()));
    return file;
  };
  const exported = await exportTo('first.ipynb');
  const result = spawnSync(python, ['-B', join(__dirname, 'ipynb_check.py'), richFixture, exported], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const original = JSON.parse(readFileSync(richFixture, 'utf8'));
  const first = JSON.parse(readFileSync(exported, 'utf8'));
  assert.equal(first.metadata.omni.id, id);
  assert.equal(first.metadata.omni.foreign, 'kept from the original file');

  // Editing a Markdown cell keeps its attachments, and the image still renders.
  const md = page.locator('.rs-cell--markdown').first();
  await md.locator('.rs-md').dblclick();
  const area = md.locator('textarea');
  await area.evaluate(a => a.setSelectionRange(a.value.length, a.value.length));
  await area.pressSequentially('\nEdited in Omni.');
  await md.locator('.rs-cell__tools select').focus();
  await md.locator('.rs-md img[alt="inline plot"]').waitFor();
  await page.locator('.rs-nb-head [data-save][data-state=saved]').waitFor();
  const second = JSON.parse(readFileSync(await exportTo('second.ipynb'), 'utf8'));
  assert.deepEqual(second.cells[0].attachments, original.cells[0].attachments);
  assert.match(second.cells[0].source.join(''), /attachment:img\.png[\s\S]*Edited in Omni\./);
  const stored = await api(page, 'items/' + id);
  assert.deepEqual(stored.body.notebook.cells[2].attachments, original.cells[2].attachments);
  assert.deepEqual(errors, []);
});

test('outputs are capped with a visible marker, and the time limit stops a run but keeps its output', { timeout: 300000 }, async t => {
  requirePyodide();
  const { page, errors, url: base } = await fixture(t, false);
  page.setDefaultTimeout(10000);
  await signIn(page);
  const id = await newNotebook(page, base);
  const cell = page.locator('.rs-cell--code textarea').first();

  // 600 KB of printed text and a 4 MB image: both exceed the per-cell limits.
  await cell.fill('import os\nfor i in range(600):\n    print("y" * 1000)\ndisplay(Image(data=b"\\x89PNG" + os.urandom(3_000_000)))\nprint("after")');
  await page.locator('[data-act=run]').click();
  await page.locator('.rs-out--err', { hasText: /\[Omni\].*(截断|truncated)/ }).waitFor({ timeout: 180000 });
  await page.locator('.rs-out--err', { hasText: /\[Omni\].*(上限|limit)/ }).nth(1).waitFor({ timeout: 60000 });
  await page.locator('.rs-nb-head [data-save][data-state=saved]').waitFor({ timeout: 20000 });
  const stored = await storedCell(page, id);
  const bytes = Buffer.byteLength(JSON.stringify(stored.outputs));
  assert.ok(bytes < 2 * 1024 * 1024, `stored outputs ${bytes} bytes`);
  assert.ok(stored.outputs.filter(o => o.output_type === 'stream' && o.name === 'stdout').every(o => Buffer.byteLength([].concat(o.text).join('')) <= 256 * 1024));
  assert.equal(stored.outputs.some(o => o.data?.['image/png']), false);
  assert.equal(stored.metadata.omni.truncated, true);
  assert.equal(stored.metadata.omni.status, 'ok');

  // A 5 s limit stops an endless loop; what it printed first is kept and saved.
  await page.locator('[data-timeout]').fill('5');
  await page.locator('[data-timeout]').press('Tab');
  await cell.fill('print("before the loop", flush=True)\nwhile True:\n    pass');
  await page.locator('[data-act=run]').click();
  try { await page.locator('.rs-out--err', { hasText: /TimeoutError/ }).waitFor({ timeout: 60000 }); }
  catch (e) { if (process.env.RS_DEBUG) { await page.screenshot({ path: process.env.RS_DEBUG + '/nb-timeout.png' }); console.log(await page.locator('.rs-cells').innerText()); } throw e; }
  await page.locator('.rs-nb-head [data-save][data-state=interrupted]').waitFor();
  const timedOut = await storedCell(page, id);
  assert.equal(timedOut.metadata.omni.status, 'interrupted');
  assert.match(JSON.stringify(timedOut.outputs), /before the loop/);
  assert.match(JSON.stringify(timedOut.outputs), /TimeoutError/);
  // The kernel restarts for the next run.
  await cell.fill('print(6 * 7)');
  await page.locator('[data-act=run]').click();
  await page.locator('.rs-cell--code .rs-outputs', { hasText: '42' }).waitFor({ timeout: 120000 });
  await page.locator('.rs-nb-head [data-save][data-state=saved]').waitFor();
  assert.deepEqual(errors, []);
});

// Round 2, P1-07: a long run shows a ~92 KiB figure every ~2 s. Its saves replace one another
// (one save point per run), so history keeps the version before each run and the run's final
// version, not one full copy per save. Out of storage: no retry loop, a clear notice, a safe export.
const FIGURES = n => [
  'import os, time',
  `for i in range(${n}):`,
  '    display(Image(os.urandom(69 * 1024)))',
  '    print("figure", i, flush=True)',
  '    t0 = time.time()',
  '    while time.time() - t0 < 2.2:',
  '        sum(k * k for k in range(2000))',
  'print("done")'
].join('\n');

test('round 2 P1-07: long runs keep one save point per run; out of storage stops retrying and offers export', { timeout: 600000 }, async t => {
  requirePyodide();
  const { page, errors, url: base } = await fixture(t, false);
  page.setDefaultTimeout(10000);
  await signIn(page);
  const id = await newNotebook(page, base);
  const puts = [];
  page.on('request', r => { if (r.method() === 'PUT' && r.url().includes('/api/research/items/' + id)) puts.push(Date.now()); });
  await page.locator('.rs-cell--code textarea').first().fill(FIGURES(12));
  await page.locator('.rs-nb-head [data-save][data-state=saved]').waitFor({ timeout: 10000 });
  const before = (await api(page, `items/${id}/history`)).length;
  await page.locator('[data-act=run]').click();
  await page.locator('.rs-cell--code .rs-outputs', { hasText: 'done' }).waitFor({ timeout: 240000 });
  await page.locator('.rs-nb-head [data-save][data-state=saved]').waitFor({ timeout: 15000 });
  const runPuts = puts.length;
  assert.ok(runPuts >= 6, `outputs were saved during the run (${runPuts} saves)`);
  const cell = await storedCell(page, id);
  assert.equal(cell.outputs.filter(o => o.output_type === 'display_data').length, 12);
  const history = await api(page, `items/${id}/history`);
  assert.equal(history.length, before + 1, 'one revision for the whole run: the version before it');
  // A second run: the first run's final version and the new pre-run version are kept, nothing more.
  await page.locator('[data-act=run]').click();
  await page.locator('.rs-cell--code .rs-outputs', { hasText: 'done' }).waitFor({ timeout: 240000 });
  await page.locator('.rs-nb-head [data-save][data-state=saved]').waitFor({ timeout: 15000 });
  assert.equal((await api(page, `items/${id}/history`)).length, before + 2);
  await page.reload();
  // Random bytes are not a decodable PNG, so count the restored figures rather than wait for them to paint.
  await page.waitForFunction(() => document.querySelectorAll('.rs-out--rich img').length === 12, null, { timeout: 20000 });

  // Out of storage: the server answers 507. One attempt, a clear notice, no retry loop.
  await page.route(`**/api/research/items/${id}`, route => route.request().method() === 'PUT'
    ? route.fulfill({ status: 507, contentType: 'application/json', body: '{"error":"quota"}' }) : route.continue());
  puts.length = 0;
  await page.locator('.rs-cell--code textarea').first().fill(FIGURES(2));
  await page.locator('[data-act=run]').click();
  await page.locator('.rs-cell--code .rs-outputs', { hasText: 'done' }).waitFor({ timeout: 240000 });
  await page.locator('.rs-nb-quota:not([hidden])').waitFor({ timeout: 15000 });
  assert.equal(await page.locator('.rs-nb-head [data-save]').getAttribute('data-state'), 'failed');
  const tried = puts.length;
  await page.waitForTimeout(6000);
  assert.equal(puts.length, tried, 'no automatic retries while the server is full');
  // The safe export carries what is on the page, outputs included.
  const download = page.waitForEvent('download');
  await page.locator('.rs-nb-quota [data-act=quota-export]').click();
  const exported = JSON.parse(readFileSync(await (await download).path(), 'utf8'));
  assert.equal(exported.cells.find(c => c.cell_type === 'code').outputs.filter(o => o.output_type === 'display_data').length, 2);
  // Space freed: "retry save" stores it.
  await page.unroute(`**/api/research/items/${id}`);
  await page.locator('.rs-nb-quota [data-act=save-retry]').click();
  await page.locator('.rs-nb-head [data-save][data-state=saved]').waitFor({ timeout: 15000 });
  assert.equal((await storedCell(page, id)).outputs.filter(o => o.output_type === 'display_data').length, 2);
  assert.deepEqual(errors, []);
});
