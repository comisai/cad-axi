// Array inserts. One INSERT with columns and rows (a MINSERT) stands for
// columns x rows references, each at its own place: the spacings follow the
// insert's rotation and extrusion, not its scale.

import { AxiError } from '../errors.ts';
import type { Drawing, Entity, P3 } from './drawing.ts';
import { apply, IDENTITY, insertMatrix, type Mat } from './geometry.ts';

/** Instances one command places one by one, over all the arrays it reads. */
export const MAX_INSTANCES = 1_000_000;

export function arraySize(e: Entity): { columns: number; rows: number } {
  return {
    columns: Math.max(1, e.cols ?? 1),
    rows: Math.max(1, e.rows ?? 1),
  };
}

/** The block references an INSERT stands for. */
export function instanceCount(e: Entity): number {
  const { columns, rows } = arraySize(e);
  return columns * rows;
}

/**
 * Whether any insert of the drawing is an array. Counts of inserts inside
 * other blocks are given unasked only then, so a drawing without arrays is
 * answered with the stored counts alone.
 */
export function holdsArrays(d: Drawing): boolean {
  return d.entities.some((e) => e.kind === 'INSERT' && instanceCount(e) > 1);
}

export interface Instance {
  /** From 0. */
  column: number;
  row: number;
  /** Its insertion point, in world coordinates when `m` is the owner's. */
  at: P3;
}

/** The insertion point of one instance, in the coordinates of the owner. */
export function instancePoint(e: Entity, column: number, row: number): P3 {
  return apply(insertMatrix(e, [0, 0, 0], column, row), [0, 0, 0]);
}

/** Returns a placer that refuses once a command has placed too many. */
export function placer() {
  let placed = 0;
  return (e: Entity, m: Mat = IDENTITY): Instance[] => {
    const { columns, rows } = arraySize(e);
    // A plain insert costs nothing: only arrays count against the bound.
    if (columns * rows > 1) placed += columns * rows;
    if (placed > MAX_INSTANCES)
      throw new AxiError(
        'too_large',
        'The array inserts hold more instances than this tool places one by one. `cad-axi query <file> --count` without --region counts them.',
      );
    const out: Instance[] = [];
    for (let column = 0; column < columns; column++)
      for (let row = 0; row < rows; row++)
        out.push({
          column,
          row,
          at: apply(m, instancePoint(e, column, row)),
        });
    return out;
  };
}
