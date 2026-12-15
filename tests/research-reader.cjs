// P1-2 and P1-3: Markdown documents linked to a paper are available in the PDF split pane,
// quotes go into the chosen document, and every reader control keeps its state.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { execFileSync } = require('node:child_process');
const { fixture } = require('./fixture.cjs');

const password = 'research reader password';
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
  try { await page.locator('.rs-selmenu:not([hidden])').waitFor(); }
  catch (e) { if (process.env.RS_DEBUG) { await page.screenshot({ path: process.env.RS_DEBUG + '/sel.png' }); console.log('SEL', await page.evaluate(() => [document.getSelection().toString(), document.querySelector('.rs-zoom__value').textContent])); } throw e; }
}
const pageNo = page => page.locator('input[data-page]').inputValue();

test('linked Markdown documents open in the PDF split pane and receive quotes', { timeout: 180000 }, async t => {
  const { page, errors } = await fixture(t, false);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await tab(page, 'account');
  for (const [k, v] of Object.entries({ password, confirm: password })) await page.locator('#password [name=' + k + ']').fill(v);
  await page.locator('#password [type=submit]').click();
  await page.waitForURL(/overview/);
  await tab(page, 'research');
  const dir = mkdtempSync(join(tmpdir(), 'omni-reader-'));
  const pdf = join(dir, 'paper.pdf');
  execFileSync('python3', [join(__dirname, 'make_pdf.py'), pdf, '10', 'Synthetic Krill Acoustics Study']);
  await page.goto(base(page) + '#/research/library');
  let chooser = page.waitForEvent('filechooser');
  await page.locator('[data-act=pdf]').click();
  await (await chooser).setFiles(pdf);
  await page.locator('.rs-row').first().waitFor();
  const paperId = (await api(page, 'items')).items.find(i => i.kind === 'paper').id;

  // Import two existing Markdown documents from the paper's notes tab.
  writeFileSync(join(dir, 'reading.md'), '# Reading log\n\nEnergy $E = mc^2$ and ![dot](images/dot.png)\n\nSee [[Synthetic Krill Acoustics Study]].\n');
  writeFileSync(join(dir, 'questions.md'), '# Group meeting questions\n\n- [ ] Why 120 kHz?\n');
  await page.goto(base(page) + `#/research/paper/${paperId}/notes`);
  chooser = page.waitForEvent('filechooser');
  await page.locator('.rs-pad [data-act=import]').click();
  await (await chooser).setFiles([join(dir, 'reading.md'), join(dir, 'questions.md')]);
  // Importing opens the first document; both are linked to the paper.
  for (let i = 0; i < 50 && (await api(page, 'items')).items.filter(x => x.kind === 'doc').length < 2; i++) await page.waitForTimeout(200);
  const docs = (await api(page, 'items')).items.filter(i => i.kind === 'doc');
  assert.equal(docs.length, 2);
  const reading = docs.find(d => d.title === 'Reading log'), questions = docs.find(d => d.title === 'Group meeting questions');

  // The split pane lists both documents; no empty "no notes" placeholder.
  await page.goto(base(page) + `#/research/paper/${paperId}/read`);
  await page.locator('.rs-reader[data-ready]').waitFor({ timeout: 15000 });
  const picker = page.locator('.rs-notes-pane [data-note]');
  const options = await picker.locator('option').allInnerTexts();
  assert.ok(options.includes('Reading log') && options.includes('Group meeting questions'), options.join('|'));
  assert.ok(!options.some(o => /还没有笔记|no notes/.test(o)));

  // Choose the reading log and quote page 7 into it.
  await picker.selectOption(reading.id);
  await page.locator('.rs-notes-pane .rs-source').waitFor();
  assert.match(await page.locator('.rs-notes-pane .rs-source').inputValue(), /Energy \$E = mc\^2\$/);
  await page.locator('input[data-page]').fill('7');
  await page.locator('input[data-page]').press('Enter');
  await selectText(page, 7, 'Krill swarms scatter sound');
  await page.locator('.rs-selmenu [data-sel=quote]').click();
  await page.waitForFunction(() => /omni:\/\//.test(document.querySelector('.rs-notes-pane .rs-source').value));
  await page.locator('.rs-notes-pane .rs-save[data-state=saved]').waitFor({ timeout: 8000 });

  // Switching documents saves the current one first.
  await page.locator('.rs-notes-pane .rs-source').evaluate(el => { el.focus(); el.selectionStart = el.selectionEnd = el.value.length; });
  await page.locator('.rs-notes-pane .rs-source').pressSequentially('\nTyped just before switching.', { delay: 1 });
  await picker.selectOption(questions.id);
  await page.waitForFunction(() => /Why 120 kHz/.test(document.querySelector('.rs-notes-pane .rs-source')?.value || ''));
  const saved = await api(page, 'items/' + reading.id);
  assert.match(saved.body.text, /Krill swarms scatter sound/);
  assert.match(saved.body.text, /Typed just before switching\./);
  assert.match(saved.body.text, /!\[dot\]\(images\/dot\.png\)/, 'the original image reference is kept');
  assert.match(saved.body.text, /\[\[Synthetic Krill Acoustics Study\]\]/, 'the original link is kept');
  assert.ok(saved.body.links.includes(paperId));
  assert.equal((await api(page, 'items')).items.filter(i => i.kind === 'note').length, 0, 'no extra note was created');
  assert.deepEqual(errors, []);
});

test('reader controls: paging, jump, outline, zoom, search, marks, ink, quotes and restored layout', { timeout: 180000 }, async t => {
  const { page, errors } = await fixture(t, false);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await tab(page, 'account');
  for (const [k, v] of Object.entries({ password, confirm: password })) await page.locator('#password [name=' + k + ']').fill(v);
  await page.locator('#password [type=submit]').click();
  await page.waitForURL(/overview/);
  await tab(page, 'research');
  const pdf = join(mkdtempSync(join(tmpdir(), 'omni-reader-')), 'paper.pdf');
  execFileSync('python3', [join(__dirname, 'make_pdf.py'), pdf, '10', 'Reader Controls Study']);
  await page.goto(base(page) + '#/research/library');
  const chooser = page.waitForEvent('filechooser');
  await page.locator('[data-act=pdf]').click();
  await (await chooser).setFiles(pdf);
  await page.locator('.rs-row').first().waitFor();
  const paperId = (await api(page, 'items')).items.find(i => i.kind === 'paper').id;
  await page.goto(base(page) + `#/research/paper/${paperId}/read`);
  await page.locator('.rs-reader[data-ready]').waitFor({ timeout: 15000 });

  // Paging buttons and the page box.
  await page.locator('.rs-pager [data-act=next]').click();
  await page.waitForFunction(() => document.querySelector('input[data-page]').value === '2');
  await page.locator('.rs-pager [data-act=prev]').click();
  await page.waitForFunction(() => document.querySelector('input[data-page]').value === '1');
  await page.locator('.rs-pager [data-act=prev]').click();
  assert.equal(await pageNo(page), '1', 'no page before the first');
  await page.locator('input[data-page]').fill('10');
  await page.locator('input[data-page]').press('Enter');
  await page.waitForFunction(() => document.querySelector('input[data-page]').value === '10');
  await page.locator('.rs-pager [data-act=next]').click();
  await page.waitForTimeout(300);
  assert.equal(await pageNo(page), '10', 'no page after the last');

  // Outline jumps to Results on page 7; search finds page 7.
  await page.locator('[data-side=outline]').click();
  await page.locator('.rs-side-body', { hasText: 'Results' }).locator('text=Results').first().click();
  await page.waitForFunction(() => document.querySelector('input[data-page]').value === '7');
  await page.locator('[data-search]').fill('Krill swarms');
  await page.locator('[data-search]').press('Enter');
  await page.locator('.rs-side-body [data-hit="7"]').first().waitFor();


  // Highlight and underline on page 7, then ink.
  await selectText(page, 7, 'Krill swarms scatter sound');
  await page.locator('.rs-selmenu [data-hl=green]').click();
  await page.locator('.rs-page[data-page="7"] .rs-hl--highlight').first().waitFor();
  await selectText(page, 7, 'strongly at 120 kHz');
  await page.locator('.rs-selmenu [data-sel=underline]').click();
  await page.locator('.rs-page[data-page="7"] .rs-hl--underline').first().waitFor();
  await page.locator('.rs-reader__bar [data-tool=pen]').click();
  const box = await page.locator('.rs-page[data-page="7"]').boundingBox();
  await page.mouse.move(box.x + 80, box.y + 120);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(box.x + 80 + i * 10, box.y + 120 + i * 3);
  await page.mouse.up();
  await page.locator('.rs-reader__bar [data-tool=none]').click();
  await page.waitForFunction(async () => (await (await fetch('/api/research/items', { headers: { 'X-Omni-User': window.omniUser.id } })).json()).items.some(i => i.kind === 'ink'), null, { timeout: 8000 });

  // Zoom in, then fit width; the zoom is restored when the paper is reopened.
  await page.locator('[data-act=in]').click();
  await page.locator('[data-act=in]').click();
  const zoomed = await page.locator('.rs-zoom__value').innerText();
  assert.notEqual(zoomed, '100%');

  // Drag the split divider; its ratio is remembered.
  const handle = await page.locator('.rs-reader .rs-split__handle').boundingBox();
  await page.mouse.move(handle.x + handle.width / 2, handle.y + 200);
  await page.mouse.down();
  await page.mouse.move(handle.x - 140, handle.y + 200, { steps: 6 });
  await page.mouse.up();
  const ratio = await page.evaluate(() => Object.entries(localStorage).find(([k]) => k.startsWith('omni.research.split.reader'))?.[1]);
  assert.ok(ratio, 'split ratio stored');

  // Focus mode toggles and is cleared on leaving.
  await page.locator('[data-act=focus]').click();
  assert.equal(await page.evaluate(() => document.body.classList.contains('rs-focus')), true);

  // Leave and come back: page 7, zoom, marks, ink and split ratio are restored.
  await page.goto(base(page) + '#/research/library');
  await page.locator('.rs-root .rs-row').first().waitFor();
  assert.equal(await page.evaluate(() => document.body.classList.contains('rs-focus')), false);
  await page.goto(base(page) + `#/research/paper/${paperId}/read`);
  await page.locator('.rs-reader[data-ready]').waitFor({ timeout: 15000 });
  await page.waitForFunction(() => document.querySelector('input[data-page]').value === '7');
  assert.equal(await page.locator('.rs-zoom__value').innerText(), zoomed);
  await page.locator('.rs-page[data-page="7"] .rs-hl--underline').first().waitFor();
  assert.equal(await page.locator('.rs-page[data-page="7"] .rs-ink-layer').count(), 1);
  assert.equal(await page.evaluate(() => Object.entries(localStorage).find(([k]) => k.startsWith('omni.research.split.reader'))?.[1]), ratio);
  await page.locator('[data-act=fit]').click();
  assert.notEqual(await page.locator('.rs-zoom__value').innerText(), zoomed);
  assert.deepEqual(errors, []);
});
