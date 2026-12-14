// Run against a built disposable Quiz checkout (see docs/Experiments.md).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync, rmSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {tmpdir} from 'node:os';
import {createServer} from 'node:net';
import {pathToFileURL} from 'node:url';

test('cloud console accepts a real agent and links its run to the account library',
  {skip:!process.env.QUIZ,timeout:40000},async t=>{
  const root=resolve(process.env.QUIZ);
  const fromServer=name=>import(pathToFileURL(join(root,'server',name+'.mjs')));
  const [{createApp},{readConfig},{httpServer},{token,digest}]=await Promise.all(
    ['app','config','http','secrets'].map(fromServer));
  const dir=mkdtempSync(join(tmpdir(),'experiment-cloud-'));
  let app, http, browser;
  t.after(async ()=>{
    await browser?.close();
    if (http) await new Promise(resolve=>http.close(resolve));
    app?.close();
    rmSync(dir,{recursive:true,force:true});
  });
  const portProbe=createServer().listen(0,'127.0.0.1');
  await once(portProbe,'listening');
  const {port}=portProbe.address();
  portProbe.close();
  const origin='http://127.0.0.1:'+port, activation=token();
  const config=readConfig({APP_ORIGIN:origin,DATA_KEY:token(),OWNER_SETUP_HASH:digest(activation)});
  config.researchDir=join(dir,'research');
  app=createApp(join(dir,'test.sqlite'),config);
  http=httpServer(app,config).listen(port,'127.0.0.1');
  await once(http,'listening');
  browser=await chromium.launch({channel:'chrome'});
  const page=await browser.newPage();
  page.setDefaultTimeout(7000);
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
  const res=await page.request.post(origin+'/api/activate',{headers:{origin},data:{username:'DeviceOwner',activation,
    school:'清华大学',department:'计算机科学与技术系',major:'计算机科学与技术',grade:'2025级',password:'Q7'+token().slice(0,16)}});
  assert.equal(res.status(),200);
  const {user}=await res.json();
  const project=await page.request.put(origin+'/api/research/items/pro-12345678',{headers:{origin,'X-Omni-User':user.uid},
    data:{kind:'project',title:'Synthetic Study',body:{},parent:null,version:0}});
  assert.ok(project.ok(),await project.text());
  await page.goto(origin+'/omni/#overview');
  await page.locator('#experiment-summary a[href="#experiments"]').first().click();
  // The research bar must stay mounted even if a list request is still pending.
  await page.locator('[data-ex=create]').waitFor();
  const nav = page.locator('.rs-subnav');
  assert.equal(await nav.locator('a').count(), 8, 'experiment page keeps all research tabs');
  await page.setViewportSize({width:375, height:812});
  const original = await nav.elementHandle();
  const tabs = await nav.locator('a').elementHandles();
  const selected = async href => {
    await nav.locator('a[aria-current="page"][href="' + href + '"]').waitFor();
    assert.equal(await nav.locator('[aria-current]').count(), 1);
    assert.ok(await nav.evaluate(el => el.scrollWidth <= el.clientWidth));
    assert.equal(await original.evaluate(el => el.isConnected), true);
    assert.ok((await Promise.all(tabs.map(tab => tab.evaluate(el => el.isConnected)))).every(Boolean));
  };
  await selected('#experiments');
  let unblock;
  const gate = new Promise(resolve => { unblock=resolve; });
  const pending = page.waitForRequest('**/api/research/items');
  await page.route('**/api/research/items', async route => { await gate; await route.continue(); }, {times:1});
  try {
    await nav.locator('[href="#/research/library"]').click();
    await pending;
    await selected('#/research/library');
    await nav.locator('[href="#experiments"]').click();
    await selected('#experiments');
    await page.locator('[data-ex=create]').waitFor();
  } finally { unblock(); }
  await nav.locator('[href="#/research/notes"]').click();
  await selected('#/research/notes');
  await page.locator('.rs-stage > *').first().waitFor();
  await nav.locator('[href="#experiments"]').click();
  await selected('#experiments');
  await page.setViewportSize({width:1280, height:720});
  const action=name=>page.locator('[data-ex="'+name+'"]').first().click();
  const modal=page.locator('.ex-shell dialog[open]');
  const save=()=>modal.locator('[type=submit]').click();
  await action('create');
  await modal.locator('[name=name]').fill('Test Node');
  await save();
  const key=await modal.locator('.ex-token').innerText();
  await action('dismiss');
  async function agent(args,input='') {
    const proc=spawn('python3',['-B','-m','omni',...args],{cwd:dir,timeout:12000,
      env:{PATH:process.env.PATH,HOME:dir,OMNI_HOME:join(dir,'agent'),PYTHONPATH:resolve('agent')}});
    proc.stdin.end(input);
    const [code]=await once(proc,'exit');
    assert.equal(code,0);
  }
  await agent(['login','--url',origin,'--token-stdin'],key+'\n');
  await agent(['run','--name','Sample run','--','python3','-c','print("Epoch 5/5 loss: 0.0625")']);
  await action('refresh');
  await action('runs');
  await action('open');
  await page.locator('.ex-log').getByText(/Epoch 5/).waitFor();
  await action('link');
  await modal.getByText('Synthetic Study').click();
  await save();
  await page.locator('.ex-detail a[href*="pro-12345678"]').click();
  await page.locator('.rs-subnav a[href="#experiments/pro-12345678"]').click();
  await page.locator('.ex-run',{hasText:'Sample run'}).waitFor();
  await page.locator('.ex-run').getByRole('button',{name:/Sample run/}).click();
  await page.locator('.ex-ref',{hasText:'Synthetic Study'}).waitFor();
  assert.deepEqual(errors,[]);
});
