// Round 2, P1-08: a library larger than one backup file (51 MiB, what the cloud accepts per
// request) is backed up as volumes from the storage page, and restored by choosing all of
// them at once in any order. Every file comes back byte for byte. Real server and storage.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, readFileSync, copyFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createHash, randomBytes } = require('node:crypto');
const { fixture } = require('./fixture.cjs');

const password = 'research backup password';
const tab = (page, name) => page.locator('[data-tab="' + name + '"]').click();
const base = page => page.url().replace(/#.*$/, '');
const api = (page, path, init) => page.evaluate(async ([p, i]) => {
  const r = await fetch('/api/research/' + p, { ...i, headers: { 'Content-Type': 'application/json', 'X-Omni-User': window.omniUser?.id || '' } });
  return r.status === 204 ? null : r.json();
}, [path, init || {}]);

const errors = [];
async function signedIn(t) {
  const { page, errors: own } = await fixture(t, false);
  page.on('pageerror', e => errors.push(e.message));
  own.length = 0;
  page.setDefaultTimeout(20000);
  await tab(page, 'account');
  for (const [k, v] of Object.entries({ password, confirm: password })) await page.locator('#password [name=' + k + ']').fill(v);
  await page.locator('#password [type=submit]').click();
  await page.waitForURL(/overview/);
  await tab(page, 'research');
  await page.goto(base(page) + '#/research/library');
  await page.locator('.rs-root').waitFor();
  return page;
}

test('a 60 MiB library backs up as volumes and restores every file from them', { timeout: 240000 }, async t => {
  let page = await signedIn(t);
  // Three 20 MiB PDFs on one paper (synthetic bytes).
  const files = [0, 1, 2].map(() => Buffer.concat([Buffer.from('%PDF-1.4\n'), randomBytes((20 << 20) - 16), Buffer.from('\n%%EOF')]));
  const shas = files.map(f => createHash('sha256').update(f).digest('hex'));
  for (const file of files) {
    const stored = await page.evaluate(async b64 => {
      const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
      const r = await fetch('/api/research/files', { method: 'POST', headers: { 'Content-Type': 'application/pdf', 'X-Omni-User': window.omniUser.id }, body: bytes });
      return r.json();
    }, file.toString('base64'));
    assert.ok(shas.includes(stored.sha256));
  }
  await api(page, 'items/paper-vol001', { method: 'PUT', body: JSON.stringify({ version: 0, kind: 'paper', title: 'Volumes',
    body: { attachments: shas.map(sha256 => ({ sha256 })) } }) });
  const plan = await api(page, 'export/plan');
  assert.equal(plan.volumes, 2);

  await page.goto(base(page) + '#/research/manage');
  const downloads = [];
  page.on('download', d => downloads.push(d));
  await page.locator('.panel [data-act=backup]').click();
  await page.locator('.toast', { hasText: '2 卷' }).or(page.locator('.rs-toast', { hasText: '2 卷' })).first().waitFor();
  for (let i = 0; i < 50 && downloads.length < 2; i++) await page.waitForTimeout(100);
  assert.deepEqual(downloads.map(d => d.suggestedFilename()).sort(),
    ['omni-research-library.part1of2.zip', 'omni-research-library.part2of2.zip']);
  const dir = mkdtempSync(join(tmpdir(), 'omni-volumes-'));
  const saved = [];
  for (const d of downloads) {
    const path = join(dir, d.suggestedFilename());
    copyFileSync(await d.path(), path);
    saved.push(path);
    assert.ok(readFileSync(path).length <= 52 << 20, 'each volume fits one cloud request');
  }

  // Restore in a blank Omni (its own server and storage), choosing both volumes in reverse order.
  const blank = await signedIn(t);
  for (const sha of shas) assert.equal(await blank.evaluate(async s => (await fetch('/api/research/files/' + s, { headers: { 'X-Omni-User': window.omniUser.id } })).status, sha), 404);
  await blank.goto(base(blank) + '#/research/manage');
  page = blank;
  await page.locator('.panel [data-act=restore]').waitFor();
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.panel [data-act=restore]').click();
  await (await chooser).setFiles(saved.sort().reverse());
  await page.locator('dialog.rs-sheet button[value=ok]').click();
  await page.locator('.toast, .rs-toast').filter({ hasText: '已恢复' }).first().waitFor({ timeout: 60000 });
  assert.equal((await api(page, 'items/paper-vol001')).title, 'Volumes');
  for (const [i, sha] of shas.entries()) {
    const digest = await page.evaluate(async s => {
      const r = await fetch('/api/research/files/' + s, { headers: { 'X-Omni-User': window.omniUser.id } });
      return [...new Uint8Array(await crypto.subtle.digest('SHA-256', await r.arrayBuffer()))].map(b => b.toString(16).padStart(2, '0')).join('');
    }, sha);
    assert.equal(digest, sha, 'file ' + i + ' restored byte for byte');
  }
  assert.deepEqual(errors, []);
});
