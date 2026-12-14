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
  const capped = await usage({ ...unset, OMNI_RESEARCH_FILE_MIB: '4096' });
  assert.equal(capped.file_limit, 48 << 20);
});
