import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { body, fixtureFolder, runBinary } from '../helpers.ts';

it('refuses DWGs that declare data or property encryption', async () => {
  const dir = await fixtureFolder();
  const drawing = readFileSync(join(dir, 'plan.dwg'));
  for (const flag of [1, 2, 3]) {
    drawing.writeUInt32LE(flag, 0x18);
    writeFileSync(join(dir, 'protected.dwg'), drawing);
    const result = await runBinary(['info', 'protected.dwg'], dir);
    assert.equal(body(result.stdout).code, 'encrypted');
    assert.equal(result.code, 1);
    assert.equal(result.stderr, '');
  }
  drawing.writeUInt32LE(0x30, 0x18); // Signature and timestamp only.
  writeFileSync(join(dir, 'signed.dwg'), drawing);
  const signed = await runBinary(['info', 'signed.dwg'], dir);
  assert.equal(signed.code, 0, signed.stdout);
});
