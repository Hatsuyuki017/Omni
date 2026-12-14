// Round 2, P2-01: the annotated PDF export places highlights, underlines and ink where they
// were drawn on rotated pages, cropped pages, pages whose box does not start at 0,0 and pages
// with /UserUnit. The exported file is opened again with PDF.js: annotation coordinates are
// compared with an independent mapping, and the rendered page is checked pixel by pixel.
// Before the fix a /Rotate 90 page (612 x 792) exported a highlight drawn at (100,100) 100x20
// at the wrong place with width and height swapped.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, tab } = require('./fixture.cjs');

const password = 'pdf rotation password';
// Synthetic blank pages: [rotate, mediaBox, cropBox or null, userUnit or null]
const PAGES = [
  [0, [0, 0, 612, 792], null, null],
  [90, [0, 0, 612, 792], null, null],
  [180, [0, 0, 612, 792], null, null],
  [270, [0, 0, 612, 792], null, null],
  [90, [0, 0, 612, 792], [50, 60, 562, 732], null],
  [0, [100, 200, 712, 992], null, 2],
  [270, [-50, -40, 562, 752], [-20, -10, 540, 700], 1.5],
];

function makePdf() {
  const objects = [];
  const add = body => { objects.push(body); return objects.length; };
  const catalog = add(null), tree = add(null), kids = [];
  for (const [rotate, media, crop, unit] of PAGES) {
    const content = add('<< /Length 0 >>\nstream\n\nendstream');
    kids.push(add(`<< /Type /Page /Parent ${tree} 0 R /MediaBox [${media.join(' ')}]` + (crop ? ` /CropBox [${crop.join(' ')}]` : '') +
      ` /Rotate ${rotate}` + (unit ? ` /UserUnit ${unit}` : '') + ` /Resources << >> /Contents ${content} 0 R >>`));
  }
  objects[tree - 1] = `<< /Type /Pages /Kids [${kids.map(k => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`;
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${tree} 0 R >>`;
  let out = '%PDF-1.7\n';
  const offsets = [];
  objects.forEach((body, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` + offsets.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

// Where a point drawn at (dx, dy) on the page as shown (scale 1) lies in PDF user space,
// written out per rotation, without PDF.js.
function toPdf([rotate, media, crop, unit], dx, dy) {
  const box = crop ? [Math.max(media[0], crop[0]), Math.max(media[1], crop[1]), Math.min(media[2], crop[2]), Math.min(media[3], crop[3])] : media;
  const [x0, y0, x1, y1] = box, u = unit || 1;
  return { 0: [x0 + dx / u, y1 - dy / u], 90: [x0 + dy / u, y0 + dx / u],
    180: [x1 - dx / u, y0 + dy / u], 270: [x1 - dy / u, y1 - dx / u] }[rotate];
}

const close = (actual, expected, what) => {
  assert.equal(actual.length, expected.length, what);
  actual.forEach((v, i) => assert.ok(Math.abs(v - expected[i]) < 0.05, `${what}: ${JSON.stringify(actual)} != ${JSON.stringify(expected)}`));
};
const bounds = points => {
  const xs = points.filter((_, i) => i % 2 === 0), ys = points.filter((_, i) => i % 2 === 1);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};

test('annotated PDF export keeps marks in place on rotated, cropped, offset and UserUnit pages', { timeout: 120000 }, async t => {
  const { page, errors } = await fixture(t, false);
  await tab(page, 'account');
  for (const [k, v] of Object.entries({ password, confirm: password })) await page.locator('#password [name=' + k + ']').fill(v);
  await page.locator('#password [type=submit]').click();
  await page.waitForURL(/overview/);
  await tab(page, 'research');
  const HL = [100, 100, 100, 20], UL = [100, 200, 80, 10], INK = [[100, 300], [160, 330]];
  const result = await page.evaluate(async ([b64, count, HL, UL, INK]) => {
    const { annotatedPdf } = await import(new URL('research/ink.js', location.href).href);
    const { open } = await import(new URL('research/pdf.js', location.href).href);
    const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const ink = {}, marks = [];
    for (let n = 1; n <= count; n++) {
      ink[n] = [{ tool: 'pen', color: '#1e40ff', width: 2, points: INK.map(([x, y]) => [x, y, 0.5]) }];
      marks.push({ page: n, type: 'highlight', color: '#ffeb3b', rects: [HL] }, { page: n, type: 'underline', color: '#e53935', rects: [UL] });
    }
    const exported = await annotatedPdf(bytes, { ink, marks });
    const doc = await open(exported).promise;
    const pages = [];
    for (let n = 1; n <= count; n++) {
      const p = await doc.getPage(n);
      const viewport = p.getViewport({ scale: 1 });
      const list = await p.getAnnotations();
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      await p.render({ canvas, canvasContext: ctx, viewport }).promise;
      const pixel = (x, y) => [...ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data];
      pages.push({ size: [viewport.width, viewport.height],
        highlight: list.filter(a => a.subtype === 'Highlight').map(a => [...a.quadPoints]),
        ink: list.filter(a => a.subtype === 'Ink').map(a => a.inkLists.map(l => [...l])),
        inHighlight: pixel(HL[0] + HL[2] / 2, HL[1] + HL[3] / 2),
        mirrored: pixel(viewport.width - HL[0] - HL[2] / 2, viewport.height - HL[1] - HL[3] / 2),
        onInk: pixel((INK[0][0] + INK[1][0]) / 2, (INK[0][1] + INK[1][1]) / 2),
        onUnderline: pixel(UL[0] + UL[2] / 2, UL[1] + UL[3]) });
    }
    return pages;
  }, [makePdf().toString('base64'), PAGES.length, HL, UL, INK]);

  result.forEach((got, i) => {
    const spec = PAGES[i], what = `page ${i + 1} (rotate ${spec[0]}${spec[2] ? ', crop' : ''}${spec[3] ? ', UserUnit ' + spec[3] : ''})`;
    const P = (x, y) => toPdf(spec, x, y);
    const [x, y, w, h] = HL;
    // One highlight quad: the four corners of the rectangle as drawn.
    assert.equal(got.highlight.length, 1, what);
    close(bounds(got.highlight[0]), bounds([...P(x, y), ...P(x + w, y), ...P(x, y + h), ...P(x + w, y + h)]), what + ' highlight');
    // Ink: the stroke and the underline.
    const lines = got.ink.map(lists => lists[0]);
    assert.equal(lines.length, 2, what);
    const stroke = lines.find(l => Math.abs(l[0] - P(...INK[0])[0]) < 0.05 && Math.abs(l[1] - P(...INK[0])[1]) < 0.05);
    assert.ok(stroke, `${what}: ink starts at ${JSON.stringify(P(...INK[0]))}, got ${JSON.stringify(lines.map(l => l.slice(0, 2)))}`);
    close(stroke.slice(-2), P(...INK[1]), what + ' ink end');
    const underline = lines.find(l => l !== stroke);
    close(underline.slice(0, 2), P(UL[0], UL[1] + UL[3]), what + ' underline start');
    close(underline.slice(-2), P(UL[0] + UL[2], UL[1] + UL[3]), what + ' underline end');
    // Rendered: the highlight colours the place it was drawn, not the mirrored place.
    const tinted = ([r, g, b]) => r > 200 && g > 200 && b < 200;
    assert.ok(tinted(got.inHighlight), what + ' highlight is drawn where it was made: ' + got.inHighlight);
    assert.deepEqual(got.mirrored.slice(0, 3), [255, 255, 255], what + ' nothing at the mirrored place');
    assert.ok(got.onInk[2] > got.onInk[0] + 40, what + ' blue ink on its line: ' + got.onInk);
  });
  assert.deepEqual(errors, []);
});
