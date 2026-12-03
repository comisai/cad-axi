// Whether a drawing can be re-saved at all (design §8.8, step 1). An edit or
// a conversion proceeds only when every entity kind, class and object type
// in the file is on the verified list: kinds and types that the write matrix
// has shown survive a round trip through the engine. Everything else stops
// the write with `would_lose`, naming what would be lost. The lists grow
// only with evidence (test/write).

import type { Drawing } from '../model/drawing.ts';

// Measured on ACadSharp's sample drawings, made by AutoCAD in every version
// from R14 to 2018, each converted to 2018 and 2004 and compared entity by
// entity (docs/write-matrix.md, test/write/samples.test.ts). A kind is on
// the list only when it came through unchanged in every file AND the engine
// reads all of its content, so that the verify step would see a loss. Kinds
// that came through but whose content the engine does not read (3D solids,
// meshes, regions, multileaders, tables) stay off: their survival is not
// proved. Tables were lost, and stay off.
//
// Hatches, splines and dimensions are read in full: every definition point,
// a digest of every hatch boundary edge, and a digest of every entity's
// extended data. Hatches and splines are proved in DWG only: the DXF reader
// drops a hatch's style and adds a seed point, and drops a spline's knot
// parametrization, so a DXF copy or a DXF source of them is refused.

/** Entity kinds the write matrix carries without loss. */
export const VERIFIED_KINDS: ReadonlySet<string> = new Set([
  'LINE',
  'ARC',
  'CIRCLE',
  'ELLIPSE',
  'LWPOLYLINE',
  'POINT',
  'TEXT',
  'MTEXT',
  'ATTDEF',
  'INSERT',
  'SOLID',
  '3DFACE',
  'VIEWPORT',
  'HATCH',
  'SPLINE',
  'DIMENSION',
]);

/** Verified kinds that DXF does not carry through the engine's reader. */
export const DWG_ONLY_KINDS: ReadonlySet<string> = new Set(['HATCH', 'SPLINE']);

/**
 * Classes whose objects the writer models itself: those it writes into every
 * new drawing. Visual styles and xrecords from AutoCAD's files were lost in
 * the matrix, and stay off.
 */
export const VERIFIED_CLASSES: ReadonlySet<string> = new Set([
  'ACDBDICTIONARYWDFLT',
  'ACDBPLACEHOLDER',
  'DICTIONARYVAR',
  'LAYOUT',
  'MATERIAL',
  'MLEADERSTYLE',
  'SCALE',
  'TABLESTYLE',
]);

/** Non-graphical object types the writer models itself. */
export const VERIFIED_OBJECTS: ReadonlySet<string> = new Set([
  'ACDBDICTIONARYWDFLT',
  'ACDBPLACEHOLDER',
  'DICTIONARY',
  'DICTIONARYVAR',
  'LAYOUT',
  'MATERIAL',
  'MLEADERSTYLE',
  'MLINESTYLE',
  'SCALE',
  'TABLESTYLE',
]);

export interface Loss {
  name: string;
  count: number;
  what: 'entity' | 'class' | 'object';
}

export interface Preflight {
  editable: boolean;
  reason: string;
  /** What no copy can carry, in either format: the count `info` gives. */
  losses: Loss[];
  /** What only a DXF copy would drop; empty for a DWG copy. */
  dxfOnly: Loss[];
}

/**
 * Splines a version before 2013 cannot keep whole. Such a file stores a
 * spline by its fit points or by its control points, never both, and keeps
 * the fit points only with chord knot parametrization; a spline that holds
 * both, or fit points with another parametrization, loses some of them.
 */
function splinesLosingFit(d: Drawing): number {
  let n = 0;
  for (const e of d.entities)
    if (
      e.kind === 'SPLINE' &&
      e.fit?.length &&
      (e.ctrl?.length || (e.kp ?? 0) !== 0)
    )
      n++;
  return n;
}

/** How a message names what only a DXF copy drops. */
export function dxfDrops(list: readonly Loss[]): string {
  const what = list.every((l) => l.what === 'object')
    ? 'drop its own materials'
    : 'not keep';
  return `${what}: ${list
    .slice(0, 4)
    .map((l) => `${l.name} (${l.count})`)
    .join(', ')}${list.length > 4 ? ', …' : ''}`;
}

/**
 * The DXF writer does not carry materials (measured: they are missing when
 * the DXF is read again). Every drawing from AutoCAD 2007 on holds the three
 * default materials, Global, ByLayer and ByBlock, and a CAD program makes them
 * again when it opens a file without them, so only other materials refuse a
 * DXF copy. `version` is the output's version code, when one is being written.
 */
export function preflight(
  d: Drawing,
  format: 'dwg' | 'dxf' = 'dwg',
  version?: string,
): Preflight {
  const losses: Loss[] = [];
  const dxfOnly: Loss[] = [];
  if (format === 'dxf')
    for (const o of d.objects)
      if (o.name === 'MATERIAL' && o.count > (o.defaults ?? 0))
        dxfOnly.push({
          name: 'MATERIAL (in DXF)',
          count: o.count - (o.defaults ?? 0),
          what: 'object',
        });
  // Kinds DXF cannot carry: from a DXF source no copy keeps them; from a DWG
  // source only a DXF copy drops them.
  const fromDxf = d.header.format === 'dxf';
  for (const [kind, count] of d.kinds)
    if (!VERIFIED_KINDS.has(kind))
      losses.push({ name: kind, count, what: 'entity' });
    else if (DWG_ONLY_KINDS.has(kind) && count > 0) {
      const loss: Loss = { name: `${kind} (in DXF)`, count, what: 'entity' };
      if (fromDxf) losses.push(loss);
      else if (format === 'dxf') dxfOnly.push(loss);
    }
  if (version && version < 'AC1027' && format === 'dwg' && !fromDxf) {
    const fit = splinesLosingFit(d);
    if (fit)
      losses.push({
        name: 'SPLINE (fit points before 2013)',
        count: fit,
        what: 'entity',
      });
  }
  // An entity class is judged by its entities' kind above.
  for (const c of d.classes)
    if (c.instances > 0 && !c.entity && !VERIFIED_CLASSES.has(c.name))
      losses.push({ name: c.name, count: c.instances, what: 'class' });
  for (const o of d.objects)
    if (o.unknown || !VERIFIED_OBJECTS.has(o.name))
      losses.push({ name: o.name, count: o.count, what: 'object' });
  const seen = new Set<string>();
  const unique = losses.filter((l) => {
    const k = l.name;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  unique.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  dxfOnly.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  if (!unique.length && !dxfOnly.length)
    return {
      editable: true,
      reason: 'every entity kind and object type in it is on the verified list',
      losses: [],
      dxfOnly,
    };
  const named = (list: Loss[]) =>
    `${list
      .slice(0, 4)
      .map((l) => `${l.name} (${l.count})`)
      .join(', ')}${list.length > 4 ? ', …' : ''}`;
  const why = [
    ...(unique.length
      ? [
          `it holds ${unique.length} kind${unique.length === 1 ? '' : 's'} the writer is not verified to keep: ${named(unique)}`,
        ]
      : []),
    ...(dxfOnly.length
      ? [`a DXF copy would ${unique.length ? 'also ' : ''}${dxfDrops(dxfOnly)}`]
      : []),
  ].join('; ');
  const advice = unique.length
    ? 'draw changes as an overlay with `create --like`'
    : 'write a DWG instead';
  return {
    editable: false,
    reason: `${why}; ${advice}`,
    losses: unique,
    dxfOnly,
  };
}
