// Every write is checked before success is reported (design §8.9). The
// output is read again by a fresh engine process and compared: with the
// specification for `create`, and entity by entity with the source for
// `edit` and `convert`. Any mismatch is `verify_failed`, with counts.

import { changes } from '../commands/compare.ts';
import { AxiError } from '../errors.ts';
import type {
  ClassInfo,
  Drawing,
  Entity,
  ObjectContent,
  ObjectCount,
  P3,
} from '../model/drawing.ts';
import { ocs } from '../model/geometry.ts';
import { clampedKnots, type Op, type Spec, type SpecEntity } from './schema.ts';

const TOL = 1e-6;

const close = (a: number, b: number) =>
  Math.abs(a - b) <= TOL * Math.max(1, Math.abs(a), Math.abs(b));
const p3 = (p: readonly number[] | undefined): P3 => [
  p?.[0] ?? 0,
  p?.[1] ?? 0,
  p?.[2] ?? 0,
];
const closeP = (
  a: readonly number[] | undefined,
  b: readonly number[] | undefined,
) => {
  const x = p3(a);
  const y = p3(b);
  return close(x[0], y[0]) && close(x[1], y[1]) && close(x[2], y[2]);
};
const rad = (deg: number) => (deg * Math.PI) / 180;
const angle = (a: number, b: number) => {
  const d = Math.abs(
    ((((a - b) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI,
  );
  return d <= 1e-6;
};

/** MTEXT keeps a new line as \P. */
export const mtextValue = (v: string) => v.replace(/\r?\n/g, '\\P');

const sameList = (
  a: ReadonlyArray<readonly number[]> | undefined,
  b: ReadonlyArray<readonly number[]> | undefined,
): boolean =>
  (a?.length ?? 0) === (b?.length ?? 0) &&
  !!a?.every((p, i) => closeP(p, b?.[i]));

/** A hatch loop read back may repeat its first point to close; drop it. */
const openLoop = (loop: readonly number[][]): number[][] => {
  const first = loop[0];
  const last = loop[loop.length - 1];
  return loop.length > 1 && first && last && closeP(first, last)
    ? loop.slice(0, -1)
    : [...loop];
};

/** Whether an entity read back is the one a specification asked for. */
export function matches(s: SpecEntity, e: Entity): boolean {
  const layer = s.layer ?? '0';
  if (e.layer !== layer) return false;
  if (s.color !== undefined && e.color !== s.color) return false;
  switch (s.kind) {
    case 'line':
      return e.kind === 'LINE' && closeP(e.a, s.from) && closeP(e.b, s.to);
    case 'polyline': {
      if (e.kind !== 'LWPOLYLINE' || !e.pts || e.pts.length !== s.pts?.length)
        return false;
      if (!!e.closed !== !!s.closed) return false;
      return s.pts.every(
        (p, i) =>
          closeP(e.pts?.[i], p) &&
          close(e.bulges?.[i] ?? 0, s.bulges?.[i] ?? 0),
      );
    }
    case 'circle':
      return (
        e.kind === 'CIRCLE' &&
        closeP(e.c, s.center) &&
        close(e.r ?? 0, s.radius ?? 0)
      );
    case 'arc':
      return (
        e.kind === 'ARC' &&
        closeP(e.c, s.center) &&
        close(e.r ?? 0, s.radius ?? 0) &&
        angle(e.a0 ?? 0, rad(s.start ?? 0)) &&
        angle(e.a1 ?? 0, rad(s.end ?? 0))
      );
    case 'point':
      return e.kind === 'POINT' && closeP(e.at, s.at);
    case 'text':
      return (
        e.kind === 'TEXT' &&
        e.raw === s.value &&
        closeP(e.at, s.at) &&
        close(e.height ?? 0, s.height ?? 0) &&
        angle(e.rot ?? 0, rad(s.rotation ?? 0))
      );
    case 'mtext':
      return (
        e.kind === 'MTEXT' &&
        e.raw === mtextValue(s.value ?? '') &&
        closeP(e.at, s.at) &&
        close(e.height ?? 0, s.height ?? 0)
      );
    case 'hatch': {
      const pattern = s.pattern ?? 'SOLID';
      if (e.kind !== 'HATCH' || e.pattern !== pattern) return false;
      if (!!e.solid !== (pattern === 'SOLID')) return false;
      if (pattern !== 'SOLID') {
        if (!close(e.pscale ?? 1, s.pattern_scale ?? 1)) return false;
        if (!angle(e.pangle ?? 0, rad(s.pattern_angle ?? 0))) return false;
      }
      const loops = e.loops ?? [];
      return (
        loops.length === (s.loops?.length ?? 0) &&
        (s.loops ?? []).every((l, i) => sameList(openLoop(loops[i] ?? []), l))
      );
    }
    case 'spline': {
      if (e.kind !== 'SPLINE') return false;
      if (s.fit)
        return (
          !(e.ctrl?.length ?? 0) && sameList(e.fit, s.fit) && (e.kp ?? 0) === 0
        );
      const degree = s.degree ?? 3;
      const knots = s.knots ?? clampedKnots(s.ctrl?.length ?? 0, degree);
      return (
        e.degree === degree &&
        !(e.fit?.length ?? 0) &&
        sameList(e.ctrl, s.ctrl) &&
        (e.knots?.length ?? 0) === knots.length &&
        knots.every((k, i) => close(e.knots?.[i] ?? Number.NaN, k)) &&
        (e.weights?.length ?? 0) === (s.weights?.length ?? 0) &&
        (s.weights ?? []).every((w, i) =>
          close(e.weights?.[i] ?? Number.NaN, w),
        )
      );
    }
    case 'attdef':
      return (
        e.kind === 'ATTDEF' &&
        e.tag === s.tag &&
        e.raw === s.value &&
        closeP(e.at, s.at)
      );
    case 'insert': {
      if (e.kind !== 'INSERT' || e.block !== s.block || !closeP(e.at, s.at))
        return false;
      const [sx, sy, sz] = [
        s.scale?.[0] ?? 1,
        s.scale?.[1] ?? 1,
        s.scale?.[2] ?? 1,
      ];
      if (
        !close(e.sx ?? 1, sx) ||
        !close(e.sy ?? 1, sy) ||
        !close(e.sz ?? 1, sz) ||
        !angle(e.rot ?? 0, rad(s.rotation ?? 0))
      )
        return false;
      for (const [tag, value] of Object.entries(s.attribs ?? {}))
        if (!e.attribs?.some((a) => a.tag === tag && a.raw === value))
          return false;
      return true;
    }
  }
}

function failed(message: string, fields: Record<string, number>): AxiError {
  return new AxiError(
    'verify_failed',
    `${message} The output was deleted.`,
    fields,
  );
}

/** Match each asked-for entity to one read back, once. */
function matchAll(
  asked: readonly SpecEntity[],
  got: readonly Entity[],
): number {
  const free = [...got];
  let missing = 0;
  for (const s of asked) {
    const i = free.findIndex((e) => matches(s, e));
    if (i < 0) missing++;
    else free.splice(i, 1);
  }
  return missing;
}

export function verifyCreate(
  spec: Spec,
  out: Drawing,
  model: string,
): { entities: number } {
  const layers = new Map(out.layers.map((l) => [l.name, l]));
  let badLayers = 0;
  for (const l of spec.layers) {
    const got = layers.get(l.name);
    if (
      !got ||
      (l.color !== undefined && got.color !== l.color) ||
      (l.frozen !== undefined && got.frozen !== l.frozen)
    )
      badLayers++;
  }
  const byOwner = (name: string) => out.byOwner.get(name) ?? [];
  let missing = 0;
  let extra = 0;
  for (const b of spec.blocks) {
    if (!out.blocks.has(b.name)) {
      missing += b.entities.length;
      continue;
    }
    const got = byOwner(b.name);
    missing += matchAll(b.entities, got);
    extra += Math.max(0, got.length - b.entities.length);
  }
  const bySpace = new Map<string, SpecEntity[]>();
  for (const e of spec.entities) {
    const space = e.space ?? 'Model';
    const list = bySpace.get(space) ?? [];
    list.push(e);
    bySpace.set(space, list);
  }
  for (const [space, list] of bySpace) {
    const block =
      space === 'Model'
        ? model
        : out.header.layouts.find((l) => l.name === space)?.block;
    const got = block
      ? byOwner(block).filter((e) => e.kind !== 'VIEWPORT')
      : [];
    missing += matchAll(list, got);
    extra += Math.max(0, got.length - list.length);
  }
  if (!bySpace.has('Model')) extra += byOwner(model).length;
  if (missing || extra || badLayers)
    throw failed(
      `The written drawing did not match the specification: ${missing} entities missing or different, ${extra} extra, ${badLayers} layers wrong.`,
      {
        missing,
        extra,
        layers: badLayers,
      },
    );
  return {
    entities:
      spec.entities.length +
      spec.blocks.reduce((s, b) => s + b.entities.length, 0),
  };
}

export interface EditCheck {
  kept: number;
  changed: number;
  deleted: number;
  added: number;
  /** Default objects a DXF copy leaves out, which CAD programs make again. */
  defaults_left_out?: number;
  /** Layers whose colour, linetype or state set_layer_props changed. */
  layers_changed?: number;
}

/** Kinds whose points are in the entity's own coordinate system. */
const IN_OCS: ReadonlySet<string> = new Set([
  'ARC',
  'CIRCLE',
  'LWPOLYLINE',
  'TEXT',
  'ATTDEF',
  'INSERT',
  'SOLID',
  'HATCH',
]);

/** A world offset in the coordinate system of a normal. */
function inOcs(by: P3, n: P3 | undefined): P3 {
  const m = ocs(n);
  const column = (i: number) =>
    (m[i] ?? 0) * by[0] + (m[i + 4] ?? 0) * by[1] + (m[i + 8] ?? 0) * by[2];
  return [column(0), column(1), column(2)];
}

/** A point moved, keeping as many coordinates as it was read with. */
const shifted = <T extends number[]>(p: T, d: P3): T =>
  p.map((v, i) => v + (d[i] ?? 0)) as T;

/** Text or an attribute moved: its point, and its alignment point if any. */
function movedText<T extends { at?: P3; align?: P3; n?: P3 }>(t: T, by: P3): T {
  const d = inOcs(by, t.n);
  return {
    ...t,
    ...(t.at ? { at: shifted(t.at, d) } : {}),
    ...(t.align ? { align: shifted(t.align, d) } : {}),
  };
}

/**
 * What a moved entity must read back as: every position shifted by the
 * offset, everything else as it was. A hatch's position sum shifts by the
 * offset for each position, and its digest of positions is left to the sum.
 */
function moved(e: Entity, by: P3): Entity {
  if (e.kind === 'TEXT' || e.kind === 'ATTDEF') return movedText(e, by);
  const d = IN_OCS.has(e.kind) ? inOcs(by, e.n) : by;
  const out: Entity = { ...e };
  if (e.a) out.a = shifted(e.a, d);
  if (e.b) out.b = shifted(e.b, d);
  if (e.c) out.c = shifted(e.c, d);
  if (e.at) out.at = shifted(e.at, d);
  if (e.pts) out.pts = e.pts.map((p) => shifted(p, d));
  if (e.ctrl) out.ctrl = e.ctrl.map((p) => shifted(p, d));
  if (e.fit) out.fit = e.fit.map((p) => shifted(p, d));
  if (e.loops) out.loops = e.loops.map((l) => l.map((p) => shifted(p, d)));
  // A hatch's pattern lines move with it: their base points, not their
  // offsets, which are directions.
  if (e.plines)
    out.plines = e.plines.map(([angle = 0, x = 0, y = 0, ...rest]) => [
      angle,
      x + d[0],
      y + d[1],
      ...rest,
    ]);
  if (e.attribs) out.attribs = e.attribs.map((x) => movedText(x, by));
  if (e.kind === 'LWPOLYLINE' || e.kind === 'HATCH') {
    const elev = (e.elev ?? 0) + d[2];
    if (elev === 0) delete out.elev;
    else out.elev = elev;
  }
  if (e.psum) {
    const n = e.npts ?? 0;
    out.psum = [e.psum[0] + n * d[0], e.psum[1] + n * d[1]];
    delete out.sig;
  }
  return out;
}

/** Whether an entity read back is the source one with its operations done. */
export function carriedOut(a: Entity, b: Entity, ops: readonly Op[]): boolean {
  let want = a;
  for (const op of ops) {
    if (op.op === 'set_text')
      want = {
        ...want,
        raw: a.kind === 'MTEXT' ? mtextValue(op.value ?? '') : (op.value ?? ''),
      };
    else if (op.op === 'set_layer') want = { ...want, layer: op.layer ?? '' };
    else if (op.op === 'move') want = moved(want, p3(op.by));
    else if (op.op === 'set_attribute') {
      const i = want.attribs?.findIndex((x) => x.tag === op.tag) ?? -1;
      if (i < 0) return false;
      want = {
        ...want,
        attribs: (want.attribs ?? []).map((x, k) =>
          k === i ? { ...x, raw: op.value ?? '' } : x,
        ),
      };
    }
  }
  // A moved hatch: the position sum within rounding, no digest of positions.
  if (want.psum && want.sig === undefined) {
    const got = b.psum;
    if (!got || !close(want.psum[0], got[0]) || !close(want.psum[1], got[1]))
      return false;
    const { sig: _sig, ...rest } = b;
    return changes(want, { ...rest, psum: want.psum }).length === 0;
  }
  return changes(want, b).length === 0;
}

/**
 * How an object is found again in the written drawing: by its handle, except
 * an image's definition reactor, which the writer makes again with a new
 * handle; that one is found by the image that owns it.
 */
const contentKey = (c: ObjectContent) =>
  c.name === 'IMAGEDEF_REACTOR' ? `reactor of ${c.owner}` : c.h;

/**
 * Objects whose content the engine reads (visual styles, xrecords, images'
 * definitions and reactors, raster variables, draw-order tables, and objects
 * of types the CAD library does not read, kept as their bytes) that did not
 * read back the same. One that hangs on a deleted entity may go with it, and
 * a draw-order table loses the pairs of deleted entities and nothing else.
 * An object kept as bytes must also still find every handle it refers to.
 */
export function contentLost(
  source: Drawing,
  out: Drawing,
  deleted: ReadonlySet<string>,
): number {
  const got = new Map(out.contents.map((c) => [contentKey(c), c]));
  let lost = 0;
  for (const c of source.contents) {
    const b = got.get(contentKey(c));
    if (!b) {
      if (!deleted.has(c.top) && !deleted.has(c.owner)) lost++;
      continue;
    }
    if (b.name !== c.name || b.owner !== c.owner) lost++;
    else if (c.pairs) {
      const want = c.pairs.filter(([e]) => !deleted.has(e));
      if (JSON.stringify(want) !== JSON.stringify(b.pairs ?? [])) lost++;
    } else if (b.sig !== c.sig || (b.miss ?? 0) !== (c.miss ?? 0)) lost++;
  }
  return lost;
}

/** Objects kept as bytes that go with a deleted entity, by type. */
function rawGone(
  source: Drawing,
  deleted: ReadonlySet<string>,
): Map<string, number> {
  const gone = new Map<string, number>();
  for (const c of source.contents)
    if (c.raw && (deleted.has(c.top) || deleted.has(c.owner)))
      gone.set(c.name, (gone.get(c.name) ?? 0) + 1);
  return gone;
}

export function verifyEdit(
  source: Drawing,
  out: Drawing,
  ops: readonly Op[],
  added: ReadonlyArray<{ op: number; h: string }>,
): EditCheck {
  const before = new Map(source.entities.map((e) => [e.h, e]));
  const after = new Map(out.entities.map((e) => [e.h, e]));
  const byHandle = new Map<string, Op[]>();
  for (const op of ops)
    if (op.h) {
      const list = byHandle.get(op.h) ?? [];
      list.push(op);
      byHandle.set(op.h, list);
    }
  const problems = { lost: 0, changed: 0, wrong: 0, census: 0, objects: 0 };
  let kept = 0;
  let changedOk = 0;
  let deleted = 0;
  for (const [h, a] of before) {
    const list = byHandle.get(h);
    const b = after.get(h);
    if (list?.some((o) => o.op === 'delete')) {
      if (b) problems.wrong++;
      else deleted++;
      continue;
    }
    if (!b) {
      problems.lost++;
      continue;
    }
    if (!list) {
      if (changes(a, b).length) problems.changed++;
      else kept++;
      continue;
    }
    if (carriedOut(a, b, list)) changedOk++;
    else problems.wrong++;
  }
  // Added entities, by the handles the engine reported.
  for (const { op, h } of added) {
    const o = ops[op];
    const e = after.get(h);
    if (!o || !e || before.has(h)) {
      problems.wrong++;
      continue;
    }
    const { op: name, ...rest } = o;
    if (
      !matches(
        { ...(rest as SpecEntity), kind: name.slice(4) as SpecEntity['kind'] },
        e,
      )
    )
      problems.wrong++;
  }
  const expectedAdds = ops.filter(
    (o) => o.op.startsWith('add_') && o.op !== 'add_layer',
  ).length;
  if (added.length !== expectedAdds)
    problems.wrong += Math.abs(expectedAdds - added.length);
  const reported = new Set(added.map((a) => a.h));
  const extra = [...after.keys()].filter(
    (h) => !before.has(h) && !reported.has(h),
  ).length;
  problems.wrong += extra;
  // The census: no class, object type or layer may be lost.
  // Files before AC1018 do not record how many objects a class has, so for
  // them a class need only be present; the object census below counts.
  // A deleted entity takes its instance of its class with it, and a deleted
  // image its definition reactor.
  const counted = out.header.version >= 'AC1018';
  const deletedOf = new Map<string, number>();
  for (const o of ops)
    if (o.op === 'delete' && o.h) {
      const kind = before.get(o.h)?.kind ?? '';
      deletedOf.set(kind, (deletedOf.get(kind) ?? 0) + 1);
    }
  // A deleted viewport takes the sun it holds.
  const rawDeleted = rawGone(
    source,
    new Set(ops.flatMap((o) => (o.op === 'delete' && o.h ? [o.h] : []))),
  );
  // A class is judged by the objects the drawing holds: the count a file
  // states can include objects since erased, which no copy writes again. A
  // DXF copy states the count of what it was asked to write; the defaults its
  // writer leaves out are judged by the object census below.
  const held = (c: ClassInfo) => c.live ?? c.instances;
  const written = (c: ClassInfo) =>
    out.header.format === 'dxf' ? c.instances : held(c);
  for (const c of source.classes) {
    const got = out.classes.find((x) => x.name === c.name);
    const want =
      held(c) -
      (deletedOf.get(c.name) ?? 0) -
      (rawDeleted.get(c.name) ?? 0) -
      (c.name === 'IMAGEDEF_REACTOR' ? (deletedOf.get('IMAGE') ?? 0) : 0);
    if (want > 0 && (!got || (counted && written(got) < want)))
      problems.census++;
  }
  // The DXF writer leaves out the default materials and the standard
  // dictionaries that hold nothing else, and a reader may make some of them
  // again: a DXF copy is judged by the objects that are not defaults.
  const dxf = out.header.format === 'dxf';
  let leftOut = 0;
  for (const o of source.objects) {
    const got = out.objects.find((x) => x.name === o.name);
    const count = got?.count ?? 0;
    const own = (x: ObjectCount | undefined) =>
      (x?.count ?? 0) - (x?.defaults ?? 0);
    if (dxf ? own(got) < own(o) : count < o.count) problems.census++;
    else if (count < o.count) leftOut += o.count - count;
  }
  // Every layer keeps its colour, linetype and state, unless set_layer_props
  // named it: then it has exactly the values asked for.
  const layers = new Map(out.layers.map((l) => [l.name, l]));
  const props = new Map(
    ops.filter((o) => o.op === 'set_layer_props').map((o) => [o.name, o]),
  );
  let layersChanged = 0;
  for (const l of source.layers) {
    const got = layers.get(l.name);
    const op = props.get(l.name);
    if (!got) {
      problems.census++;
      continue;
    }
    const want = {
      color: op?.color ?? l.color,
      linetype: op?.linetype ?? l.linetype,
      on: op?.on ?? l.on,
    };
    const same =
      got.color === want.color &&
      got.linetype.toLowerCase() === want.linetype.toLowerCase() &&
      got.on === want.on &&
      got.frozen === l.frozen &&
      got.locked === l.locked;
    if (same && op) layersChanged++;
    else if (!same && op) problems.wrong++;
    else if (!same) problems.census++;
  }
  for (const [name, b] of source.blocks) {
    const got = out.blocks.get(name);
    if (!got) problems.census++;
    else if (!b.layout && got.entities !== b.entities) problems.census++;
  }
  const gone = new Set(
    ops.flatMap((o) => (o.op === 'delete' && o.h ? [o.h] : [])),
  );
  problems.objects = contentLost(source, out, gone);
  if (
    problems.lost ||
    problems.changed ||
    problems.wrong ||
    problems.census ||
    problems.objects
  )
    throw failed(
      `The written drawing did not match: ${problems.lost} entities lost, ${problems.changed} changed that no operation named, ${problems.wrong} operations not carried out as asked, ${problems.census} tables, blocks, classes or object types lost, ${problems.objects} records changed or lost (visual styles, xrecords, image definitions, draw order, objects the CAD library cannot read).`,
      problems,
    );
  return {
    kept,
    changed: changedOk,
    deleted,
    added: added.length,
    ...(leftOut ? { defaults_left_out: leftOut } : {}),
    ...(props.size ? { layers_changed: layersChanged } : {}),
  };
}
