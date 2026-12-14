// Integration checks with a disposable browser profile and a temporary ledger.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {existsSync} = require('node:fs');
const {join} = require('node:path');
const { fixture, tab } = require('./fixture.cjs');

test('real banks, graded progress, palette preview, language and type preferences', async t => {
  const {page, errors} = await fixture(t, false);
  await page.emulateMedia({reducedMotion:'reduce'});
  const q = page.frameLocator('iframe[name="quiz"]');
  await page.locator('.courses .course').nth(1).click();
  await q.locator('.course[data-arg="ao-2026s2"][aria-pressed="true"]').waitFor();
  assert.equal(await q.locator('.course[aria-pressed=true]').count(), 1);
  const actual = await q.locator('.tile__v').first().innerText();
  await q.locator('[data-act=start]').click();
  await q.locator('[data-act=pick]').first().click();
  await q.locator('[data-act=submit]').click();
  await q.locator('.fb').first().waitFor();
  await tab(page, 'overview');
  await page.locator('.tiles').waitFor();
  assert.equal(await page.locator('.tile__v').nth(1).innerText(), actual);
  assert.equal(await page.locator('.tile__v').nth(2).innerText(), '1');
  await tab(page, 'practice');
  await q.locator('.fb').first().waitFor();
  await tab(page, 'palette');
  await page.locator('#nav [data-tab=customize][aria-current]').waitFor();
  await page.locator('#customize-nav [data-tab=palette][aria-current]').waitFor();
  await q.locator('#palSearch').fill('Turing');
  const card = q.locator('[data-preview="turing"]');
  await card.hover();
  await q.locator('#peek.is-on').waitFor();
  await card.click();
  await page.locator('html[data-palette="turing"]').waitFor();
  await tab(page,'fonts');
  await page.locator('[data-font=hei]').click();
  await page.reload();
  await page.locator('[data-font=hei].is-on').waitFor();
  await page.locator('html[data-palette="turing"]').waitFor();
  await tab(page, 'practice');
  // The title is present before the quiz-ready handshake applies the saved font.
  await q.locator('html[data-omni-font="hei"] #viewTitle').waitFor();
  assert.match(await q.locator('html').evaluate(el=>el.style.getPropertyValue('--display')),/Work Sans/);
  await page.locator('[data-lang=en]').click();
  await q.getByText('Banks', {exact:true}).first().waitFor();
  await tab(page, 'fonts');
  await page.locator('[data-font=didone]').click();
  await page.locator('[data-lang=zh]').click();
  await page.locator('[data-font=hei].is-on').waitFor();
  assert.deepEqual(errors, []);
});

test('a new account has no default homepage and rejects unsafe links on mobile', async t => {
  const {page, errors} = await fixture(t, true);
  await tab(page, 'profile');
  await page.locator('#nav [data-tab=account][aria-current]').waitFor();
  assert.deepEqual(await page.locator('#nav [data-tab]').evaluateAll(links => links.map(a => a.dataset.tab)),
    ['overview','calendar','learning','research','practice','customize','account']);
  assert.equal(await page.locator('#nav').evaluate(el => el.scrollWidth <= el.clientWidth), true);
  const input = page.locator('#homepage [name=url]');
  assert.equal(await input.inputValue(),'');
  assert.equal(await page.locator('iframe[name=profile], a[href*="/apps/profile/"]').count(),0);
  assert.equal(await page.locator('#view').evaluate(el=>el.scrollWidth<=el.clientWidth),true);
  for (const invalid of ['javascript:alert(1)', 'https://user:password@example.org/']) {
    await input.fill(invalid);
    await page.locator('#homepage [type=submit]').click();
    assert.equal(await input.getAttribute('aria-invalid'),'true');
    assert.match(await page.locator('#homepage [role=status]').innerText(),/https:/);
    assert.equal(await page.locator('a[data-tab=profile]').getAttribute('href'),'#/profile');
  }
  await page.reload();
  assert.equal(await input.inputValue(),'');
  assert.deepEqual(errors, []);
});

test('both learning categories and Markdown drafts', async t => {
  const {page, errors} = await fixture(t, true);
  await tab(page, 'learning');
  if (existsSync(join(__dirname,'../.upstream/NeurIPS26/index.zh.html'))) {
    const rows = page.locator('.notes-list .read-row');
    await rows.first().waitFor();
    assert.ok(await rows.count() >= 3);
    for (const date of await rows.locator('time').allTextContents()) assert.match(date, /^\d{4}-\d{2}-\d{2}$/);
    await rows.first().click();
    const notes = page.frameLocator('iframe[name=neurips]');
    await notes.locator('body').waitFor();
    assert.match(await notes.locator('head title').textContent(), /NeurIPS/i);
    await page.locator('#archive-nav a').first().click();
    await page.locator('[href$="/handbook"]').click();
    await notes.locator('#schedule').waitFor({state:'attached'});
    await page.locator('#archive-nav a').first().click();
  } else await page.locator('a[href*="github.com/Hatsuyuki017/NeurIPS26"]').waitFor();
  await page.locator('[data-to$="/blog"]').click();
  await page.locator('.blog a[href$="/new"]').click();
  await page.locator('[name=title]').fill('学习记录');
  await page.locator('.blog textarea').fill('**Omni** $x^2$ <img onerror="alert(1)">');
  await page.locator('.blog .katex').waitFor();
  await page.reload();
  assert.equal(await page.locator('[name=title]').inputValue(), '学习记录');
  await page.locator('.blog [type=submit]').click();
  await page.locator('.blog article .katex').waitFor();
  assert.equal(await page.locator('.blog article img').count(),0);
  await tab(page, 'overview');
  await page.locator('.read-row').filter({hasText:'学习记录'}).click();
  await page.locator('.blog article strong').waitFor();
  assert.deepEqual(errors, []);
});
