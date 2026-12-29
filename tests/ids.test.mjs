// Every element id the app wires up must exist in index.html. A removed button
// once took the language switch and the resize handling down with it, because
// the missing id threw while the module was still wiring itself up.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(root, 'index.html'), 'utf8');
const app = readFileSync(join(root, 'js/app.js'), 'utf8');

const inHtml = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
const wanted = new Set([...app.matchAll(/\$\('([^']+)'\)/g)].map((m) => m[1]));

const missing = [...wanted].filter((id) => !inHtml.has(id)).sort();
const checks = [];

checks.push(['index.html defines every id js/app.js looks up', missing.length === 0, missing.join(', ')]);

// The modules are wired up at the bottom of app.js; a throw before that line
// leaves later handlers unattached, so the click handlers must go through on().
const lateWiring = app.slice(app.indexOf('/* -------------------------------------------------------------------- misc */'));
const rawLate = [...lateWiring.matchAll(/\$\('([^']+)'\)\.addEventListener/g)].map((m) => m[1]);
checks.push(['handlers below the misc marker attach through on()', rawLate.length === 0, rawLate.join(', ')]);

let failed = 0;
for (const [name, ok, detail] of checks) {
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${ok || !detail ? '' : ` (${detail})`}`);
  if (!ok) failed++;
}
if (failed) process.exit(1);
