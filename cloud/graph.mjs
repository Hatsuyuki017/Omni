// Use only Graph's short preview. No body, attachments, model API or links in
// the message are fetched. The cache holds ranked summaries, never raw rows.
const inboxDeltaURL='https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta';
const inboxFields='id,subject,from,bodyPreview,receivedDateTime,importance,flag,webLink,isRead';
const graphFailure=(status=502,retryAfterMs=0)=>Object.assign(Error('outlook_graph'),{status,retryAfterMs});

function graphLink(link) {
  // OData returns both /mailFolders/inbox and /mailFolders('opaque-id').
  // Pass its state token back verbatim, but only to the Graph delta endpoint.
  if (typeof link==='string' && link.length<=16384 && !/[\s\\\x00-\x1f\x7f]/.test(link)) {
    const url=URL.parse(link);
    if (url?.protocol==='https:' && url.host==='graph.microsoft.com' && !url.username && !url.password && !url.hash &&
        /^\/v1\.0\/(?:me|users(?:\([^)]+\)|\/[^/]+))\/mailfolders(?:\([^)]+\)|\/[^/]+)\/messages\/(?:microsoft\.graph\.)?delta(?:\(\))?\/?$/i.test(url.pathname) &&
        url.search) return link;
  }
  throw graphFailure();
}

async function graphPage(link,accessToken,fetchImpl,signal,budget) {
  let response,body;
  try {
    signal.throwIfAborted();
    response=await fetchImpl(graphLink(link),{signal,redirect:'error',headers:{
      Authorization:'Bearer '+accessToken,Prefer:'odata.maxpagesize=100',Accept:'application/json'
    }});
    const chunks=[];
    let bytes=0;
    for await (const chunk of response.body) {
      bytes+=chunk.length;
      budget.bytes-=chunk.length;
      if (bytes>1024*1024 || budget.bytes<0) throw graphFailure();
      chunks.push(chunk);
    }
    body=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    // Discard provider error text and network exceptions that can contain URLs.
    if (!response || response.ok) throw graphFailure();
  }
  if (!response.ok) {
    const status=response.status, retry=response.headers.get('Retry-After');
    const wait=/^\d+$/.test(retry)?Number(retry)*1000:Date.parse(retry)-Date.now();
    if ([400,404].includes(status) && /^(?:error)?(?:syncstatenotfound|invalidsyncstatedata|invaliddeltatoken)$/i.test(body?.error?.code))
      throw graphFailure(410);
    throw graphFailure(status,Number.isFinite(wait) && wait>0?wait:0);
  }
  if (!Array.isArray(body?.value) || !!body['@odata.nextLink']===!!body['@odata.deltaLink']) throw graphFailure();
  return body;
}

const graphClean=(s,n)=>typeof s==='string'?s.slice(0,n).toWellFormed()
  .replace(/[\x00-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2066-\u2069\s]+/g,' ').trim():'';
const privateCode=/验证码|驗證碼|动态密码|一次性密码|登录码|登录链接|密码重置|重置密码|\b(?:otp|passcode|one[- ]time (?:code|password)|(?:verification|security|authentication|login|sign[- ]in|access) code|your code is|code[: ]+\d{4,8}|(?:magic|secure|sign[- ]in|login|password reset) link|reset (?:your )?password|verify (?:your )?(?:email|identity|account))\b/i;
const promoMail=/促销|优惠券|限时优惠|折扣|\b(?:shop now|buy now|flash sale|promo code|special offer|exclusive deal)\b|% off/i;
const dueMail=/截止|截至|到期|最后期限|逾期|\b(?:deadline|overdue|due (?:on|by|in|date|today|tomorrow|\d{1,2}|(?:mon|tues|wednes|thurs|fri|satur|sun)day)|(?:submit|rsvp|reply|respond) by|expires? (?:on|in|today|tomorrow)|no later than)\b/i;
const requestMail=/请.{0,12}(?:回复|答复|确认|提交|填写|审核|签署|查收|处理|发送)|待处理|\b(?:action (?:required|needed)|please (?:reply|respond|confirm|review|complete|submit|sign|send|fill)|(?:can|could|would) you|(?:reply|respond|rsvp) by|response requested)\b/i;
const meetingMail=/会议(?:通知|邀请|取消|改期|时间)|面试(?:通知|邀请|时间)|\binvitation:|\b(?:meeting (?:invitation|update|cancelled|canceled|rescheduled)|interview invitation|appointment reminder|rsvp)\b/i;
const dateMail=/(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}月\d{1,2}[日号]|今天|明天|后天|(?:下周|周|星期)[一二三四五六日天]|\b(?:today|tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d{1,2}|\d{1,2} (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*)\b)(?:[ ,]*(?:at |下午|上午)?\d{1,2}(?::\d\d|点| ?[ap]m)(?: ?[ap]m)?)?|\b\d{1,2}:\d\d(?: ?[ap]m)?\b/i;

function graphSummary(subject,preview) {
  const raw=subject+' '+preview;
  if (privateCode.test(raw) || promoMail.test(raw) ||
      (/\b\d{5,8}\b/.test(raw) && /登录|验证|\b(?:sign[- ]in|verify|verification|authenticate|2fa|mfa)\b/i.test(raw))) return;
  const text=raw.replace(/(?:https?:\/\/|www\.)\S+/gi,'');
  const due=dueMail.test(text), request=requestMail.test(text), meeting=meetingMail.test(text);
  const security=/异常登录|新设备登录|安全提醒|\b(?:new (?:device )?(?:login|sign[- ]in)|unusual (?:activity|sign[- ]in)|security alert)\b/i.test(subject);
  const payment=/付款回执|支付成功|付款确认|\b(?:receipt for your payment|payment (?:receipt|confirmation))\b/i.test(subject);
  if (/退订|取消订阅|\b(?:unsubscribe|newsletter)\b/i.test(text) &&
      !security && !payment && !dueMail.test(subject) && !requestMail.test(subject)) return;
  const decision=/录用通知|评审结果|录取结果|\b(?:notification of (?:acceptance|decision)|review results|decision on your (?:paper|submission|application))\b/i.test(subject);
  const score=4*due+3*request+3*meeting+5*security+2*payment+5*decision;
  let label=security?'账户安全提醒':payment?'付款回执':meeting?'会议或预约通知':decision?'评审结果通知':due?'请留意期限':'重要邮件';
  if (request) {
    const actions=[
      [/提交|\bsubmit\b/i,'提交材料'],[/确认|\bconfirm\b/i,'确认'],[/回复|答复|\b(?:reply|respond|rsvp)\b/i,'回复'],
      [/审核|\breview\b/i,'审阅'],[/签署|\bsign (?:the|this|and)\b/i,'签署文件'],[/填写|\bfill\b/i,'填写信息']
    ];
    label='对方请求'+(actions.find(([pattern])=>pattern.test(text))?.[1]||'处理');
  }
  // Keep dates in the sender's wording and timezone. Never infer a calendar
  // date from "tomorrow" or treat a mentioned time as a definite deadline.
  const sentences=preview.replace(/(?:https?:\/\/|www\.)\S+/gi,'').split(/(?<=[。！？!?])|(?<=\.)\s+/)
    .map(s=>s.replace(/^(?:Dear|Hi|Hello) [^,，]{1,32}[,，]\s*/i,'').trim()).filter(Boolean);
  const key=sentences.find(s=>dueMail.test(s)||requestMail.test(s))||sentences.find(s=>dateMail.test(s))
    ||sentences.find(s=>s.length>8);
  let excerpt=key && key!==subject?key.replace(/^(?:请|您好，|您的|(?:please|your|the)\s+)/i,''):'';
  if (excerpt===preview) {
    const phrase=excerpt.split(/[，,；;。！？!?]|\.$/)[0];
    if (phrase.length<excerpt.length) excerpt=phrase;
    else {
      // A single sentence with no punctuation may itself be the complete
      // preview. Pick a phrase or keywords rather than archiving it verbatim.
      const terms=excerpt.match(/[a-z0-9][a-z0-9'-]+/gi)?.filter(s=>!/^(?:of|for|is|in|on|and|has|was|are|to|an|the)$/i.test(s));
      const words=terms?.slice(0,6).join(' ');
      if (words && words!==excerpt) excerpt=words;
      else excerpt=excerpt.length>5?graphClean(excerpt,Math.min(72,excerpt.length-3))+'…':'';
    }
  }
  if (excerpt.length>90) excerpt=graphClean(excerpt,90)+'…';
  const when=text.match(dateMail)?.[0];
  const summary=[label,when && !excerpt.includes(when)?'原文时间为 '+when:'',excerpt?'「'+excerpt+'」':''].filter(Boolean).join(' · ');
  return {score,summary};
}

function graphEntry(row,old,cutoff,now) {
  if (row['@removed']) return;
  const prior=old?.item;
  const received=row.receivedDateTime??prior?.receivedDateTime;
  const time=typeof received==='string'?Date.parse(received):NaN;
  const webLink=row.webLink??prior?.webLink;
  if (!(time>=cutoff && time<=now+300000) || typeof webLink!=='string' || webLink.length>8192 ||
      /[\s\\\x00-\x1f\x7f]/.test(webLink) || !/^https:\/\/outlook\.(?:office\.com|office365\.com|live\.com|cloud\.microsoft)\//i.test(webLink)) return;
  const address=row.from?.emailAddress;
  const sender=graphClean(address?.name||address?.address||prior?.sender,120);
  const subject=graphClean(row.subject??prior?.subject,240)||'（无主题）';
  // Some Graph folder-level changes contain only an id and read state.
  const digest=old && row.bodyPreview===undefined && subject===prior.subject
    ? {score:old.score,summary:prior.summary}:graphSummary(subject,graphClean(row.bodyPreview,255));
  const flagged=row.flag===undefined?old?.flagged===true:row.flag?.flagStatus==='flagged';
  const high=row.importance===undefined?old?.high===true:row.importance==='high';
  const read=[true,'true'].includes(row.isRead??old?.read);
  if (!digest || (!digest.score && !flagged && !high)) return;
  const item={subject,sender,summary:digest.summary,receivedDateTime:new Date(time).toISOString(),webLink};
  return {id:row.id,score:digest.score,flagged,high,read,item};
}

function graphResult(cursor,rows) {
  const rank=row=>row.score+9*row.flagged+6*row.high+Number(!row.read);
  const ranked=Array.from(rows.values()).sort((a,b)=>rank(b)-rank(a) ||
    b.item.receivedDateTime.localeCompare(a.item.receivedDateTime));
  // A few spare candidates let a deletion promote the next email without
  // requesting a fresh week on every sync. Cap disk use even for long links.
  const entries=[];
  let bytes=0;
  for (const entry of ranked.slice(0,36)) {
    bytes+=Buffer.byteLength(JSON.stringify(entry));
    if (bytes>96*1024) break;
    entries.push(entry);
  }
  return {cursor,entries,items:entries.slice(0,12).map(e=>e.item)};
}

export async function outlookDelta({accessToken,previous,now=Date.now(),fetchImpl=fetch,signal}) {
  const cutoff=now-7*86400000;
  const query=new URLSearchParams({$select:inboxFields,$filter:'receivedDateTime ge '+new Date(cutoff).toISOString(),
    $orderby:'receivedDateTime desc'});
  const start=inboxDeltaURL+'?'+query;
  let link=previous?.cursor?graphLink(previous.cursor):start;
  const rows=new Map();
  if (previous?.cursor) for (const row of previous.entries)
    if (Date.parse(row.item.receivedDateTime)>=cutoff) rows.set(row.id,row);
  const timeout=AbortSignal.timeout(45000),stop=signal?AbortSignal.any([timeout,signal]):timeout;
  const budget={bytes:16*1024*1024},seen=new Set();
  // A filtered delta round can include up to 5,000 messages. Only return a
  // replacement snapshot after following all pages, including empty ones.
  for (let i=0;i<64;i++) {
    if (seen.has(link)) throw graphFailure();
    seen.add(link);
    let page;
    try { page=await graphPage(link,accessToken,fetchImpl,stop,budget); }
    catch (error) {
      if (error.status!==410 || seen.has(start)) throw error;
      rows.clear();
      link=start;
      continue;
    }
    let missingFlagged=false;
    for (const change of page.value) {
      const id=change?.id;
      if (typeof id!=='string' || !id.length || id.length>2048) throw graphFailure();
      // An ordinary email is deliberately not cached. If a later sparse update
      // flags it, rebuild the week once to recover its selected fields rather
      // than keeping unimportant messages or requesting an unscoped message.
      if (!rows.has(id) && !change['@removed'] && (!change.webLink || !change.receivedDateTime) &&
          (change.flag?.flagStatus==='flagged' || change.importance==='high')) missingFlagged=true;
      const entry=graphEntry(change,rows.get(id),cutoff,now);
      if (entry) rows.set(id,entry);
      else rows.delete(id);
    }
    if (missingFlagged && !seen.has(start)) {
      rows.clear();
      link=start;
      continue;
    }
    if (page['@odata.deltaLink']) return graphResult(graphLink(page['@odata.deltaLink']),rows);
    link=graphLink(page['@odata.nextLink']);
  }
  throw graphFailure();
}
