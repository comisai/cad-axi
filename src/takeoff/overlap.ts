// Two views of one floor in one model space: the shift that lays view B on
// view A, and how much of B lies on A after it. Plans of one floor exported
// side by side (a floor view and a slab view, say) share most of their pipes
// and fittings; counting both counts those twice.

import type { P3 } from '../model/drawing.ts';
import {
  type Box,
  inBox,
  type Prim,
  primLength,
  primPoints,
} from '../model/geometry.ts';
import type { Piece } from './lengths.ts';

export type Shift = [number, number];

/** A straight piece or an insert that can vote for a shift. */
export interface Feature {
  /** Groups straight pieces by length; inserts by block and rotation. */
  key: string;
  /** Length, for straight pieces; 0 for inserts. */
  length: number;
  /** Direction in [0, π), for straight pieces. */
  angle: number;
  /** Midpoint or insertion point. */
  x: number;
  y: number;
}

export interface Vote {
  shift: Shift;
  votes: number;
  /** Votes for the best shift outside the first one's neighbourhood. */
  next: number;
}

/** Pairs looked at before the vote gives up. */
export const MAX_PAIRS = 5_000_000;
/**
 * A length met this many times over in both views (a grid, hatching) says
 * little about the shift; its pairs are left out of the vote.
 */
export const MAX_BUCKET_PAIRS = 10_000;

/** Straight pieces wholly inside a box, longer than `min`. */
export function segmentFeatures(
  pieces: readonly Piece[],
  box: Box,
  min: number,
): Feature[] {
  const out: Feature[] = [];
  for (const piece of pieces)
    for (const p of piece.prims) {
      if (p.t !== 'seg') continue;
      if (!inBox(box, p.a[0], p.a[1]) || !inBox(box, p.b[0], p.b[1])) continue;
      const length = Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]);
      if (!(length > min)) continue;
      let angle = Math.atan2(p.b[1] - p.a[1], p.b[0] - p.a[0]);
      if (angle < 0) angle += Math.PI;
      if (angle >= Math.PI) angle -= Math.PI;
      out.push({
        key: 'segment',
        length,
        angle,
        x: (p.a[0] + p.b[0]) / 2,
        y: (p.a[1] + p.b[1]) / 2,
      });
    }
  return out;
}

const angleGap = (a: number, b: number) => {
  const d = Math.abs(a - b);
  return Math.min(d, Math.PI - d);
};

/**
 * The shift most equal pieces agree on. Each pair of equal, parallel
 * straight pieces (or inserts of one block at one rotation) votes for the
 * difference of their midpoints; votes within one tolerance cell and its
 * neighbours add up. Lengths repeated too often in both views are left
 * out. Returns null when the pairs to look at still exceed MAX_PAIRS.
 */
export function voteShift(
  a: readonly Feature[],
  b: readonly Feature[],
  tolerance: number,
): Vote | null {
  const bucket = (f: Feature) =>
    `${f.key}\u0000${Math.round(f.length / tolerance)}`;
  const byKey = new Map<string, Feature[]>();
  for (const f of b) {
    const k = bucket(f);
    const list = byKey.get(k);
    if (list) list.push(f);
    else byKey.set(k, [f]);
  }
  const inA = new Map<string, number>();
  for (const f of a) inA.set(bucket(f), (inA.get(bucket(f)) ?? 0) + 1);
  const informative = (k: string) => {
    const list = byKey.get(k);
    return list && list.length * (inA.get(k) ?? 1) <= MAX_BUCKET_PAIRS
      ? list
      : [];
  };
  const cells = new Map<string, { n: number; sx: number; sy: number }>();
  let pairs = 0;
  for (const fa of a) {
    const near =
      fa.key === 'segment'
        ? [-1, 0, 1].flatMap((d) =>
            informative(
              `segment\u0000${Math.round(fa.length / tolerance) + d}`,
            ),
          )
        : informative(bucket(fa));
    pairs += near.length;
    if (pairs > MAX_PAIRS) return null;
    for (const fb of near) {
      if (fa.key === 'segment') {
        if (Math.abs(fa.length - fb.length) > tolerance) continue;
        if (angleGap(fa.angle, fb.angle) * fa.length > tolerance) continue;
      }
      const dx = fb.x - fa.x;
      const dy = fb.y - fa.y;
      const k = `${Math.round(dx / tolerance)},${Math.round(dy / tolerance)}`;
      const cell = cells.get(k) ?? { n: 0, sx: 0, sy: 0 };
      cell.n++;
      cell.sx += dx;
      cell.sy += dy;
      cells.set(k, cell);
    }
  }
  if (!cells.size) return { shift: [0, 0], votes: 0, next: 0 };
  const parsed = [...cells].map(([k, c]) => {
    const [i, j] = k.split(',').map(Number) as [number, number];
    return { i, j, ...c };
  });
  const around = (i: number, j: number) => {
    let n = 0;
    let sx = 0;
    let sy = 0;
    for (let di = -1; di <= 1; di++)
      for (let dj = -1; dj <= 1; dj++) {
        const c = cells.get(`${i + di},${j + dj}`);
        if (!c) continue;
        n += c.n;
        sx += c.sx;
        sy += c.sy;
      }
    return { n, sx, sy };
  };
  let best = { i: 0, j: 0, n: 0, sx: 0, sy: 0 };
  for (const c of parsed) {
    const s = around(c.i, c.j);
    if (s.n > best.n) best = { i: c.i, j: c.j, ...s };
  }
  let next = 0;
  for (const c of parsed) {
    if (Math.max(Math.abs(c.i - best.i), Math.abs(c.j - best.j)) < 3) continue;
    next = Math.max(next, around(c.i, c.j).n);
  }
  return {
    shift: [best.sx / best.n, best.sy / best.n],
    votes: best.n,
    next,
  };
}

/**
 * Points along a primitive, close enough that the chords stay within a
 * quarter of the tolerance of a curve.
 */
export function pointsWithin(p: Prim, tolerance: number): P3[] {
  if (p.t !== 'conic') return primPoints(p);
  const r = Math.max(Math.hypot(...p.M), Math.hypot(...p.m));
  const theta = r > 0 ? Math.sqrt((8 * (tolerance / 4)) / r) : Math.PI;
  const perTurn = Math.min(
    4096,
    Math.max(16, Math.ceil((2 * Math.PI) / theta)),
  );
  return primPoints(p, perTurn);
}

/** A segment of view A, for the nearness test. */
interface Bit {
  a: P3;
  b: P3;
}

/** Straight bits of a set of pieces, inside a box, in a grid for nearness tests. */
export class Near {
  private readonly cells = new Map<string, Bit[]>();
  private readonly size: number;
  private readonly tolerance: number;

  constructor(pieces: readonly Piece[], box: Box, tolerance: number) {
    this.tolerance = tolerance;
    this.size = Math.max(tolerance * 8, 1e-9);
    for (const piece of pieces)
      for (const p of piece.prims) {
        const pts = pointsWithin(p, tolerance);
        for (let k = 0; k + 1 < pts.length; k++)
          this.addSegment(pts[k] as P3, pts[k + 1] as P3, box);
      }
  }

  private addSegment(a: P3, b: P3, box: Box): void {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.ceil(length / this.size));
    for (let s = 0; s < n; s++) {
      const p: P3 = [
        a[0] + ((b[0] - a[0]) * s) / n,
        a[1] + ((b[1] - a[1]) * s) / n,
        0,
      ];
      const q: P3 = [
        a[0] + ((b[0] - a[0]) * (s + 1)) / n,
        a[1] + ((b[1] - a[1]) * (s + 1)) / n,
        0,
      ];
      if (!inBox(box, (p[0] + q[0]) / 2, (p[1] + q[1]) / 2)) continue;
      const t = this.tolerance;
      const i0 = Math.floor((Math.min(p[0], q[0]) - t) / this.size);
      const i1 = Math.floor((Math.max(p[0], q[0]) + t) / this.size);
      const j0 = Math.floor((Math.min(p[1], q[1]) - t) / this.size);
      const j1 = Math.floor((Math.max(p[1], q[1]) + t) / this.size);
      for (let i = i0; i <= i1; i++)
        for (let j = j0; j <= j1; j++) {
          const k = `${i},${j}`;
          const list = this.cells.get(k);
          if (list) list.push({ a: p, b: q });
          else this.cells.set(k, [{ a: p, b: q }]);
        }
    }
  }

  /** Whether some bit lies within the tolerance of a point. */
  has(x: number, y: number): boolean {
    const list = this.cells.get(
      `${Math.floor(x / this.size)},${Math.floor(y / this.size)}`,
    );
    if (!list) return false;
    for (const { a, b } of list) {
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const len2 = dx * dx + dy * dy;
      const t = len2
        ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / len2))
        : 0;
      if (Math.hypot(a[0] + t * dx - x, a[1] + t * dy - y) <= this.tolerance)
        return true;
    }
    return false;
  }
}

/** A stretch of view B that lies on nothing of view A. */
export interface Stretch {
  from: P3;
  to: P3;
  length: number;
}

/**
 * How much of a piece of view B, inside B's box, lies within the tolerance
 * of view A once moved back by the shift: sampled every `step` along it and
 * scaled to the piece's exact length in the box. Uncovered samples in a row
 * become stretches.
 */
export function coverPiece(
  piece: Piece,
  box: Box,
  shift: Shift,
  near: Near | undefined,
  step: number,
  tolerance: number,
): { shared: number; stretches: Stretch[] } {
  let sampled = 0;
  let covered = 0;
  const stretches: Stretch[] = [];
  let open: Stretch | null = null;
  const close = () => {
    if (open) stretches.push(open);
    open = null;
  };
  for (const prim of piece.prims as Prim[]) {
    const pts = pointsWithin(prim, tolerance);
    for (let k = 0; k + 1 < pts.length; k++) {
      const a = pts[k] as P3;
      const b = pts[k + 1] as P3;
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n = Math.max(1, Math.ceil(length / step));
      const each = length / n;
      for (let s = 0; s < n; s++) {
        const x = a[0] + ((b[0] - a[0]) * (s + 0.5)) / n;
        const y = a[1] + ((b[1] - a[1]) * (s + 0.5)) / n;
        if (!inBox(box, x, y)) {
          close();
          continue;
        }
        sampled += each;
        if (near?.has(x - shift[0], y - shift[1])) {
          covered += each;
          close();
          continue;
        }
        const from: P3 = [
          a[0] + ((b[0] - a[0]) * s) / n,
          a[1] + ((b[1] - a[1]) * s) / n,
          a[2],
        ];
        const to: P3 = [
          a[0] + ((b[0] - a[0]) * (s + 1)) / n,
          a[1] + ((b[1] - a[1]) * (s + 1)) / n,
          b[2],
        ];
        if (open) {
          (open as Stretch).to = to;
          (open as Stretch).length += each;
        } else open = { from, to, length: each };
      }
    }
    close();
  }
  close();
  const scale = sampled > 0 ? piece.length / sampled : 0;
  return {
    shared: covered * scale,
    stretches: stretches.map((s) => ({ ...s, length: s.length * scale })),
  };
}

/** The step that keeps the samples of a set of pieces under a bound. */
export function sampleStep(
  pieces: readonly Piece[],
  tolerance: number,
  maxSamples = 4_000_000,
): number {
  let total = 0;
  for (const p of pieces) for (const prim of p.prims) total += primLength(prim);
  return Math.max(tolerance, total / maxSamples);
}
