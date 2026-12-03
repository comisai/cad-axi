// Pipe-end X marks. Some programs, Revit among them, draw a pipe that turns
// up or down, or ends, as an X on the centreline layer: two equal short lines
// crossing at their midpoints. They are not pipe, so lengths and runs leave
// them out unless asked to keep them.
//
// A pair is two LINEs on one layer, in one insert or both in the space:
// - of equal length within 1 %;
// - each shorter than 0.5 m;
// - with midpoints within 1 % of their length of each other;
// - perpendicular within 3°.

import type { Piece } from './lengths.ts';

export interface MarkPair {
  layer: string;
  pieces: [Piece, Piece];
  /** Drawing units, the part inside the region when one is given. */
  length: number;
}

export interface Marks {
  pairs: MarkPair[];
  /** Every piece of every pair. */
  pieces: Set<Piece>;
}

/** The longest mark line, in metres. */
export const MARK_LIMIT_M = 0.5;
const SAME_LENGTH = 0.01;
const SAME_MIDPOINT = 0.01;
const SQUARE = Math.sin((3 * Math.PI) / 180);

interface Candidate {
  piece: Piece;
  key: string;
  length: number;
  mx: number;
  my: number;
  ux: number;
  uy: number;
}

function candidateOf(piece: Piece, limit: number): Candidate | null {
  if (piece.item.e.kind !== 'LINE' || piece.prims.length !== 1) return null;
  const p = piece.prims[0];
  if (p?.t !== 'seg') return null;
  const dx = p.b[0] - p.a[0];
  const dy = p.b[1] - p.a[1];
  const length = Math.hypot(dx, dy);
  if (!(length > 0) || length >= limit) return null;
  return {
    piece,
    key: `${piece.item.layer}\u0000${piece.item.insert ?? ''}`,
    length,
    mx: (p.a[0] + p.b[0]) / 2,
    my: (p.a[1] + p.b[1]) / 2,
    ux: dx / length,
    uy: dy / length,
  };
}

function pairs(a: Candidate, b: Candidate): boolean {
  const longer = Math.max(a.length, b.length);
  return (
    a.key === b.key &&
    Math.abs(a.length - b.length) <= SAME_LENGTH * longer &&
    Math.hypot(a.mx - b.mx, a.my - b.my) <= SAME_MIDPOINT * longer &&
    Math.abs(a.ux * b.ux + a.uy * b.uy) <= SQUARE
  );
}

/**
 * Crossing pairs among the pieces. `limit` is the longest mark line in
 * drawing units. Each line belongs to one pair at most: the partner whose
 * midpoint is nearest.
 */
export function findMarks(pieces: readonly Piece[], limit: number): Marks {
  const found: Candidate[] = [];
  for (const piece of pieces) {
    const c = candidateOf(piece, limit);
    if (c) found.push(c);
  }
  // A grid of midpoints: partners lie within 1 % of a length under the limit.
  const cell = Math.max(limit * SAME_MIDPOINT, 1e-9);
  const grid = new Map<string, number[]>();
  const cellOf = (c: Candidate) =>
    [Math.floor(c.mx / cell), Math.floor(c.my / cell)] as const;
  found.forEach((c, i) => {
    const [x, y] = cellOf(c);
    const k = `${x},${y}`;
    const list = grid.get(k);
    if (list) list.push(i);
    else grid.set(k, [i]);
  });
  const used = new Set<number>();
  const out: MarkPair[] = [];
  const set = new Set<Piece>();
  found.forEach((c, i) => {
    if (used.has(i)) return;
    const [x, y] = cellOf(c);
    let best = -1;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const j of grid.get(`${x + dx},${y + dy}`) ?? []) {
          if (j === i || used.has(j)) continue;
          const other = found[j] as Candidate;
          if (!pairs(c, other)) continue;
          const d = Math.hypot(c.mx - other.mx, c.my - other.my);
          if (d < bestDistance) {
            best = j;
            bestDistance = d;
          }
        }
    if (best < 0) return;
    const other = found[best] as Candidate;
    used.add(i);
    used.add(best);
    set.add(c.piece);
    set.add(other.piece);
    out.push({
      layer: c.piece.item.layer,
      pieces: [c.piece, other.piece],
      length: c.piece.length + other.piece.length,
    });
  });
  return { pairs: out, pieces: set };
}
