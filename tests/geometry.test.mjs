// Regression guard for the geometry that real drawings exercise: scaled and
// rotated inserts, a nested block, an OCS-mirrored polyline and the old-style
// POLYLINE header. Every case here was a real defect found against a client
// drawing; the fixture is synthetic so the client file stays out of the repo.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadFromBytes } from '../js/dxf.js';
import { buildScene, coreExtents } from '../js/scene.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = path.join(here, 'fixtures', 'synthetic-geometry.dxf');

let passed = 0;
const check = (name, fn) => {
  fn();
  passed += 1;
  console.log(`  PASS: ${name}`);
};

const doc = loadFromBytes(new Uint8Array(fs.readFileSync(fixture)), undefined, {}).doc;
const prims = buildScene(doc, { theme: 'mono', blockSymbolWorld: 1 });
const points = prims.filter((p) => p.pts).flatMap((p) => p.pts);
const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;
const hasPoint = (x, y, tol = 1e-6) => points.some((p) => near(p.x, x, tol) && near(p.y, y, tol));

check('the fixture parses as a drawing with 87 entities: the symbol cases, one far block and the plan grid', () => {
  assert.equal(doc.entities.length, 87);
});

check('a scaled insert places its block at the right size', () => {
  assert.ok(hasPoint(100, 0), 'insert origin');
  assert.ok(hasPoint(120, 0), 'line end scaled by two');
});

check('a rotated insert turns its block', () => {
  assert.ok(hasPoint(200, 0), 'insert origin');
  assert.ok(hasPoint(200, 10), 'line end rotated ninety degrees');
});

check('a nested insert composes both transforms', () => {
  assert.ok(hasPoint(300, 5), 'nested block origin');
  assert.ok(hasPoint(305, 5), 'nested line end, scaled by half');
});

check('an OCS polyline with a -Z extrusion is mirrored into world space', () => {
  assert.ok(hasPoint(50, 0), 'mirrored first vertex');
  assert.ok(hasPoint(60, 10), 'mirrored last vertex');
  assert.ok(!hasPoint(-50, 0), 'the raw OCS coordinate must not survive');
});

check('an old-style POLYLINE ignores the header dummy point', () => {
  const poly = doc.entities.filter((e) => e.type === 'polyline').find((e) => e.vertices.some((v) => v.y === 40));
  assert.equal(poly.vertices.length, 2, 'two VERTEX records, no header point');
  assert.ok(near(poly.vertices[0].x, 0) && near(poly.vertices[0].y, 40));
  assert.ok(hasPoint(30, 40));
});

check('a hatch boundary keeps its fill inside its own loop', () => {
  const hatch = doc.entities.find((e) => e.type === 'hatch');
  assert.ok(hatch, 'the fixture has a hatch');
  assert.ok(hatch.hatchPaths.length >= 1, 'its path survived');
  for (const path of hatch.hatchPaths) {
    for (const q of path.pts) {
      assert.ok(q.x <= 11 && q.y <= 11, `fill point escaped the loop: ${q.x},${q.y}`);
    }
  }
});

check('a dense block far away does not decide the fit', () => {
  const all = buildScene(doc, { theme: 'mono', blockSymbolWorld: 1 });
  const box = coreExtents(all.map((p) => p.bbox), doc.extents(true));
  // The drawing lives in 0..310 by 0..41; the far copies reach millions.
  assert.ok(box.isValid(), 'a fit box came back');
  assert.ok(box.maxX - box.minX < 1000, `fit width too wide: ${Math.round(box.maxX - box.minX)}`);
  assert.ok(box.minX > -100 && box.maxX < 400, `fit box off the drawing: ${Math.round(box.minX)}..${Math.round(box.maxX)}`);
});

check('nothing is drawn outside the fixture bounds, the far block aside', () => {
  const farIds = new Set(doc.entities.filter((e) => e.blockName === 'FAR').map((e) => e.id));
  const near = prims.filter((p) => !farIds.has(p.id)).flatMap((p) => p.pts || []);
  for (const p of near) {
    assert.ok(p.x >= -1 && p.x <= 310, `x out of bounds: ${p.x}`);
    assert.ok(p.y >= -1 && p.y <= 260, `y out of bounds: ${p.y}`);
  }
});

console.log(`\nALL ${passed} GEOMETRY CHECKS PASSED.`);
