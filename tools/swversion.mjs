// The offline cache name must change whenever a cached file changes, or a phone
// that already has the app keeps serving a mix of old and new files. Remembering
// to bump it by hand failed twice, so it is derived from the files themselves.
//
//   node tools/swversion.mjs           rewrite the VERSION in sw.js
//   node tools/swversion.mjs --check   exit 1 when they disagree (runs in npm test)

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const swPath = join(root, 'sw.js');
const sw = readFileSync(swPath, 'utf8');

const list = sw.match(/const CORE = \[([\s\S]*?)\];/);
if (!list) {
  console.error('sw.js: CORE list not found');
  process.exit(2);
}

const files = [...list[1].matchAll(/'([^']+)'/g)]
  .map((m) => m[1])
  .filter((p) => p !== './');

const hash = createHash('sha256');
for (const rel of files.sort()) {
  try {
    hash.update(rel);
    hash.update(readFileSync(join(root, rel)));
  } catch (err) {
    console.error(`sw.js: CORE names ${rel}, which cannot be read: ${err.message}`);
    process.exit(2);
  }
}
const wanted = `vectorcad-${hash.digest('hex').slice(0, 8)}`;
const found = (sw.match(/const VERSION = '([^']+)';/) || [])[1];

if (process.argv.includes('--check')) {
  if (found !== wanted) {
    console.error(`sw.js: VERSION is ${found}, the cached files hash to ${wanted}.`);
    console.error('Run: node tools/swversion.mjs');
    process.exit(1);
  }
  console.log(`sw.js: VERSION ${found} matches the cached files.`);
} else if (found === wanted) {
  console.log(`sw.js: VERSION already ${wanted}`);
} else {
  writeFileSync(swPath, sw.replace(/const VERSION = '[^']+';/, `const VERSION = '${wanted}';`));
  console.log(`sw.js: VERSION ${found} -> ${wanted}`);
}
