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
//
// Visual styles, xrecords, raster images with their definitions, reactors
// and raster variables, and draw-order tables are read in full too (a digest
// of each object's content, by handle) and carried between DWG files: the
// DXF writer leaves visual styles and most xrecords out and changes image
// definitions, so they are DWG only as well. A visual style keeps its
// content only within one version, or between 2013 and later versions.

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
  'IMAGE',
]);

/** Verified kinds that DXF does not carry through the engine's reader. */
export const DWG_ONLY_KINDS: ReadonlySet<string> = new Set([
  'HATCH',
  'SPLINE',
  'IMAGE',
]);

/**
 * Classes whose objects the writer models itself: those it writes into every
 * new drawing, and those whose content the engine reads and the verify step
 * compares object by object.
 */
export const VERIFIED_CLASSES: ReadonlySet<string> = new Set([
  'ACDBDICTIONARYWDFLT',
  'ACDBPLACEHOLDER',
  'DICTIONARYVAR',
  'IMAGEDEF',
  'IMAGEDEF_REACTOR',
  'LAYOUT',
  'MATERIAL',
  'MLEADERSTYLE',
  'RASTERVARIABLES',
  'SCALE',
  'SORTENTSTABLE',
  'TABLESTYLE',
  'VISUALSTYLE',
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
  'IMAGEDEF',
  'RASTERVARIABLES',
  'SORTENTSTABLE',
  'VISUALSTYLE',
  'XRECORD',
]);

/** Verified object types that DXF does not carry through the engine. */
export const DWG_ONLY_OBJECTS: ReadonlySet<string> = new Set([
  'IMAGEDEF',
  'RASTERVARIABLES',
  'SORTENTSTABLE',
  'VISUALSTYLE',
  'XRECORD',
]);

/**
 * Whether a visual style keeps its content from one DWG version to another:
 * within one version, or between 2013 and later (measured on AutoCAD's
 * sample drawings, docs/write-matrix.md).
 */
export function keepsVisualStyles(from: string, to: string): boolean {
  return from === to || (from >= 'AC1027' && to >= 'AC1027');
}

/** The `--as` name of each version code a copy can be written as. */
const RELEASES: Record<string, string> = {
  AC1032: '2018',
  AC1027: '2013',
  AC1024: '2010',
  AC1021: '2007',
  AC1018: '2004',
  AC1015: '2000',
};

export interface Loss {
  name: string;
  count: number;
  what: 'entity' | 'class' | 'object';
  /** An object type the CAD library does not know: no copy can keep it. */
  unknown?: true;
  /**
   * With `unknown`: the engine kept every object of the type as it was read,
   * so a DWG copy of the drawing's own version carries them, and only a DXF
   * copy or another version loses them.
   */
  sameVersion?: true;
}

/**
 * What the object types the library does not know are, in plain words. Sheets
 * exported from building models and drawings saved by AutoCAD hold these.
 */
const PLAIN: Record<string, string> = {
  SUN: 'sun settings',
  ACDBSECTIONVIEWSTYLE: 'section view styles',
  ACDBDETAILVIEWSTYLE: 'detail view styles',
};

/** The unknown object types of a list, named in plain words, grouped. */
export function unknownTypes(list: readonly Loss[]): string {
  const groups = new Map<string, string[]>();
  for (const l of list) {
    if (!l.unknown) continue;
    const what =
      PLAIN[l.name] ??
      (/^AST/.test(l.name) ? 'Advance Steel records' : `${l.name} records`);
    groups.set(what, [...(groups.get(what) ?? []), l.name]);
  }
  return [...groups]
    .map(([what, names]) => `${what} (${names.join(', ')})`)
    .join(', ');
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
  const unknown = list.filter((l) => l.unknown);
  const other = list.filter((l) => !l.unknown);
  const what = other.every((l) => l.name.startsWith('MATERIAL'))
    ? 'drop its own materials'
    : 'not keep';
  const named = other.length
    ? `${what}: ${other
        .slice(0, 4)
        .map((l) => `${l.name} (${l.count})`)
        .join(', ')}${other.length > 4 ? ', …' : ''}`
    : '';
  if (!unknown.length) return named;
  return `${named ? `${named}, nor ` : 'not keep '}objects the CAD library cannot read: ${unknownTypes(unknown)}`;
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
  // A class whose objects the library read as unknown, or an unknown object
  // found in a dictionary, is a type the library does not know. The engine
  // keeps such objects from a DWG file as they were read: when it kept every
  // one of a type, a DWG copy of the same version carries them, and only a
  // DXF copy or another version loses them. Otherwise no copy keeps them.
  const unknownNames = new Set([
    ...d.classes.filter((c) => !c.entity && c.unknown > 0).map((c) => c.name),
    ...d.objects.filter((o) => o.unknown).map((o) => o.name),
  ]);
  const rawWhole = new Set([
    ...d.classes
      .filter(
        (c) =>
          (c.raw ?? 0) > 0 &&
          (c.raw ?? 0) >= c.unknown &&
          (c.raw ?? 0) >= (c.live ?? c.instances),
      )
      .map((c) => c.name),
  ]);
  for (const c of d.classes)
    if (unknownNames.has(c.name) && (c.raw ?? 0) < c.unknown)
      rawWhole.delete(c.name);
  for (const o of d.objects)
    if (o.unknown && (o.raw ?? 0) < o.count) rawWhole.delete(o.name);
  const sameDwg =
    !fromDxf && format === 'dwg' && (!version || version === d.header.version);
  // What an unknown type carried as read costs this copy: nothing, or a
  // loss only a DXF copy or only another version has.
  const unknownLoss = (loss: Loss): void => {
    if (!unknownNames.has(loss.name)) {
      losses.push(loss);
      return;
    }
    if (fromDxf || !rawWhole.has(loss.name)) {
      losses.push({ ...loss, unknown: true });
      return;
    }
    if (sameDwg) return;
    const kept: Loss = { ...loss, unknown: true, sameVersion: true };
    if (format === 'dxf') dxfOnly.push(kept);
    else losses.push(kept);
  };
  for (const c of d.classes)
    if (c.instances > 0 && !c.entity && !VERIFIED_CLASSES.has(c.name))
      unknownLoss({ name: c.name, count: c.instances, what: 'class' });
  for (const o of d.objects)
    if (o.unknown || !VERIFIED_OBJECTS.has(o.name))
      unknownLoss({ name: o.name, count: o.count, what: 'object' });
    else if (DWG_ONLY_OBJECTS.has(o.name) && o.count > 0) {
      const loss: Loss = {
        name: `${o.name} (in DXF)`,
        count: o.count,
        what: 'object',
      };
      if (fromDxf) losses.push(loss);
      else if (format === 'dxf') dxfOnly.push(loss);
      else if (
        o.name === 'VISUALSTYLE' &&
        version &&
        !keepsVisualStyles(d.header.version, version)
      )
        losses.push({
          name: 'VISUALSTYLE (in another version)',
          count: o.count,
          what: 'object',
        });
    }
  const once = (list: Loss[]) => {
    const seen = new Set<string>();
    return list.filter((l) => {
      if (seen.has(l.name)) return false;
      seen.add(l.name);
      return true;
    });
  };
  const unique = once(losses);
  const dxfOnce = once(dxfOnly);
  dxfOnly.length = 0;
  dxfOnly.push(...dxfOnce);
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
  // Object types the library does not know are named in plain words first:
  // those no copy keeps, then those only a DWG of the same version keeps.
  const unknown = unique.filter((l) => l.unknown && !l.sameVersion);
  const ownVersion = unique.filter((l) => l.sameVersion);
  const other = unique.filter((l) => !l.unknown);
  const why = [
    ...(unknown.length
      ? [
          `it holds objects the CAD library cannot read, which no copy can keep: ${unknownTypes(unknown)}`,
        ]
      : []),
    ...(ownVersion.length
      ? [
          `it holds objects the CAD library cannot read, which only a DWG copy of its own version keeps: ${unknownTypes(ownVersion)}`,
        ]
      : []),
    ...(other.length
      ? [
          `it holds ${unknown.length || ownVersion.length ? `${other.length} other` : other.length} kind${other.length === 1 ? '' : 's'} the writer is not verified to keep: ${named(other)}`,
        ]
      : []),
    ...(dxfOnly.length
      ? [`a DXF copy would ${unique.length ? 'also ' : ''}${dxfDrops(dxfOnly)}`]
      : []),
  ].join('; ');
  const advice = unknown.length
    ? 'draw the changes as an overlay with `create --like <file>`, written as DWG, or as DXF with `--out <name>.dxf`'
    : other.length
      ? 'draw changes as an overlay with `create --like`'
      : ownVersion.length
        ? `write a DWG of its own version instead, with \`--as ${RELEASES[d.header.version] ?? d.header.version}\``
        : 'write a DWG instead';
  return {
    editable: false,
    reason: `${why}; ${advice}`,
    losses: unique,
    dxfOnly,
  };
}
