import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { writeDxf } from '../fixtures/dxf.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

it('exports ordered world vertices and the stored bulges in full and saved queries', async () => {
  const dir = tempDir();
  writeFileSync(
    join(dir, 'outline.dxf'),
    writeDxf({
      units: 0,
      layers: [],
      model: [
        {
          kind: 'LWPOLYLINE',
          layer: '0',
          pts: [
            [1, 2],
            [4, 2],
            [4, 7],
          ],
          normal: [0, 0, -1],
          bulges: [0.5],
          closed: true,
        },
        { kind: 'LINE', layer: '0', from: [2, 3, 4], to: [7, 6, 5] },
      ],
    }),
  );
  const compact = await runBinary(
    ['query', 'outline.dxf', '--save', 'points.json'],
    dir,
  );
  assert.equal(compact.code, 0, compact.stdout);
  assert.equal(
    rowsOf(body(compact.stdout), 'entities')[0]?.vertices,
    undefined,
  );
  const full = await runBinary(['query', 'outline.dxf', '--full'], dir);
  assert.equal(full.code, 0, full.stdout);
  for (const doc of [
    body(full.stdout),
    JSON.parse(readFileSync(join(dir, 'points.json'), 'utf8')),
  ]) {
    const [outline, line] = rowsOf(doc, 'entities');
    assert.deepEqual(outline?.vertices, [
      [-1, 2, 0],
      [-4, 2, 0],
      [-4, 7, 0],
    ]);
    assert.equal(outline?.closed, true);
    assert.deepEqual(outline?.bulges, [0.5, 0, 0]);
    assert.deepEqual(outline?.normal, [0, 0, -1]);
    assert.deepEqual(line?.vertices, [
      [2, 3, 4],
      [7, 6, 5],
    ]);
  }
});
