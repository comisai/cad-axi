#!/usr/bin/env node
// The write matrix with independent readers (design §12, implementation plan
// T42): the built CLI writes the sample at every version it offers, as DWG
// and as DXF, through `create`, `convert` and `edit`. LibreDWG's dwgread
// reads every DWG and ezdxf every DXF; each must find every entity kind the
// engine wrote, with the same counts. LibreDWG and ezdxf run in CI only.
//
// A made-up sheet exported from a building model, with visual styles,
// xrecords, an image and a draw order, is edited too: LibreDWG must read every
// entity and every such object. So are made-up sheets holding objects
// ACadSharp does not read, at each version: LibreDWG must find the same
// entities and objects in the copy as in the sheet.
//
//   node scripts/oracles/write-matrix.mjs --cli <dist/bin/cad-axi.js>
//     --engine <engine binary> --libredwg <bin dir>
//     --python <python with ezdxf> --work <dir> --report <file.json>
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { decode } from '@toon-format/toon';
import { blockQueryDxf, overlaySpec } from '../../test/fixtures/block-query.ts';
import { dimensionsDxf } from '../../test/fixtures/dimensions.ts';
import {
  minimalEditDxf,
  resizeLineOps,
  structuredEditDxf,
} from '../../test/fixtures/edit-guard.ts';
import { REVIT, revitSheetDxf } from '../../test/fixtures/revit-sheet.ts';
import { SHEET } from '../../test/fixtures/sheet.ts';

const { values: v } = parseArgs({
  options: {
    cli: { type: 'string' },
    engine: { type: 'string' },
    libredwg: { type: 'string' },
    python: { type: 'string' },
    work: { type: 'string' },
    report: { type: 'string' },
  },
});
const work = resolve(v.work);
rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });
const gates = [];
const gate = (name, ok, detail) =>
  gates.push({ name, ok: Boolean(ok), detail });
const sh = (cmd, args, cwd = work) =>
  spawnSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 1 << 30,
    timeout: 300_000,
  });
const cli = (...args) => sh(process.execPath, [resolve(v.cli), ...args]);
const here = new URL('.', import.meta.url).pathname;

// Every kind the grammar writes, in a model space and a block.
const spec = {
  units: 'mm',
  codepage: 'ANSI_1255',
  time: '2026-01-01T00:00:00Z',
  layers: [
    { name: 'SAN', color: 3 },
    { name: 'NOTES', color: 7 },
  ],
  blocks: [
    {
      name: 'TAG',
      entities: [
        { kind: 'circle', center: [0, 0], radius: 100 },
        {
          kind: 'attdef',
          tag: 'NO',
          prompt: 'No',
          value: '',
          at: [150, 0],
          height: 50,
        },
      ],
    },
  ],
  entities: [
    { kind: 'line', layer: 'SAN', from: [0, 0], to: [1000, 0] },
    {
      kind: 'polyline',
      layer: 'SAN',
      pts: [
        [1000, 0],
        [2000, 1000],
        [2000, 2000],
      ],
      bulges: [0.41421356, 0, 0],
    },
    { kind: 'circle', layer: 'SAN', center: [500, 500], radius: 50 },
    {
      kind: 'arc',
      layer: 'SAN',
      center: [0, 0],
      radius: 300,
      start: 0,
      end: 90,
    },
    { kind: 'point', layer: 'SAN', at: [10, 10] },
    {
      kind: 'text',
      layer: 'NOTES',
      at: [0, -200],
      height: 100,
      value: 'שלום 110',
    },
    {
      kind: 'mtext',
      layer: 'NOTES',
      at: [0, -400],
      height: 100,
      value: 'צנרת\nnext line',
    },
    {
      kind: 'insert',
      layer: 'SAN',
      block: 'TAG',
      at: [3000, 0],
      rotation: 30,
      attribs: { NO: '7' },
    },
  ],
};
writeFileSync(join(work, 'spec.json'), JSON.stringify(spec));
// The sample drawing, drawn by the test DXF writer.
const sample = sh(process.execPath, [
  '-e',
  `import(${JSON.stringify(join(here, '../../test/fixtures/sample.ts'))}).then((m) => require('node:fs').writeFileSync('sample.dxf', m.sampleDxf()))`,
]);
gate(
  'the sample drawing is written',
  sample.status === 0,
  sample.stderr.slice(-300),
);

const IGNORED = new Set([
  'ATTRIB',
  'SEQEND',
  'BLOCK',
  'ENDBLK',
  'VERTEX_2D',
  'VERTEX_3D',
  'VERTEX',
]);
const engineKinds = (file) => {
  const r = cli('info', file, '--full');
  const kinds = {};
  for (const line of r.stdout.split('\n')) {
    const m = /^ {2}([A-Z0-9_]+),(\d+)$/.exec(line);
    if (m) kinds[m[1]] = Number(m[2]);
  }
  return { status: r.status, kinds, out: r.stdout.slice(0, 400) };
};
const libredwgKinds = (file) => {
  const out = `${file}.json`;
  const r = sh(join(v.libredwg, 'dwgread'), ['-O', 'JSON', '-o', out, file]);
  let doc = null;
  try {
    doc = JSON.parse(readFileSync(join(work, out), 'utf8'));
  } catch {
    // The read failed; reported below.
  }
  const kinds = {};
  for (const o of doc?.OBJECTS ?? [])
    if (typeof o.entity === 'string' && !IGNORED.has(o.entity)) {
      const kind = o.entity.startsWith('DIMENSION_') ? 'DIMENSION' : o.entity;
      kinds[kind] = (kinds[kind] ?? 0) + 1;
    }
  const objects = {};
  for (const o of doc?.OBJECTS ?? [])
    if (typeof o.object === 'string')
      objects[o.object] = (objects[o.object] ?? 0) + 1;
  return { status: r.status, kinds, objects, err: r.stderr.slice(-200) };
};
const ezdxfKinds = (file) => {
  const r = sh(v.python, [join(here, 'read_dxf.py'), join(work, file)]);
  try {
    const doc = JSON.parse(r.stdout);
    return {
      status: r.status,
      kinds: doc.all_kinds ?? doc.kinds,
      audit: doc.audit_errors,
      layers: doc.layers,
    };
  } catch {
    return { status: r.status, kinds: {}, err: r.stderr.slice(-200) };
  }
};
const same = (a, b) => {
  const keys = new Set(
    [...Object.keys(a), ...Object.keys(b)].filter((k) => !IGNORED.has(k)),
  );
  const diff = {};
  for (const k of keys)
    if ((a[k] ?? 0) !== (b[k] ?? 0)) diff[k] = [a[k] ?? 0, b[k] ?? 0];
  return diff;
};

writeFileSync(join(work, 'sheet.json'), JSON.stringify(SHEET));
writeFileSync(join(work, 'dimensions.dxf'), dimensionsDxf());
const rows = [];
for (const as of ['2018', '2013', '2010', '2004', '2000']) {
  for (const format of ['dwg', 'dxf']) {
    for (const [how, args] of [
      ['create', ['create', '--spec', 'spec.json']],
      ['convert', ['convert', 'sample.dxf']],
      // Hatches and splines; then dimensions, from another program's file.
      ['sheet', ['create', '--spec', 'sheet.json']],
      ['dimensions', ['convert', 'dimensions.dxf']],
    ]) {
      const out = `${how}-${as}.${format}`;
      const w = cli(...args, '--out', out, '--as', as);
      const row = { how, as, format, write: w.status };
      if (w.status !== 0) {
        row.error = w.stdout.slice(0, 300);
        rows.push(row);
        gate(`${how} ${as} ${format}: written and checked`, false, row);
        continue;
      }
      const mine = engineKinds(out);
      const theirs = format === 'dwg' ? libredwgKinds(out) : ezdxfKinds(out);
      row.engine = mine.kinds;
      row.other = theirs.kinds;
      row.diff = same(mine.kinds, theirs.kinds);
      rows.push(row);
      gate(
        `${how} ${as} ${format}: ${format === 'dwg' ? 'LibreDWG' : 'ezdxf'} reads every entity`,
        Object.keys(row.diff).length === 0 &&
          Object.keys(mine.kinds).length > 0,
        row,
      );
    }
  }
}

for (const [name, fixture, kinds] of [
  ['minimal', minimalEditDxf(250), { LINE: 1 }],
  ['structured', structuredEditDxf(), { LINE: 1, CIRCLE: 1, POINT: 1 }],
]) {
  const file = `${name}.dxf`;
  const ops = `${name}.json`;
  writeFileSync(join(work, file), fixture);
  const query = cli('query', file, '--type', 'LINE');
  const handle = query.status === 0 && decode(query.stdout).entities?.[0]?.h;
  if (typeof handle !== 'string') {
    gate(`edit ${name}: the source line has a handle`, false, query.stdout);
    continue;
  }
  writeFileSync(join(work, ops), JSON.stringify(resizeLineOps(handle)));
  for (const format of ['dwg', 'dxf']) {
    const out = `edit-${name}.${format}`;
    const write = cli('edit', file, '--ops', ops, '--out', out);
    const read =
      write.status === 0
        ? format === 'dwg'
          ? libredwgKinds(out)
          : ezdxfKinds(out)
        : { status: write.status, err: write.stdout };
    gate(
      `edit ${name} as ${format}: ${format === 'dwg' ? 'LibreDWG' : 'ezdxf'} reads every entity`,
      read.status === 0 && Object.keys(same(kinds, read.kinds)).length === 0,
      read,
    );
  }
}

// An edit of a DWG that holds hatches and splines: every one is moved, and LibreDWG must still read every entity.
{
  const found = cli('query', 'sheet-2018.dwg', '--full', '--limit', '100');
  const entities = found.status === 0 ? decode(found.stdout).entities : [];
  const ops = (entities ?? [])
    .filter((e) => e.kind === 'HATCH' || e.kind === 'SPLINE')
    .map((e) => ({ op: 'move', h: String(e.h), by: [1000, 500] }));
  writeFileSync(join(work, 'sheet-move.json'), JSON.stringify({ ops }));
  const write = cli(
    'edit',
    'sheet-2018.dwg',
    '--ops',
    'sheet-move.json',
    '--out',
    'sheet-moved.dwg',
  );
  const mine = engineKinds('sheet-moved.dwg');
  const read = libredwgKinds('sheet-moved.dwg');
  gate(
    'edit a sheet, moving its hatches and splines: LibreDWG reads every entity',
    ops.length === 6 &&
      write.status === 0 &&
      read.status === 0 &&
      Object.keys(same(mine.kinds, read.kinds)).length === 0,
    { write: write.stdout.slice(0, 300), diff: same(mine.kinds, read.kinds) },
  );
}

// A sheet exported from a building model. The engine writes the DWG itself,
// since the CLI refuses a DXF source of these records; the CLI then edits it.
{
  writeFileSync(join(work, 'revit.dxf'), revitSheetDxf());
  writeFileSync(join(work, 'revit-none.json'), JSON.stringify({ ops: [] }));
  const made = sh(resolve(v.engine), [
    'edit',
    'revit.dxf',
    '--ops',
    'revit-none.json',
    '--out',
    'revit.dwg',
    '--as',
    'AC1032',
  ]);
  const note = cli('query', 'revit.dwg', '--layer', 'NOTE');
  const h = note.status === 0 && decode(note.stdout).entities?.[0]?.h;
  writeFileSync(
    join(work, 'revit-ops.json'),
    JSON.stringify({
      ops: [
        { op: 'move', h: String(h), by: [0, -200] },
        { op: 'move', h: REVIT.image, by: [10, 5] },
        { op: 'delete', h: REVIT.ordered },
      ],
    }),
  );
  const write = cli(
    'edit',
    'revit.dwg',
    '--ops',
    'revit-ops.json',
    '--out',
    'revit-edited.dwg',
  );
  const mine = engineKinds('revit-edited.dwg');
  const read = libredwgKinds('revit-edited.dwg');
  const want = {
    VISUALSTYLE: 3,
    XRECORD: 3,
    IMAGEDEF: 1,
    IMAGEDEF_REACTOR: 1,
    RASTERVARIABLES: 1,
    SORTENTSTABLE: 1,
  };
  const objects = Object.fromEntries(
    Object.keys(want).map((k) => [k, read.objects?.[k] ?? 0]),
  );
  gate(
    'edit a sheet from a building model: LibreDWG reads every entity, visual style, xrecord, image object and draw order',
    made.status === 0 &&
      write.status === 0 &&
      read.status === 0 &&
      Object.keys(same(mine.kinds, read.kinds)).length === 0 &&
      Object.keys(want).every((k) => objects[k] === want[k]),
    {
      write: write.stdout.slice(0, 300),
      diff: same(mine.kinds, read.kinds),
      objects,
    },
  );
}

// Made-up sheets holding objects ACadSharp does not read (suns, view
// styles, Advance Steel records; test/fixtures/unknown-objects). The engine
// keeps them as read: an edit at the sheet's own version must leave LibreDWG
// finding every entity kind and every object type, each as many times.
for (const as of ['2018', '2013', '2010', '2004', '2000']) {
  const src = `unknown-${as}.dwg`;
  copyFileSync(
    join(here, '../../test/fixtures/unknown-objects', src),
    join(work, src),
  );
  const note = cli('query', src, '--layer', 'NOTE');
  const h = note.status === 0 && decode(note.stdout).entities?.[0]?.h;
  writeFileSync(
    join(work, `unknown-ops-${as}.json`),
    JSON.stringify({ ops: [{ op: 'move', h: String(h), by: [0, -200] }] }),
  );
  const out = `unknown-${as}-edited.dwg`;
  const write = cli(
    'edit',
    src,
    '--ops',
    `unknown-ops-${as}.json`,
    '--out',
    out,
    '--as',
    as,
  );
  const before = libredwgKinds(src);
  const after = libredwgKinds(out);
  const objects = same(before.objects ?? {}, after.objects ?? {});
  const kept = ['SUN', 'SECTIONVIEWSTYLE', 'DETAILVIEWSTYLE', 'UNKNOWN_OBJ']
    .filter((k) => before.objects?.[k])
    .map((k) => `${k} ${after.objects?.[k] ?? 0}`);
  gate(
    `edit a ${as} sheet holding objects the CAD library does not read: LibreDWG reads every entity and object, kept as read (${kept.join(', ')})`,
    write.status === 0 &&
      before.status === 0 &&
      after.status === 0 &&
      Object.keys(same(before.kinds, after.kinds)).length === 0 &&
      Object.keys(objects).length === 0 &&
      (before.objects?.UNKNOWN_OBJ ?? 0) > 0,
    {
      write: write.stdout.slice(0, 300),
      kinds: same(before.kinds, after.kinds),
      objects,
      err: after.err,
    },
  );
}

writeFileSync(join(work, 'xref-host.dxf'), blockQueryDxf());
writeFileSync(join(work, 'overlay.json'), JSON.stringify(overlaySpec));
const overlay = cli(
  'create',
  '--like',
  'xref-host.dxf',
  '--spec',
  'overlay.json',
  '--out',
  'overlay.dxf',
);
const layerNames = ezdxfKinds('overlay.dxf').layers;
const reportedLayers =
  overlay.status === 0 ? decode(overlay.stdout).layers : null;
gate(
  'create --like: the reported layer count agrees with ezdxf',
  reportedLayers === layerNames?.length &&
    ['0', 'SYMBOLS', 'MARK'].every((name) => layerNames.includes(name)),
  { write: overlay.status, reportedLayers, layerNames },
);

writeFileSync(
  resolve(v.report),
  `${JSON.stringify({ gates, rows }, null, 1)}\n`,
);
const failed = gates.filter((g) => !g.ok);
console.log(
  `## Write matrix: ${gates.length - failed.length} of ${gates.length} gates pass\n`,
);
for (const g of gates) console.log(`- ${g.ok ? 'pass' : 'FAIL'} ${g.name}`);
if (failed.length) {
  for (const g of failed)
    console.log(`\n${g.name}\n${JSON.stringify(g.detail).slice(0, 800)}`);
  process.exit(1);
}
