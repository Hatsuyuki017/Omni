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

test('homepage links follow the signed-in account across edits, reloads and removal', async t => {
  const { page, errors, url } = await fixture(t);
  const owner = 'https://owner.example/profile?lang=zh&view=bio#about';
  const member = 'https://reader.example/home';
  const nav = page.locator('a[data-tab=profile]');
  const input = page.locator('#homepage [name=url]');
  const waitForLink = href => page.locator(`a[data-tab=profile][href="${href}"]`).waitFor();
  const switchAccount = async (username,password,otherTab) => {
    await tab(page,'account');
    await page.locator('#logout').click();
    await page.locator('#login').waitFor();
    if (otherTab) await otherTab.locator('#login').waitFor();
    assert.equal(await nav.count(),0);
    await submit(page,'#login',{username,password});
    await page.locator('#schedule').waitFor();
  };

  await tab(page,'account');
  await submit(page,'#password',{password:ownerPassword,confirm:ownerPassword});
  await page.locator('#schedule').waitFor();
  await tab(page,'account');
  await submit(page,'#member',{username:'reader',password:memberPassword,confirm:memberPassword});
  await page.locator('#member [role=status]').filter({hasText:'reader'}).waitFor();
  await submit(page,'#homepage',{url:owner});
  await waitForLink(owner);
  await page.reload();
  await waitForLink(owner);
  assert.equal(await input.inputValue(),owner);
  assert.equal(await nav.getAttribute('target'),'_blank');
  const rel = (await nav.getAttribute('rel')).split(/\s+/);
  assert.ok(rel.includes('noopener') && rel.includes('noreferrer'));
  await page.context().route('https://owner.example/**', route => route.fulfill({
    contentType:'text/html',body:'<title>Example homepage</title>'
  }));
  const [popup] = await Promise.all([page.waitForEvent('popup'), nav.click()]);
  await popup.waitForURL(owner);
  assert.equal(await popup.evaluate(()=>window.opener===null && !document.referrer),true);
  await popup.close();

  const otherTab = await page.context().newPage();
  otherTab.setDefaultTimeout(5000);
  await otherTab.goto(url+'#/profile');
  assert.equal(await otherTab.locator('#homepage [name=url]').inputValue(),owner);
  await switchAccount('reader',memberPassword,otherTab);
  assert.equal(await otherTab.locator('#homepage [name=url]').inputValue(),'');
  assert.equal(await otherTab.locator('a[data-tab=profile]').getAttribute('href'),'#/profile');
  await otherTab.close();
  await waitForLink('#/profile');
  assert.equal(await nav.getAttribute('target'),null);
  await nav.click();
  assert.equal(await input.inputValue(),'');
  assert.equal(await page.locator('a[href*="owner.example"], iframe[name=profile]').count(),0);
  await submit(page,'#homepage',{url:member});
  await waitForLink(member);
  await tab(page,'account');
  await page.locator('#logout').waitFor();
  assert.equal(await input.inputValue(),member);
  await submit(page,'#homepage',{url:member+'/updated'});
  await waitForLink(member+'/updated');
  await page.goto(url+'#/profile');
  await page.reload();
  await waitForLink(member+'/updated');
  assert.equal(await input.inputValue(),member+'/updated');
  await page.locator('#homepage [data-clear-homepage]').click();
  await waitForLink('#/profile');
  await page.reload();
  assert.equal(await input.inputValue(),'');
  assert.equal(await nav.getAttribute('href'),'#/profile');
  await switchAccount('jzshang',ownerPassword);
  await waitForLink(owner);
  assert.deepEqual(errors, []);
});

test('a failed homepage save after navigation leaves the previous link and a usable form', async t => {
  const { page, errors } = await fixture(t);
  const original = 'https://example.org/old';
  await tab(page,'profile');
  await submit(page,'#homepage',{url:original});
  await page.locator('a[data-tab=profile][target="_blank"]').waitFor();
  let release;
  const delay = new Promise(resolve => { release = resolve; });
  await page.route('**/api/homepage',async route => {
    if (route.request().method() !== 'PUT') return route.continue();
    await delay;
    await route.fulfill({status:503,json:{error:'storage'}});
  });
  await submit(page,'#homepage',{url:'https://example.org/new'});
  await tab(page,'account');
  await page.locator('#password').waitFor();
  await page.locator('#homepage input:disabled').waitFor();
  release();
  await page.locator('#homepage [role=status]').filter({hasText:'未保存'}).waitFor();
  assert.equal(await page.locator('#homepage input').isEnabled(),true);
  assert.equal(await page.locator('#homepage input').inputValue(),original);
  assert.equal(await page.locator('a[data-tab=profile]').getAttribute('href'),original);
  assert.deepEqual(errors, []);
});

test('owner choices propagate to other tabs and the desktop file, including legacy migration', async t => {
  const { page, file, errors, url } = await fixture(t);
  await page.locator('#schedule').waitFor();
  const second = await page.context().newPage();
  second.setDefaultTimeout(5000);
  await second.goto(url+'#/calendar');
  const calendar = second.frameLocator('iframe[name=calendar]');
  await calendar.locator('html[data-omni-font=song]').waitFor();
  await tab(page,'fonts');
  await page.locator('[data-font=kai]').click();
  await calendar.locator('html[data-omni-font=kai]').waitFor();
  const widget = () => JSON.parse(readFileSync(join(dirname(file),'omni-appearance.json'),'utf8'));
  assert.equal(widget().fonts['zh-Hans'],'kai');
  await tab(page,'palette');
  const picker = page.frameLocator('iframe[name=quiz]');
  await picker.locator('#palSearch').fill('hamlet');
  await picker.locator('[data-preview=hamlet]').click();
  await calendar.locator('html[data-palette=hamlet]').waitFor();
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
