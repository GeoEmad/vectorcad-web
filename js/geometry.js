// Port of CADCore/include/CADGeometry.hpp
// Double precision geometry in drawing world units. No screen pixels in here.

export const PI = Math.PI;
export const EPS = 1e-9;

export const pt = (x = 0, y = 0) => ({ x, y });
export const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
export const mul = (a, s) => ({ x: a.x * s, y: a.y * s });
export const dot = (a, b) => a.x * b.x + a.y * b.y;
export const cross = (a, b) => a.x * b.y - a.y * b.x;
export const lengthSq = (a) => a.x * a.x + a.y * a.y;
export const length = (a) => Math.sqrt(lengthSq(a));
export const distance = (a, b) => length(sub(a, b));

// atan2 in degrees, normalised to 0..360 (Point2D::angleTo)
export function angleDeg(from, to) {
  const d = (Math.atan2(to.y - from.y, to.x - from.x) * 180) / PI;
  return d < 0 ? d + 360 : d;
}

export function rotateAround(p, pivot, deg) {
  const rad = (deg * PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const dx = p.x - pivot.x;
  const dy = p.y - pivot.y;
  return { x: pivot.x + dx * c - dy * s, y: pivot.y + dx * s + dy * c };
}

export function scaleAround(p, pivot, factor) {
  return { x: pivot.x + (p.x - pivot.x) * factor, y: pivot.y + (p.y - pivot.y) * factor };
}

export function mirrorAcross(p, a, b) {
  const d = sub(b, a);
  const lenSq = lengthSq(d);
  if (lenSq < EPS) return p;
  const t = dot(sub(p, a), d) / lenSq;
  const proj = add(a, mul(d, t));
  return { x: proj.x * 2 - p.x, y: proj.y * 2 - p.y };
}

export class BBox {
  constructor(minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity) {
    this.minX = minX;
    this.minY = minY;
    this.maxX = maxX;
    this.maxY = maxY;
  }
  isValid() {
    return this.minX <= this.maxX && this.minY <= this.maxY;
  }
  get width() {
    return this.isValid() ? this.maxX - this.minX : 0;
  }
  get height() {
    return this.isValid() ? this.maxY - this.minY : 0;
  }
  center() {
    return { x: (this.minX + this.maxX) * 0.5, y: (this.minY + this.maxY) * 0.5 };
  }
  expand(p) {
    if (!p) return this;
    if (p.x < this.minX) this.minX = p.x;
    if (p.y < this.minY) this.minY = p.y;
    if (p.x > this.maxX) this.maxX = p.x;
    if (p.y > this.maxY) this.maxY = p.y;
    return this;
  }
  expandBox(other) {
    if (!other || !other.isValid()) return this;
    this.expand({ x: other.minX, y: other.minY });
    this.expand({ x: other.maxX, y: other.maxY });
    return this;
  }
  contains(p) {
    return (
      this.isValid() &&
      p.x >= this.minX - EPS &&
      p.x <= this.maxX + EPS &&
      p.y >= this.minY - EPS &&
      p.y <= this.maxY + EPS
    );
  }
  intersects(o) {
    if (!this.isValid() || !o || !o.isValid()) return false;
    return !(o.maxX < this.minX || o.minX > this.maxX || o.maxY < this.minY || o.minY > this.maxY);
  }
  /** Normalised rect from two corner points (drag windows). */
  static fromCorners(a, b) {
    const box = new BBox();
    box.expand(a);
    box.expand(b);
    return box;
  }
}

export function polygonArea(pts) {
  if (!pts || pts.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const p1 = pts[i];
    const p2 = pts[(i + 1) % pts.length];
    sum += p1.x * p2.y - p2.x * p1.y;
  }
  return Math.abs(sum) * 0.5;
}

export function polylineLength(pts, closed = false) {
  if (!pts || pts.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += distance(pts[i - 1], pts[i]);
  if (closed && pts.length >= 3) total += distance(pts[pts.length - 1], pts[0]);
  return total;
}

export function angleBetweenThreePoints(a, vertex, b) {
  const v1 = sub(a, vertex);
  const v2 = sub(b, vertex);
  const mag = length(v1) * length(v2);
  if (mag < EPS) return 0;
  const cos = Math.min(1, Math.max(-1, dot(v1, v2) / mag));
  return (Math.acos(cos) * 180) / PI;
}

export function closestPointOnSegment(p, a, b) {
  const ab = sub(b, a);
  const lenSq = lengthSq(ab);
  if (lenSq < EPS) return a;
  const t = Math.min(1, Math.max(0, dot(sub(p, a), ab) / lenSq));
  return add(a, mul(ab, t));
}

export function segmentIntersection(p1, p2, p3, p4, infiniteLines = false) {
  const r = sub(p2, p1);
  const s = sub(p4, p3);
  const denom = cross(r, s);
  if (Math.abs(denom) < EPS) return null;
  const qp = sub(p3, p1);
  const t = cross(qp, s) / denom;
  const u = cross(qp, r) / denom;
  if (!infiniteLines && (t < -EPS || t > 1 + EPS || u < -EPS || u > 1 + EPS)) return null;
  return add(p1, mul(r, t));
}

/** Arc sweep in degrees, always positive (ARC stores CCW start -> end). */
export function arcSweepDeg(startAngleDeg, endAngleDeg) {
  let sweep = endAngleDeg - startAngleDeg;
  while (sweep <= 0) sweep += 360;
  while (sweep > 360) sweep -= 360;
  return sweep;
}
