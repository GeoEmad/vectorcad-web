// Vector output for printing / "Save as PDF" on iOS.
// Builds a real SVG page in PDF points, so Safari and AirPrint keep the drawing as vectors
// instead of a screenshot.

import { arcSweepDeg } from './geometry.js';

export const MM_TO_PT = 72 / 25.4;

export const PAPER_SIZES = {
  a4: { key: 'a4', w: 210, h: 297, label: 'A4' },
  a3: { key: 'a3', w: 297, h: 420, label: 'A3' },
  a5: { key: 'a5', w: 148, h: 210, label: 'A5' },
  letter: { key: 'letter', w: 215.9, h: 279.4, label: 'Letter' },
};

const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * @param {object} o
 * @param {Array} o.prims scene primitives (world coordinates)
 * @param {BBox} o.box world box to plot
 * @param {object} o.paper one of PAPER_SIZES
 * @param {'portrait'|'landscape'} o.orientation
 * @param {number} o.marginMm
 * @param {string} o.title drawing name
 * @param {string} o.subtitle units / entity count line
 * @param {string} o.scaleLabel e.g. "Fit" or "1:100"
 * @param {number|null} o.denominator fixed scale denominator (null = fit)
 * @param {number} o.unitMm millimetres per drawing unit
 * @param {'mono'|'color'} o.colorMode
 * @returns {{svg:string,widthPt:number,heightPt:number}}
 */
export function buildPlotSVG(o) {
  const paper = o.paper;
  const landscape = o.orientation === 'landscape';
  const pageW = (landscape ? paper.h : paper.w) * MM_TO_PT;
  const pageH = (landscape ? paper.w : paper.h) * MM_TO_PT;
  const margin = Math.max(4, o.marginMm) * MM_TO_PT;
  const innerW = pageW - margin * 2;
  const innerH = pageH - margin * 2;
  const footerH = 16;

  const box = o.box;
  const bw = Math.max(box.width, 1e-6);
  const bh = Math.max(box.height, 1e-6);
  const drawH = innerH - footerH;

  let s;
  if (o.denominator) {
    s = ((o.unitMm || 1) / o.denominator) * MM_TO_PT;
  } else {
    s = Math.min(innerW / bw, drawH / bh) * 0.97;
  }

  const drawW = bw * s;
  const drawHg = bh * s;
  const offX = margin + (innerW - drawW) / 2;
  const offY = (pageH - margin - drawH) + (drawH - drawHg) / 2;

  const X = (x) => offX + (x - box.minX) * s;
  const Y = (y) => pageH - (offY + (y - box.minY) * s);

  const mono = o.colorMode !== 'color';
  const stroke = (c) => (mono ? '#000000' : c);
  const fillColor = (c) => stroke(c);
  const lwPt = (lwMm) => Math.max(0.45, Math.min(2.2, (lwMm || 0.25) * MM_TO_PT * 1.4));

  const parts = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${pageW.toFixed(2)}" height="${pageH.toFixed(2)}" viewBox="0 0 ${pageW.toFixed(2)} ${pageH.toFixed(2)}">`
  );
  parts.push('<rect width="100%" height="100%" fill="#ffffff"/>');
  parts.push(
    `<rect x="${margin.toFixed(2)}" y="${margin.toFixed(2)}" width="${innerW.toFixed(2)}" height="${innerH.toFixed(2)}" fill="none" stroke="#333" stroke-width="0.6"/>`
  );

  // Clip the plot area so a fixed engineering scale never bleeds over the sheet edge.
  const clipId = 'plotclip';
  const clipY = margin;
  parts.push(
    `<defs><clipPath id="${clipId}"><rect x="${margin.toFixed(2)}" y="${clipY.toFixed(2)}" width="${innerW.toFixed(2)}" height="${drawH.toFixed(2)}"/></clipPath></defs>`
  );
  parts.push(`<g clip-path="url(#${clipId})">`);

  const visible = o.prims.filter((p) => p.bbox && p.bbox.intersects(box));
  // Batched strokes per colour keep the SVG small on large drawings.
  const byColor = new Map();
  const fills = [];
  const texts = [];
  const symbols = [];
  const addPath = (color, lw, d) => {
    const key = `${color}|${lw.toFixed(2)}`;
    if (!byColor.has(key)) byColor.set(key, { color, lw, d: [] });
    byColor.get(key).d.push(d);
  };

  for (const p of visible) {
    if (p.kind === 'fillpoly') {
      let d = `M${X(p.pts[0].x).toFixed(2)} ${Y(p.pts[0].y).toFixed(2)}`;
      for (let i = 1; i < p.pts.length; i++) d += `L${X(p.pts[i].x).toFixed(2)} ${Y(p.pts[i].y).toFixed(2)}`;
      d += 'Z';
      fills.push({ d, color: stroke(p.color), alpha: p.fillAlpha === undefined ? 0.3 : p.fillAlpha });
    } else if (p.kind === 'poly') {
      let d = `M${X(p.pts[0].x).toFixed(2)} ${Y(p.pts[0].y).toFixed(2)}`;
      for (let i = 1; i < p.pts.length; i++) d += `L${X(p.pts[i].x).toFixed(2)} ${Y(p.pts[i].y).toFixed(2)}`;
      if (p.closed) d += 'Z';
      addPath(stroke(p.color), lwPt(p.lwMm), d);
    } else if (p.kind === 'circle') {
      const cx = X(p.c.x);
      const cy = Y(p.c.y);
      const r = p.r * s;
      const d = `M${(cx + r).toFixed(2)} ${cy.toFixed(2)}A${r.toFixed(2)} ${r.toFixed(2)} 0 1 0 ${(cx - r).toFixed(2)} ${cy.toFixed(2)}A${r.toFixed(2)} ${r.toFixed(2)} 0 1 0 ${(cx + r).toFixed(2)} ${cy.toFixed(2)}Z`;
      addPath(stroke(p.color), lwPt(p.lwMm), d);
    } else if (p.kind === 'arc') {
      const r = p.r * s;
      if (r < 0.15) continue;
      const sweep = arcSweepDeg(p.a0, p.a1);
      const a0 = (p.a0 * Math.PI) / 180;
      const a1 = ((p.a0 + sweep) * Math.PI) / 180;
      const sx = X(p.c.x + p.r * Math.cos(a0));
      const sy = Y(p.c.y + p.r * Math.sin(a0));
      const ex = X(p.c.x + p.r * Math.cos(a1));
      const ey = Y(p.c.y + p.r * Math.sin(a1));
      const large = sweep > 180 ? 1 : 0;
      const d = `M${sx.toFixed(2)} ${sy.toFixed(2)}A${r.toFixed(2)} ${r.toFixed(2)} 0 ${large} 0 ${ex.toFixed(2)} ${ey.toFixed(2)}`;
      addPath(stroke(p.color), lwPt(p.lwMm), d);
    } else if (p.kind === 'text') {
      texts.push(p);
    } else if (p.kind === 'blocksym') {
      symbols.push(p);
    } else if (p.kind === 'point') {
      const x = X(p.p.x);
      const y = Y(p.p.y);
      addPath(stroke(p.color), 0.6, `M${(x - 1.4).toFixed(2)} ${y.toFixed(2)}L${(x + 1.4).toFixed(2)} ${y.toFixed(2)}M${x.toFixed(2)} ${(y - 1.4).toFixed(2)}L${x.toFixed(2)} ${(y + 1.4).toFixed(2)}`);
    }
  }

  for (const f of fills) {
    parts.push(`<path d="${f.d}" fill="${f.color}" fill-opacity="${f.alpha.toFixed(2)}" stroke="none"/>`);
  }

  for (const g of byColor.values()) {
    parts.push(`<path d="${g.d.join('')}" fill="none" stroke="${g.color}" stroke-width="${g.lw.toFixed(2)}" stroke-linecap="round" stroke-linejoin="round"/>`);
  }

  for (const p of symbols) {
    const size = Math.max(4, Math.min(14, (p.size || 200) * s));
    const x = X(p.p.x) - size / 2;
    const y = Y(p.p.y) - size / 2;
    parts.push(
      `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${size.toFixed(2)}" height="${size.toFixed(2)}" fill="none" stroke="${stroke(p.color)}" stroke-width="0.6"/>` +
        `<circle cx="${(x + size / 2).toFixed(2)}" cy="${(y + size / 2).toFixed(2)}" r="${(size * 0.3).toFixed(2)}" fill="none" stroke="${stroke(p.color)}" stroke-width="0.6"/>`
    );
  }

  for (const t of texts) {
    const size = t.h * s;
    if (size < 1.1) continue;
    const x = X(t.p.x);
    const y = Y(t.p.y);
    const rot = t.rot ? ` transform="rotate(${(-t.rot).toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)})"` : '';
    const anchor = t.anchor === 'center' ? ' text-anchor="middle"' : t.anchor === 'right' ? ' text-anchor="end"' : '';
    parts.push(
      `<text x="${x.toFixed(2)}" y="${y.toFixed(2)}" font-family="Helvetica, Arial, sans-serif" font-size="${size.toFixed(2)}" fill="${fillColor(t.color)}"${anchor}${rot}>${esc(t.text)}</text>`
    );
  }

  parts.push('</g>');

  const footerY = pageH - margin - 5;
  const scaleText = o.denominator ? `1:${o.denominator}` : 'Fit';
  parts.push(
    `<text x="${margin.toFixed(2)}" y="${footerY.toFixed(2)}" font-family="Helvetica, Arial, sans-serif" font-size="6.5" fill="#222">${esc(o.title)}  |  ${esc(o.subtitle)}</text>`
  );
  parts.push(
    `<text x="${(pageW - margin).toFixed(2)}" y="${footerY.toFixed(2)}" text-anchor="end" font-family="Helvetica, Arial, sans-serif" font-size="6.5" fill="#222">${esc(o.scaleLabel || scaleText)}  |  ${esc(o.dateText || '')}  |  VectorCAD</text>`
  );
  parts.push('</svg>');

  return { svg: parts.join(''), widthPt: pageW, heightPt: pageH };
}
