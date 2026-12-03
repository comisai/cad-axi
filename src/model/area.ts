// Plan area from the chord polygon and each signed circular segment.
import type { Entity, P3 } from './drawing.ts';
import {
  applyVec,
  IDENTITY,
  type Mat,
  ocs,
  polylinePoint,
  sub,
  then,
} from './geometry.ts';

function segmentArea(dx: number, dy: number, bulge: number): number {
  const chord = Math.hypot(dx, dy);
  // The circular segment r²(theta - sin theta)/2 loses precision for shallow arcs.
  if (Math.abs(bulge) < 0.001)
    return chord * chord * bulge * (1 / 3 + (bulge * bulge) / 15);
  const radius = (chord * (bulge + 1 / bulge)) / 4;
  const theta = 4 * Math.atan(bulge);
  return (radius * radius * (theta - Math.sin(theta))) / 2;
}

export function planArea(e: Entity, placement: Mat): number | null {
  const circle = e.kind === 'CIRCLE';
  if (
    !circle &&
    !(e.closed && (e.kind === 'LWPOLYLINE' || e.kind === 'POLYLINE'))
  )
    return null;
  const frame = then(e.d3 ? IDENTITY : ocs(e.n), placement);
  // Signed factor for areas in the entity plane projected onto world XY.
  const [x, y] = [applyVec(frame, [1, 0, 0]), applyVec(frame, [0, 1, 0])];
  const determinant = x[0] * y[1] - x[1] * y[0];
  if (circle)
    return e.r === undefined
      ? null
      : Math.PI * e.r ** 2 * Math.abs(determinant);

  const points = e.pts?.map((p) => polylinePoint(e, p));
  const origin = points?.[0];
  if (!points || !origin || points.length < 2) return null;
  // Use the first vertex as the origin so large drawing offsets cancel before multiplication.
  let area = 0;
  let a: P3 = [0, 0, 0];
  for (const [i, p] of points.entries()) {
    const q = points[(i + 1) % points.length] as P3;
    const b = applyVec(frame, sub(q, origin));
    area += (a[0] * b[1] - a[1] * b[0]) / 2;
    const bulge = e.bulges?.[i];
    if (bulge)
      area += determinant * segmentArea(q[0] - p[0], q[1] - p[1], bulge);
    a = b;
  }
  return Math.abs(area);
}
