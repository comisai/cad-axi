// `overlap`: net a repeated view. Two plans of one floor can sit side by side
// in one model space; this finds the shift that lays view B on view A and
// says how much of B, by group and by block, A already holds.

import type { CommandInput } from '../cli/table.ts';
import { AxiError, usage } from '../errors.ts';
import { holdsArrays, instanceCount, placer } from '../model/arrays.ts';
import type { Drawing, Entity, P2, P3 } from '../model/drawing.ts';
import { familiesOf, pairViews } from '../model/families.ts';
import { apply, type Box, inBox, ocs } from '../model/geometry.ts';
import { metres, needMetres, unitsOf } from '../model/units.ts';
import { overlaidPairs, pointText, viewportsOf } from '../model/viewports.ts';
import { walk } from '../model/world.ts';
import { bounded, render } from '../output/toon.ts';
import { compact, type Row, tableRow } from '../output/views.ts';
import { type Piece, piecesOf } from '../takeoff/lengths.ts';
import { findMarks, MARK_LIMIT_M } from '../takeoff/marks.ts';
import {
  coverPiece,
  type Feature,
  Near,
  type Shift,
  type Stretch,
  sampleStep,
  segmentFeatures,
  voteShift,
} from '../takeoff/overlap.ts';
import {
  list,
  load,
  parseBox,
  positiveInt,
  positiveNumber,
  round,
  save,
  str,
} from './common.ts';
import { groupFlags, groupsOf } from './measure.ts';

/** The default nearness, in metres: pipes of the two views drawn 30 mm apart are one pipe. */
const TOLERANCE_M = 0.03;
/** Inserts this close, in metres, after the shift are one item. */
const INSERT_M = 0.05;
/** The vote needs this many matching pairs, and twice the next shift's. */
const MIN_VOTES = 3;

function shiftFlag(input: CommandInput): Shift | null {
  const raw = str(input.values, 'shift');
  if (raw === undefined) return null;
  const parts = raw.split(',').map((p) => p.trim());
  if (
    parts.length !== 2 ||
    parts.some((p) => !/^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(p))
  )
    throw usage('--shift takes two numbers, dx,dy, in drawing units.');
  const [dx, dy] = parts.map(Number) as [number, number];
  if (!Number.isFinite(dx) || !Number.isFinite(dy))
    throw usage('--shift takes two finite numbers, dx,dy.');
  return [dx, dy];
}

interface Insert {
  e: Entity;
  block: string;
  /** The block's family when its name carries an element id and a view, else its name. */
  name: string;
  at: P3;
  rotation: number;
  /** For one instance of an array insert, from 1. */
  column?: number;
  row?: number;
}

/** Array instances compared in one view: each is matched against the other's. */
const MAX_ARRAY_INSTANCES = 20_000;

/**
 * Inserts of named blocks stored in model space, with their points in a box:
 * an array insert gives one per column and row. Inserts of unnamed blocks
 * that hold inserts, as an associative array is stored, are only counted.
 */
function insertsIn(d: Drawing, owners: string[], box: Box, all: boolean) {
  const out: Insert[] = [];
  const unnamed: string[] = [];
  const instancesOf = placer();
  let arrayed = 0;
  for (const item of walk(d, owners, { inserts: false })) {
    const e = item.e;
    if (e.kind !== 'INSERT' || !e.block || !e.at) continue;
    if (item.hidden && !all) continue;
    const def = d.blocks.get(e.block);
    if (!def || def.external || def.layout) continue;
    if (def.anonymous) {
      const at = apply(ocs(e.n), e.at);
      if (
        inBox(box, at[0], at[1]) &&
        d.byOwner.get(e.block)?.some((c) => c.kind === 'INSERT')
      )
        unnamed.push(e.h);
      continue;
    }
    const array = instanceCount(e) > 1;
    for (const { at, column, row } of instancesOf(e)) {
      if (!inBox(box, at[0], at[1])) continue;
      if (array && ++arrayed > MAX_ARRAY_INSTANCES)
        throw new AxiError(
          'too_large',
          'A region holds more array instances than overlap compares. Give smaller regions.',
        );
      out.push({
        e,
        block: e.block,
        name: e.block,
        at,
        rotation: e.rot ?? 0,
        ...(array ? { column: column + 1, row: row + 1 } : {}),
      });
    }
  }
  return { inserts: out, unnamed };
}

const rotationKey = (r: number) =>
  Math.round((((r % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) * 100);

function insertFeatures(inserts: readonly Insert[]): Feature[] {
  return inserts.map((i) => ({
    key: `insert\u0000${i.name}\u0000${rotationKey(i.rotation)}`,
    length: 0,
    angle: 0,
    x: i.at[0],
    y: i.at[1],
  }));
}

/** The offset of two viewports that print on the same place, when A and B are their views. */
function viewportShift(
  d: Drawing,
  a: Box,
  b: Box,
): { shift: Shift; basis: string } | null {
  const centre = (box: Box): P2 => [
    (box.x0 + box.x1) / 2,
    (box.y0 + box.y1) / 2,
  ];
  const shows = (view: Box | undefined, p: P2) =>
    view !== undefined && inBox(view, p[0], p[1]);
  const ca = centre(a);
  const cb = centre(b);
  for (const pair of overlaidPairs(viewportsOf(d))) {
    if (!pair.offset) continue;
    const basis = `viewports ${pair.a.e.h} and ${pair.b.e.h} print on the same place`;
    if (shows(pair.a.viewBox, ca) && shows(pair.b.viewBox, cb))
      return { shift: pair.offset, basis };
    if (shows(pair.b.viewBox, ca) && shows(pair.a.viewBox, cb))
      return { shift: [-pair.offset[0], -pair.offset[1]], basis };
  }
  return null;
}

export async function overlap(input: CommandInput): Promise<string> {
  const file = input.positionals[0];
  if (!file) throw usage('Missing <file>.');
  const regions = list(input.values, 'region');
  if (regions.length !== 2)
    throw usage(
      'Give two regions: --region <view A> --region <view B>, each x0,y0,x1,y1.',
    );
  const boxA = parseBox(regions[0] as string, 'region');
  const boxB = parseBox(regions[1] as string, 'region');
  const given = shiftFlag(input);
  const unitsFlag = str(input.values, 'units');
  if (unitsFlag !== undefined) unitsOf(0, unitsFlag);
  const toleranceFlag =
    str(input.values, 'tolerance') === undefined
      ? undefined
      : positiveNumber(input.values, 'tolerance', 1, 1e9);
  const limit = positiveInt(input.values, 'limit', 20);
  const full = input.values.full === true;
  const all = input.values.all === true;
  const selection = groupFlags(input, false);

  const { drawing: d } = await load(input, file, true);
  const units = unitsOf(d.header.insunits, unitsFlag);
  const factor = needMetres(units);
  const tolerance = toleranceFlag ?? TOLERANCE_M / factor;
  const insertTolerance = Math.max(INSERT_M / factor, tolerance);
  const model = [...d.blocks.keys()].find(
    (n) => n.toLowerCase() === '*model_space',
  );
  const owners = [model ?? '*Model_Space'];
  const named = groupsOf(d, selection);
  const layers = named.length
    ? new Set(named.flatMap((g) => [...g.layers]))
    : undefined;
  const options = { all, ...(layers ? { layers } : {}) };
  // Use the same length basis as measure and runs before voting or sampling.
  const marks: {
    view: string;
    layer: string;
    insert: string | null;
    handles: string[];
    length_m: number;
  }[] = [];
  const viewPieces = (box: Box, view: string) => {
    const { pieces } = piecesOf(d, owners, box, options);
    if (input.values['keep-marks'] === true) return pieces;
    const excluded = findMarks(pieces, MARK_LIMIT_M / factor);
    for (const pair of excluded.pairs)
      marks.push({
        view,
        layer: pair.layer,
        insert: pair.pieces[0].item.insert,
        handles: pair.pieces.map((p) => p.item.e.h),
        length_m: metres(pair.length * factor),
      });
    return pieces.filter((p) => !excluded.pieces.has(p));
  };
  const piecesA = viewPieces(boxA, 'A');
  const piecesB = viewPieces(boxB, 'B');
  const { inserts: insertsA, unnamed: unnamedA } = insertsIn(
    d,
    owners,
    boxA,
    all,
  );
  const { inserts: insertsB, unnamed: unnamedB } = insertsIn(
    d,
    owners,
    boxB,
    all,
  );
  const unnamed = new Set([...unnamedA, ...unnamedB]).size;
  // Building-model exports name each block after its view too; one item
  // shown in two views is matched by its family.
  const families = pairViews(
    insertsA.map((i) => i.block),
    insertsB.map((i) => i.block),
    familiesOf(
      [...d.blocks.values()]
        .filter((b) => !b.anonymous && !b.layout)
        .map((b) => b.name),
    ),
  );
  for (const i of [...insertsA, ...insertsB])
    i.name = families.get(i.block)?.family ?? i.block;

  let shift: Shift;
  let basis: string;
  if (given) {
    shift = given;
    basis = 'given';
  } else {
    const fromViewports = viewportShift(d, boxA, boxB);
    if (fromViewports) ({ shift, basis } = fromViewports);
    else {
      const vote = voteShift(
        [
          ...segmentFeatures(piecesA, boxA, 2 * tolerance),
          ...insertFeatures(insertsA),
        ],
        [
          ...segmentFeatures(piecesB, boxB, 2 * tolerance),
          ...insertFeatures(insertsB),
        ],
        tolerance,
      );
      if (!vote)
        throw new AxiError(
          'no_overlap',
          'The regions hold too many equal pieces to find the shift by vote. Give --shift dx,dy; `cad-axi info <file> --full` gives the offset of viewports that print on the same place.',
        );
      if (vote.votes < MIN_VOTES)
        throw new AxiError(
          'no_overlap',
          `The views share no geometry at any shift: ${vote.votes ? `only ${vote.votes} equal piece${vote.votes === 1 ? '' : 's'} line up` : 'no equal pieces line up'}. Check both regions, or give --shift dx,dy.`,
          { votes: vote.votes },
        );
      if (vote.votes < 2 * vote.next)
        throw new AxiError(
          'no_overlap',
          `Two shifts fit almost as well (${vote.votes} and ${vote.next} matches), as on a repeating grid. Give --shift dx,dy; \`cad-axi info <file> --full\` gives the offset of viewports that print on the same place.`,
          { votes: vote.votes, next: vote.next },
        );
      shift = vote.shift;
      basis = `found by ${vote.votes} matching segments and inserts; the next shift has ${vote.next}`;
    }
  }

  // Groups: the named ones, or one per layer drawn in either region.
  const groups = named.length
    ? named
    : [...new Set([...piecesA, ...piecesB].map((p) => p.item.layer))].map(
        (name) => ({ name, layers: new Set([name]) }),
      );
  const step = sampleStep(piecesB, tolerance);
  const stretches: Array<{
    h: string;
    insert: string | null;
    layer: string;
    group: string;
    length: number;
    from: P3;
    to: P3;
  }> = [];
  const groupRows = groups.map((g) => {
    const inA = piecesA.filter((p) => g.layers.has(p.item.layer));
    const inB = piecesB.filter((p) => g.layers.has(p.item.layer));
    const near = inA.length ? new Near(inA, boxA, tolerance) : undefined;
    let shared = 0;
    let lengthB = 0;
    for (const piece of inB) {
      const c = coverPiece(piece, boxB, shift, near, step, tolerance);
      shared += c.shared;
      lengthB += piece.length;
      for (const s of c.stretches as Stretch[])
        stretches.push({
          h: piece.item.e.h,
          insert: piece.item.insert,
          layer: piece.item.layer,
          group: g.name,
          length: metres(s.length * factor),
          from: s.from,
          to: s.to,
        });
    }
    const lengthA = inA.reduce((s, p: Piece) => s + p.length, 0);
    const sharedM = metres(Math.min(shared, lengthB) * factor);
    const lengthBM = metres(lengthB * factor);
    return {
      group: g.name,
      length_a: metres(lengthA * factor),
      length_b: lengthBM,
      shared: sharedM,
      b_only: metres(lengthBM - sharedM),
    };
  });
  groupRows.sort(
    (a, b) =>
      b.length_b - a.length_b ||
      b.length_a - a.length_a ||
      a.group.localeCompare(b.group),
  );

  // Inserts: each insert of A matches at most one of B.
  const blockNames = [
    ...new Set([...insertsA, ...insertsB].map((i) => i.name)),
  ];
  const onlyB: Insert[] = [];
  const blockRows = blockNames.map((block) => {
    const a = insertsA.filter((i) => i.name === block);
    const b = insertsB.filter((i) => i.name === block);
    const used = new Set<Insert>();
    let shared = 0;
    for (const ib of b) {
      const x = ib.at[0] - shift[0];
      const y = ib.at[1] - shift[1];
      const match = a.find(
        (ia) =>
          !used.has(ia) &&
          Math.hypot(ia.at[0] - x, ia.at[1] - y) <= insertTolerance,
      );
      if (match) {
        used.add(match);
        shared++;
      } else onlyB.push(ib);
    }
    return {
      block,
      inserts_a: a.length,
      inserts_b: b.length,
      shared,
      b_only: b.length - shared,
    };
  });
  blockRows.sort(
    (a, b) =>
      b.b_only - a.b_only ||
      b.inserts_b - a.inserts_b ||
      a.block.localeCompare(b.block),
  );

  const sharedLength = groupRows.reduce((s, r) => s + r.shared, 0);
  const sharedInserts = blockRows.reduce((s, r) => s + r.shared, 0);
  if (sharedLength <= 0 && sharedInserts === 0)
    throw new AxiError(
      'no_overlap',
      basis === 'given'
        ? 'At that shift nothing of view B lies on view A. Check --shift, or leave it out to find the shift.'
        : 'At the shift found nothing of view B lies on view A. Check both regions, or give --shift dx,dy.',
    );

  const bOnlyLength = metres(groupRows.reduce((s, r) => s + r.b_only, 0));
  const head: Row = {
    summary: `${bOnlyLength} m and ${onlyB.length} insert${onlyB.length === 1 ? '' : 's'} of view B are not in view A`,
    shift: pointText(shift),
    ...(marks.length
      ? {
          marks: `${marks.length} crossing pairs left out of the two views. Check --save for handles or use --keep-marks`,
        }
      : {}),
    shift_basis: basis,
    tolerance: `${round(tolerance, 6)} drawing units for lines, ${round(insertTolerance, 6)} for inserts`,
    lengths: `metres, from ${units.name} (${units.basis === 'file' ? 'stated by the file' : 'given'})`,
    ...(unnamed && holdsArrays(d)
      ? {
          unnamed: `${unnamed} insert${unnamed === 1 ? ' of an unnamed block that holds' : 's of unnamed blocks that hold'} inserts (such as an associative array) not compared; \`cad-axi query <file> --count\` counts what they hold`,
        }
      : {}),
    ...([...insertsA, ...insertsB].some((i) => families.get(i.block)?.view)
      ? {
          blocks_by:
            'family: block names that end in -<element id>-<view> are grouped without the id and the view',
        }
      : {}),
  };
  const saved = save(input.io, str(input.values, 'save'), {
    shift,
    shift_basis: basis,
    groups: groupRows,
    ...(marks.length ? { marks } : {}),
    blocks: blockRows,
    b_only: stretches,
    b_only_inserts: onlyB.map((i) => ({
      h: i.e.h,
      block: i.block,
      family: i.name === i.block ? undefined : i.name,
      layer: i.e.layer,
      at: i.at,
      column: i.column,
      row: i.row,
    })),
  });
  if (saved) head.saved = saved;
  const help = [
    'Count view A whole, then add only the b_only length and inserts of view B; never add the two views',
    ...(saved
      ? []
      : [
          'Run `cad-axi overlap <file> --region <A> --region <B> --save b-only.json` for the B-only pieces with their handles',
        ]),
  ];
  const groupColumns = ['group', 'length_a', 'length_b', 'shared', 'b_only'];
  const blockColumns = ['block', 'inserts_a', 'inserts_b', 'shared', 'b_only'];
  const groupsShown = full ? groupRows : groupRows.slice(0, limit);
  const blocksShown = full ? blockRows : blockRows.slice(0, limit);
  return bounded(
    {
      total: groupsShown.length + blocksShown.length,
      narrower: '--layer, --group or --limit',
      build: (shown, fieldLimit) => {
        const g = groupsShown.slice(0, shown);
        const b = blocksShown.slice(0, Math.max(0, shown - g.length));
        const doc = compact(head, fieldLimit) as Row;
        const left = [
          groupRows.length > g.length
            ? `${g.length} of ${groupRows.length} groups`
            : '',
          blockRows.length > b.length
            ? `${b.length} of ${blockRows.length} blocks`
            : '',
        ].filter(Boolean);
        if (left.length)
          doc.shown = `${left.join(', ')}; use --limit, --full or --save`;
        doc.groups = g.map((r) => tableRow(r, groupColumns, fieldLimit));
        doc.blocks = b.map((r) => tableRow(r, blockColumns, fieldLimit));
        return render(doc, help);
      },
    },
    full,
  );
}
