// DXF codec. Port of CADCore/src/DXFCodec.cpp, extended for real drawings.
//
// The group-code rules are the C++ codec's: same HEADER/TABLES/BLOCKS/ENTITIES
// handling, same field precedence, same defaults. What changed is the reader:
// it walks the file as bytes with a single cursor instead of splitting the text
// into millions of line strings and pair objects. A 12 MB DWG expands to a 94 MB
// DXF, and the naive reader needed >1 GB to parse it; this one stays flat.
//
// Extensions on top of the C++ entity set, each needed to open a real drawing
// without dropping its annotation: block bodies (the C++ codec kept only block
// headers), POLYLINE/VERTEX, ELLIPSE, SPLINE, HATCH, SOLID/TRACE/3DFACE,
// DIMENSION (drawn through its anonymous block), ATTRIB, LEADER and LWPOLYLINE
// bulges. Anything still unsupported is counted in doc.skippedTypes.

import { newEntity, newLayer, newBlockDefinition, EntityType, DrawingUnits, Document } from './entities.js';
import { arcSweepDeg } from './geometry.js';

const LF = 10;
const CR = 13;

const TYPE_MAP = {
  LINE: EntityType.Line,
  LWPOLYLINE: EntityType.Polyline,
  POLYLINE: EntityType.Polyline,
  CIRCLE: EntityType.Circle,
  ARC: EntityType.Arc,
  TEXT: EntityType.Text,
  MTEXT: EntityType.MText,
  INSERT: EntityType.BlockReference,
  POINT: EntityType.Point,
  ELLIPSE: EntityType.Ellipse,
  SPLINE: EntityType.Spline,
  HATCH: EntityType.Hatch,
  SOLID: EntityType.Solid,
  TRACE: EntityType.Solid,
  '3DFACE': EntityType.Face,
  DIMENSION: EntityType.Dimension,
  ATTRIB: EntityType.Attrib,
  LEADER: EntityType.Leader,
};

/* ------------------------------------------------------------ byte cursor */

const utf8 = new TextDecoder('utf-8');
const cp1252 = new TextDecoder('windows-1252');

function decodeRange(bytes, start, end) {
  while (start < end && (bytes[start] === 32 || bytes[start] === 9)) start++;
  while (end > start && (bytes[end - 1] === 32 || bytes[end - 1] === 9)) end--;
  if (end <= start) return '';
  let ascii = true;
  for (let i = start; i < end; i++) {
    if (bytes[i] > 127) { ascii = false; break; }
  }
  if (ascii) {
    let s = '';
    for (let i = start; i < end; i++) s += String.fromCharCode(bytes[i]);
    return s;
  }
  const slice = bytes.subarray(start, end);
  const out = utf8.decode(slice);
  return out.includes('\uFFFD') ? cp1252.decode(slice) : out;
}

/** Fast path for the numeric values that make up most of a DXF. */
function numRange(bytes, start, end, fallback = 0) {
  let i = start;
  while (i < end && (bytes[i] === 32 || bytes[i] === 9)) i++;
  let neg = false;
  if (i < end && (bytes[i] === 45 || bytes[i] === 43)) { neg = bytes[i] === 45; i++; }
  let value = 0;
  let digits = 0;
  while (i < end) {
    const c = bytes[i];
    if (c >= 48 && c <= 57) { value = value * 10 + (c - 48); digits++; i++; }
    else break;
  }
  if (digits === 0) return fallback;
  if (i < end && bytes[i] === 46) {
    i++;
    let scale = 0.1;
    while (i < end) {
      const c = bytes[i];
      if (c >= 48 && c <= 57) { value += (c - 48) * scale; scale *= 0.1; i++; digits++; }
      else break;
    }
  }
  if (i < end && (bytes[i] === 101 || bytes[i] === 69)) {
    const n = Number.parseFloat(decodeRange(bytes, start, end));
    return Number.isFinite(n) ? n : fallback;
  }
  return neg ? -value : value;
}

class DxfReader {
  constructor(bytes) {
    this.b = bytes;
    this.i = 0;
    this.n = bytes.length;
    this.code = 0;
    this.vs = 0;
    this.ve = 0;
    this.pending = false;
  }

  /** Reads the next (code, value) pair. Returns false at end of file. */
  next() {
    if (this.pending) { this.pending = false; return true; }
    const b = this.b;
    const n = this.n;
    while (this.i < n) {
      const start = this.i;
      let j = start;
      while (j < n && b[j] !== LF) j++;
      let end = j;
      if (end > start && b[end - 1] === CR) end--;
      this.i = j < n ? j + 1 : n;

      let k = start;
      while (k < end && (b[k] === 32 || b[k] === 9)) k++;
      let neg = false;
      if (k < end && b[k] === 45) { neg = true; k++; }
      let code = 0;
      let any = false;
      for (; k < end; k++) {
        const c = b[k];
        if (c >= 48 && c <= 57) { code = code * 10 + (c - 48); any = true; }
        else break;
      }
      if (!any) {
        let j2 = this.i;
        while (j2 < n && b[j2] !== LF) j2++;
        this.i = j2 < n ? j2 + 1 : n;
        continue;
      }
      const vs = this.i;
      let j3 = vs;
      while (j3 < n && b[j3] !== LF) j3++;
      let ve = j3;
      if (ve > vs && b[ve - 1] === CR) ve--;
      this.i = j3 < n ? j3 + 1 : n;

      this.code = neg ? -code : code;
      this.vs = vs;
      this.ve = ve;
      return true;
    }
    return false;
  }

  pushBack() { this.pending = true; }
  value() { return decodeRange(this.b, this.vs, this.ve); }
  num(fallback = 0) { return numRange(this.b, this.vs, this.ve, fallback); }
  int(fallback = 0) { return Math.trunc(numRange(this.b, this.vs, this.ve, fallback)); }
}

/* ---------------------------------------------------------------- helpers */

function tessellateArc(cx, cy, r, a0deg, a1deg, ccw = true, maxSeg = 24) {
  const sweep = ccw ? arcSweepDeg(a0deg, a1deg) : -arcSweepDeg(a1deg, a0deg);
  const steps = Math.max(2, Math.min(maxSeg, Math.ceil(Math.abs(sweep) / 12)));
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const a = ((a0deg + (sweep * i) / steps) * Math.PI) / 180;
    pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
  }
  return pts;
}

function tessellateEllipse(cx, cy, major, ratio, t0, t1, maxSeg = 48) {
  const mx = major.x;
  const my = major.y;
  const nx = -my * ratio;
  const ny = mx * ratio;
  let sweep = t1 - t0;
  if (sweep <= 0) sweep += Math.PI * 2;
  const steps = Math.max(4, Math.min(maxSeg, Math.ceil((sweep / (Math.PI * 2)) * 64)));
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const t = t0 + (sweep * i) / steps;
    pts.push({ x: cx + mx * Math.cos(t) + nx * Math.sin(t), y: cy + my * Math.cos(t) + ny * Math.sin(t) });
  }
  return pts;
}

/* --------------------------------------------------------------- entities */

function parseHatch(rec, e) {
  const paths = [];
  let path = null;
  let mode = null;
  let edge = null;
  let px = null;

  const pushPoint = (p) => {
    if (!path) return;
    const last = path.pts[path.pts.length - 1];
    if (!last || Math.abs(last.x - p.x) > 1e-9 || Math.abs(last.y - p.y) > 1e-9) path.pts.push(p);
  };

  const flushEdge = () => {
    if (!edge) return;
    if (edge.type === 1 && edge.p1 && edge.p2) {
      pushPoint(edge.p1);
      pushPoint(edge.p2);
    } else if (edge.type === 2 && edge.c && edge.r) {
      for (const p of tessellateArc(edge.c.x, edge.c.y, edge.r, edge.a0 || 0, edge.a1 === undefined ? 360 : edge.a1, edge.ccw !== false)) pushPoint(p);
    } else if (edge.type === 3 && edge.c && edge.major) {
      for (const p of tessellateEllipse(edge.c.x, edge.c.y, edge.major, edge.ratio || 1, edge.t0 || 0, edge.t1 === undefined ? Math.PI * 2 : edge.t1)) pushPoint(p);
    } else if (edge.type === 4) {
      // A spline boundary edge needs a real spline evaluation; drawing its raw
      // control points puts points far outside the boundary. Skipping the edge
      // leaves the rest of the loop intact, which is the honest approximation.
    }
    edge = null;
  };

  for (const pair of rec) {
    const c = pair.code;
    if (c === 70) { e.solidFill = pair.int() === 1; continue; }
    if (c === 91) continue;
    if (c === 92) {
      flushEdge();
      path = { pts: [], closed: true };
      paths.push(path);
      mode = (pair.int() & 2) !== 0 ? 'poly' : 'edge';
      px = null;
      continue;
    }
    if (!path) continue;

    if (mode === 'poly') {
      if (c === 73) { path.closed = pair.int() !== 0; continue; }
      if (c === 10) { px = pair.num(); continue; }
      if (c === 20) {
        if (px !== null) { path.pts.push({ x: px, y: pair.num() }); px = null; }
        continue;
      }
      continue;
    }

    if (c === 72) {
      flushEdge();
      edge = { type: pair.int(), ctrl: [] };
      continue;
    }
    if (!edge) continue;
    // 10/20 is the start point of a line edge, the centre of an arc or ellipse
    // edge, and a control point of a spline edge; 11/21 is the end point of a
    // line edge or the major axis endpoint of an ellipse edge.
    if (c === 10) { edge.x1 = pair.num(); continue; }
    if (c === 20) {
      if (edge.x1 === undefined) continue;
      const y = pair.num();
      if (edge.type === 4) edge.ctrl.push({ x: edge.x1, y });
      else if (edge.type === 2 || edge.type === 3) edge.c = { x: edge.x1, y };
      else edge.p1 = { x: edge.x1, y };
      edge.x1 = undefined;
      continue;
    }
    if (c === 11) { edge.x2 = pair.num(); continue; }
    if (c === 21) {
      if (edge.x2 === undefined) continue;
      const y = pair.num();
      if (edge.type === 3) edge.major = { x: edge.x2, y };
      else edge.p2 = { x: edge.x2, y };
      edge.x2 = undefined;
      continue;
    }
    if (c === 40) {
      if (edge.type === 2) edge.r = pair.num();
      else if (edge.type === 3) edge.ratio = pair.num();
      continue;
    }
    // For an arc edge, 50/51 are start and end angle in degrees. For an ellipse
    // edge they are the start and end parameter in radians, so they must not be
    // converted; doing so swept the wrong part of the ellipse and drew the fill
    // as a fan of chords.
    if (c === 50) { edge.a0 = pair.num(); edge.t0 = edge.type === 3 ? edge.a0 : (edge.a0 * Math.PI) / 180; continue; }
    if (c === 51) { edge.a1 = pair.num(); edge.t1 = edge.type === 3 ? edge.a1 : (edge.a1 * Math.PI) / 180; continue; }
    if (c === 73) { edge.ccw = pair.int() !== 0; continue; }
  }
  flushEdge();

  // Edge paths we cannot fully evaluate (spline edges, malformed arcs) can leave
  // one point far outside the loop. Drawing that fill would paint a shape across
  // the whole sheet, so drop the loop instead of drawing it wrong.
  e.hatchPaths = [];
  for (const p of paths) {
    if (p.pts.length < 2) continue;
    // Drop points far outside the loop before anything draws it: a boundary edge
    // we cannot evaluate leaves one stray point, and that turns a fill into a
    // shape painted across the whole sheet.
    const cx = p.pts.reduce((a, q) => a + q.x, 0) / p.pts.length;
    const cy = p.pts.reduce((a, q) => a + q.y, 0) / p.pts.length;
    const byDist = p.pts
      .map((q) => ({ q, d: Math.hypot(q.x - cx, q.y - cy) }))
      .sort((a, b) => a.d - b.d);
    const core = byDist.slice(0, Math.max(2, Math.ceil(byDist.length * 0.75)));
    let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
    for (const { q } of core) {
      if (q.x < minX) minX = q.x;
      if (q.y < minY) minY = q.y;
      if (q.x > maxX) maxX = q.x;
      if (q.y > maxY) maxY = q.y;
    }
    const diag = Math.hypot(maxX - minX, maxY - minY) || 1e-9;
    const kx = (minX + maxX) / 2;
    const ky = (minY + maxY) / 2;
    const pts = p.pts.filter((q) => Math.hypot(q.x - kx, q.y - ky) <= 10 * diag);
    if (pts.length >= 2) e.hatchPaths.push({ ...p, pts });
  }
  if (e.hatchPaths.length) e.vertices = e.hatchPaths[0].pts;
}

function parseSpline(rec, e) {
  let px = null;
  let fx = null;
  for (const pair of rec) {
    const c = pair.code;
    if (c === 70) e.closed = (pair.int() & 1) !== 0;
    else if (c === 71) e.degree = pair.int(3);
    else if (c === 40) e.knots.push(pair.num());
    else if (c === 10) px = pair.num();
    else if (c === 20 && px !== null) { e.controlPoints.push({ x: px, y: pair.num() }); px = null; }
    else if (c === 11) fx = pair.num();
    else if (c === 21 && fx !== null) { e.fitPoints.push({ x: fx, y: pair.num() }); fx = null; }
  }
  if (e.controlPoints.length) e.center = e.controlPoints[0];
  else if (e.fitPoints.length) e.center = e.fitPoints[0];
}

/** Converts one record (array of pairs) into an entity. */
function buildEntity(etype, rec, doc) {
  const type = TYPE_MAP[etype];
  if (!type) {
    doc.skippedTypes.set(etype, (doc.skippedTypes.get(etype) || 0) + 1);
    return null;
  }

  const e = newEntity(type);
  let pendingX = null;
  let hasPendingX = false;
  let lastVertex = -1;

  for (const pair of rec) {
    const c = pair.code;

    if (c === 8) { e.layer = pair.value() || '0'; continue; }
    if (c === 62) { e.colorAci = pair.int(256); continue; }
    if (c === 6) { e.linetype = pair.value(); continue; }
    if (c === 370) { e.lineweightMm = pair.num(-100) / 100; continue; }
    if (c === 210) { e.extrusion.x = pair.num(); continue; }
    if (c === 220) { e.extrusion.y = pair.num(); continue; }
    if (c === 230) { e.extrusion.z = pair.num(); continue; }
    if (c === 60) continue;

    switch (type) {
      case EntityType.Line:
        if (c === 10) e.start.x = pair.num();
        else if (c === 20) e.start.y = pair.num();
        else if (c === 11) e.end.x = pair.num();
        else if (c === 21) e.end.y = pair.num();
        break;
      case EntityType.Polyline:
        if (c === 70) e.closed = (pair.int() & 1) !== 0;
        else if (etype === 'POLYLINE') { /* the header's 10/20 is a dummy point (usually
          0,0); the real vertices follow as VERTEX records, see absorbVertices */ }
        else if (c === 10) { pendingX = pair.num(); hasPendingX = true; }
        else if (c === 20 && hasPendingX) {
          e.vertices.push({ x: pendingX, y: pair.num() });
          lastVertex = e.vertices.length - 1;
          hasPendingX = false;
        } else if (c === 42 && lastVertex >= 0) {
          e.bulges[lastVertex] = pair.num();
        }
        break;
      case EntityType.Circle:
      case EntityType.Arc:
        if (c === 10) e.center.x = pair.num();
        else if (c === 20) e.center.y = pair.num();
        else if (c === 40) e.radius = pair.num();
        else if (c === 50) e.startAngleDeg = pair.num();
        else if (c === 51) e.endAngleDeg = pair.num();
        break;
      case EntityType.Text:
      case EntityType.MText:
      case EntityType.Attrib:
        if (c === 1 || c === 3) e.textContent += pair.value();
        else if (c === 10) e.center.x = pair.num();
        else if (c === 20) e.center.y = pair.num();
        else if (c === 40) { if (!e.heightSeen) { e.textHeight = pair.num(2.5); e.heightSeen = true; } }
        else if (c === 50) e.rotationDeg = pair.num();
        else if (c === 72) e.halign = pair.int();
        else if (c === 73) e.valign = pair.int();
        else if (c === 11) e.end.x = pair.num();
        else if (c === 21) e.end.y = pair.num();
        break;
      case EntityType.Point:
        if (c === 10) e.center.x = pair.num();
        else if (c === 20) e.center.y = pair.num();
        break;
      case EntityType.BlockReference:
        if (c === 2) e.blockName = pair.value();
        else if (c === 10) e.center.x = pair.num();
        else if (c === 20) e.center.y = pair.num();
        else if (c === 41) e.scaleX = pair.num(1);
        else if (c === 42) e.scaleY = pair.num(1);
        else if (c === 50) e.rotationDeg = pair.num();
        break;
      case EntityType.Dimension:
        if (c === 2) e.blockName = pair.value();
        else if (c === 10) e.center.x = pair.num();
        else if (c === 20) e.center.y = pair.num();
        else if (c === 11) e.dimTextPos.x = pair.num();
        else if (c === 21) e.dimTextPos.y = pair.num();
        else if (c === 50) e.rotationDeg = pair.num();
        break;
      case EntityType.Ellipse:
        if (c === 10) e.center.x = pair.num();
        else if (c === 20) e.center.y = pair.num();
        else if (c === 11) e.majorAxis.x = pair.num();
        else if (c === 21) e.majorAxis.y = pair.num();
        else if (c === 40) e.ratio = pair.num(1);
        else if (c === 41) e.startParam = pair.num();
        else if (c === 42) e.endParam = pair.num();
        break;
      case EntityType.Solid:
      case EntityType.Face:
        if (c === 10) e.quad[0] = { x: pair.num(), y: 0 };
        else if (c === 20 && e.quad[0]) e.quad[0].y = pair.num();
        else if (c === 11) e.quad[1] = { x: pair.num(), y: 0 };
        else if (c === 21 && e.quad[1]) e.quad[1].y = pair.num();
        else if (c === 12) e.quad[2] = { x: pair.num(), y: 0 };
        else if (c === 22 && e.quad[2]) e.quad[2].y = pair.num();
        else if (c === 13) e.quad[3] = { x: pair.num(), y: 0 };
        else if (c === 23 && e.quad[3]) e.quad[3].y = pair.num();
        break;
      case EntityType.Leader:
        if (c === 10) { pendingX = pair.num(); hasPendingX = true; }
        else if (c === 20 && hasPendingX) { e.vertices.push({ x: pendingX, y: pair.num() }); hasPendingX = false; }
        break;
      default:
        break;
    }
  }

  if (type === EntityType.Hatch) parseHatch(rec, e);
  if (type === EntityType.Spline) parseSpline(rec, e);
  return e;
}

/* ------------------------------------------------------------------ loader */

function newPair(reader) {
  return {
    code: reader.code,
    vs: reader.vs,
    ve: reader.ve,
    bytes: reader.b,
    value() { return decodeRange(this.bytes, this.vs, this.ve); },
    num(fallback = 0) { return numRange(this.bytes, this.vs, this.ve, fallback); },
    int(fallback = 0) { return Math.trunc(numRange(this.bytes, this.vs, this.ve, fallback)); },
  };
}

function readBody(reader) {
  const rec = [];
  while (reader.next() && reader.code !== 0) rec.push(newPair(reader));
  return rec;
}

/** Old-style POLYLINE geometry lives in the VERTEX records that follow it. */
function absorbVertices(entity, reader) {
  while (reader.code === 0) {
    const name = reader.value();
    if (name !== 'VERTEX') return;
    let x = null;
    while (reader.next() && reader.code !== 0) {
      if (reader.code === 10) x = reader.num();
      else if (reader.code === 20 && x !== null) { entity.vertices.push({ x, y: reader.num() }); x = null; }
    }
  }
}

/**
 * Parses DXF bytes into a Document.
 *
 * @param {Uint8Array} bytes
 * @param {Document} doc
 * @param {object} [opts]
 * @param {number} [opts.fullParseBytes] files up to this size keep every block
 *        definition; larger ones keep only the blocks the drawing references.
 */
export function loadFromBytes(bytes, doc = new Document(), opts = {}) {
  const fullParseBytes = opts.fullParseBytes === undefined ? 8 * 1024 * 1024 : opts.fullParseBytes;
  const keepAllBlocks = bytes.length <= fullParseBytes;

  if (!bytes.length) {
    return { success: false, error: 'Empty or invalid DXF content.', format: '', entitiesLoaded: 0, doc };
  }

  const referenced = new Set();
  let sawSection = false;

  const pass = (blockFilter, blocksOnly) => {
    const reader = new DxfReader(bytes);
    let loaded = 0;

    const skipToEndsec = () => {
      while (reader.next()) {
        if (reader.code === 0 && reader.value() === 'ENDSEC') return;
      }
    };

    const readHeader = () => {
      while (reader.next()) {
        if (reader.code === 0) return; // ENDSEC
        if (reader.code === 9) {
          const varName = reader.value();
          if (varName === '$INSUNITS' && reader.next()) doc.units = reader.int(DrawingUnits.Millimeters);
          else if (varName === '$ACADVER' && reader.next()) doc.formatVersion = `${reader.value()} (DXF)`;
        }
      }
    };

    const readTables = () => {
      while (reader.code === 0) {
        const name = reader.value();
        if (name === 'ENDSEC') return;
        if (name !== 'LAYER') { readBody(reader); continue; }
        const l = newLayer('');
        while (reader.next() && reader.code !== 0) {
          if (reader.code === 2) l.name = reader.value();
          else if (reader.code === 62) {
            const aci = reader.int(7);
            l.isOn = aci >= 0;
            l.colorAci = Math.abs(aci);
          } else if (reader.code === 6) l.linetype = reader.value();
          else if (reader.code === 370) l.lineweightMm = reader.num(25) / 100;
          else if (reader.code === 70) {
            const flags = reader.int();
            l.isFrozen = (flags & 1) !== 0;
            l.isLocked = (flags & 4) !== 0;
          }
        }
        if (l.name) doc.upsertLayer(l);
        if (reader.code !== 0) return;
      }
    };

    const readBlocks = () => {
      while (reader.code === 0) {
        const name = reader.value();
        if (name === 'ENDSEC') return;
        if (name !== 'BLOCK') {
          readBody(reader);
          if (reader.code !== 0) return;
          continue;
        }
        const header = { name: '', description: '', basePoint: { x: 0, y: 0 } };
        while (reader.next() && reader.code !== 0) {
          if (reader.code === 2 && !header.name) header.name = reader.value();
          else if (reader.code === 4) header.description = reader.value();
          else if (reader.code === 10) header.basePoint.x = reader.num();
          else if (reader.code === 20) header.basePoint.y = reader.num();
        }
        const wanted = blockFilter === null ? true : blockFilter.has(header.name);
        const blk = wanted ? newBlockDefinition(header.name) : null;
        if (blk) {
          blk.description = header.description;
          blk.basePoint = header.basePoint;
        }
        while (reader.code === 0) {
          const etype = reader.value();
          if (etype === 'ENDBLK') { readBody(reader); break; }
          if (etype === 'ENDSEC') return;
          const rec = readBody(reader);
          if (blk) {
            const child = buildEntity(etype, rec, doc);
            if (child) {
              if (etype === 'POLYLINE') absorbVertices(child, reader);
              blk.entities.push(child);
              if ((child.type === EntityType.BlockReference || child.type === EntityType.Dimension) && child.blockName) {
                referenced.add(child.blockName);
              }
            }
          }
        }
        if (blk && blk.name) doc.upsertBlock(blk);
        if (reader.code !== 0) return;
      }
    };

    const readEntities = () => {
      while (reader.code === 0) {
        const etype = reader.value();
        if (etype === 'ENDSEC') return;
        if (etype === 'SEQEND') { readBody(reader); continue; }
        const rec = readBody(reader);
        const entity = buildEntity(etype, rec, doc);
        if (entity) {
          if (etype === 'POLYLINE') absorbVertices(entity, reader);
          doc.addEntity(entity);
          loaded++;
          if ((entity.type === EntityType.BlockReference || entity.type === EntityType.Dimension) && entity.blockName) {
            referenced.add(entity.blockName);
          }
        }
      }
    };

    while (reader.next()) {
      if (reader.code !== 0) continue;
      const name = reader.value();
      if (name !== 'SECTION') continue;
      if (!reader.next() || reader.code !== 2) continue;
      const section = reader.value();
      sawSection = true;
      if (section === 'HEADER') readHeader();
      else if (section === 'TABLES') { if (reader.next()) readTables(); }
      else if (section === 'BLOCKS') {
        // Position on the first record of the section.
        if (reader.next()) readBlocks();
      } else if (section === 'ENTITIES') {
        if (blocksOnly) skipToEndsec();
        else if (reader.next()) readEntities();
      } else {
        skipToEndsec();
      }
    }
    return loaded;
  };

  const firstLoaded = pass(keepAllBlocks ? null : new Set(), false);

  if (!keepAllBlocks) {
    for (let round = 0; round < 4; round++) {
      const before = doc.blocks.size;
      const pending = new Set([...referenced].filter((name) => !doc.blocks.has(name)));
      if (!pending.size) break;
      pass(pending, true);
      if (doc.blocks.size === before) break;
    }
  }

  if (!sawSection) {
    return { success: false, error: 'Not a DXF file: no SECTION records found.', format: '', entitiesLoaded: 0, doc };
  }

  return { success: true, error: '', format: doc.formatVersion, entitiesLoaded: firstLoaded, doc };
}

/** Convenience wrapper for text sources (tests, pasted DXF). */
export function loadFromString(content, doc = new Document(), opts = {}) {
  const text = String(content);
  if (!text.length) {
    return { success: false, error: 'Empty or invalid DXF content.', format: '', entitiesLoaded: 0, doc };
  }
  return loadFromBytes(new TextEncoder().encode(text), doc, opts);
}

export function loadFromText(content, name = 'drawing.dxf') {
  const doc = new Document();
  doc.name = name;
  const res = loadFromString(content, doc);
  return { ...res, doc };
}

const f6 = (n) => (Number.isFinite(n) ? n.toFixed(6) : '0.000000');

/** DXFCodec::saveToString — used by the app's "export DXF" option. */
export function saveToString(doc) {
  const o = [];
  const push = (code, value) => o.push(String(code), String(value));

  push(0, 'SECTION'); push(2, 'HEADER');
  push(9, '$ACADVER'); push(1, 'AC1015');
  push(9, '$INSUNITS'); push(70, doc.units);
  const ext = doc.extents(false);
  if (ext.isValid()) {
    push(9, '$EXTMIN'); push(10, f6(ext.minX)); push(20, f6(ext.minY)); push(30, '0.0');
    push(9, '$EXTMAX'); push(10, f6(ext.maxX)); push(20, f6(ext.maxY)); push(30, '0.0');
  }
  push(0, 'ENDSEC');

  push(0, 'SECTION'); push(2, 'TABLES');
  push(0, 'TABLE'); push(2, 'LAYER'); push(70, doc.layers.size);
  for (const l of doc.layers.values()) {
    const flags = (l.isFrozen ? 1 : 0) | (l.isLocked ? 4 : 0);
    const aci = l.isOn ? l.colorAci : -l.colorAci;
    push(0, 'LAYER'); push(2, l.name); push(70, flags); push(62, aci); push(6, l.linetype);
  }
  push(0, 'ENDTAB'); push(0, 'ENDSEC');

  push(0, 'SECTION'); push(2, 'BLOCKS');
  for (const blk of doc.blocks.values()) {
    push(0, 'BLOCK'); push(8, '0'); push(2, blk.name); push(70, 0);
    push(10, f6(blk.basePoint.x)); push(20, f6(blk.basePoint.y)); push(30, '0.0');
    if (blk.description) push(4, blk.description);
    for (const e of blk.entities) writeEntity(push, e);
    push(0, 'ENDBLK'); push(8, '0');
  }
  push(0, 'ENDSEC');

  push(0, 'SECTION'); push(2, 'ENTITIES');
  for (const e of doc.entities) writeEntity(push, e);
  push(0, 'ENDSEC'); push(0, 'EOF');
  return o.join('\n') + '\n';
}

function writeEntity(push, e) {
  switch (e.type) {
    case EntityType.Line:
      push(0, 'LINE'); push(8, e.layer);
      push(10, f6(e.start.x)); push(20, f6(e.start.y)); push(30, '0.0');
      push(11, f6(e.end.x)); push(21, f6(e.end.y)); push(31, '0.0');
      break;
    case EntityType.Polyline:
      push(0, 'LWPOLYLINE'); push(8, e.layer); push(90, e.vertices.length); push(70, e.closed ? 1 : 0);
      for (const v of e.vertices) { push(10, f6(v.x)); push(20, f6(v.y)); }
      break;
    case EntityType.Circle:
      push(0, 'CIRCLE'); push(8, e.layer);
      push(10, f6(e.center.x)); push(20, f6(e.center.y)); push(30, '0.0');
      push(40, f6(e.radius));
      break;
    case EntityType.Arc:
      push(0, 'ARC'); push(8, e.layer);
      push(10, f6(e.center.x)); push(20, f6(e.center.y)); push(30, '0.0');
      push(40, f6(e.radius)); push(50, f6(e.startAngleDeg)); push(51, f6(e.endAngleDeg));
      break;
    case EntityType.Text:
      push(0, 'TEXT'); push(8, e.layer);
      push(10, f6(e.center.x)); push(20, f6(e.center.y)); push(30, '0.0');
      push(40, f6(e.textHeight)); push(1, e.textContent); push(50, f6(e.rotationDeg));
      break;
    case EntityType.MText:
      push(0, 'MTEXT'); push(8, e.layer);
      push(10, f6(e.center.x)); push(20, f6(e.center.y)); push(30, '0.0');
      push(40, f6(e.textHeight)); push(1, e.textContent);
      break;
    case EntityType.BlockReference:
      push(0, 'INSERT'); push(8, e.layer); push(2, e.blockName);
      push(10, f6(e.center.x)); push(20, f6(e.center.y)); push(30, '0.0');
      push(41, f6(e.scaleX)); push(42, f6(e.scaleY)); push(50, f6(e.rotationDeg));
      break;
    case EntityType.Point:
      push(0, 'POINT'); push(8, e.layer);
      push(10, f6(e.center.x)); push(20, f6(e.center.y)); push(30, '0.0');
      break;
    default:
      break;
  }
}
