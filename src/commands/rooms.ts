// `area --rooms`: rooms closed by wall lines. A sheet exported from a
// building model often draws no room outline, only the faces of its walls,
// door sills and the room names. The wall layers' lines are noded into
// faces; a face that holds exactly one room name is that room.

import type { CommandInput } from '../cli/table.ts';
import { usage } from '../errors.ts';
import type { Drawing } from '../model/drawing.ts';
import { buildFaces, type Face, faceAt, type Segment } from '../model/faces.ts';
import { type Box, clipRange, inBox, primPoints } from '../model/geometry.ts';
import { joinLines, type TextLine } from '../model/lines.ts';
import { collectTexts } from '../model/texts.ts';
import { needMetres, unitsOf } from '../model/units.ts';
import { walk } from '../model/world.ts';
import { listOutput, plural, type Row } from '../output/views.ts';
import { CURVES, worldPrims } from '../takeoff/lengths.ts';
import {
  list,
  load,
  pickLayer,
  positiveInt,
  regionOf,
  round,
  save,
  spaceOf,
  str,
} from './common.ts';
import { matcher } from './tables.ts';

/** Faces smaller than this, in square metres, are not rooms. */
const MIN_AREA_M2 = 0.5;
/** Faces narrower than this, in metres, are wall bands, not rooms. */
const MIN_WIDTH_M = 0.3;
/** Points closer than this, in metres, are one point. */
const SNAP_M = 0.001;

/** Flags that only --rooms takes, checked before the file is opened. */
export function roomFlags(input: CommandInput) {
  const { values } = input;
  const rooms = values.rooms === true;
  const walls = list(values, 'walls');
  const tags = list(values, 'tags');
  if (!rooms) {
    for (const flag of ['walls', 'tags', 'match', 'region'])
      if (values[flag] !== undefined)
        throw usage(
          `--${flag} needs --rooms: \`area <file> --rooms --walls <layer> --tags <layer>\`.`,
        );
    return null;
  }
  if (!walls.length || !tags.length)
    throw usage(
      '--rooms needs --walls <layer> for the wall lines and --tags <layer> for the room names.',
    );
  if (values.layer !== undefined)
    throw usage(
      'With --rooms, name the wall layers with --walls, not --layer.',
    );
  if ([...walls, ...tags].some((l) => !l.trim()))
    throw usage('A layer name is missing.');
  return { walls, tags, match: matcher(input), region: regionOf(values) };
}

/** Wall segments in world XY, curves flattened. */
function wallSegments(
  d: Drawing,
  owners: readonly string[],
  layers: ReadonlySet<string>,
  region: Box | null,
  all: boolean,
): Segment[] {
  const out: Segment[] = [];
  for (const item of walk(d, owners)) {
    if (!CURVES.has(item.e.kind) || !layers.has(item.layer)) continue;
    if (item.hidden && !all) continue;
    for (const p of worldPrims(item)) {
      const pts = primPoints(p);
      for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i] as [number, number, number];
        const b = pts[i + 1] as [number, number, number];
        if (region && !clipRange(a, b, region)) continue;
        out.push({ a: [a[0], a[1]], b: [b[0], b[1]], h: item.e.h });
      }
    }
  }
  return out;
}

/** The middle of a label line, and its insertion point. */
function tagPoints(line: TextLine): Array<[number, number]> {
  const c = Math.cos(line.rotation);
  const s = Math.sin(line.rotation);
  const along = line.width / 2;
  const up = line.height / 2;
  return [
    [line.at[0] + c * along - s * up, line.at[1] + s * along + c * up],
    [line.at[0], line.at[1]],
  ];
}

interface Room {
  /** Its lines, top to bottom. */
  lines: TextLine[];
  face: Face | null;
  /** The face holds a room: big and wide enough. */
  kept: boolean;
}

/** Rotations within this many radians are one direction. */
const ROTATION = 0.01;
/** Lines of one tag lie this many text heights apart at most. */
const STACK = 2;

/**
 * Two lines of one tag: one direction and height, one under the other
 * within two text heights, overlapping along the text direction.
 */
function stacked(a: TextLine, b: TextLine): boolean {
  if (a.layer !== b.layer) return false;
  let turn = Math.abs(a.rotation - b.rotation) % (2 * Math.PI);
  if (turn > Math.PI) turn = 2 * Math.PI - turn;
  if (turn > ROTATION) return false;
  const h = Math.max(a.height, b.height);
  if (Math.abs(a.height - b.height) > 0.05 * h) return false;
  const c = Math.cos(a.rotation);
  const s = Math.sin(a.rotation);
  const dx = b.at[0] - a.at[0];
  const dy = b.at[1] - a.at[1];
  const along = dx * c + dy * s;
  const across = -dx * s + dy * c;
  if (Math.abs(across) > STACK * h) return false;
  return along <= a.width + h / 2 && along + b.width >= -h / 2;
}

/** Height above the first line's baseline, for ordering top to bottom. */
const upOf = (base: TextLine, l: TextLine) =>
  -(l.at[0] - base.at[0]) * Math.sin(base.rotation) +
  (l.at[1] - base.at[1]) * Math.cos(base.rotation);

/** The lines in one face, gathered into tags of stacked lines. */
function gather(lines: TextLine[]): TextLine[][] {
  const parent = lines.map((_, i) => i);
  const root = (i: number): number => {
    while (parent[i] !== i)
      i = parent[i] = parent[parent[i] as number] as number;
    return i;
  };
  for (let i = 0; i < lines.length; i++)
    for (let j = i + 1; j < lines.length; j++)
      if (stacked(lines[i] as TextLine, lines[j] as TextLine))
        parent[root(j)] = root(i);
  const groups = new Map<number, TextLine[]>();
  lines.forEach((l, i) => {
    const r = root(i);
    const g = groups.get(r);
    if (g) g.push(l);
    else groups.set(r, [l]);
  });
  return [...groups.values()].map((g) => {
    const base = g[0] as TextLine;
    return [...g].sort((a, b) => upOf(base, b) - upOf(base, a));
  });
}

export async function rooms(
  input: CommandInput,
  flags: NonNullable<ReturnType<typeof roomFlags>>,
): Promise<string> {
  const { values } = input;
  const file = input.positionals[0] as string;
  const limit = positiveInt(values, 'limit', 20);
  const { drawing: d } = await load(input, file, true);
  const units = unitsOf(d.header.insunits, str(values, 'units'));
  const m = needMetres(units);
  const { owners, name: space } = spaceOf(d, values);
  const all = values.all === true;
  const full = values.full === true;
  const walls = new Set(flags.walls.map((l) => pickLayer(d, l)));
  const tagLayers = new Set(flags.tags.map((l) => pickLayer(d, l)));
  const { region, match } = flags;

  const segments = wallSegments(d, owners, walls, region, all);
  const faces = buildFaces(segments, SNAP_M / m);
  const minArea = MIN_AREA_M2 / (m * m);
  const minWidth = MIN_WIDTH_M / m;
  // 2A/P is the width of a long thin face, and half the side of a square.
  const wide = (f: Face) => (2 * f.area) / f.perimeter >= minWidth;
  const keep = (f: Face) => f.area >= minArea && wide(f);
  const band = new Set(faces.filter((f) => !wide(f)).map((f) => f.id));

  const texts = collectTexts(d, owners).filter(
    (t) =>
      tagLayers.has(t.layer) &&
      (!t.hidden || all) &&
      t.text.trim() !== '' &&
      (!region || inBox(region, t.at[0], t.at[1])),
  );
  const lines = joinLines(texts).lines;
  const order = new Map(lines.map((l, i) => [l, i]));
  // Each line in the face around it; lines of one face gathered into tags.
  const located = new Map<number, { face: Face; lines: TextLine[] }>();
  const loose: Room[] = [];
  for (const line of lines) {
    let face: Face | null = null;
    let kept = false;
    for (const [x, y] of tagPoints(line)) {
      const f = faceAt(faces, x, y);
      if (f && keep(f)) {
        face = f;
        kept = true;
        break;
      }
      face ??= f;
    }
    if (kept && face) {
      const entry = located.get(face.id);
      if (entry) entry.lines.push(line);
      else located.set(face.id, { face, lines: [line] });
    } else loose.push({ lines: [line], face, kept: false });
  }
  const name = (r: Room) =>
    r.lines.map((l) => l.text.replace(/\s*\n\s*/g, ' / ')).join(' / ');
  const found: Room[] = [
    ...[...located.values()].flatMap(({ face, lines }) =>
      gather(lines).map((g) => ({ lines: g, face, kept: true })),
    ),
    ...loose,
  ]
    .filter((r) => !match || match.test(name(r)))
    .sort(
      (a, b) =>
        Math.min(...a.lines.map((l) => order.get(l) as number)) -
        Math.min(...b.lines.map((l) => order.get(l) as number)),
    );
  const byFace = new Map<number, Room[]>();
  for (const r of found)
    if (r.kept && r.face) {
      const list = byFace.get(r.face.id);
      if (list) list.push(r);
      else byFace.set(r.face.id, [r]);
    }
  const rows = found.map((r) => {
    const f = r.face;
    const shared = f && r.kept ? (byFace.get(f.id) ?? []) : [];
    const base = {
      name: name(r),
      tag: r.lines.flatMap((l) => l.handles).join(' '),
    };
    if (!f || !r.kept)
      return {
        ...base,
        area_m2: null,
        basis: 'none',
        reason: 'no closed face',
      };
    if (shared.length > 1) {
      const others = shared.filter((x) => x !== r).map((x) => name(x));
      const named = others.slice(0, 3).join(', ');
      const more = others.length > 3 ? ` and ${others.length - 3} more` : '';
      return {
        ...base,
        area_m2: null,
        basis: 'none',
        reason: `open to ${named}${more}`,
      };
    }
    let ringLength = 0;
    let banded = 0;
    for (const [other, length] of f.borders) {
      ringLength += length;
      if (band.has(other)) banded += length;
    }
    return {
      ...base,
      area_m2: round(f.area * m * m, 2),
      basis: 'walls',
      face: banded >= ringLength / 2 ? 'clear' : 'drawn line',
      bbox: f.bbox.map((v) => round(v, 3)),
      handles: f.handles,
      holes: f.holes.length,
    };
  });
  const measured = rows.filter((r) => r.area_m2 !== null).length;
  const head = {
    space,
    units: units.name,
    units_basis: units.basis,
    walls: [...walls].join(', '),
    tags: [...tagLayers].join(', '),
    ...(region ? { region: str(values, 'region') } : {}),
    faces: `${plural(faces.filter(keep).length, 'closed face')} of at least ${MIN_AREA_M2} m² and ${MIN_WIDTH_M} m wide, from ${plural(segments.length, 'wall segment')}`,
    total:
      'not summed: rooms, recesses and shafts are measured one by one; add only the ones the task names',
  };
  const target = str(values, 'save');
  const saved = save(input.io, target, { ...head, rooms: rows });
  const shown = full ? rows : rows.slice(0, limit);
  const printed: Row[] = shown.map((r) => ({
    ...r,
    bbox:
      'bbox' in r && r.bbox
        ? `${r.bbox[0]},${r.bbox[1]} to ${r.bbox[2]},${r.bbox[3]}`
        : null,
    handles: 'handles' in r && r.handles ? r.handles.join(' ') : null,
  }));
  return listOutput({
    key: 'rooms',
    summary: `${measured} of ${plural(rows.length, 'room')} measured${shown.length < rows.length ? `, ${shown.length} shown` : ''}`,
    head: { ...head, ...(saved ? { saved } : {}) },
    rows: printed,
    columns: full
      ? [
          'name',
          'area_m2',
          'basis',
          'face',
          'reason',
          'bbox',
          'holes',
          'handles',
          'tag',
        ]
      : ['name', 'area_m2', 'basis', 'face', 'reason', 'bbox'],
    help: [
      'face is clear when the room lies inside wall lines drawn on both faces of the wall, and drawn line when it is measured to single lines',
      'A room left as none has no closed face of its own: add the layer of its door sills with --walls, or read it on the drawing; never guess',
      'Run `cad-axi render <file> --layer <walls> --region <bbox>` to look at a room',
    ],
    full,
    narrower: '--region, --match or --limit',
  });
}
