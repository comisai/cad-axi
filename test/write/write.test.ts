// The write matrix as the tool itself checks it: `create`, `convert` and
// `edit` at every version and format offered, each read again and compared
// by the tool before it reports success. The independent readers run in CI
// (scripts/oracles/write-matrix.mjs).

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { enginePath } from '../../src/bridge/engine.ts';
import { blockQueryDxf, overlaySpec } from '../fixtures/block-query.ts';
import { dimensionsDxf } from '../fixtures/dimensions.ts';
import {
  dxfWithEmptyDictionary,
  dxfWithMaterials,
  minimalEditDxf,
  resizeLineOps,
  structuredEditDxf,
} from '../fixtures/edit-guard.ts';
import { mirroredDxf } from '../fixtures/move.ts';
import { REVIT, revitSheetDxf } from '../fixtures/revit-sheet.ts';
import { ANSWERS } from '../fixtures/sample.ts';
import { SHEET } from '../fixtures/sheet.ts';
import { body, fixtureFolder, m, rowsOf, runBinary } from '../helpers.ts';

let dir: string;
const run = (...args: string[]) => runBinary(args, dir);
const ok = async (...args: string[]) => {
  const r = await run(...args);
  assert.equal(r.code, 0, `${args.join(' ')}: ${r.stdout}`);
  return body(r.stdout);
};
const fails = async (code: string, ...args: string[]) => {
  const r = await run(...args);
  const doc = body(r.stdout);
  assert.equal(doc.code, code, `${args.join(' ')}: ${r.stdout}`);
  return doc;
};

const SPEC = {
  units: 'mm',
  time: '2026-01-01T00:00:00Z',
  layers: [{ name: 'MARK', color: 1 }],
  styles: [{ name: 'T', font: 'arial.ttf' }],
  blocks: [
    {
      name: 'TAG',
      entities: [
        { kind: 'circle', center: [0, 0], radius: 100 },
        {
          kind: 'attdef',
          tag: 'NO',
          prompt: 'Number',
          value: '',
          at: [150, 0],
          height: 50,
        },
      ],
    },
  ],
  entities: [
    { kind: 'line', layer: 'MARK', from: [0, 0], to: [1000, 0] },
    {
      kind: 'polyline',
      layer: 'MARK',
      pts: [
        [0, 0],
        [100, 100],
        [200, 0],
      ],
      bulges: [0.5, 0, 0],
      closed: true,
    },
    {
      kind: 'arc',
      layer: 'MARK',
      center: [0, 0],
      radius: 50,
      start: 0,
      end: 270,
    },
    { kind: 'circle', layer: 'MARK', center: [5, 5], radius: 5 },
    { kind: 'point', layer: 'MARK', at: [1, 2] },
    {
      kind: 'text',
      layer: 'MARK',
      at: [0, -200],
      height: 100,
      value: 'Mark A',
      style: 'T',
      rotation: 15,
    },
    {
      kind: 'mtext',
      layer: 'MARK',
      at: [0, -400],
      height: 100,
      value: 'line one\nline two',
    },
    {
      kind: 'insert',
      layer: 'MARK',
      block: 'TAG',
      at: [500, 500],
      rotation: 45,
      scale: [2, 2],
      attribs: { NO: '7' },
    },
    {
      kind: 'text',
      layer: 'MARK',
      at: [0, 0],
      height: 10,
      value: 'title',
      space: 'Layout1',
    },
  ],
};

before(async () => {
  dir = realpathSync(await fixtureFolder());
  writeFileSync(join(dir, 'spec.json'), JSON.stringify(SPEC));
  writeFileSync(
    join(dir, 'hebrew.json'),
    JSON.stringify({
      entities: [{ kind: 'text', at: [0, 0], height: 1, value: 'שלום' }],
    }),
  );
});

const VERSIONS: Array<[string, string]> = [
  ['2018', 'AC1032'],
  ['2013', 'AC1027'],
  ['2010', 'AC1024'],
  ['2004', 'AC1018'],
  ['2000', 'AC1015'],
];

describe('create', () => {
  for (const [as, code] of VERSIONS)
    for (const ext of ['dwg', 'dxf'])
      it(`writes and checks every kind at ${as} as ${ext.toUpperCase()}`, async () => {
        const out = `new-${as}.${ext}`;
        const doc = await ok(
          'create',
          '--spec',
          'spec.json',
          '--out',
          out,
          '--as',
          as,
        );
        assert.equal(doc.version, code);
        assert.equal(doc.entities, 11);
        assert.match(String(doc.checked), /every entity matches/);
        assert.equal(
          doc.sha256,
          (await import('node:crypto'))
            .createHash('sha256')
            .update(readFileSync(join(dir, out)))
            .digest('hex'),
        );
        const texts = rowsOf(
          await ok('texts', out, '--space', 'all'),
          'texts',
        ).map((t) => t.text);
        assert.ok(texts.includes('line one\nline two'));
        assert.ok(texts.includes('title'));
      });

  it('never replaces a file, and leaves no temporary file behind', async () => {
    const before = statSync(join(dir, 'plan.dwg')).mtimeMs;
    await fails('exists', 'create', '--spec', 'spec.json', '--out', 'plan.dwg');
    assert.equal(statSync(join(dir, 'plan.dwg')).mtimeMs, before);
    assert.ok(!readdirSync(dir).some((f) => f.startsWith('.cad-axi-')));
  });

  it('refuses text a pre-2007 code page cannot carry, rather than lose it', async () => {
    await fails(
      'invalid_spec',
      'create',
      '--spec',
      'hebrew.json',
      '--out',
      'heb-2000.dwg',
      '--as',
      '2000',
    );
    await ok('create', '--spec', 'hebrew.json', '--out', 'heb-2018.dwg');
    assert.equal(existsSync(join(dir, 'heb-2000.dwg')), false);
  });

  it('refuses a 2007 DWG, which the engine does not write', async () => {
    await fails(
      'unsupported',
      'create',
      '--spec',
      'spec.json',
      '--out',
      'x.dwg',
      '--as',
      '2007',
    );
  });

  it("the overlay lies in the source drawing's units and layers", async () => {
    writeFileSync(
      join(dir, 'mark.json'),
      JSON.stringify({
        entities: [{ kind: 'line', layer: 'SAN', from: [0, 0], to: [1000, 0] }],
      }),
    );
    const doc = await ok(
      'create',
      '--spec',
      'mark.json',
      '--like',
      'plan.dwg',
      '--out',
      'overlay.dwg',
    );
    assert.match(String(doc.like), /copied from the --like drawing/);
    const info = await ok('info', 'overlay.dwg');
    assert.equal(info.units, 'mm');
    const layers = rowsOf(await ok('layers', 'overlay.dwg'), 'layers');
    assert.equal(layers.find((l) => l.name === 'RAIN')?.color, 5);
    assert.equal(layers.find((l) => l.name === 'SAN')?.length, 1);
  });

  it('reports the layers written when creating an overlay of a drawing with an xref', async () => {
    writeFileSync(join(dir, 'symbols.dxf'), blockQueryDxf());
    writeFileSync(join(dir, 'symbols-mark.json'), JSON.stringify(overlaySpec));
    for (const format of ['dwg', 'dxf']) {
      const out = `symbols-overlay.${format}`;
      const result = await ok(
        'create',
        '--like',
        'symbols.dxf',
        '--spec',
        'symbols-mark.json',
        '--out',
        out,
      );
      const layers = rowsOf(await ok('layers', out, '--full'), 'layers');
      assert.ok(layers.some((layer) => layer.name === '0'));
      assert.ok(layers.some((layer) => layer.name === 'SYMBOLS'));
      assert.ok(layers.some((layer) => layer.name === 'MARK'));
      assert.equal(result.layers, layers.length);
    }
  });
});

describe('convert', () => {
  for (const [as, code] of VERSIONS.slice(0, 3))
    for (const ext of ['dwg', 'dxf'])
      it(`copies the sample to ${as} as ${ext.toUpperCase()} with nothing lost`, async () => {
        const source = 'plan.dwg';
        const out = `conv-${as}.${ext}`;
        const doc = await ok('convert', source, '--out', out, '--as', as);
        assert.equal(doc.version, code);
        assert.equal(doc.entities_kept, 44);
        const diff = await ok('diff', source, out);
        assert.match(String(diff.summary), /^no differences/);
        const rows = new Map(
          rowsOf(await ok('measure', out), 'groups').map((r) => [r.group, r]),
        );
        assert.equal(rows.get('SAN')?.length, m(ANSWERS.san));
      });

  it('copies a new overlay to DXF: the default materials are not a loss', async () => {
    writeFileSync(
      join(dir, 'two.json'),
      JSON.stringify({
        layers: [{ name: 'WET-AXIS', color: 3 }],
        entities: [
          { kind: 'line', layer: 'WET-AXIS', from: [0, 0], to: [10, 0] },
          { kind: 'text', at: [0, 2], height: 1, value: 'note' },
        ],
      }),
    );
    await ok('create', '--spec', 'two.json', '--out', 'two.dwg');
    const doc = await ok('convert', 'two.dwg', '--out', 'two.dxf');
    assert.equal(doc.format, 'DXF');
    // The two entities and the paper layout's viewport.
    assert.equal(doc.entities_kept, 3);
    assert.match(
      String(doc.warnings),
      /default materials .* CAD programs make them again/,
    );
    const diff = await ok('diff', 'two.dwg', 'two.dxf');
    assert.match(String(diff.summary), /^no differences/);
  });

  it("does not count AutoCAD's default materials with their records as materials of the drawing's own", async () => {
    writeFileSync(
      join(dir, 'tiles.dxf'),
      dxfWithMaterials(['Global', 'ByLayer', 'ByBlock'], true),
    );
    // The records themselves are carried between DWG files only.
    const doc = await fails(
      'would_lose',
      'convert',
      'tiles.dxf',
      '--out',
      'tiles-copy.dxf',
    );
    assert.match(String(doc.first), /XRECORD \(in DXF\) x18/);
    assert.doesNotMatch(JSON.stringify(doc), /MATERIAL \(in DXF\)/);
    const info = await ok('info', 'tiles.dxf');
    assert.doesNotMatch(String(info.editable_reason), /MATERIAL/);
  });

  it('refuses a DXF copy of a drawing with a material of its own', async () => {
    writeFileSync(
      join(dir, 'defaults.dxf'),
      dxfWithMaterials(['Global', 'ByLayer', 'ByBlock']),
    );
    await ok('convert', 'defaults.dxf', '--out', 'defaults-copy.dxf');
    writeFileSync(
      join(dir, 'brass.dxf'),
      dxfWithMaterials(['Global', 'ByLayer', 'ByBlock', 'Brass-01']),
    );
    const doc = await fails(
      'would_lose',
      'convert',
      'brass.dxf',
      '--out',
      'brass-copy.dxf',
    );
    assert.equal(doc.first, 'MATERIAL (in DXF) x1');
    assert.equal(existsSync(join(dir, 'brass-copy.dxf')), false);
  });

  it('refuses a pre-2007 copy whose text its code page cannot carry', async () => {
    writeFileSync(
      join(dir, 'dia.json'),
      JSON.stringify({
        codepage: 'ANSI_1255',
        entities: [{ kind: 'text', at: [0, 0], height: 1, value: '\u00d8110' }],
      }),
    );
    await ok('create', '--spec', 'dia.json', '--out', 'dia.dwg');
    for (const as of ['2004', '2000']) {
      const doc = await fails(
        'would_lose',
        'convert',
        'dia.dwg',
        '--out',
        `dia-${as}.dwg`,
        '--as',
        as,
      );
      assert.match(String(doc.message), /cannot carry/);
    }
  });

  for (const [as, code] of VERSIONS.slice(3))
    it(`copies Hebrew text to ${as}, through code page 1255`, async () => {
      writeFileSync(
        join(dir, `heb-${as}.json`),
        JSON.stringify({
          codepage: 'ANSI_1255',
          entities: [
            {
              kind: 'text',
              at: [0, 0],
              height: 1,
              value: '\u05e9\u05dc\u05d5\u05dd',
            },
          ],
        }),
      );
      await ok(
        'create',
        '--spec',
        `heb-${as}.json`,
        '--out',
        `heb-src-${as}.dwg`,
      );
      const doc = await ok(
        'convert',
        `heb-src-${as}.dwg`,
        '--out',
        `heb-${as}.dwg`,
        '--as',
        as,
      );
      assert.equal(doc.version, code);
      const texts = rowsOf(await ok('texts', `heb-${as}.dwg`), 'texts');
      assert.equal(texts[0]?.text, '\u05e9\u05dc\u05d5\u05dd');
    });
});

describe('edit', () => {
  const resizeLine = async (file: string) => {
    const lines = rowsOf(await ok('query', file, '--type', 'LINE'), 'entities');
    assert.equal(lines.length, 1);
    assert.equal(lines[0]?.detail, 'length 250');
    const handle = lines[0]?.h;
    assert.ok(typeof handle === 'string');
    const ops = `${file}.json`;
    writeFileSync(join(dir, ops), JSON.stringify(resizeLineOps(handle)));
    return ops;
  };

  it('binds an edit to the original bytes even when handles and file size are unchanged', async () => {
    const file = 'bound.dxf',
      out = 'bound.dwg';
    writeFileSync(join(dir, file), minimalEditDxf(250));
    const ops = await resizeLine(file);
    const base = JSON.parse(readFileSync(join(dir, ops), 'utf8'));
    const digest = (await ok('info', file, '--full')).source_sha256;
    assert.match(String(digest), /^[a-f0-9]{64}$/);
    const args = ['edit', file, '--ops', ops, '--out', out];
    for (const bad of ['wrong', null, 1]) {
      writeFileSync(
        join(dir, ops),
        JSON.stringify({ ...base, source_sha256: bad }),
      );
      await fails('invalid_spec', ...args);
      assert.ok(!existsSync(join(dir, out)));
    }
    writeFileSync(
      join(dir, ops),
      JSON.stringify({ ...base, source_sha256: digest }),
    );
    writeFileSync(join(dir, file), minimalEditDxf(251));
    const failure = await fails('invalid_spec', ...args);
    assert.match(String(failure.message), /revision/);
    assert.ok(!existsSync(join(dir, out)));
    writeFileSync(join(dir, file), minimalEditDxf(250));
    const result = await ok(...args);
    assert.equal(result.source_sha256, digest);
    assert.equal(
      (await ok('info', out, '--full')).source_sha256,
      result.sha256,
    );
    assert.equal(result.entities_added, 1);
  });

  for (const [kind, fixture] of [
    ['minimal', () => minimalEditDxf(250)],
    ['structured', structuredEditDxf],
  ] as const) {
    for (const format of ['dxf', 'dwg']) {
      it(`edits a ${kind} R2000 DXF as ${format.toUpperCase()}`, async () => {
        const file = `${kind}-${format}.dxf`;
        const source = Buffer.from(fixture());
        writeFileSync(join(dir, file), source);
        const ops = await resizeLine(file);
        const out = `${kind}-edited.${format}`;
        const result = await ok('edit', file, '--ops', ops, '--out', out);
        assert.equal(result.entities_deleted, 1);
        assert.equal(result.entities_added, 1);
        assert.equal(result.entities_kept, kind === 'structured' ? 2 : 0);
        assert.equal((await ok('info', out)).units, 'mm');
        const lines = rowsOf(
          await ok('query', out, '--type', 'LINE'),
          'entities',
        );
        assert.equal(lines.length, 1);
        assert.equal(lines[0]?.detail, 'length 300');
        assert.deepEqual(readFileSync(join(dir, file)), source);

        if (kind === 'minimal') {
          // Model space remains editable even without a LAYOUT object.
          writeFileSync(
            join(dir, ops),
            JSON.stringify({
              ops: [
                { op: 'move', h: lines[0]?.h, by: [0, 10] },
                { op: 'add_line', from: [0, 0], to: [100, 0] },
              ],
            }),
          );
          const editedAgain = await ok(
            'edit',
            out,
            '--ops',
            ops,
            '--out',
            `minimal-again.${format}`,
          );
          assert.equal(editedAgain.entities_changed, 1);
          assert.equal(editedAgain.entities_added, 1);
        }
      });
    }
  }

  it('discards a DXF edit that drops an authored dictionary', async () => {
    const file = 'with-dictionary.dxf';
    writeFileSync(join(dir, file), dxfWithEmptyDictionary());
    const ops = await resizeLine(file);
    const out = 'without-dictionary.dxf';
    const doc = await fails(
      'verify_failed',
      'edit',
      file,
      '--ops',
      ops,
      '--out',
      out,
    );
    assert.equal(doc.census, 1);
    assert.equal(existsSync(join(dir, out)), false);
  });

  it('applies every operation, keeps everything else, and says so', async () => {
    const q = (args: string[]) =>
      ok('query', 'plan.dwg', ...args).then((d) => rowsOf(d, 'entities'));
    const planted = (await q(['--type', 'TEXT', '--layer', 'NOTES'])).find(
      (r) => String(r.detail).startsWith('IGNORE'),
    );
    const head = (await q(['--block', 'HEAD']))[0];
    const cw = (await q(['--layer', 'CW']))[0];
    const legend = (await q(['--layer', 'LEGEND']))[0];
    const ops = {
      ops: [
        { op: 'set_text', h: planted?.h, value: 'note removed' },
        { op: 'set_attribute', h: head?.h, tag: 'SIZE', value: '3/4"' },
        { op: 'move', h: cw?.h, by: [0, 100] },
        { op: 'delete', h: legend?.h },
        { op: 'add_layer', name: 'MARK', color: 1 },
        {
          op: 'add_polyline',
          layer: 'MARK',
          pts: [
            [0, 0],
            [10, 0],
            [10, 10],
          ],
        },
        {
          op: 'add_text',
          layer: 'MARK',
          at: [0, 0],
          height: 100,
          value: 'checked',
        },
        {
          op: 'add_insert',
          layer: 'MARK',
          block: 'HEAD',
          at: [1, 1],
          attribs: { SIZE: '1"' },
        },
      ],
    };
    writeFileSync(join(dir, 'ops.json'), JSON.stringify(ops));
    const doc = await ok(
      'edit',
      'plan.dwg',
      '--ops',
      'ops.json',
      '--out',
      'edited.dwg',
    );
    assert.equal(doc.entities_changed, 3);
    assert.equal(doc.entities_deleted, 1);
    assert.equal(doc.entities_added, 3);
    assert.equal(doc.entities_kept, 44 - 4);
    const diff = rowsOf(
      await ok('diff', 'plan.dwg', 'edited.dwg', '--each'),
      'entities',
    );
    assert.equal(diff.length, 7);
    const groups = new Map(
      rowsOf(await ok('measure', 'edited.dwg'), 'groups').map((r) => [
        r.group,
        r,
      ]),
    );
    assert.equal(groups.has('LEGEND'), false);
    // The new polyline, and the head's circle, drawn on layer 0 inside the block.
    assert.equal(groups.get('MARK')?.length, m(20 + 2 * Math.PI * 50));
    assert.ok(!readdirSync(dir).some((f) => f.startsWith('.cad-axi-')));
  });

  it('applies thousands of changes in one edit, each read back', async () => {
    const n = 2500;
    const at = (i: number): [number, number] => [(i % 50) * 10, 10 * (i / 50)];
    writeFileSync(
      join(dir, 'many.json'),
      JSON.stringify({
        units: 'mm',
        layers: [{ name: 'MARK', color: 1 }],
        entities: Array.from({ length: n }, (_, i) => ({
          kind: 'mtext',
          layer: 'MARK',
          at: at(i),
          height: 2,
          value: `old ${i}`,
        })),
      }),
    );
    await ok('create', '--spec', 'many.json', '--out', 'many.dwg');
    await ok('query', 'many.dwg', '--type', 'MTEXT', '--save', 'many-q.json');
    const saved = JSON.parse(readFileSync(join(dir, 'many-q.json'), 'utf8'));
    const handles: string[] = saved.entities.map((e: { h: string }) => e.h);
    assert.equal(handles.length, n);
    writeFileSync(
      join(dir, 'many-ops.json'),
      JSON.stringify({
        ops: [
          ...handles.map((h, i) => ({ op: 'set_text', h, value: `new ${i}` })),
          ...handles.map((_, i) => ({
            op: 'add_line',
            layer: 'MARK',
            from: at(i),
            to: [at(i)[0] + 5, at(i)[1]],
          })),
        ],
      }),
    );
    const doc = await ok(
      ...['edit', 'many.dwg', '--ops', 'many-ops.json', '--out', 'many2.dwg'],
    );
    assert.equal(doc.operations, 2 * n);
    assert.equal(doc.entities_changed, n);
    assert.equal(doc.entities_added, n);
  });

  it('refuses a drawing it cannot carry, naming what would be lost', async () => {
    // An R12 DXF, as older programs write it, keeps attributes apart.
    const r12 = [
      '0',
      'SECTION',
      '2',
      'HEADER',
      '9',
      '$ACADVER',
      '1',
      'AC1009',
      '0',
      'ENDSEC',
      '0',
      'SECTION',
      '2',
      'ENTITIES',
      '0',
      'POLYLINE',
      '8',
      '0',
      '66',
      '1',
      '0',
      'VERTEX',
      '8',
      '0',
      '10',
      '0',
      '20',
      '0',
      '0',
      'VERTEX',
      '8',
      '0',
      '10',
      '1',
      '20',
      '0',
      '0',
      'SEQEND',
      '8',
      '0',
      '0',
      'ENDSEC',
      '0',
      'EOF',
    ].join('\n');
    writeFileSync(join(dir, 'old.dxf'), `${r12}\n`);
    writeFileSync(
      join(dir, 'none.json'),
      JSON.stringify({ ops: [{ op: 'add_layer', name: 'X' }] }),
    );
    const doc = await fails(
      'would_lose',
      'edit',
      'old.dxf',
      '--ops',
      'none.json',
      '--out',
      'old-edit.dwg',
    );
    assert.match(String(doc.message), /POLYLINE/);
    assert.equal(existsSync(join(dir, 'old-edit.dwg')), false);
  });

  for (const format of ['dwg', 'dxf'])
    it(`changes a layer's colour, linetype and state, and no entity, as ${format.toUpperCase()}`, async () => {
      const source = `wet-${format}.dwg`;
      writeFileSync(
        join(dir, 'wet.json'),
        JSON.stringify({
          linetypes: [{ name: 'DASHED', pattern: [5, -2] }],
          layers: [
            { name: 'WET-AXIS', color: 3 },
            { name: 'DRY', color: 5 },
          ],
          entities: [
            { kind: 'line', layer: 'WET-AXIS', from: [0, 0], to: [10, 0] },
            { kind: 'line', layer: 'DRY', from: [0, 5], to: [10, 5] },
          ],
        }),
      );
      await ok('create', '--spec', 'wet.json', '--out', source);
      const ops = `wet-${format}.json`;
      writeFileSync(
        join(dir, ops),
        JSON.stringify({
          ops: [
            {
              op: 'set_layer_props',
              name: 'WET-AXIS',
              color: 1,
              linetype: 'DASHED',
            },
            { op: 'set_layer_props', name: 'DRY', on: false },
          ],
        }),
      );
      const out = `wet-red.${format}`;
      const doc = await ok('edit', source, '--ops', ops, '--out', out);
      assert.equal(doc.layers_changed, 2);
      assert.equal(doc.entities_kept, 3);
      assert.equal(doc.entities_changed, 0);
      const layers = new Map(
        rowsOf(await ok('layers', out, '--full'), 'layers').map((r) => [
          r.name,
          r,
        ]),
      );
      assert.equal(layers.get('WET-AXIS')?.color, 1);
      assert.equal(layers.get('WET-AXIS')?.linetype, 'DASHED');
      assert.equal(layers.get('DRY')?.color, 5);
      assert.match(String(layers.get('DRY')?.state), /off/);
      const diff = await ok('diff', source, out);
      assert.match(String(diff.summary), /^no differences/);
    });

  it('refuses a layer change for a layer the drawing does not hold', async () => {
    writeFileSync(
      join(dir, 'ghost.json'),
      JSON.stringify({
        ops: [{ op: 'set_layer_props', name: 'NO-SUCH-LAYER', color: 1 }],
      }),
    );
    await fails(
      'unknown_layer',
      'edit',
      'plan.dwg',
      '--ops',
      'ghost.json',
      '--out',
      'ghost.dwg',
    );
    assert.equal(existsSync(join(dir, 'ghost.dwg')), false);
  });

  it('refuses handles the drawing does not hold, and handles inside blocks', async () => {
    writeFileSync(
      join(dir, 'bad.json'),
      JSON.stringify({ ops: [{ op: 'delete', h: 'FFFFFF' }] }),
    );
    await fails(
      'unknown_handle',
      'edit',
      'plan.dwg',
      '--ops',
      'bad.json',
      '--out',
      'bad.dwg',
    );
    await fails('usage', 'edit', 'plan.dwg', '--out', 'bad.dwg');
    await fails(
      'usage',
      'edit',
      'plan.dwg',
      '--ops',
      'bad.json',
      '--out',
      'bad.svg',
    );
  });
});

describe('hatches, splines and dimensions', () => {
  before(() => {
    writeFileSync(join(dir, 'sheet.json'), JSON.stringify(SHEET));
  });

  for (const [as, code] of VERSIONS)
    for (const ext of ['dwg', 'dxf'])
      it(`writes and checks each kind at ${as} as ${ext.toUpperCase()}`, async () => {
        const out = `sheet-${as}.${ext}`;
        const doc = await ok(
          'create',
          '--spec',
          'sheet.json',
          '--out',
          out,
          '--as',
          as,
        );
        assert.equal(doc.version, code);
        assert.equal(doc.entities, SHEET.entities.length);
        const kinds = new Map(
          rowsOf(await ok('info', out, '--full'), 'kinds').map((r) => [
            r.kind,
            r.count,
          ]),
        );
        assert.equal(kinds.get('HATCH'), 3);
        assert.equal(kinds.get('SPLINE'), 3);
      });

  for (const [as] of VERSIONS)
    it(`edits a ${as} DWG that holds them, changing only what it names`, async () => {
      const file = `sheet-${as}.dwg`;
      const line = rowsOf(
        await ok('query', file, '--layer', 'NOTE'),
        'entities',
      )[0];
      assert.equal(line?.kind, 'LINE');
      writeFileSync(
        join(dir, `move-${as}.json`),
        JSON.stringify({ ops: [{ op: 'move', h: line?.h, by: [0, -200] }] }),
      );
      const out = `sheet-${as}-edited.dwg`;
      const doc = await ok(
        'edit',
        file,
        '--ops',
        `move-${as}.json`,
        '--out',
        out,
        '--as',
        as,
      );
      assert.equal(doc.entities_changed, 1);
      const diff = rowsOf(await ok('diff', file, out, '--each'), 'entities');
      assert.deepEqual(
        diff.map((r) => [r.h, r.change]),
        [[line?.h, 'changed: geometry']],
      );
    });

  it('converts them to another DWG version with nothing lost', async () => {
    const doc = await ok(
      'convert',
      'sheet-2018.dwg',
      '--out',
      'sheet-copy-2004.dwg',
      '--as',
      '2004',
    );
    assert.equal(
      doc.entities_kept,
      (await ok('info', 'sheet-2018.dwg')).entities,
    );
    const diff = await ok('diff', 'sheet-2018.dwg', 'sheet-copy-2004.dwg');
    assert.match(String(diff.summary), /^no differences/);
  });

  it('refuses a DXF copy, or a DXF source, of hatches and splines', async () => {
    const toDxf = await fails(
      'would_lose',
      'convert',
      'sheet-2018.dwg',
      '--out',
      'sheet-copy.dxf',
    );
    assert.match(String(toDxf.message), /HATCH \(in DXF\)/);
    assert.match(String(toDxf.message), /SPLINE \(in DXF\)/);
    const fromDxf = await fails(
      'would_lose',
      'convert',
      'sheet-2018.dxf',
      '--out',
      'sheet-from-dxf.dwg',
    );
    assert.match(String(fromDxf.message), /HATCH \(in DXF\)/);
    assert.equal(existsSync(join(dir, 'sheet-copy.dxf')), false);
    assert.equal(existsSync(join(dir, 'sheet-from-dxf.dwg')), false);
  });
});

describe('dimensions', () => {
  const lineOf = async (file: string) => {
    const line = rowsOf(
      await ok('query', file, '--layer', 'NOTE'),
      'entities',
    )[0];
    assert.equal(line?.kind, 'LINE');
    return line?.h;
  };
  const dimsOf = async (file: string) => {
    const dims = rowsOf(
      await ok('query', file, '--type', 'DIMENSION'),
      'entities',
    );
    assert.equal(dims.length, 3);
    return dims;
  };

  before(() => {
    writeFileSync(join(dir, 'dims.dxf'), dimensionsDxf());
  });

  for (const [as] of VERSIONS)
    it(`keeps them through a ${as} DWG and an edit of it`, async () => {
      const file = `dims-${as}.dwg`;
      await ok('convert', 'dims.dxf', '--out', file, '--as', as);
      const h = await lineOf(file);
      writeFileSync(
        join(dir, `dims-${as}.json`),
        JSON.stringify({ ops: [{ op: 'move', h, by: [0, -200] }] }),
      );
      const out = `dims-${as}-edited.dwg`;
      await ok(
        'edit',
        file,
        '--ops',
        `dims-${as}.json`,
        '--out',
        out,
        '--as',
        as,
      );
      const diff = rowsOf(await ok('diff', file, out, '--each'), 'entities');
      assert.deepEqual(
        diff.map((r) => [r.h, r.change]),
        [[h, 'changed: geometry']],
      );
    });

  it('keeps them through a DXF copy', async () => {
    await ok('convert', 'dims-2018.dwg', '--out', 'dims-copy.dxf');
    await dimsOf('dims-copy.dxf');
    assert.deepEqual(
      rowsOf(
        await ok('diff', 'dims-2018.dwg', 'dims-copy.dxf', '--each'),
        'entities',
      ),
      [],
    );
  });

  it('refuses to move one, and deletes or re-layers one', async () => {
    const dims = await dimsOf('dims-2018.dwg');
    writeFileSync(
      join(dir, 'move-dim.json'),
      JSON.stringify({ ops: [{ op: 'move', h: dims[0]?.h, by: [10, 0] }] }),
    );
    await fails(
      'invalid_spec',
      'edit',
      'dims-2018.dwg',
      '--ops',
      'move-dim.json',
      '--out',
      'moved-dim.dwg',
    );
    writeFileSync(
      join(dir, 'dim-ops.json'),
      JSON.stringify({
        ops: [
          { op: 'set_layer', h: dims[0]?.h, layer: 'NOTE' },
          { op: 'delete', h: dims[1]?.h },
        ],
      }),
    );
    const doc = await ok(
      'edit',
      'dims-2018.dwg',
      '--ops',
      'dim-ops.json',
      '--out',
      'dims-edited.dwg',
    );
    assert.equal(doc.entities_changed, 1);
    assert.equal(doc.entities_deleted, 1);
  });
});

describe('move', () => {
  const entities = async (file: string) =>
    rowsOf(await ok('query', file, '--full', '--limit', '100'), 'entities');

  const moveAll = async (file: string, out: string, kinds: string[]) => {
    const rows = (await entities(file)).filter((r) =>
      kinds.includes(String(r.kind)),
    );
    writeFileSync(
      join(dir, `${out}.json`),
      JSON.stringify({
        ops: rows.map((r) => ({ op: 'move', h: r.h, by: [1000, 500] })),
      }),
    );
    const doc = await ok('edit', file, '--ops', `${out}.json`, '--out', out);
    assert.equal(doc.entities_changed, rows.length);
    return rows;
  };

  it('moves hatches and splines, shape and all', async () => {
    const rows = await moveAll('sheet-2018.dwg', 'moved-sheet.dwg', [
      'HATCH',
      'SPLINE',
    ]);
    assert.equal(rows.length, 6);
    const diff = rowsOf(
      await ok('diff', 'sheet-2018.dwg', 'moved-sheet.dwg', '--each'),
      'entities',
    );
    assert.equal(diff.length, 6);
    assert.ok(diff.every((r) => r.change === 'changed: geometry'));
  });

  it('moves mirrored entities the way asked, and aligned text with its point', async () => {
    writeFileSync(join(dir, 'mirrored.dxf'), mirroredDxf());
    await ok('convert', 'mirrored.dxf', '--out', 'mirrored.dwg');
    await moveAll('mirrored.dwg', 'moved-mirrored.dwg', [
      'CIRCLE',
      'INSERT',
      'TEXT',
    ]);
    // Where each is drawn, in world coordinates.
    const box = async (file: string) => {
      const doc = await ok('render', file, '--out', `${file}.svg`, '--force');
      return String(doc.box)
        .split(/,| to /)
        .map(Number);
    };
    const before = await box('mirrored.dwg');
    const after = await box('moved-mirrored.dwg');
    const by = [1000, 500, 1000, 500];
    for (const [i, got] of after.entries()) {
      const want = (before[i] as number) + (by[i] as number);
      assert.ok(Math.abs(got - want) < 1, `${got} for ${want}`);
    }
  });
});

describe('a sheet exported from a building model', () => {
  // The objects the engine reads the content of, by handle; an image's
  // reactor by the image that owns it, since the writer makes it again.
  const contents = (file: string) =>
    execFileSync(enginePath(), ['read', join(dir, file), '--entities'], {
      encoding: 'utf8',
    })
      .split('\n')
      .filter((l) => l.includes('"type":"content"'))
      .map((l) => JSON.parse(l))
      .map(({ p: _p, h, top: _top, ...c }) =>
        JSON.stringify(c.name === 'IMAGEDEF_REACTOR' ? c : { h, ...c }),
      )
      .sort();
  const opsFile = (name: string, ops: unknown[]) => {
    writeFileSync(join(dir, name), JSON.stringify({ ops }));
    return name;
  };
  const noteLine = async (file: string) => {
    const line = rowsOf(
      await ok('query', file, '--layer', 'NOTE'),
      'entities',
    )[0];
    assert.equal(line?.kind, 'LINE');
    return String(line?.h);
  };

  before(() => {
    // The engine writes the DWG itself: a DXF source of these records is
    // refused, as the DXF reader does not keep them.
    writeFileSync(join(dir, 'revit.dxf'), revitSheetDxf());
    writeFileSync(join(dir, 'revit-none.json'), JSON.stringify({ ops: [] }));
    for (const [as, code] of [
      ['2018', 'AC1032'],
      ['2013', 'AC1027'],
    ] as const)
      execFileSync(enginePath(), [
        'edit',
        join(dir, 'revit.dxf'),
        '--ops',
        join(dir, 'revit-none.json'),
        '--out',
        join(dir, `revit-${as}.dwg`),
        '--as',
        code,
      ]);
  });

  it('holds visual styles, xrecords, an image and a draw order, and is editable', async () => {
    const info = await ok('info', 'revit-2018.dwg', '--full');
    assert.equal(info.editable, 'yes', String(info.editable_reason));
    const names = contents('revit-2018.dwg').map((c) => JSON.parse(c).name);
    for (const [name, count] of [
      ['VISUALSTYLE', 3],
      ['XRECORD', 3],
      ['IMAGEDEF', 1],
      ['IMAGEDEF_REACTOR', 1],
      ['RASTERVARIABLES', 1],
      ['SORTENTSTABLE', 1],
    ] as const)
      assert.equal(names.filter((n) => n === name).length, count, name);
  });

  for (const as of ['2018', '2013'])
    it(`edits a ${as} sheet: only the moved line changes, every record stays`, async () => {
      const file = `revit-${as}.dwg`;
      const h = await noteLine(file);
      const out = `revit-${as}-moved.dwg`;
      const doc = await ok(
        'edit',
        file,
        '--ops',
        opsFile(`revit-move-${as}.json`, [{ op: 'move', h, by: [0, -200] }]),
        '--out',
        out,
        '--as',
        as,
      );
      assert.equal(doc.entities_changed, 1);
      assert.deepEqual(
        rowsOf(await ok('diff', file, out, '--each'), 'entities').map((r) => [
          r.h,
          r.change,
        ]),
        [[h, 'changed: geometry']],
      );
      assert.deepEqual(contents(out), contents(file));
    });

  it('moves the image, and deletes it with its reactor', async () => {
    await ok(
      'edit',
      'revit-2018.dwg',
      '--ops',
      opsFile('revit-image-move.json', [
        { op: 'move', h: REVIT.image, by: [10, 5] },
      ]),
      '--out',
      'revit-image-moved.dwg',
    );
    const moved = rowsOf(
      await ok(
        'query',
        'revit-image-moved.dwg',
        '--space',
        'Sheet',
        '--handle',
        REVIT.image,
      ),
      'entities',
    )[0];
    assert.equal(moved?.at, '710,25');
    const doc = await ok(
      'edit',
      'revit-2018.dwg',
      '--ops',
      opsFile('revit-image-delete.json', [{ op: 'delete', h: REVIT.image }]),
      '--out',
      'revit-no-image.dwg',
    );
    assert.equal(doc.entities_deleted, 1);
    const left = contents('revit-no-image.dwg').map((c) => JSON.parse(c).name);
    assert.equal(left.includes('IMAGEDEF_REACTOR'), false);
    assert.equal(left.includes('IMAGEDEF'), true);
  });

  it('deletes lines in the draw order and with records, which go with them', async () => {
    await ok(
      'edit',
      'revit-2018.dwg',
      '--ops',
      opsFile('revit-delete.json', [
        { op: 'delete', h: REVIT.ordered },
        { op: 'delete', h: REVIT.tagged },
      ]),
      '--out',
      'revit-deleted.dwg',
    );
    const after = contents('revit-deleted.dwg').map((c) => JSON.parse(c));
    const order = after.find((c) => c.name === 'SORTENTSTABLE');
    assert.deepEqual(order?.pairs, []);
    assert.equal(after.filter((c) => c.name === 'XRECORD').length, 2);
  });

  it('names the object types the CAD library cannot read, and points to the overlay', async () => {
    writeFileSync(join(dir, 'revit-unknown.dxf'), revitSheetDxf(true));
    const info = await ok('info', 'revit-unknown.dxf');
    assert.match(
      String(info.editable_reason),
      /cannot read, which no copy can keep: section view styles \(ACDBSECTIONVIEWSTYLE\), Advance Steel records \(ASTDWGID\);/,
    );
    const doc = await fails(
      'would_lose',
      'edit',
      'revit-unknown.dxf',
      '--ops',
      opsFile('revit-unknown.json', [{ op: 'add_layer', name: 'REV' }]),
      '--out',
      'revit-unknown-edited.dwg',
    );
    assert.equal(
      doc.unknown_types,
      'section view styles (ACDBSECTIONVIEWSTYLE), Advance Steel records (ASTDWGID)',
    );
    assert.match(String(doc.message), /create --like <file>/);
    assert.match(String(doc.message), /--out <name>\.dxf/);
    // The overlay the refusal points to is written, as DWG and as DXF.
    writeFileSync(
      join(dir, 'revit-note.json'),
      JSON.stringify({
        layers: [{ name: 'REV', color: 1 }],
        entities: [
          {
            kind: 'text',
            layer: 'REV',
            at: [0, 0],
            height: 100,
            value: 'Rev A',
          },
        ],
      }),
    );
    for (const out of ['revit-note.dwg', 'revit-note.dxf'])
      await ok(
        'create',
        '--like',
        'revit-unknown.dxf',
        '--spec',
        'revit-note.json',
        '--out',
        out,
      );
  });

  it('converts to 2013, and refuses versions and formats that change the records', async () => {
    await ok(
      'convert',
      'revit-2018.dwg',
      '--out',
      'revit-to-2013.dwg',
      '--as',
      '2013',
    );
    assert.deepEqual(contents('revit-to-2013.dwg'), contents('revit-2018.dwg'));
    for (const as of ['2010', '2004']) {
      const doc = await fails(
        'would_lose',
        'convert',
        'revit-2018.dwg',
        '--out',
        `revit-to-${as}.dwg`,
        '--as',
        as,
      );
      assert.match(String(doc.first), /VISUALSTYLE \(in another version\) x3/);
    }
    const dxf = await fails(
      'would_lose',
      'convert',
      'revit-2018.dwg',
      '--out',
      'revit-copy.dxf',
    );
    assert.match(String(dxf.message), /VISUALSTYLE \(in DXF\)/);
    assert.match(String(dxf.message), /XRECORD \(in DXF\)/);
    const fromDxf = await fails(
      'would_lose',
      'convert',
      'revit.dxf',
      '--out',
      'revit-from-dxf.dwg',
    );
    assert.match(String(fromDxf.message), /IMAGE \(in DXF\)/);
    assert.equal(existsSync(join(dir, 'revit-copy.dxf')), false);
  });
});

describe('objects the CAD library does not read', () => {
  // Made-up sheets (test/fixtures/unknown-objects): from 2007 on a sun on the
  // active viewport and one on a paper-space viewport, at every version a
  // section and a detail view style, the detail one with an xrecord, and
  // four kinds of Advance Steel records, one on a pipe line. ACadSharp reads
  // none of these; the engine keeps each as the bytes it was read with.
  const fixtures = fileURLToPath(
    new URL('../fixtures/unknown-objects/', import.meta.url),
  );
  const AT: Array<[string, string, number]> = [
    ['2018', 'AC1032', 10],
    ['2013', 'AC1027', 10],
    ['2010', 'AC1024', 10],
    ['2004', 'AC1018', 8],
    ['2000', 'AC1015', 8],
  ];
  const records = (file: string) =>
    execFileSync(enginePath(), ['read', join(dir, file), '--entities'], {
      encoding: 'utf8',
    })
      .split('\n')
      .filter((l) => l.includes('"type":"content"'))
      .map((l) => JSON.parse(l) as Record<string, unknown>);
  const kept = (file: string) =>
    records(file)
      .filter((c) => c.raw)
      .map(({ p: _p, ...c }) => JSON.stringify(c))
      .sort();
  const opsFile = (name: string, ops: unknown[]) => {
    writeFileSync(join(dir, name), JSON.stringify({ ops }));
    return name;
  };
  const noteLine = async (file: string) =>
    String(
      rowsOf(await ok('query', file, '--layer', 'NOTE'), 'entities')[0]?.h,
    );

  before(() => {
    for (const [as] of AT)
      copyFileSync(
        join(fixtures, `unknown-${as}.dwg`),
        join(dir, `unknown-${as}.dwg`),
      );
  });

  it('a sheet holding them is editable as DWG, and info says a DXF copy would not keep them', async () => {
    const info = await ok('info', 'unknown-2018.dwg');
    assert.equal(info.editable, 'yes', String(info.editable_reason));
    assert.match(
      String(info.editable_reason),
      /DXF copy would also not keep: VISUALSTYLE \(in DXF\).*, nor objects the CAD library cannot read: .*sun settings \(SUN\)/,
    );
    const names = kept('unknown-2018.dwg').map((c) => JSON.parse(c).name);
    for (const [name, count] of [
      ['SUN', 2],
      ['ACDBSECTIONVIEWSTYLE', 1],
      ['ACDBDETAILVIEWSTYLE', 1],
      ['ASTDWGID', 1],
      ['ASTCOUNTER', 3],
      ['ASTDBUNITS', 1],
      ['ASTDBCLASSREGIST', 1],
    ] as const)
      assert.equal(names.filter((n) => n === name).length, count, name);
  });

  for (const [as, code, count] of AT)
    it(`edits a ${as} sheet: only the moved line changes, each object is kept byte for byte`, async () => {
      const file = `unknown-${as}.dwg`;
      const before = kept(file);
      assert.equal(before.length, count);
      const h = await noteLine(file);
      const out = `unknown-${as}-moved.dwg`;
      const doc = await ok(
        'edit',
        file,
        '--ops',
        opsFile(`unknown-move-${as}.json`, [{ op: 'move', h, by: [0, -200] }]),
        '--out',
        out,
        '--as',
        as,
      );
      assert.equal(doc.version, code);
      assert.equal(doc.entities_changed, 1);
      assert.deepEqual(
        rowsOf(await ok('diff', file, out, '--each'), 'entities').map((r) => [
          r.h,
          r.change,
        ]),
        [[h, 'changed: geometry']],
      );
      assert.deepEqual(kept(out), before);
      // The xrecord on the detail view style, which hangs on what was lost
      // before, is kept too.
      const notes = (f: string) =>
        records(f).filter((c) => c.under === 'ACDBDETAILVIEWSTYLE');
      assert.equal(notes(out).length, 1);
      assert.deepEqual(notes(out), notes(file));
    });

  it('deletes the pipe line that holds an Advance Steel record, and the record goes with it', async () => {
    const pipe = records('unknown-2018.dwg').find(
      (c) =>
        c.raw && c.name === 'ASTCOUNTER' && !['', '0'].includes(String(c.top)),
    );
    assert.ok(pipe, 'a record on a pipe line');
    const doc = await ok(
      'edit',
      'unknown-2018.dwg',
      '--ops',
      opsFile('unknown-delete.json', [{ op: 'delete', h: pipe.top }]),
      '--out',
      'unknown-no-pipe.dwg',
    );
    assert.equal(doc.entities_deleted, 1);
    assert.deepEqual(
      kept('unknown-no-pipe.dwg'),
      kept('unknown-2018.dwg').filter((c) => JSON.parse(c).h !== pipe.h),
    );
  });

  it('refuses a DXF copy and another version, and names the types in plain words', async () => {
    const dxf = await fails(
      'would_lose',
      'convert',
      'unknown-2018.dwg',
      '--out',
      'unknown-copy.dxf',
    );
    assert.match(
      String(dxf.message),
      /a DXF copy would not keep: .*, nor objects the CAD library cannot read: .*sun settings \(SUN\).*; write a DWG instead/,
    );
    assert.match(String(dxf.unknown_types), /Advance Steel records \(/);
    const older = await fails(
      'would_lose',
      'convert',
      'unknown-2018.dwg',
      '--out',
      'unknown-to-2013.dwg',
      '--as',
      '2013',
    );
    assert.match(
      String(older.message),
      /which only a DWG copy of its own version keeps: .*section view styles \(ACDBSECTIONVIEWSTYLE\).*; write a DWG of its own version instead, with `--as 2018`/,
    );
    for (const f of ['unknown-copy.dxf', 'unknown-to-2013.dwg'])
      assert.equal(existsSync(join(dir, f)), false);
  });

  it('converts to its own version with every object kept', async () => {
    await ok(
      'convert',
      'unknown-2013.dwg',
      '--out',
      'unknown-2013-copy.dwg',
      '--as',
      '2013',
    );
    assert.deepEqual(kept('unknown-2013-copy.dwg'), kept('unknown-2013.dwg'));
  });
});
