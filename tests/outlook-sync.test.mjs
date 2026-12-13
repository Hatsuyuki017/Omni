import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,statSync,chmodSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createPublicKey,verify} from 'node:crypto';
import {pair,publish} from '../tools/outlook-sync.mjs';

test('device signs only reviewed fields for the fixed HTTPS destination', async t=>{
  const dir=mkdtempSync(join(tmpdir(),'omni-sync-'));
  t.after(()=>rmSync(dir,{force:true,recursive:true}));
  const pub=pair(dir);
  assert.equal(pair(dir),pub);
  const pem=join(dir,'device.pem');
  assert.equal(statSync(pem).mode & 0o777,0o600);
  const row={subject:'Review',sender:'Test',summary:'请检查提交日期。',receivedDateTime:'2026-12-10T10:00:00Z',
    webLink:'https://outlook.live.com/owa/?ItemID=fake'};
  const uid='000000008';
  const send=async (url,req)=>{
    assert.equal(url,'https://hatsuyuki-backend.onrender.com/api/omni/mail/push');
    assert.equal(req.redirect,'error');
    assert.equal(req.credentials,'omit');
    assert.equal(req.headers.Origin,new URL(url).origin);
    const {payload,signature}=JSON.parse(req.body);
    assert.deepEqual(payload.items,[row]);
    assert.equal(payload.uid,uid);
    const key=createPublicKey({key:{kty:'OKP',crv:'Ed25519',x:pub},format:'jwk'});
    assert(verify(null,Buffer.from('omni-outlook:v1\n'+JSON.stringify(payload)),key,Buffer.from(signature,'base64url')));
    return Response.json({ok:true,count:1,updatedAt:payload.issuedAt,unwanted:'do not log'});
  };
  const result=await publish({uid,items:[row]},dir,send);
  assert.deepEqual(Object.keys(result).sort(),['count','ok','updatedAt']);
  for(const change of [{bodyPreview:'private'},{subject:'Verification code'},{webLink:'https://outlook.live.com.evil.invalid/'},
    {summary:'登录链接'},{sender:'x\ny'}]) {
    await assert.rejects(publish({uid,items:[{...row,...change}]},dir,send),/Invalid|Omit/);
  }
  await assert.rejects(publish({uid,items:[row,row]},dir,send),/duplicate/);
  await assert.rejects(publish({uid,items:[]},dir,async()=>new Response('',{status:403})),/403/);
  chmodSync(pem,0o644);
  assert.throws(()=>pair(dir),/permissions/);
});
