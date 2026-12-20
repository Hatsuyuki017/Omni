// The cloud research service hands only the storage-limit variables to its Python worker.
// Runs the real worker against a temporary volume. Needs python3 ≥ 3.11 with `cryptography`
// on PATH; set OMNI_RESEARCH_PYTHON_DIR to a directory holding such a python3, or the test skips.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, delimiter } from 'node:path';
import { randomBytes } from 'node:crypto';

if (process.env.OMNI_RESEARCH_PYTHON_DIR) process.env.PATH = process.env.OMNI_RESEARCH_PYTHON_DIR + delimiter + process.env.PATH;
let usable = true;
try { execFileSync('python3', ['-c', 'import sys, cryptography; assert sys.version_info >= (3, 11)'], { stdio: 'ignore' }); }
catch { usable = false; }

const UID = '000000002';
async function usage(env) {
  const saved = {};
  for (const [k, v] of Object.entries(env)) { saved[k] = process.env[k]; if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  const base = mkdtempSync(join(tmpdir(), 'omni-service-'));
  const dir = join(base, 'research');
  mkdirSync(dir);
  try {
    const { researchService } = await import('../cloud/research/service.mjs');
    const service = researchService({ researchDir: dir, key: randomBytes(32).toString('base64url') });
    const response = await service.handle(new Request('http://127.0.0.1/api/research/usage', { headers: { 'x-omni-user': UID } }), UID);
    assert.equal(response.status, 200);
    return await response.json();
  } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    rmSync(base, { recursive: true, force: true });
  }
}

test('storage limits default to production values and pass through from the host environment', { skip: !usable && 'python3 with cryptography not found' }, async () => {
  const names = ['OMNI_RESEARCH_FILE_MIB', 'OMNI_RESEARCH_ACCOUNT_MIB', 'OMNI_RESEARCH_ACCOUNT_FILES', 'OMNI_RESEARCH_SITE_MIB', 'OMNI_RESEARCH_RESERVE_MIB'];
  const unset = Object.fromEntries(names.map(n => [n, undefined]));
  const plain = await usage(unset);
  assert.deepEqual([plain.file_limit, plain.files_limit, plain.files_count_limit], [16 << 20, 32 << 20, 512]);
  const tuned = await usage({ ...unset, OMNI_RESEARCH_FILE_MIB: '24', OMNI_RESEARCH_ACCOUNT_MIB: '100', OMNI_RESEARCH_ACCOUNT_FILES: '7', UNRELATED_SECRET: 'x' });
  assert.deepEqual([tuned.file_limit, tuned.files_limit, tuned.files_count_limit], [24 << 20, 100 << 20, 7]);
  // Round 2, P1-08: an out-of-range or malformed value no longer silently becomes another
  // limit; the service refuses to start and says which variable is wrong.
  await assert.rejects(usage({ ...unset, OMNI_RESEARCH_FILE_MIB: '4096' }), /OMNI_RESEARCH_FILE_MIB=4096 is outside 1\.\.48/);
  await assert.rejects(usage({ ...unset, OMNI_RESEARCH_ACCOUNT_MIB: '64MB' }), /not a positive whole number/);
});

// Round 2, P1-08 (Quiz PR #7 review): with a 64 MiB account and four 14 MiB files the export
// answered 413 (52 MiB Python limit) and the host would also have cut any answer over 53 MiB.
// Through the real host and worker: the backup comes as volumes within the one limit both sides
// share, and restores into a blank account with every file byte-identical.
test('a 64 MiB account backs up 56 MiB of files as volumes and restores them through the host', { skip: !usable && 'python3 with cryptography not found', timeout: 300000 }, async () => {
  const { createHash } = await import('node:crypto');
  const names = ['OMNI_RESEARCH_FILE_MIB', 'OMNI_RESEARCH_ACCOUNT_MIB', 'OMNI_RESEARCH_ACCOUNT_FILES', 'OMNI_RESEARCH_SITE_MIB', 'OMNI_RESEARCH_RESERVE_MIB'];
  const saved = Object.fromEntries(names.map(n => [n, process.env[n]]));
  for (const n of names) delete process.env[n];
  process.env.OMNI_RESEARCH_ACCOUNT_MIB = '64';
  const base = mkdtempSync(join(tmpdir(), 'omni-service-'));
  const dir = join(base, 'research');
  mkdirSync(dir);
  try {
    const { researchService } = await import('../cloud/research/service.mjs');
    const service = researchService({ researchDir: dir, key: randomBytes(32).toString('base64url') });
    assert.equal(service.limits.archive, 52 << 20);
    assert.equal(service.limits.account, 64 << 20);
    const B = '000000003';
    const call = async (path, { method = 'GET', body, type, uid = UID, status = 200 } = {}) => {
      const headers = { 'x-omni-user': uid };
      if (type) headers['content-type'] = type;
      if (body) headers['content-length'] = String(body.length);
      const response = await service.handle(new Request('http://127.0.0.1/api/research/' + path,
        { method, headers, body, duplex: body ? 'half' : undefined }), uid);
      const data = Buffer.from(await response.arrayBuffer());
      assert.equal(response.status, status, path + ' ' + data.subarray(0, 120));
      return (response.headers.get('content-type') || '').startsWith('application/json') ? JSON.parse(data) : data;
    };
    const files = Array.from({ length: 4 }, () => Buffer.concat([Buffer.from('%PDF-1.4\n'), randomBytes((14 << 20) - 16), Buffer.from('\n%%EOF')]));
    const shas = [];
    for (const file of files) shas.push((await call('files', { method: 'POST', body: file, type: 'application/pdf' })).sha256);
    await call('items/paper-big01', { method: 'PUT', type: 'application/json',
      body: Buffer.from(JSON.stringify({ version: 0, kind: 'paper', title: 'Big', body: { attachments: shas.map(sha256 => ({ sha256 })) } })) });
    const refused = await call('export', { status: 413 });
    assert.equal(refused.volumes, 2);
    const plan = await call('export/plan');
    assert.equal(plan.volumes, 2);
    const volumes = [];
    for (let n = 1; n <= plan.volumes; n++) volumes.push(await call(`export?volume=${n}&set=${plan.set}`));
    for (const volume of volumes) assert.ok(volume.length <= service.limits.archive);
    for (const n of [2, 1]) await call('import', { method: 'POST', body: volumes[n - 1], type: 'application/zip', uid: B });
    for (const [i, sha] of shas.entries()) {
      const restored = await call('files/' + sha, { uid: B });
      assert.equal(createHash('sha256').update(restored).digest('hex'), sha);
      assert.ok(restored.equals(files[i]));
    }
    assert.equal((await call('items/paper-big01', { uid: B })).title, 'Big');
  } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    rmSync(base, { recursive: true, force: true });
  }
});
