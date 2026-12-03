#!/usr/bin/env node
// Round-trip evidence for HATCH, SPLINE, DIMENSION and IMAGE, and for the
// visual styles, xrecords, image definitions and reactors, raster variables
// and draw-order tables, on ACadSharp's sample drawings, which AutoCAD wrote
// (docs/write-matrix.md). The engine re-saves each sample as DWG and moves
// its hatches, splines and images; every record of those kinds, and every
// such object, must read back as the tool's own verify step expects. The
// samples hold other kinds the writer loses, so this asks the engine
// directly, not the CLI, whose preflight would refuse them; objects that hang
// on those kinds go with them and are left out of the count. Objects of types
// ACadSharp does not read, which the engine keeps as their bytes, are counted
// at the sample's own version only, the one copy that carries them: each
// sample is also re-saved at its own version where the engine writes it.
//
//   node scripts/oracles/sample-writes.mjs --engine <binary> --samples <dir>
//     --work <dir> --report <file.json>
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { changes } from '../../src/commands/compare.ts';
import { emptyDrawing, reduce } from '../../src/model/drawing.ts';
import {
  keepsVisualStyles,
  preflight,
  VERIFIED_KINDS,
  VERIFIED_OBJECTS,
} from '../../src/write/preflight.ts';
import { carriedOut, contentLost } from '../../src/write/verify.ts';

const { values: v } = parseArgs({
  options: {
    engine: { type: 'string' },
    samples: { type: 'string' },
    work: { type: 'string' },
    report: { type: 'string' },
  },
});
const engine = resolve(v.engine);
const work = resolve(v.work);
rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });

const KINDS = ['HATCH', 'SPLINE', 'DIMENSION', 'IMAGE'];
const OBJECTS = [
  'VISUALSTYLE',
  'XRECORD',
  'IMAGEDEF',
  'IMAGEDEF_REACTOR',
  'RASTERVARIABLES',
  'SORTENTSTABLE',
];
const BY = [1000, 500, 0];

const run = (args) =>
  spawnSync(engine, args, { encoding: 'utf8', maxBuffer: 1 << 30 });

function read(file) {
  const r = run(['read', file, '--entities']);
  if (r.status !== 0) throw new Error(`the engine could not read ${file}`);
  const d = emptyDrawing();
  for (const line of r.stdout.split('\n'))
    if (line) reduce(d, JSON.parse(line));
  return d;
}

function write(source, ops, as, out) {
  const opsFile = `${out}.ops.json`;
  writeFileSync(opsFile, JSON.stringify({ ops }));
  const r = run(['edit', source, '--ops', opsFile, '--out', out, '--as', as]);
  if (r.status !== 0) throw new Error(`the engine could not write ${out}`);
  return read(out);
}

/**
 * The objects a write of this sample must keep: not those that hang on an
 * object type or entity kind the writer is known to lose, visual styles only
 * where the version keeps them, and objects kept as read, with what hangs
 * on them, only at the sample's own version.
 */
function kept(d, as) {
  const kinds = new Map(d.entities.map((e) => [e.h, e.kind]));
  const own = as === d.header.version;
  const raw = new Set(d.contents.filter((c) => c.raw).map((c) => c.name));
  return d.contents.filter(
    (c) =>
      (!c.under ||
        VERIFIED_OBJECTS.has(c.under) ||
        (own && raw.has(c.under))) &&
      (!c.top || !kinds.has(c.top) || VERIFIED_KINDS.has(kinds.get(c.top))) &&
      (c.name !== 'VISUALSTYLE' || keepsVisualStyles(d.header.version, as)) &&
      (!c.raw || own),
  );
}

/** The versions the engine writes a sample at: 2018, 2004 and its own. */
const OWN = new Set(['AC1015', 'AC1018', 'AC1024', 'AC1027', 'AC1032']);
const targets = (version) =>
  [...new Set(['AC1032', 'AC1018', version])].filter((as) => OWN.has(as));

const rows = [];
const RAW = 'kept as read';
const checked = Object.fromEntries(
  [...KINDS, ...OBJECTS, RAW].map((k) => [k, 0]),
);
const files = readdirSync(v.samples).filter((f) => /\.dwg$/i.test(f));
for (const file of files) {
  const source = join(v.samples, file);
  statSync(source);
  const d = read(source);
  const mine = d.entities.filter((e) => KINDS.includes(e.kind));
  const spaces = new Set(
    [...d.blocks.values()].filter((b) => b.layout).map((b) => b.name),
  );
  // Move every hatch, spline and image of model space and the layouts.
  const moves = mine
    .filter((e) => e.kind !== 'DIMENSION' && spaces.has(e.owner))
    .map((e) => ({ op: 'move', h: e.h, by: BY }));
  for (const as of targets(d.header.version)) {
    // A pre-2013 copy of a spline with fit points is refused by the
    // preflight; those splines are left out here for the same reason.
    const refused = preflight(d, 'dwg', as).losses.some((l) =>
      l.name.startsWith('SPLINE'),
    );
    for (const [how, ops] of [
      ['re-saved', []],
      ['moved', moves],
    ]) {
      const written = write(
        source,
        ops,
        as,
        join(work, `${file}-${as}-${how}.dwg`),
      );
      const after = new Map(written.entities.map((e) => [e.h, e]));
      const moved = new Map(ops.map((o) => [o.h, o]));
      const row = { file, as, how, compared: 0, wrong: [] };
      const objects = kept(d, as);
      for (const c of objects) {
        const one = contentLost({ ...d, contents: [c] }, written, new Set());
        row.compared++;
        checked[c.raw ? RAW : c.name]++;
        if (one) row.wrong.push(`${c.name} ${c.h}`);
      }
      for (const e of mine) {
        if (refused && e.kind === 'SPLINE' && e.fit?.length) continue;
        const got = after.get(e.h);
        const op = moved.get(e.h);
        const ok =
          got && (op ? carriedOut(e, got, [op]) : changes(e, got).length === 0);
        row.compared++;
        if (!op || how === 'moved') checked[e.kind]++;
        if (!ok) row.wrong.push(`${e.kind} ${e.h}`);
      }
      rows.push(row);
    }
  }
}
const failed = rows.filter((r) => r.wrong.length);
const missing = [...KINDS, ...OBJECTS, RAW].filter((k) => !checked[k]);
const report = { samples: files.length, checked, rows };
writeFileSync(v.report, JSON.stringify(report, null, 2));
console.log(
  `${files.length} samples; records compared: ${[...KINDS, ...OBJECTS, RAW].map((k) => `${k} ${checked[k]}`).join(', ')}; ${failed.length} of ${rows.length} writes with a difference`,
);
for (const r of failed)
  console.log(
    `  ${r.file} ${r.as} ${r.how}: ${r.wrong.slice(0, 5).join(', ')}`,
  );
if (failed.length || missing.length || !files.length) process.exit(1);
