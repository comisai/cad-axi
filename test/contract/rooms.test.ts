// Rooms closed by wall lines: a sheet exported from a building model draws
// no room outlines, only wall faces, door sills and room names. All names
// and values here are made up.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { type DxfDrawing, type Ent, writeDxf } from '../fixtures/dxf.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

function fixture(drawing: DxfDrawing) {
  const dir = tempDir();
  writeFileSync(join(dir, 'rooms.dxf'), writeDxf(drawing));
  const run = async (...args: string[]) => {
    const result = await runBinary(['area', 'rooms.dxf', ...args], dir);
    return { ...result, doc: result.code === 0 ? body(result.stdout) : {} };
  };
  return { run, dir };
}

const LAYERS = [
  { name: 'X-WALL', color: 7 },
  { name: 'X-DOOR', color: 4 },
  { name: 'X-ROOM-TAG', color: 2 },
  { name: 'X-NOTE', color: 3 },
];

const line = (
  layer: string,
  from: [number, number],
  to: [number, number],
): Ent => ({ kind: 'LINE', layer, from, to });

const tag = (
  at: [number, number],
  value: string,
  layer = 'X-ROOM-TAG',
): Ent => ({
  kind: 'TEXT',
  layer,
  at,
  height: 200,
  value,
});

/**
 * Three rooms of 2 by 3 m clear, side by side, inside walls 200 thick drawn
 * as their two faces. Room 3 has a 0.9 m door in its right wall: two jamb
 * lines, and its sill on X-DOOR only when `sill` is set.
 */
function threeRooms(sill: boolean): Ent[] {
  const w = 'X-WALL';
  const out: Ent[] = [
    // The outer faces.
    line(w, [0, 0], [6800, 0]),
    line(w, [6800, 0], [6800, 1000]),
    line(w, [6800, 1900], [6800, 3400]),
    line(w, [6800, 3400], [0, 3400]),
    line(w, [0, 3400], [0, 0]),
  ];
  // Each room's clear faces.
  for (const x of [200, 2400]) {
    out.push(
      line(w, [x, 200], [x + 2000, 200]),
      line(w, [x + 2000, 200], [x + 2000, 3200]),
      line(w, [x + 2000, 3200], [x, 3200]),
      line(w, [x, 3200], [x, 200]),
    );
  }
  out.push(
    line(w, [4600, 200], [6600, 200]),
    line(w, [6600, 200], [6600, 1000]),
    line(w, [6600, 1900], [6600, 3200]),
    line(w, [6600, 3200], [4600, 3200]),
    line(w, [4600, 3200], [4600, 200]),
    // The door's jambs, across the wall.
    line(w, [6600, 1000], [6800, 1000]),
    line(w, [6600, 1900], [6800, 1900]),
  );
  if (sill) out.push(line('X-DOOR', [6600, 1000], [6600, 1900]));
  out.push(
    tag([900, 1600], 'STORE-1'),
    tag([3100, 1600], 'STORE-2'),
    tag([5300, 1600], 'STORE-3'),
  );
  return out;
}

it('measures rooms closed by wall lines, and says which are open', async () => {
  const { run, dir } = fixture({
    units: 4,
    layers: LAYERS,
    model: threeRooms(true),
  });
  // Walls only: the door has no sill, so room 3 is open to the outside.
  const open = await run(
    '--rooms',
    '--walls',
    'X-WALL',
    '--tags',
    'X-ROOM-TAG',
    '--save',
    'rooms.json',
  );
  assert.equal(open.code, 0, open.stdout);
  assert.deepEqual(
    rowsOf(open.doc, 'rooms').map((r) => [r.name, r.area_m2, r.basis, r.face]),
    [
      ['STORE-1', 6, 'walls', 'clear'],
      ['STORE-2', 6, 'walls', 'clear'],
      ['STORE-3', null, 'none', null],
    ],
  );
  assert.equal(rowsOf(open.doc, 'rooms')[2]?.reason, 'no closed face');
  assert.match(String(open.doc.summary), /2 of 3 rooms measured/);
  assert.match(String(open.doc.total), /not summed/);
  const saved = JSON.parse(readFileSync(join(dir, 'rooms.json'), 'utf8'));
  assert.equal(saved.rooms.length, 3);
  assert.equal(saved.rooms[0].handles.length, 4);
  assert.deepEqual(saved.rooms[0].bbox, [200, 200, 2200, 3200]);

  // The sill on a --walls layer closes room 3.
  const closed = await run(
    '--rooms',
    '--walls',
    'X-WALL',
    '--walls',
    'X-DOOR',
    '--tags',
    'X-ROOM-TAG',
  );
  assert.equal(closed.code, 0, closed.stdout);
  assert.deepEqual(
    rowsOf(closed.doc, 'rooms').map((r) => [r.name, r.area_m2]),
    [
      ['STORE-1', 6],
      ['STORE-2', 6],
      ['STORE-3', 6],
    ],
  );
});

it('two tags in one face, a column, a split tag and a region', async () => {
  const w = 'X-WALL';
  const square = (x: number, y: number, s: number): Ent => ({
    kind: 'LWPOLYLINE',
    layer: w,
    closed: true,
    pts: [
      [x, y],
      [x + s, y],
      [x + s, y + s],
      [x, y + s],
    ],
  });
  const { run } = fixture({
    units: 4,
    layers: LAYERS,
    blocks: [
      // Walls inside a block, as a linked model is exported.
      {
        name: 'LINKED',
        entities: [
          square(0, 0, 4000),
          square(10000, 0, 3000),
          square(0, 10000, 3000),
        ],
      },
    ],
    model: [
      { kind: 'INSERT', layer: '0', block: 'LINKED', at: [0, 0] },
      // A 0.4 m column in the first room, on the wall layer.
      square(1800, 1800, 400),
      // The first room's name in two pieces on one baseline.
      tag([500, 500], 'PUMP'),
      tag([1300, 500], 'ROOM'),
      // A note on another layer, left out by --tags.
      tag([500, 3000], 'SEE NOTE', 'X-NOTE'),
      // Two names in the second room: it is one face, so neither is measured.
      tag([10500, 500], 'HALL'),
      tag([10500, 2500], 'LOBBY'),
      // A name in no face at all.
      tag([20000, 20000], 'YARD'),
      // A room tag of two lines, a number over a name, is one tag.
      tag([1000, 11500], 'S-12'),
      tag([1040, 11160], 'STORE'),
    ],
  });
  const result = await run('--rooms', '--walls', w, '--tags', 'X-ROOM-TAG');
  assert.equal(result.code, 0, result.stdout);
  const rows = rowsOf(result.doc, 'rooms');
  assert.deepEqual(
    rows.map((r) => [r.name, r.area_m2, r.reason ?? null]),
    [
      ['PUMP ROOM', 15.84, null],
      ['HALL', null, 'open to LOBBY'],
      ['LOBBY', null, 'open to HALL'],
      ['YARD', null, 'no closed face'],
      ['S-12 / STORE', 9, null],
    ],
  );
  // Single wall lines: the area is to the drawn line, not a clear face.
  assert.equal(rows[0]?.face, 'drawn line');

  const region = await run(
    '--rooms',
    '--walls',
    w,
    '--tags',
    'X-ROOM-TAG',
    '--region',
    '-100,-100,4100,4100',
  );
  assert.equal(region.code, 0, region.stdout);
  assert.deepEqual(
    rowsOf(region.doc, 'rooms').map((r) => r.name),
    ['PUMP ROOM'],
  );

  const matched = await run(
    '--rooms',
    '--walls',
    w,
    '--tags',
    'X-ROOM-TAG',
    '--match',
    '^(HALL|PUMP|S-12)',
  );
  assert.deepEqual(
    rowsOf(matched.doc, 'rooms').map((r) => [r.name, r.area_m2]),
    [
      ['PUMP ROOM', 15.84],
      ['HALL', 9],
      ['S-12 / STORE', 9],
    ],
  );
});

it('--rooms needs walls and tags, and they need --rooms', async () => {
  const { run } = fixture({
    units: 4,
    layers: LAYERS,
    model: threeRooms(false),
  });
  const missing = await run('--rooms', '--walls', 'X-WALL');
  assert.equal(missing.code, 2, missing.stdout);
  assert.match(missing.stdout, /--tags/);
  const stray = await run('--walls', 'X-WALL');
  assert.equal(stray.code, 2, stray.stdout);
  assert.match(stray.stdout, /--rooms/);
  const unknown = await run(
    '--rooms',
    '--walls',
    'NOPE',
    '--tags',
    'X-ROOM-TAG',
  );
  assert.notEqual(unknown.code, 0);
});
