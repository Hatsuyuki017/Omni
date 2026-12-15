// Round 2, P1-04 and P1-05: importing a PDF is one operation.
// P1-04  When the import rolls back (the attachment cannot be saved), only what this import
//        made is removed: an image another window has just uploaded, and not yet saved in
//        its note, stays readable.
// P1-05  When the server saves the paper (or its attachment) but the answer is lost, the retry
//        reuses what was saved: one paper with one readable attachment, never two papers.
// Faults are injected at the network (Playwright routes); the server and storage are real.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, readFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { fixture } = require('./fixture.cjs');

const password = 'research import password';
const tab = (page, name) => page.locator('[data-tab="' + name + '"]').click();
const base = page => page.url().replace(/#.*$/, '');
const api = (page, path, init) => page.evaluate(async ([p, i]) => {
  const r = await fetch('/api/research/' + p, { ...i, headers: { 'Content-Type': 'application/json', 'X-Omni-User': window.omniUser?.id || '' } });
  return r.status === 204 ? null : r.json();
}, [path, init || {}]);
// 1×1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');

async function setup(t) {
  const { page, errors } = await fixture(t, false);
  await tab(page, 'account');
  for (const [k, v] of Object.entries({ password, confirm: password })) await page.locator('#password [name=' + k + ']').fill(v);
  await page.locator('#password [type=submit]').click();
  await page.waitForURL(/overview/);
  await tab(page, 'research');
  await page.goto(base(page) + '#/research/library');
  await page.locator('.rs-root').waitFor();
  const dir = mkdtempSync(join(tmpdir(), 'omni-import-tx-'));
  const pdf = (name, title) => { const f = join(dir, name); execFileSync('python3', [join(__dirname, 'make_pdf.py'), f, '2', title]); return f; };
  return { page, errors, pdf };
}
async function choose(page, file) {
  const chooser = page.waitForEvent('filechooser');
  await page.locator('[data-act=pdf]').click();
  await (await chooser).setFiles(file);
}
const fileStatus = (page, sha) => page.evaluate(async sha => (await fetch('/api/research/files/' + sha, { headers: { 'X-Omni-User': window.omniUser.id } })).status, sha);
async function counts(page) {
  const items = (await api(page, 'items')).items;
  return { papers: items.filter(i => i.kind === 'paper').length, attachments: items.filter(i => i.kind === 'attachment') };
}

test('a rolled-back import removes only its own paper; another window\'s fresh upload stays', { timeout: 120000 }, async t => {
  const { page: a, errors, pdf } = await setup(t);
  const b = await a.context().newPage();
  b.setDefaultTimeout(5000);
  await b.goto(base(a) + '#/research/notes');
  await b.locator('.rs-root').waitFor();
  // Window B has uploaded an image for a note it has not saved yet.
  const image = await b.evaluate(async bytes => {
    const r = await fetch('/api/research/files', { method: 'POST', headers: { 'Content-Type': 'image/png', 'X-Omni-User': window.omniUser.id },
      body: new Uint8Array(bytes) });
    return r.json();
  }, [...PNG]);
  assert.equal(image.sha256, createHash('sha256').update(PNG).digest('hex'));
  // Window A imports a PDF; saving its attachment fails on the server side (500), so A rolls back.
  let failures = 0;
  await a.route('**/api/research/items/att-*', async route => {
    if (route.request().method() === 'PUT' && failures++ === 0) return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"storage"}' });
    return route.continue();
  });
  const file = pdf('rollback.pdf', 'Rollback Study');
  await choose(a, file);
  await a.locator('.rs-import-report').waitFor({ timeout: 15000 });
  assert.equal((await counts(a)).papers, 0, 'the paper made by the failed import was removed');
  assert.equal(await fileStatus(b, image.sha256), 200, 'B\'s fresh upload was not deleted by A\'s rollback');
  // A manual clean-up keeps recent unreferenced files too.
  const cleaned = await api(a, 'collect', { method: 'POST', body: '{}' });
  assert.equal(cleaned.removed.length, 0);
  assert.ok(cleaned.kept >= 1);
  assert.equal(await fileStatus(b, image.sha256), 200);
  // B saves its note with the image: it is referenced now and stays for good.
  await api(b, 'items/note-image0001', { method: 'PUT', body: JSON.stringify({ kind: 'note', title: 'With image', version: 0,
    body: { text: `![](research-file:${image.sha256})`, assets: { [image.sha256]: { mime: 'image/png' } } } }) });
  // Retrying A's import now succeeds: one paper, one readable PDF.
  await a.locator('dialog.rs-sheet [value=ok]').click();
  for (let i = 0; i < 50 && (await counts(a)).papers !== 1; i++) await a.waitForTimeout(200);
  const after = await counts(a);
  assert.equal(after.papers, 1);
  assert.equal(after.attachments.length, 1);
  const sha = createHash('sha256').update(readFileSync(file)).digest('hex');
  assert.equal((await api(a, 'items/' + after.attachments[0].id)).body.sha256, sha);
  assert.equal(await fileStatus(a, sha), 200);
  assert.equal(await fileStatus(b, image.sha256), 200);
  assert.deepEqual(errors, []);
});

for (const step of ['paper', 'attachment']) {
  test(`a lost answer to the ${step} save: the retry makes one paper with one readable PDF`, { timeout: 120000 }, async t => {
    const { page, errors, pdf } = await setup(t);
    let lost = 0;
    // The request reaches the server and is saved there; the answer never reaches the page.
    await page.route(`**/api/research/items/${step === 'paper' ? 'pap' : 'att'}-*`, async route => {
      if (route.request().method() === 'PUT' && lost++ === 0) { await route.fetch(); return route.abort('connectionreset'); }
      return route.continue();
    });
    const file = pdf('lost.pdf', 'Lost Answer Study');
    await choose(page, file);
    await page.locator('.rs-import-report').waitFor({ timeout: 15000 });
    assert.equal(lost, 1);
    await page.locator('dialog.rs-sheet [value=ok]').click();
    for (let i = 0; i < 50; i++) {
      const c = await counts(page);
      if (c.papers === 1 && c.attachments.length === 1) break;
      await page.waitForTimeout(200);
    }
    await page.waitForTimeout(800);
    const { papers, attachments } = await counts(page);
    assert.equal(papers, 1, 'one paper');
    assert.equal(attachments.length, 1, 'one attachment');
    const paper = (await api(page, 'items')).items.find(i => i.kind === 'paper');
    assert.equal(attachments[0].parent, paper.id);
    const sha = createHash('sha256').update(readFileSync(file)).digest('hex');
    assert.equal((await api(page, 'items/' + attachments[0].id)).body.sha256, sha);
    assert.equal(await fileStatus(page, sha), 200);
    assert.equal((await api(page, 'items/' + paper.id)).body.primary, attachments[0].id);
    // Reopened, the library shows the one paper.
    await page.reload();
    await page.locator('.rs-row').first().waitFor();
    assert.equal(await page.locator('.rs-row').count(), 1);
    assert.deepEqual(errors, []);
  });
}
