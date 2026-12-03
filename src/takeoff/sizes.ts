// Pipe sizes from the labels written beside runs (design §8.4): "Ø160-1%",
// "F-Ø3"", "DN100". The size patterns come from drawing-axi. In a CAD file
// the reach is a multiple of the label's text height, which tracks the
// plotted size without knowing the plot scale.
//
// - A label with a leader line sizes the run at the leader's far end.
// - Otherwise a label sizes the one run that fits it best: near it, along it.
// - Lines that belong to labels (leaders, underlines and frames) never
//   compete for a label.
// - A label with a system code sizes only runs of the group with that code.
// - A label that fits runs of two groups about equally sizes neither.
// - An unlabelled run stays unsized. No size is ever guessed.

import type { P3 } from '../model/drawing.ts';
import {
  type Box,
  directionNear,
  distanceTo,
  nearestOn,
  type Prim,
  primPoints,
} from '../model/geometry.ts';
import { textWidth } from '../model/lines.ts';
import type { Run } from './runs.ts';
import { indexRuns } from './size-index.ts';

const METRIC = /Ø\s*(\d{1,4}(?:\.\d+)?)(?!\s*["\d.])/;
const INCH = /(?:Ø\s*)?(\d{1,2}(?:\.\d+)?(?:\s*\d\/\d)?|\d\/\d)\s*"/;
const DN = /\bDN\s*(\d{2,4})\b/i;
const PREFIX = /^[A-Za-z][A-Za-z0-9.]{0,5}\s*-/;

/** The letters before the first digit, dots left out: "C.W.2-" is CW. */
export function codeOf(text: string): string | null {
  const head = /^[^0-9]*/.exec(text)?.[0] ?? '';
  const letters = head.replace(/[^A-Za-z]/g, '').toUpperCase();
  return letters || null;
}

/** The pipe size a label states, normalised: Ø110, 3", DN100; or null. */
export function sizeOf(text: string): string | null {
  const t = text.trim();
  const dn = DN.exec(t);
  if (dn) return `DN${dn[1]}`;
  const inch = INCH.exec(t);
  const metric = METRIC.exec(t);
  if (inch && (!metric || inch.index <= metric.index))
    return `${(inch[1] as string).replace(/\s+/g, ' ')}"`;
  if (metric) return `Ø${metric[1]}`;
  return null;
}

export interface SizeLabel {
  size: string;
  text: string;
  code: string | null;
  /** The middle of the label, world coordinates. */
  x: number;
  y: number;
  height: number;
  /** Direction of the text, radians. */
  rotation: number;
  /** Where the label starts and how far it runs along its direction. */
  at: P3;
  width: number;
  layer: string | null;
  /** The handle of the space's insert it lies in, or null. */
  insert: string | null;
  /** The handle of the first text. */
  h: string;
  /** The handles of every text the label was joined from. */
  parts: string[];
}

export interface LabelInput {
  text: string;
  /** MTEXT and attributes are placed by their corner; TEXT by its baseline start. */
  at: P3;
  height: number;
  rotation: number;
  /** One text's handle; a joined line gives `handles` instead. */
  h?: string;
  handles?: readonly string[];
  /** The estimated width of a joined line; one text's is estimated here. */
  width?: number;
  layer?: string;
  insert?: string | null;
}

export function sizeLabels(texts: readonly LabelInput[]): SizeLabel[] {
  const out: SizeLabel[] = [];
  for (const t of texts) {
    // One label that lists several sizes is a legend line, not a pipe's size.
    if ((t.text.match(/Ø/g)?.length ?? 0) > 1) continue;
    const size = sizeOf(t.text);
    if (!size || !(t.height > 0)) continue;
    const prefix = PREFIX.exec(t.text.trim());
    // The middle of a one-line label: half its estimated width along the
    // text, half its height across it.
    const width = t.width ?? textWidth(t.text, t.height);
    const cx =
      t.at[0] +
      Math.cos(t.rotation) * (width / 2) -
      Math.sin(t.rotation) * (t.height / 2);
    const cy =
      t.at[1] +
      Math.sin(t.rotation) * (width / 2) +
      Math.cos(t.rotation) * (t.height / 2);
    const parts = t.handles ? [...t.handles] : t.h ? [t.h] : [];
    out.push({
      size,
      text: t.text.trim(),
      code: prefix ? codeOf(prefix[0]) : null,
      x: cx,
      y: cy,
      height: t.height,
      rotation: t.rotation,
      at: t.at,
      width,
      layer: t.layer ?? null,
      insert: t.insert ?? null,
      h: parts[0] ?? '',
      parts,
    });
  }
  return out;
}

export interface SizedRun extends Run {
  size: string | null;
  /** `leader` when every label that sized the run reached it by a leader line. */
  basis: 'label' | 'leader' | 'conflict' | 'none';
  labels: string[];
  /** The handles of the texts those labels were joined from. */
  parts: string[];
}

export interface Placement {
  /** Labels that sized a run. */
  placed: number;
  /** Of those, the labels that reached their run by a leader line. */
  byLeader: number;
  /** The runs each placed label sized, by index: one pipe, perhaps drawn several ways. */
  onRun: number[][];
  /** Labels near runs of two groups, which sized neither. */
  shared: SizeLabel[];
  /** Labels with no run within reach. */
  missed: SizeLabel[];
}

/** A leader tip this close to a run, in text heights, lies on it. */
const ON = 0.05;

/** A primitive of a run near a point, and how near. */
interface Near {
  distance: number;
  prim: Prim;
}

/** A LEADER entity: its vertices in world coordinates, arrow end last. */
export interface Leader {
  layer: string;
  /** The handle of the space's insert it lies in, or null. */
  insert: string | null;
  pts: P3[];
}

export interface SizeOptions {
  /** LEADER entities; lines and polylines come from the runs themselves. */
  leaders?: readonly Leader[];
}

/**
 * Whether lines on `layer` can belong to a label on `labelLayer`: the same
 * layer, or one whose name contains the label layer's name, such as a
 * leader layer named after its tag layer.
 */
export function onLabelLayer(
  labelLayer: string | null,
  layer: string,
): boolean {
  // A centre-line layer is a pipe layer, whatever its name contains.
  if (labelLayer === null || centreLineOf(labelLayer, layer)) return false;
  return (
    layer === labelLayer ||
    (labelLayer.length >= 3 && layer.includes(labelLayer))
  );
}

/** A layer name's centre-line ending: `X-CNTR`, `X-CL` or `X-AXIS` of `X`. */
const CENTRE =
  /[-_ ](?:CNTR|CNTL|CENTER|CENTRE|CENTERLINE|CENTRELINE|CL|AXIS)$/i;

/** Whether one layer is the centre line of the other, by its name. */
export function centreLineOf(a: string, b: string): boolean {
  return (
    a !== b && (a.replace(CENTRE, '') === b || b.replace(CENTRE, '') === a)
  );
}

/** How well a direction matches a label's: 0 along it, 1 across it. */
function across(direction: number, rotation: number): number {
  const d = Math.abs(Math.sin(direction - rotation));
  return d;
}

/**
 * Distance in XY from a point to a label's box. The box runs along the
 * label for its width and one text height to either side of where it is
 * placed, since MTEXT is placed by its top corner and TEXT by its baseline.
 */
function boxDistance(label: SizeLabel, p: P3): number {
  const c = Math.cos(label.rotation);
  const s = Math.sin(label.rotation);
  const dx = p[0] - label.at[0];
  const dy = p[1] - label.at[1];
  const u = dx * c + dy * s;
  const v = -dx * s + dy * c;
  const du = u < 0 ? -u : u > label.width ? u - label.width : 0;
  const h = label.height;
  const dv = v < -h ? -h - v : v > h ? v - h : 0;
  return Math.hypot(du, dv);
}

/** The label's box grown by one text height, as an XY bounding box. */
function boxAround(label: SizeLabel): Box {
  const c = Math.cos(label.rotation);
  const s = Math.sin(label.rotation);
  const h = label.height;
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const u of [-h, label.width + h])
    for (const v of [-2 * h, 2 * h]) {
      const x = label.at[0] + u * c - v * s;
      const y = label.at[1] + u * s + v * c;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  return { x0, y0, x1, y1 };
}

export function sizeRuns(
  runs: readonly Run[],
  labels: readonly SizeLabel[],
  reach: number,
  options: SizeOptions = {},
): { runs: SizedRun[]; placement: Placement } {
  const votes = new Map<
    number,
    Map<string, Array<{ label: SizeLabel; leader: boolean }>>
  >();
  const placement: Placement = {
    placed: 0,
    byLeader: 0,
    onRun: [],
    shared: [],
    missed: [],
  };
  const groupCodes = new Map<string, string>();
  for (const r of runs) {
    const code = codeOf(r.group.replace(/[^A-Za-z]/g, '')) ?? '';
    groupCodes.set(r.group, code);
  }
  const coded = new Set([...groupCodes.values()]);
  const nearby = labels.length && runs.length ? indexRuns(runs) : undefined;
  const leaders = options.leaders ?? [];

  /** Every piece of the run lies on a layer of the label. */
  const onLayer = (run: Run, label: SizeLabel) =>
    run.pieces.every((p) => onLabelLayer(label.layer, p.item.layer));
  // A label sizes only runs drawn where it is: in the space itself, or in
  // the same block insert. Lines inside other inserts, such as symbols or a
  // drawing bound into this one, neither take a label nor compete for it.
  const inserts = runs.map(
    (run) => new Set(run.pieces.map((p) => p.item.insert)),
  );
  const fits = (run: number, label: SizeLabel) =>
    (inserts[run] as Set<string | null>).has(label.insert) &&
    (!label.code || groupCodes.get((runs[run] as Run).group) === label.code);

  /** The runs a leader's far end lies on or within one text height of. */
  const atFarEnd = (label: SizeLabel, far: P3): Array<[number, Near]> => {
    const h = label.height;
    const found = new Map<number, Near>();
    nearby?.(
      { x0: far[0] - h, x1: far[0] + h, y0: far[1] - h, y1: far[1] + h },
      ({ run, prim }) => {
        // Other lines on the label's layer are other leaders and frames.
        if (!fits(run, label) || onLayer(runs[run] as Run, label)) return;
        const distance = distanceTo(prim, far[0], far[1]);
        if (!(distance <= h)) return;
        const prev = found.get(run);
        if (!prev || distance < prev.distance)
          found.set(run, { distance, prim });
      },
    );
    return [...found];
  };

  /**
   * Whether two runs lie on a layer and its centre-line layer: the two edges
   * and the centre line of one pipe are drawn that way. They never compete.
   */
  const twins = (a: number, b: number): boolean => {
    const layers = (run: number) =>
      new Set((runs[run] as Run).pieces.map((p) => p.item.layer));
    const other = [...layers(b)];
    return [...layers(a)].some((x) => other.some((y) => centreLineOf(x, y)));
  };

  /**
   * Of the runs near a point, those that draw the same pipe as `best` on its
   * twin layer: beside it within one text height, running the same way.
   */
  const samePipe = (
    best: [number, Near],
    others: ReadonlyArray<[number, Near]>,
    x: number,
    y: number,
    h: number,
  ): number[] => {
    const on = nearestOn(best[1].prim, x, y);
    return others
      .filter(([run, near]) => {
        if (!twins(best[0], run)) return false;
        const there = nearestOn(near.prim, on.at[0], on.at[1]);
        const turn = Math.abs(Math.sin(there.direction - on.direction));
        return there.distance <= h && turn <= 0.1;
      })
      .map(([run]) => run);
  };

  // Lines that belong to labels rather than to pipes: leaders, and the
  // underlines and frames drawn within a label's box. None competes for a
  // label by reach.
  const furniture = new Set<number>();

  /**
   * The far ends of a label's leader lines: a line, polyline or LEADER on
   * the label's layer with one end at the label's box and the other on a
   * run. Only the far end counts, never where the leader crosses other runs
   * on its way.
   */
  const leaderEnds = (label: SizeLabel): P3[] => {
    const h = label.height;
    const ends: P3[] = [];
    const farFrom = (a: P3, b: P3): P3 | null => {
      const da = boxDistance(label, a);
      const db = boxDistance(label, b);
      return da <= h && db > h ? b : db <= h && da > h ? a : null;
    };
    const seen = new Set<number>();
    nearby?.(boxAround(label), ({ run }) => {
      if (seen.has(run)) return;
      seen.add(run);
      const r = runs[run] as Run;
      if (
        !onLayer(r, label) ||
        !(inserts[run] as Set<string | null>).has(label.insert)
      )
        return;
      const far = r.ends ? farFrom(r.ends[0], r.ends[1]) : null;
      if (far && atFarEnd(label, far).length) {
        ends.push(far);
        furniture.add(run);
      } else if (
        r.pieces.every((p) =>
          p.prims.every((prim) =>
            primPoints(prim, 8).every((pt) => boxDistance(label, pt) <= h),
          ),
        )
      )
        furniture.add(run);
    });
    for (const l of leaders) {
      if (!onLabelLayer(label.layer, l.layer) || l.insert !== label.insert)
        continue;
      const first = l.pts[0];
      const last = l.pts.at(-1);
      if (!first || !last || l.pts.length < 2) continue;
      const far = farFrom(first, last);
      if (far && atFarEnd(label, far).length) ends.push(far);
    }
    return ends;
  };

  /**
   * The runs a label reaches through its leaders. A leader whose far end
   * touches runs of two groups sizes neither.
   */
  const throughLeader = (
    label: SizeLabel,
    ends: readonly P3[],
  ): { runs: number[] } | 'shared' | null => {
    const h = label.height;
    const hit = new Set<number>();
    const groups = new Set<string>();
    for (const far of ends) {
      const found = atFarEnd(label, far);
      // A leader points at what its tip lies on; failing that, what is near.
      const touched = found.filter(([, near]) => near.distance <= h * ON);
      const aimed = touched.length ? touched : found;
      // The nearest run; of several under the tip, the longest.
      const best = [...aimed].sort(
        (a, b) =>
          (touched.length ? 0 : a[1].distance - b[1].distance) ||
          (runs[b[0]] as Run).length - (runs[a[0]] as Run).length ||
          a[0] - b[0],
      )[0];
      if (!best) continue;
      const group = (runs[best[0]] as Run).group;
      const rival = aimed.some(
        ([run]) => (runs[run] as Run).group !== group && !twins(best[0], run),
      );
      if (rival) return 'shared';
      groups.add(group);
      for (const run of [best[0], ...samePipe(best, found, far[0], far[1], h)])
        hit.add(run);
    }
    // Leaders of one label that reach two groups size neither.
    if (groups.size > 1) return 'shared';
    return hit.size ? { runs: [...hit].sort((a, b) => a - b) } : null;
  };

  /** The label sizes these runs: one pipe, perhaps drawn several ways. */
  const vote = (on: number[], label: SizeLabel, leader: boolean) => {
    for (const run of on) {
      const v =
        votes.get(run) ??
        new Map<string, Array<{ label: SizeLabel; leader: boolean }>>();
      const list = v.get(label.size) ?? [];
      list.push({ label, leader });
      v.set(label.size, list);
      votes.set(run, v);
    }
    placement.placed++;
    if (leader) placement.byLeader++;
    placement.onRun.push(on);
  };

  // Every label's leaders are found before any label is placed by reach.
  const ends = labels.map(leaderEnds);
  for (const [i, label] of labels.entries()) {
    if (label.code && !coded.has(label.code)) {
      placement.missed.push(label);
      continue;
    }
    const led = throughLeader(label, ends[i] as P3[]);
    if (led === 'shared') {
      placement.shared.push(label);
      continue;
    }
    if (led) {
      vote(led.runs, label, true);
      continue;
    }
    const limit = reach * label.height;
    const candidates: Array<{ run: number; score: number; near: Near }> = [];
    const nearest = new Map<
      number,
      { distance: number; order: number; prim: Prim }
    >();
    nearby?.(
      {
        x0: label.x - limit,
        x1: label.x + limit,
        y0: label.y - limit,
        y1: label.y + limit,
      },
      ({ run, order, prim }) => {
        if (!fits(run, label)) return;
        const distance = distanceTo(prim, label.x, label.y);
        if (!(distance <= limit)) return;
        const prev = nearest.get(run);
        if (
          !prev ||
          distance < prev.distance ||
          (distance === prev.distance && order < prev.order)
        )
          nearest.set(run, { distance, order, prim });
      },
    );
    for (const [run, { distance, prim }] of nearest) {
      if (furniture.has(run)) continue;
      const along = across(
        directionNear(prim, label.x, label.y),
        label.rotation,
      );
      // A run written along the label fits it best; one across it only when close.
      if (along > 0.5 && distance > label.height) continue;
      candidates.push({
        run,
        score: distance * (1 + along * 2),
        near: { distance, prim },
      });
    }
    if (!candidates.length) {
      placement.missed.push(label);
      continue;
    }
    candidates.sort((a, b) => a.score - b.score || a.run - b.run);
    const first = candidates[0] as (typeof candidates)[number];
    const group = (runs[first.run] as Run).group;
    const rival = candidates.find(
      (c) => (runs[c.run] as Run).group !== group && !twins(first.run, c.run),
    );
    if (rival && rival.score <= first.score * 1.25 + 1e-9) {
      placement.shared.push(label);
      continue;
    }
    const same = samePipe(
      [first.run, first.near],
      candidates.map((c) => [c.run, c.near] as [number, Near]),
      label.x,
      label.y,
      label.height,
    );
    vote([first.run, ...same], label, false);
  }
  const sized: SizedRun[] = runs.map((run, i) => {
    const v = votes.get(i);
    if (!v) return { ...run, size: null, basis: 'none', labels: [], parts: [] };
    const ranked = [...v.entries()].sort((a, b) => b[1].length - a[1].length);
    const top = ranked[0] as [
      string,
      Array<{ label: SizeLabel; leader: boolean }>,
    ];
    const next = ranked[1];
    if (next && next[1].length === top[1].length) {
      const all = ranked.flatMap((r) => r[1]);
      return {
        ...run,
        size: null,
        basis: 'conflict',
        labels: all.map((l) => l.label.text),
        parts: all.flatMap((l) => l.label.parts),
      };
    }
    return {
      ...run,
      size: top[0],
      basis: top[1].every((l) => l.leader) ? 'leader' : 'label',
      labels: top[1].map((l) => l.label.text),
      parts: top[1].flatMap((l) => l.label.parts),
    };
  });
  return { runs: sized, placement };
}
