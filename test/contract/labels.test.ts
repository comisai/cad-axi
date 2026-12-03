// Labels written in pieces, as some programs export them: one text per
// piece on one baseline. All names and values here are made up.

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { type DxfDrawing, type Ent, writeDxf } from '../fixtures/dxf.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

function fixture(drawing: DxfDrawing) {
  const dir = tempDir();
  writeFileSync(join(dir, 'tags.dxf'), writeDxf(drawing));
  return async (command: string, ...args: string[]) => {
    const result = await runBinary([command, 'tags.dxf', ...args], dir);
    assert.equal(result.code, 0, result.stdout);
    assert.equal(result.stderr, '');
    return body(result.stdout);
  };
}

const LAYERS = [
  { name: 'WET-AXIS', color: 3 },
  { name: 'WET-TAGS', color: 2 },
];

const tag = (x: number, value: string, y = 300): Ent => ({
  kind: 'MTEXT',
  layer: 'WET-TAGS',
  at: [x, y],
  height: 200,
  value,
});

/** "Ø160-1.0%" and a system name, one text per piece. */
const splitTag = (y = 300): Ent[] => [
  tag(1000, 'Ø', y),
  tag(1200, '160', y),
  tag(1700, '-', y),
  tag(1880, '1.0', y),
  tag(2220, '%', y),
  tag(2520, 'ניקוז בדיקה', y),
];

it('a tag written in pieces sizes its run and reads as one line', async () => {
  const run = fixture({
    units: 4,
    layers: LAYERS,
    model: [
      { kind: 'LINE', layer: 'WET-AXIS', from: [0, 0], to: [10000, 0] },
      ...splitTag(),
      // The same piece stored twice at one point.
      tag(1200, '160'),
    ],
  });
  const sized = await run('measure', '--by', 'size', '--layer', 'WET-AXIS');
  assert.deepEqual(
    rowsOf(sized, 'sizes').map((r) => [r.group, r.size, r.length, r.basis]),
    [['WET-AXIS', 'Ø160', 10, 'label']],
  );
  assert.match(String(sized.labels), /^1 sized these runs/);
  assert.match(
    String(sized.joined),
    /6 text pieces joined into 1 label lines; 1 repeated texts/,
  );

  const lines = await run('texts', '--lines');
  assert.deepEqual(
    rowsOf(lines, 'lines').map((r) => [r.text, r.parts]),
    [['Ø 160 - 1.0 % ניקוז בדיקה', 6]],
  );
  assert.equal(String(rowsOf(lines, 'lines')[0]?.handles).split(',').length, 6);
  assert.match(String(lines.duplicates), /^1 repeated/);
  const found = await run('texts', '--lines', '--match', 'Ø 160');
  assert.equal(rowsOf(found, 'lines').length, 1);

  const runs = await run('runs', '--layer', 'WET-AXIS', '--full');
  const row = rowsOf(runs, 'runs')[0];
  assert.equal(row?.size, 'Ø160');
  assert.equal(String(row?.label_parts).split(',').length, 6);

  // Without --lines, texts lists each piece as before.
  const plain = await run('texts');
  assert.equal(rowsOf(plain, 'texts').length, 7);
});

it('pieces too far apart, or turned another way, stay apart', async () => {
  const run = fixture({
    units: 4,
    layers: LAYERS,
    model: [
      { kind: 'LINE', layer: 'WET-AXIS', from: [0, 0], to: [10000, 0] },
      // Two tags on one baseline, 3 text heights apart.
      tag(1000, 'Ø'),
      tag(1200, '110'),
      tag(1620 + 600, 'Ø'),
      tag(1620 + 800, '160'),
      // A piece turned 30 degrees beside a piece written straight.
      {
        kind: 'TEXT',
        layer: 'WET-TAGS',
        at: [6000, 2000],
        height: 200,
        value: 'Ø',
      },
      {
        kind: 'TEXT',
        layer: 'WET-TAGS',
        at: [6200, 2000],
        height: 200,
        value: '75',
        rotation: 30,
      },
    ],
  });
  const lines = await run('texts', '--lines');
  assert.deepEqual(
    rowsOf(lines, 'lines')
      .map((r) => r.text)
      .sort(),
    ['75', 'Ø', 'Ø 110', 'Ø 160'],
  );
});

const LEADER_LAYERS = [
  ...LAYERS,
  { name: 'WET-TAGS-LEADER', color: 2 },
  { name: 'DETAIL', color: 8 },
  { name: 'DUCT', color: 4 },
  { name: 'DUCT-CNTR', color: 5 },
];

const line = (
  layer: string,
  from: [number, number],
  to: [number, number],
): Ent => ({ kind: 'LINE', layer, from, to });

/** Two parallel pipes 2000 apart and a tag 3000 above the upper one. */
const twoPipes: Ent[] = [
  line('WET-AXIS', [0, 0], [10000, 0]),
  line('WET-AXIS', [0, 2000], [10000, 2000]),
  tag(1000, 'Ø', 5000),
  tag(1200, '110', 5000),
];

/** Length by size on one layer, as [size, metres, basis]. */
async function sizes(model: Ent[], layer = 'WET-AXIS') {
  const run = fixture({ units: 4, layers: LEADER_LAYERS, model });
  const doc = await run('measure', '--by', 'size', '--layer', layer);
  return {
    doc,
    rows: rowsOf(doc, 'sizes').map((r) => [r.size, r.length, r.basis]),
  };
}

it('a leader sizes the run at its far end, not the runs it crosses', async () => {
  const bare = await sizes(twoPipes);
  assert.deepEqual(bare.rows, [['unsized', 20, 'none']]);

  // From the tag's corner, across the upper pipe, down to the lower one.
  const model = [...twoPipes, line('WET-TAGS', [1000, 5000], [3000, 0])];
  const led = await sizes(model);
  assert.deepEqual(led.rows, [
    ['Ø110', 10, 'label (leader)'],
    ['unsized', 10, 'none'],
  ]);
  assert.match(
    String(led.doc.labels),
    /^1 sized these runs \(1 through a leader line\)/,
  );
  const run = fixture({ units: 4, layers: LEADER_LAYERS, model });
  const runs = await run('runs', '--layer', 'WET-AXIS', '--full');
  assert.deepEqual(
    rowsOf(runs, 'runs').map((r) => [r.size, r.basis, String(r.ends)]),
    [
      ['Ø110', 'label (leader)', '0,0 to 10000,0'],
      [null, 'none', '0,2000 to 10000,2000'],
    ],
  );
});

it('reads a bent polyline or a LEADER, on a layer named after the tag layer', async () => {
  for (const leader of [
    {
      kind: 'LWPOLYLINE',
      layer: 'WET-TAGS-LEADER',
      // An underline under the tag, then down to the pipe.
      pts: [
        [1700, 4750],
        [1000, 4750],
        [3000, 0],
      ],
    },
    {
      kind: 'LEADER',
      layer: 'WET-TAGS-LEADER',
      pts: [
        [3000, 0],
        [1000, 4750],
        [1700, 4750],
      ],
    },
    {
      kind: 'LEADER',
      layer: 'WET-TAGS',
      pts: [
        [3000, 100],
        [1000, 4900],
      ],
    },
  ] satisfies Ent[]) {
    const { rows } = await sizes([...twoPipes, leader]);
    assert.deepEqual(rows[0], ['Ø110', 10, 'label (leader)'], leader.kind);
  }
  // A line on another layer is not a leader.
  const other = await sizes([
    ...twoPipes,
    line('DETAIL', [1000, 5000], [3000, 0]),
  ]);
  assert.deepEqual(other.rows, [['unsized', 20, 'none']]);
});

it('a leader whose tip is on runs of two layers sizes neither', async () => {
  const leader = line('WET-TAGS', [1000, 5000], [3000, 0]);
  const crossed = await sizes([
    ...twoPipes,
    leader,
    line('DETAIL', [3000, -1000], [3000, 1000]),
  ]);
  assert.deepEqual(crossed.rows, [['unsized', 20, 'none']]);
  assert.match(String(crossed.doc.labels), /1 sat as close to runs of two/);
  // A line only near the tip does not compete with the run under it.
  const near = await sizes([
    ...twoPipes,
    leader,
    line('DETAIL', [3100, -1000], [3100, 1000]),
  ]);
  assert.deepEqual(near.rows[0], ['Ø110', 10, 'label (leader)']);
});

it('a pipe drawn as two edges and a centre line is one pipe', async () => {
  const model: Ent[] = [
    line('DUCT', [0, 55], [10000, 55]),
    line('DUCT', [0, -55], [10000, -55]),
    line('DUCT-CNTR', [0, 0], [10000, 0]),
    // A joint line across the pipe, on the edge layer.
    line('DUCT', [3000, -55], [3000, 55]),
    tag(1000, 'Ø', 3000),
    tag(1200, '110', 3000),
    line('WET-TAGS', [1000, 3000], [3000, 0]),
  ];
  const centre = await sizes(model, 'DUCT-CNTR');
  assert.deepEqual(centre.rows, [['Ø110', 10, 'label (leader)']]);
  // Beside the pipe, without a leader, the centre line is sized too.
  const beside = await sizes(
    [...model.slice(0, 3), tag(1000, 'Ø110', 400)],
    'DUCT-CNTR',
  );
  assert.deepEqual(beside.rows, [['Ø110', 10, 'label']]);
});

it('a pipe on the tag layer that ends at its label is still a pipe', async () => {
  const { rows } = await sizes(
    [line('WET-TAGS', [900, 100], [10000, 100]), tag(1000, 'Ø110', 400)],
    'WET-TAGS',
  );
  assert.deepEqual(rows, [['Ø110', 9.1, 'label']]);
});
