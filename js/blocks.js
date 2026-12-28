// Port of CADCore/include/BlockCounter.hpp
// Counts block references across the whole drawing or inside a world-coordinate window.

import { EntityType } from './entities.js';
import { BBox } from './geometry.js';

const KNOWN_BLOCK_DESCRIPTIONS = {
  EXIT: 'Exit Sign',
  SD: 'Smoke Detector',
  HD: 'Heat Detector',
  MCP: 'Manual Call Point',
  CCTV: 'CCTV Camera',
  LGT: 'Lighting Fixture',
  DB: 'Distribution Board',
  SW: 'Wall Switch',
  SKT: 'Power Socket',
  SPK: 'Public Address Speaker',
  AC: 'HVAC Unit',
};

export function inferEngineeringDescription(name) {
  return KNOWN_BLOCK_DESCRIPTIONS[name] || 'Engineering Block';
}

/**
 * BlockCounter::countBlocks
 * @param {Document} doc
 * @param {BBox|null} window world-coordinate selection window (block insertion point must be inside)
 */
export function countBlocks(doc, window = null, filterNames = null, visibleLayersOnly = true) {
  const counts = new Map();
  for (const e of doc.entities) {
    if (e.type !== EntityType.BlockReference) continue;
    if (visibleLayersOnly && !doc.isLayerVisible(e.layer)) continue;
    if (window && !window.contains(e.center)) continue;

    let canonical = e.effectiveBlockName || e.blockName;
    if (!canonical) canonical = '<Unnamed>';
    if (filterNames && filterNames.size && !filterNames.has(canonical)) continue;

    let row = counts.get(canonical);
    if (!row) {
      row = { blockName: canonical, description: '', quantity: 0, instanceIds: [] };
      const def = doc.blocks.get(canonical);
      if (e.blockDescription) row.description = e.blockDescription;
      else if (def && def.description) row.description = def.description;
      else row.description = inferEngineeringDescription(canonical);
      counts.set(canonical, row);
    }
    row.quantity += 1;
    row.instanceIds.push(e.id);
  }

  const rows = [...counts.values()];
  rows.sort((a, b) => (b.quantity - a.quantity) || (a.blockName < b.blockName ? -1 : a.blockName > b.blockName ? 1 : 0));
  return rows;
}

export function totalCount(rows) {
  return rows.reduce((sum, r) => sum + r.quantity, 0);
}

function csvEscape(s) {
  if (!/[,"\n]/.test(s)) return s;
  return `"${String(s).replace(/"/g, '""')}"`;
}

/** BlockCounter::toCSV — identical header, row order and TOTAL line. */
export function toCSV(rows) {
  let out = 'Block Name,Description,Quantity\n';
  let total = 0;
  for (const r of rows) {
    out += `${csvEscape(r.blockName)},${csvEscape(r.description)},${r.quantity}\n`;
    total += r.quantity;
  }
  out += `TOTAL,All Counted Blocks,${total}\n`;
  return out;
}

export function windowFromCorners(a, b) {
  return BBox.fromCorners(a, b);
}

/**
 * Count one block the way a site engineer counts it: tap the block, then narrow
 * the answer. Occurrences come from the scene walk, so nested block references
 * are counted too, at the position they are actually drawn.
 *
 * opts.view          world BBox to keep (current view)
 * opts.layer         keep only occurrences on this layer
 * opts.ignoreStacked collapse occurrences sharing an insertion point
 */
export function countOccurrences(occurrences, name, opts = {}) {
  const { view = null, layer = null, ignoreStacked = false } = opts;
  const seen = new Set();
  const hits = [];
  for (const o of occurrences || []) {
    if (o.name !== name) continue;
    if (layer && o.layer !== layer) continue;
    if (view && (o.x < view.minX || o.x > view.maxX || o.y < view.minY || o.y > view.maxY)) continue;
    if (ignoreStacked) {
      const key = `${Math.round(o.x)},${Math.round(o.y)}`;
      if (seen.has(key)) continue;
      seen.add(key);
    }
    hits.push(o);
  }
  return hits;
}

/** Block names present in a drawing, most numerous first. */
export function blockNames(occurrences) {
  const counts = new Map();
  for (const o of occurrences || []) {
    if (!o.name) continue;
    counts.set(o.name, (counts.get(o.name) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => (b[1] - a[1]) || (a[0] < b[0] ? -1 : 1))
    .map(([name, quantity]) => ({ name, quantity }));
}
