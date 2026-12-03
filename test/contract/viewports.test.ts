import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { type DxfDrawing, type Ent, writeDxf } from '../fixtures/dxf.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

function fixture(drawing: DxfDrawing) {
  const dir = tempDir();
  writeFileSync(join(dir, 'sheet.dxf'), writeDxf(drawing));
  return async (command: string, ...args: string[]) => {
    const result = await runBinary([command, 'sheet.dxf', ...args], dir);
    assert.equal(result.code, 0, result.stdout);
    assert.equal(result.stderr, '');
    return body(result.stdout);
  };
}

const box = (x: number, y: number, w: number, h: number): Ent => ({
  kind: 'LWPOLYLINE',
  layer: 'WALL',
  pts: [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ],
  closed: true,
});

/**
 * An invented sheet exported from a building model: a floor plan and a
 * slab plan of one floor 100 m apart in model space, both printed at 1:100 on
 * the same place of the sheet; a 1:50 detail; a twisted view; a 1:50 inset
 * printed inside the plans; and the sheet's own paper view, which is neither
 * numbered 1 nor 1:1.
 */
const SHEET: DxfDrawing = {
  units: 4,
  layers: [{ name: 'WALL', color: 7 }],
  model: [box(0, 0, 20000, 10000), box(100000, 0, 20000, 10000)],
  paper: [
    {
      kind: 'VIEWPORT',
      layer: '0',
      center: [300, 200],
      width: 400,
      height: 200,
      viewHeight: 20000,
      viewCenter: [10000, 5000],
      id: 1,
    },
    {
      kind: 'VIEWPORT',
      layer: '0',
      center: [300, 200],
      width: 400,
      height: 200,
      viewHeight: 20000,
      viewCenter: [10000, 5000],
      target: [100000, 0, 0],
      id: 3,
    },
    {
      kind: 'VIEWPORT',
      layer: '0',
      center: [700, 200],
      width: 100,
      height: 100,
      viewHeight: 5000,
      viewCenter: [5000, 5000],
      id: 4,
    },
    {
      kind: 'VIEWPORT',
      layer: '0',
      center: [700, 450],
      width: 50,
      height: 50,
      viewHeight: 5000,
      viewCenter: [5000, 5000],
      twist: 30,
      id: 5,
    },
    {
      kind: 'VIEWPORT',
      layer: '0',
      center: [300, 200],
      width: 80,
      height: 80,
      viewHeight: 4000,
      viewCenter: [30000, 30000],
      id: 6,
    },
    {
      // Such an export can store the paper view's height as the width.
      kind: 'VIEWPORT',
      layer: '0',
      center: [420, 297],
      width: 840,
      height: 594,
      viewHeight: 840,
      viewCenter: [420, 297],
      id: 9,
    },
  ],
};

it('says which model box each viewport shows and which print on the same place', async () => {
  const run = fixture(SHEET);
  const info = await run('info');
  assert.equal(
    info.model_views,
    '5 boxes shown by viewports; 2 print on the same place as another',
  );
  assert.ok(
    (info.help as string[]).some((h) => /info <file> --full/.test(h)),
    'the short form points at --full',
  );
  assert.equal(info.overlaid_viewports, undefined);

  const full = await run('info', '--full');
  const evidence = full.unit_evidence as Record<string, unknown>;
  // Viewport 1 is a 1:100 plan here, so it is evidence, and the paper view
  // (numbered 9) is not.
  assert.equal(evidence.viewport_count, 5);
  assert.deepEqual(
    rowsOf(evidence, 'viewports').map((r) => [r.scale, r.view_box]),
    [
      ['1:100', '-10000,-5000,30000,15000'],
      ['1:100', '90000,-5000,130000,15000'],
      ['1:50', '2500,2500,7500,7500'],
      ['1:100', 'not given: the view is twisted'],
      ['1:50', '28000,28000,32000,32000'],
    ],
  );
  const pairs = rowsOf(full, 'overlaid_viewports');
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0]?.layout, 'Sheet');
  assert.equal(pairs[0]?.overlap, '100%');
  assert.equal(pairs[0]?.scale, '1:100');
  assert.equal(pairs[0]?.model_offset, '100000,0');
  assert.match(String(pairs[0]?.viewports), /^[0-9A-F]+ and [0-9A-F]+$/);

  const query = await run(
    'query',
    '--space',
    'Sheet',
    '--type',
    'VIEWPORT',
    '--full',
  );
  const rows = rowsOf(query, 'entities');
  assert.deepEqual(
    rows.map((r) => [r.scale, r.view_box]),
    [
      ['1:100', '-10000,-5000,30000,15000'],
      ['1:100', '90000,-5000,130000,15000'],
      ['1:50', '2500,2500,7500,7500'],
      ['1:100', null],
      ['1:50', '28000,28000,32000,32000'],
      [null, null],
    ],
  );
  assert.match(String(rows[0]?.detail), /scale 1:100, view box -10000,/);
  assert.match(String(rows[3]?.detail), /view box not given: .*twisted/);
  assert.match(String(rows[5]?.detail), /paper view/);
  const short = await run('query', '--space', 'Sheet', '--type', 'VIEWPORT');
  assert.deepEqual(Object.keys(rowsOf(short, 'entities')[0] ?? {}), [
    'h',
    'kind',
    'layer',
    'at',
    'detail',
  ]);
});

it('takes viewport 1 as the paper view only when no viewport fits and it is 1:1', async () => {
  // AutoCAD's own layout: the paper view is numbered 1 and is the only one.
  const paperOnly = fixture({
    units: 4,
    layers: [],
    model: [box(0, 0, 10, 10)],
    paper: [
      {
        kind: 'VIEWPORT',
        layer: '0',
        center: [6, 4.5],
        width: 12,
        height: 9,
        viewHeight: 9,
        id: 1,
      },
    ],
  });
  const info = await paperOnly('info', '--full');
  assert.equal(info.model_views, undefined);
  assert.equal(info.overlaid_viewports, undefined);
  assert.equal(
    (info.unit_evidence as Record<string, unknown>).viewport_count,
    0,
  );
  const query = await paperOnly(
    'query',
    '--space',
    'all',
    '--type',
    'VIEWPORT',
  );
  assert.match(String(rowsOf(query, 'entities')[0]?.detail), /paper view/);
});
