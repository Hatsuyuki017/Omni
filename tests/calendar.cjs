// Run with node --test tests/calendar.cjs (Playwright and Chrome required).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, existsSync } = require('node:fs');
const { fixture } = require('./fixture.cjs');

for (const mobile of [false, true]) {
  test('Omni calendar round trip on ' + (mobile ? 'mobile' : 'desktop'), async t => {
    const { page, file, errors } = await fixture(t, mobile);
    const outer = selector => page.locator(selector);
    const calendar = page.frameLocator('iframe[name=calendar]');
    const inner = selector => calendar.locator(selector);
    const press = locator => mobile ? locator.tap() : locator.click();
    const tab = name => press(outer('[data-tab="' + name + '"]'));
    const overview = () => tab('overview');
    const day = date => outer('.week [data-day="' + date + '"]');
    const agenda = outer('.agenda .read-row');
    const sheet = inner('#entrySheet[open]');
    async function checkDate(date) {
      await sheet.waitFor();
      assert.equal(await inner('#fDate').inputValue(), date);
    }
    async function draft(start, end, note) {
      await inner('#fStart').fill(start);
      await inner('#fEnd').fill(end);
      await inner('#fNote').fill(note);
    }
    async function save(selector = '#fSave') {
      const [response] = await Promise.all([
        page.waitForResponse(r => r.url().endsWith('/api/ledger') && r.request().method() === 'PUT'),
        press(inner(selector))
      ]);
      assert.equal(response.status(), 204);
      const text = readFileSync(file, 'utf8');
      await page.waitForFunction(raw => localStorage.getItem('study-ledger-v1') === raw, text);
      await sheet.waitFor({ state: 'hidden' });
      return JSON.parse(text).entries;
    }

    const today = '2026-12-13', monday = '2026-12-14', tuesday = '2026-12-15';
    assert.equal(await day(today).getAttribute('aria-pressed'), 'true');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await press(outer('.no-entries a'));
    await checkDate(today);
    assert.ok(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth));
    await inner('#fItem').selectOption('__custom');
    await inner('#fItemCustom').fill('Omni 复习');
    await draft('09:30', '10:45', '未保存的计划');
    await overview();
    await outer('.no-entries').waitFor();
    assert.ok(!existsSync(file), 'Viewing a draft should not write the ledger');
    await tab('calendar');
    await checkDate(today);
    assert.equal(await inner('#fNote').inputValue(), '未保存的计划');
    assert.equal(await inner('#fItemCustom').inputValue(), 'Omni 复习');
    const created = await save();
    assert.equal(created.length, 1);
    assert.equal(created[0].itemName, 'Omni 复习');
    await overview();
    assert.match(await agenda.innerText(), /09:30–10:45/);
    assert.match(await agenda.innerText(), /进行中/);

    // Open an existing plan while a different sheet is hidden. Closing the
    // old sheet must not clear the edit ID and duplicate the saved record.
    await press(outer('#actions [href^="#/calendar/new/"]'));
    await checkDate(today);
    await inner('#fNote').fill('临时草稿');
    await overview();
    page.once('dialog', dialog => dialog.dismiss());
    await press(agenda);
    await checkDate(today);
    assert.equal(await inner('#fNote').inputValue(), '临时草稿');
    await overview();
    page.once('dialog', dialog => dialog.accept());
    await press(agenda);
    await inner('#fDelete').waitFor();
    await checkDate(today);
    assert.equal(await inner('#fNote').inputValue(), '未保存的计划');
    await draft('09:30', '11:15', '修改后的计划');
    const edited = await save();
    assert.equal(edited.length, 1);
    assert.equal(edited[0].id, created[0].id);
    assert.equal(edited[0].end, 675);
    await page.reload();
    await inner('[data-ev="' + edited[0].id + '"]').waitFor();
    await overview();
    assert.match(await agenda.innerText(), /修改后的计划/);

    await press(outer('[data-step="7"]'));
    await press(day(monday));
    await press(outer('#actions [href^="#/calendar/new/"]'));
    await checkDate(monday);
    await draft('23:30', '00:30', '跨日计划');
    const split = await save();
    assert.deepEqual(split.map(e => [e.day, e.start, e.end]), [
      [today, 570, 675], [monday, 1410, 1440], [tuesday, 0, 30]
    ]);
    assert.ok(await inner('.tt__col[data-day="' + monday + '"] [data-ev]').isVisible(),
      'The calendar should show the selected week after saving a plan from the overview');
    await overview();
    assert.equal(await day(monday).getAttribute('aria-pressed'), 'true');
    assert.match(await agenda.innerText(), /23:30–24:00/);
    await press(day(tuesday));
    assert.match(await agenda.innerText(), /00:00–00:30/);
    await press(outer('[href="#/calendar/day/' + tuesday + '"]'));
    await inner('.tt[data-days="1"] .tt__col[data-day="' + tuesday + '"] [data-ev]').waitFor();

    await overview();
    await press(outer('[data-step="0"]'));
    await press(agenda);
    await checkDate(today);
    page.once('dialog', dialog => dialog.accept());
    const remaining = await save('#fDelete');
    assert.deepEqual(remaining, split.slice(1));
    await overview();
    await page.reload();
    await outer('.no-entries').waitFor();
    await press(outer('.no-entries a'));
    await checkDate(today);
    await draft('23:45', '00:00', '恰好午夜结束');
    const midnight = await save();
    assert.equal(midnight.length, 3);
    assert.ok(midnight.every(e => e.end > e.start), 'Midnight must not create a zero-length entry');
    assert.equal(midnight.find(e => e.day === today).end, 1440);
    assert.deepEqual(errors, []);
  });
}
