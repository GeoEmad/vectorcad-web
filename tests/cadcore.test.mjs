// Parity test: the same assertions as CADCore/tests/CADCoreTests.cpp, run against
// the browser port. Every number here comes from the original C++ test file.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadFromText, loadFromString, saveToString } from '../js/dxf.js';
import { countBlocks, toCSV, totalCount } from '../js/blocks.js';
import { measureContinuous, measureDistance, measureCircleOrArc } from '../js/measure.js';
import { BBox, polygonArea, polylineLength } from '../js/geometry.js';
import { Document, newEntity, DrawingUnits, unitsSuffix } from '../js/entities.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const samplePath = path.join(here, '..', 'samples', 'MEP_FloorPlan_Sample.dxf');
const approx = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;

let passed = 0;
const check = (name, fn) => {
  fn();
  passed++;
  console.log(`  PASS: ${name}`);
};

console.log('[VectorCAD web — CADCore parity suite]');

// 1. Load the sample engineering DXF
const { doc, success, entitiesLoaded } = loadFromText(fs.readFileSync(samplePath, 'utf8'), 'MEP_FloorPlan_Sample.dxf');
check('DXF load (13 entities, 5 layers, 4 blocks, mm)', () => {
  assert.equal(success, true);
  assert.equal(doc.units, DrawingUnits.Millimeters);
  assert.equal(doc.entities.length, 13);
  assert.ok(doc.layers.size >= 5);
  assert.equal(doc.blocks.size, 4);
  assert.equal(entitiesLoaded, 13);
});

// 2. Block counting: whole drawing, window, CSV
check('Block counting (Full=10, Window=5, CSV valid)', () => {
  const full = countBlocks(doc);
  assert.equal(full.length, 4);
  assert.equal(full[0].blockName, 'LGT');
  assert.equal(full[0].quantity, 4);
  assert.equal(full[1].blockName, 'SD');
  assert.equal(full[1].quantity, 3);
  assert.equal(full[2].blockName, 'EXIT');
  assert.equal(full[2].quantity, 2);
  assert.equal(full[3].blockName, 'CCTV');
  assert.equal(full[3].quantity, 1);
  assert.equal(totalCount(full), 10);

  const leftRoom = new BBox(0, 0, 6000, 8000);
  assert.equal(totalCount(countBlocks(doc, leftRoom)), 5);

  const csv = toCSV(full);
  assert.ok(csv.includes('LGT,Lighting Fixture,4'));
  assert.ok(csv.includes('TOTAL,All Counted Blocks,10'));
});

check('Hidden layers are excluded from the count', () => {
  const doc2 = loadFromText(fs.readFileSync(samplePath, 'utf8')).doc;
  doc2.layers.get('E-LITE').isOn = false;
  assert.equal(totalCount(countBlocks(doc2)), 6);
});

// 3. Continuous measurement and geometry accuracy
check('Continuous MEASUREGEOM and area/perimeter', () => {
  const pathPts = [{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 4000 }, { x: 0, y: 4000 }];
  const cont = measureContinuous(pathPts, doc.units);
  assert.equal(cont.segments.length, 3);
  assert.ok(approx(cont.segments[0].length, 3000));
  assert.ok(approx(cont.segments[1].length, 4000));
  assert.ok(approx(cont.totalLength, 10000));
  assert.ok(approx(cont.closedArea, 12000000));
  assert.ok(approx(cont.closedPerimeter, 14000));
});

check('Distance, angle and circle measurement', () => {
  const d = measureDistance({ x: 0, y: 0 }, { x: 3000, y: 4000 }, doc.units);
  assert.ok(approx(d.distance, 5000));
  assert.ok(approx(d.dx, 3000));
  assert.ok(approx(d.dy, 4000));
  assert.ok(approx(d.angleDeg, 53.13010235415598));

  const circle = newEntity('circle');
  circle.radius = 1000;
  const cm = measureCircleOrArc(circle, doc.units);
  assert.ok(approx(cm.diameter, 2000));
  assert.ok(approx(cm.circumference, 2 * Math.PI * 1000));
  assert.ok(approx(cm.area, Math.PI * 1e6));

  const arc = newEntity('arc');
  arc.radius = 1000;
  arc.startAngleDeg = 0;
  arc.endAngleDeg = 90;
  assert.ok(approx(measureCircleOrArc(arc, doc.units).arcLength, (Math.PI * 1000) / 2));
});

// 4. DXF round trip (same as the C++ test: add a LINE, save, re-load)
check('DXF round-trip save and re-load (14 entities preserved)', () => {
  const doc3 = loadFromText(fs.readFileSync(samplePath, 'utf8')).doc;
  const line = newEntity('line');
  line.start = { x: 0, y: 0 };
  line.end = { x: 1000, y: 1000 };
  doc3.addEntity(line);
  assert.equal(doc3.entities.length, 14);

  const text = saveToString(doc3);
  const reloaded = loadFromString(text).doc;
  assert.equal(reloaded.entities.length, 14);
  assert.equal(reloaded.units, DrawingUnits.Millimeters);
  assert.equal(reloaded.layers.size, doc3.layers.size);
  assert.equal(reloaded.blocks.size, 4);
});

// 5. Layer table and units survive a round trip
check('Layer state survives a round trip', () => {
  const doc4 = loadFromText(fs.readFileSync(samplePath, 'utf8')).doc;
  doc4.layers.get('FA-DET').isOn = false;
  doc4.layers.get('SEC-CCTV').isFrozen = true;
  const reloaded = loadFromString(saveToString(doc4)).doc;
  assert.equal(reloaded.layers.get('FA-DET').isOn, false);
  assert.equal(reloaded.layers.get('SEC-CCTV').isFrozen, true);
  assert.equal(unitsSuffix(reloaded.units), 'mm');
});

// 6. Geometry helpers used by the UI
check('Geometry helpers (polygon area, polyline length)', () => {
  const square = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
  assert.equal(polygonArea(square), 100);
  assert.equal(polylineLength(square, true), 40);
  assert.equal(polylineLength(square, false), 30);
});

// 7. A binary DWG is not silently accepted as DXF
check('Binary DWG content is rejected as DXF', () => {
  const fake = 'AC1027' + '\u0000'.repeat(64);
  const res = loadFromString(fake);
  assert.equal(res.success, false);
});

console.log(`ALL ${passed} CHECKS PASSED.`);
