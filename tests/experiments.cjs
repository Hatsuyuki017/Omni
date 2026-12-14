// Local integration: disposable owner, database, widget snapshot and agent home.
// The Playwright fixture denies external requests. The agent reports to loopback.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { readFileSync, writeFileSync } = require('node:fs');
const { dirname, join } = require('node:path');
const { fixture } = require('./fixture.cjs');

function makeAgent(dir) {
  const python = execFileSync('python3', ['-c', 'import sys; print(sys.executable)'], {encoding:'utf8'}).trim();
  // Supply one synthetic GPU without needing access to the host's devices or Git repository.
  writeFileSync(join(dir, 'nvidia-smi'), '#!/bin/sh\necho "Example GPU, 365, 1024, 80"\n', {mode:0o700});
  const env = {HOME:dir, PATH:dir, OMNI_HOME:join(dir, 'agent-home'),
    PYTHONPATH:join(__dirname, '..', 'agent'), PYTHONDONTWRITEBYTECODE:'1'};
  function agent(args, input = '', status = 0) {
    const result = spawnSync(python, ['-m', 'omni', ...args], {cwd:dir, env, encoding:'utf8', input, timeout:15000});
    if (result.error) throw result.error;
    assert.equal(result.status, status, result.stderr);
    return result;
  }
  async function train(check) {
    const child = spawn(python, ['-m', 'omni', 'run', '--project', 'Exp_A', '--name', 'Baseline_1', '--',
      python, 'train.py', '--token', 'hidden-command'], {cwd:dir, env, timeout:15000});
    const done = once(child, 'exit');
    const widget = () => JSON.parse(readFileSync(join(dir, 'omni-experiments.json'), 'utf8')).runs;
    try {
      const deadline = Date.now() + 5000;
      while (!widget().length && Date.now() < deadline && child.exitCode === null) await delay(50);
      const [run] = widget();
      assert.equal(run?.name, 'Baseline_1');
      assert.equal(run.offline, false);
      assert.equal(run.status, 'running');
      assert.ok(!('log' in run || 'command' in run));
      await check();
    } finally {
      child.stdin.end('\n');
      const [code] = await done;
      assert.equal(code, 0);
    }
    assert.deepEqual(widget(), []);
  }
  return {python, agent, train};
}

test('device → real CLI and SDK → overview, alerts, research links, cost, export and revocation', {timeout:60000}, async t => {
  const {page, errors, url, file} = await fixture(t);
  await page.clock.setFixedTime(new Date()); // use the same epoch as the agent
  await page.emulateMedia({reducedMotion:'reduce'});
  const tab = name => page.locator('[data-tab="' + name + '"]').click();
  const act = name => page.locator('[data-ex="' + name + '"]').first().click();
  const modal = page.locator('.ex-shell dialog[open]');
  const submit = () => modal.locator('[type=submit]').click();
  const fill = (name, value) => modal.locator('[name="' + name + '"]').fill(value);
  const dir = dirname(file), {python, agent, train} = makeAgent(dir);
  const login = ['login', '--url', new URL(url).origin, '--token-stdin'];

  await tab('account');
  for (const name of ['password','confirm']) await page.locator('#password [name=' + name + ']').fill('only for this test');
  await page.locator('#password [type=submit]').click();
  await page.waitForURL(/overview/);
  await tab('research');
  await page.locator('.rs-root').waitFor();
  await page.goto(url + '#/research/library');
  await page.locator('[data-act=new-project]').click();
  await page.locator('.rs-sheet [name=title]').fill('Synthetic ablation project');
  await page.locator('.rs-sheet [value=ok]').click();
  const project = page.locator('.rs-side__item', {hasText:'Synthetic ablation project'});
  const projectPath = await project.getAttribute('href');

  await tab('research');
  const bar = await page.locator('.rs-subnav').elementHandle();
  await page.locator('.rs-global-search input').fill('unsent search');
  await page.locator('.rs-subnav [href="#/experiments"]').click();
  await page.locator('#nav [data-tab=research][aria-current=page]').waitFor();
  await page.waitForURL(/#\/experiments/);
  await page.locator('.rs-subnav [href="#/experiments"][aria-current=page]').waitFor();
  assert.ok(await bar.evaluate(node => node.isConnected));
  assert.equal(await page.locator('.rs-global-search input').inputValue(), 'unsent search');
  assert.equal(await page.locator('.rs-subnav a').count(), 8);
  await act('create');
  await fill('name', 'Fixture machine');
  await modal.locator('[name=kind]').selectOption('local');
  await submit();
  const token = await modal.locator('.ex-token').innerText();
  assert.ok(token.length > 20);
  await act('dismiss');
  agent(login, token + '\n');
  await act('refresh');
  const device = page.locator('.ex-device');
  await device.getByText('Example GPU').waitFor();
  assert.match(await device.innerText(), /365 \/ 1024 MiB/);

  // Exactly two hours of billing on a single instance, even with two runs.
  await act('billing');
  await fill('rate', '2.5');
  await fill('budget', '4');
  await fill('billingStart', '2025-01-01T12:00');
  await fill('billingEnd', '2025-01-01T14:00');
  await submit();
  await device.getByText('¥5.00').waitFor();
  await device.getByText(/费用已达预算|Budget reached/).waitFor();

  writeFileSync(join(dir, 'train.py'), [
    'import omni',
    'input()', // hold the job until the dashboard and widget have observed a running snapshot
    'for epoch in omni.track(range(3)):',
    '    omni.log(loss=0.75 - epoch/4, accuracy=0.5 + epoch/8)',
    'print("<b>Training complete</b>")',
    'print("password=hidden-output")',
  ].join('\n'));
  await train(async () => {
    await act('refresh');
    await act('runs');
    await page.locator('.ex-run', {hasText:'Baseline_1'}).getByText(/运行中|Running/).waitFor();
  });
  agent(['run', '--project', 'Exp_A', '--name', 'Interrupted', '--', python, '-c',
    'print("Epoch 1/4 Loss: 1.2"); print("CUDA out of memory"); raise SystemExit(9)'], '', 9);
  await tab('overview');
  const card = page.locator('a.ex-line', {hasText:'Baseline_1'});
  await card.waitFor();
  assert.match(await card.innerText(), /100%/);
  assert.match(await card.innerText(), /已完成|Completed/);
  await card.click();

  const good = page.locator('.ex-run', {hasText:'Baseline_1'});
  const failed = page.locator('.ex-run', {hasText:'Interrupted'});
  assert.match(await failed.innerText(), /CUDA OOM/);
  assert.match(await failed.innerText(), /失败|Failed/);
  assert.match(await failed.innerText(), /25%/);
  await good.locator('[data-ex=open]').click();
  const log = good.locator('.ex-log');
  assert.match(await log.innerText(), /<b>Training complete<\/b>/);
  assert.equal(await log.locator('b').count(), 0);
  assert.doesNotMatch(await good.innerText(), /hidden-command|hidden-output/);
  assert.equal(await good.locator('.ex-plot circle').count(), 3);
  await act('link');
  await modal.locator('label', {hasText:'Synthetic ablation project'}).locator('input').check();
  await submit();
  assert.equal(await good.locator('.ex-ref').getAttribute('href'), projectPath);
  await page.reload();
  await good.locator('[data-ex=open]').click();
  await good.locator('.ex-ref').click();
  await page.locator('a[href="#/experiments/' + projectPath.split('/').pop() + '"]').click();
  await good.waitFor();
  assert.equal(await failed.count(), 0);
  await act('clear-link');

  for (const row of [good, failed]) await row.locator('[data-ex-pick]').check();
  await act('compare');
  assert.equal(await page.locator('.ex-table tbody tr').count(), 2);
  const download = page.waitForEvent('download');
  await act('latex');
  const tex = readFileSync(await (await download).path(), 'utf8');
  assert.ok(tex.includes('Baseline\\_1') && tex.includes('Exp\\_A') && tex.includes('Interrupted'));
  assert.match(tex, /0\.25/);

  await act('devices');
  await device.getByText('¥5.00').waitFor();
  await act('revoke');
  await submit();
  await device.getByText(/已撤销|Revoked/).waitFor();
  assert.match(agent(login, token + '\n', 1).stderr, /HTTP (401|403)/);
  await act('runs');
  await failed.locator('[data-ex=open]').click();
  await failed.locator('[data-ex=remove]').click();
  await submit();
  await failed.waitFor({state:'detached'});
  await page.reload();
  await good.waitFor();
  assert.equal(await failed.count(), 0);
  assert.deepEqual(errors, []);
});
