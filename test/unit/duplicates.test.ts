import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
  type Block,
  type Drawing,
  type Entity,
  emptyDrawing,
} from '../../src/model/drawing.ts';
import { itemFamilies } from '../../src/model/families.ts';
import { IDENTITY, type Mat, translate } from '../../src/model/geometry.ts';
import { DrawnBoxes } from '../../src/takeoff/boxes.ts';
import {
  type Candidate,
  compareInserts,
  sharedPart,
} from '../../src/takeoff/duplicates.ts';

const box = (x0: number, y0: number, x1: number, y1: number) => ({
  x0,
  y0,
  x1,
  y1,
});

it('shares the part of the larger box, and lengths when both are flat', () => {
  assert.equal(sharedPart(box(0, 0, 10, 10), box(0, 0, 10, 10)), 1);
  assert.equal(sharedPart(box(0, 0, 10, 10), box(5, 0, 15, 10)), 0.5);
  // A small item inside a large one does not cover it.
  assert.equal(sharedPart(box(0, 0, 10, 10), box(0, 0, 5, 5)), 0.25);
  assert.equal(sharedPart(box(0, 0, 10, 0), box(1, 0, 11, 0)), 0.9);
  assert.equal(sharedPart(box(0, 0, 10, 0), box(0, 1, 10, 1)), 0);
  assert.equal(sharedPart(box(0, 0, 10, 0), box(0, 0, 10, 10)), 0);
});

it('reads one family only from names that differ by an element id', () => {
  const key = (names: string[]) => {
    const f = itemFamilies(names);
    return names.map((n) => f.get(n)?.key);
  };
  const same = (a: string, b: string, more: string[] = []) => {
    const [x, y] = key([a, b, ...more]);
    return x === y;
  };
  assert.ok(same('Tap - A-1234567-PLAN', 'Tap - A-7654321-PLAN'));
  assert.ok(same('Tap - A-V1-PLAN', 'Tap - A-V22-PLAN'));
  assert.ok(!same('Tap - A-1234567-PLAN', 'Tap - B-7654321-PLAN'));
  assert.ok(!same('Valve-2000-PLAN', 'Valve-3000-PLAN'));
  assert.ok(!same('Valve-50', 'Valve-80'));
  // Another suffix is a view only when the drawing shows it is one.
  const [a, b] = ['Tap - A-1234567-PLAN', 'Tap - A-1234567-SLAB'];
  assert.ok(!same(a, b));
  const views = ['PLAN', 'SLAB'].flatMap((v) =>
    Array.from({ length: 20 }, (_, i) => `Filler ${i}-${200000 + i}-${v}`),
  );
  assert.ok(same(a, b, views));
  assert.ok(
    !same('Valve-2000-PLAN', 'Valve-3000-PLAN', views),
    'a size stays a size in a drawing with views',
  );
});

/** A drawing with one block of one line, or of many. */
function drawing(entities: Entity[]): Drawing {
  const d = emptyDrawing();
  d.blocks.set('B', { name: 'B', base: [0, 0, 0] } as unknown as Block);
  d.byOwner.set('B', entities);
  return d;
}

const diagonal = {
  h: '1',
  kind: 'LINE',
  layer: '0',
  a: [0, 0, 0],
  b: [10, 10, 0],
} as unknown as Entity;

const candidate = (m: Mat): Candidate => ({
  placement: { block: 'B', m, zeroHidden: false },
  key: 'B',
  family: 'B',
  at: [m[3] as number, m[7] as number, 0],
  attributes: '[]',
});

it('compares a full sheet of inserts, and gives up on a pile of them', () => {
  const sheet = Array.from({ length: 100_000 }, (_, i) =>
    candidate(translate([(i % 400) * 100, Math.floor(i / 400) * 100, 0])),
  );
  const d = drawing([diagonal]);
  const fine = compareInserts(
    [...sheet, candidate(translate([0.5, 0.5, 0]))],
    new DrawnBoxes(d),
  );
  assert.equal(fine.refused, undefined);
  assert.deepEqual(
    fine.groups.map((g) => [g.finding, g.members.length]),
    [['duplicate', 2]],
  );
  const heap = Array.from({ length: 500 }, () => candidate(IDENTITY));
  assert.equal(
    compareInserts(heap, new DrawnBoxes(d)).groups[0]?.members.length,
    500,
  );
  const pile = Array.from({ length: 10_000 }, () => candidate(IDENTITY));
  const stopped = compareInserts(pile, new DrawnBoxes(d));
  assert.match(String(stopped.refused), /lie together/);
  assert.deepEqual(stopped.groups, []);
});

it('gives no box, rather than part of one, past the geometry bound', () => {
  const boxes = new DrawnBoxes(drawing([diagonal, diagonal, diagonal]), 2);
  const two = [candidate(IDENTITY), candidate(IDENTITY)];
  assert.match(String(compareInserts(two, boxes).refused), /geometry/);
  assert.equal(boxes.exhausted, true);
});
