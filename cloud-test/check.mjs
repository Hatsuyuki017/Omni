// Offline integration test for the exact bundle copied into the image.
import assert from 'node:assert/strict';
import {randomBytes, createHash} from 'node:crypto';
import {mkdtempSync, rmSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {tmpdir} from 'node:os';
import {Script} from 'node:vm';

const root = resolve(process.argv[2]);
const {testConfig, testApp} = await import(pathToFileURL(join(root, 'server/test-app.mjs')));
const invite = randomBytes(24).toString('base64url');
const env = {
  RENDER:'true', RENDER_EXTERNAL_HOSTNAME:'omni-test-hatsuyuki017.onrender.com', OMNI_ENV:'test',
  OMNI_TEST_SECRET:randomBytes(32).toString('hex'),
  OMNI_TEST_INVITE_HASH:createHash('sha256').update(invite).digest('hex')
};
for (const extra of [{RENDER_EXTERNAL_HOSTNAME:'hatsuyuki-backend.onrender.com'}, {DATA_DIR:'/data'},
  {RENDER_DATA_SECRET:'forbidden'}, {OMNI_ENV:'production'}, {RESEND_API_KEY:'forbidden'},
  {OMNI_TEST_SECRET:''}, {OMNI_TEST_INVITE_HASH:''}]) assert.throws(() => testConfig({...env, ...extra}));
const settings = testConfig(env);
const origin = settings.config.origin;
const tmp = mkdtempSync(join(tmpdir(), 'omni-qa-'));
const file = join(tmp, 'omni-test.sqlite');
let app, gate, identity;
globalThis.fetch = async () => { throw Error('Offline tests must stay in-process'); };
const cookie = res => res.headers.get('set-cookie').split(';')[0];
async function request(path, body, status = 200, method = body ? "POST" : "GET") {
  const headers = {origin};
  if (gate) headers.cookie = gate;
  if (identity) {
    headers.cookie += '; ' + identity.cookie;
    headers['X-Quiz-Uid'] = identity.uid;
  }
  if (identity && path.startsWith('/api/research/')) headers['X-Omni-User'] = identity.uid;
  const init = {headers,method};
  if (body) {
    if (body instanceof URLSearchParams) init.body = body;
    else {
      headers['content-type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
  }
  if (init.body) headers['content-length']=String(Buffer.byteLength(init.body.toString()));
  const res = await app.fetch(new Request(origin + path, init));
  assert.equal(res.status, status, path);
  return res;
}
async function enter() {
  const response = await request('/__gate', new URLSearchParams({invite}), 303);
  return cookie(response);
}
try {
  app = testApp(file, settings);
  await request('/api/public', null, 401);
  gate = await enter();
  assert.equal((await request('/', null, 302)).headers.get('location'), '/omni/');
  const html = await (await request('/omni/')).text();
  assert.match(html, /<title>Omni<\/title>/);
  assert.match(html, /测试环境/);
  for (const [, name] of html.matchAll(/<script[^>]* src="([^"]+)"/g)) {
    const source = await (await request('/omni/' + name)).text();
    new Script(source, {filename:name});
    assert.doesNotMatch(source, /hatsuyuki\.app|hatsuyuki-backend|login\.microsoftonline\.com/);
    if (name === 'js/community.js') assert.doesNotMatch(source, /credentials:open/);
  }
  assert.match(await (await request('/omni/calendar.html')).text(), /calendar-ready/);
  assert.deepEqual(await (await request('/api/public')).json(), []);
  await request('/api/research/items', null, 401);
  const notebook = await (await request('/research/notebook.js')).text();
  const runtime = notebook.match(/'([/]_kernel[/][a-f0-9]{48}[/])'/)[1];
  const sandbox = path => app.fetch(new Request(origin+path,{headers:{origin:'null'}}));
  assert.equal((await sandbox(runtime+'pyodide.js')).status,200);
  assert.equal((await sandbox(runtime+'profile.json')).status,404);
  assert.equal((await sandbox('/research/index.js')).status,403);
  assert.equal((await sandbox('/api/research/items')).status,401);
  const QL = {views:{}, langs:{zh:{dict:{}},en:{dict:{}}}};
  const noop=()=>{};
  new Script(await (await request('/omni/omni.js')).text()).runInNewContext(
    {window:{QL}, document:{addEventListener:noop}, addEventListener:noop});
  const menu = Array.from(QL.omni.navigation);
  assert.deepEqual(menu,['overview','calendar','learning','research','practice','customize','account']);
  assert.deepEqual(menu.map(key=>QL.langs.zh.dict['nav.'+key]),
    ['总览','日历','学习记录','科研','练习','自定义','我的账户']);
  for (const [parent,children] of Object.entries({
    practice:['home','search','quiz','wrong','stats','history','rankings','contribute'],
    customize:['palette','fonts'],account:['account','profile','activate']
  })) {
    assert.equal(QL.omni.route(parent),children[0]);
    for (const child of children) assert.equal(QL.omni.parentPage(child),parent,child);
  }
  assert.equal(QL.omni.route('/quiz'),'home');
  assert.equal(QL.omni.route('/experiments'),'account');
  assert.equal(QL.omni.parentPage('experiments'),'research');
  assert.equal(QL.omni.route('/research/library'),'research');
  assert.equal((await (await request('/omni/templates/all-types.zh.json')).json()).questions.length,11);
  const password = 'A7' + randomBytes(8).toString('hex');
  const registration = await request('/api/register', {
    username:'OmniTest', password,
    school:'清华大学', department:'计算机科学与技术系', major:'计算机科学与技术', grade:'2025级'
  });
  identity = {cookie:cookie(registration), uid:(await registration.json()).user.uid};
  const experiments = '/api/omni/experiments';
  const {device,token} = await (await request(experiments,{action:'create',kind:'cloud',name:'QA GPU'})).json();
  const now=Date.now();
  const run={id:'sample01',name:'Example',project:'Demo',command:'python train.py',started:now,
    updated:now,status:'running',step:7,total:10,metrics:{loss:0.1}};
  async function postDevice(payload, status, admission=gate) {
    const body=JSON.stringify(payload);
    const headers={origin,authorization:'Bearer '+token,'content-type':'application/json',
      'content-length':String(Buffer.byteLength(body))};
    if (admission) headers.cookie=admission;
    const res=await app.fetch(new Request(origin+'/api/omni/agent',{method:'POST',headers,body}));
    assert.equal(res.status,status,'Device submission');
  }
  const sample={sampledAt:now,gpu:[],run};
  await postDevice(sample,401,'');
  await request('/api/omni/agent',sample,401);
  await postDevice(sample,200);
  assert.equal((await (await request(experiments)).json()).runs[0].step,7);
  const item = '/api/research/items/doc-omnitest';
  const note = {version:0,kind:'doc',title:'QA reference',body:{text:'Sync test'}};
  await request(item,note,200,'PUT');
  await request(item,note,409,'PUT');
  await request(experiments,{action:'link',device,id:run.id,links:['doc-omnitest']});
  const archive = await (await request('/api/research/export')).arrayBuffer();
  assert.equal(Buffer.from(archive).subarray(0,2).toString(),'PK');
  const calendar = {v:2, entries:[], settings:{}, categories:[]};
  const practice = {stats:{}, history:[], notes:{'test:check':'persist'}, daily:{}, round:null};
  await request('/api/practice', {revision:0, uid:identity.uid, data:practice});
  await request('/api/omni/calendar', {revision:0, data:calendar});
  await request('/api/omni/mail', {action:'connect'}, 403);
  await request('/api/omni/outlook/callback', null, 403);
  await request('/api/reset/request', {}, 403);
  app.close();
  app = testApp(file, settings);
  await request('/api/me', null, 401);
  gate = await enter();
  assert.deepEqual((await (await request('/api/practice')).json()).data, practice);
  assert.deepEqual((await (await request('/api/omni/calendar')).json()).data, calendar);
  assert.equal((await (await request(item)).json()).body.text,note.body.text);
  const complete={...sample,run:{...run,status:'completed',step:10}};
  await postDevice(complete,200);
  await postDevice(sample,200);
  const detail={action:'detail',device,id:run.id};
  const saved=(await (await request(experiments,detail)).json()).run;
  assert.equal(saved.status,'completed');
  assert.deepEqual(saved.links,['doc-omnitest']);
  await request(experiments,{action:'revoke',device});
  await postDevice(sample,401);
  const first=identity;
  await request('/api/logout',{});
  identity=null;
  const other=await request('/api/register',{username:'OmniSecond',password});
  identity={cookie:cookie(other),uid:(await other.json()).user.uid};
  assert.notEqual(first.uid,identity.uid);
  assert.deepEqual((await (await request(experiments)).json()).runs,[]);
  await request(experiments,detail,404);
  await request(item,null,404);
  await request('/api/research/export?account='+first.uid,null,403);
  await request(item,note,200,'PUT');
  await request('/api/account/delete',{confirm:'DELETE',password});
  await request(item,null,401);
  identity=null;
  const back=await request('/api/login',{username:'OmniTest',password});
  identity={cookie:cookie(back),uid:(await back.json()).user.uid};
  assert.equal(identity.uid,first.uid);
  await request(item,null,200,'DELETE');
  await request('/api/logout', {});
  await request('/api/practice', null, 401);
  console.log('Omni test bundle OK: gate, same-origin assets, account, practice, calendar, restart, research, account isolation, deletion, mail isolation, experiments, device revocation');
} finally {
  app?.close();
  rmSync(tmp, {recursive:true, force:true});
}
