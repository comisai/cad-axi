// Invented symbols whose drawn boxes have known answers, each case on its own
// blocks and far from the others: exact and shifted duplicates, items stacked
// on purpose, turned, scaled and nested inserts, and names and insertion
// points as a Revit export writes them. Millimetres.

import { type Ent, writeDxf } from './dxf.ts';

const rect = (
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  layer = '0',
): Ent => ({
  kind: 'LWPOLYLINE',
  layer,
  pts: [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ],
  closed: true,
});

type Insert = Extract<Ent, { kind: 'INSERT' }>;

const insert = (
  block: string,
  x: number,
  y: number,
  more: Partial<Insert> = {},
): Insert => ({ kind: 'INSERT', layer: 'ITEMS', block, at: [x, y], ...more });

const tag = (value: string, x: number, y: number): Partial<Insert> => ({
  attribs: [{ tag: 'MARK', value, at: [x, y], height: 20 }],
});

export function overlapInsertsDxf(): Buffer {
  return writeDxf({
    units: 4,
    layers: [
      { name: 'ITEMS', color: 4 },
      { name: 'OTHER', color: 5 },
      { name: 'CLEARANCE', color: 1, frozen: true },
    ],
    blocks: [
      { name: 'DRAIN', entities: [rect(-100, -100, 100, 100)] },
      {
        name: 'HEAD',
        entities: [{ kind: 'CIRCLE', layer: '0', center: [0, 0], radius: 50 }],
      },
      { name: 'CHAIN', entities: [rect(0, 0, 100, 100)] },
      { name: 'TANK', entities: [rect(0, 0, 800, 800)] },
      { name: 'SOCKET', entities: [rect(0, 0, 80, 80)] },
      { name: 'UNIT', base: [10, 0], entities: [rect(0, 0, 100, 40)] },
      {
        name: 'ARCH',
        entities: [
          {
            kind: 'ARC',
            layer: '0',
            center: [0, 0],
            radius: 100,
            start: 0,
            end: 180,
          },
        ],
      },
      { name: 'GRILLE', entities: [rect(0, 0, 1000, 100)] },
      { name: 'BAKED', entities: [diagonal(0, 0)] },
      { name: 'PUMP', entities: [rect(0, 0, 50, 20)] },
      {
        name: 'ASSEMBLY',
        entities: [
          {
            ...insert('PUMP', 100, 0, { rotation: 90, scale: [2, 2, 2] }),
            layer: '0',
          },
        ],
      },
      {
        name: 'DESK',
        entities: [
          rect(0, 0, 200, 200),
          rect(-2000, -2000, 2200, 2200, 'CLEARANCE'),
        ],
      },
      {
        name: 'NOTE',
        entities: [
          { kind: 'TEXT', layer: '0', at: [0, 0], height: 50, value: 'N' },
        ],
      },
      // A Revit export draws different items from one insertion point.
      { name: 'Basin - 600-1000001-PLAN', entities: [rect(0, 0, 600, 400)] },
      { name: 'Basin - 600-1000002-PLAN', entities: [rect(4, 3, 604, 403)] },
      {
        name: 'Basin - 600-1000003-PLAN',
        entities: [rect(2000, 0, 2600, 400)],
      },
      { name: 'Mirror - 600-1000004-PLAN', entities: [rect(0, 0, 600, 400)] },
      // Sizes, not element ids.
      { name: 'Valve-2000-PLAN', entities: [rect(0, 0, 90, 90)] },
      { name: 'Valve-3000-PLAN', entities: [rect(0, 0, 90, 90)] },
      // Two lengths of one channel, drawn away from each other.
      {
        name: 'Channel - 200-1000011-PLAN',
        entities: [rect(0, -100, 1200, 100)],
      },
      {
        name: 'Channel - 200-1000012-PLAN',
        entities: [rect(0, -100, 700, 100)],
      },
    ],
    model: [
      insert('DRAIN', 0, 0),
      insert('DRAIN', 0, 0, { layer: 'OTHER' }),
      insert('DRAIN', 5000, 0),

      insert('HEAD', 0, 10000),
      insert('HEAD', 4, 10003),
      insert('HEAD', 3000, 10000),

      // Each covers the next by 88%, the first and last by 76%.
      insert('CHAIN', 0, 20000),
      insert('CHAIN', 12, 20000),
      insert('CHAIN', 24, 20000),

      insert('TANK', 0, 30000),
      { ...insert('TANK', 0, 30000), at: [0, 30000, 2500] },

      insert('SOCKET', 0, 40000, tag('S1', 0, 40000)),
      insert('SOCKET', 0, 40000, tag('S2', 0, 40000)),
      insert('SOCKET', 1000, 40000, tag('S3', 1000, 40000)),
      insert('SOCKET', 1000, 40000, tag('S3', 1000, 40000)),

      insert('UNIT', 20000, 0, { rotation: 90, scale: [2, 1, 1] }),
      insert('UNIT', 20000, 5000, { rotation: 30, scale: [2, 2, 2] }),
      insert('UNIT', 20003, 5002, { rotation: 30, scale: [2, 2, 2] }),
      insert('UNIT', 20000, 5000, { rotation: 30, scale: [1, 1, 1] }),
      insert('ARCH', 25000, 0, { rotation: 45 }),

      // Side by side at 45 degrees: the upright boxes share 83%.
      insert('GRILLE', 30000, 10000, { rotation: 45 }),
      insert('GRILLE', 30000 - 70.711, 10000 + 70.711, { rotation: 45 }),
      insert('BAKED', 35000, 10000),
      insert('BAKED', 35000 - 70.711, 10000 + 70.711),

      insert('ASSEMBLY', 30000, 0, { rotation: 90 }),
      insert('PUMP', 30000, 100, { rotation: 180, scale: [2, 2, 2] }),

      insert('DESK', 40000, 0),
      insert('DESK', 40300, 0),

      insert('NOTE', 45000, 0),
      insert('NOTE', 45000, 0),

      insert('Basin - 600-1000001-PLAN', 50000, 0),
      insert('Basin - 600-1000002-PLAN', 50000, 0),
      insert('Basin - 600-1000003-PLAN', 50000, 0),
      insert('Mirror - 600-1000004-PLAN', 50000, 0),
      insert('Valve-2000-PLAN', 50000, 5000),
      insert('Valve-3000-PLAN', 50000, 5000),

      insert('Channel - 200-1000011-PLAN', 60000, 0, { rotation: 270 }),
      insert('Channel - 200-1000012-PLAN', 60000, 12, { rotation: 90 }),
    ],
    // The same block at the same numbers on a sheet is another place.
    paper: [insert('HEAD', 3000, 10000)],
  });
}

/** A 1000 x 100 bar at 45 degrees, drawn so in the block itself. */
function diagonal(x: number, y: number): Ent {
  const k = Math.SQRT1_2;
  const turn = (u: number, v: number): [number, number] => [
    x + k * (u - v),
    y + k * (u + v),
  ];
  return {
    kind: 'LWPOLYLINE',
    layer: '0',
    pts: [turn(0, 0), turn(1000, 0), turn(1000, 100), turn(0, 100)],
    closed: true,
  };
}

/** An array of heads, and one head more on its second instance. */
export function overlapArrayDxf(columns = 3, rows = 1): Buffer {
  return writeDxf({
    units: 4,
    layers: [{ name: 'ITEMS', color: 4 }],
    blocks: [{ name: 'HEAD', entities: [rect(-50, -50, 50, 50)] }],
    model: [
      insert('HEAD', 0, 0, {
        array: { cols: columns, rows, cs: 1000, rs: 1000 },
      }),
      insert('HEAD', 1002, 0),
    ],
  });
}
