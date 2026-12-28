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
