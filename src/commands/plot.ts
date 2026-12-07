// `plot` and `layouts`: a layout drawn as its plot draws it, and what each
// layout's viewports show. A plot draws the layout's paper space, then each
// viewport's model view, cut to the viewport and scaled by it, without the
// layers frozen in that viewport, the layers that do not plot, and the
// layers that are off or frozen. Colours and lineweights go through the
// colour-dependent plot style table the layout names when the drawing's
// folder holds it; otherwise the plot says it used screen colours. It never
// picks a table the layout does not name.

import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { CommandInput } from '../cli/table.ts';
import { AxiError, usage } from '../errors.ts';
import {
  type Drawing,
  type LayoutInfo,
  type P2,
  type P3,
  spaceBlocks,
} from '../model/drawing.ts';
import { type Box, inBox } from '../model/geometry.ts';
import { collectTexts } from '../model/texts.ts';
import { boxText, type ViewportView, viewportsOf } from '../model/viewports.ts';
import { layerMap, walk } from '../model/world.ts';
import { countLine, listOutput, plural, type Row } from '../output/views.ts';
import {
  type Ink,
  type InkText,
  type Page,
  type PlotStyleTable,
  paperUnits,
  plotPdf,
  plotSvg,
  plotted,
  readCtb,
} from '../picture/plot.ts';
import { outlinesOf } from '../picture/shapes.ts';
import { clipShape, textIn } from '../picture/svg.ts';
import { load, positiveInt, regionOf, resolvePath, str } from './common.ts';

const MAX_POINTS = 2_000_000;
/** A plot style table larger than this is not one. */
const MAX_TABLE_BYTES = 1024 * 1024;

const isModel = (l: LayoutInfo) =>
  l.block.toLowerCase() === '*model_space' || l.name.toLowerCase() === 'model';

/** The paper layouts, in tab order. */
export function paperLayouts(d: Drawing): LayoutInfo[] {
  return d.header.layouts
    .filter((l) => !isModel(l))
    .sort((a, b) => a.tab - b.tab);
}

const NO_LAYOUTS =
  'The drawing has no paper layouts: only model space. Draw model space with `cad-axi render`.';

function pickLayout(d: Drawing, wanted: string): LayoutInfo {
  const layouts = paperLayouts(d);
  if (wanted.trim().toLowerCase() === 'model')
    throw usage(
      'Model is model space, not a paper layout. Draw it with `cad-axi render`, or name a layout: run `cad-axi layouts <file>`.',
    );
  if (!layouts.length) throw new AxiError('not_found', NO_LAYOUTS);
  const exact = layouts.find((l) => l.name === wanted);
  if (exact) return exact;
  const loose = layouts.filter(
    (l) => l.name.toLowerCase() === wanted.trim().toLowerCase(),
  );
  if (loose.length === 1) return loose[0] as LayoutInfo;
  throw new AxiError(
    'not_found',
    `The drawing has no layout by that name. Layouts: ${layouts
      .slice(0, 20)
      .map((l) => l.name)
      .join(', ')}${layouts.length > 20 ? ', …' : ''}.`,
  );
}

/** The model viewports of a layout, the paper view left out. */
const modelViews = (views: readonly ViewportView[], layout: LayoutInfo) =>
  views.filter((v) => v.e.owner === layout.block && !v.paperView);

/** Why a viewport cannot be plotted, or null. */
function cannotPlot(v: ViewportView): string | null {
  if (v.e.off) return null;
  if (v.e.clip_shape)
    return 'it is clipped to an outline, and this tool clips to rectangles only';
  if (v.e.perspective) return 'it is a perspective view';
  return v.reason ?? null;
}

function viewportState(v: ViewportView): string | null {
  if (v.e.off) return 'off: not plotted';
  const why = cannotPlot(v);
  return why ? `cannot be plotted: ${why}` : null;
}

interface Styles {
  table: PlotStyleTable | null;
  /** What the colours are, for the output. */
  note: string;
  /** For `layouts`: the table and whether it is found. */
  found: string | null;
}

/** A file in a folder by name, ignoring case, if it is there. */
function fileIn(folder: string, name: string): string | null {
  let entries: string[];
  try {
    entries = readdirSync(folder);
  } catch {
    return null;
  }
  const want = name.toLowerCase();
  for (const e of entries) {
    if (e.toLowerCase() !== want) continue;
    const path = join(folder, e);
    try {
      if (statSync(path).isFile()) return path;
    } catch {}
  }
  return null;
}

/**
 * The plot style table a layout names, read from the drawing's folder or
 * the folder --styles names. Never a table the layout does not name.
 */
function stylesOf(
  layout: LayoutInfo,
  drawingPath: string,
  extra: string | null,
  read: boolean,
): Styles {
  const name = layout.styles;
  if (!name)
    return {
      table: null,
      note: 'screen colours: the layout names no plot style table',
      found: null,
    };
  const where = extra
    ? "the drawing's folder or the --styles folder"
    : "the drawing's folder";
  if (!/\.ctb$/i.test(name)) {
    const kind = /\.stb$/i.test(name)
      ? 'a named plot style table, which this tool does not read'
      : 'not a colour-dependent plot style table';
    return {
      table: null,
      note: `screen colours: the layout names ${name}, ${kind}`,
      found: `${name} (${kind})`,
    };
  }
  if (layout.plot_styles === false)
    return {
      table: null,
      note: `screen colours: the layout names ${name} but plots without plot styles`,
      found: `${name} (the layout plots without it)`,
    };
  const path =
    fileIn(dirname(drawingPath), name) ?? (extra ? fileIn(extra, name) : null);
  if (!path)
    return {
      table: null,
      note: `screen colours: the layout names ${name}, which is not in ${where}`,
      found: `${name} (not in ${where})`,
    };
  const from =
    dirname(path) === dirname(drawingPath)
      ? "the drawing's folder"
      : 'the --styles folder';
  if (!read) return { table: null, note: '', found: `${name} (in ${from})` };
  let table: PlotStyleTable;
  try {
    if (statSync(path).size > MAX_TABLE_BYTES) throw new Error('too large');
    table = readCtb(readFileSync(path));
  } catch {
    throw new AxiError(
      'damaged',
      `The layout plots with ${name}, and the file of that name in ${from} cannot be read as a plot style table. Replace it with the office's table, or move it away to plot in screen colours.`,
    );
  }
  return {
    table,
    note: `plot style table ${name}, from ${from}`,
    found: `${name} (in ${from})`,
  };
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** The box round every stroke point and text insertion point, or null. */
function extents(inks: readonly Ink[], texts: readonly InkText[]): Box | null {
  const b = {
    x0: Number.POSITIVE_INFINITY,
    y0: Number.POSITIVE_INFINITY,
    x1: Number.NEGATIVE_INFINITY,
    y1: Number.NEGATIVE_INFINITY,
  };
  const see = (p: P2) => {
    if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) return;
    b.x0 = Math.min(b.x0, p[0]);
    b.y0 = Math.min(b.y0, p[1]);
    b.x1 = Math.max(b.x1, p[0]);
    b.y1 = Math.max(b.y1, p[1]);
  };
  for (const s of inks) for (const p of s.points) see(p);
  for (const t of texts) see(t.at);
  if (!Number.isFinite(b.x0)) return null;
  if (b.x1 === b.x0) b.x1 = b.x0 + 1;
  if (b.y1 === b.y0) b.y1 = b.y0 + 1;
  return b;
}

/** Layers that hold something and do not plot at all, and why. */
function notPlotted(d: Drawing): string | null {
  const out: string[] = [];
  for (const l of d.layers) {
    if (!l.entities) continue;
    const why = l.frozen
      ? 'frozen'
      : !l.on
        ? 'off'
        : l.plot === false
          ? 'does not plot'
          : null;
    if (why) out.push(`${l.name}: ${why}`);
  }
  if (!out.length) return null;
  return out.length > 30
    ? `${out.slice(0, 30).join(', ')}, and ${out.length - 30} more`
    : out.join(', ');
}

export async function plot(input: CommandInput): Promise<string> {
  const file = input.positionals[0];
  if (!file) throw usage('Missing <file>.');
  const out = str(input.values, 'out');
  if (!out)
    throw usage('--out <file.pdf|file.svg> is required: the plot to write.');
  const format = /\.pdf$/i.test(out)
    ? 'pdf'
    : /\.svg$/i.test(out)
      ? 'svg'
      : null;
  if (!format) throw usage('--out must name a .pdf or .svg file.');
  const wanted = str(input.values, 'layout');
  if (!wanted)
    throw usage(
      '--layout <name> is required: the layout to plot. Run `cad-axi layouts <file>` to list them.',
    );
  const stylesFolder = str(input.values, 'styles');
  const region = regionOf(input.values);
  const limit = positiveInt(input.values, 'max-points', MAX_POINTS, MAX_POINTS);
  const { drawing: d, path: drawingPath } = await load(input, file, true);
  const layout = pickLayout(d, wanted);
  const views = modelViews(viewportsOf(d), layout);
  for (const v of views) {
    const why = cannotPlot(v);
    if (why)
      throw new AxiError(
        'unsupported',
        `Viewport ${v.e.id ?? v.e.h} of the layout cannot be plotted: ${why}. Nothing was written.`,
      );
  }
  const styles = stylesOf(
    layout,
    drawingPath,
    stylesFolder ? resolvePath(input.io, stylesFolder) : null,
    true,
  );
  const units = paperUnits(layout.paper_units);
  const layers = layerMap(d);
  const plots = (layer: string) => layers.get(layer)?.plot !== false;
  const ink = (index: number, rgb: string | undefined, lw: number) => {
    const p = plotted(styles.table, index, rgb, lw);
    return { color: p.color, width: p.mm / units.mm };
  };

  const inks: Ink[] = [];
  const texts: InkText[] = [];
  let points = 0;
  const add = (s: Ink) => {
    for (const part of region
      ? clipShape(
          {
            points: s.points.map((p) => [p[0], p[1], 0] as P3),
            closed: s.closed,
            color: s.color,
          },
          region,
        ).map((c) => ({
          ...s,
          closed: c.closed,
          points: c.points.map((p) => [p[0], p[1]] as P2),
        }))
      : [s]) {
      points += part.points.length;
      if (points > limit)
        throw new AxiError(
          'too_large',
          `The plot would hold more than ${limit} points. Plot part of the sheet with --region x0,y0,x1,y1 in paper units.`,
          { points, limit },
        );
      inks.push(part);
    }
  };
  const addText = (t: InkText) => {
    if (!region || inBox(region, t.at[0], t.at[1])) texts.push(t);
  };

  // Viewports first, then paper space over them, as a layout plots.
  const model = spaceBlocks(d, 'model');
  const rows: Row[] = [];
  for (const v of views) {
    if (v.e.off) {
      rows.push({
        id: v.e.id ?? null,
        scale: v.scale ?? null,
        model_box: v.viewBox ? boxText(v.viewBox) : null,
        frozen: (v.e.frozen ?? []).join(', '),
        shapes: 0,
        texts: 0,
        state: viewportState(v),
      });
      continue;
    }
    const viewBox = v.viewBox as Box;
    const paper = v.paper as Box;
    const ratio = v.ratio as number;
    const centre = v.centre as P2;
    const cx = (paper.x0 + paper.x1) / 2;
    const cy = (paper.y0 + paper.y1) / 2;
    const toPaper = (p: readonly number[]): P2 => [
      cx + ((p[0] ?? 0) - centre[0]) * ratio,
      cy + ((p[1] ?? 0) - centre[1]) * ratio,
    ];
    const frozen = new Set(v.e.frozen ?? []);
    let shapes = 0;
    for (const item of walk(d, model, { dimensions: true, frozen })) {
      if (item.hidden || !plots(item.layer)) continue;
      const style = ink(item.color, item.rgb, item.lw);
      for (const o of outlinesOf(item))
        for (const part of clipShape({ ...o, color: style.color }, viewBox)) {
          shapes++;
          add({
            points: part.points.map(toPaper),
            closed: part.closed,
            color: style.color,
            width: style.width,
          });
        }
    }
    let shown = 0;
    for (const t of collectTexts(d, model, { dimensions: true, frozen })) {
      if (t.hidden || !plots(t.layer) || !textIn(t, viewBox)) continue;
      shown++;
      addText({
        at: toPaper(t.at),
        height: t.height * ratio,
        rotation: t.rotation,
        text: t.text,
        color: ink(t.color, t.rgb, -3).color,
      });
    }
    rows.push({
      id: v.e.id ?? null,
      scale: v.scale ?? null,
      model_box: boxText(viewBox),
      frozen: [...frozen].join(', '),
      shapes,
      texts: shown,
      state: null,
    });
  }

  const paperViews = new Set(
    viewportsOf(d)
      .filter((v) => v.paperView)
      .map((v) => v.e),
  );
  let paperShapes = 0;
  for (const item of walk(d, [layout.block], { dimensions: true })) {
    if (item.hidden || !plots(item.layer)) continue;
    const style = ink(item.color, item.rgb, item.lw);
    const e = item.e;
    if (e.kind === 'VIEWPORT') {
      // A viewport's frame plots on its layer; the paper view has none.
      if (paperViews.has(e) || item.depth > 0) continue;
      const [x, y] = e.c ?? [];
      if (x === undefined || y === undefined || !e.w || !e.ht) continue;
      paperShapes++;
      add({
        points: [
          [x - e.w / 2, y - e.ht / 2],
          [x + e.w / 2, y - e.ht / 2],
          [x + e.w / 2, y + e.ht / 2],
          [x - e.w / 2, y + e.ht / 2],
        ],
        closed: true,
        ...style,
      });
      continue;
    }
    for (const o of outlinesOf(item)) {
      paperShapes++;
      add({
        points: o.points.map((p) => [p[0], p[1]] as P2),
        closed: o.closed,
        ...style,
      });
    }
  }
  let paperTexts = 0;
  for (const t of collectTexts(d, [layout.block], { dimensions: true })) {
    if (t.hidden || !plots(t.layer)) continue;
    paperTexts++;
    addText({
      at: [t.at[0], t.at[1]],
      height: t.height,
      rotation: t.rotation,
      text: t.text,
      color: ink(t.color, t.rgb, -3).color,
    });
  }

  const box = region ?? extents(inks, texts);
  if (!box)
    throw new AxiError(
      'not_found',
      'The layout plots nothing: its paper space and viewports show no layer that plots.',
    );
  const page: Page = { box, mm: units.mm, unit: units.unit };
  let bytes: Buffer | string;
  let missing = 0;
  let fitted = false;
  if (format === 'pdf') {
    const pdf = plotPdf(inks, texts, page);
    bytes = pdf.bytes;
    missing = pdf.missing;
    fitted = pdf.fitted;
  } else bytes = plotSvg(inks, texts, page);
  const path = resolvePath(input.io, out);
  try {
    writeFileSync(path, bytes, {
      flag: input.values.force === true ? 'w' : 'wx',
      mode: 0o644,
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST')
      throw new AxiError(
        'exists',
        'The --out file is already there. Name a new file, or pass --force to replace a plot.',
      );
    throw new AxiError(
      'not_found',
      `The --out file cannot be written (${(error as NodeJS.ErrnoException).code ?? 'unknown error'}).`,
    );
  }
  const w = r2((box.x1 - box.x0) * units.mm);
  const h = r2((box.y1 - box.y0) * units.mm);
  const plottedViews = rows.filter((r) => r.state === null).length;
  return listOutput({
    key: 'viewports',
    summary: `${plural(plottedViews, 'viewport')} plotted on layout ${layout.name}`,
    head: {
      written: path.split(/[\\/]/).at(-1) ?? out,
      layout: layout.name,
      page: `${w} x ${h} mm, ${region ? 'the --region box' : 'the extents of what the layout plots'}${fitted ? '; made smaller to fit the largest PDF page' : ''}`,
      page_box: boxText(box),
      paper_units: units.name,
      colors: styles.note,
      paper: `${plural(paperShapes, 'shape')}, ${plural(paperTexts, 'text')}`,
      not_plotted: notPlotted(d),
      texts_missing_characters: missing
        ? `${plural(missing, 'text')} hold characters the PDF's built-in font lacks, shown as ?: plot to .svg to keep them`
        : null,
    },
    rows,
    columns: ['id', 'scale', 'model_box', 'frozen', 'shapes', 'texts', 'state'],
    help: [
      `Look at the plot with your ${format === 'pdf' ? 'PDF' : 'SVG'} viewer`,
      'Run `cad-axi layouts <file>` for every layout and what its viewports show',
      'Run `cad-axi plot <file> --layout <name> --out x.pdf --region x0,y0,x1,y1` to plot part of the sheet',
    ],
    full: input.values.full === true,
    narrower: '`cad-axi plot` with --region',
  });
}

export async function layouts(input: CommandInput): Promise<string> {
  const file = input.positionals[0];
  if (!file) throw usage('Missing <file>.');
  const { drawing: d, path } = await load(input, file, 'units');
  const list = paperLayouts(d);
  const views = viewportsOf(d);
  const stylesFolder = str(input.values, 'styles');
  const extra = stylesFolder ? resolvePath(input.io, stylesFolder) : null;
  const rows: Row[] = [];
  const heads: Row[] = [];
  for (const l of list) {
    const own = modelViews(views, l);
    heads.push({
      name: l.name,
      viewports: own.length,
      plot_styles: stylesOf(l, path, extra, false).found,
      paper_units: paperUnits(l.paper_units).name,
    });
    for (const v of own)
      rows.push({
        layout: l.name,
        id: v.e.id ?? null,
        box: v.paper ? boxText(v.paper) : null,
        scale: v.scale ?? null,
        model_box: v.viewBox ? boxText(v.viewBox) : null,
        frozen: (v.e.frozen ?? []).join(', '),
        state: viewportState(v),
      });
  }
  const limit = positiveInt(input.values, 'limit', 50);
  const full = input.values.full === true;
  const shown = full ? rows : rows.slice(0, limit);
  return listOutput({
    key: 'viewports',
    summary: list.length
      ? `${plural(list.length, 'layout')}, ${countLine(shown.length, rows.length, 'viewport')}`
      : 'The drawing has no paper layouts: only model space',
    head: { layouts: heads },
    rows: shown,
    columns: ['layout', 'id', 'box', 'scale', 'model_box', 'frozen', 'state'],
    help: list.length
      ? [
          'Run `cad-axi plot <file> --layout <name> --out sheet.pdf` to plot a layout as its plot draws it',
        ]
      : ['Run `cad-axi render <file> --out x.svg` to draw model space'],
    full,
    narrower: '`cad-axi layouts` with --limit',
  });
}
