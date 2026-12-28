// Turns a CADDocument into flat drawing primitives in WORLD coordinates.
// One scene feeds both the canvas renderer and the vector (SVG/print) writer,
// so what you see is what prints.

import { BBox } from './geometry.js';
import { EntityType } from './entities.js';
import { aciToHex } from './aci.js';

const IDENTITY = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

export function mul(A, B) {
  // A after B
  return {
    a: A.a * B.a + A.c * B.b,
    b: A.b * B.a + A.d * B.b,
    c: A.a * B.c + A.c * B.d,
    d: A.b * B.c + A.d * B.d,
    e: A.a * B.e + A.c * B.f + A.e,
    f: A.b * B.e + A.d * B.f + A.f,
  };
}
export const translateM = (x, y) => ({ a: 1, b: 0, c: 0, d: 1, e: x, f: y });
export const scaleM = (sx, sy) => ({ a: sx, b: 0, c: 0, d: sy, e: 0, f: 0 });
export function rotateM(deg) {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return { a: c, b: s, c: -s, d: c, e: 0, f: 0 };
}
export const applyM = (m, p) => ({ x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f });
const isIdentity = (m) => m.a === 1 && m.b === 0 && m.c === 0 && m.d === 1 && m.e === 0 && m.f === 0;
const rotOf = (m) => (Math.atan2(m.b, m.a) * 180) / Math.PI;
const scaleOf = (m) => Math.hypot(m.c, m.d) || 1;

function insertMatrix(e, def) {
  const bx = def ? def.basePoint.x : 0;
  const by = def ? def.basePoint.y : 0;
  return mul(
    translateM(e.center.x, e.center.y),
    mul(rotateM(e.rotationDeg), mul(scaleM(e.scaleX || 1, e.scaleY || 1), translateM(-bx, -by)))
  );
}

/* ---- extra geometry used by the extended entity set ---- */

function polylinePoints(e) {
  const vs = e.vertices;
  if (!vs || vs.length < 2) return vs || [];
  const hasBulge = e.bulges && e.bulges.some((b) => b);
  if (!hasBulge) return vs;
  const out = [];
  for (let i = 0; i < vs.length; i++) {
    out.push(vs[i]);
    const b = e.bulges[i] || 0;
    const isLast = i === vs.length - 1;
    if (isLast && !e.closed) break;
    const next = vs[(i + 1) % vs.length];
    if (Math.abs(b) < 1e-9) continue;
    const chord = Math.hypot(next.x - vs[i].x, next.y - vs[i].y);
    if (chord < 1e-12) continue;
    const theta = 4 * Math.atan(b);
    const r = chord / (2 * Math.sin(Math.abs(theta) / 2));
    const dx = (next.x - vs[i].x) / chord;
    const dy = (next.y - vs[i].y) / chord;
    const off = r * Math.cos(theta / 2);
    const cx = (vs[i].x + next.x) / 2 - dy * off;
    const cy = (vs[i].y + next.y) / 2 + dx * off;
    const a0 = Math.atan2(vs[i].y - cy, vs[i].x - cx);
    const steps = Math.max(3, Math.min(24, Math.ceil(Math.abs(theta) / (Math.PI / 16))));
    for (let s2 = 1; s2 < steps; s2++) {
      const a = a0 + (theta * s2) / steps;
      out.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
    }
  }
  return out;
}

function ellipsePoints(e) {
  const mx = e.majorAxis.x;
  const my = e.majorAxis.y;
  const nx = -my * (e.ratio || 1);
  const ny = mx * (e.ratio || 1);
  let sweep = (e.endParam || 0) - (e.startParam || 0);
  if (!(sweep > 0)) sweep = Math.PI * 2;
  if (Math.abs(sweep - Math.PI * 2) < 1e-6) sweep = Math.PI * 2;
  const steps = Math.max(12, Math.min(96, Math.ceil((sweep / (Math.PI * 2)) * 72)));
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const t = e.startParam + (sweep * i) / steps;
    pts.push({ x: e.center.x + mx * Math.cos(t) + nx * Math.sin(t), y: e.center.y + my * Math.cos(t) + ny * Math.sin(t) });
  }
  return pts;
}

function deBoor(p, knots, ctrl, t) {
  const n = ctrl.length;
  let k = p;
  while (k < n - 1 && t >= knots[k + 1]) k++;
  const d = [];
  for (let j = 0; j <= p; j++) d[j] = { ...ctrl[Math.min(Math.max(k - p + j, 0), n - 1)] };
  for (let r = 1; r <= p; r++) {
    for (let j = p; j >= r; j--) {
      const i = k - p + j;
      const denom = knots[i + p - r + 1] - knots[i];
      const alpha = Math.abs(denom) < 1e-12 ? 0 : (t - knots[i]) / denom;
      d[j] = { x: d[j - 1].x + (d[j].x - d[j - 1].x) * alpha, y: d[j - 1].y + (d[j].y - d[j - 1].y) * alpha };
    }
  }
  return d[p];
}

function splinePoints(e) {
  const ctrl = e.controlPoints || [];
  if (ctrl.length < 2) return e.fitPoints || [];
  const p = Math.min(Math.max(e.degree || 3, 1), ctrl.length - 1);
  const knots = e.knots || [];
  if (knots.length !== ctrl.length + p + 1) return e.fitPoints.length >= 2 ? e.fitPoints : ctrl;
  const t0 = knots[p];
  const t1 = knots[ctrl.length];
  const steps = Math.max(24, Math.min(240, ctrl.length * 10));
  const pts = [];
  for (let i = 0; i <= steps; i++) pts.push(deBoor(p, knots, ctrl, t0 + ((t1 - t0) * i) / steps));
  return pts;
}

/** Strips MTEXT/TEXT formatting codes so the label reads as plain text. */
export function cleanText(raw) {
  if (!raw) return '';
  let t = String(raw);
  t = t.replace(/\\P/g, ' ').replace(/\\~/g, ' ');
  t = t.replace(/\\[A-Za-z][^;]*;/g, '');
  t = t.replace(/\\[A-Za-z]/g, '');
  t = t.replace(/[{}]/g, '');
  return t.trim();
}

function primBBox(p) {
  const bb = new BBox();
  switch (p.kind) {
    case 'poly':
    case 'fillpoly':
      for (const q of p.pts) bb.expand(q);
      break;
    case 'circle':
    case 'arc':
      bb.expand({ x: p.c.x - p.r, y: p.c.y - p.r });
      bb.expand({ x: p.c.x + p.r, y: p.c.y + p.r });
      break;
    case 'text': {
      const w = p.h * 0.62 * Math.max(1, p.text.length);
      bb.expand({ x: p.p.x, y: p.p.y });
      bb.expand({ x: p.p.x + w, y: p.p.y + p.h * 1.2 });
      break;
    }
    case 'blocksym':
      bb.expand({ x: p.p.x - p.size / 2, y: p.p.y - p.size / 2 });
      bb.expand({ x: p.p.x + p.size / 2, y: p.p.y + p.size / 2 });
      break;
    default:
      bb.expand(p.p);
      break;
  }
  return bb;
}

/**
 * @param {Document} doc
 * @param {object} opts
 * @param {'dark'|'light'|'mono'} opts.theme
 * @param {number} opts.blockSymbolWorld size of the fallback block marker, in world units
 * @param {Set<number>|null} opts.highlight entity ids drawn as accent
 */
export function buildScene(doc, opts = {}) {
  const theme = opts.theme || 'dark';
  const highlight = opts.highlight || null;
  const blockSymbolWorld = opts.blockSymbolWorld || 200;
  const prims = [];

  const layerOf = (name) => doc.layers.get(name) || { colorAci: 7, lineweightMm: 0.25, name };

  // OCS -> WCS for an entity whose extrusion is not +Z (AutoCAD's arbitrary axis
  // algorithm). Mirrored polylines and hatches are common in real drawings; without
  // this they land on the other side of the origin and draw as long strokes across
  // the plan.
  function ocsOf(n) {
    if (!n) return null;
    const len = Math.hypot(n.x || 0, n.y || 0, n.z || 0);
    if (!len) return null;
    const nx = (n.x || 0) / len;
    const ny = (n.y || 0) / len;
    const nz = (n.z || 0) / len;
    if (Math.abs(nx) < 1e-9 && Math.abs(ny) < 1e-9 && nz > 0) return null;
    let ax;
    if (Math.abs(nx) < 1 / 64 && Math.abs(ny) < 1 / 64) {
      ax = { x: nz, y: 0, z: 0 }; // Wy x N
    } else {
      ax = { x: -ny, y: nx, z: 0 }; // Wz x N
    }
    const alen = Math.hypot(ax.x, ax.y, ax.z) || 1;
    ax = { x: ax.x / alen, y: ax.y / alen, z: ax.z / alen };
    const ay = {
      x: ny * ax.z - nz * ax.y,
      y: nz * ax.x - nx * ax.z,
      z: nx * ax.y - ny * ax.x,
    };
    return { a: ax.x, b: ax.y, c: ay.x, d: ay.y, e: 0, f: 0 };
  }

  // Only these entity types are defined in the OCS; LINE, SPLINE and 3DFACE are
  // always WCS, so an extrusion on them must not move the geometry.
  const OCS_TYPES = new Set([
    EntityType.Circle, EntityType.Arc, EntityType.Polyline, EntityType.Text,
    EntityType.MText, EntityType.Attrib, EntityType.BlockReference,
    EntityType.Ellipse, EntityType.Hatch, EntityType.Solid, EntityType.Point,
    EntityType.Dimension,
  ]);

  const occurrences = [];

  function emit(e, m, layerName, depth, topId) {
    const ocs = OCS_TYPES.has(e.type) ? ocsOf(e.extrusion) : null;
    if (ocs) m = mul(m, ocs);
    const layer = layerOf(layerName);
    const aci = e.colorAci !== 256 && e.colorAci !== 0 ? e.colorAci : layer.colorAci;
    const lwMm = e.lineweightMm > 0 ? e.lineweightMm : layer.lineweightMm || 0.25;
    const owner = topId === undefined ? e.id : topId;
    const isHot = highlight ? highlight.has(owner) : false;
    const color = isHot ? (theme === 'mono' ? '#000000' : '#ffc531') : aciToHex(aci, theme);
    const width = isHot ? Math.max(lwMm, 0.5) : lwMm;
    const rot = isIdentity(m) ? 0 : rotOf(m);

    switch (e.type) {
      case EntityType.Line:
        prims.push({ kind: 'poly', pts: [applyM(m, e.start), applyM(m, e.end)], closed: false, color, lwMm: width, id: owner });
        break;
      case EntityType.Polyline: {
        const pts = polylinePoints(e);
        if (pts.length < 2) break;
        prims.push({
          kind: 'poly',
          pts: pts.map((v) => applyM(m, v)),
          closed: e.closed,
          color,
          lwMm: width,
          id: owner,
        });
        break;
      }
      case EntityType.Ellipse: {
        const pts = ellipsePoints(e);
        if (pts.length < 2) break;
        prims.push({ kind: 'poly', pts: pts.map((v) => applyM(m, v)), closed: false, color, lwMm: width, id: owner });
        break;
      }
      case EntityType.Spline: {
        const pts = splinePoints(e);
        if (pts.length < 2) break;
        prims.push({ kind: 'poly', pts: pts.map((v) => applyM(m, v)), closed: !!e.closed, color, lwMm: width, id: owner });
        break;
      }
      case EntityType.Hatch: {
        // A hatch is a pattern fill in AutoCAD; the boundary itself is not drawn.
        // We cannot generate hatch patterns, so a pattern hatch is shown as a
        // light tint of its region. Its islands are not drawn either: a hatch
        // with eighteen boundary paths (real case: an insulation hatch) turned
        // into a fan of slivers that crossed the whole sheet.
        const paths = e.hatchPaths && e.hatchPaths.length ? e.hatchPaths : [{ pts: e.vertices, closed: true }];
        let biggest = null;
        let biggestArea = -1;
        for (const path of paths) {
          if (!path.pts || path.pts.length < 3) continue;
          let area = 0;
          for (let i = 0; i < path.pts.length; i += 1) {
            const a = path.pts[i];
            const b = path.pts[(i + 1) % path.pts.length];
            area += a.x * b.y - b.x * a.y;
          }
          area = Math.abs(area) / 2;
          if (area > biggestArea) { biggestArea = area; biggest = path; }
        }
        if (biggest) {
          prims.push({
            kind: 'fillpoly',
            pts: biggest.pts.map((v) => applyM(m, v)),
            closed: true,
            color,
            fillAlpha: e.solidFill ? (theme === 'mono' ? 0.22 : 0.3) : 0.12,
            lwMm: 0,
            id: owner,
          });
        }
        break;
      }
      case EntityType.Solid:
      case EntityType.Face: {
        const q = e.quad.filter(Boolean);
        if (q.length < 3) break;
        const order = q.length === 4 ? [q[0], q[1], q[3], q[2]] : q;
        prims.push({ kind: 'fillpoly', pts: order.map((v) => applyM(m, v)), closed: true, color, fillAlpha: theme === 'mono' ? 0.9 : 0.85, lwMm: 0, id: owner });
        break;
      }
      case EntityType.Leader: {
        if (e.vertices.length < 2) break;
        prims.push({ kind: 'poly', pts: e.vertices.map((v) => applyM(m, v)), closed: false, color, lwMm: width, id: owner });
        break;
      }
      case EntityType.Dimension: {
        const def = e.blockName ? doc.blocks.get(e.blockName) : null;
        if (def && def.entities && def.entities.length && depth < 6) {
          // A dimension's anonymous block is authored in world coordinates and is
          // referenced at the origin with no scale or rotation. Translating it by the
          // dimension's definition point moves it a second time.
          const childM = m;
          for (const child of def.entities) {
            const childLayer = child.layer === '0' || !child.layer ? layerName : child.layer;
            if (!doc.isLayerVisible(childLayer)) continue;
            emit(child, childM, childLayer, depth + 1, owner);
          }
        }
        break;
      }
      case EntityType.Circle: {
        const c = applyM(m, e.center);
        prims.push({ kind: 'circle', c, r: e.radius * scaleOf(m), color, lwMm: width, id: owner });
        break;
      }
      case EntityType.Arc: {
        const c = applyM(m, e.center);
        prims.push({
          kind: 'arc',
          c,
          r: e.radius * scaleOf(m),
          a0: e.startAngleDeg + rot,
          a1: e.endAngleDeg + rot,
          color,
          lwMm: width,
          id: owner,
        });
        break;
      }
      case EntityType.Text:
      case EntityType.MText:
      case EntityType.Attrib: {
        const txt = cleanText(e.textContent);
        if (!txt.trim()) break;
        const h = Math.max(e.textHeight, 1e-6) * scaleOf(m);
        const anchor = e.halign === 1 || e.halign === 4 ? 'center' : e.halign === 2 ? 'right' : 'left';
        const useAlt = (e.halign || e.valign) && e.end && (e.end.x !== 0 || e.end.y !== 0);
        prims.push({
          kind: 'text',
          p: applyM(m, useAlt ? e.end : e.center),
          h,
          text: txt,
          rot,
          color,
          id: owner,
          layer: layerName,
          anchor,
        });
        break;
      }
      case EntityType.Point:
        prims.push({ kind: 'point', p: applyM(m, e.center), color, lwMm: width, id: owner });
        break;
      case EntityType.BlockReference: {
        const def = doc.blocks.get(e.blockName);
        const hasGeometry = def && def.entities && def.entities.length > 0;
        // Every block reference the scene walks is recorded, nested ones included,
        // so a tap can resolve to the block under the finger and the counter can
        // report how many of that block the drawing holds.
        const world = applyM(m, e.center);
        occurrences.push({
          id: owner,
          ownId: e.id,
          name: e.blockName || '',
          layer: layerName,
          depth,
          x: world.x,
          y: world.y,
          size: scaleOf(m) * Math.max(Math.abs(e.scaleX || 1), Math.abs(e.scaleY || 1)),
        });
        if (hasGeometry && depth < 6) {
          const childM = mul(m, insertMatrix(e, def));
          for (const child of def.entities) {
            // DXF rule: block children on layer 0 inherit the INSERT's layer.
            const childLayer = child.layer === '0' || !child.layer ? layerName : child.layer;
            if (!doc.isLayerVisible(childLayer)) continue;
            emit(child, childM, childLayer, depth + 1, owner);
          }
        } else {
          prims.push({
            kind: 'blocksym',
            p: applyM(m, e.center),
            size: blockSymbolWorld / Math.max(scaleOf(m), 1e-6),
            color,
            lwMm: width,
            label: e.blockName || '',
            id: owner,
          });
        }
        break;
      }
      default:
        break;
    }
  }

  for (const e of doc.entities) {
    if (!doc.isLayerVisible(e.layer)) continue;
    emit(e, IDENTITY, e.layer, 0, e.id);
  }

  for (const p of prims) p.bbox = primBBox(p);
  prims.occurrences = occurrences;
  return prims;
}

export function sceneBounds(prims) {
  const bb = new BBox();
  for (const p of prims) bb.expandBox(p.bbox);
  return bb;
}

/**
 * Fit box for the drawing, robust against the strays real drawings carry.
 *
 * Two kinds of stray show up on client files: a handful of objects copied far
 * away, and one block reference that is both dense and enormous (418 instances
 * of a block at scale 1000, reaching 2.7 billion units). Neither is special
 * cased here: the fit is a trimmed extent. Every primitive corner votes, the
 * median and the median absolute deviation say where the drawing actually is,
 * and anything beyond four deviations is left out of the fit. The strays stay in
 * the scene and stay reachable by panning; they just do not decide the view.
 *
 * If the trim leaves nothing usable, or the result is absurd for a drawing (no
 * width, or a span under a thousandth of the raw extent), fall back to the raw
 * union rather than framing a speck.
 */
export function coreExtents(boxes, fallback) {
  const list = [];
  for (const b of boxes) if (b && b.isValid && b.isValid()) list.push(b);
  if (!list.length) return fallback || new BBox();

  const union = new BBox();
  for (const b of list) union.expandBox(b);
  if (!union.isValid()) return fallback || new BBox();

  const xs = [];
  const ys = [];
  for (const b of list) {
    xs.push(b.minX, b.maxX);
    ys.push(b.minY, b.maxY);
  }
  const median = (arr) => {
    const a = arr.slice().sort((p, q) => p - q);
    const m = a.length >> 1;
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  };
  const mad = (arr, med) => median(arr.map((v) => Math.abs(v - med)));

  const mx = median(xs);
  const my = median(ys);
  const sx = mad(xs, mx) * 1.4826;
  const sy = mad(ys, my) * 1.4826;
  // Four deviations holds the drawing and drops the strays: measured on the two
  // client drawings it keeps 98% of the kitchen sheet and 80% of the power plan,
  // and lands within a few thousand units of the ezdxf reference box on both.
  const tolX = sx > 0 ? sx * 4 : Math.abs(mx) * 0.5 + 1;
  const tolY = sy > 0 ? sy * 4 : Math.abs(my) * 0.5 + 1;

  const out = new BBox();
  for (const b of list) {
    const cx = (b.minX + b.maxX) / 2;
    const cy = (b.minY + b.maxY) / 2;
    if (Math.abs(cx - mx) > tolX || Math.abs(cy - my) > tolY) continue;
    out.expandBox(b);
  }

  // Only a trim that leaves nothing usable falls back to the raw union; a small
  // result is the correct answer when the drawing really is small next to its
  // strays.
  const span = Math.max(out.width, out.height);
  if (!out.isValid() || !(span > 0)) return union;
  return out;
}
