// The outlines an entity draws, in world coordinates: what `render` and
// `plot` put on the page. Hatches and solids are drawn as their outlines.

import type { P3 } from '../model/drawing.ts';
import { ocs, primPoints, then } from '../model/geometry.ts';
import type { WorldItem } from '../model/world.ts';
import { CURVES, worldPrims } from '../takeoff/lengths.ts';
import { placed } from './svg.ts';

export interface Outline {
  points: P3[];
  closed: boolean;
}

export function outlinesOf(item: WorldItem): Outline[] {
  const e = item.e;
  if (CURVES.has(e.kind))
    return worldPrims(item).map((p) => ({
      points: primPoints(p, 72),
      closed: false,
    }));
  if (e.kind === 'HATCH') {
    const m = then(ocs(e.n), item.m);
    return (e.loops ?? []).map((loop) => ({
      points: placed(loop, m, e.elev ?? 0),
      closed: true,
    }));
  }
  if ((e.kind === 'SOLID' || e.kind === '3DFACE') && e.pts) {
    const m = e.kind === 'SOLID' ? then(ocs(e.n), item.m) : item.m;
    const [a, b, c, f] = placed(e.pts, m);
    return a && b && c && f ? [{ points: [a, b, f, c], closed: true }] : [];
  }
  if (e.kind === 'POINT' && e.at)
    return [{ points: placed([e.at], item.m), closed: false }];
  if (e.kind === 'LEADER' && e.pts)
    return [{ points: placed(e.pts, item.m), closed: false }];
  return [];
}
