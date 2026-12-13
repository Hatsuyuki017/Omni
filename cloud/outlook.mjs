// The Quiz host serves Omni on two allow-listed origins. Keep consent bound to
// the initiating host AND account session. No email address is an identifier.
import {randomBytes,randomUUID,createPrivateKey,constants,sign,X509Certificate} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync,writeFileSync,accessSync,constants as fsFlags} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const msAuthority='https://login.microsoftonline.com/common/oauth2/v2.0/';
const msScope='https://graph.microsoft.com/Mail.Read offline_access';
const callbackPath='/api/omni/outlook/callback';
const minute=60000,week=7*86400000;
const nonce=()=>randomBytes(32).toString('base64url');
const hash64=data=>createHash('sha256').update(data).digest('base64url');
const jwtPart=obj=>Buffer.from(JSON.stringify(obj)).toString('base64url');

// A client-authentication key, distinct from HTTPS and the database key.
// Only the public DER certificate goes to the operator. Render's Linux
// container uses tmpfs during provision. No secrets in argv, stdout or logs.
function provisionSigner() {
  let base=tmpdir();
  if (process.platform==='linux') {
    try { accessSync('/dev/shm',fsFlags.W_OK); base='/dev/shm'; } catch { /* Minimal container without tmpfs. */ }
  }
  const dir=mkdtempSync(join(base,'omni-x509-'));
  try {
    const key=join(dir,'private'),config=join(dir,'openssl.cnf');
    writeFileSync(config,'[req]\ndistinguished_name=dn\nx509_extensions=client\n[dn]\n[client]\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\n');
    const der=execFileSync('openssl',['req','-new','-x509','-sha256','-newkey','rsa:3072','-nodes',
      '-config',config,'-keyout',key,'-outform','DER','-days','730','-subj','/CN=Omni Outlook'],
      {stdio:['ignore','pipe','ignore'],timeout:15000});
    const pem=readFileSync(key,'utf8');
    if (!new X509Certificate(der).checkPrivateKey(createPrivateKey(pem))) throw Error('signer');
    return {pem,certificate:der.toString('base64')};
  } finally { rmSync(dir,{recursive:true,force:true}); }
}

function clientAssertion(clientId,signer) {
  const now=Math.floor(Date.now()/1000);
  const der=Buffer.from(signer.certificate,'base64');
  const header={alg:'PS256',typ:'JWT','x5t#S256':hash64(der)};
  const claims={iss:clientId,sub:clientId,aud:msAuthority+'token',jti:randomUUID(),iat:now,nbf:now-30,exp:now+300};
  const data=jwtPart(header)+'.'+jwtPart(claims);
  const signature=sign('sha256',Buffer.from(data),{key:signer.pem,
    padding:constants.RSA_PKCS1_PSS_PADDING,saltLength:32});
  return data+'.'+signature.toString('base64url');
}

function outlookService(context,checkSize) {
  const {db,sql,box,transaction,reject,throttle,reauth,mfa,config}=context;
  const settings=config.outlook||{},send=settings.fetchImpl||fetch;
  db.exec(`CREATE TABLE IF NOT EXISTS omni_outlook (
    uid INTEGER PRIMARY KEY REFERENCES users(uid) ON DELETE CASCADE,
    binding TEXT NOT NULL, credential TEXT, payload TEXT, updated INTEGER,
    next_sync INTEGER, status TEXT NOT NULL, failures INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE INDEX IF NOT EXISTS omni_outlook_due ON omni_outlook(next_sync);
  CREATE TABLE IF NOT EXISTS omni_mail (
    uid INTEGER PRIMARY KEY REFERENCES users(uid) ON DELETE CASCADE,
    public_key TEXT NOT NULL UNIQUE, issued INTEGER, updated INTEGER, payload TEXT
  ) STRICT;
  CREATE TABLE IF NOT EXISTS omni_mail_clock (
    uid INTEGER PRIMARY KEY REFERENCES users(uid) ON DELETE CASCADE, issued INTEGER NOT NULL
  ) STRICT;`);
  const meta=key=>sql('SELECT value FROM metadata WHERE key=?').get('outlook:'+key)?.value;
  const saveMeta=(key,value)=>sql('INSERT OR REPLACE INTO metadata VALUES(?,?)').run('outlook:'+key,value);
  const signerContext='omni:outlook:certificate:v1';
  function signer() {
    const sealed=meta('signer');
    if (sealed) return box.open(signerContext,sealed);
    const value=provisionSigner();
    saveMeta('signer',box.seal(signerContext,value));
    return value;
  }
  function certificate() {
    try { return Buffer.from(signer().certificate,'base64'); }
    catch { reject(503,'暂时无法生成 Outlook 应用证书'); }
  }
  const clientId=()=>settings.clientId||meta('clientId');
  const activated=()=>!!settings.clientId||meta('active')==='1';
  const available=uid=>!!clientId() && (uid===1||activated());

  async function exchange(grant,signal) {
    const id=clientId();
    const auth={
      client_assertion_type:'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
      client_assertion:clientAssertion(id,signer())
    };
    const result=await send(msAuthority+'token',{method:'POST',redirect:'error',
      signal:AbortSignal.any([signal,AbortSignal.timeout(12000)]),
      headers:{'Content-Type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams({client_id:id,scope:msScope,...auth,...grant})});
    const data=await result.json();
    if (!result.ok) {
      const invalid=['invalid_grant','interaction_required','consent_required'].includes(data?.error);
      throw Object.assign(Error('outlook_token'),{reauth:invalid,retryAfterMs:Number(result.headers.get('Retry-After'))*1000});
    }
    const valid=v=>typeof v==='string' && v.length>0 && v.length<32768;
    const refresh=data.refresh_token??grant.refresh_token;
    if (!valid(data.access_token)||!valid(refresh)||
        (data.scope && !/(?:^|\s)(?:https:\/\/graph\.microsoft\.com\/)?Mail\.Read(?:\s|$)/i.test(data.scope)))
      throw Object.assign(Error('outlook_scope'),{reauth:true});
    return {refresh,access:data.access_token};
  }

  const find=sql('SELECT * FROM omni_outlook WHERE uid=?');
  const legacy=sql('SELECT * FROM omni_mail WHERE uid=?');
  function clearLegacy(uid) {
    sql('DELETE FROM omni_mail WHERE uid=?').run(uid);
    sql('DELETE FROM omni_mail_clock WHERE uid=?').run(uid);
  }
  const aad=(row,field)=>'omni:outlook:v1:'+row.uid+':'+row.binding+':'+field;
  const pending=new Map(),jobs=new Map();
  let closed=false,lastPrune=0;
  function cancel(uid) {
    pending.get(uid)?.stop.abort();
    pending.delete(uid);
    jobs.get(uid)?.abort();
    jobs.delete(uid);
  }
  function summary(uid) {
    const row=find.get(uid),old=!row && legacy.get(uid);
    const status=row?.status||(old?'legacy':'disconnected');
    const recent=item=>Date.parse(item.receivedDateTime)>=Date.now()-week;
    let items=[];
    if (row?.payload) items=box.open(aad(row,'delta'),row.payload).entries.map(e=>e.item);
    else if (old?.payload) items=box.open('omni:mail:v1:'+uid+':'+old.issued,old.payload);
    return {configured:available(uid),connected:!!row,status,updatedAt:row?.updated??old?.updated??null,
      items:items.filter(recent).slice(0,12),...(uid===1 && clientId() && !activated()?{pending:true}:{})};
  }

  // One renewable, encrypted credential per binding. A late response cannot
  // restore a deleted account, replace a re-linked inbox or advance its cursor.
  async function run(row,stop,access) {
    const {uid,binding}=row,signal=stop.signal;
    try {
      if (!access) {
        const refresh=box.open(aad(row,'refresh'),row.credential);
        const next=await exchange({grant_type:'refresh_token',refresh_token:refresh},signal);
        if (signal.aborted) return;
        if (next.refresh!==refresh) {
          // Rotate before the Graph call, even if that call later fails.
          const credential=box.seal(aad(row,'refresh'),next.refresh);
          checkSize(row.credential.length,credential);
          if (!sql('UPDATE omni_outlook SET credential=? WHERE uid=? AND binding=?').run(credential,uid,binding).changes) return;
        }
        access=next.access;
      }
      const previous=row.payload?box.open(aad(row,'delta'),row.payload):null;
      const {cursor,entries}=await outlookDelta({accessToken:access,previous,fetchImpl:send,signal});
      if (signal.aborted) return;
      const payload=box.seal(aad(row,'delta'),{cursor,entries});
      const now=Date.now();
      checkSize(row.payload?.length||0,payload);
      sql("UPDATE omni_outlook SET payload=?,updated=?,next_sync=?,failures=0,status='ready' WHERE uid=? AND binding=?")
        .run(payload,now,now+15*minute,uid,binding);
    } catch (error) {
      if (signal.aborted) return;
      if (error.reauth || [401,403].includes(error.status)) {
        sql("UPDATE omni_outlook SET credential=NULL,next_sync=NULL,status='reauth' WHERE uid=? AND binding=?").run(uid,binding);
      } else {
        const backoff=minute*2**Math.min(row.failures,6);
        const delay=Math.max(backoff,Math.min(86400000,error.retryAfterMs||0));
        sql("UPDATE omni_outlook SET status='retry',failures=failures+1,next_sync=? WHERE uid=? AND binding=?")
          .run(Date.now()+delay,uid,binding);
      }
    } finally {
      if (jobs.get(uid)===stop) jobs.delete(uid);
    }
  }
  function start(row,access) {
    if (jobs.has(row.uid) || !row.credential || jobs.size>=4) return;
    sql("UPDATE omni_outlook SET status='syncing' WHERE uid=?").run(row.uid);
    const stop=new AbortController();
    jobs.set(row.uid,stop);
    // Async errors never include a token, message or provider URL in logs.
    run(row,stop,access).then(()=>setImmediate(tick).unref()).catch(()=>console.error('Outlook job storage failure'));
  }
  function tick() {
    if (closed) return;
    try {
      const now=Date.now();
      for (const [uid,auth] of pending) if (auth.expires<=now) {
        auth.stop.abort();
        pending.delete(uid);
      }
      if (now-lastPrune>60*minute) {
        // Don't retain old snapshots indefinitely after consent is revoked.
        sql('UPDATE omni_outlook SET payload=NULL WHERE payload IS NOT NULL AND updated<?').run(now-week);
        sql('UPDATE omni_mail SET payload=NULL WHERE payload IS NOT NULL AND updated<?').run(now-week);
        lastPrune=now;
      }
      if (!clientId() || jobs.size>=4) return;
      // This service is the only writer on the Render disk. A restart will
      // retry outstanding work based on persisted due time without a browser.
      const due=sql('SELECT * FROM omni_outlook WHERE next_sync<=? ORDER BY next_sync LIMIT 4').all(now);
      for (const row of due) start(row);
    } catch { console.error('Outlook scheduler storage failure'); }
  }
  const timer=setInterval(tick,15000);
  timer.unref();
  setImmediate(tick).unref();

  function connect(uid,{session,origin}) {
    if (!available(uid)) reject(503,'站长尚未启用 Outlook');
    throttle('outlook-start:'+uid,10);
    if (!pending.has(uid) && pending.size>=1024) reject(429,'授权请求较多，请稍后再试');
    pending.get(uid)?.stop.abort();
    const state=nonce(),verifier=nonce(),redirect=origin+callbackPath;
    pending.set(uid,{state,verifier,redirect,session,expires:Date.now()+10*minute,stop:new AbortController()});
    const params=new URLSearchParams({client_id:clientId(),redirect_uri:redirect,response_type:'code',response_mode:'query',
      prompt:'select_account',scope:msScope,state,code_challenge:hash64(verifier),code_challenge_method:'S256'});
    return {authorizeUrl:msAuthority+'authorize?'+params};
  }
  async function callback(uid,session,url) {
    const auth=pending.get(uid),params=url.searchParams;
    if (!auth || auth.used || auth.expires<=Date.now() || auth.session!==session ||
        auth.redirect!==url.origin+url.pathname || params.getAll('state').length!==1 ||
        auth.state!==params.get('state')) return 'expired';
    auth.used=true;
    try {
      if (params.has('error')) return params.get('error')==='access_denied'?'denied':'failed';
      const code=params.get('code');
      if (!code || code.length>8192 || params.getAll('code').length!==1) return 'failed';
      const tokens=await exchange({grant_type:'authorization_code',code,redirect_uri:auth.redirect,
        code_verifier:auth.verifier},auth.stop.signal);
      if (auth.stop.signal.aborted || auth.expires<=Date.now() ||
          !sql('SELECT 1 FROM sessions WHERE digest=? AND uid=? AND expires>?').get(session,uid,Date.now())) return 'expired';
      const binding=nonce(),credential=box.seal(aad({uid,binding},'refresh'),tokens.refresh);
      transaction(()=>{
        clearLegacy(uid);
        sql('DELETE FROM omni_outlook WHERE uid=?').run(uid);
        checkSize(0,credential);
        sql("INSERT INTO omni_outlook(uid,binding,credential,next_sync,status) VALUES(?,?,?,?,'syncing')")
          .run(uid,binding,credential,Date.now());
        if (uid===1 && !activated()) saveMeta('active','1');
      });
      cancel(uid);
      start(find.get(uid),tokens.access);
      return 'connected';
    } catch { return 'failed'; }
    finally { if (pending.get(uid)===auth) pending.delete(uid); }
  }

  async function handle(uid,get,input,browser) {
    if (get) return summary(uid);
    throttle('outlook-write:'+uid,30);
    const body=await input(2048);
    if (body.action==='configure') {
      if (uid!==1) reject(403,'仅限站长');
      const id=body.clientId;
      if (typeof id!=='string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))
        reject(400,'请输入应用程序（客户端）ID');
      if (!meta('signer')) reject(409,'请先下载公钥证书并在微软上传');
      await reauth(sql('SELECT * FROM users WHERE uid=1').get(),body,browser.session);
      if (activated()) reject(409,'Outlook 已启用');
      mfa.verify(body.otp);
      cancel(uid);
      saveMeta('clientId',id.toLowerCase());
      return summary(uid);
    }
    if (!exact(body,'action')) reject(400,'无效的 Outlook 操作');
    if (body.action==='connect') return connect(uid,browser);
    if (body.action==='disconnect') {
      cancel(uid);
      transaction(()=>{
        clearLegacy(uid);
        sql('DELETE FROM omni_outlook WHERE uid=?').run(uid);
      });
      return summary(uid);
    }
    if (body.action==='sync') {
      const row=find.get(uid);
      if (!row?.credential || !available(uid)) reject(409,'请先连接 Outlook');
      if (row.status==='retry' && row.next_sync>Date.now()) reject(429,'同步暂时不可用，稍后将自动重试');
      if (!jobs.has(uid)) {
        throttle('outlook-now:'+uid,6);
        if (jobs.size>=4) reject(429,'正在同步其他账户，请稍后重试');
        start(row);
      }
      return summary(uid);
    }
    reject(400,'无效的 Outlook 操作');
  }
  function close() {
    closed=true;
    clearInterval(timer);
    for (const uid of [...pending.keys(),...jobs.keys()]) cancel(uid);
  }
  return {handle,callback,certificate,cancel,close};
}
