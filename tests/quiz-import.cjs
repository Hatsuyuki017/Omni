const {test} = require('node:test');
const assert = require('node:assert/strict');
const {fixture} = require('./fixture.cjs');

test('general bank imports are account-local, playable after reload and removable without losing attempts', async t => {
  const {page,errors} = await fixture(t);
  const q = page.frameLocator('iframe[name="quiz"]');
  const tab = name => page.locator('[data-tab="'+name+'"]').click();
  const key = 'quiz-ledger.banks.v1';
  const payload = {
    schema:'quiz-ledger/bank@1',id:'entrance-2026',
    course:{code:'EXAM',scope:'general',year:2026,title:'考研真题'},
    units:[{id:'U1',title:'真题'}],
    questions:[
      {id:'Q1',unit:'U1',type:'true_false',question:'1 + 1 = 2',answer:true},
      {id:'Q2',unit:'U1',type:'fill_blank',question:'1 + 2 = ____',answer:['3']}
    ]
  };
  const upload = raw => q.locator('#bankFile').setInputFiles({
    name:'exam.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(raw))
  });
  const persisted = () => page.evaluate(k => JSON.parse(window.omniStorage.getItem(k)),key);
  await tab('practice');
  await q.locator('.course[aria-pressed="true"]:enabled').waitFor();
  const original = await q.locator('.course').count();
  await upload({...payload,id:'ao-2026s2'});
  await q.locator('#toast').filter({hasText:'ID 已存在'}).waitFor();
  await upload({...payload,questions:[{...payload.questions[0],answer:'true'}]});
  await q.locator('#toast').filter({hasText:'第 1 题'}).waitFor();
  assert.equal(await persisted(),null);
  await upload(payload);
  const course = q.locator('.course[data-arg="entrance-2026"][aria-pressed="true"]');
  await course.waitFor();
  assert.match(await course.innerText(),/考研真题/);
  assert.match(await course.innerText(),/通用题库 · 2026/);
  assert.equal((await persisted()).length,1);
  assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),null);
  await upload(payload);
  await q.locator('#toast').filter({hasText:'ID 已存在'}).waitFor();
  assert.equal((await persisted()).length,1);
  await q.locator('[data-act=start]').click();
  await q.locator('[data-act=pick][data-arg=T]').click();
  await q.locator('[data-act=next]').click();
  await q.locator('#blank-0').fill('3');
  await page.evaluate(async()=>{ await (await import('/session.js')).flushChanges(); });
  await page.reload();
  await tab('practice');
  await q.locator('[data-view=quiz]').click();
  assert.equal(await q.locator('#blank-0').inputValue(),'3');
  await q.locator('[data-act=end]').click();
  await q.locator('#confirmYes').click();
  await q.getByText('本轮结果',{exact:true}).waitFor();
  await tab('overview');
  await page.locator('.course').filter({hasText:'考研真题'}).waitFor();
  assert.equal(await page.locator('#practice .tile__v').nth(2).innerText(),'2');
  await page.locator('.course').filter({hasText:'考研真题'}).click();
  await course.waitFor();
  await q.locator('.local-banks summary').click();
  await q.locator('[data-act=remove-bank]').click();
  await q.locator('#confirmNo').click();
  assert.equal((await persisted()).length,1);
  await q.locator('[data-act=remove-bank]').click();
  await q.locator('#confirmYes').click();
  await q.locator('.course[data-arg="ao-2026s2"]').waitFor();
  assert.equal(await q.locator('.course').count(),original);
  assert.equal((await persisted()).length,0);
  await q.locator('[data-view=history]').click();
  await q.locator('.dtable tbody tr').first().waitFor();
  assert.equal(await q.locator('.dtable tbody tr').count(),2);
  assert.deepEqual(errors,[]);
});
