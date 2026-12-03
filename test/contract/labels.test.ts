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
