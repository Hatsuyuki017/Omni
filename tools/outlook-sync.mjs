// The Mac signs only a replacement digest. It never needs an Omni session or
// Microsoft credentials. Read JSON on stdin and keep provider data out of logs.
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { constants, closeSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const origin = 'https://hatsuyuki-backend.onrender.com';
const directory = () => join(homedir(), 'Library', 'Application Support', 'Omni', 'outlook-sync');
const privatePermissions = stat => stat.uid === process.getuid() && !(stat.mode & 0o077);
const limit = 96 * 1024;

function check(ok, message) {
  if (!ok) throw new SyncError(message);
}
class SyncError extends Error {}

function device(folder, create) {
  if (create) mkdirSync(folder, { recursive: true, mode: 0o700 });
  const dir = lstatSync(folder);
  check(dir.isDirectory() && privatePermissions(dir), 'Check sync directory ownership and permissions.');
  const file = join(folder, 'device.pem');
  if (create) {
    try {
      const { privateKey } = generateKeyPairSync('ed25519');
      writeFileSync(file, privateKey.export({format:'pem',type:'pkcs8'}), { mode:0o600, flag:'wx' });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    check(info.isFile() && info.nlink === 1 && info.size < 1024 && privatePermissions(info),
      'Check device file ownership and permissions.');
    const key = createPrivateKey(readFileSync(fd));
    check(key.asymmetricKeyType === 'ed25519', 'Invalid device file.');
    return key;
  } finally { closeSync(fd); }
}

export function pair(folder = directory()) {
  return createPublicKey(device(folder, true)).export({ format: 'jwk' }).x;
}

const fields = { subject:240, sender:120, summary:400, receivedDateTime:48, webLink:8192 };
const trusted = /^https:\/\/outlook\.(?:live\.com|office\.com|office365\.com|cloud\.microsoft)\/[^\s\\]+$/i;
const sensitive = /验证码|动态密码|一次性密码|登录链接|登录码|重置密码|驗證碼|\b(?:OTP|passcode|one.time (?:code|password)|(?:security|authentication|verification|sign.in|access|login) code|(?:magic|secure|sign.in|login|password reset) link|code[: ]+\d{4,8})\b/i;
const exact = (obj, keys) => obj && typeof obj === 'object' && !Array.isArray(obj) &&
  Object.keys(obj).length === keys.length && keys.every(k => Object.hasOwn(obj,k));

export async function publish(input, folder = directory(), send = fetch) {
  check(exact(input,['uid','items']) && /^\d{9}$/.test(input.uid) && typeof input.uid === 'string' &&
    Array.isArray(input.items) && input.items.length <= 12, 'Expected a nine-digit UID and up to 12 items.');
  const seen = new Set();
  for (const row of input.items) {
    check(exact(row,Object.keys(fields)) && Object.entries(fields).every(([k,max]) =>
      typeof row[k] === 'string' && row[k].length <= max && !/[\x00-\x1f\x7f]/.test(row[k])) &&
      row.subject.trim() && row.summary.trim() && trusted.test(row.webLink) && !seen.has(row.webLink) &&
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/.test(row.receivedDateTime) &&
      Number.isFinite(Date.parse(row.receivedDateTime)), 'Invalid or duplicate message metadata.');
    check(!sensitive.test(row.subject+' '+row.summary), 'Omit authentication messages.');
    seen.add(row.webLink);
  }
  const payload = {uid:input.uid,issuedAt:Date.now(),items:input.items};
  const signature = sign(null,Buffer.from('omni-outlook:v1\n'+JSON.stringify(payload)),device(folder,false)).toString('base64url');
  const body = JSON.stringify({payload,signature});
  check(Buffer.byteLength(body) <= limit, 'Send fewer items.');
  const response = await send(origin+'/api/omni/mail/push', {
    method:'POST', redirect:'error', credentials:'omit', signal:AbortSignal.timeout(30000),
    headers:{'Content-Type':'application/json',Origin:origin}, body
  });
  check(response.ok, 'Omni rejected the update (HTTP '+response.status+').');
  const result = await response.json();
  check(result?.ok === true && result.count === payload.items.length && Number.isSafeInteger(result.updatedAt),
    'Omni did not confirm the update.');
  return {ok:true,count:result.count,updatedAt:result.updatedAt};
}

async function main() {
  if (process.argv[2] === 'pair') return console.log(pair());
  check(process.argv[2] === 'publish', 'Usage: node tools/outlook-sync.mjs pair | publish');
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    check((size += chunk.length) <= limit, 'Input too large.');
    chunks.push(chunk);
  }
  const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  console.log(JSON.stringify(await publish(data)));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error instanceof SyncError ? error.message : 'Sync failed. Check input, device pairing and network.');
    process.exitCode = 1;
  });
}
