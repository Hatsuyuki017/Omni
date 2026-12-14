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

// A valid one-page PDF padded to `mib` MiB with an unreferenced binary stream (random bytes, so
// every call yields a different file). Title only, no DOI, so duplicates are found by title.
function makeLargePdf(title, mib) {
  const file = join(mkdtempSync(join(tmpdir(), 'omni-big-')), 'large.pdf');
  execFileSync('python3', ['-c', String.raw`
import os, sys
out, title, mib = sys.argv[1], sys.argv[2], int(sys.argv[3])
esc = lambda t: t.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
text = ("BT /F1 24 Tf 72 720 Td (%s) Tj ET\nBT /F1 12 Tf 72 680 Td (Padded for chunked upload tests.) Tj ET\n" % esc(title)).encode()
pad = os.urandom(mib * 1024 * 1024)
objs = [b"<< /Type /Catalog /Pages 2 0 R >>", b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        b"<< /Length %d >>\nstream\n" % len(text) + text + b"endstream",
        b"<< /Length %d >>\nstream\n" % len(pad) + pad + b"\nendstream",
        ("<< /Title (%s) >>" % esc(title)).encode()]
data, offsets = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n"), []
for i, body in enumerate(objs, 1):
    offsets.append(len(data)); data += b"%d 0 obj\n" % i + body + b"\nendobj\n"
xref = len(data)
data += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1) + b"".join(b"%010d 00000 n \n" % o for o in offsets)
data += b"trailer\n<< /Size %d /Root 1 0 R /Info 7 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, xref)
open(out, "wb").write(data)
`, file, title, String(mib)]);
  return file;
}

test('large PDFs upload in resumable chunks: progress, resume after a dropped chunk, cancel, known bytes skipped', { timeout: 180000 }, async t => {
  const { page, errors } = await fixture(t, false);
  await tab(page, 'research');
  await library(page);
  const papers = async () => (await items(page)).filter(i => i.kind === 'paper');
  const isChunk = url => url.pathname.startsWith('/api/research/uploads/');
  const log = [];
  page.on('request', r => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/research/uploads')) log.push(r.method() + ' ' + u.pathname + u.search); });

  // 9 MiB → three 4 MiB chunks. The second chunk's connection drops once; the upload resumes.
  const big = makeLargePdf('Large Chunked Upload Study', 9);
  let puts = 0, dropped = false;
  const flaky = async route => {
    if (route.request().method() === 'PUT') {
      puts++;
      if (puts === 2 && !dropped) { dropped = true; return route.abort('connectionreset'); }
      await new Promise(resolve => setTimeout(resolve, 300));
    }
    return route.continue();
  };
  await page.route(isChunk, flaky);
  await choose(page, 'pdf', big);
  await page.locator('.rs-import-progress').waitFor();
  await page.waitForFunction(() => /^[1-9]\d*%$/.test(document.querySelector('.rs-import-progress b')?.textContent || ''));
  await page.locator('.rs-row').first().waitFor({ timeout: 60000 });
  await page.unroute(isChunk, flaky);
  assert.ok(dropped);
  assert.ok(log.some(l => l.startsWith('GET /api/research/uploads/')), 'asked the server for its offset: ' + log.join(', '));
  assert.ok(puts >= 4, 'three chunks plus the retried one: ' + puts);
  const size = require('node:fs').statSync(big).size;
  const [attachment] = (await items(page)).filter(i => i.kind === 'attachment');
  assert.equal(attachment.body.size, size);
  const served = await page.evaluate(async sha => (await (await fetch('/api/research/files/' + sha)).arrayBuffer()).byteLength, attachment.body.sha256);
  assert.equal(served, size);
  assert.equal((await api(page, 'usage')).uploads_pending, 0);

  // Stop during a slow upload: no paper, and the unfinished upload is discarded.
  const slow = async route => {
    if (route.request().method() === 'PUT') await new Promise(resolve => setTimeout(resolve, 1500));
    return route.continue().catch(() => {});
  };
  await page.route(isChunk, slow);
  const sending = page.waitForRequest(r => r.method() === 'PUT' && isChunk(new URL(r.url())));
  await choose(page, 'pdf', makeLargePdf('Cancelled Upload Study', 9));
  await sending;
  await page.locator('.rs-import-progress button').click();
  await page.locator('.rs-import-progress').waitFor({ state: 'detached', timeout: 10000 });
  await page.unroute(isChunk, slow);
  assert.equal((await papers()).length, 1);
  await page.waitForFunction(async () => (await (await fetch('/api/research/usage')).json()).uploads_pending === 0, null, { timeout: 10000 });
  assert.ok(log.some(l => l.startsWith('DELETE /api/research/uploads/')), log.join(', '));

  // The same bytes again as a separate entry: the server already has them, so nothing is sent.
  const before = log.filter(l => l.startsWith('PUT')).length;
  await choose(page, 'pdf', big);
  await page.locator('dialog.rs-sheet input[value=__new]').check();
  await page.locator('dialog.rs-sheet button[value=ok]').click();
  await page.locator('.rs-row').nth(1).waitFor({ timeout: 20000 });
  assert.equal(log.filter(l => l.startsWith('PUT')).length, before);
  const atts = (await items(page)).filter(i => i.kind === 'attachment');
  assert.equal(atts.length, 2);
  assert.equal(atts[0].body.sha256, atts[1].body.sha256);

  // The storage panel lists the one stored file, its size and both attachments that use it.
  await page.goto(page.url().replace(/#.*$/, '') + '#/research/manage');
  const panel = page.locator('.rs-storage');
  await panel.waitFor();
  assert.equal((await panel.locator('[data-count]').innerText()).trim(), '1');
  assert.match(await panel.innerText(), /9\.0 MB/);
  assert.match(await panel.innerText(), /云端账号的资料单独保存/);
  const row = panel.locator(`tr[data-sha="${atts[0].body.sha256}"]`);
  assert.equal(await row.locator('a').count(), 2);
  assert.deepEqual(errors, []);
});

test('round 2 P1-06: "merge all" re-checks identifiers before each merge, no chained merges', { timeout: 90000 }, async t => {
  const { page, errors } = await fixture(t, false);
  await tab(page, 'research');
  await library(page);
  const bib = tempFile('chain.bib', `
@article{ex1, title={Example Research Paper}, author={Doe, Jane}, journal={J. Test}, year=2026}
@article{ex2, title={Example Research Paper}, author={Doe, Jane}, journal={J. Test}, year=2026, doi={10.5555/second}}
@article{ex3, title={Example Research Paper}, author={Doe, Jane}, journal={J. Test}, year=2026, doi={10.5555/third}}`);
  await choose(page, 'bib-in', bib);
  const review = page.locator('dialog.rs-sheet');
  await review.locator('.rs-dup').first().waitFor();
  await review.locator('[data-batch="all:merge"]').click();
  await review.locator('button[value=ok]').click();
  await review.waitFor({ state: 'detached' });
  await page.locator('#rs-toast', { hasText: 'BibTeX' }).waitFor();
  const toastText = await page.locator('#rs-toast').innerText();
  const papers = (await items(page)).filter(i => i.kind === 'paper');
  // ex2 is merged into ex1 (ex1 had no DOI); ex3's DOI differs from what ex1 now carries, so it
  // becomes its own paper. Both DOIs exist, each exactly once.
  assert.deepEqual(papers.map(p => p.body.doi).sort(), ['10.5555/second', '10.5555/third']);
  assert.equal(papers.length, 2);
  assert.match(toastText, /新增 2 条，合并 1 条/);
  assert.match(toastText, /1 条因 DOI 或 arXiv 编号与目标不同未合并/);
  for (const doi of ['10.5555/second', '10.5555/third']) {
    const hits = await api(page, 'search?q=' + encodeURIComponent(doi));
    assert.equal(hits.filter(h => h.kind === 'paper').length, 1, doi);
  }
  // Re-read after a reload: still two papers.
  await page.reload();
  await page.locator('.rs-row').nth(1).waitFor();
  assert.equal(await page.locator('.rs-row').count(), 2);
  assert.deepEqual(errors, []);
});
