// World <-> screen camera. screen = (x*scale + tx, -y*scale + ty): CAD Y is up.

import { BBox } from './geometry.js';

export class Camera {
  constructor() {
    this.scale = 1;
    this.tx = 0;
    this.ty = 0;
  }

  toScreen(p) {
    return { x: p.x * this.scale + this.tx, y: -p.y * this.scale + this.ty };
  }

  toWorld(s) {
    return { x: (s.x - this.tx) / this.scale, y: (this.ty - s.y) / this.scale };
  }

  pan(dxPx, dyPx) {
    this.tx += dxPx;
    this.ty += dyPx;
  }

  zoomAt(screenPt, factor) {
    const next = Math.min(1e6, Math.max(1e-9, this.scale * factor));
    const k = next / this.scale;
    this.tx = screenPt.x - (screenPt.x - this.tx) * k;
    this.ty = screenPt.y - (screenPt.y - this.ty) * k;
    this.scale = next;
  }

  /** Fit a world box into a viewport, with padding as a fraction of the smaller side. */
  fit(box, width, height, pad = 0.07) {
    const w = box && box.isValid() ? box.width : 0;
    const h = box && box.isValid() ? box.height : 0;
    if (!(w > 0) && !(h > 0)) {
      this.scale = 1;
      this.tx = width / 2;
      this.ty = height / 2;
      return;
    }
    const availW = Math.max(width * (1 - pad * 2), 40);
    const availH = Math.max(height * (1 - pad * 2), 40);
    const sx = w > 0 ? availW / w : Infinity;
    const sy = h > 0 ? availH / h : Infinity;
    this.scale = Math.min(sx, sy);
    if (!Number.isFinite(this.scale) || this.scale <= 0) this.scale = 1;
    const c = box.center();
    this.tx = width / 2 - c.x * this.scale;
    this.ty = height / 2 + c.y * this.scale;
  }

  viewBox(width, height) {
    const a = this.toWorld({ x: 0, y: 0 });
    const b = this.toWorld({ x: width, y: height });
    return new BBox(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y));
  }
}
