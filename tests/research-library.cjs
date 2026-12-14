// Browser checks for BibTeX duplicate review (P0-3), global research search (P1-1) and
// PDF imports that fail without leaving empty papers (P1-4). Synthetic data only, temp
// ledger; the fixture blocks every request that does not go to 127.0.0.1.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { execFileSync } = require('node:child_process');
const { fixture, tab } = require('./fixture.cjs');

function makePdf(title = 'Synthetic Krill Acoustics Study') {
  const file = join(mkdtempSync(join(tmpdir(), 'omni-pdf-')), 'paper.pdf');
  execFileSync('python3', [join(__dirname, 'make_pdf.py'), file, '3', title]);
  return file;
}
function tempFile(name, content) {
  const file = join(mkdtempSync(join(tmpdir(), 'omni-lib-')), name);
  writeFileSync(file, content);
  return file;
}
async function api(page, path, init = {}) {
  return page.evaluate(async ([p, i]) => {
    const headers = { 'X-Omni-User': window.omniUser?.id || '', ...(i.json ? { 'Content-Type': 'application/json' } : {}) };
    const r = await fetch('/api/research/' + p, { method: i.method || 'GET', headers, body: i.json ? JSON.stringify(i.json) : undefined });
    return r.status === 204 ? null : r.json();
  }, [path, init]);
}
const put = (page, id, kind, title, body, parent = null) =>
  api(page, 'items/' + id, { method: 'PUT', json: { kind, title, body, parent, version: 0 } });
const items = async page => (await api(page, 'items')).items;
async function library(page) {
  await page.goto(page.url().replace(/#.*$/, '') + '#/research/library');
  await page.locator('.rs-toolbar').waitFor();
}
async function choose(page, act, file) {
  const chooser = page.waitForEvent('filechooser');
  await page.locator(`[data-act=${act}]`).click();
  await (await chooser).setFiles(file);
}

const LONG = 'Acoustic Backscatter of Antarctic Krill Swarms Measured at Multiple Frequencies';

test('BibTeX keeps same-title papers with different DOIs; same DOI asks and merges without losing children', { timeout: 90000 }, async t => {
  const { page, errors } = await fixture(t, false);
  await tab(page, 'research');
  await library(page);
  await choose(page, 'pdf', makePdf());
  await page.locator('.rs-row').first().waitFor();
  const [paper] = (await items(page)).filter(i => i.kind === 'paper');
  const [attachment] = (await items(page)).filter(i => i.kind === 'attachment');
  await put(page, 'note-dup-0001', 'note', 'Reading note', { text: 'keep me', links: [paper.id] }, paper.id);

  const bib = tempFile('refs.bib', `
@article{smith2024, title={${LONG}}, author={Smith, Jane and Brown, Ann}, journal={J. Acoust.}, year=2024, doi={10.5555/first}}
@article{zhang2024, title={${LONG}}, author={Zhang, Wei and Li, Na}, journal={Polar Biol.}, year=2024, doi={10.5555/second}}
@article{krill, title={Synthetic Krill Acoustics Study}, author={Lovelace, Ada}, journal={J. Test}, year=2026,
  doi={10.5555/OMNI.TEST.2026}, abstract={Merged abstract}}`);
  await choose(page, 'bib-in', bib);
  // Only the DOI match is offered for review, with both versions side by side.
  const review = page.locator('dialog.rs-sheet');
  await review.locator('.rs-dup').first().waitFor();
  assert.equal(await review.locator('.rs-dup').count(), 1);
  const text = await review.innerText();
  assert.match(text, /J\. Test/);
  assert.match(text, /10\.5555\/omni\.test\.2026/);
  assert.ok(await review.locator('.rs-dup input[value=merge]').isChecked());
  await review.locator('button[value=ok]').click();
  await page.locator('.rs-row').nth(2).waitFor();
  assert.equal(await page.locator('.rs-row').count(), 3);

  const all = await items(page);
  const papers = all.filter(i => i.kind === 'paper');
  assert.equal(papers.length, 3);
  assert.deepEqual(papers.filter(p => p.title === LONG).map(p => p.body.doi).sort(), ['10.5555/first', '10.5555/second']);
  const kept = papers.find(p => p.id === paper.id);
  assert.equal(kept.body.abstract, 'Merged abstract');
  assert.equal(kept.body.primary, attachment.id);
  assert.equal(all.find(i => i.id === attachment.id).parent, paper.id);
  assert.equal(all.find(i => i.id === 'note-dup-0001').parent, paper.id);

  // The same file again: every entry is now a certain duplicate; skip them all at once.
  await choose(page, 'bib-in', bib);
  await review.locator('.rs-dup').first().waitFor();
  assert.equal(await review.locator('.rs-dup').count(), 3);
  await review.locator('[data-batch="all:skip"]').click();
  await review.locator('button[value=ok]').click();
  await review.waitFor({ state: 'detached' });
  assert.equal((await items(page)).filter(i => i.kind === 'paper').length, 3);

  // A title-only match is a possible duplicate and defaults to keeping both.
  await choose(page, 'bib-in', tempFile('maybe.bib', `@misc{wu, title={${LONG}}, author={Wu, Kai}, year=2024}`));
  await review.locator('.rs-dup[data-level=possible]').first().waitFor();
  assert.ok(await review.locator('.rs-dup input[value=keep]').isChecked());
  await review.locator('button[value=cancel]').click();
  await review.waitFor({ state: 'detached' });
  assert.equal((await items(page)).filter(i => i.kind === 'paper').length, 3);
  assert.deepEqual(errors, []);
});

test('global search: multi-word, CJK, DOI, arXiv, notebook cells, symbols and navigation', { timeout: 120000 }, async t => {
  const { page, errors } = await fixture(t, false);
  await tab(page, 'research');
  await page.locator('.rs-root').waitFor();
  await put(page, 'paper-search01', 'paper', 'Machine Learning for Krill Echoes', {
    authors: ['Ada Lovelace'], year: 2024, doi: '10.5555/first', arxiv: '1706.03762', tags: ['深度学习与声学'],
    abstract: '机器学习 方法。α 衰减 and a C++ toolkit reach 50% recall.' });
  await put(page, 'note-search01', 'note', 'Reading', { text: 'Footnote about trigram matching', links: ['paper-search01'] }, 'paper-search01');
  await put(page, 'nb-search0001', 'notebook', 'Echo analysis', { notebook: { nbformat: 4, nbformat_minor: 5, metadata: {},
    cells: [{ id: 'c1', cell_type: 'code', source: 'import numpy as np\nx = np.linspace(0, 1, 5)', outputs: [], metadata: {} },
      { id: 'c2', cell_type: 'markdown', source: ['## Spectral ', 'whitening'], metadata: {} }] } });
  const base = page.url().replace(/#.*$/, '');
  await page.goto(base + '#/research');
  const box = page.locator('.rs-global-search input');
  const expectations = [
    ['Machine', 'paper-search01'], ['Machine Learning', 'paper-search01'], ['机器学习', 'paper-search01'],
    ['深度学习与声学', 'paper-search01'], ['10.5555/first', 'paper-search01'], ['arXiv:1706.03762', 'paper-search01'],
    ['1706.03762', 'paper-search01'], ['linspace', 'nb-search0001'], ['Spectral whitening', 'nb-search0001'],
    ['C++', 'paper-search01'], ['α', 'paper-search01'], ['50% recall', 'paper-search01'], ['trigram', 'note-search01']
  ];
  for (const [query, id] of expectations) {
    await box.fill(query);
    await box.press('Enter');
    await page.locator('.rs-stage .panel__title', { hasText: query }).waitFor();
    const hrefs = await page.locator('.rs-stage a.read-row').evaluateAll(as => as.map(a => a.getAttribute('href')));
    assert.ok(hrefs.some(h => h.includes(id)), `${query} → ${hrefs.join(', ')}`);
  }
  await box.fill('zzzz-nothing');
  await box.press('Enter');
  await page.locator('.rs-stage .panel__title', { hasText: 'zzzz-nothing' }).waitFor();
  assert.equal(await page.locator('.rs-stage a.read-row').count(), 0);
  // A malformed escape in the address must not break the page.
  await page.goto(base + '#/research/search/%E4%ZZ');
  await page.locator('.rs-stage .panel').waitFor();
  // Clicking a hit opens the item.
  await box.fill('linspace');
  await box.press('Enter');
  await page.locator('.rs-stage a.read-row').first().click();
  await page.waitForURL(/notebook\/nb-search0001/);
  assert.deepEqual(errors, []);
});

test('failed PDF uploads leave no empty paper; retry, size check and duplicate upload', { timeout: 120000 }, async t => {
  const { page, errors } = await fixture(t, false);
  await tab(page, 'research');
  await library(page);
  const papers = async () => (await items(page)).filter(i => i.kind === 'paper');
  const attachments = async () => (await items(page)).filter(i => i.kind === 'attachment');
  const report = page.locator('dialog.rs-sheet .rs-import-report');

  // Not a PDF despite the name: refused before anything is created.
  await choose(page, 'pdf', tempFile('broken.pdf', 'hello, not a pdf'));
  await report.waitFor();
  assert.match(await report.innerText(), /broken\.pdf/);
  await page.locator('dialog.rs-sheet button[value=cancel]').click();
  assert.equal((await papers()).length, 0);

  // The server answers 413: nothing is created; retry after the limit is lifted succeeds.
  let uploads = 0;
  await page.route('**/api/research/files', route => {
    if (route.request().method() !== 'POST') return route.continue();
    uploads++;
    return route.fulfill({ status: 413, contentType: 'application/json', body: JSON.stringify({ error: 'size_limit' }) });
  });
  await choose(page, 'pdf', makePdf());
  await report.waitFor();
  assert.match(await report.innerText(), /paper\.pdf/);
  assert.equal((await papers()).length, 0);
  await page.unroute('**/api/research/files');
  await page.locator('dialog.rs-sheet button[value=ok]').click();
  await page.locator('.rs-row').first().waitFor();
  assert.equal(uploads, 1);
  assert.equal((await papers()).length, 1);
  assert.equal((await attachments()).length, 1);

  // A lost connection during the upload: no new paper.
  await page.route('**/api/research/files', route => route.request().method() === 'POST' ? route.abort() : route.continue());
  await choose(page, 'pdf', makePdf('Another Offline Paper'));
  await page.locator('dialog.rs-sheet input[value=__new]').check().catch(() => {});
  if (await page.locator('dialog.rs-sheet input[value=__new]').count()) await page.locator('dialog.rs-sheet button[value=ok]').click();
  await report.waitFor();
  await page.locator('dialog.rs-sheet button[value=cancel]').click();
  await page.unroute('**/api/research/files');
  assert.equal((await papers()).length, 1);

  // A file above the limit the server reports is refused before it is sent.
  await page.route('**/api/research/usage', route => route.fulfill({ status: 200, contentType: 'application/json',
    body: JSON.stringify({ file_limit: 1000, files_limit: null, files_used: 0, files: 0, files_count_limit: null }) }));
  uploads = 0;
  page.on('request', r => { if (r.method() === 'POST' && r.url().endsWith('/api/research/files')) uploads++; });
  await choose(page, 'pdf', makePdf('Too Large Paper'));
  await report.waitFor();
  assert.match(await report.innerText(), /1000 B|1\.0 KB|1000/);
  await page.locator('dialog.rs-sheet button[value=cancel]').click();
  assert.equal(uploads, 0);
  await page.unroute('**/api/research/usage');
  assert.equal((await papers()).length, 1);

  // Uploading the same PDF again into the existing paper adds no second attachment.
  await choose(page, 'pdf', makePdf());
  await page.locator('dialog.rs-sheet input[name=target]').first().check();
  await page.locator('dialog.rs-sheet button[value=ok]').click();
  await page.waitForTimeout(500);
  assert.equal((await papers()).length, 1);
  assert.equal((await attachments()).length, 1);
  assert.deepEqual(errors, []);
});
