// The application session, never a client-supplied ID, determines the research library.
import {randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import {readFileSync, readdirSync} from 'node:fs';
import {extname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {once} from 'node:events';

const server = fileURLToPath(new URL('./', import.meta.url));
const mime = {'.mjs':'text/javascript', '.js':'text/javascript', '.json':'application/json',
  '.html':'text/html; charset=utf-8', '.wasm':'application/wasm', '.ttf':'font/ttf', '.css':'text/css'};
const error = (status, code) => Response.json({error:code}, {status});
const mib = 1024 * 1024;

// An opaque-origin sandbox cannot use gate cookies. A random, per-process path
// grants read-only access to the bundled runtime and nothing in the application.
function assets(origin) {
  const base = '/_kernel/' + randomBytes(24).toString('hex') + '/';
  const files = new Map();
  for (const [folder, prefix] of [['research','/research/'], ['pdfjs','/vendor/pdfjs/'], ['runtime',base]]) {
    const root = join(server, 'assets', folder);
    for (const entry of readdirSync(root, {recursive:true, withFileTypes:true})) {
      if (!entry.isFile()) continue;
      const path = join(entry.parentPath, entry.name);
      files.set(prefix + path.slice(root.length+1), path);
    }
  }
  function serve(path, runtime) {
    if (!files.has(path) || path.startsWith(base) !== runtime) return null;
    const headers = {
      'Content-Type':mime[extname(path)] || 'application/octet-stream',
      'Cache-Control':'private, no-store', 'X-Content-Type-Options':'nosniff',
      'Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow, noarchive'
    };
    if (runtime) {
      headers['Access-Control-Allow-Origin']='*';
      headers['Cross-Origin-Resource-Policy']='cross-origin';
      if (path === base+'kernel.html') {
        headers['Content-Security-Policy'] = "sandbox allow-scripts; default-src 'none'; frame-ancestors 'self'; "+
          "form-action 'none'; base-uri 'none'; worker-src blob:; script-src blob: 'unsafe-eval' 'wasm-unsafe-eval' "+
          origin+base+"; connect-src "+origin+base;
      }
    }
    let data = readFileSync(files.get(path));
    if (path === '/research/notebook.js') data = data.toString().replace('__RUNTIME_PATH__', base);
    return new Response(data, {headers});
  }
  return {runtime:path=>serve(path,true), protectedFile:path=>serve(path,false)};
}

async function invoke(directory, args, request) {
  const limit = (args.path.split('?')[0]==='/api/research/import' ? 52 : 16) * mib;
  if (Number(request?.headers.get('content-length')) > limit) return error(413,'size_limit');
  const worker = spawn('python3', ['-B', join(server,'research_backend.py'),directory],{
    env:{PATH:process.env.PATH, LANG:'C.UTF-8', PYTHONUTF8:'1'}, timeout:45000,
    stdio:['pipe','pipe','ignore']
  });
  worker.stdin.on('error', () => {});
  const chunks = [];
  let bytes = 0;
  worker.stdout.on('data', chunk => {
    bytes += chunk.length;
    if (bytes > 53*mib) worker.kill();
    else chunks.push(chunk);
  });
  const finished = once(worker,'close').catch(()=>[1]);
  try {
    worker.stdin.write(JSON.stringify(args)+'\n');
    let size = 0;
    if (request?.body) for await (const part of request.body) {
      size += part.byteLength;
      if (size > limit) { worker.kill(); return error(413,'size_limit'); }
      if (!worker.stdin.write(part)) {
        await Promise.race([once(worker.stdin,'drain'),finished]);
        if (worker.stdin.destroyed) break;
      }
    }
    worker.stdin.end();
    if ((await finished)[0] !== 0 || bytes > 53*mib) throw Error('worker');
    const output = Buffer.concat(chunks);
    const line = output.indexOf(10);
    if (line < 0 || line > 8192) throw Error('output');
    const {status,headers} = JSON.parse(output.subarray(0,line));
    const safe = new Headers(headers);
    safe.set('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'; sandbox");
    safe.set('Referrer-Policy','no-referrer');
    return new Response(status===204 || args.method==='HEAD' ? null : output.subarray(line+1), {status,headers:safe});
  } catch {
    worker.kill();
    return error(503,'storage');
  }
}

export function withResearch(app, origin, directory) {
  const {runtime, protectedFile} = assets(origin);
  // Allow simultaneous UI reads. Queue uploads, backups and parallel PDF range
  // requests so a busy 512 MiB instance never buffers multiple large archives.
  const waiting=[];
  let running=0, heavy=false;
  const pump = () => {
    while (running<3) {
      const i=waiting.findIndex(task=>!task.large || !heavy);
      if (i<0) return;
      const [task]=waiting.splice(i,1);
      running++;
      if (task.large) heavy=true;
      task.start();
    }
  };
  const session = async (req, ip) => {
    const headers = new Headers({cookie:req.headers.get('cookie') || ''});
    const response = await app.fetch(new Request(origin+'/api/me',{headers}),ip);
    if (!response.ok) return null;
    return (await response.json()).user?.uid;
  };
  return {runtime, async fetch(req, ip) {
    const url = new URL(req.url);
    const path = url.pathname;
    const method = req.method;
    if (method==='GET') {
      const file = protectedFile(path);
      if (file) return file;
    }
    if (path.startsWith('/api/research/')) {
      if (!['GET','POST','PUT','DELETE'].includes(method)) return error(405,'method');
      const uid = await session(req,ip);
      if (!uid) return error(401,'signed_out');
      const download = method==='GET' && /^\/api\/research\/(files\/|export$)/.test(path);
      const account = url.searchParams.get('account');
      if ((account && account!==uid) || (req.headers.get('x-omni-user')!==uid && !(download && account===uid && !req.headers.has('x-omni-user'))))
        return error(403,'account_changed');
      url.searchParams.delete('account');
      const large = /^\/api\/research\/(import|export|files|fetch-pdf)(\/|$)/.test(path);
      if (waiting.length>=24) return error(503,'busy');
      await new Promise(start=>{ waiting.push({large,start}); pump(); });
      try {
        if (req.signal.aborted || await session(req,ip)!==uid) return error(401,'signed_out');
        const headers = {};
        for (const name of ['content-type','range']) if (req.headers.has(name)) headers[name]=req.headers.get(name);
        return await invoke(directory,{uid,method,path:path+url.search,headers},req);
      } finally {
        running--;
        if (large) heavy=false;
        pump();
      }
    }
    const deletion = method==='POST' && path==='/api/account/delete';
    const uid = deletion && await session(req,ip);
    if (deletion && !uid) return error(401,'signed_out');
    const response = await app.fetch(req,ip);
    if (deletion && response.ok) {
      const purge = await invoke(directory,{uid,method:'PURGE',path:'/__internal/research',headers:{}});
      if (!purge.ok) {
        console.error('Test research account cleanup failed');
        return error(503,'cleanup_failed');
      }
    }
    return response;
  }};
}
