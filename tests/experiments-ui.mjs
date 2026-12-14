// Browser-only dashboard cases with a mock transport and no network or user data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

async function dashboard(t, cloud = false) {
  const browser = await chromium.launch({channel:'chrome'});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:375,height:812}});
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(3000);
  await page.route('**/*', route => route.abort());
  await page.setContent('<main class="pad"></main>');
  for (const file of ['apps/quiz/css/themes.css','apps/quiz/css/app.css','experiments.css'])
    await page.addStyleTag({path:'public/'+file});
  const js = readFileSync('public/experiments.js', 'utf8');
  await page.addScriptTag({content:js.replace('export function ', 'function ')});
  await page.evaluate(cloud => {
    const now = Date.now();
    const d = {id:'device',name:'Server',kind:'cloud',lastSeen:now,remote:!cloud,
      rate:2,billingStart:now-3600000,budget:3,billingEnd:0,gpu:[]};
    const base = {device:'device',project:'Project',started:now-300000,updated:now,remote:!cloud,
      status:'running',total:100,step:20,eta:3600};
    window.snapshot = {devices:[d],runs:[
      {...base,id:'fresh',name:'Run <img> & alpha',links:['item'],alerts:['NaN <script>']},
      {...base,id:'lost',name:'Stale',updated:now-100000},
      {...base,id:'unknown',name:'No progress',step:undefined,total:undefined,eta:undefined}
    ]};
    window.notices = [];
    window.Notification = class {
      static requestPermission() { return 'granted'; }
      constructor(name, args) { window.notices.push([name, args.body]); }
    };
    const request = async b => {
      if (!b) return structuredClone(window.snapshot);
      if (b.action === 'detail') return {run: {...base, id:b.id, log:'<img src=x> & output'}};
      if (b.action === 'create') return {token:'fixture-token'};
      throw new Error('test error');
    };
    window.dispose = mountExperiments(document.querySelector('main'), {
      t:(_, en) => en, request, href:'#experiments', cloud,
      research:async () => [{id:'item', title:'<Project>',kind:'project',href:'#project'}]
    });
  }, cloud);
  const act = name => page.locator('[data-ex="'+name+'"]').first().click();
  const noOverflow = async () => {
    assert.ok(await page.locator('.ex-shell').evaluate(el => el.scrollWidth <= el.clientWidth));
    assert.deepEqual(errors, []);
  };
  return {page, act, noOverflow};
}

test('mobile mirror, stale jobs, unknown progress and opt-in notification transitions', async t => {
  const {page, act, noOverflow} = await dashboard(t);
  const row = text => page.locator('.ex-run', {hasText:text});
  await row('Stale').getByText('Disconnected').waitFor();
  await row('No progress').getByText('No progress data').waitFor();
  assert.equal(await row('Stale').getByText(/Left/).count(), 0);
  assert.equal(await row('No progress').locator('progress').count(), 0);
  await row('alpha').locator('[data-ex="open"]').click();
  await page.locator('.ex-log').waitFor();
  assert.equal(await page.locator('.ex-shell img,.ex-shell script,[data-ex="remove"]').count(), 0);
  assert.equal(await page.locator('.ex-ref').textContent(), '<Project> →');
  await noOverflow();
  await act('notify');
  await page.evaluate(() => { window.snapshot.runs[0].status = 'completed'; });
  await act('refresh');
  await act('refresh');
  assert.deepEqual(await page.evaluate(() => window.notices), [['Omni · Run <img> & alpha','Completed']]);
  await act('devices');
  assert.equal(await page.locator('[data-ex="revoke"],[data-ex="billing"]').count(), 0);
  await noOverflow();
  await act('mirror');
  await page.locator('[name="token"]').fill('bad-token');
  await page.locator('dialog [type=submit]').click();
  await page.getByText('test error').waitFor();
  await page.evaluate(() => window.dispose());
  assert.equal(await page.locator('.ex-shell').count(), 0);
});

test('cloud viewer token is presented once, costs require all active ETAs', async t => {
  const {page, act, noOverflow} = await dashboard(t,true);
  await act('devices');
  await page.getByText('¥2.00', {exact:true}).waitFor();
  assert.equal(await page.getByText('Projected').count(), 0);
  await page.evaluate(() => { window.snapshot.runs[2].eta = 1800; });
  await act('refresh');
  await page.getByText('¥4.00').waitFor();
  await page.getByText('Likely over budget').waitFor();
  await noOverflow();
  await act('create');
  await page.locator('[name=name]').fill('Mac');
  await page.locator('[name=kind]').selectOption('viewer');
  await page.locator('dialog [type=submit]').click();
  await page.getByText('fixture-token').waitFor();
  await act('dismiss');
  await page.getByText('fixture-token').waitFor({state:'detached'});
  await noOverflow();
});
