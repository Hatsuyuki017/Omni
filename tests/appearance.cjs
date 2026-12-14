// Exercise the actual Quiz Ledger picker and archived pages in a fresh profile.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { existsSync } = require('node:fs');
const { join } = require('node:path');
const { fixture, tab } = require('./fixture.cjs');
const project = (page, key) => page.frameLocator('iframe[name="' + key + '"]');

async function choosePalette(page, id) {
  await tab(page, 'palette');
  const quiz = project(page, 'quiz');
  await quiz.locator('#palSearch').fill(id);
  await quiz.locator('[data-preview="' + id + '"]').click();
  await page.locator('html[data-palette="' + id + '"]').waitFor();
}

async function check(page, name) {
  const actual = await page.evaluate(name => {
    const doc = document.querySelector('iframe[name="' + name + '"]').contentDocument;
    function read(d) {
      const el = d.documentElement;
      const style = d.defaultView.getComputedStyle(el);
      const value = key => style.getPropertyValue('--' + key).trim();
      return {
        palette: el.dataset.palette, scheme: style.colorScheme, font: el.dataset.omniFont,
        colors: ['bg','ink','a','b','c','d','e'].map(key => value('p-' + key)),
        display: value('display'), mono: value('mono'), body: value('body')
      };
    }
    return { outer: read(document), inner: read(doc) };
  }, name);
  assert.deepEqual(actual.inner, actual.outer, name);
}

test('Markov uses the app ring and dot without the launcher background', async t => {
  const { page, errors } = await fixture(t);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await choosePalette(page, 'markov-blackboard');
  const shapes = await page.evaluate(async () => {
    const svg = await (await fetch(document.querySelector('link[rel=icon]').href)).text();
    const icon = new DOMParser().parseFromString(svg, 'image/svg+xml');
    return [icon.querySelector('path:last-of-type').getAttribute('d'), icon.querySelector('circle').getAttribute('r')];
  });
  const quiz = project(page, 'quiz');
  for (const mark of [page.locator('#spineIcon'), quiz.locator('#spineIcon'),
      quiz.locator('[data-preview=markov-blackboard] .pcard__plate')]) {
    assert.equal(await mark.locator('path').getAttribute('d'), shapes[0]);
    assert.equal(await mark.locator('circle').getAttribute('r'), shapes[1]);
    assert.equal(await mark.locator('rect, polygon').count(), 0);
  }
  assert.deepEqual(errors, []);
});

test('one palette and font plan reach hidden tabs, future tabs and reloaded calendars', async t => {
  const { page, errors, file } = await fixture(t);
  const documentWrites = [];
  page.on('request', request => {
    if (request.method() === 'PUT' && request.url().endsWith('/api/documents')) {
      documentWrites.push(Object.keys(request.postDataJSON()));
    }
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await tab(page, 'fonts');
  await page.locator('[data-font=hei]').click();
  await page.locator('html[data-omni-font=hei]').waitFor();
  await tab(page, 'calendar');
  const calendar = project(page, 'calendar');
  await calendar.locator('html[data-omni-font=hei]').waitFor();
  await check(page, 'calendar');
  await calendar.locator('#btnNew').click();
  await calendar.locator('#fNote').fill('draft');
  await choosePalette(page, 'the-matrix');
  await page.locator('html[data-paper=dark]').waitFor();
  for (const name of ['calendar', 'quiz']) await check(page, name);
  assert.ok(!existsSync(file), 'Appearance must not create or overwrite the calendar');
  await tab(page, 'calendar');
  assert.equal(await calendar.locator('#fNote').inputValue(), 'draft');
  await calendar.locator('#entrySheet [data-cancel]').first().click();
  await calendar.locator('#btnSettings').click();
  await calendar.locator('[data-omni-fonts]').click();
  await page.locator('[data-font=kai]').click();
  await page.locator('[data-lang=en]').click();
  await page.locator('[data-font=didone]').click();
  await page.locator('html[data-omni-font=didone]').waitFor();
  for (const name of ['calendar', 'quiz']) await check(page, name);
  await page.locator('[data-lang=zh]').click();
  await page.locator('[data-font=kai].is-on').waitFor();
  await tab(page, 'calendar');
  await calendar.locator('[data-view=palette]').click();
  await project(page, 'quiz').locator('#palSearch').waitFor();
  await choosePalette(page, 'turing');
  await tab(page, 'calendar');
  await page.reload();
  await calendar.locator('html[data-palette=turing][data-omni-font=kai]').waitFor();
  await calendar.locator('html').evaluate(() => {
    window.Fonts.apply('en', 'ledger');
    window.Theme.init();
  });
  await check(page, 'calendar');
  assert.deepEqual(documentWrites, [], 'Appearance changes should not write to the question bank');
  assert.deepEqual(errors, []);
});

test('NeurIPS index, article, language link and handbook retain the shared dark paper', async t => {
  if (!existsSync(join(__dirname, '../.upstream/NeurIPS26/index.zh.html'))) return t.skip('No private checkout');
  const { page, errors } = await fixture(t);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await choosePalette(page, 'hamlet');
  await tab(page, 'fonts');
  await page.locator('[data-font=hei]').click();
  await tab(page, 'learning');
  await page.locator('a[href="#/learning/conference/neurips26"]').click();
  const notes = project(page, 'neurips');
  async function waitForPaper() {
    await notes.locator('html[data-omni-font=hei][data-palette=hamlet][data-paper=dark]').waitFor();
    await check(page, 'neurips');
  }
  await waitForPaper();
  await notes.locator('article.note h3 a').first().click();
  await notes.locator('#handbook-nav').waitFor({ state:'attached' });
  await waitForPaper();
  const background = await notes.locator('.hero-card').evaluate(el => {
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.fillStyle = getComputedStyle(el).backgroundColor;
    ctx.fillRect(0,0,1,1);
    return Array.from(ctx.getImageData(0,0,1,1).data);
  });
  assert.ok(background[3] > 0 && Math.max(...background.slice(0,3)) < 115, 'Light ink needs dark paper');
  await notes.locator('.langsw').click();
  await notes.locator('html[lang=en]').waitFor();
  await waitForPaper();
  await notes.locator('a.brand').click();
  await notes.locator('article.note').first().waitFor();
  await waitForPaper();
  await notes.locator('.topnav a[href*="handbook"]').click();
  await notes.locator('#schedule').waitFor({ state:'attached' });
  await waitForPaper();
  await notes.locator('#custom').click();
  await project(page, 'quiz').locator('#palSearch').waitFor();
  await choosePalette(page, 'warm');
  await check(page, 'neurips');
  assert.deepEqual(errors, []);
});
