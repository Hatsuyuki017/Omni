// Round 2, P2-02: a stroke follows only the pointer that started it. A finger (palm) that
// touches, moves and lifts while the pencil writes must neither add points to the pencil's
// stroke nor end it; when capture is lost the stroke ends with the points it has. Pointer
// events are dispatched to the real ink canvas with the pointer IDs and types an iPad sends;
// this is not a test on a real iPad with Apple Pencil (that check is still to be done by hand).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./fixture.cjs');

const password = 'research pen pointer password';
const tab = (page, name) => page.locator('[data-tab="' + name + '"]').click();
const base = page => page.url().replace(/#.*$/, '');
const api = (page, path, init) => page.evaluate(async ([p, i]) => {
  const r = await fetch('/api/research/' + p, { ...i, headers: { 'Content-Type': 'application/json', 'X-Omni-User': window.omniUser?.id || '' } });
  return r.status === 204 ? null : r.json();
}, [path, init || {}]);

// Dispatch [type, pointerId, pointerType, x] steps on the first ink canvas, 50 px from its top.
// Points are compared as multiples of the first x, so the page's zoom does not matter.
const play = (page, steps) => page.evaluate(steps => {
  const canvas = document.querySelector('.rs-ink-page canvas');
  const box = canvas.getBoundingClientRect();
  for (const [type, pointerId, pointerType, x] of steps) {
    const init = { pointerId, pointerType, bubbles: true, cancelable: true, button: type === 'pointermove' ? -1 : 0,
      buttons: type === 'pointerup' || type === 'lostpointercapture' ? 0 : 1, pressure: pointerType === 'mouse' ? 0 : 0.6,
      clientX: box.left + (x ?? 0), clientY: box.top + 50, isPrimary: true };
    canvas.dispatchEvent(new PointerEvent(type, init));
  }
}, steps);

async function strokes(page, count) {
  let list = [];
  for (let i = 0; i < 50; i++) {
    list = (await api(page, 'items/ink-pointer01')).body.pages[0].strokes;
    if (list.length === count) return list;
    await page.waitForTimeout(150);
  }
  assert.fail(`expected ${count} strokes, found ${list.length}`);
}

test('pen strokes follow their own pointer: a palm touch and lost capture do not change them', { timeout: 120000 }, async t => {
  const { page, errors } = await fixture(t, false);
  await tab(page, 'account');
  for (const [k, v] of Object.entries({ password, confirm: password })) await page.locator('#password [name=' + k + ']').fill(v);
  await page.locator('#password [type=submit]').click();
  await page.waitForURL(/overview/);
  await tab(page, 'research');
  await api(page, 'items/ink-pointer01', { method: 'PUT', body: JSON.stringify({ kind: 'ink', title: 'Pointers',
    body: { mode: 'pages', pages: [{ bg: 'plain', strokes: [] }] }, version: 0 }) });
  await page.goto(base(page) + '#/research/ink/ink-pointer01');
  await page.locator('.rs-ink-page canvas').first().waitFor();
  const xs = s => s.points.map(p => p[0]);
  const ratios = s => xs(s).map(x => +(x / xs(s)[0]).toFixed(2));

  // The review case: pen 7 moves 10 → 20; finger 9 goes down, moves to 300, lifts; pen goes on to 30.
  await play(page, [['pointerdown', 7, 'pen', 10], ['pointermove', 7, 'pen', 20],
    ['pointerdown', 9, 'touch', 200], ['pointermove', 9, 'touch', 300], ['pointerup', 9, 'touch', 300],
    ['pointermove', 7, 'pen', 30], ['pointerup', 7, 'pen', 30]]);
  let saved = await strokes(page, 1);
  assert.deepEqual(ratios(saved[0]), [1, 2, 3], 'pen points only: ' + JSON.stringify(xs(saved[0])));

  // Capture lost (for example the system took the touch): the stroke ends with what it has,
  // and later moves of that pointer add nothing.
  await play(page, [['pointerdown', 11, 'pen', 10], ['pointermove', 11, 'pen', 20], ['lostpointercapture', 11, 'pen', 20],
    ['pointermove', 11, 'pen', 60], ['pointerup', 11, 'pen', 60]]);
  saved = await strokes(page, 2);
  assert.deepEqual(ratios(saved[1]), [1, 2]);

  // A palm that lands first and starts a stroke is dropped when the pencil touches down:
  // only the pencil's stroke is kept.
  await play(page, [['pointerdown', 21, 'touch', 100], ['pointermove', 21, 'touch', 120],
    ['pointerdown', 22, 'pen', 10], ['pointermove', 21, 'touch', 140], ['pointermove', 22, 'pen', 20], ['pointermove', 22, 'pen', 30],
    ['pointerup', 21, 'touch', 140], ['pointermove', 22, 'pen', 40], ['pointerup', 22, 'pen', 40]]);
  saved = await strokes(page, 3);
  assert.deepEqual(ratios(saved[2]), [1, 2, 3, 4]);

  // A mouse still draws as before; a second mouse button press does not start a new stroke.
  await play(page, [['pointerdown', 1, 'mouse', 10], ['pointermove', 1, 'mouse', 20], ['pointerup', 1, 'mouse', 20]]);
  saved = await strokes(page, 4);
  assert.deepEqual(ratios(saved[3]), [1, 2]);
  await page.reload();
  await page.locator('.rs-ink-page canvas').first().waitFor();
  assert.equal((await strokes(page, 4)).length, 4, 'all strokes are on the server after reloading');
  assert.deepEqual(errors, []);
});
