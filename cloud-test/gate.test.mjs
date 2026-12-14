import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash, randomBytes} from 'node:crypto';
import {gatedApp} from './gate.mjs';

const origin = 'https://omni-test.invalid';
const invite = randomBytes(32).toString('base64url');
const inviteHash = createHash('sha256').update(invite).digest('hex');
const config = {origin, inviteHash};
const request = (path, options) => new Request(origin + path, options);
const form = (value = invite, headers = {origin}) => request('/__gate', {
  method:'POST', body:new URLSearchParams({invite:value}), headers
});

function fixture() {
  const calls = [];
  const app = gatedApp({async fetch(req, address) {
    calls.push({req, address, body:await req.text()});
    return new Response('test app', {headers:{
      'Set-Cookie':'__Host-ql=abc; Path=/; HttpOnly; Secure',
      'Access-Control-Allow-Origin':'*', 'Cache-Control':'public, max-age=3600'
    }});
  }}, config);
  async function enter() {
    const response = await app.fetch(form());
    assert.equal(response.status, 303);
    assert.equal(response.headers.get('location'), '/omni/');
    const set = response.headers.get('set-cookie');
    for (const part of ['Secure', 'HttpOnly', 'SameSite=Strict', 'Path=/', 'Max-Age=28800'])
      assert.ok(set.split('; ').includes(part));
    assert.doesNotMatch(set, /Domain=/i);
    assert.ok(!set.includes(invite) && !set.includes(inviteHash));
    const cookie = set.split(';')[0];
    assert.match(cookie, /^__Host-omni-test=[\w-]{43}$/);
    return cookie;
  }
  return {app, calls, enter};
}

test('requires HTTPS, a single canonical origin and a lowercase SHA-256 hash', () => {
  const host = {fetch() {}};
  assert.throws(() => gatedApp({}, config));
  for (const value of [null, 'http://localhost', origin + '/', origin + '/omni', origin + '?test', 'https://user@site.invalid'])
    assert.throws(() => gatedApp(host, {...config, origin:value}));
  for (const value of [null, invite, 'f'.repeat(63), 'F'.repeat(64), 'g'.repeat(64)])
    assert.throws(() => gatedApp(host, {...config, inviteHash:value}));
});

test('only the health GET is public, with no access to the application', async () => {
  const {app, calls} = fixture();
  const health = await app.fetch(request('/api/health'));
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), {ok:true});
  for (const path of ['/', '/index.html', '/omni/', '/js/app.js', '/omni/calendar.html', '/__gate']) {
    const response = await app.fetch(request(path));
    const html = await response.text();
    assert.match(html, /<form method="post" action="\/__gate">/);
    assert.match(html, /type="password" name="invite"/);
    assert.ok(!html.includes(invite) && !html.includes(inviteHash));
    assert.match(response.headers.get('cache-control'), /no-store/);
    assert.match(response.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  }
  for (const path of ['/api/me', '/api/public', '/api/public/bank', '/api/omni/mail', '/api/health/']) {
    const response = await app.fetch(request(path, {headers:{cookie:'__Host-ql=account'}}));
    assert.equal(response.status, 401);
    assert.ok((await response.json()).error);
  }
  for (const method of ['HEAD', 'POST']) assert.equal((await app.fetch(request('/api/health', {method}))).status, 401);
  assert.equal(calls.length, 0);
});

test('refuses foreign forms, ambiguous and oversized inputs, and throttles failed invites', async t => {
  const {app, calls} = fixture();
  for (const headers of [{}, {origin:'null'}, {origin:'https://other.invalid'}, {origin, host:'other.invalid'}])
    assert.equal((await app.fetch(form(invite, headers))).status, 403);
  assert.equal((await app.fetch(new Request('https://other.invalid/__gate', form()))).status, 403);
  const tooBig = await app.fetch(form('a'.repeat(2049)), 'large');
  assert.equal(tooBig.status, 413);
  const duplicate = request('/__gate', {method:'POST', headers:{origin}, body:new URLSearchParams([
    ['invite', invite], ['invite', 'extra']
  ])});
  assert.equal((await app.fetch(duplicate, 'duplicate')).status, 401);
  const json = request('/__gate', {method:'POST', headers:{origin}, body:JSON.stringify({invite})});
  assert.equal((await app.fetch(json)).status, 415);
  for (let n = 0; n < 8; n++) {
    const response = await app.fetch(form('incorrect'), 'one');
    assert.equal(response.status, 401);
    assert.ok(!response.headers.has('set-cookie'));
  }
  const limited = await app.fetch(form(), 'one');
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
  assert.equal((await app.fetch(form(), 'two')).status, 303);
  const later = Date.now() + 601000;
  t.mock.method(Date, 'now', () => later);
  assert.equal((await app.fetch(form(), 'one')).status, 303);
  assert.equal(calls.length, 0);
});

test('routes to Omni and forwards only business credentials, address and payload', async () => {
  const {app, calls, enter} = fixture();
  const gate = await enter();
  const cookie = '__Host-ql=business; ' + gate;
  for (const path of ['/', '/index.html']) {
    const response = await app.fetch(request(path, {headers:{cookie}}));
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), '/omni/');
  }
  const body = JSON.stringify({revision:0});
  const response = await app.fetch(request('/api/omni/blog', {
    method:'POST', body, headers:{origin, cookie, 'content-type':'application/json'}
  }), 'visitor');
  assert.equal(await response.text(), 'test app');
  assert.match(response.headers.get('set-cookie'), /^__Host-ql=abc/);
  assert.match(response.headers.get('cache-control'), /no-store/);
  assert.ok(!response.headers.has('access-control-allow-origin'));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].req.headers.get('cookie'), '__Host-ql=business');
  assert.equal(calls[0].body, body);
  assert.equal(calls[0].address, 'visitor');
  assert.equal((await app.fetch(request('/api/public', {headers:{cookie:gate}}))).status, 200);
  assert.equal(calls[1].req.headers.get('cookie'), null);
});

test('disables Outlook and email side effects while allowing mail status and email-free signup', async () => {
  const {app, calls, enter} = fixture();
  const cookie = await enter();
  const post = (path, data = {}) => app.fetch(request(path, {
    method:'POST', headers:{cookie, origin, 'content-type':'application/json'}, body:JSON.stringify(data)
  }));
  for (const path of ['/api/omni/mail', '/api/omni/outlook/connect', '/api/email/request', '/api/reset/request'])
    assert.equal((await post(path)).status, 403);
  for (const path of ['/api/omni/outlook/callback?code=fake', '/api/omni/outlook/certificate.cer'])
    assert.equal((await app.fetch(request(path, {headers:{cookie}}))).status, 403);
  for (const path of ['/api/register', '/api/activate'])
    assert.equal((await post(path, {email:'example@example.invalid'})).status, 403);
  assert.equal(calls.length, 0);
  assert.equal((await app.fetch(request('/api/omni/mail', {headers:{cookie}}))).status, 200);
  const data = {username:'sample', email:''};
  assert.equal((await post('/api/register', data)).status, 200);
  assert.equal(calls[1].body, JSON.stringify(data));
});

test('logout revokes the gate server-side and sessions expire or disappear on restart', async t => {
  const {app, enter} = fixture();
  const cookie = await enter();
  const me = () => request('/api/me', {headers:{cookie}});
  assert.equal((await fixture().app.fetch(me())).status, 401);
  const confirmation = await app.fetch(request('/__gate/logout', {headers:{cookie}}));
  assert.match(await confirmation.text(), /确认退出/);
  const logout = source => app.fetch(request('/__gate/logout', {method:'POST', headers:{cookie, origin:source}}));
  assert.equal((await logout('https://other.invalid')).status, 403);
  assert.equal((await app.fetch(me())).status, 200);
  const response = await logout(origin);
  assert.equal(response.status, 303);
  assert.match(response.headers.get('set-cookie'), /^__Host-omni-test=; Max-Age=0/);
  assert.equal((await app.fetch(me())).status, 401);
  const fresh = await enter();
  const later = Date.now() + 8 * 3600 * 1000;
  t.mock.method(Date, 'now', () => later);
  assert.equal((await app.fetch(request('/api/me', {headers:{cookie:fresh}}))).status, 401);
});
