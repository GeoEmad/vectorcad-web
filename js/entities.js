// Port of CADCore/include/CADEntities.hpp (entity / layer / block / document model)

import { BBox } from './geometry.js';

export const EntityType = {
  Line: 'line',
  Polyline: 'polyline',
  Circle: 'circle',
  Arc: 'arc',
  Ellipse: 'ellipse',
  Point: 'point',
  Text: 'text',
  MText: 'mtext',
  Dimension: 'dimension',
  BlockReference: 'blockref',
  Hatch: 'hatch',
  Solid: 'solid',
  Face: 'face',
  Spline: 'spline',
  Attrib: 'attrib',
  Leader: 'leader',
};

export const DrawingUnits = {
  Unitless: 0, Inches: 1, Feet: 2, Miles: 3, Millimeters: 4,
  Centimeters: 5, Meters: 6, Kilometers: 7,
};

const UNIT_SUFFIX = {
  0: 'u', 1: 'in', 2: 'ft', 3: 'mi', 4: 'mm', 5: 'cm', 6: 'm', 7: 'km',
};

export function unitsSuffix(u) {
  return UNIT_SUFFIX[u] || 'u';
}

/** How many millimetres one drawing unit is (for lineweights and paper scaling). */
export function unitToMm(u) {
  switch (u) {
    case DrawingUnits.Inches: return 25.4;
    case DrawingUnits.Feet: return 304.8;
    case DrawingUnits.Miles: return 1609344;
    case DrawingUnits.Millimeters: return 1;
    case DrawingUnits.Centimeters: return 10;
    case DrawingUnits.Meters: return 1000;
    case DrawingUnits.Kilometers: return 1000000;
    default: return 1;
  }
}

export function newEntity(type, layer = '0') {
  return {
    id: 0,
    type,
    layer,
    colorAci: 256,          // 256 = ByLayer
    linetype: 'ByLayer',
    lineweightMm: -1,       // -1 = ByLayer
    start: { x: 0, y: 0 },
    end: { x: 0, y: 0 },
    center: { x: 0, y: 0 },
    radius: 0,
    minorRadius: 0,
    startAngleDeg: 0,
    endAngleDeg: 360,
    rotationDeg: 0,
    vertices: [],
    closed: false,
    textContent: '',
    textHeight: 2.5,
    blockName: '',
    effectiveBlockName: '',
    blockDescription: '',
    scaleX: 1,
    scaleY: 1,
    dimTextPos: { x: 0, y: 0 },

    // Extensions beyond the C++ entity set, needed for real DWG/DXF drawings:
    bulges: [],          // LWPOLYLINE per-vertex bulge
    majorAxis: { x: 0, y: 0 }, // ELLIPSE major axis vector
    ratio: 1,            // ELLIPSE minor/major
    startParam: 0,       // ELLIPSE start parameter (radians)
    endParam: Math.PI * 2,
    degree: 3,           // SPLINE
    knots: [],
    controlPoints: [],
    fitPoints: [],
    hatchPaths: [],      // HATCH boundary loops [{pts:[], closed}]
    solidFill: false,
    quad: [],            // SOLID / 3DFACE corners
    halign: 0,           // TEXT/ATTRIB justification
    valign: 0,
    extrusion: { x: 0, y: 0, z: 1 }, // OCS normal; anything but +Z mirrors the entity
  };
}

/** Entity::bounds() */
export function entityBounds(e) {
  const bb = new BBox();
  switch (e.type) {
    case EntityType.Line:
    case EntityType.Dimension:
      bb.expand(e.start);
      bb.expand(e.end);
      break;
    case EntityType.Polyline:
    case EntityType.Hatch:
      for (const v of e.vertices) bb.expand(v);
      for (const path of e.hatchPaths || []) for (const v of path.pts) bb.expand(v);
      for (const v of e.controlPoints || []) bb.expand(v);
      for (const v of e.fitPoints || []) bb.expand(v);
      for (const v of e.quad || []) bb.expand(v);
      break;
    case EntityType.Ellipse: {
      const ax = Math.hypot(e.majorAxis.x, e.majorAxis.y);
      const bb2 = Math.max(ax, ax * (e.ratio || 1));
      bb.expand({ x: e.center.x - bb2, y: e.center.y - bb2 });
      bb.expand({ x: e.center.x + bb2, y: e.center.y + bb2 });
      break;
    }
    case EntityType.Circle:
    case EntityType.Arc:
      bb.expand({ x: e.center.x - e.radius, y: e.center.y - e.radius });
      bb.expand({ x: e.center.x + e.radius, y: e.center.y + e.radius });
      break;
    default:
      bb.expand(e.center);
      break;
  }
  return bb;
}

export function newLayer(name = '0') {
  return {
    name,
    colorAci: 7,
    linetype: 'Continuous',
    lineweightMm: 0.25,
    isOn: true,
    isFrozen: false,
    isLocked: false,
  };
}

export class Document {
  constructor() {
    this.name = 'Untitled';
    this.sourcePath = '';
    this.formatVersion = 'AC1015 (DXF R2000)';
    this.units = DrawingUnits.Millimeters;
    this.activeLayer = '0';
    this.entities = [];
    this.layers = new Map();
    this.blocks = new Map();
    this.nextEntityId = 1;
    this.skippedTypes = new Map(); // honest report of unsupported DXF entities
    this.layers.set('0', newLayer('0'));
  }

  addEntity(e) {
    if (!e.id) e.id = this.nextEntityId++;
    else this.nextEntityId = Math.max(this.nextEntityId, e.id + 1);
    if (!this.layers.has(e.layer)) this.layers.set(e.layer, newLayer(e.layer));
    this.entities.push(e);
    return e.id;
  }

  upsertLayer(layer) {
    this.layers.set(layer.name, layer);
  }

  upsertBlock(block) {
    this.blocks.set(block.name, block);
  }

  isLayerVisible(name) {
    const l = this.layers.get(name);
    if (!l) return true;
    return l.isOn && !l.isFrozen;
  }

  isLayerLocked(name) {
    const l = this.layers.get(name);
    return l ? l.isLocked : false;
  }

  /** CADDocument::extents() */
  extents(visibleOnly = true) {
    const bb = new BBox();
    for (const e of this.entities) {
      if (visibleOnly && !this.isLayerVisible(e.layer)) continue;
      bb.expandBox(entityBounds(e));
    }
    return bb;
  }

  /** Entity counts per layer, for the layers panel. */
  layerEntityCounts() {
    const counts = new Map();
    for (const e of this.entities) counts.set(e.layer, (counts.get(e.layer) || 0) + 1);
    return counts;
  }
}

export function newBlockDefinition(name = '') {
  return { name, description: '', basePoint: { x: 0, y: 0 }, entities: [] };
}
