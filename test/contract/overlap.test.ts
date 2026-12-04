import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { type DxfDrawing, type Ent, writeDxf } from '../fixtures/dxf.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

function fixture(drawing: DxfDrawing) {
  const dir = tempDir();
  writeFileSync(join(dir, 'views.dxf'), writeDxf(drawing));
  const raw = (...args: string[]) =>
    runBinary(['overlap', 'views.dxf', ...args], dir);
  const run = async (...args: string[]) => {
    const result = await raw(...args);
    assert.equal(result.code, 0, result.stdout);
    assert.equal(result.stderr, '');
    return body(result.stdout);
  };
  return { dir, raw, run };
}

const line = (x0: number, y0: number, x1: number, y1: number): Ent => ({
  kind: 'LINE',
  layer: 'WET-AXIS',
  from: [x0, y0],
  to: [x1, y1],
});
const drain = (x: number, y: number): Ent => ({
  kind: 'INSERT',
  layer: 'WET-FIXT',
  block: 'DRAIN',
  at: [x, y],
});

const A = '0,0,20000,20000';
const B = '50000,0,70000,20000';
/** One floor drawn twice, as a floor view and a slab view 50 m apart. */
function views(): Ent[] {
  const view = (dx: number): Ent[] => [
    line(1000 + dx, 1000, 11000 + dx, 1000),
    line(1000 + dx, 3000, 1000 + dx, 9000),
    line(3000 + dx, 5000, 7000 + dx, 5000),
    drain(2000 + dx, 2000),
    drain(8000 + dx, 6000),
  ];
  return [
    ...view(0),
    ...view(50000),
    // Only in the slab view: 5 m of pipe and one drain.
    line(52000, 15000, 57000, 15000),
    drain(60000, 12000),
    // Another layer, never compared with the pipes.
    {
      kind: 'LINE',
      layer: 'WALL',
      from: [0, 19000],
      to: [20000, 19000],
    },
  ];
}

const DRAWING: DxfDrawing = {
  units: 4,
  layers: [
    { name: 'WET-AXIS', color: 3 },
    { name: 'WET-FIXT', color: 2 },
    { name: 'WALL', color: 7 },
  ],
  blocks: [
    {
      name: 'DRAIN',
      entities: [{ kind: 'CIRCLE', layer: '0', center: [0, 0], radius: 100 }],
    },
  ],
  model: views(),
};

it('nets a repeated view: finds the shift and gives what only B adds', async () => {
  const { dir, run } = fixture(DRAWING);
  const r = await run(
    '--region',
    A,
    '--region',
    B,
    '--layer',
    'WET-AXIS',
    '--save',
    'b-only.json',
  );
  assert.equal(r.shift, '50000,0');
  assert.match(
    String(r.shift_basis),
    /^found by 5 matching segments and inserts; the next shift has [01]/,
  );
  assert.deepEqual(rowsOf(r, 'groups'), [
    { group: 'WET-AXIS', length_a: 20, length_b: 25, shared: 20, b_only: 5 },
  ]);
  assert.deepEqual(rowsOf(r, 'blocks'), [
    { block: 'DRAIN', inserts_a: 2, inserts_b: 3, shared: 2, b_only: 1 },
  ]);
  const saved = JSON.parse(readFileSync(join(dir, 'b-only.json'), 'utf8'));
  assert.equal(saved.shift[0], 50000);
  assert.equal(saved.b_only.length, 1);
  assert.equal(saved.b_only[0].layer, 'WET-AXIS');
  assert.equal(saved.b_only[0].length, 5);
  assert.match(saved.b_only[0].h, /^[0-9A-F]+$/);
  assert.deepEqual(
    saved.b_only_inserts.map((i: { block: string }) => i.block),
    ['DRAIN'],
  );

  // A given shift is used as given; without --layer every layer is a group.
  const given = await run('--region', A, '--region', B, '--shift', '50000,0');
  assert.equal(given.shift_basis, 'given');
  assert.deepEqual(
    rowsOf(given, 'groups').map((g) => [g.group, g.length_b, g.b_only]),
    [
      ['WET-AXIS', 25, 5],
      // The drains' circles, drawn on layer 0 inside the block.
      ['WET-FIXT', 1.885, 0.628],
      ['WALL', 0, 0],
    ],
  );
  const grouped = await run(
    '--region',
    A,
    '--region',
    B,
    '--group',
    'drainage=WET-AXIS+WALL',
    '--tolerance',
    '50',
  );
  assert.deepEqual(rowsOf(grouped, 'groups'), [
    { group: 'drainage', length_a: 40, length_b: 25, shared: 20, b_only: 5 },
  ]);
});

it('takes the shift from two viewports that print on the same place', async () => {
  const { dir, run } = fixture({
    ...DRAWING,
    paper: [
      {
        kind: 'VIEWPORT',
        layer: '0',
        center: [150, 100],
        width: 200,
        height: 200,
        viewHeight: 20000,
        viewCenter: [10000, 10000],
      },
      {
        kind: 'VIEWPORT',
        layer: '0',
        center: [150, 100],
        width: 200,
        height: 200,
        viewHeight: 20000,
        viewCenter: [60000, 10000],
      },
    ],
  });
  const r = await run('--region', A, '--region', B, '--layer', 'WET-AXIS');
  assert.equal(r.shift, '50000,0');
  assert.match(
    String(r.shift_basis),
    /^viewports [0-9A-F]+ and [0-9A-F]+ print on the same place$/,
  );
  const reversed = await run('--region', B, '--region', A);
  assert.equal(reversed.shift, '-50000,0');
  const info = body(
    (await runBinary(['info', 'views.dxf', '--full'], dir)).stdout,
  );
  assert.ok(
    (info.help as string[]).some((h) => /^Run `cad-axi overlap /.test(h)),
    'info --full points at overlap for views that print on the same place',
  );
});

it('refuses, never prints a zero, when the views share nothing or the shift is unclear', async () => {
  const { raw } = fixture({
    ...DRAWING,
    model: [
      ...views(),
      // A third box with pipes of other lengths.
      line(101000, 1000, 108000, 1000),
      line(101000, 3000, 101000, 5500),
      // A fourth box: three equal pipes 1 m apart, a repeating grid.
      line(150000, 0, 155000, 0),
      line(150000, 1000, 155000, 1000),
      line(150000, 2000, 155000, 2000),
      line(200000, 0, 205000, 0),
      line(200000, 1000, 205000, 1000),
      line(200000, 2000, 205000, 2000),
    ],
  });
  const none = await raw(
    '--region',
    A,
    '--region',
    '100000,0,120000,20000',
    '--layer',
    'WET-AXIS',
  );
  assert.equal(none.code, 1, none.stdout);
  assert.equal(body(none.stdout).code, 'no_overlap');
  assert.match(
    String(body(none.stdout).message),
    /share no geometry at any shift/,
  );

  const wrong = await raw('--region', A, '--region', B, '--shift', '1234,0');
  assert.equal(wrong.code, 1, wrong.stdout);
  assert.equal(body(wrong.stdout).code, 'no_overlap');

  const grid = await raw(
    '--region',
    '149000,-500,156000,2500',
    '--region',
    '199000,-500,206000,2500',
  );
  assert.equal(grid.code, 1, grid.stdout);
  assert.equal(body(grid.stdout).code, 'no_overlap');
  assert.match(String(body(grid.stdout).message), /--shift/);

  const one = await raw('--region', A, '--layer', 'WET-AXIS');
  assert.equal(one.code, 2, one.stdout);
  assert.equal(body(one.stdout).code, 'usage');
});

const insert = (block: string, x: number, y: number): Ent => ({
  kind: 'INSERT',
  layer: 'WET-FIXT',
  block,
  at: [x, y],
});
const marks = (...names: string[]) =>
  names.map((name) => ({
    name,
    entities: [
      { kind: 'CIRCLE', layer: '0', center: [0, 0], radius: 100 } as Ent,
    ],
  }));

it('matches per-view block names on a drawing with only a few of them', async () => {
  // Three drains: view A shows two, view B shows those two and one more.
  // Every view names its block after itself, far fewer than 20 names.
  const { dir, run } = fixture({
    ...DRAWING,
    blocks: marks(
      'Floor Drain-1001-FLOOR',
      'Floor Drain-1001-SLAB',
      'Floor Drain-V7-SLAB',
    ),
    model: [
      ...views().filter((e) => e.kind === 'LINE'),
      insert('Floor Drain-1001-FLOOR', 2000, 2000),
      insert('Floor Drain-1001-FLOOR', 8000, 6000),
      insert('Floor Drain-1001-SLAB', 52000, 2000),
      insert('Floor Drain-1001-SLAB', 58000, 6000),
      insert('Floor Drain-V7-SLAB', 60000, 12000),
    ],
  });
  const r = await run(
    '--region',
    A,
    '--region',
    B,
    '--layer',
    'WET-AXIS',
    '--save',
    'b-only.json',
  );
  assert.equal(r.shift, '50000,0');
  // The two drains vote for the shift with the three pipes.
  assert.match(String(r.shift_basis), /^found by 5 matching/);
  assert.match(String(r.blocks_by), /^family/);
  assert.deepEqual(rowsOf(r, 'blocks'), [
    {
      block: 'Floor Drain',
      inserts_a: 2,
      inserts_b: 3,
      shared: 2,
      b_only: 1,
    },
  ]);
  const [row] = rowsOf(r, 'blocks');
  assert.equal(Number(row?.inserts_a) + Number(row?.b_only), 3);
  const saved = JSON.parse(readFileSync(join(dir, 'b-only.json'), 'utf8'));
  assert.deepEqual(
    saved.b_only_inserts.map((i: { block: string; family: string }) => [
      i.block,
      i.family,
    ]),
    [['Floor Drain-V7-SLAB', 'Floor Drain']],
  );
});

it('keeps names whole that only look like per-view names', async () => {
  // A short number is a size, not an element id.
  const { run } = fixture({
    ...DRAWING,
    blocks: marks('Door-90-LEFT', 'Door-90-RIGHT'),
    model: [
      ...views().filter((e) => e.kind === 'LINE'),
      insert('Door-90-LEFT', 2000, 2000),
      insert('Door-90-RIGHT', 52000, 2000),
    ],
  });
  const r = await run('--region', A, '--region', B, '--layer', 'WET-AXIS');
  assert.equal(r.blocks_by, undefined);
  assert.deepEqual(
    rowsOf(r, 'blocks').map((b) => [b.block, b.shared, b.b_only]),
    [
      ['Door-90-RIGHT', 0, 1],
      ['Door-90-LEFT', 0, 0],
    ],
  );
});

it('matches the inserts of one family across views named after the view', async () => {
  // A building-model export names a block after its family, element id and
  // view, so one drain has a different block in each view.
  const named = (block: string, x: number, y: number): Ent => ({
    kind: 'INSERT',
    layer: 'WET-FIXT',
    block,
    at: [x, y],
  });
  const filler = (view: string) =>
    Array.from({ length: 20 }, (_, i) => ({
      name: `Filler ${i}-${100 + i}-${view}`,
      entities: [{ kind: 'POINT', layer: '0', at: [0, 0] } as Ent],
    }));
  const circle: Ent[] = [
    { kind: 'CIRCLE', layer: '0', center: [0, 0], radius: 100 },
  ];
  const { run } = fixture({
    ...DRAWING,
    blocks: [
      { name: 'Drain - Type A-1001-FLOOR', entities: circle },
      { name: 'Drain - Type A-V22-FLOOR', entities: circle },
      { name: 'Drain - Type A-1001-SLAB', entities: circle },
      { name: 'Drain - Type A-V22-SLAB', entities: circle },
      ...filler('FLOOR'),
      ...filler('SLAB'),
    ],
    model: [
      ...views().filter((e) => e.kind === 'LINE'),
      named('Drain - Type A-1001-FLOOR', 2000, 2000),
      named('Drain - Type A-1001-FLOOR', 8000, 6000),
      named('Drain - Type A-V22-FLOOR', 4000, 8000),
      named('Drain - Type A-1001-SLAB', 52000, 2000),
      named('Drain - Type A-1001-SLAB', 58000, 6000),
      named('Drain - Type A-V22-SLAB', 54000, 8000),
      named('Drain - Type A-V22-SLAB', 60000, 12000),
    ],
  });
  const r = await run('--region', A, '--region', B, '--layer', 'WET-AXIS');
  assert.equal(r.shift, '50000,0');
  assert.match(String(r.blocks_by), /^family/);
  assert.deepEqual(rowsOf(r, 'blocks'), [
    {
      block: 'Drain - Type A',
      inserts_a: 3,
      inserts_b: 4,
      shared: 3,
      b_only: 1,
    },
  ]);
});
