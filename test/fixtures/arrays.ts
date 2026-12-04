// A made-up drawing of array inserts (MINSERT): alone, mirrored and turned,
// inside blocks, of a block that holds blocks, with attributes, and the
// shape an associative array takes: an unnamed block of one insert per item.

import { type DxfDrawing, type Ent, writeDxf } from './dxf.ts';

type Insert = Extract<Ent, { kind: 'INSERT' }>;

const put = (
  block: string,
  x: number,
  y: number,
  more: Partial<Insert> = {},
): Insert => ({
  kind: 'INSERT',
  layer: '0',
  block,
  at: [x, y],
  ...more,
});

const grid = (cols: number, rows: number, cs: number, rs: number) => ({
  array: { cols, rows, cs, rs },
});

const circle: Ent = { kind: 'CIRCLE', layer: '0', center: [0, 0], radius: 50 };

export function arrayDrawing(): DxfDrawing {
  return {
    units: 4,
    layers: [
      { name: 'PIPE', color: 3 },
      { name: 'FIX', color: 2 },
    ],
    blocks: [
      { name: 'WC', entities: [circle] },
      { name: 'BASIN', entities: [circle] },
      { name: 'SHOWER', entities: [circle] },
      { name: 'BATHROOM', entities: [put('WC', 0, 0), put('BASIN', 1000, 0)] },
      // An array inside a block.
      { name: 'BENCH', entities: [put('BASIN', 0, 0, grid(3, 1, 500, 0))] },
      {
        name: 'STUB',
        entities: [
          { kind: 'LINE', layer: 'PIPE', from: [0, 0], to: [0, 1000] },
        ],
      },
      {
        name: 'TAGGED',
        entities: [
          circle,
          {
            kind: 'ATTDEF',
            layer: '0',
            tag: 'NO',
            prompt: 'Number',
            value: '',
            at: [0, 100],
            height: 90,
          },
        ],
      },
      // Four items of an associative array, and one taken out of sight.
      {
        name: '*U1',
        entities: [
          put('BASIN', 0, 0),
          put('BASIN', 700, 0),
          put('BASIN', 1400, 0),
          put('BASIN', 2100, 0),
          put('BASIN', 2800, 0, { invisible: true }),
        ],
      },
    ],
    model: [
      ...[0, 1, 2, 3, 4, 5].map((i) => put('BATHROOM', 2400 * i, 0)),
      put('BASIN', 0, 6500, grid(2, 3, 800, 900)),
      // Turned a quarter and mirrored: columns run up, rows run to the left.
      put('WC', 20000, 0, {
        ...grid(3, 2, 1000, 600),
        rotation: 90,
        scale: [-1, 1, 1],
      }),
      // Drawn from below: its coordinates are mirrored in X.
      put('SHOWER', 30000, 0, { ...grid(2, 1, 1000, 0), normal: [0, 0, -1] }),
      put('BENCH', 0, 12000),
      put('BENCH', 0, 14000, { scale: [-1, 1, 1] }),
      put('*U1', 0, 20000),
      put('BATHROOM', 40000, 0, grid(2, 1, 3000, 0)),
      put('STUB', 50000, 0, { layer: 'PIPE', ...grid(4, 2, 300, 2000) }),
      put('TAGGED', 60000, 0, {
        ...grid(2, 2, 500, 400),
        attribs: [{ tag: 'NO', value: 'V-7', at: [60000, 100], height: 90 }],
      }),
    ],
    paper: [put('BASIN', 100, 100, grid(1, 2, 0, 50))],
  };
}

export const arrayDxf = (): Buffer => writeDxf(arrayDrawing());

/** The counts a bench of ours asks for: WC 9, BASIN 12, SHOWER 4. */
export function bathroomsDxf(): Buffer {
  return writeDxf({
    units: 4,
    layers: [{ name: 'RETIRED', color: 1, frozen: true }],
    blocks: [
      { name: 'WC', entities: [circle] },
      { name: 'BASIN', entities: [circle] },
      { name: 'SHOWER', entities: [circle] },
      { name: 'BATHROOM', entities: [put('WC', 0, 0), put('BASIN', 1000, 0)] },
    ],
    model: [
      ...[0, 1, 2, 3, 4, 5].map((i) => put('BATHROOM', 2400 * i, 0)),
      ...[0, 1, 2].map((i) => put('WC', 2000 * i, 4000, { scale: [-1, 1, 1] })),
      put('BASIN', 0, 6500, grid(2, 3, 800, 900)),
      put('WC', 0, 0, { layer: 'RETIRED' }),
      ...[0, 1, 2, 3].map((i) => put('SHOWER', 1000 * i, 9500)),
    ],
    paper: [put('WC', 500, 500)],
  });
}

/**
 * Two views of one floor, 50 m apart. A draws six drains as one array and a
 * pair of pipes; B draws the six one by one, and a second array of three
 * drains A does not have.
 */
export function arrayViewsDxf(): Buffer {
  const pipes = (x: number): Ent[] =>
    [
      [0, 7000],
      [2000, 5000],
      [4000, 3000],
    ].map(([y, length]) => ({
      kind: 'LINE',
      layer: 'PIPE',
      from: [x, y as number],
      to: [x + (length as number), y as number],
    }));
  return writeDxf({
    units: 4,
    layers: [{ name: 'PIPE', color: 3 }],
    blocks: [
      { name: 'DRAIN', entities: [circle] },
      { name: '*U2', entities: [put('DRAIN', 0, 0), put('DRAIN', 400, 0)] },
    ],
    model: [
      ...pipes(0),
      put('DRAIN', 1000, 1000, grid(3, 2, 2000, 2000)),
      ...pipes(50000),
      ...[0, 1, 2].flatMap((c) =>
        [0, 1].map((r) => put('DRAIN', 51000 + 2000 * c, 1000 + 2000 * r)),
      ),
      put('DRAIN', 51000, 6000, grid(3, 1, 1000, 0)),
      put('*U2', 50000, 7000),
    ],
  });
}
