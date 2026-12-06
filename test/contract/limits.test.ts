// The engine's limits on invented drawings: a read larger than its memory
// share fails alone with `out_of_memory` and a whole error record, as DXF
// and as DWG; the same read under a larger share succeeds. And the time
// limit as the command line sets it.

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { type MemoryShare, runEngine } from '../../src/bridge/engine.ts';
import type { AxiError } from '../../src/errors.ts';
import { manyTextsDxf } from '../fixtures/plain-answers.ts';
import { body, runBinary, tempDir } from '../helpers.ts';

const MiB = 1024 * 1024;
const share = (heap: number): MemoryShare => ({
  heap,
  addressSpace: heap + Math.floor(heap / 8) + 256 * MiB,
});

let dir: string;

before(async () => {
  dir = tempDir();
  // About 140 MB of heap to read: 50,000 invented notes.
  writeFileSync(join(dir, 'notes.dxf'), manyTextsDxf(50_000));
  const r = await runBinary(
    ['convert', 'notes.dxf', '--out', 'notes.dwg'],
    dir,
  );
  assert.equal(r.code, 0, r.stdout);
});

const read = (file: string, heap: number) =>
  runEngine(['read', join(dir, file), '--entities'], {
    share: share(heap),
    now: () => Date.now(),
  });

for (const file of ['notes.dxf', 'notes.dwg']) {
  describe(`an over-large read of ${file}`, () => {
    it('fails alone with out_of_memory under a small share', async () => {
      await assert.rejects(
        read(file, 48 * MiB),
        (error: AxiError) =>
          error.code === 'out_of_memory' &&
          error.fields.memory_limit === 48 * MiB &&
          /one at a time/.test(error.message),
      );
    });

    it('succeeds under a share that holds it', async () => {
      const r = await read(file, 1024 * MiB);
      assert.equal(r.last.type, 'end');
      assert.equal(r.last.entities, 50_000);
    });
  });
}

describe('--time-limit', () => {
  it('gives the engine that many seconds', async () => {
    const r = await runBinary(
      ['info', 'notes.dxf', '--time-limit', '120', '--no-cache'],
      dir,
    );
    assert.equal(r.code, 0, r.stdout);
  });

  it('is a whole number of seconds from 1 to 3600', async () => {
    for (const bad of ['0', '3601', '1.5', 'soon']) {
      const r = await runBinary(
        ['info', 'notes.dxf', '--time-limit', bad],
        dir,
      );
      assert.equal(r.code, 2, `${bad}: ${r.stdout}`);
      assert.equal(body(r.stdout).code, 'usage');
    }
  });

  it('is listed with the other reading flags', async () => {
    const r = await runBinary(['help', 'info'], dir);
    assert.match(r.stdout, /--time-limit <seconds>/);
  });

  it('a COMIS_DEADLINE hours away is accepted', async () => {
    const r = await runBinary(['info', 'notes.dxf', '--no-cache'], dir, {
      COMIS_DEADLINE: String(Date.now() + 5 * 3_600_000),
    });
    assert.equal(r.code, 0, r.stdout);
  });
});
