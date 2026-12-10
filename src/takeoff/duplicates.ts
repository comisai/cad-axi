// Inserts of one family that may stand for one item, found from what they
// draw. Insertion points cannot tell: a Revit export draws different items
// from one insertion point, and one item twice from two.
//
// - duplicate: they cover each other by the share or more, at one elevation
//   and with the same attribute values;
// - stacked: they cover each other so, but elevations or attributes differ;
// - adjoining: in line and touching, or nearly, as the lengths of a channel.
//
// Only a duplicate may be merged, and only inserts of one family are compared.
// Even a duplicate is a candidate: a section, or a plan exported flat, draws
// items behind or above one another on one place, at one elevation.

import type { P3 } from '../model/drawing.ts';
import { type Box, dist } from '../model/geometry.ts';
import { type Box3, type DrawnBoxes, type Placement, turnOf } from './boxes.ts';

/** How much of the larger box two inserts must share, by default. */
export const DEFAULT_SHARE = 0.8;
/** Inserts one command compares. */
export const MAX_COMPARED = 200_000;
/** Pairs of near inserts looked at before the comparison gives up. */
export const MAX_NEAR_PAIRS = 2_000_000;

export interface Candidate {
  placement: Placement | null;
  /** Only inserts with one key are compared: a family in one space. */
  key: string;
  family: string;
  at: P3;
  /** Its attribute values, to tell apart items that carry their own marks. */
  attributes: string;
}

export type Finding =
  | 'duplicate'
  | 'stacked: elevations differ'
  | 'stacked: attributes differ'
  | 'adjoining';

export interface Group<T> {
  finding: Finding;
  members: T[];
  boxes: Box3[];
  /** The least share any two of them cover, for adjoining ones of neighbours. */
  covered: number;
  /** The most any two insertion points lie apart. */
  apart: number;
}

export interface Comparison<T> {
  groups: Group<T>[];
  /** Inserts with no drawn box, so not compared. */
  unboxed: number;
  /** Why nothing was compared, when nothing was. */
  refused?: string;
}

const FLAT = 1e-6;
const EPSILON = 1e-9;
const STEP = Math.PI / 12;

/**
 * The area two boxes share as a part of the larger one. Where both are flat
 * one way, as a single line is, they must lie on each other that way, and the
 * lengths the other way are compared.
 */
export function sharedPart(a: Box, b: Box): number {
  const w = [a.x1 - a.x0, b.x1 - b.x0] as const;
  const h = [a.y1 - a.y0, b.y1 - b.y0] as const;
  const x = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const y = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  const size = Math.max(...w, ...h);
  const flat = size * FLAT;
  const flatX = Math.max(...w) <= flat;
  const flatY = Math.max(...h) <= flat;
  if ((flatX && x < -flat) || (flatY && y < -flat)) return 0;
  if (flatX && flatY) return 1;
  if (flatX) return Math.max(0, y) / Math.max(...h);
  if (flatY) return Math.max(0, x) / Math.max(...w);
  return (Math.max(0, x) * Math.max(0, y)) / Math.max(w[0] * h[0], w[1] * h[1]);
}

const shortSide = (b: Box): number => {
  const w = b.x1 - b.x0;
  const h = b.y1 - b.y0;
  const short = Math.min(w, h);
  return short > Math.max(w, h) * FLAT ? short : Math.max(w, h);
};

/**
 * Whether two boxes are in line and meet: side by side across one axis by the
 * share or more, and along the other no farther apart than the rest of it.
 */
function adjoin(a: Box, b: Box, share: number): boolean {
  const part = (a0: number, a1: number, b0: number, b1: number) => {
    const size = Math.max(a1 - a0, b1 - b0);
    return size > 0 ? (Math.min(a1, b1) - Math.max(a0, b0)) / size : 0;
  };
  const x = part(a.x0, a.x1, b.x0, b.x1);
  const y = part(a.y0, a.y1, b.y0, b.y1);
  const gapX = Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1);
  const gapY = Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1);
  const across = (n: number) => (1 - share) * n + EPSILON;
  return (
    (y >= share - EPSILON &&
      gapX <= across(Math.min(a.y1 - a.y0, b.y1 - b.y0))) ||
    (x >= share - EPSILON && gapY <= across(Math.min(a.x1 - a.x0, b.x1 - b.x0)))
  );
}

interface Seen<T> {
  item: T;
  placement: Placement;
  box: Box3;
  turn: number;
  turned: Map<number, Box3 | null>;
}

/** The pairs of boxes that touch once grown by `reach`, or null past the bound. */
function nearPairs<T>(
  seen: readonly Seen<T>[],
  reach: (s: Seen<T>) => number,
  budget: { pairs: number },
): Array<[number, number]> | null {
  const sides = seen
    .map((s) => Math.max(s.box.x1 - s.box.x0, s.box.y1 - s.box.y0))
    .sort((a, b) => a - b);
  const cell = Math.max((sides[sides.length >> 1] as number) * 2, 1e-6);
  const cells = new Map<string, number[]>();
  // A box over many cells is looked at by everyone instead.
  const wide: number[] = [];
  const last = new Int32Array(seen.length).fill(-1);
  const out: Array<[number, number]> = [];
  for (let i = 0; i < seen.length; i++) {
    const s = seen[i] as Seen<T>;
    const r = reach(s);
    const i0 = Math.floor((s.box.x0 - r) / cell);
    const i1 = Math.floor((s.box.x1 + r) / cell);
    const j0 = Math.floor((s.box.y0 - r) / cell);
    const j1 = Math.floor((s.box.y1 + r) / cell);
    const look = (list: readonly number[]): boolean => {
      for (const k of list) {
        if (last[k] === i) continue;
        last[k] = i;
        if (--budget.pairs < 0) return false;
        const o = seen[k] as Seen<T>;
        const g = r + reach(o);
        if (
          o.box.x0 - g <= s.box.x1 &&
          o.box.x1 + g >= s.box.x0 &&
          o.box.y0 - g <= s.box.y1 &&
          o.box.y1 + g >= s.box.y0
        )
          out.push([k, i]);
      }
      return true;
    };
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > 64) {
      if (!look(Array.from({ length: i }, (_, k) => k))) return null;
      wide.push(i);
      continue;
    }
    if (!look(wide)) return null;
    for (let a = i0; a <= i1; a++)
      for (let b = j0; b <= j1; b++) {
        const k = `${a},${b}`;
        const list = cells.get(k);
        if (!list) cells.set(k, [i]);
        else {
          if (!look(list)) return null;
          list.push(i);
        }
      }
  }
  return out;
}

export function compareInserts<T extends Candidate>(
  items: readonly T[],
  boxes: DrawnBoxes,
  share = DEFAULT_SHARE,
): Comparison<T> {
  const byKey = new Map<string, Seen<T>[]>();
  let unboxed = 0;
  for (const item of items) {
    const box = item.placement && boxes.of(item.placement);
    if (!item.placement || !box) {
      unboxed++;
      continue;
    }
    const list = byKey.get(item.key) ?? [];
    byKey.set(item.key, list);
    list.push({
      item,
      placement: item.placement,
      box,
      turn: turnOf(item.placement.m),
      turned: new Map([[0, box]]),
    });
  }
  const stop = (why: string): Comparison<T> => ({
    groups: [],
    unboxed,
    refused: why,
  });
  const heavy = 'the blocks hold more geometry than this tool opens at once';
  const boxAt = (s: Seen<T>, angle: number): Box3 | null => {
    let box = s.turned.get(angle);
    if (box === undefined) {
      box = boxes.of(s.placement, angle);
      s.turned.set(angle, box);
    }
    return box;
  };
  // Upright boxes of slanted neighbours cover each other though the items do
  // not, so a pair is also compared square to other directions.
  const coverage = (a: Seen<T>, b: Seen<T>): number => {
    let least = sharedPart(a.box, b.box);
    const angles = new Set([1, 2, 3, 4, 5].map((k) => k * STEP));
    for (const angle of [a.turn, b.turn, ...angles]) {
      if (least < share - EPSILON) break;
      const [p, q] = [boxAt(a, angle), boxAt(b, angle)];
      if (p && q) least = Math.min(least, sharedPart(p, q));
    }
    return least;
  };
  const groups: Group<T>[] = [];
  const group = (
    finding: Finding,
    members: readonly Seen<T>[],
    covered: number,
  ) => {
    // The farthest two points of a long run are not worth every pair.
    let apart = 0;
    const few = members.slice(0, 200);
    for (const a of few)
      for (const b of few) apart = Math.max(apart, dist(a.item.at, b.item.at));
    groups.push({
      finding,
      members: members.map((s) => s.item),
      boxes: members.map((s) => s.box),
      covered,
      apart,
    });
  };
  const budget = { pairs: MAX_NEAR_PAIRS };
  for (const seen of byKey.values()) {
    if (seen.length < 2) continue;
    const pairs = nearPairs(
      seen,
      (s) => ((1 - share) * shortSide(s.box)) / 2 + EPSILON,
      budget,
    );
    if (!pairs) return stop('too many inserts of one family lie together');
    const links: Array<{
      a: number;
      b: number;
      finding: Finding;
      covered: number;
    }> = [];
    for (const [a, b] of pairs) {
      const [p, q] = [seen[a] as Seen<T>, seen[b] as Seen<T>];
      const covered = coverage(p, q);
      const rise = Math.max(
        Math.abs(p.box.z0 - q.box.z0),
        Math.abs(p.box.z1 - q.box.z1),
      );
      const level =
        rise <=
        (1 - share) * Math.min(shortSide(p.box), shortSide(q.box)) + FLAT;
      if (covered >= share - EPSILON)
        links.push({
          a,
          b,
          covered,
          finding: !level
            ? 'stacked: elevations differ'
            : p.item.attributes === q.item.attributes
              ? 'duplicate'
              : 'stacked: attributes differ',
        });
      else if (level) {
        const [u, v] = [boxAt(p, p.turn), boxAt(q, p.turn)];
        if (u && v && adjoin(u, v, share))
          links.push({ a, b, covered, finding: 'adjoining' });
      }
    }
    if (boxes.exhausted) return stop(heavy);
    // Duplicates: an insert joins a group only when it duplicates every one
    // of it, so a close row of inserts never chains into one item.
    const groupOf = seen.map((_, i) => i);
    const members = new Map(seen.map((_, i) => [i, [i]]));
    const least = new Map<number, number>();
    const before = new Map<number, typeof links>();
    for (const l of links)
      if (l.finding === 'duplicate') {
        const list = before.get(l.b);
        if (list) list.push(l);
        else before.set(l.b, [l]);
      }
    for (let i = 0; i < seen.length; i++) {
      const tally = new Map<number, { n: number; covered: number }>();
      for (const l of before.get(i) ?? []) {
        const g = groupOf[l.a] as number;
        const t = tally.get(g) ?? { n: 0, covered: 1 };
        t.n++;
        t.covered = Math.min(t.covered, l.covered);
        tally.set(g, t);
      }
      let best: number | null = null;
      for (const [g, t] of tally)
        if (
          t.n === members.get(g)?.length &&
          (best === null || t.covered > (tally.get(best)?.covered ?? 0))
        )
          best = g;
      if (best === null) continue;
      groupOf[i] = best;
      members.get(best)?.push(i);
      members.delete(i);
      least.set(
        best,
        Math.min(least.get(best) ?? 1, tally.get(best)?.covered ?? 1),
      );
    }
    for (const [g, list] of members)
      if (list.length > 1)
        group(
          'duplicate',
          list.map((i) => seen[i] as Seen<T>),
          least.get(g) ?? 1,
        );
    // The rest joins whatever is linked, one insert standing for each group.
    for (const finding of [
      'stacked: elevations differ',
      'stacked: attributes differ',
      'adjoining',
    ] as const) {
      const root = seen.map((_, i) => i);
      const find = (i: number): number => {
        let r = i;
        while (root[r] !== r) {
          root[r] = root[root[r] as number] as number;
          r = root[r] as number;
        }
        return r;
      };
      const covered = new Map<number, number>();
      const used = new Set<number>();
      for (const l of links) {
        if (l.finding !== finding) continue;
        const [a, b] = [groupOf[l.a] as number, groupOf[l.b] as number];
        if (a === b) continue;
        used.add(a).add(b);
        const [x, y] = [find(a), find(b)];
        const low = Math.min(
          l.covered,
          covered.get(x) ?? 1,
          covered.get(y) ?? 1,
        );
        root[Math.max(x, y)] = Math.min(x, y);
        covered.set(Math.min(x, y), low);
      }
      const sets = new Map<number, number[]>();
      for (const i of [...used].sort((a, b) => a - b)) {
        const r = find(i);
        const list = sets.get(r);
        if (list) list.push(i);
        else sets.set(r, [i]);
      }
      for (const [r, list] of sets)
        group(
          finding,
          list.map((i) => seen[i] as Seen<T>),
          covered.get(r) ?? 1,
        );
    }
  }
  if (boxes.exhausted) return stop(heavy);
  const order: readonly Finding[] = [
    'duplicate',
    'stacked: elevations differ',
    'stacked: attributes differ',
    'adjoining',
  ];
  groups.sort((a, b) => order.indexOf(a.finding) - order.indexOf(b.finding));
  return { groups, unboxed };
}
