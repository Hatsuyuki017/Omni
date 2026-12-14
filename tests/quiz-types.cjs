const {test} = require('node:test');
const assert = require('node:assert/strict');
const {fixture} = require('./fixture.cjs');
const registry = require('../public/apps/quiz/js/types.js');

test('all registered types on mobile: input, edit, restore, mark and review',async t=>{
  const {page,errors} = await fixture(t,true);
  const q=page.frameLocator('iframe[name="quiz"]');
  const bank={schema:'quiz-ledger/bank@1',id:'types',course:{scope:'general',code:'ALL',title:'练习'},
    units:[{id:'U1',title:'题型'}],questions:registry.ids.map(type=>({...registry.get(type).example,id:type}))};
  await page.locator('[data-tab=practice]').click();
  await q.locator('.course:enabled').first().waitFor();
  await q.locator('#bankFile').setInputFiles({name:'types.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(bank))});
  await q.locator('[data-arg=types][aria-pressed=true]').waitFor();
  const act=(name,key)=>q.locator('[data-act="'+name+'"]'+(key?'[data-arg="'+key+'"]':'')).first();
  await act('start').click();
  for(const {type,answer} of bank.questions) {
    await act('tab',type).click();
    const mode=registry.get(type).mode;
    if(mode==='boolean') await act('pick','T').click();
    else if(mode==='single') await act('pick',answer).click();
    else if(['multiple','ordering'].includes(mode)) {
      for(const label of answer) await act('pick',label).click();
      if(mode==='ordering') assert.match(await q.locator('.answer-order').innerText(),/B → A → C/);
    } else if (mode==='matching') {
      for(const [i,label] of answer.entries()) await q.locator('#blank-'+i).selectOption(label);
    } else {
      for(const [i,ref] of answer.entries()) await q.locator('#blank-'+i).fill(ref);
    }
    assert.equal(await q.locator('.card .is-draft').count(),registry.ids.indexOf(type)+1);
  }
  await act('tab','matching').click();
  assert.equal(await q.locator('#blank-1').inputValue(),'A');
  await act('tab','essay').click();
  assert.equal(await q.locator('textarea[data-blank]').inputValue(),registry.get('essay').example.answer[0]);
  await act('end').click();
  await q.locator('#confirmYes').click();
  await act('judge','1').click();
  await q.locator('text=评分要点').waitFor();
  await act('judge','1').click();
  await q.getByText('本轮结果',{exact:true}).waitFor();
  const summary=await q.locator('body').evaluate(el=>el.ownerDocument.defaultView.QL.quiz.summary);
  assert.equal(summary.correct,registry.ids.length);
  assert.equal(summary.score,registry.ids.length);
  await q.locator('[data-view=history]').click();
  for(const type of ['essay','ordering','compound','matching']) {
    await q.locator('[data-arg="types:'+type+'"]').click();
    await q.locator('.fill__ref').first().waitFor();
    await q.locator('[data-view=history]').click();
  }
  assert.deepEqual(errors,[]);
});
