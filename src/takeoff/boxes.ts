// The box each block insert draws, in world coordinates: the extent of its
// lines, curves, hatches and filled shapes, through nested blocks, turned and
// scaled as inserted.
//
// Left out, because they say nothing about the item's size: text and
// attributes (their width depends on a font), points, what is invisible or on
// a layer that is off or frozen, external drawings, and objects the engine
// does not read. An insert that draws nothing else has no box.

import type { Drawing, Entity } from '../model/drawing.ts';
import {
  apply,
  type Box,
  IDENTITY,
  insertMatrix,
  type Mat,
  primRange,
  rotationZ,
  then,
} from '../model/geometry.ts';
import {
  layerMap,
  MAX_DEPTH,
  MAX_VISITS,
  type WorldItem,
} from '../model/world.ts';
import { outlinesOf } from '../picture/shapes.ts';
import { CURVES, worldPrims } from './lengths.ts';

export interface Box3 extends Box {
  z0: number;
  z1: number;
}

/** One insert, or one instance of an array insert, as it is placed. */
export interface Placement {
  block: string;
  /** Block coordinates to world coordinates. */
  m: Mat;
  /** Its contents on layer 0 are hidden, as its own layer is. */
  zeroHidden: boolean;
}

/** More geometry than one command opens to find boxes. */
class TooMuch extends Error {}

const empty = (): Box3 => ({
  x0: Number.POSITIVE_INFINITY,
  y0: Number.POSITIVE_INFINITY,
  z0: Number.POSITIVE_INFINITY,
  x1: Number.NEGATIVE_INFINITY,
  y1: Number.NEGATIVE_INFINITY,
  z1: Number.NEGATIVE_INFINITY,
});

function grow(b: Box3, x: number, y: number, z: number): void {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
  b.x0 = Math.min(b.x0, x);
  b.y0 = Math.min(b.y0, y);
  b.z0 = Math.min(b.z0, z);
  b.x1 = Math.max(b.x1, x);
  b.y1 = Math.max(b.y1, y);
  b.z1 = Math.max(b.z1, z);
}

const moved = (b: Box3, m: Mat): Box3 => {
  const [x, y, z] = [m[3] as number, m[7] as number, m[11] as number];
  return {
    x0: b.x0 + x,
    y0: b.y0 + y,
    z0: b.z0 + z,
    x1: b.x1 + x,
    y1: b.y1 + y,
    z1: b.z1 + z,
  };
};

const linear = (m: Mat): Mat =>
  m.map((v, i) => (i % 4 === 3 ? 0 : (v as number)));

export class DrawnBoxes {
  /** Set once the geometry opened passes the bound: later boxes are absent. */
  exhausted = false;
  private readonly d: Drawing;
  private readonly layers: ReturnType<typeof layerMap>;
  /** Boxes about the block's origin, by block and turn: most inserts share one. */
  private readonly known = new Map<string, Box3 | null>();
  private work: number;

  constructor(d: Drawing, maxWork = MAX_VISITS) {
    this.d = d;
    this.layers = layerMap(d);
    this.work = maxWork;
  }

  /** An insert as placed at a column and row, or null when it shows nothing. */
  place(item: WorldItem, column = 0, row = 0): Placement | null {
    const e = item.e;
    const def = e.block ? this.d.blocks.get(e.block) : undefined;
    if (!def || def.external || def.layout || e.invisible || item.frozen)
      return null;
    return {
      block: def.name,
      m: then(insertMatrix(e, def.base, column, row), item.m),
      zeroHidden: this.off(item.layer),
    };
  }

  /**
   * The box of a placement, or null. `angle` turns the world by that much
   * clockwise first: the box square to another direction.
   */
  of(p: Placement, angle = 0): Box3 | null {
    if (this.exhausted) return null;
    const m = angle ? then(p.m, rotationZ(-angle)) : p.m;
    try {
      const box = this.about(p.block, linear(m), p.zeroHidden, []);
      return box && moved(box, m);
    } catch (error) {
      if (!(error instanceof TooMuch)) throw error;
      this.exhausted = true;
      return null;
    }
  }

  /** The box of a whole insert: for an array, of all its columns and rows. */
  ofInsert(item: WorldItem): Box3 | null {
    const cols = Math.max(1, item.e.cols ?? 1);
    const rows = Math.max(1, item.e.rows ?? 1);
    const out = empty();
    // The instances lie on a grid, so its corners hold the extremes.
    for (const c of new Set([0, cols - 1]))
      for (const r of new Set([0, rows - 1])) {
        const p = this.place(item, c, r);
        const b = p && this.of(p);
        if (!b) return null;
        grow(out, b.x0, b.y0, b.z0);
        grow(out, b.x1, b.y1, b.z1);
      }
    return out;
  }

  private off(layer: string): boolean {
    const l = this.layers.get(layer);
    return l ? !l.on || l.frozen : false;
  }

  private about(
    block: string,
    m: Mat,
    zeroHidden: boolean,
    stack: readonly string[],
  ): Box3 | null {
    // Turns that differ only by rounding share a box.
    const key = `${block}\u0000${zeroHidden}\u0000${m.map((v) => Math.round((v as number) * 1e12) + 0).join()}`;
    const found = this.known.get(key);
    if (found !== undefined) return found;
    const box = empty();
    const inner = [...stack, block];
    for (const e of this.d.byOwner.get(block) ?? []) {
      this.work -= 1 + (e.pts?.length ?? 0) + (e.ctrl?.length ?? 0);
      for (const loop of e.loops ?? []) this.work -= loop.length;
      if (this.work < 0) throw new TooMuch();
      if (!e.invisible) this.add(box, e, m, zeroHidden, inner);
    }
    const out = Number.isFinite(box.x0) ? box : null;
    this.known.set(key, out);
    return out;
  }

  private add(
    box: Box3,
    e: Entity,
    m: Mat,
    zeroHidden: boolean,
    stack: readonly string[],
  ): void {
    const hidden = e.layer === '0' ? zeroHidden : this.off(e.layer);
    if (e.kind === 'INSERT' || e.kind === 'DIMENSION') {
      const def = e.block ? this.d.blocks.get(e.block) : undefined;
      if (
        !def ||
        def.external ||
        def.layout ||
        stack.length > MAX_DEPTH ||
        stack.includes(def.name) ||
        (e.layer !== '0' && this.layers.get(e.layer)?.frozen)
      )
        return;
      const insert = e.kind === 'INSERT';
      const cols = insert ? Math.max(1, e.cols ?? 1) : 1;
      const rows = insert ? Math.max(1, e.rows ?? 1) : 1;
      for (const c of new Set([0, cols - 1]))
        for (const r of new Set([0, rows - 1])) {
          // A dimension's block is drawn in the coordinates of its owner.
          const local = insert ? insertMatrix(e, def.base, c, r) : IDENTITY;
          const full = then(local, m);
          const b = this.about(def.name, linear(full), hidden, stack);
          if (!b) continue;
          const at = moved(b, full);
          grow(box, at.x0, at.y0, at.z0);
          grow(box, at.x1, at.y1, at.z1);
        }
      return;
    }
    if (hidden || e.kind === 'POINT') return;
    const item = { e, m } as WorldItem;
    if (CURVES.has(e.kind)) {
      for (const p of worldPrims(item)) {
        const [x0, x1] = primRange(p, 0);
        const [y0, y1] = primRange(p, 1);
        const [z0, z1] = primRange(p, 2);
        grow(box, x0, y0, z0);
        grow(box, x1, y1, z1);
      }
      return;
    }
    for (const { points } of outlinesOf(item))
      for (const p of points) grow(box, p[0], p[1], p[2]);
  }
}

/** The direction an insert's X axis runs in plan, in [0, π/2). */
export function turnOf(m: Mat): number {
  const origin = apply(m, [0, 0, 0]);
  const x = apply(m, [1, 0, 0]);
  const a = Math.atan2(x[1] - origin[1], x[0] - origin[0]);
  const quarter = Math.PI / 2;
  const turn = ((a % quarter) + quarter) % quarter;
  return turn < 1e-9 || quarter - turn < 1e-9 ? 0 : turn;
}
