// No user credentials, mail or real calendar files are used in these checks.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { dirname, join } = require('node:path');
const { execFileSync } = require('node:child_process');
const { fixture } = require('./fixture.cjs');

const tab = (page, name) => page.locator('[data-tab="'+name+'"]').click();
const ownerPassword = 'isolated owner password';
const memberPassword = 'isolated member password';
async function submit(page, form, fields) {
  for (const [key,value] of Object.entries(fields)) {
    await page.locator(form+' [name='+key+']').fill(value);
  }
  await page.locator(form+' [type=submit]').click();
}

function seedMail(file) {
  execFileSync('python3',['-c',`from pathlib import Path
from omni_mail import MailService
import sys
MailService(Path(sys.argv[1]).with_suffix(".omni")).import_snapshot('owner',[
  {"subject": "Reminder <b>only text</b>", "sender": "Test", "summary": "Please reply tomorrow.",
   "webLink": "https://outlook.live.com/owa/?ItemID=test&viewmodel=ReadMessageItem",
   "receivedDateTime": "2026-12-13T07:00:00Z"},
  {"subject":"No link", "webLink":"https://example.org/", "summary":"<img onerror=alert(1)>"}
])`,file],{cwd:join(__dirname,'..')});
}

test('account setup, mail titles, sign-out and isolated member state', async t => {
  const { page, file, errors, url } = await fixture(t, true);
  await page.emulateMedia({reducedMotion:'reduce'});
  seedMail(file);
  const sections = page.locator('#view .pad > section');
  await sections.first().waitFor();
  assert.deepEqual(await sections.evaluateAll(nodes => nodes.map(s=>s.id)),['schedule','mail-panel','learning','practice']);
  assert.equal(await page.locator('.mail-entry').count(),0);
  await tab(page,'fonts');
  await page.locator('[data-font=hei]').click();
  await tab(page,'overview');
  await page.locator('#actions [href$="blog/new"]').click();
  await page.locator('[name=title]').fill('Personal notes');
  await page.locator('.blog textarea').fill('Private post');
  await page.locator('.blog [type=submit]').click();
  await page.locator('.blog article').waitFor();
  await tab(page,'account');
  await submit(page,'#password',{password:ownerPassword,confirm:ownerPassword});
  const title = page.locator('.mail-entry h4 a');
  await title.waitFor();
  assert.equal(await title.count(),1);
  assert.equal(await title.innerText(),'Reminder <b>only text</b> ↗');
  assert.equal(await title.getAttribute('href'),'https://outlook.live.com/owa/?ItemID=test&viewmodel=ReadMessageItem');
  assert.equal(await title.getAttribute('target'),'_blank');
  assert.equal(await page.locator('.mail-entry img, .mail-entry b').count(),0);
  assert.match(await page.locator('#mail-panel').innerText(),/Please reply tomorrow/);
  assert.equal(await page.locator('#view').evaluate(el=>el.scrollWidth<=el.clientWidth),true);
  await tab(page,'account');
  await page.locator('#connect').waitFor();
  await submit(page,'#member',{username:'reader',password:memberPassword,confirm:memberPassword});
  await page.locator('#member [role=status]').filter({hasText:'reader'}).waitFor();
  await page.locator('#logout').click();
  await page.locator('#login').waitFor();
  assert.equal(await page.evaluate(()=>localStorage.getItem('omni.blog.v1')),null);
  assert.equal((await page.request.get(url+'api/mail')).status(),401);
  await submit(page,'#login',{username:'reader',password:memberPassword});
  await page.locator('#mail-panel').waitFor();
  assert.equal(await page.locator('html').getAttribute('data-omni-font'),'song');
  assert.doesNotMatch(await page.locator('#view').innerText(),/Reminder|Personal notes/);
  await tab(page,'fonts');
  await page.locator('[data-font=kai]').click();
  await tab(page,'account');
  await page.locator('#logout').click();
  await submit(page,'#login',{username:'jzshang',password:ownerPassword});
  await title.waitFor();
  assert.equal(await page.locator('html').getAttribute('data-omni-font'),'hei');
  assert.match(await page.locator('#learning').innerText(),/Personal notes/);
  assert.deepEqual(errors, []);
});

test('owner choices propagate to other tabs and the desktop file, including legacy migration', async t => {
  const { page, file, errors, url } = await fixture(t);
  await page.locator('#schedule').waitFor();
  const second = await page.context().newPage();
  second.setDefaultTimeout(5000);
  await second.goto(url+'#/profile');
  const profile = second.frameLocator('iframe[name=profile]');
  await profile.locator('html[data-omni-font=song]').waitFor();
  await tab(page,'fonts');
  await page.locator('[data-font=kai]').click();
  await profile.locator('html[data-omni-font=kai]').waitFor();
  const widget = () => JSON.parse(readFileSync(join(dirname(file),'omni-appearance.json'),'utf8'));
  assert.equal(widget().fonts['zh-Hans'],'kai');
  await tab(page,'palette');
  const picker = page.frameLocator('iframe[name=quiz]');
  await picker.locator('#palSearch').fill('hamlet');
  await picker.locator('[data-preview=hamlet]').click();
  await profile.locator('html[data-palette=hamlet]').waitFor();
  assert.equal(widget().palette,'hamlet');
  await second.close();
  await page.evaluate(()=>localStorage.setItem('omni.blog.v1',JSON.stringify({
    app:'omni-blog',version:1,drafts:[],posts:[{id:'legacy',title:'Existing blog',body:'Test',updated:'2026-12-10T10:00:00.000Z'}]
  })));
  await page.goto(url+'#/overview');
  await page.reload();
  await page.locator('#learning').getByText('Existing blog').waitFor();
  assert.equal(await page.evaluate(()=>localStorage.getItem('omni.blog.v1')),null);
  assert.deepEqual(errors, []);
});
