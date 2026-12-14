// Compiled into service.mjs. No device token is a Quiz login or a general API key.
function experimentService({db,sql,box,transaction,reject,missing,throttle,storage},checkSize) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS omni_devices (
      uid INTEGER NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
      id TEXT NOT NULL, digest TEXT UNIQUE, payload TEXT NOT NULL,
      PRIMARY KEY(uid,id)) STRICT;
    CREATE TABLE IF NOT EXISTS omni_runs (
      uid INTEGER NOT NULL, device TEXT NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL,
      PRIMARY KEY(uid,device,id),
      FOREIGN KEY(uid,device) REFERENCES omni_devices(uid,id) ON DELETE CASCADE) STRICT;
    CREATE TABLE IF NOT EXISTS omni_removed_runs (
      uid INTEGER NOT NULL, device TEXT NOT NULL, id TEXT NOT NULL,
      PRIMARY KEY(uid,device,id),
      FOREIGN KEY(uid,device) REFERENCES omni_devices(uid,id) ON DELETE CASCADE) STRICT;`);
  const digestToken=key=>createHash('sha256').update(key).digest('hex');
  const tokenRow=sql('SELECT * FROM omni_devices WHERE digest=?');
  const deviceRow=sql('SELECT * FROM omni_devices WHERE uid=? AND id=?');
  const runRow=sql('SELECT * FROM omni_runs WHERE uid=? AND device=? AND id=?');
  const devices=sql('SELECT * FROM omni_devices WHERE uid=?');
  const runs=sql('SELECT * FROM omni_runs WHERE uid=?');
  const invalid=()=>reject(400,'invalid_experiment');
  const fits=(v,n)=>typeof v==='string' && [...v].length<=n;
  const limit=(v,max)=>Number.isFinite(v) && v>=0 && v<=max;
  const count=v=>Number.isSafeInteger(v) && v>=0;
  const time=v=>count(v) && v<=4102444800000;
  const fields=(obj,allowed)=>record(obj) && Object.keys(obj).every(k=>allowed.includes(k));
  const metrics=m=>record(m) && Object.keys(m).length<=32 && Object.entries(m).every(([k,v])=>
    /^[A-Za-z][A-Za-z0-9_./-]{0,47}$/.test(k) && Number.isFinite(v));
  function validateRun(r) {
    if (!fields(r,['id','name','project','command','started','updated','status','step','total','eta','metrics','history','log','alerts','exitCode','git']) ||
        !fits(r.id,64) || !/^[\w-]{8,64}$/.test(r.id) || !fits(r.name,100) || !r.name.trim() ||
        !fits(r.project,100) || !fits(r.command,1000) || !time(r.started) || !r.started || !time(r.updated) ||
        r.updated<r.started || r.updated>Date.now()+300000 ||
        !['running','completed','failed','cancelled','ended'].includes(r.status) ||
        ('step' in r && !count(r.step)) || ('total' in r && (!count(r.total) || !r.total)) ||
        ('eta' in r && !limit(r.eta,1e10)) || ('exitCode' in r && !Number.isSafeInteger(r.exitCode)) ||
        !fits(r.log??'',16000) || !fits(r.git??'',100) || !metrics(r.metrics??{}) ||
        ('alerts' in r && (!Array.isArray(r.alerts) || r.alerts.length>6 || !r.alerts.every(a=>fits(a,120)))) ||
        ('history' in r && (!Array.isArray(r.history) || r.history.length>120 ||
          !r.history.every(p=>exact(p,'step','metrics') && count(p.step) && metrics(p.metrics))))) invalid();
  }
  function validateSample(body) {
    if (!fields(body,['sampledAt','cpu','ram','gpu','run']) || !time(body.sampledAt) || !body.sampledAt ||
        body.sampledAt>Date.now()+300000 || !limit(body.cpu??0,100) || !limit(body.ram??0,100) ||
        !Array.isArray(body.gpu) || body.gpu.length>8 || !body.gpu.every(g=>
          fields(g,['name','used','total','util']) && fits(g.name,80) && limit(g.used,1e9) &&
          limit(g.total,1e9) && limit(g.util,100))) invalid();
    if ('run' in body) validateRun(body.run);
  }
  const key=(uid,device,id='')=>'omni:experiments:v1:'+uid+':'+device+':'+id;
  function readDevice(row) {
    if (!row) missing();
    return box.open(key(row.uid,row.id),row.payload);
  }
  function readRun(row) {
    if (!row) missing();
    return box.open(key(row.uid,row.device,row.id),row.payload);
  }
  const used=sql(`SELECT (SELECT coalesce(sum(octet_length(payload)),0) FROM omni_runs WHERE uid=?)
    + (SELECT coalesce(sum(octet_length(payload)),0) FROM omni_devices WHERE uid=?) AS bytes`);
  function seal(uid,context,value,previous) {
    const payload=box.seal(context,value), old=previous?.payload.length||0;
    // Allow revocation and non-growing updates even under disk pressure.
    if (payload.length>old) {
      if (used.get(uid,uid).bytes+payload.length-old>8*MiB) reject(507,'experiment_quota');
      storage.require(uid,'experiment',payload.length,old);
      checkSize(old,payload);
    }
    return payload;
  }
  function saveDevice(uid,d,hash,row) {
    const payload=seal(uid,key(uid,d.id),d,row);
    sql(`INSERT INTO omni_devices VALUES(?,?,?,?)
      ON CONFLICT(uid,id) DO UPDATE SET payload=excluded.payload,digest=excluded.digest`).run(uid,d.id,hash,payload);
  }
  function saveRun(uid,r,row) {
    const payload=seal(uid,key(uid,r.device,r.id),r,row);
    sql(`INSERT INTO omni_runs VALUES(?,?,?,?)
      ON CONFLICT(uid,device,id) DO UPDATE SET payload=excluded.payload`).run(uid,r.device,r.id,payload);
  }
  function list(uid,viewer=false) {
    return {devices:devices.all(uid).map(readDevice).filter(d=>!viewer || d.kind!=='viewer'),
      runs:runs.all(uid).map(readRun).map(({log,history,command,...summary})=>viewer?{...summary,links:[]}:summary)
        .sort((a,b)=>b.updated-a.updated)};
  }
  function detail(uid,b) {
    if (!fits(b.device,64) || !fits(b.id,64)) invalid();
    return readRun(runRow.get(uid,b.device,b.id));
  }
  async function handle(uid,get,input) {
    throttle('experiments:'+uid,600);
    if (get) return list(uid);
    const b=await input(8192);
    return transaction(()=>{
      if (b.action==='create') {
        if (!fits(b.name,80) || !b.name.trim() || !['local','cloud','ssh','viewer'].includes(b.kind)) invalid();
        if (sql('SELECT count(*) n FROM omni_devices WHERE uid=? AND digest IS NOT NULL').get(uid).n>=32)
          reject(409,'device_limit');
        const id=randomUUID(),token=randomBytes(32).toString('base64url');
        saveDevice(uid,{id,name:b.name.trim(),kind:b.kind,revoked:false,lastSeen:0,gpu:[],
          rate:0,budget:0,billingStart:0,billingEnd:0,expires:0},digestToken(token));
        return {device:id,token};
      }
      if (!fits(b.device,64)) invalid();
      const row=deviceRow.get(uid,b.device), d=readDevice(row);
      if (b.action==='revoke') saveDevice(uid,{...d,revoked:true},null,row);
      else if (b.action==='billing') {
        const {rate,budget,billingStart,billingEnd,expires}=b;
        if (!limit(rate,1e9) || !limit(budget,1e9) || ![billingStart,billingEnd,expires].every(time) ||
            (billingEnd && (!billingStart || billingEnd<billingStart))) invalid();
        saveDevice(uid,{...d,rate,budget,billingStart,billingEnd,expires},row.digest,row);
      } else {
        const r=detail(uid,b);
        if (b.action==='detail') return {run:r};
        if (b.action==='delete') {
          sql('DELETE FROM omni_runs WHERE uid=? AND device=? AND id=?').run(uid,d.id,r.id);
          // An offline retry or a still-running job must not recreate a removed record.
          sql('INSERT INTO omni_removed_runs VALUES(?,?,?)').run(uid,d.id,r.id);
          sql(`DELETE FROM omni_removed_runs WHERE rowid IN
            (SELECT rowid FROM omni_removed_runs WHERE uid=? ORDER BY rowid DESC LIMIT -1 OFFSET 1024)`).run(uid);
        }
        else if (b.action==='link') {
          if (!Array.isArray(b.links) || b.links.length>32 || !b.links.every(s=>fits(s,80) && /^[\w-]+$/.test(s))) invalid();
          saveRun(uid,{...r,links:[...new Set(b.links)]},runRow.get(uid,d.id,r.id));
        } else invalid();
      }
      return {ok:true};
    });
  }
  async function agent(header,input) {
    const token=/^Bearer ([\w-]{43})$/.exec(header||'')?.[1];
    const hash=token && digestToken(token);
    const authorize=()=>{
      const row=hash && tokenRow.get(hash);
      if (!row) reject(401,'invalid_device');
      return row;
    };
    throttle('agent:'+authorize().id,1800);
    const body=await input();
    return transaction(()=>{
      // Revocation can race a slow upload. Recheck inside the write transaction.
      const row=authorize(), {uid,id}=row, d=readDevice(row);
      if (d.kind==='viewer') {
        if (body.action==='read') return list(uid,true);
        if (body.action==='detail') return {run:{...detail(uid,body),links:[]}};
        reject(403,'read_only');
      }
      validateSample(body);
      const {sampledAt,cpu,ram,gpu,run}=body;
      if (sampledAt>=d.lastSeen) saveDevice(uid,{...d,lastSeen:sampledAt,cpu,ram,gpu},hash,row);
      if (run && !sql('SELECT 1 FROM omni_removed_runs WHERE uid=? AND device=? AND id=?').get(uid,id,run.id)) {
        const old=runRow.get(uid,id,run.id), prev=old && readRun(old);
        if (!prev && sql('SELECT count(*) n FROM omni_runs WHERE uid=?').get(uid).n>=500) reject(507,'run_limit');
        if (!prev || (prev.status==='running' && run.updated>=prev.updated))
          saveRun(uid,{...run,device:id,links:prev?.links||[]},old);
      }
      return {ok:true,device:id};
    });
  }
  return {handle,agent};
}
