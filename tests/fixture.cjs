const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { chromium } = require('playwright');

async function fixture(t, mobile = false) {
  const tmp = mkdtempSync(join(tmpdir(), 'omni-agenda-'));
  const file = join(tmp, 'ledger.json');
  const server = spawn('python3', ['server.py', '--port', '0', '--ledger-file', file], {
    cwd: join(__dirname, '..'), stdio: ['ignore', 'pipe', 'inherit']
  });
  let browser;
  t.after(async () => {
    await browser?.close();
    if (server.exitCode === null && server.kill()) await once(server, 'exit');
    rmSync(tmp, { recursive: true, force: true });
  });
  const [line] = await once(server.stdout, 'data', { signal: AbortSignal.timeout(5000) });
  const url = line.toString().match(/http:\/\/127\.0\.0\.1:\d+\//)[0];
  browser = await chromium.launch({ channel: 'chrome' });
  const context = await browser.newContext({
    locale: 'zh-CN', timezoneId: 'Australia/Adelaide', isMobile: mobile, hasTouch: mobile,
    viewport: mobile ? { width: 375, height: 812 } : { width: 1440, height: 900 }
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  await page.context().route('**/*', route => route.request().url().startsWith(url) ? route.continue() : route.abort());
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  // A Sunday so the following day also exercises the transition to a new week.
  await page.clock.setFixedTime(new Date('2026-12-13T10:15:00+10:30'));
  await page.goto(url);
  return { page, file, errors, url };
}

async function tab(page, name) {
  if (['palette','fonts'].includes(name) && !await page.locator('#customize-nav').isVisible()) {
    await page.locator('[data-tab=customize]').click();
  }
  await page.locator('[data-tab="' + name + '"]').click();
}

module.exports = { fixture, tab };
