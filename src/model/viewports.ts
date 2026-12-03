// What each layout viewport shows: its scale, the model box it shows, and
// which viewports print on the same place of a sheet. A sheet exported from
// a building model often holds every view side by side in model space, and
// two plans of one floor can print on the same spot.

import type { Drawing, Entity, P2 } from './drawing.ts';
import { layoutOf } from './drawing.ts';
import type { Box } from './geometry.ts';

/** Paper drawing units per model drawing unit, from the viewport's heights. */
export function viewportScale(e: Entity): number | undefined {
  if (!(e.ht && e.ht > 0 && e.view_height && e.view_height > 0)) return;
  const ratio = e.ht / e.view_height;
  return Number.isFinite(ratio) && ratio > 0 ? ratio : undefined;
}

export interface ViewportView {
  e: Entity;
  /** The layout name, or the owner's name when no layout lists it. */
  layout: string;
  /** The layout's own paper view: it shows the sheet, not the model. */
  paperView: boolean;
  /** Paper per model, as `viewportScale`. */
  ratio?: number;
  /** "1:100", or "2:1" for an enlarged view. */
  scale?: string;
  /** The viewport's rectangle on the sheet. */
  paper?: Box;
  /** The model point at the viewport's centre. */
  centre?: P2;
  /** The model box the viewport shows. */
  viewBox?: Box;
  /** Why the model box is not given. */
  reason?: string;
}

/** A pair of viewports whose sheet rectangles mostly coincide. */
export interface OverlaidPair {
  a: ViewportView;
  b: ViewportView;
  layout: string;
  /** Shared sheet area over the larger rectangle's area. */
  overlap: number;
  /** Model point of B minus model point of A at the same sheet point, for views at one scale. */
  offset?: P2;
}

/** A view's height may differ from its paper height by this share and still be 1:1. */
const ONE_TO_ONE = 0.01;
/**
 * Viewports print on the same place when they share this much of the larger
 * one's area: a small detail inset in a large plan does not.
 */
export const OVERLAID = 0.5;

const significant = (n: number) => Number(n.toPrecision(6));

export function scaleText(ratio: number): string {
  return ratio <= 1 ? `1:${significant(1 / ratio)}` : `${significant(ratio)}:1`;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** A box as `--region` takes it: x0,y0,x1,y1. */
export const boxText = (b: Box): string =>
  `${r2(b.x0)},${r2(b.y0)},${r2(b.x1)},${r2(b.y1)}`;

export const pointText = (p: readonly number[]): string =>
  `${r2(p[0] ?? 0)},${r2(p[1] ?? 0)}`;

function paperBox(e: Entity): Box | undefined {
  const [x, y] = e.c ?? [];
  if (x === undefined || y === undefined || !(e.w && e.w > 0 && e.ht)) return;
  return {
    x0: x - e.w / 2,
    y0: y - e.ht / 2,
    x1: x + e.w / 2,
    y1: y + e.ht / 2,
  };
}

/** The model point at the view's centre: the target moved by the view centre. */
function viewCentre(e: Entity): P2 | undefined {
  if (!e.view) return;
  const [tx, ty] = e.target ?? [0, 0, 0];
  return [e.view[0] + tx, e.view[1] + ty];
}

const isPlan = (e: Entity) =>
  !e.view_dir ||
  (Math.abs(e.view_dir[0]) < 1e-9 &&
    Math.abs(e.view_dir[1]) < 1e-9 &&
    e.view_dir[2] > 0);

const inside = (b: Box, p: P2) =>
  p[0] >= b.x0 && p[0] <= b.x1 && p[1] >= b.y0 && p[1] <= b.y1;

const oneToOne = (ratio: number | undefined) =>
  ratio !== undefined && Math.abs(ratio - 1) <= ONE_TO_ONE;

/**
 * The layout's paper view shows the sheet itself: its view centre is its own
 * centre on the sheet, or it is 1:1 with its view centre on its own
 * rectangle. AutoCAD numbers it 1, but exports from building models need
 * not, so id 1 is the paper view only when no viewport fits and it is 1:1.
 */
function paperViewOf(list: Entity[]): Entity | undefined {
  const fits = list.filter((e) => {
    const box = paperBox(e);
    const centre = viewCentre(e);
    if (!box || !centre) return false;
    const [cx, cy] = e.c ?? [];
    const centred =
      Math.abs(centre[0] - (cx ?? Number.NaN)) <=
        ONE_TO_ONE * (box.x1 - box.x0) &&
      Math.abs(centre[1] - (cy ?? Number.NaN)) <=
        ONE_TO_ONE * (box.y1 - box.y0);
    return centred || (oneToOne(viewportScale(e)) && inside(box, centre));
  });
  if (fits.length)
    return (
      fits.find((e) => e.id === 1) ??
      fits.sort(
        (a, b) => (b.w ?? 0) * (b.ht ?? 0) - (a.w ?? 0) * (a.ht ?? 0),
      )[0]
    );
  return list.find((e) => e.id === 1 && oneToOne(viewportScale(e)));
}

/** Every viewport of every layout, in drawing order, with what it shows. */
export function viewportsOf(d: Drawing): ViewportView[] {
  const byOwner = new Map<string, Entity[]>();
  for (const e of d.entities) {
    if (e.kind !== 'VIEWPORT') continue;
    const list = byOwner.get(e.owner);
    if (list) list.push(e);
    else byOwner.set(e.owner, [e]);
  }
  const paperViews = new Set<Entity>();
  for (const list of byOwner.values()) {
    const p = paperViewOf(list);
    if (p) paperViews.add(p);
  }
  const out: ViewportView[] = [];
  for (const [owner, list] of byOwner)
    for (const e of list) {
      const layout = layoutOf(d, owner) ?? owner;
      const paper = paperBox(e);
      if (paperViews.has(e)) {
        out.push({ e, layout, paperView: true, ...(paper ? { paper } : {}) });
        continue;
      }
      const ratio = viewportScale(e);
      const view: ViewportView = {
        e,
        layout,
        paperView: false,
        ...(paper ? { paper } : {}),
        ...(ratio === undefined ? {} : { ratio, scale: scaleText(ratio) }),
      };
      const centre = viewCentre(e);
      if (ratio === undefined || !paper || !centre)
        view.reason = 'the viewport does not state its size or view';
      else if (e.twist) view.reason = 'the view is twisted';
      else if (!isPlan(e)) view.reason = 'the view is not a plan view';
      else {
        const halfW = (paper.x1 - paper.x0) / ratio / 2;
        const halfH = (paper.y1 - paper.y0) / ratio / 2;
        view.centre = centre;
        view.viewBox = {
          x0: centre[0] - halfW,
          y0: centre[1] - halfH,
          x1: centre[0] + halfW,
          y1: centre[1] + halfH,
        };
      }
      out.push(view);
    }
  return out;
}

/** The model point a model view shows at a sheet point. */
export function toModel(v: ViewportView, p: P2): P2 | undefined {
  if (!v.centre || !v.paper || !v.ratio) return;
  const cx = (v.paper.x0 + v.paper.x1) / 2;
  const cy = (v.paper.y0 + v.paper.y1) / 2;
  return [
    v.centre[0] + (p[0] - cx) / v.ratio,
    v.centre[1] + (p[1] - cy) / v.ratio,
  ];
}

/** Model viewports of one layout whose sheet rectangles mostly coincide. */
export function overlaidPairs(views: readonly ViewportView[]): OverlaidPair[] {
  const model = views.filter((v) => !v.paperView && v.paper);
  const out: OverlaidPair[] = [];
  for (let i = 0; i < model.length; i++)
    for (let j = i + 1; j < model.length; j++) {
      const a = model[i] as ViewportView;
      const b = model[j] as ViewportView;
      if (a.e.owner !== b.e.owner) continue;
      const pa = a.paper as Box;
      const pb = b.paper as Box;
      const w = Math.min(pa.x1, pb.x1) - Math.max(pa.x0, pb.x0);
      const h = Math.min(pa.y1, pb.y1) - Math.max(pa.y0, pb.y0);
      if (!(w > 0 && h > 0)) continue;
      const larger = Math.max(
        (pa.x1 - pa.x0) * (pa.y1 - pa.y0),
        (pb.x1 - pb.x0) * (pb.y1 - pb.y0),
      );
      const overlap = (w * h) / larger;
      if (overlap < OVERLAID) continue;
      const pair: OverlaidPair = { a, b, layout: a.layout, overlap };
      const sameScale =
        a.ratio !== undefined &&
        b.ratio !== undefined &&
        Math.abs(a.ratio / b.ratio - 1) <= ONE_TO_ONE;
      const at: P2 = [
        (Math.max(pa.x0, pb.x0) + Math.min(pa.x1, pb.x1)) / 2,
        (Math.max(pa.y0, pb.y0) + Math.min(pa.y1, pb.y1)) / 2,
      ];
      const ma = toModel(a, at);
      const mb = toModel(b, at);
      if (sameScale && ma && mb) pair.offset = [mb[0] - ma[0], mb[1] - ma[1]];
      out.push(pair);
    }
  return out;
}
