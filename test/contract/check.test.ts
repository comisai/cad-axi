import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { writeDxf } from '../fixtures/dxf.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

it('check prints every verdict and exits 1 for a recursive block', async () => {
  const dir = tempDir();
  writeFileSync(
    join(dir, 'loop.dxf'),
    writeDxf({
      units: 4,
      layers: [],
      blocks: [
        {
          name: 'RING',
          entities: [{ kind: 'INSERT', block: 'RING', layer: '0', at: [0, 0] }],
        },
      ],
      model: [],
    }),
  );
  const result = await runBinary(['check', 'loop.dxf'], dir);
  const checks = rowsOf(body(result.stdout), 'checks');
  assert.equal(checks.length, 7);
  assert.equal(
    checks.find((r) => r.check === 'no block inserts itself')?.result,
    'fail',
  );
  assert.equal(result.stderr, '');
  assert.equal(result.code, 1);
});
