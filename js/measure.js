// Port of CADCore/include/MeasurementEngine.hpp
// All values are computed from world coordinates, never from screen pixels.

import { distance, angleDeg, polygonArea, polylineLength, arcSweepDeg, PI } from './geometry.js';
import { EntityType, DrawingUnits } from './entities.js';

/** DistanceMeasurement */
export function measureDistance(p1, p2, units = DrawingUnits.Millimeters) {
  return {
    start: { ...p1 },
    end: { ...p2 },
    distance: distance(p1, p2),
    dx: p2.x - p1.x,
    dy: p2.y - p1.y,
    angleDeg: angleDeg(p1, p2),
    units,
  };
}

/** ContinuousMeasurementResult (MEASUREGEOM style running path) */
export function measureContinuous(points, units = DrawingUnits.Millimeters) {
  const result = { segments: [], totalLength: 0, closedArea: 0, closedPerimeter: 0, units };
  if (!points || points.length < 2) return result;
  let running = 0;
  for (let i = 1; i < points.length; i++) {
    const start = points[i - 1];
    const end = points[i];
    const segLength = distance(start, end);
    running += segLength;
    result.segments.push({
      index: i,
      start: { ...start },
      end: { ...end },
      length: segLength,
      dx: end.x - start.x,
      dy: end.y - start.y,
      angleDeg: angleDeg(start, end),
      cumulativeLength: running,
    });
  }
  result.totalLength = running;
  if (points.length >= 3) {
    result.closedArea = polygonArea(points);
    result.closedPerimeter = polylineLength(points, true);
  }
  return result;
}

/** CircleMeasurement */
export function measureCircleOrArc(e, units = DrawingUnits.Millimeters) {
  const circumference = 2 * PI * e.radius;
  const cm = {
    center: { ...e.center },
    radius: e.radius,
    diameter: e.radius * 2,
    circumference,
    area: PI * e.radius * e.radius,
    arcLength: circumference,
    units,
  };
  if (e.type === EntityType.Arc) {
    cm.arcLength = circumference * (arcSweepDeg(e.startAngleDeg, e.endAngleDeg) / 360);
  }
  return cm;
}
