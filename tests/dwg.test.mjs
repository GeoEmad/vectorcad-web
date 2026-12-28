// Real binary DWG files through the vendored LibreDWG WebAssembly reader.
// Fixtures are AutoCAD-written drawings from the LibreDWG project's test data
// (GPL-3.0), one per format family: R2000, R2004, R2013, R2018.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadFromText } from '../js/dxf.js';
import { countBlocks, totalCount } from '../js/blocks.js';
import { EntityType } from '../js/entities.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const vendor = path.join(here, '..', 'vendor', 'libredwg');

const mod = await import(path.join(vendor, 'dist', 'libredwg-web.js'));
const instance = await mod.createModule({
  locateFile: (file) => path.join(vendor, 'wasm', file),
  print: () => {},
  printErr: () => {},
});
const lib = mod.LibreDwg.createByWasmInstance(instance);

function convert(file) {
  const bytes = new Uint8Array(fs.readFileSync(file));
  const sig = String.fromCharCode(...bytes.slice(0, 6));
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const ptr = lib.dwg_read_data(ab, mod.Dwg_File_Type.DWG);
  if (!ptr) return { sig, failed: true };
  const dxf = lib.dwg_write_dxf(ab);
  lib.dwg_free(ptr);
  return { sig, failed: false, dxf: dxf ? new TextDecoder('utf-8').decode(dxf) : null };
}

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log(`  PASS: ${name}`); };

console.log('[VectorCAD web — DWG reader suite]');

const fixtures = [
  ['r2000.dwg', 'AC1015'],
  ['r2004.dwg', 'AC1018'],
  ['r2013.dwg', 'AC1027'],
  ['r2018.dwg', 'AC1032'],
];

const results = [];
for (const [file, expectedSig] of fixtures) {
  const full = path.join(here, 'fixtures', file);
  const out = convert(full);
  results.push({ file, ...out });
  check(`${file} (${expectedSig}) converts to DXF`, () => {
    assert.equal(out.sig, expectedSig);
    assert.equal(out.failed, false);
    assert.ok(out.dxf && out.dxf.length > 1000, 'dxf output present');
  });
}

const docs = results.map((r) => {
  const res = loadFromText(r.dxf, r.file);
  return { file: r.file, doc: res.doc };
});

check('Every version yields the same drawing model', () => {
  const sig = docs.map(({ doc }) => [
    doc.entities.length,
    doc.layers.size,
    doc.blocks.size,
    totalCount(countBlocks(doc)),
  ].join('/'));
  assert.equal(new Set(sig).size, 1, `versions disagree: ${sig.join(' | ')}`);
  const [ents, layers, blocks, counted] = sig[0].split('/').map(Number);
  assert.ok(ents >= 50, `entities ${ents}`);
  assert.equal(layers, 5);
  assert.equal(blocks, 16);
  assert.equal(counted, 10);
});

check('Annotations that matter are parsed, not skipped', () => {
  const doc = docs[3].doc;
  const types = new Set(doc.entities.map((e) => e.type));
  for (const t of [EntityType.Line, EntityType.Polyline, EntityType.Arc, EntityType.Text,
    EntityType.BlockReference, EntityType.Dimension, EntityType.Hatch, EntityType.Ellipse, EntityType.Spline]) {
    assert.ok(types.has(t), `missing ${t}`);
  }
  for (const t of ['HATCH', 'DIMENSION', 'SPLINE', 'ELLIPSE', 'SOLID', 'LWPOLYLINE']) {
    assert.ok(!doc.skippedTypes.has(t), `${t} was skipped`);
  }
});

check('Dimension entities resolve to their anonymous block geometry', () => {
  const doc = docs[3].doc;
  const dims = doc.entities.filter((e) => e.type === EntityType.Dimension);
  assert.ok(dims.length >= 5, `dims ${dims.length}`);
  const withGeom = dims.filter((d) => d.blockName && doc.blocks.get(d.blockName) && doc.blocks.get(d.blockName).entities.length);
  assert.ok(withGeom.length >= 5, 'dimension blocks carry geometry');
});

check('Hatch boundaries and solid fills survive', () => {
  const doc = docs[3].doc;
  const hatches = doc.entities.filter((e) => e.type === EntityType.Hatch);
  assert.ok(hatches.length >= 1);
  assert.ok(hatches.some((h) => h.hatchPaths.length && h.hatchPaths[0].pts.length >= 3));
});

check('Extents are real numbers, not a blank drawing', () => {
  const doc = docs[3].doc;
  const bb = doc.extents(true);
  assert.ok(bb.isValid());
  assert.ok(bb.width > 100 && bb.height > 100, `${bb.width} x ${bb.height}`);
  assert.equal(doc.units, 4);
});

check('Corrupt input yields no DXF (so the app reports an error, never a blank sheet)', () => {
  const good = fs.readFileSync(path.join(here, 'fixtures', 'r2018.dwg'));
  for (const slice of [good.subarray(0, 4096), Buffer.from('AC1032' + 'x'.repeat(5000))]) {
    const ab = slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength);
    const ptr = lib.dwg_read_data(ab, mod.Dwg_File_Type.DWG);
    let dxf = null;
    if (ptr) {
      dxf = lib.dwg_write_dxf(ab);
      lib.dwg_free(ptr);
    }
    assert.ok(!dxf || !dxf.length, 'expected no DXF for corrupt input');
  }
});

console.log(`ALL ${passed} DWG CHECKS PASSED.`);
