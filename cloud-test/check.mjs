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
async function request(path, body, status = 200) {
  const headers = {origin};
  if (gate) headers.cookie = gate;
  if (identity) {
    headers.cookie += '; ' + identity.cookie;
    headers['X-Quiz-Uid'] = identity.uid;
  }
  const init = {headers};
  if (body) {
    init.method = 'POST';
    if (body instanceof URLSearchParams) init.body = body;
    else {
      headers['content-type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
  }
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
  const registration = await request('/api/register', {
    username:'OmniTest', password:'A7' + randomBytes(8).toString('hex'),
    school:'清华大学', department:'计算机科学与技术系', major:'计算机科学与技术', grade:'2025级'
  });
  identity = {cookie:cookie(registration), uid:(await registration.json()).user.uid};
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
  await request('/api/logout', {});
  await request('/api/practice', null, 401);
  console.log('Omni test bundle OK: gate, same-origin assets, account, practice, calendar, restart, mail isolation');
} finally {
  app?.close();
  rmSync(tmp, {recursive:true, force:true});
}
