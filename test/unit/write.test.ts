// The closed grammar of writing, the preflight and the verify step, without
// the engine: a deliberately wrong output must be caught.

import assert from 'node:assert/strict';
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { MAX_LINE, runEngine } from '../../src/bridge/engine.ts';
import { AxiError } from '../../src/errors.ts';
import {
  type Drawing,
  type Entity,
  emptyDrawing,
  type ObjectContent,
} from '../../src/model/drawing.ts';
import { preflight } from '../../src/write/preflight.ts';
import {
  checkOps,
  checkSpec,
  LIMITS,
  type Names,
  outsideCodepage,
} from '../../src/write/schema.ts';
import {
  contentLost,
  verifyCreate,
  verifyEdit,
} from '../../src/write/verify.ts';
import { tempDir } from '../helpers.ts';

const base = (): Names => ({
  layers: new Set(['0', 'SAN']),
  linetypes: new Set(['ByLayer', 'ByBlock', 'Continuous']),
  styles: new Set(['Standard']),
  blocks: new Map([['HEAD', new Set(['SIZE'])]]),
  spaces: new Set(['Model', 'Sheet']),
});

const code = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    if (e instanceof AxiError) return `${e.code}:${e.fields.field ?? ''}`;
    throw e;
  }
  return 'ok';
};

describe('the specification grammar', () => {
  it('accepts every kind', () => {
    const spec = checkSpec(
      {
        units: 'mm',
        layers: [{ name: 'NEW', color: 1 }],
        blocks: [
          {
            name: 'B',
            entities: [
              {
                kind: 'attdef',
                tag: 'T',
                prompt: 'p',
                value: '',
                at: [0, 0],
                height: 1,
              },
            ],
          },
        ],
        entities: [
          { kind: 'line', layer: 'NEW', from: [0, 0], to: [1, 1] },
          {
            kind: 'polyline',
            pts: [
              [0, 0],
              [1, 0],
            ],
            bulges: [0.5, 0],
            closed: false,
          },
          { kind: 'circle', center: [0, 0], radius: 1 },
          { kind: 'arc', center: [0, 0], radius: 1, start: 0, end: 90 },
          {
            kind: 'text',
            at: [0, 0],
            height: 1,
            value: '\u05e9\u05dc\u05d5\u05dd',
            rotation: 30,
          },
          { kind: 'mtext', at: [0, 0], height: 1, value: 'a\nb' },
          { kind: 'point', at: [0, 0, 0] },
          { kind: 'insert', block: 'B', at: [0, 0], attribs: { T: 'x' } },
          {
            kind: 'insert',
            block: 'HEAD',
            at: [0, 0],
            scale: [2, 2],
            space: 'Sheet',
          },
        ],
      },
      base(),
    );
    assert.equal(spec.entities.length, 9);
  });

  it('refuses what it has no word for, naming the field and never the value', () => {
    const one = (e: unknown) =>
      code(() => checkSpec({ entities: [e] }, base()));
    assert.equal(
      one({ kind: 'xref', path: 'C:/x.dwg' }),
      'invalid_spec:spec.entities[0].kind',
    );
    assert.equal(
      one({ kind: 'line', from: [0, 0], to: [1, 1], url: 'http://x' }),
      'invalid_spec:spec.entities[0].url',
    );
    assert.equal(
      one({ kind: 'text', at: [0, 0], height: 1, value: '%<\\AcVar Date>%' }),
      'invalid_spec:spec.entities[0].value',
    );
    assert.equal(
      one({ kind: 'text', at: [0, 0], height: 1, value: 'a\u0007' }),
      'invalid_spec:spec.entities[0].value',
    );
    assert.equal(
      one({ kind: 'text', at: [0, 0], height: 1, value: 'x'.repeat(2001) }),
      'invalid_spec:spec.entities[0].value',
    );
    assert.equal(
      one({ kind: 'line', from: [0, Number.NaN], to: [1, 1] }),
      'invalid_spec:spec.entities[0].from[1]',
    );
    assert.equal(
      one({ kind: 'line', from: [0, 2e9], to: [1, 1] }),
      'invalid_spec:spec.entities[0].from[1]',
    );
    assert.equal(
      one({ kind: 'line', layer: 'NOPE', from: [0, 0], to: [1, 1] }),
      'unknown_layer:spec.entities[0].layer',
    );
    assert.equal(
      one({ kind: 'insert', block: 'NOPE', at: [0, 0] }),
      'unknown_block:spec.entities[0].block',
    );
    assert.equal(
      one({
        kind: 'insert',
        block: 'HEAD',
        at: [0, 0],
        attribs: { NOPE: '1' },
      }),
      'invalid_spec:spec.entities[0].attribs',
    );
    assert.equal(
      one({ kind: 'attdef', tag: 'T', at: [0, 0], height: 1 }),
      'invalid_spec:spec.entities[0].kind',
    );
    assert.equal(
      code(() => checkSpec({ layers: [{ name: 'a/b' }] }, base())),
      'invalid_spec:spec.layers[0].name',
    );
    assert.equal(
      code(() =>
        checkSpec({ styles: [{ name: 'S', font: '../../etc/x.ttf' }] }, base()),
      ),
      'invalid_spec:spec.styles[0].font',
    );
    assert.equal(
      code(() =>
        checkSpec({ blocks: [{ name: '*U1', entities: [] }] }, base()),
      ),
      'invalid_spec:spec.blocks[0].name',
    );
    assert.equal(
      code(() =>
        checkSpec(
          {
            entities: Array.from({ length: 100_001 }, () => ({
              kind: 'point',
              at: [0, 0],
            })),
          },
          base(),
        ),
      ),
      'invalid_spec:spec.entities',
    );
  });

  it('the operations grammar checks handles, tags and layers against the source', () => {
    const targets = {
      kinds: new Map([
        ['1A', 'TEXT'],
        ['2B', 'INSERT'],
        ['3C', 'LINE'],
      ]),
      tags: new Map([['2B', new Set(['SIZE'])]]),
    };
    const ok = checkOps(
      {
        ops: [
          { op: 'set_text', h: '1a', value: 'x' },
          { op: 'set_attribute', h: '2B', tag: 'SIZE', value: '1"' },
          { op: 'add_layer', name: 'NEW', color: 2 },
          { op: 'set_layer', h: '3C', layer: 'NEW' },
          { op: 'add_line', layer: 'NEW', from: [0, 0], to: [1, 1] },
        ],
      },
      base(),
      targets,
    );
    assert.equal(ok[0]?.h, '1A');
    const bad = (op: unknown) =>
      code(() => checkOps({ ops: [op] }, base(), targets));
    assert.equal(
      bad({ op: 'set_text', h: 'FFFF', value: 'x' }),
      'unknown_handle:ops[0].h',
    );
    assert.equal(
      bad({ op: 'set_text', h: '3C', value: 'x' }),
      'invalid_spec:ops[0].h',
    );
    assert.equal(
      bad({ op: 'set_attribute', h: '2B', tag: 'NO', value: 'x' }),
      'invalid_spec:ops[0].tag',
    );
    assert.equal(
      bad({ op: 'set_layer', h: '3C', layer: 'NEW' }),
      'unknown_layer:ops[0].layer',
    );
    assert.equal(bad({ op: 'add_xref', path: 'x' }), 'invalid_spec:ops[0].op');
    assert.equal(
      bad({ op: 'move', h: '3C', by: [0, 0], extra: 1 }),
      'invalid_spec:ops[0].extra',
    );
    assert.equal(
      code(() =>
        checkOps(
          {
            ops: [
              { op: 'delete', h: '3C' },
              { op: 'move', h: '3C', by: [1, 1] },
            ],
          },
          base(),
          targets,
        ),
      ),
      'invalid_spec:ops[1].h',
    );
  });

  it('an edit takes 20,000 operations, and the engine can name every entity they add', () => {
    const line = { op: 'add_line', layer: 'SAN', from: [0, 0], to: [1, 1] };
    const none = { kinds: new Map(), tags: new Map() };
    const list = (n: number) => ({
      ops: Array.from({ length: n }, () => line),
    });
    assert.equal(checkOps(list(20_000), base(), none).length, 20_000);
    assert.equal(
      code(() => checkOps(list(20_001), base(), none)),
      'invalid_spec:ops.ops',
    );
    const added = Array.from({ length: LIMITS.ops }, (_, op) => ({
      op,
      h: 'F'.repeat(16),
    }));
    assert.ok(JSON.stringify(added).length < MAX_LINE * 0.9);
  });

  it('set_layer_props changes a layer the drawing holds, and nothing else', () => {
    const targets = { kinds: new Map(), tags: new Map() };
    const ops = checkOps(
      {
        ops: [
          {
            op: 'set_layer_props',
            name: 'SAN',
            color: 1,
            linetype: 'Continuous',
            on: false,
          },
          { op: 'add_layer', name: 'NEW' },
          { op: 'set_layer_props', name: 'NEW', on: true },
        ],
      },
      base(),
      targets,
    );
    assert.deepEqual(ops[0], {
      op: 'set_layer_props',
      name: 'SAN',
      color: 1,
      linetype: 'Continuous',
      on: false,
    });
    const bad = (...list: unknown[]) =>
      code(() => checkOps({ ops: list }, base(), targets));
    assert.equal(
      bad({ op: 'set_layer_props', name: 'WET-AXIS', color: 1 }),
      'unknown_layer:ops[0].name',
    );
    assert.equal(
      bad({ op: 'set_layer_props', name: 'SAN' }),
      'invalid_spec:ops[0]',
    );
    for (const color of [0, 256, 1.5, '1'])
      assert.equal(
        bad({ op: 'set_layer_props', name: 'SAN', color }),
        'invalid_spec:ops[0].color',
      );
    for (const linetype of ['DASHED', 'ByLayer', 'ByBlock'])
      assert.equal(
        bad({ op: 'set_layer_props', name: 'SAN', linetype }),
        'invalid_spec:ops[0].linetype',
      );
    assert.equal(
      bad({ op: 'set_layer_props', name: 'SAN', on: 'no' }),
      'invalid_spec:ops[0].on',
    );
    assert.equal(
      bad({ op: 'set_layer_props', name: 'SAN', frozen: true }),
      'invalid_spec:ops[0].frozen',
    );
    assert.equal(
      bad(
        { op: 'set_layer_props', name: 'SAN', color: 1 },
        { op: 'set_layer_props', name: 'SAN', color: 2 },
      ),
      'invalid_spec:ops[1].name',
    );
  });

  it('knows which text a code page cannot carry', () => {
    assert.equal(
      outsideCodepage(['\u05e9\u05dc\u05d5\u05dd'], 'ANSI_1255'),
      false,
    );
    assert.equal(outsideCodepage(['\u05e9'], 'ANSI_1252'), true);
    assert.equal(outsideCodepage(['\u00d8110'], 'ANSI_1255'), true);
  });
});

const e = (x: Partial<Entity>): Entity => ({
  h: '1',
  kind: 'LINE',
  layer: '0',
  owner: '*Model_Space',
  color: 256,
  lt: 'ByLayer',
  ...x,
});

function drawing(entities: Entity[]): Drawing {
  const d = emptyDrawing();
  d.layers = [
    {
      name: '0',
      on: true,
      frozen: false,
      locked: false,
      plot: true,
      color: 7,
      linetype: 'Continuous',
      entities: 0,
    },
  ];
  d.blocks.set('*Model_Space', {
    name: '*Model_Space',
    base: [0, 0, 0],
    layout: true,
    anonymous: false,
    external: false,
    overlay: false,
    dependent: false,
    path_present: false,
    attributes: [],
    entities: entities.length,
  });
  for (const x of entities) {
    d.entities.push(x);
    d.byOwner.set(x.owner, [...(d.byOwner.get(x.owner) ?? []), x]);
  }
  return d;
}

describe('hatches, splines and dimensions', () => {
  const one = (x: unknown) => code(() => checkSpec({ entities: [x] }, base()));
  const square = [
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
  ];

  it('the grammar accepts hatches and splines', () => {
    const spec = checkSpec(
      {
        entities: [
          { kind: 'hatch', layer: 'SAN', loops: [square] },
          {
            kind: 'hatch',
            pattern: 'ANSI31',
            pattern_scale: 2,
            pattern_angle: 15,
            loops: [square, square],
          },
          {
            kind: 'spline',
            ctrl: [
              [0, 0],
              [1, 2],
              [2, 0],
              [3, 2],
            ],
          },
          {
            kind: 'spline',
            degree: 2,
            ctrl: [
              [0, 0],
              [1, 2],
              [2, 0],
            ],
            knots: [0, 0, 0, 1, 1, 1],
            weights: [1, 0.5, 1],
          },
          {
            kind: 'spline',
            fit: [
              [0, 0],
              [1, 2],
              [2, 0],
            ],
          },
        ],
      },
      base(),
    );
    assert.equal(spec.entities.length, 5);
  });

  it('the grammar refuses a malformed hatch or spline, and a dimension', () => {
    const f = 'invalid_spec:spec.entities[0]';
    assert.equal(
      one({ kind: 'hatch', loops: [square.slice(0, 2)] }),
      `${f}.loops[0]`,
    );
    assert.equal(one({ kind: 'hatch', loops: [] }), `${f}.loops`);
    assert.equal(
      one({ kind: 'hatch', loops: [square], pattern: 'BRICK' }),
      `${f}.pattern`,
    );
    assert.equal(
      one({ kind: 'hatch', loops: [square], pattern_scale: 2 }),
      `${f}.pattern_scale`,
    );
    const ctrl = [
      [0, 0],
      [1, 1],
      [2, 0],
      [3, 1],
    ];
    assert.equal(one({ kind: 'spline', ctrl, fit: ctrl }), `${f}.fit`);
    assert.equal(one({ kind: 'spline' }), `${f}.ctrl`);
    assert.equal(one({ kind: 'spline', ctrl, knots: [0, 1] }), `${f}.knots`);
    assert.equal(
      one({ kind: 'spline', ctrl, knots: [0, 0, 0, 0, 1, 0.5, 1, 1] }),
      `${f}.knots`,
    );
    assert.equal(
      one({ kind: 'spline', ctrl, weights: [1, 0, 1, 1] }),
      `${f}.weights[1]`,
    );
    assert.equal(one({ kind: 'spline', ctrl, degree: 4 }), `${f}.ctrl`);
    // The writer's drawing of a new dimension is wrong, so none is offered.
    assert.equal(
      one({ kind: 'dimension', from: [0, 0], to: [1, 0], at: [0, 1] }),
      `${f}.kind`,
    );
  });

  it('an edit may not move a dimension, whose picture the writer does not redraw', () => {
    const targets = {
      kinds: new Map([
        ['A', 'DIMENSION'],
        ['B', 'HATCH'],
      ]),
      tags: new Map(),
    };
    assert.equal(
      code(() =>
        checkOps(
          { ops: [{ op: 'move', h: 'A', by: [1, 0] }] },
          base(),
          targets,
        ),
      ),
      'invalid_spec:ops[0].h',
    );
    assert.equal(
      code(() =>
        checkOps(
          { ops: [{ op: 'move', h: 'B', by: [1, 0] }] },
          base(),
          targets,
        ),
      ),
      'ok',
    );
    assert.equal(
      code(() =>
        checkOps(
          { ops: [{ op: 'set_layer', h: 'A', layer: 'SAN' }] },
          base(),
          targets,
        ),
      ),
      'ok',
    );
  });

  it('the preflight keeps hatches and splines to DWG, where they are proved', () => {
    const d = drawing([]);
    d.kinds = new Map([
      ['HATCH', 2],
      ['SPLINE', 1],
      ['DIMENSION', 3],
    ]);
    assert.equal(preflight(d, 'dwg').editable, true);
    const toDxf = preflight(d, 'dxf');
    assert.deepEqual(toDxf.losses, []);
    assert.deepEqual(
      toDxf.dxfOnly.map((l) => l.name),
      ['HATCH (in DXF)', 'SPLINE (in DXF)'],
    );
    assert.match(toDxf.reason, /a DXF copy would not keep: HATCH \(in DXF\)/);
    assert.match(toDxf.reason, /write a DWG instead/);
    d.header.format = 'dxf';
    assert.deepEqual(
      preflight(d, 'dwg').losses.map((l) => l.name),
      ['HATCH (in DXF)', 'SPLINE (in DXF)'],
    );
  });

  it('the preflight refuses a pre-2013 copy of a spline that keeps both fit and control points', () => {
    const both = drawing([
      e({
        kind: 'SPLINE',
        degree: 3,
        ctrl: [
          [0, 0, 0],
          [1, 1, 0],
          [2, 0, 0],
          [3, 1, 0],
        ],
        fit: [
          [0, 0, 0],
          [3, 1, 0],
        ],
        kp: 15,
      }),
    ]);
    both.kinds = new Map([['SPLINE', 1]]);
    assert.equal(preflight(both, 'dwg', 'AC1032').editable, true);
    assert.deepEqual(
      preflight(both, 'dwg', 'AC1018').losses.map((l) => l.name),
      ['SPLINE (fit points before 2013)'],
    );
    const fitOnly = drawing([
      e({ kind: 'SPLINE', degree: 3, ctrl: [], fit: [[0, 0, 0]], kp: 0 }),
    ]);
    fitOnly.kinds = new Map([['SPLINE', 1]]);
    assert.equal(preflight(fitOnly, 'dwg', 'AC1018').editable, true);
  });

  it('the verify step checks the whole of a move, not one point', () => {
    const move = (h: string) => [
      { op: 'move', h, by: [10, 5] as [number, number] },
    ];
    const check = (a: Entity, b: Entity) =>
      code(() => verifyEdit(drawing([a]), drawing([b]), move(a.h), []));

    // A viewport keeps its size.
    const vp = e({ kind: 'VIEWPORT', c: [1, 1, 0], w: 20, ht: 10 });
    assert.equal(check(vp, { ...vp, c: [11, 6, 0] }), 'ok');
    assert.equal(
      check(vp, { ...vp, c: [11, 6, 0], w: 30, ht: 15 }),
      'verify_failed:',
    );
    // A spline's tangents are directions.
    const spline = e({
      kind: 'SPLINE',
      fit: [[0, 0, 0]],
      tan0: [1, 0, 0],
    });
    assert.equal(check(spline, { ...spline, fit: [[10, 5, 0]] }), 'ok');
    assert.equal(
      check(spline, { ...spline, fit: [[10, 5, 0]], tan0: [11, 5, 0] }),
      'verify_failed:',
    );
    // Aligned text moves its alignment point too.
    const text = e({ kind: 'TEXT', raw: 'x', at: [0, 0, 0], align: [3, 0, 0] });
    assert.equal(
      check(text, { ...text, at: [10, 5, 0], align: [13, 5, 0] }),
      'ok',
    );
    assert.equal(check(text, { ...text, at: [10, 5, 0] }), 'verify_failed:');
    // With a flipped normal, world +x is the entity's own -x.
    const circle = e({ kind: 'CIRCLE', c: [0, 0, 0], r: 1, n: [0, 0, -1] });
    assert.equal(check(circle, { ...circle, c: [-10, 5, 0] }), 'ok');
    assert.equal(check(circle, { ...circle, c: [10, 5, 0] }), 'verify_failed:');
    // A hatch keeps its shape; its position sum shifts for every position.
    const hatch = e({
      kind: 'HATCH',
      loops: [[[0, 0]]],
      sig: 'a',
      shape: 's',
      npts: 3,
      psum: [3, 6],
    });
    const there: Entity = {
      ...hatch,
      loops: [[[10, 5]]],
      sig: 'b',
      psum: [33, 21],
    };
    assert.equal(check(hatch, there), 'ok');
    assert.equal(check(hatch, { ...there, shape: 't' }), 'verify_failed:');
    assert.equal(check(hatch, { ...there, psum: [23, 16] }), 'verify_failed:');
  });

  it('the verify step sees a changed hatch boundary, spline flag or extended data', () => {
    const hatch = e({
      h: 'A',
      kind: 'HATCH',
      pattern: 'SOLID',
      solid: true,
      sig: '0123456789abcdef',
    });
    const text = e({
      h: 'B',
      kind: 'TEXT',
      raw: 'x',
      at: [0, 0, 0],
      height: 1,
      rot: 0,
      xd: 'aaaaaaaaaaaaaaaa',
    });
    const spline = e({ h: 'C', kind: 'SPLINE', degree: 3, kp: 15 });
    const src = drawing([hatch, text, spline]);
    assert.deepEqual(verifyEdit(src, drawing([hatch, text, spline]), [], []), {
      kept: 3,
      changed: 0,
      deleted: 0,
      added: 0,
    });
    for (const out of [
      [{ ...hatch, sig: 'fedcba9876543210' }, text, spline],
      [hatch, { ...text, xd: 'bbbbbbbbbbbbbbbb' }, spline],
      [hatch, text, { ...spline, kp: 0 }],
    ])
      assert.equal(
        code(() => verifyEdit(src, drawing(out), [], [])),
        'verify_failed:',
      );
  });
});

describe('the verify step', () => {
  const spec = checkSpec(
    {
      entities: [
        { kind: 'line', from: [0, 0], to: [10, 0] },
        { kind: 'text', at: [0, 0], height: 2, value: 'A' },
      ],
    },
    base(),
  );

  it('passes an output that matches the specification', () => {
    const out = drawing([
      e({ a: [0, 0, 0], b: [10, 0, 0] }),
      e({ h: '2', kind: 'TEXT', raw: 'A', at: [0, 0, 0], height: 2, rot: 0 }),
    ]);
    assert.deepEqual(verifyCreate(spec, out, '*Model_Space'), { entities: 2 });
  });

  it('catches a deliberately wrong output: moved, dropped or extra', () => {
    const moved = drawing([
      e({ a: [0, 0, 0], b: [10, 0.001, 0] }),
      e({ h: '2', kind: 'TEXT', raw: 'A', at: [0, 0, 0], height: 2, rot: 0 }),
    ]);
    assert.equal(
      code(() => verifyCreate(spec, moved, '*Model_Space')),
      'verify_failed:',
    );
    const dropped = drawing([e({ a: [0, 0, 0], b: [10, 0, 0] })]);
    assert.equal(
      code(() => verifyCreate(spec, dropped, '*Model_Space')),
      'verify_failed:',
    );
    const extra = drawing([
      e({ a: [0, 0, 0], b: [10, 0, 0] }),
      e({ h: '2', kind: 'TEXT', raw: 'A', at: [0, 0, 0], height: 2, rot: 0 }),
      e({ h: '3', a: [0, 0, 0], b: [1, 1, 0] }),
    ]);
    assert.equal(
      code(() => verifyCreate(spec, extra, '*Model_Space')),
      'verify_failed:',
    );
  });

  it('an edit: untouched entities unchanged, every operation present, nothing lost', () => {
    const src = drawing([
      e({ h: 'A', a: [0, 0, 0], b: [1, 0, 0] }),
      e({ h: 'B', kind: 'TEXT', raw: 'x', at: [0, 0, 0], height: 1, rot: 0 }),
      e({ h: 'C', a: [5, 5, 0], b: [6, 6, 0] }),
    ]);
    const ops = [
      { op: 'set_text', h: 'B', value: 'y' },
      { op: 'delete', h: 'C' },
    ];
    const good = drawing([
      e({ h: 'A', a: [0, 0, 0], b: [1, 0, 0] }),
      e({ h: 'B', kind: 'TEXT', raw: 'y', at: [0, 0, 0], height: 1, rot: 0 }),
    ]);
    assert.deepEqual(verifyEdit(src, good, ops, []), {
      kept: 1,
      changed: 1,
      deleted: 1,
      added: 0,
    });
    const dropped = drawing([
      e({ h: 'B', kind: 'TEXT', raw: 'y', at: [0, 0, 0], height: 1, rot: 0 }),
    ]);
    assert.equal(
      code(() => verifyEdit(src, dropped, ops, [])),
      'verify_failed:',
    );
    const touched = drawing([
      e({ h: 'A', a: [0, 0, 0], b: [1, 0, 0], color: 1 }),
      e({ h: 'B', kind: 'TEXT', raw: 'y', at: [0, 0, 0], height: 1, rot: 0 }),
    ]);
    assert.equal(
      code(() => verifyEdit(src, touched, ops, [])),
      'verify_failed:',
    );
    const notDone = drawing([
      e({ h: 'A', a: [0, 0, 0], b: [1, 0, 0] }),
      e({ h: 'B', kind: 'TEXT', raw: 'x', at: [0, 0, 0], height: 1, rot: 0 }),
    ]);
    assert.equal(
      code(() => verifyEdit(src, notDone, ops, [])),
      'verify_failed:',
    );
  });

  it('a layer change: the named layer has the new values, every other layer is kept', () => {
    const layer = (name: string, color: number, linetype = 'Continuous') => ({
      name,
      on: true,
      frozen: false,
      locked: false,
      plot: true,
      color,
      linetype,
      entities: 1,
    });
    const src = drawing([e({ h: 'A', layer: 'WET-AXIS' })]);
    src.layers.push(layer('WET-AXIS', 3), layer('DRY', 5));
    const ops = [{ op: 'set_layer_props', name: 'WET-AXIS', color: 1 }];
    const out = (wet: number, dry: number, linetype = 'Continuous') => {
      const d = drawing([e({ h: 'A', layer: 'WET-AXIS' })]);
      d.layers.push(layer('WET-AXIS', wet), layer('DRY', dry, linetype));
      return d;
    };
    assert.deepEqual(verifyEdit(src, out(1, 5), ops, []), {
      kept: 1,
      changed: 0,
      deleted: 0,
      added: 0,
      layers_changed: 1,
    });
    // Not carried out.
    assert.equal(
      code(() => verifyEdit(src, out(3, 5), ops, [])),
      'verify_failed:',
    );
    // Another layer changed too: its colour, or its linetype.
    assert.equal(
      code(() => verifyEdit(src, out(1, 6), ops, [])),
      'verify_failed:',
    );
    assert.equal(
      code(() => verifyEdit(src, out(1, 5, 'DASHED'), ops, [])),
      'verify_failed:',
    );
    const off = [{ op: 'set_layer_props', name: 'WET-AXIS', on: false }];
    const dark = out(3, 5);
    (dark.layers[1] as { on: boolean }).on = false;
    assert.equal(verifyEdit(src, dark, off, []).layers_changed, 1);
    assert.equal(
      code(() => verifyEdit(src, out(3, 5), off, [])),
      'verify_failed:',
    );
  });

  it('a lost class or layer fails the census', () => {
    const src = drawing([]);
    src.classes = [
      {
        name: 'SCALE',
        cpp: '',
        app: '',
        instances: 3,
        entity: false,
        unknown: 0,
      },
    ];
    assert.equal(
      code(() => verifyEdit(src, drawing([]), [], [])),
      'verify_failed:',
    );
  });

  it('the preflight names what would be lost', () => {
    const d = drawing([]);
    d.kinds = new Map([
      ['LINE', 3],
      ['ACAD_TABLE', 1],
    ]);
    d.objects = [{ name: 'SUN', count: 2, unknown: true }];
    const pf = preflight(d);
    assert.equal(pf.editable, false);
    assert.deepEqual(
      pf.losses.map((l) => l.name),
      ['SUN', 'ACAD_TABLE'],
    );
    d.kinds = new Map([['LINE', 3]]);
    d.objects = [{ name: 'DICTIONARY', count: 9, unknown: false }];
    assert.equal(preflight(d).editable, true);
  });

  it('names object types the library cannot read in plain words, and points to the overlay', () => {
    const d = drawing([]);
    d.classes = [
      ['SUN', 'SCENEOE'],
      ['ACDBSECTIONVIEWSTYLE', 'ObjectDBX Classes'],
      ['ASTDWGID', 'AdvanceSteel'],
      ['ASTCOUNTER', 'AdvanceSteel'],
      ['CELLSTYLEMAP', 'ObjectDBX Classes'],
    ].map(([name, app]) => ({
      name: name as string,
      cpp: '',
      app: app as string,
      instances: 1,
      entity: false,
      // The engine counts the objects its library read as unknown.
      unknown: name === 'CELLSTYLEMAP' ? 0 : 1,
    }));
    const pf = preflight(d);
    assert.equal(pf.editable, false);
    assert.equal(pf.losses.length, 5);
    assert.equal(pf.losses.filter((l) => l.unknown).length, 4);
    assert.match(
      pf.reason,
      /^it holds objects the CAD library cannot read, which no copy can keep: section view styles \(ACDBSECTIONVIEWSTYLE\), Advance Steel records \(ASTCOUNTER, ASTDWGID\), sun settings \(SUN\); it holds 1 other kind the writer is not verified to keep: CELLSTYLEMAP \(1\); draw the changes as an overlay with `create --like <file>`, written as DWG, or as DXF with `--out <name>.dxf`$/,
    );
  });

  it('a DXF copy is not refused for the three default materials, only for others', () => {
    const d = drawing([]);
    d.objects = [{ name: 'MATERIAL', count: 3, unknown: false, defaults: 3 }];
    assert.equal(preflight(d, 'dxf').editable, true);
    d.objects = [{ name: 'MATERIAL', count: 4, unknown: false, defaults: 3 }];
    const pf = preflight(d, 'dxf');
    assert.equal(pf.editable, false);
    assert.deepEqual(pf.losses, []);
    assert.deepEqual(pf.dxfOnly, [
      { name: 'MATERIAL (in DXF)', count: 1, what: 'object' },
    ]);
    assert.match(pf.reason, /MATERIAL \(in DXF\) \(1\)/);
    // A DWG copy carries every material.
    assert.equal(preflight(d, 'dwg').editable, true);
  });

  it('a DXF copy may leave out only the default materials and standard dictionaries', () => {
    const src = drawing([]);
    src.objects = [
      { name: 'DICTIONARY', count: 15, unknown: false, defaults: 4 },
      { name: 'MATERIAL', count: 3, unknown: false, defaults: 3 },
    ];
    const out = (format: 'dwg' | 'dxf', dictionaries: number, defaults = 0) => {
      const d = drawing([]);
      d.header.format = format;
      d.objects = [
        { name: 'DICTIONARY', count: dictionaries, unknown: false, defaults },
      ];
      return d;
    };
    assert.deepEqual(verifyEdit(src, out('dxf', 11), [], []), {
      kept: 0,
      changed: 0,
      deleted: 0,
      added: 0,
      defaults_left_out: 7,
    });
    // One dictionary more is gone than the defaults explain.
    assert.equal(
      code(() => verifyEdit(src, out('dxf', 10), [], [])),
      'verify_failed:',
    );
    // A reader made two standard dictionaries again, but one of the
    // drawing's own is gone: the count alone would hide it.
    assert.equal(
      code(() => verifyEdit(src, out('dxf', 12, 2), [], [])),
      'verify_failed:',
    );
    // A DWG must keep them all.
    assert.equal(
      code(() => verifyEdit(src, out('dwg', 11), [], [])),
      'verify_failed:',
    );
  });
});

describe('visual styles, xrecords, images and draw order', () => {
  // A sheet as a building-model program exports it, as the engine reads it.
  const sheet = (version = 'AC1032', format: 'dwg' | 'dxf' = 'dwg') => {
    const d = drawing([
      e({ h: 'A', a: [0, 0, 0], b: [1, 0, 0] }),
      e({ h: 'B', a: [0, 1, 0], b: [1, 1, 0] }),
      e({
        h: 'I',
        kind: 'IMAGE',
        at: [0, 0, 0],
        imagedef: 'D',
        sig: 'img',
      }),
    ]);
    d.header = { ...d.header, version, format };
    d.kinds = new Map([
      ['LINE', 2],
      ['IMAGE', 1],
    ]);
    d.classes = [
      ['VISUALSTYLE', 2, false],
      ['IMAGE', 1, true],
      ['IMAGEDEF', 1, false],
      ['IMAGEDEF_REACTOR', 1, false],
      ['RASTERVARIABLES', 1, false],
      ['SORTENTSTABLE', 1, false],
    ].map(([name, instances, entity]) => ({
      name: name as string,
      cpp: '',
      app: '',
      instances: instances as number,
      entity: entity as boolean,
      unknown: 0,
    }));
    d.objects = [
      ['DICTIONARY', 4],
      ['VISUALSTYLE', 2],
      ['XRECORD', 1],
      ['IMAGEDEF', 1],
      ['RASTERVARIABLES', 1],
      ['SORTENTSTABLE', 1],
    ].map(([name, count]) => ({
      name: name as string,
      count: count as number,
      unknown: false,
    }));
    const c = (x: Partial<ObjectContent>): ObjectContent => ({
      h: '',
      name: 'XRECORD',
      owner: 'R',
      top: '',
      ...(x.pairs ? {} : { sig: 's' }),
      ...x,
    });
    d.contents = [
      c({ h: 'V1', name: 'VISUALSTYLE', sig: 'v1' }),
      c({ h: 'V2', name: 'VISUALSTYLE', sig: 'v2' }),
      c({ h: 'X1', sig: 'x1' }),
      c({ h: 'X2', owner: 'XD', top: 'A', sig: 'x2' }),
      c({ h: 'D', name: 'IMAGEDEF', sig: 'd' }),
      c({ h: 'R1', name: 'IMAGEDEF_REACTOR', owner: 'I', top: 'I', sig: 'r' }),
      c({ h: 'RV', name: 'RASTERVARIABLES', sig: 'rv' }),
      c({
        h: 'S',
        name: 'SORTENTSTABLE',
        owner: 'SD',
        top: '*Model_Space',
        pairs: [
          ['A', 'F0'],
          ['B', 'F1'],
        ],
      }),
    ];
    return d;
  };

  it('a DWG edit of them goes ahead; a DXF copy, a DXF source and a pre-2013 copy are refused', () => {
    assert.equal(preflight(sheet(), 'dwg', 'AC1032').editable, true);
    assert.equal(preflight(sheet('AC1027'), 'dwg', 'AC1032').editable, true);
    const dxf = preflight(sheet(), 'dxf', 'AC1032');
    assert.deepEqual(dxf.losses, []);
    assert.deepEqual(
      dxf.dxfOnly.map((l) => l.name),
      [
        'VISUALSTYLE (in DXF)',
        'IMAGE (in DXF)',
        'IMAGEDEF (in DXF)',
        'RASTERVARIABLES (in DXF)',
        'SORTENTSTABLE (in DXF)',
        'XRECORD (in DXF)',
      ],
    );
    assert.ok(
      preflight(sheet('AC1032', 'dxf'), 'dwg', 'AC1032').losses.some(
        (l) => l.name === 'XRECORD (in DXF)',
      ),
    );
    const older = preflight(sheet(), 'dwg', 'AC1024');
    assert.deepEqual(
      older.losses.map((l) => l.name),
      ['VISUALSTYLE (in another version)'],
    );
    assert.match(older.reason, /VISUALSTYLE \(in another version\) \(2\)/);
  });

  it('passes a copy that keeps every object, with the image reactor made again', () => {
    const out = sheet();
    out.contents = out.contents.map((c) =>
      c.name === 'IMAGEDEF_REACTOR' ? { ...c, h: 'R9' } : c,
    );
    assert.equal(contentLost(sheet(), out, new Set()), 0);
    assert.equal(verifyEdit(sheet(), out, [], []).kept, 3);
  });

  it('catches an object changed, lost or moved to another owner', () => {
    const changed = sheet();
    changed.contents = changed.contents.map((c) =>
      c.h === 'V2' ? { ...c, sig: 'other' } : c,
    );
    assert.equal(contentLost(sheet(), changed, new Set()), 1);
    assert.equal(
      code(() => verifyEdit(sheet(), changed, [], [])),
      'verify_failed:',
    );
    const lost = sheet();
    lost.contents = lost.contents.filter((c) => c.h !== 'X1');
    assert.equal(contentLost(sheet(), lost, new Set()), 1);
    const reparented = sheet();
    reparented.contents = reparented.contents.map((c) =>
      c.h === 'X1' ? { ...c, owner: 'Q' } : c,
    );
    assert.equal(contentLost(sheet(), reparented, new Set()), 1);
    const noReactor = sheet();
    noReactor.contents = noReactor.contents.filter(
      (c) => c.name !== 'IMAGEDEF_REACTOR',
    );
    assert.equal(contentLost(sheet(), noReactor, new Set()), 1);
  });

  it('a deleted entity takes its records and its draw-order pair, and nothing else', () => {
    const out = sheet();
    out.entities = out.entities.filter((x) => x.h !== 'A');
    out.byOwner.set('*Model_Space', out.entities);
    out.blocks.set('*Model_Space', {
      ...(out.blocks.get('*Model_Space') as NonNullable<
        ReturnType<Drawing['blocks']['get']>
      >),
      entities: 2,
    });
    out.contents = out.contents
      .filter((c) => c.h !== 'X2')
      .map((c) => (c.pairs ? { ...c, pairs: [['B', 'F1']] } : c));
    const ops = [{ op: 'delete', h: 'A' }];
    assert.equal(verifyEdit(sheet(), out, ops, []).deleted, 1);
    // The pair of an entity that was not deleted must stay.
    const wrong = sheet();
    wrong.contents = wrong.contents.map((c) =>
      c.pairs ? { ...c, pairs: [['A', 'F0']] } : c,
    );
    assert.equal(contentLost(sheet(), wrong, new Set()), 1);
  });

  it('a deleted image takes its class instance and its reactor', () => {
    const out = sheet();
    out.entities = out.entities.filter((x) => x.h !== 'I');
    out.byOwner.set('*Model_Space', out.entities);
    out.blocks.set('*Model_Space', {
      ...(out.blocks.get('*Model_Space') as NonNullable<
        ReturnType<Drawing['blocks']['get']>
      >),
      entities: 2,
    });
    out.classes = out.classes.map((c) =>
      c.name === 'IMAGE' || c.name === 'IMAGEDEF_REACTOR'
        ? { ...c, instances: 0 }
        : c,
    );
    out.contents = out.contents.filter((c) => c.name !== 'IMAGEDEF_REACTOR');
    assert.equal(
      verifyEdit(sheet(), out, [{ op: 'delete', h: 'I' }], []).deleted,
      1,
    );
  });
});

describe('objects the CAD library does not read, kept as read', () => {
  // A sheet exported from a building model: a sun on the active viewport
  // table entry and one on a paper-space viewport, a section view style and
  // two Advance Steel records, each kept with the bytes it was read with.
  const sheet = (version = 'AC1032', raw = true) => {
    const d = drawing([
      e({ h: 'A', a: [0, 0, 0], b: [1, 0, 0] }),
      e({ h: 'P', kind: 'VIEWPORT', owner: '*Paper_Space', at: [0, 0, 0] }),
    ]);
    d.header = { ...d.header, version, format: 'dwg' };
    d.kinds = new Map([
      ['LINE', 1],
      ['VIEWPORT', 1],
    ]);
    d.classes = [
      ['SUN', 2],
      ['ACDBSECTIONVIEWSTYLE', 1],
      ['ASTCOUNTER', 2],
    ].map(([name, n]) => ({
      name: name as string,
      cpp: '',
      app: '',
      instances: n as number,
      entity: false,
      unknown: n as number,
      ...(raw ? { raw: n as number } : {}),
    }));
    d.objects = [
      ['ACDBSECTIONVIEWSTYLE', 1],
      ['ASTCOUNTER', 2],
    ].map(([name, n]) => ({
      name: name as string,
      count: n as number,
      unknown: true,
      ...(raw ? { raw: n as number } : {}),
    }));
    const c = (
      h: string,
      name: string,
      owner: string,
      top = '',
    ): ObjectContent => ({
      h,
      name,
      owner,
      top,
      raw: true,
      sig: `bytes of ${h}`,
    });
    d.contents = raw
      ? [
          c('S1', 'SUN', 'VP', 'VP'),
          c('S2', 'SUN', 'P', 'P'),
          c('V', 'ACDBSECTIONVIEWSTYLE', 'VD'),
          c('C1', 'ASTCOUNTER', 'AD'),
          c('C2', 'ASTCOUNTER', 'AD'),
        ]
      : [];
    return d;
  };

  it('a DWG copy of the same version carries them, so the drawing is editable', () => {
    assert.equal(preflight(sheet()).editable, true);
    assert.equal(preflight(sheet(), 'dwg', 'AC1032').editable, true);
    assert.equal(preflight(sheet('AC1027'), 'dwg', 'AC1027').editable, true);
  });

  it('a DXF copy or another version would drop them, and says so in plain words', () => {
    const dxf = preflight(sheet(), 'dxf', 'AC1032');
    assert.equal(dxf.editable, false);
    assert.deepEqual(dxf.losses, []);
    assert.deepEqual(
      dxf.dxfOnly.map((l) => l.name),
      ['ASTCOUNTER', 'SUN', 'ACDBSECTIONVIEWSTYLE'],
    );
    assert.match(
      dxf.reason,
      /^a DXF copy would not keep objects the CAD library cannot read: Advance Steel records \(ASTCOUNTER\), sun settings \(SUN\), section view styles \(ACDBSECTIONVIEWSTYLE\); write a DWG instead$/,
    );
    const older = preflight(sheet(), 'dwg', 'AC1027');
    assert.equal(older.editable, false);
    assert.ok(older.losses.every((l) => l.unknown && l.sameVersion));
    assert.match(
      older.reason,
      /^it holds objects the CAD library cannot read, which only a DWG copy of its own version keeps: .*sun settings \(SUN\).*; write a DWG of its own version instead, with `--as 2018`$/,
    );
  });

  it('objects not kept as read still refuse every copy', () => {
    const pf = preflight(sheet('AC1032', false));
    assert.equal(pf.editable, false);
    assert.match(pf.reason, /which no copy can keep: /);
    // One of two suns without its bytes: the class is not carried whole.
    const part = sheet();
    part.classes = part.classes.map((c) =>
      c.name === 'SUN' ? { ...c, raw: 1 } : c,
    );
    assert.match(
      preflight(part).reason,
      /which no copy can keep: sun settings/,
    );
  });

  it('a written copy must carry each one byte for byte, with what it points at', () => {
    assert.equal(contentLost(sheet(), sheet(), new Set()), 0);
    assert.equal(verifyEdit(sheet(), sheet(), [], []).kept, 2);
    const changed = sheet();
    changed.contents = changed.contents.map((c) =>
      c.h === 'C2' ? { ...c, sig: 'other bytes' } : c,
    );
    assert.equal(contentLost(sheet(), changed, new Set()), 1);
    const lost = sheet();
    lost.contents = lost.contents.filter((c) => c.h !== 'S1');
    assert.equal(contentLost(sheet(), lost, new Set()), 1);
    assert.match(
      code(() => verifyEdit(sheet(), lost, [], [])),
      /^verify_failed:/,
    );
    // A handle it refers to that the copy no longer holds.
    const dangling = sheet();
    dangling.contents = dangling.contents.map((c) =>
      c.h === 'V' ? { ...c, miss: 1 } : c,
    );
    assert.equal(contentLost(sheet(), dangling, new Set()), 1);
  });

  it('judges a class by the objects the file holds, not the count it states', () => {
    // AutoCAD's class table can count objects since erased: 4 stated, 2
    // held. A copy holding the 2 has lost nothing; one holding 1 has.
    const stale = (live: number, instances = 4) => {
      const d = sheet();
      d.classes = [
        ...d.classes,
        {
          name: 'DICTIONARYVAR',
          cpp: '',
          app: '',
          instances,
          live,
          entity: false,
          unknown: 0,
        },
      ];
      return d;
    };
    assert.equal(verifyEdit(stale(2), stale(2, 2), [], []).kept, 2);
    assert.match(
      code(() => verifyEdit(stale(2), stale(1, 1), [], [])),
      /^verify_failed:/,
    );
    // The same for a type kept as read: two suns held, three stated.
    const suns = sheet();
    suns.classes = suns.classes.map((c) =>
      c.name === 'SUN' ? { ...c, instances: 3, live: 2 } : c,
    );
    assert.equal(preflight(suns).editable, true);
  });

  it('a deleted viewport takes its sun, and its class instance', () => {
    const out = sheet();
    out.entities = out.entities.filter((x) => x.h !== 'P');
    out.byOwner.set('*Paper_Space', []);
    out.contents = out.contents.filter((c) => c.h !== 'S2');
    out.classes = out.classes.map((c) =>
      c.name === 'SUN' ? { ...c, instances: 1, unknown: 1, raw: 1 } : c,
    );
    assert.equal(
      verifyEdit(sheet(), out, [{ op: 'delete', h: 'P' }], []).deleted,
      1,
    );
  });
});

describe('the engine bridge', () => {
  const fake = (script: string): string => {
    const path = join(tempDir(), 'engine');
    writeFileSync(path, `#!/bin/sh\n${script}\n`);
    chmodSync(path, 0o755);
    return path;
  };
  const run = (script: string, deadline?: number) =>
    runEngine(['read', 'x'], {
      engine: fake(script),
      now: () => Date.now(),
      ...(deadline ? { deadline } : {}),
    }).then(
      () => 'ok',
      (error: AxiError) => error.code,
    );

  it('maps garbage, an unknown protocol, a crash, a hang and an error record to codes', async () => {
    assert.equal(await run("echo 'not json'"), 'engine_failed');
    assert.equal(await run(`echo '{"p":2,"type":"end"}'`), 'engine_failed');
    assert.equal(
      await run(`echo '{"p":1,"type":"surprise"}'`),
      'engine_failed',
    );
    assert.equal(await run('kill -SEGV $$'), 'engine_failed');
    assert.equal(await run('exit 0'), 'engine_failed');
    assert.equal(
      await run(
        `echo '{"p":1,"type":"error","code":"damaged","exception":"EndOfStreamException"}'; exit 1`,
      ),
      'damaged',
    );
    assert.equal(
      await run(`echo '{"p":1,"type":"error","code":"weird"}'; exit 1`),
      'internal_error',
    );
    assert.equal(await run(`echo '{"p":1,"type":"end","entities":0}'`), 'ok');
    assert.equal(await run('exec sleep 30', Date.now() + 300), 'timed_out');
  });

  it('refuses a line over the limit', async () => {
    assert.equal(
      await run(`head -c 1100000 /dev/zero | tr '\\0' 'a'`),
      'engine_failed',
    );
  });

  it('names the missing glibc version without exposing loader stderr', async () => {
    const diagnostic = ['2.34', '2.38']
      .map(
        (version) =>
          `/invented/engine: /invented/libc.so.6: version \`GLIBC_${version}' not found (required by /invented/engine)`,
      )
      .join('\n');
    await assert.rejects(
      runEngine(['probe'], {
        engine: fake(`cat >&2 <<'LOADER'\n${diagnostic}\nLOADER\nexit 1`),
        now: () => Date.now(),
      }),
      (error: AxiError) =>
        error.code === 'unsupported_platform' &&
        /glibc 2\.38 or later/.test(error.message) &&
        !error.message.includes('/invented/'),
    );
    assert.equal(
      await run("echo 'random stderr' >&2; exit 1"),
      'engine_failed',
    );
  });
});
