/** Single-instance access control for the private Omni test deployment only. */
import {createHash, randomBytes, timingSafeEqual} from 'node:crypto';

const cookie = '__Host-omni-test';
const lifetime = 8 * 3600;
const authPath = '/__gate';
const exitPath = '/__gate/logout';
const sha256 = value => createHash('sha256').update(value).digest();
const sessionCookie = (token, age) =>
  `${cookie}=${token}; Max-Age=${age}; Path=/; Secure; HttpOnly; SameSite=Strict`;

const privateHeaders = {
  'Cache-Control': 'private, no-store',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'X-Content-Type-Options': 'nosniff'
};
function reply(body, status, headers = {}) {
  return new Response(body, {status, headers: {
    ...privateHeaders,
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    'Referrer-Policy': 'same-origin',
    'Content-Type': 'application/json; charset=utf-8',
    ...headers
  }});
}
const error = (status, message) => reply(JSON.stringify({error: message}), status);
const redirect = (location, token) => reply(null, 303, {
  Location: location, 'Set-Cookie': sessionCookie(token, token ? lifetime : 0)
});

function screen({logout = false, status = 200, warning = '', retry} = {}) {
  const html = `<!doctype html>
<html lang="zh-Hans"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Omni · 内部测试</title>
<style>
*{box-sizing:border-box}
body{margin:0;min-height:100vh;min-height:100svh;display:grid;place-items:center;padding:24px;
  background:#eef2ed;color:#1a3029;font:16px/1.65 system-ui,"PingFang SC",sans-serif}
main{width:min(100%,26rem);padding:clamp(24px,6vw,42px);background:#fffefa;
  border:1px solid #d9e1d7;border-radius:22px;box-shadow:0 16px 48px #193c2b0c}
header{display:flex;align-items:center;gap:12px}
strong{font:600 29px Georgia,serif;letter-spacing:-1px}
span{padding:2px 10px;border-radius:24px;background:#e1eee3;color:#225540;font-size:13px}
h1{font-size:24px;margin:28px 0 6px}
p{color:#50665b;font-size:14px;margin:0 0 22px}
input,button{font:inherit;width:100%;border-radius:10px;padding:11px 14px}
input{border:1px solid #acbdb4;background:white;color:inherit}
button{margin-top:14px;border:none;color:white;background:#225941;cursor:pointer;font-weight:600}
button:hover{background:#17432f}
:focus-visible{outline:3px solid #589675;outline-offset:3px}
[role=alert]{color:#9c3519;margin:10px 0 0}
</style></head><body><main><header><strong>Omni</strong><span>内部测试</span></header>
<form method="post" action="${logout ? exitPath : authPath}">
${logout
    ? '<h1>退出测试站</h1><p>此操作仅撤销访问权限。若使用共享设备，请先在 Omni 中退出测试账号。</p>'
    : `<h1><label for="invite">输入测试口令</label></h1>
<p>口令由邀请人提供，验证后可访问 8 小时。请只使用测试账号和模拟数据。</p>
<input type="password" name="invite" id="invite" autocomplete="off" maxlength="512" required autofocus>`}
${warning ? `<p role="alert">${warning}</p>` : ''}
<button type="submit">${logout ? '确认退出' : '进入 Omni'}</button>
</form></main></body></html>`;
  return reply(html, status, {'Content-Type':'text/html; charset=utf-8', ...(retry && {'Retry-After': String(retry)})});
}

// Bound both declared and streamed request sizes before parsing credentials.
async function read(request, max) {
  if (Number(request.headers.get('content-length')) > max) return null;
  const chunks = [];
  let size = 0;
  if (request.body) for await (const chunk of request.body) {
    size += chunk.length;
    if (size > max) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function gatedApp(app, {origin, inviteHash} = {}) {
  if (typeof app?.fetch !== 'function') throw new TypeError('Expected a fetch application');
  if (typeof origin !== 'string' || !origin.startsWith('https://') || new URL(origin).origin !== origin)
    throw new TypeError('Expected a canonical HTTPS origin');
  if (typeof inviteHash !== 'string' || !/^[0-9a-f]{64}$/.test(inviteHash))
    throw new TypeError('Expected a lowercase SHA-256 invite hash');
  const expected = Buffer.from(inviteHash, 'hex');
  const host = new URL(origin).host;
  // A service restart or a changed invitation revokes every gate session.
  const sessions = new Map();
  const attempts = new Map();
  async function enter(request, address, previous) {
    const now = Date.now();
    for (const [key, v] of attempts) if (v.until <= now) attempts.delete(key);
    const rate = attempts.get(address) || {until: now + 600000, count: 0};
    if (++rate.count > 8 || (attempts.size >= 1024 && !attempts.has(address)))
      return screen({status:429, warning:'尝试次数过多，请稍后再试。', retry:Math.ceil((rate.until - now) / 1000)});
    attempts.set(address, rate);
    if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/x-www-form-urlencoded')
      return error(415, '请使用测试站表单');
    const bytes = await read(request, 2048);
    if (!bytes) return error(413, '口令过长');
    const form = new URLSearchParams(bytes.toString('utf8'));
    const invite = form.get('invite');
    if (form.size !== 1 || !invite || !timingSafeEqual(sha256(invite), expected))
      return screen({status:401, warning:'口令不正确，请核对后重试。'});
    attempts.delete(address);
    sessions.delete(previous);
    for (const [key, expires] of sessions) if (expires <= now) sessions.delete(key);
    if (sessions.size >= 1024) sessions.delete(sessions.keys().next().value);
    const token = randomBytes(32).toString('base64url');
    sessions.set(token, now + lifetime * 1000);
    return redirect('/omni/', token);
  }

  return {async fetch(request, address = 'local') {
    const {pathname:path, origin:target} = new URL(request.url);
    const method = request.method;
    if (target !== origin) return error(403, '站点不匹配');
    if (method === 'GET' && path === '/api/health') return reply('{"ok":true}', 200);
    const headers = new Headers(request.headers);
    if (headers.has('host') && headers.get('host').toLowerCase() !== host) return error(403, '站点不匹配');
    if (method==='GET' && path.startsWith('/_kernel/')) {
      return app.runtime?.(path) || error(404,'runtime');
    }
    const cookies = (headers.get('cookie') || '').split(';').map(s => s.trim()).filter(Boolean);
    const isGate = pair => pair.split('=', 1)[0].trim() === cookie;
    const tokens = cookies.filter(isGate);
    const token = tokens.length === 1 ? tokens[0].slice(cookie.length + 1) : '';
    const admitted = sessions.get(token) > Date.now();
    if (!admitted && (path === '/api' || path.startsWith('/api/'))) return error(401, '请先输入测试口令');
    if (method !== 'GET' || headers.has('origin')) {
      if (headers.get('origin') !== origin) return error(403, '请从测试站提交');
    }
    if (path === authPath || path === exitPath) {
      if (method === 'GET') return screen({logout: admitted && path === exitPath});
      if (method !== 'POST') return error(405, '请使用测试站表单');
      if (path === authPath) return enter(request, address, token);
      sessions.delete(token);
      return redirect(authPath, '');
    }
    if (!admitted) return screen({status:method === 'GET' ? 200 : 401});
    // No fragment in Location so the browser retains the original route hash.
    if (method === 'GET' && (path === '/' || path === '/index.html'))
      return reply(null, 302, {Location:'/omni/'});
    if (/^\/api\/(?:omni\/outlook|email|reset)(?:\/|$)/.test(path) ||
        (method !== 'GET' && /^\/api\/omni\/mail(?:\/|$)/.test(path)))
      return error(403, '测试站已停用邮件和 Outlook 授权');

    const business = cookies.filter(pair => !isGate(pair)).join('; ');
    if (business) headers.set('cookie', business);
    else headers.delete('cookie');
    let upstream;
    if (method === 'POST' && (path === '/api/register' || path === '/api/activate')) {
      // Quiz also requests a verification email on registration or owner activation.
      const bytes = await read(request, 32 * 1024);
      if (!bytes) return error(413, '请求过大');
      try {
        if (JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(bytes)).email)
          return error(403, '测试站已停用邮件，请将邮箱留空');
      } catch { return error(400, '需要有效的注册资料'); }
      upstream = new Request(request.url, {method, headers, body:bytes});
    } else {
      upstream = new Request(request, {headers});
    }
    const response = await app.fetch(upstream, address);
    const outgoing = new Headers(response.headers);
    for (const [key, value] of Object.entries(privateHeaders)) outgoing.set(key, value);
    outgoing.delete('access-control-allow-origin');
    return new Response(response.body, {status:response.status, headers:outgoing});
  }};
}
