// Writes tests/fixtures/synthetic-geometry.dxf.
//
// Synthetic on purpose: no client drawing ever goes in this repo. The fixture
// exists so a regression in insert transforms, OCS mirroring or the old-style
// POLYLINE header is caught here instead of on someone's phone.
//
//   node tests/make-geometry-fixture.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = [];
const p = (code, value) => out.push(String(code), String(value));

p(0, 'SECTION'); p(2, 'HEADER');
p(9, '$INSUNITS'); p(70, 4);
p(0, 'ENDSEC');

p(0, 'SECTION'); p(2, 'TABLES');
p(0, 'TABLE'); p(2, 'LAYER'); p(70, 1);
p(0, 'LAYER'); p(2, '0'); p(70, 0); p(62, 7); p(6, 'CONTINUOUS');
p(0, 'ENDTAB');
p(0, 'ENDSEC');

p(0, 'SECTION'); p(2, 'BLOCKS');

// UNIT: a line from the origin along +X.
p(0, 'BLOCK'); p(8, '0'); p(2, 'UNIT'); p(70, 0); p(10, 0); p(20, 0); p(30, 0);
p(0, 'LINE'); p(8, '0'); p(10, 0); p(20, 0); p(11, 10); p(21, 0);
p(0, 'ENDBLK');

// NEST: one insert of UNIT, scaled to half, sitting five units up.
p(0, 'BLOCK'); p(8, '0'); p(2, 'NEST'); p(70, 0); p(10, 0); p(20, 0); p(30, 0);
p(0, 'INSERT'); p(8, '0'); p(2, 'UNIT'); p(10, 0); p(20, 5); p(41, 0.5); p(42, 0.5); p(50, 0);
p(0, 'ENDBLK');

p(0, 'ENDSEC');

p(0, 'SECTION'); p(2, 'ENTITIES');

// Scaled insert: line (100,0)-(120,0).
p(0, 'INSERT'); p(8, '0'); p(2, 'UNIT'); p(10, 100); p(20, 0); p(41, 2); p(42, 2); p(50, 0);
// Rotated insert: line (200,0)-(200,10).
p(0, 'INSERT'); p(8, '0'); p(2, 'UNIT'); p(10, 200); p(20, 0); p(41, 1); p(42, 1); p(50, 90);
// Nested insert: line (300,5)-(305,5).
p(0, 'INSERT'); p(8, '0'); p(2, 'NEST'); p(10, 300); p(20, 0); p(41, 1); p(42, 1); p(50, 0);

// OCS polyline: extrusion -Z mirrors X, so these vertices land at x +50..+60.
p(0, 'LWPOLYLINE'); p(8, '0'); p(90, 3); p(70, 0);
p(10, -50); p(20, 0);
p(10, -60); p(20, 0);
p(10, -60); p(20, 10);
p(210, 0); p(220, 0); p(230, -1);

// Old-style POLYLINE: the header's 10/20 is a dummy point, the real vertices
// follow as VERTEX records.
p(0, 'POLYLINE'); p(8, '0'); p(66, 1); p(10, 0); p(20, 0); p(30, 0); p(70, 0);
p(0, 'VERTEX'); p(8, '0'); p(10, 0); p(20, 40); p(30, 0);
p(0, 'VERTEX'); p(8, '0'); p(10, 30); p(20, 40); p(30, 0);
p(0, 'SEQEND'); p(8, '0');

// HATCH whose boundary keeps one point far outside its own core, the shape of
// the defect found on the client drawing: the fill must stay inside the loop.
p(0, 'HATCH'); p(8, '0'); p(10, 0); p(20, 0); p(30, 0);
p(210, 0); p(220, 0); p(230, 1);
p(2, 'SOLID'); p(70, 1); p(71, 0);
p(91, 1);
p(92, 2); p(72, 0); p(73, 1); p(93, 5);
p(10, 0); p(20, 0);
p(10, 10); p(20, 0);
p(10, 10); p(20, 10);
p(10, 0); p(20, 10);
p(10, 5000); p(20, 5000);
p(97, 0); p(75, 0); p(76, 1); p(98, 0);

p(0, 'ENDSEC');
p(0, 'EOF');

const file = path.join(here, 'fixtures', 'synthetic-geometry.dxf');
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, `${out.join('\n')}\n`);
console.log('wrote', file, out.length / 2, 'pairs');
