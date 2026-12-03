import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { type Ent, writeDxf } from '../fixtures/dxf.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

it('measures curved rooms in square metres for each visible placement', async () => {
  const dir = tempDir();
  // A 4 by 2 metre room with a semicircle of radius 1 m along its closing side.
  const room: Ent = {
    kind: 'LWPOLYLINE',
    layer: '0',
    closed: true,
    pts: [
      [0, 0],
      [4000, 0],
      [4000, 2000],
      [0, 2000],
    ],
    bulges: [0, 0, 0, 1],
  };
  writeFileSync(
    join(dir, 'rooms.dxf'),
    writeDxf({
      units: 4,
      layers: [
        { name: 'ROOM', color: 1 },
        { name: 'OLD', color: 2, frozen: true },
      ],
      blocks: [{ name: 'BAY', entities: [room] }],
      model: [
        { ...room, layer: 'ROOM' },
        {
          kind: 'INSERT',
          block: 'BAY',
          layer: 'ROOM',
          at: [1e9, 1e9],
          scale: [-2, 3, 1],
          rotation: 37,
        },
        { ...room, layer: 'ROOM', closed: false },
        { kind: 'CIRCLE', layer: 'OLD', center: [0, 0], radius: 1000 },
      ],
      paper: [{ kind: 'CIRCLE', layer: 'ROOM', center: [0, 0], radius: 2000 }],
    }),
  );
  const conversion = await runBinary(
    ['convert', 'rooms.dxf', '--out', 'rooms.dwg'],
    dir,
  );
  assert.equal(conversion.code, 0, conversion.stdout);
  for (const file of ['rooms.dxf', 'rooms.dwg']) {
    const result = await runBinary(
      [
        'area',
        file,
        '--layer',
        'ROOM',
        '--limit',
        '1',
        '--save',
        `${file}.json`,
      ],
      dir,
    );
    assert.equal(result.code, 0, result.stdout);
    const rows = rowsOf(body(result.stdout), 'areas');
    assert.equal(rows.length, 1);
    const all = rowsOf(
      JSON.parse(readFileSync(join(dir, `${file}.json`), 'utf8')),
      'areas',
    );
    assert.equal(all.length, 2);
    for (const [index, expected] of [
      8 + Math.PI / 2,
      6 * (8 + Math.PI / 2),
    ].entries()) {
      assert.ok(Math.abs(Number(all[index]?.area_m2) - expected) < 1e-6);
      assert.equal(all[index]?.layer, 'ROOM');
    }
    const visible = await runBinary(['area', file, '--full'], dir);
    assert.equal(rowsOf(body(visible.stdout), 'areas').length, 2);
    const paper = await runBinary(['area', file, '--space', 'Sheet'], dir);
    assert.equal(paper.code, 0, paper.stdout);
    assert.ok(
      Math.abs(
        Number(rowsOf(body(paper.stdout), 'areas')[0]?.area_m2) - 4 * Math.PI,
      ) < 1e-6,
    );
    const hidden = await runBinary(
      ['area', file, '--all', '--layer', 'OLD'],
      dir,
    );
    assert.ok(
      Math.abs(
        Number(rowsOf(body(hidden.stdout), 'areas')[0]?.area_m2) - Math.PI,
      ) < 1e-6,
    );
  }
});

it('requires known units for square metres and uses the signed bulge direction', async () => {
  const dir = tempDir();
  writeFileSync(
    join(dir, 'bay.dxf'),
    writeDxf({
      units: 0,
      layers: [],
      model: [
        {
          kind: 'LWPOLYLINE',
          layer: '0',
          closed: true,
          pts: [
            [0, 0],
            [4, 0],
            [4, 2],
            [0, 2],
          ],
          bulges: [0, 0, 0, -1],
        },
      ],
    }),
  );
  const unknown = await runBinary(['area', 'bay.dxf'], dir);
  assert.equal(body(unknown.stdout).code, 'units_unknown');
  const measured = await runBinary(['area', 'bay.dxf', '--units', 'm'], dir);
  assert.ok(
    Math.abs(
      Number(rowsOf(body(measured.stdout), 'areas')[0]?.area_m2) -
        (8 - Math.PI / 2),
    ) < 1e-6,
  );
});
