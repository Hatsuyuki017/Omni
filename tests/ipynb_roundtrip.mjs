// Import and export a .ipynb with Omni's own notebook code, without a browser:
//   node tests/ipynb_roundtrip.mjs IN.ipynb OUT.ipynb
// Used by tests/test_ipynb_roundtrip.py. The export carries the same metadata.omni
// fields the notebook view adds.
import { readFileSync, writeFileSync } from 'node:fs';

globalThis.window = globalThis.window || {};
const { parseNotebook, serializeNotebook } = await import('../public/research/notebook.js');
const [input, output] = process.argv.slice(2);
// Stored the way the server stores it (JSON), then read back before exporting.
const stored = JSON.parse(JSON.stringify(parseNotebook(readFileSync(input, 'utf8'))));
writeFileSync(output, serializeNotebook(stored, { id: 'not-r0undtrip', links: [], data: [], environment: { runtime: 'Pyodide' } }));
