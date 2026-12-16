// Pipe-end X marks: some programs draw a pipe that turns up or down, or ends,
// as two equal short lines crossing at their midpoints, on the centreline
// layer. They are not pipe. All names and values here are made up.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { type DxfDrawing, type Ent, writeDxf } from '../fixtures/dxf.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

function fixture(drawing: DxfDrawing) {
  const dir = tempDir();
  writeFileSync(join(dir, 'marks.dxf'), writeDxf(drawing));
  const run = async (command: string, ...args: string[]) => {
    const result = await runBinary([command, 'marks.dxf', ...args], dir);
    assert.equal(result.code, 0, result.stdout);
    assert.equal(result.stderr, '');
    return body(result.stdout);
  };
  return { run, dir };
}

const LAYERS = [
  { name: 'WET-AXIS', color: 3 },
  { name: 'WET-TAGS', color: 2 },
];

/** Two lines of `length` crossing at their midpoints at `at`, at 45°. */
function cross(at: [number, number], length: number, turn = 45): Ent[] {
  const line = (deg: number): Ent => {
    const r = (deg * Math.PI) / 180;
    const dx = (Math.cos(r) * length) / 2;
    const dy = (Math.sin(r) * length) / 2;
    return {
      kind: 'LINE',
      layer: 'WET-AXIS',
      from: [at[0] - dx, at[1] - dy],
      to: [at[0] + dx, at[1] + dy],
    };
  };
  return [line(turn), line(turn + 90)];
}

const pipe: Ent = {
  kind: 'LINE',
  layer: 'WET-AXIS',
  from: [0, 0],
  to: [10000, 0],
};

it('overlap nets the same pipe as measure and preserves each excluded pair', async () => {
  const { run, dir } = fixture({
    units: 4,
    layers: LAYERS,
    model: [
      pipe,
      ...cross([10000, 0], 200),
      { kind: 'LINE', layer: 'WET-AXIS', from: [20000, 0], to: [32000, 0] },
      ...cross([32000, 0], 150),
    ],
  });
  const args = [
    '--region',
    '-500,-500,10500,500',
    '--region',
    '19500,-500,32500,500',
    '--shift',
    '20000,0',
    '--layer',
    'WET-AXIS',
    '--tolerance',
    '1',
  ];
  const result = await run('overlap', ...args, '--save', 'o.json');
  const row = rowsOf(result, 'groups')[0];
  assert.equal(row?.length_a, 10);
  assert.equal(row?.length_b, 12);
  assert.ok(Math.abs(Number(row?.b_only) - 2) < 0.01);
  const saved = JSON.parse(readFileSync(join(dir, 'o.json'), 'utf8'));
  assert.deepEqual(
    saved.marks.map((v: Record<string, unknown>) => [v.view, v.length_m]),
    [
      ['A', 0.4],
      ['B', 0.3],
    ],
  );
  assert.equal(
    new Set(saved.marks.flatMap((v: Record<string, unknown>) => v.handles))
      .size,
    4,
  );
  const kept = rowsOf(
    await run('overlap', ...args, '--keep-marks'),
    'groups',
  )[0];
  assert.equal(kept?.length_a, 10.4);
  assert.equal(kept?.length_b, 12.3);
});

it('an X at a pipe end is left out of lengths and runs, and said', async () => {
  const { run, dir } = fixture({
    units: 4,
    layers: LAYERS,
    model: [
      pipe,
      ...cross([10000, 0], 200),
      {
        kind: 'TEXT',
        layer: 'WET-TAGS',
        at: [3000, 100],
        height: 150,
        value: 'Ø160',
      },
    ],
  });
  const measured = await run('measure', '--layer', 'WET-AXIS');
  assert.deepEqual(
    rowsOf(measured, 'groups').map((r) => [r.group, r.length, r.entities]),
    [['WET-AXIS', 10, 1]],
  );
  assert.equal(measured.marks, '1 crossing pair (0.4 m) left out');
  assert.ok(
    (measured.help as string[]).some((h) => h.includes('--keep-marks')),
  );

  const kept = await run('measure', '--layer', 'WET-AXIS', '--keep-marks');
  assert.equal(rowsOf(kept, 'groups')[0]?.length, 10.4);
  assert.equal(kept.marks, undefined);

  // Every layer, no selection: the mark is still found on its own layer.
  const everything = await run('measure');
  assert.equal(
    rowsOf(everything, 'groups').find((r) => r.group === 'WET-AXIS')?.length,
    10,
  );
  assert.equal(everything.marks, 'WET-AXIS 1 crossing pair (0.4 m) left out');

  const sized = await run('measure', '--by', 'size', '--layer', 'WET-AXIS');
  assert.deepEqual(
    rowsOf(sized, 'sizes').map((r) => [r.size, r.length, r.runs]),
    [['Ø160', 10, 1]],
  );
  assert.equal(sized.marks, '1 crossing pair (0.4 m) left out');

  const runs = await run('runs', '--layer', 'WET-AXIS', '--save', 'runs.json');
  assert.deepEqual(
    rowsOf(runs, 'runs').map((r) => r.length),
    [10],
  );
  assert.equal(runs.marks, '1 crossing pair (0.4 m) left out');
  const saved = JSON.parse(readFileSync(join(dir, 'runs.json'), 'utf8'));
  assert.equal(saved.marks.length, 1);
  assert.equal(saved.marks[0].group, 'WET-AXIS');
  assert.equal(saved.marks[0].handles.length, 2);
  assert.equal(saved.marks[0].length_m, 0.4);

  const keptRuns = await run('runs', '--layer', 'WET-AXIS', '--keep-marks');
  assert.equal(rowsOf(keptRuns, 'runs').length, 3);

  // --full lists the handles of each pair.
  const full = await run('measure', '--layer', 'WET-AXIS', '--full');
  const pairs = rowsOf(full, 'mark_pairs');
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0]?.group, 'WET-AXIS');
  assert.equal(pairs[0]?.length, 0.4);
  assert.match(String(pairs[0]?.handles), /^[0-9A-F]+ [0-9A-F]+$/);
});

it('a tee, unequal lines and long lines are kept as pipe', async () => {
  const { run } = fixture({
    units: 4,
    layers: LAYERS,
    model: [
      pipe,
      // A 200 stub meeting another 200 line at its end: a tee, not a cross.
      { kind: 'LINE', layer: 'WET-AXIS', from: [0, 2000], to: [200, 2000] },
      { kind: 'LINE', layer: 'WET-AXIS', from: [100, 2000], to: [100, 2200] },
      // Crossing at their midpoints, but 150 and 200 long.
      ...[
        cross([3000, 2000], 150)[0] as Ent,
        cross([3000, 2000], 200)[1] as Ent,
      ],
      // Equal, crossing at midpoints, but 0.6 m long: longer than a mark.
      ...cross([6000, 2000], 600),
      // Equal and at one midpoint, but 20° apart: not perpendicular.
      ...cross([8000, 2000], 200, 0).map((e, i) =>
        i === 1 ? (cross([8000, 2000], 200, 20)[0] as Ent) : e,
      ),
    ],
  });
  const measured = await run('measure', '--layer', 'WET-AXIS');
  assert.equal(rowsOf(measured, 'groups')[0]?.length, 12.35);
  assert.equal(measured.marks, undefined);
});

it('marks are found in a region, in metres of the stated units', async () => {
  // Metres: a 0.2 m mark is still under the 0.5 m limit.
  const { run } = fixture({
    units: 6,
    layers: LAYERS,
    model: [
      { kind: 'LINE', layer: 'WET-AXIS', from: [0, 0], to: [10, 0] },
      ...cross([10, 0], 0.2),
      ...cross([500, 0], 0.2),
    ],
  });
  const measured = await run(
    'measure',
    '--layer',
    'WET-AXIS',
    '--region',
    '-1,-1,20,1',
  );
  assert.equal(rowsOf(measured, 'groups')[0]?.length, 10);
  assert.equal(measured.marks, '1 crossing pair (0.4 m) left out');
  const all = await run('measure', '--layer', 'WET-AXIS');
  assert.equal(all.marks, '2 crossing pairs (0.8 m) left out');
});
