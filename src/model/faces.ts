// Faces closed by lines: the regions a set of segments divides the plane
// into, as a planar polygonize does. Segments are noded where they cross or
// touch, ends that lie within the snap distance meet, dangling lines are
// dropped, and each bounded face is traced with the face on its left. A
// component that lies inside a face of another is a hole in it.

export interface Segment {
  a: [number, number];
  b: [number, number];
  /** The entity it came from. */
  h: string;
}

export interface Face {
  id: number;
  /** The outer ring, counter-clockwise. */
  ring: Array<[number, number]>;
  /** Net area: the ring's area less its holes. */
  area: number;
  /** The area inside the outer ring, holes included. */
  ringArea: number;
  /** Ring and hole boundaries together. */
  perimeter: number;
  holes: Array<Array<[number, number]>>;
  /** Handles of the entities that bound it, holes included. */
  handles: string[];
  bbox: [number, number, number, number];
  /** Ring length that borders each other face, by its id; -1 is the outside. */
  borders: Map<number, number>;
}

interface Half {
  from: number;
  to: number;
  h: string;
  twin: number;
  next: number;
  angle: number;
  cycle: number;
}

/** Signed area of a ring, measured from its first point. */
function signedArea(ring: ReadonlyArray<readonly [number, number]>): number {
  const o = ring[0];
  if (!o) return 0;
  let s = 0;
  for (let i = 1; i + 1 < ring.length; i++) {
    const p = ring[i] as [number, number];
    const q = ring[i + 1] as [number, number];
    s += (p[0] - o[0]) * (q[1] - o[1]) - (q[0] - o[0]) * (p[1] - o[1]);
  }
  return s / 2;
}

function ringLength(ring: ReadonlyArray<readonly [number, number]>): number {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i] as [number, number];
    const q = ring[(i + 1) % ring.length] as [number, number];
    s += Math.hypot(q[0] - p[0], q[1] - p[1]);
  }
  return s;
}

/** Whether a point lies inside a ring, by crossings. */
export function inRing(
  ring: ReadonlyArray<readonly [number, number]>,
  x: number,
  y: number,
): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i] as [number, number];
    const [xj, yj] = ring[j] as [number, number];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)
      inside = !inside;
  }
  return inside;
}

function boxOf(
  ring: ReadonlyArray<readonly [number, number]>,
): [number, number, number, number] {
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const [x, y] of ring) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return [x0, y0, x1, y1];
}

/**
 * Each pair of segments whose boxes, grown by the snap distance, overlap:
 * found in a grid, and visited once, in the first cell both lie in.
 */
function eachNearPair(
  segs: readonly Segment[],
  snap: number,
  visit: (i: number, j: number) => void,
): void {
  let total = 0;
  for (const s of segs) total += Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]);
  const cell = Math.max((total / Math.max(segs.length, 1)) * 2, snap * 4, 1e-9);
  const grid = new Map<string, number[]>();
  const boxes: Array<[number, number, number, number]> = [];
  const cells: Array<[number, number, number, number]> = [];
  segs.forEach((s, i) => {
    const box: [number, number, number, number] = [
      Math.min(s.a[0], s.b[0]) - snap,
      Math.min(s.a[1], s.b[1]) - snap,
      Math.max(s.a[0], s.b[0]) + snap,
      Math.max(s.a[1], s.b[1]) + snap,
    ];
    boxes.push(box);
    const c: [number, number, number, number] = [
      Math.floor(box[0] / cell),
      Math.floor(box[1] / cell),
      Math.floor(box[2] / cell),
      Math.floor(box[3] / cell),
    ];
    cells.push(c);
    for (let x = c[0]; x <= c[2]; x++)
      for (let y = c[1]; y <= c[3]; y++) {
        const k = `${x},${y}`;
        const list = grid.get(k);
        if (list) list.push(i);
        else grid.set(k, [i]);
      }
  });
  for (const [key, list] of grid) {
    const comma = key.indexOf(',');
    const x = Number(key.slice(0, comma));
    const y = Number(key.slice(comma + 1));
    for (let p = 0; p < list.length; p++)
      for (let q = p + 1; q < list.length; q++) {
        const i = list[p] as number;
        const j = list[q] as number;
        const ci = cells[i] as [number, number, number, number];
        const cj = cells[j] as [number, number, number, number];
        // Visit the pair only in the first cell both lie in.
        if (Math.max(ci[0], cj[0]) !== x || Math.max(ci[1], cj[1]) !== y)
          continue;
        const a = boxes[i] as [number, number, number, number];
        const b = boxes[j] as [number, number, number, number];
        if (a[0] > b[2] || b[0] > a[2] || a[1] > b[3] || b[1] > a[3]) continue;
        visit(i, j);
      }
  }
}

/** Where segment s is cut by t: parameters along s, 0 to 1. */
function cuts(s: Segment, t: Segment, snap: number, out: number[]): void {
  const dx = s.b[0] - s.a[0];
  const dy = s.b[1] - s.a[1];
  const len = Math.hypot(dx, dy);
  if (!(len > 0)) return;
  const ex = t.b[0] - t.a[0];
  const ey = t.b[1] - t.a[1];
  const den = dx * ey - dy * ex;
  if (Math.abs(den) > 1e-12 * len * Math.hypot(ex, ey)) {
    const wx = t.a[0] - s.a[0];
    const wy = t.a[1] - s.a[1];
    const u = (wx * ey - wy * ex) / den;
    const v = (wx * dy - wy * dx) / den;
    const tl = Math.hypot(ex, ey);
    const su = snap / len;
    const sv = snap / tl;
    if (u >= -su && u <= 1 + su && v >= -sv && v <= 1 + sv)
      out.push(Math.min(1, Math.max(0, u)));
  }
  // An end of t on s, or near it: a tee, or a collinear overlap.
  for (const p of [t.a, t.b]) {
    const u = ((p[0] - s.a[0]) * dx + (p[1] - s.a[1]) * dy) / (len * len);
    if (u < -snap / len || u > 1 + snap / len) continue;
    const cu = Math.min(1, Math.max(0, u));
    const d = Math.hypot(s.a[0] + dx * cu - p[0], s.a[1] + dy * cu - p[1]);
    if (d <= snap) out.push(cu);
  }
}

/**
 * The bounded faces the segments close. `snap` is in the segments' units:
 * points closer than it are one point.
 */
export function buildFaces(segs: readonly Segment[], snap: number): Face[] {
  // Node: cut each segment where another crosses or touches it.
  const params: number[][] = segs.map(() => [0, 1]);
  eachNearPair(segs, snap, (i, j) => {
    cuts(segs[i] as Segment, segs[j] as Segment, snap, params[i] as number[]);
    cuts(segs[j] as Segment, segs[i] as Segment, snap, params[j] as number[]);
  });
  // Points within the snap distance are one node.
  const nodes: Array<[number, number]> = [];
  const grid = new Map<string, number[]>();
  const cell = Math.max(snap, 1e-9);
  const nodeAt = (x: number, y: number): number => {
    const cx = Math.floor(x / cell);
    const cy = Math.floor(y / cell);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const i of grid.get(`${cx + dx},${cy + dy}`) ?? []) {
          const n = nodes[i] as [number, number];
          if (Math.hypot(n[0] - x, n[1] - y) <= snap) return i;
        }
    nodes.push([x, y]);
    const k = `${cx},${cy}`;
    const list = grid.get(k);
    if (list) list.push(nodes.length - 1);
    else grid.set(k, [nodes.length - 1]);
    return nodes.length - 1;
  };
  const edges = new Map<string, { u: number; v: number; h: string }>();
  segs.forEach((s, i) => {
    const ts = [...new Set(params[i])].sort((a, b) => a - b);
    let prev = nodeAt(s.a[0], s.a[1]);
    for (const t of ts.slice(1)) {
      const x = s.a[0] + (s.b[0] - s.a[0]) * t;
      const y = s.a[1] + (s.b[1] - s.a[1]) * t;
      const at = t === 1 ? nodeAt(s.b[0], s.b[1]) : nodeAt(x, y);
      if (at !== prev) {
        const key = prev < at ? `${prev},${at}` : `${at},${prev}`;
        if (!edges.has(key)) edges.set(key, { u: prev, v: at, h: s.h });
      }
      prev = at;
    }
  });
  // Drop dangling lines: edges with a free end, until none is left.
  const degree = new Map<number, number>();
  const bump = (n: number, k: number) =>
    degree.set(n, (degree.get(n) ?? 0) + k);
  for (const e of edges.values()) {
    bump(e.u, 1);
    bump(e.v, 1);
  }
  const byNode = new Map<number, string[]>();
  for (const [key, e] of edges)
    for (const n of [e.u, e.v]) {
      const list = byNode.get(n);
      if (list) list.push(key);
      else byNode.set(n, [key]);
    }
  const queue = [...degree].filter(([, d]) => d === 1).map(([n]) => n);
  while (queue.length) {
    const n = queue.pop() as number;
    if (degree.get(n) !== 1) continue;
    for (const key of byNode.get(n) ?? []) {
      const e = edges.get(key);
      if (!e) continue;
      edges.delete(key);
      bump(e.u, -1);
      bump(e.v, -1);
      const other = e.u === n ? e.v : e.u;
      if (degree.get(other) === 1) queue.push(other);
    }
  }
  // Half edges, sorted by angle around each node.
  const halves: Half[] = [];
  const out = new Map<number, number[]>();
  for (const e of edges.values()) {
    const [ux, uy] = nodes[e.u] as [number, number];
    const [vx, vy] = nodes[e.v] as [number, number];
    const i = halves.length;
    halves.push(
      {
        from: e.u,
        to: e.v,
        h: e.h,
        twin: i + 1,
        next: -1,
        angle: Math.atan2(vy - uy, vx - ux),
        cycle: -1,
      },
      {
        from: e.v,
        to: e.u,
        h: e.h,
        twin: i,
        next: -1,
        angle: Math.atan2(uy - vy, ux - vx),
        cycle: -1,
      },
    );
    for (const [n, k] of [
      [e.u, i],
      [e.v, i + 1],
    ] as const) {
      const list = out.get(n);
      if (list) list.push(k);
      else out.set(n, [k]);
    }
  }
  for (const list of out.values())
    list.sort((a, b) => (halves[a] as Half).angle - (halves[b] as Half).angle);
  const slot = new Map<number, number>();
  for (const list of out.values())
    list.forEach((k, i) => {
      slot.set(k, i);
    });
  // The face on the left: at the end of a half edge, turn to the next edge
  // clockwise from the way back.
  for (const h of halves) {
    const list = out.get(h.to) as number[];
    const back = slot.get(h.twin) as number;
    h.next = list[(back - 1 + list.length) % list.length] as number;
  }
  const cycles: Array<{
    halves: number[];
    ring: Array<[number, number]>;
    area: number;
  }> = [];
  halves.forEach((h, i) => {
    if (h.cycle >= 0) return;
    const list: number[] = [];
    let k = i;
    while ((halves[k] as Half).cycle < 0) {
      (halves[k] as Half).cycle = cycles.length;
      list.push(k);
      k = (halves[k] as Half).next;
    }
    const ring = list.map(
      (x) => nodes[(halves[x] as Half).from] as [number, number],
    );
    cycles.push({ halves: list, ring, area: signedArea(ring) });
  });
  // Bounded faces turn counter-clockwise; the outer boundary of each
  // connected part turns clockwise and is a hole in the smallest face of
  // another part around it, or the outside.
  const bounded = cycles
    .map((c, i) => ({ c, i, box: boxOf(c.ring) }))
    .filter((x) => x.c.area > 0);
  const container = new Map<number, number>();
  cycles.forEach((c, i) => {
    if (c.area > 0) return;
    const [x, y] = c.ring[0] as [number, number];
    let best = -1;
    let bestArea = Number.POSITIVE_INFINITY;
    for (const f of bounded) {
      if (f.c.area >= bestArea || f.c.area <= -c.area) continue;
      const [x0, y0, x1, y1] = f.box;
      if (x < x0 || x > x1 || y < y0 || y > y1) continue;
      if (
        f.c.halves.some(
          (k) =>
            (halves[k] as Half).from ===
            (halves[c.halves[0] as number] as Half).from,
        )
      )
        continue;
      if (!inRing(f.c.ring, x, y)) continue;
      best = f.i;
      bestArea = f.c.area;
    }
    container.set(i, best);
  });
  const faceOf = (cycle: number): number =>
    (cycles[cycle] as { area: number }).area > 0
      ? cycle
      : (container.get(cycle) ?? -1);
  const holes = new Map<number, number[]>();
  for (const [hole, face] of container)
    if (face >= 0) {
      const list = holes.get(face);
      if (list) list.push(hole);
      else holes.set(face, [hole]);
    }
  return bounded.map(({ c, i, box }) => {
    const inner = (holes.get(i) ?? []).map(
      (k) => cycles[k] as (typeof cycles)[number],
    );
    const handles = new Set<string>();
    for (const k of c.halves) handles.add((halves[k] as Half).h);
    for (const hole of inner)
      for (const k of hole.halves) handles.add((halves[k] as Half).h);
    const borders = new Map<number, number>();
    for (const k of c.halves) {
      const h = halves[k] as Half;
      const other = faceOf((halves[h.twin] as Half).cycle);
      const [ax, ay] = nodes[h.from] as [number, number];
      const [bx, by] = nodes[h.to] as [number, number];
      borders.set(
        other,
        (borders.get(other) ?? 0) + Math.hypot(bx - ax, by - ay),
      );
    }
    return {
      id: i,
      ring: c.ring,
      ringArea: c.area,
      area: c.area + inner.reduce((s, x) => s + x.area, 0),
      perimeter:
        ringLength(c.ring) + inner.reduce((s, x) => s + ringLength(x.ring), 0),
      holes: inner.map((x) => x.ring),
      handles: [...handles],
      bbox: box,
      borders,
    };
  });
}

/** The smallest face whose ring holds the point, or null. */
export function faceAt(
  faces: readonly Face[],
  x: number,
  y: number,
): Face | null {
  let best: Face | null = null;
  for (const f of faces) {
    const [x0, y0, x1, y1] = f.bbox;
    if (x < x0 || x > x1 || y < y0 || y > y1) continue;
    if (best && f.ringArea >= best.ringArea) continue;
    if (inRing(f.ring, x, y)) best = f;
  }
  return best;
}
