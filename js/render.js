// Canvas renderer: consumes world-space primitives from scene.js.
// Everything is converted to device pixels here; nothing outside this file knows about pixels.

import { arcSweepDeg } from './geometry.js';
import { unitToMm } from './entities.js';

const FONT_STACK = '-apple-system, BlinkMacSystemFont, "SF Arabic", "Segoe UI", system-ui, sans-serif';

export function renderScene(ctx, prims, cam, opts) {
  const {
    width, height, dpr = 1, background = '#0b0e13', units = 4,
    showText = true, textFloor = 6,
  } = opts;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, height);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const view = cam.viewBox(width, height);
  const pxPerMm = cam.scale * unitToMm(units);
  const groups = new Map();
  const fills = new Map();
  const texts = [];
  const symbols = [];
  const points = [];

  const fillPathFor = (key) => {
    let g = fills.get(key);
    if (!g) {
      const parts = key.split('|');
      g = { path: new Path2D(), color: parts[0], alpha: Number(parts[1]) };
      fills.set(key, g);
    }
    return g.path;
  };

  const pathFor = (key) => {
    let g = groups.get(key);
    if (!g) {
      g = { path: new Path2D(), color: key.split('|')[0], width: Number(key.split('|')[1]) };
      groups.set(key, g);
    }
    return g.path;
  };

  for (const p of prims) {
    if (!p.bbox || !p.bbox.intersects(view)) continue;
    const w = Math.min(5, Math.max(0.9, p.lwMm * pxPerMm));
    const key = `${p.color}|${Math.round(w * 4) / 4}`;

    if (p.kind === 'fillpoly') {
      const fkey = `${p.color}|${p.fillAlpha === undefined ? 0.3 : p.fillAlpha}`;
      const fpath = fillPathFor(fkey);
      const f0 = cam.toScreen(p.pts[0]);
      fpath.moveTo(f0.x, f0.y);
      for (let i = 1; i < p.pts.length; i++) {
        const sp = cam.toScreen(p.pts[i]);
        fpath.lineTo(sp.x, sp.y);
      }
      fpath.closePath();
    } else if (p.kind === 'poly') {
      const path = pathFor(key);
      const first = cam.toScreen(p.pts[0]);
      path.moveTo(first.x, first.y);
      for (let i = 1; i < p.pts.length; i++) {
        const s = cam.toScreen(p.pts[i]);
        path.lineTo(s.x, s.y);
      }
      if (p.closed) path.closePath();
    } else if (p.kind === 'circle') {
      const c = cam.toScreen(p.c);
      const r = p.r * cam.scale;
      if (r < 0.4) continue;
      const path = pathFor(key);
      path.moveTo(c.x + r, c.y);
      path.arc(c.x, c.y, r, 0, Math.PI * 2, false);
    } else if (p.kind === 'arc') {
      const c = cam.toScreen(p.c);
      const r = p.r * cam.scale;
      if (r < 0.4) continue;
      const sweep = arcSweepDeg(p.a0, p.a1);
      const a0 = (-p.a0 * Math.PI) / 180;
      const a1 = (-(p.a0 + sweep) * Math.PI) / 180;
      const path = pathFor(key);
      path.moveTo(c.x + r * Math.cos(a0), c.y + r * Math.sin(a0));
      path.arc(c.x, c.y, r, a0, a1, true);
    } else if (p.kind === 'text') {
      if (showText) texts.push(p);
    } else if (p.kind === 'blocksym') {
      symbols.push(p);
    } else if (p.kind === 'point') {
      points.push(p);
    }
  }

  for (const g of fills.values()) {
    ctx.save();
    ctx.globalAlpha = g.alpha;
    ctx.fillStyle = g.color;
    ctx.fill(g.path);
    ctx.restore();
  }

  for (const g of groups.values()) {
    ctx.strokeStyle = g.color;
    ctx.lineWidth = g.width;
    ctx.stroke(g.path);
  }

  // Block reference markers (blocks with no geometry of their own, e.g. schematic symbols).
  for (const s of symbols) {
    const c = cam.toScreen(s.p);
    const size = Math.max(9, Math.min(26, s.size * cam.scale));
    ctx.strokeStyle = s.color;
    ctx.lineWidth = Math.max(1, Math.min(3, s.lwMm * pxPerMm + 0.6));
    ctx.strokeRect(c.x - size / 2, c.y - size / 2, size, size);
    ctx.beginPath();
    ctx.arc(c.x, c.y, size * 0.3, 0, Math.PI * 2);
    ctx.stroke();
    if (size >= 18 && s.label) {
      ctx.fillStyle = s.color;
      ctx.font = `600 10px ${FONT_STACK}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(s.label, c.x, c.y - size / 2 - 2);
    }
  }

  for (const p of points) {
    const c = cam.toScreen(p.p);
    ctx.strokeStyle = p.color;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(c.x - 4, c.y);
    ctx.lineTo(c.x + 4, c.y);
    ctx.moveTo(c.x, c.y - 4);
    ctx.lineTo(c.x, c.y + 4);
    ctx.stroke();
  }

  for (const t of texts) {
    const sizePx = t.h * cam.scale;
    if (sizePx < textFloor) continue;
    const c = cam.toScreen(t.p);
    if (c.x < -400 || c.x > width + 400 || c.y < -200 || c.y > height + 200) continue;
    ctx.save();
    ctx.translate(c.x, c.y);
    if (t.rot) ctx.rotate((-t.rot * Math.PI) / 180);
    ctx.fillStyle = t.color;
    ctx.font = `${Math.min(sizePx, 260)}px ${FONT_STACK}`;
    ctx.textAlign = t.anchor === 'center' ? 'center' : t.anchor === 'right' ? 'right' : 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(t.text, 0, 0);
    ctx.restore();
  }
}

/** Measurement / selection overlay drawn above the drawing. */
export function drawOverlay(ctx, cam, state, opts) {
  const { dpr = 1, accent = '#ffc531', secondary = '#2dd4a7' } = opts;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  if (state.window) {
    const a = cam.toScreen({ x: state.window.minX, y: state.window.minY });
    const b = cam.toScreen({ x: state.window.maxX, y: state.window.maxY });
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    const w = Math.abs(b.x - a.x);
    const h = Math.abs(b.y - a.y);
    ctx.save();
    ctx.fillStyle = 'rgba(45, 212, 167, 0.14)';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = secondary;
    ctx.lineWidth = 1.6;
    ctx.setLineDash([7, 5]);
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
  }

  const pts = state.points || [];
  if (pts.length) {
    ctx.save();
    if (pts.length > 1) {
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      const p0 = cam.toScreen(pts[0]);
      ctx.moveTo(p0.x, p0.y);
      for (let i = 1; i < pts.length; i++) {
        const s = cam.toScreen(pts[i]);
        ctx.lineTo(s.x, s.y);
      }
      if (state.closePath && pts.length > 2) ctx.closePath();
      ctx.stroke();
      ctx.setLineDash([]);
    }
    for (let i = 0; i < pts.length; i++) {
      const s = cam.toScreen(pts[i]);
      ctx.beginPath();
      ctx.fillStyle = i === pts.length - 1 ? accent : '#0b0e13';
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2;
      ctx.arc(s.x, s.y, i === pts.length - 1 ? 6 : 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  if (state.cursor) {
    const s = cam.toScreen(state.cursor);
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(s.x - 9, s.y);
    ctx.lineTo(s.x + 9, s.y);
    ctx.moveTo(s.x, s.y - 9);
    ctx.lineTo(s.x, s.y + 9);
    ctx.stroke();
    ctx.restore();
  }
}
