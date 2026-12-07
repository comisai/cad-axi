// `plot` and `layouts`: a layout drawn as its plot draws it, and what each
// layout's viewports show. A plot draws each viewport's model view, cut to
// the viewport and scaled by it, then the layout's paper space over it,
// without the layers frozen in that viewport, the layers that do not plot,
// and the layers that are off or frozen. Colours and lineweights go through
// the plot style table the layout names, colour-dependent (.ctb) or named
// (.stb), when the drawing's folder holds it; otherwise the plot says it
// used screen colours. It never picks a table the layout does not name.
// Solid hatches plot filled and pattern hatches as their pattern lines;
// lines plot with their linetype's dashes; text plots in the TrueType font
// its style names when that font is found, else in the fonts the package
// carries, right-to-left text in reading order. Whatever it cannot draw as
// a CAD program would, it names in its output.

import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { CommandInput } from '../cli/table.ts';
import { AxiError, usage } from '../errors.ts';
import {
  type Drawing,
  type Header,
  type LayoutInfo,
  type P2,
  type P3,
  spaceBlocks,
} from '../model/drawing.ts';
import { type Box, ocs, then } from '../model/geometry.ts';
import { collectTexts, type TextItem } from '../model/texts.ts';
import { boxText, type ViewportView, viewportsOf } from '../model/viewports.ts';
import { layerMap, type WorldItem, walk } from '../model/world.ts';
import { countLine, listOutput, plural, type Row } from '../output/views.ts';
import { bundledFonts, type Font, readFont } from '../picture/font.ts';
import { dashOutline, patternSegments } from '../picture/pattern.ts';
import {
  type Fill,
  type Group,
  type Ink,
  layoutText,
  moveText,
  type Page,
  type PlacedText,
  type PlotStyleTable,
  plotPdf,
  plotSvg,
  plotted,
  readPlotStyles,
  textBox,
} from '../picture/plot.ts';
import { outlinesOf } from '../picture/shapes.ts';
import { clipShape, placed, textIn } from '../picture/svg.ts';
import { load, positiveInt, regionOf, resolvePath, str } from './common.ts';

const MAX_POINTS = 5_000_000;
const MAX_POINTS_CAP = 20_000_000;
/** A plot style table larger than this is not one. */
const MAX_TABLE_BYTES = 1024 * 1024;
/** Layers named in a refusal of an unknown layer name. */
const MAX_LAYERS_LISTED = 200;
/** A font file larger than this is not read. */
const MAX_FONT_BYTES = 64 * 1024 * 1024;
/** Pattern lines one hatch may draw before it is filled instead. */
const MAX_HATCH_LINES = 200_000;
/** Dashes one outline may break into before it is drawn whole. */
const MAX_DASHES = 20_000;
/** The width every line plots at when a layout plots no lineweights, in mm. */
const HAIRLINE_MM = 0.1;
/** A linetype whose pattern repeats in less than this on paper is drawn whole. */
const FINEST_DASH_MM = 0.1;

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

// --- Paper units --------------------------------------------------------

/** Millimetres per drawing unit, by INSUNITS. */
const INSUNITS_MM: Record<number, number> = {
  1: 25.4,
  2: 304.8,
  4: 1,
  5: 10,
  6: 1000,
  14: 100,
};

/**
 * Millimetres on the sheet per paper-space unit. A layout with a page set
 * up states its paper units and plot scale; one without plots its units as
 * the drawing's own units.
 */
export function sheetUnits(
  layout: LayoutInfo,
  header: Header,
): { mm: number; name: string } {
  const setUp = (layout.paper_w ?? 0) > 0 && (layout.paper_h ?? 0) > 0;
  if (setUp) {
    const unit =
      layout.paper_units === 0
        ? { mm: 25.4, name: 'inches' }
        : layout.paper_units === 2
          ? { mm: 25.4 / 96, name: 'pixels' }
          : { mm: 1, name: 'millimetres' };
    const num = layout.scale_num ?? 1;
    const den = layout.scale_den ?? 1;
    const scale = num > 0 && den > 0 ? num / den : 1;
    return {
      mm: unit.mm * scale,
      name:
        scale === 1
          ? `${unit.name}, the layout's page setup`
          : `${unit.name} at ${r4(num)}:${r4(den)}, the layout's page setup`,
    };
  }
  const own = INSUNITS_MM[header.insunits];
  if (own)
    return {
      mm: own,
      name: `${own === 25.4 ? 'inches' : own === 1 ? 'millimetres' : `${own} mm to a unit`}: the drawing's units, as the layout has no page set up`,
    };
  return header.measurement === 0
    ? {
        mm: 25.4,
        name: 'inches: the drawing is imperial and states no units, and the layout has no page set up',
      }
    : {
        mm: 1,
        name: 'millimetres: the drawing is metric and states no units, and the layout has no page set up',
      };
}

// --- Plot style tables --------------------------------------------------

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
  if (!/\.(ctb|stb)$/i.test(name)) {
    const kind = 'not a plot style table';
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
    table = readPlotStyles(readFileSync(path));
    if (table.kind !== name.slice(-3).toLowerCase())
      throw new Error('the wrong kind');
  } catch {
    throw new AxiError(
      'damaged',
      `The layout plots with ${name}, and the file of that name in ${from} cannot be read as a plot style table of its kind. Replace it with the office's table, or move it away to plot in screen colours.`,
    );
  }
  return {
    table,
    note: `${table.kind === 'ctb' ? 'colour-dependent' : 'named'} plot style table ${name}, from ${from}`,
    found: `${name} (in ${from})`,
  };
}

/**
 * A plot style table the caller names with --plot-style, in place of the
 * one the layout names: how an office's plot is matched when the drawing
 * does not say which table it was plotted with.
 */
function givenStyles(
  path: string,
  layout: LayoutInfo,
  header: Drawing['header'],
): Styles {
  const name = basename(path);
  const kind = /\.ctb$/i.test(name)
    ? 'ctb'
    : /\.stb$/i.test(name)
      ? 'stb'
      : null;
  if (!kind) throw usage('--plot-style must name a .ctb or .stb file.');
  try {
    if (!statSync(path).isFile()) throw new Error('not a file');
  } catch {
    throw new AxiError(
      'not_found',
      `--plot-style names ${name}, which is not there. Check the path.`,
    );
  }
  let table: PlotStyleTable;
  try {
    if (statSync(path).size > MAX_TABLE_BYTES) throw new Error('too large');
    table = readPlotStyles(readFileSync(path));
    if (table.kind !== kind) throw new Error('the wrong kind');
  } catch {
    throw new AxiError(
      'damaged',
      `--plot-style names ${name}, which cannot be read as a plot style table of its kind (.${kind}). Nothing was written.`,
    );
  }
  const instead = layout.styles
    ? `in place of ${layout.styles}, which the layout names`
    : 'the layout names none';
  // A drawing that plots by colour gives its objects no plot style names:
  // under a named table they all take Normal.
  const byColour =
    kind === 'stb' && header.pstylemode === 1
      ? '; the drawing plots with colour-dependent styles, so its objects name no plot style and take Normal'
      : '';
  return {
    table,
    note: `${kind === 'ctb' ? 'colour-dependent' : 'named'} plot style table ${name}, from --plot-style (${instead})${byColour}`,
    found: name,
  };
}

/** The layer names a --hide-layers or --only-layers flag gives, checked. */
function layerFlag(
  d: Drawing,
  values: CommandInput['values'],
  flag: 'hide-layers' | 'only-layers',
): string[] | null {
  const raw = str(values, flag);
  if (raw === undefined) return null;
  const names = [
    ...new Set(
      raw
        .split(',')
        .map((n) => n.trim())
        .filter(Boolean),
    ),
  ];
  if (!names.length)
    throw usage(`--${flag} needs layer names, separated by commas.`);
  const have = new Set(d.layers.map((l) => l.name));
  const unknown = names.filter((n) => !have.has(n));
  if (unknown.length) {
    const all = d.layers.map((l) => l.name);
    const shown =
      all.length > MAX_LAYERS_LISTED
        ? `${all.slice(0, MAX_LAYERS_LISTED).join(', ')}, and ${all.length - MAX_LAYERS_LISTED} more (run \`cad-axi layers <file>\`)`
        : all.join(', ');
    throw new AxiError(
      'not_found',
      `--${flag} names ${plural(unknown.length, 'layer')} the drawing does not have: ${unknown.join(', ')}. Names are exact, case included. Its layers: ${shown}. Nothing was written.`,
    );
  }
  return names;
}

// --- Fonts --------------------------------------------------------------

interface Fonts {
  /** Every font a text may be drawn in: the bundled ones first. */
  all: Font[];
  /** The fonts a style's text is drawn in, first choice first, as indexes. */
  chain(style: string): number[];
  /** Styles drawn in their own font, and those drawn in the bundled ones. */
  report(): string;
}

/**
 * The fonts of the drawing's text styles: a TrueType font a style names,
 * from the drawing's folder or the --fonts folder, then the fonts the
 * package carries for the characters it lacks.
 */
function fontsOf(d: Drawing, drawingPath: string, extra: string | null): Fonts {
  const all = [...bundledFonts()];
  const fallback = all.map((_, i) => i);
  const byFile = new Map<string, number | string>();
  const byStyle = new Map<string, number[]>();
  const used = new Map<string, string>();
  const styles = new Map(d.styles.map((s) => [s.name.toLowerCase(), s]));
  const resolve = (style: string): number[] => {
    const key = style.toLowerCase();
    const known = byStyle.get(key);
    if (known) return known;
    const s = styles.get(key);
    const file = s?.font ? basename(s.font.replace(/\\/g, '/')) : '';
    let chain = fallback;
    let why: string;
    if (!s) why = 'no such style';
    else if (s.kind !== 'ttf')
      why = `${file || 'its font'} is a CAD shape font, which a PDF cannot embed`;
    else {
      const fileKey = file.toLowerCase();
      let got = byFile.get(fileKey);
      if (got === undefined) {
        const path =
          fileIn(dirname(drawingPath), file) ??
          (extra ? fileIn(extra, file) : null);
        if (!path)
          got = `${file} is not in the drawing's folder${extra ? ' or the --fonts folder' : ''}`;
        else
          try {
            if (statSync(path).size > MAX_FONT_BYTES)
              throw new Error('too large');
            all.push(readFont(readFileSync(path), file.replace(/\W/g, '')));
            got = all.length - 1;
          } catch (error) {
            got = `${file} cannot be used: ${(error as Error).message}`;
          }
        byFile.set(fileKey, got);
      }
      if (typeof got === 'number') {
        chain = [got, ...fallback];
        why = '';
      } else why = got;
    }
    byStyle.set(key, chain);
    used.set(key, why);
    return chain;
  };
  return {
    all,
    chain: resolve,
    report: () => {
      const own = [...byStyle.values()].filter((c) => c !== fallback).length;
      // Why styles fall back, each reason once with how many styles it covers.
      const reasons = new Map<string, number>();
      for (const why of used.values())
        if (why) reasons.set(why, (reasons.get(why) ?? 0) + 1);
      const parts: string[] = [];
      if (own) parts.push(`styles in their own TrueType font: ${own}`);
      if (reasons.size) {
        const listed = [...reasons.entries()]
          .sort((a, b) => b[1] - a[1])
          .map(([why, n]) => `${why} (${plural(n, 'style')})`);
        parts.push(
          `styles in the bundled Noto Sans and Noto Sans Hebrew: ${[...reasons.values()].reduce((a, b) => a + b, 0)}, as ${listed.slice(0, 8).join('; ')}${listed.length > 8 ? '; …' : ''}`,
        );
      }
      return parts.join('; ') || 'no text';
    },
  };
}

// --- Drawing ------------------------------------------------------------

const r2 = (n: number) => Math.round(n * 100) / 100;
const r4 = (n: number) => Math.round(n * 1e4) / 1e4;

/** What the plot drew in ways worth naming, for its output. */
interface Tally {
  solidFills: number;
  patternLines: number;
  gradients: number;
  /** Pattern hatches drawn as fills: too dense, or no pattern stored. */
  patternFills: number;
  dashed: number;
  /** Outlines drawn whole: dashes too fine or too many. */
  undashed: number;
  missingStyles: number;
  missingChars: number;
  missingTexts: number;
  transparent: number;
  masks: number;
  /** Objects of kinds a plot draws and this tool does not, by kind. */
  undrawn: Map<string, number>;
}

interface Source {
  /** Drawing units to paper units. */
  map: (p: readonly number[]) => P2;
  /** Paper units per drawing unit. */
  ratio: number;
  /** Clip strokes to this box, in drawing units. */
  clip: Box | null;
  /** Multiplies a linetype's dashes: LTSCALE and PSLTSCALE. */
  lineScale: number;
}

/** Kinds a CAD program plots that this tool leaves out, and names. */
const UNDRAWN = new Set([
  'IMAGE',
  'WIPEOUT',
  'OLE2FRAME',
  'PDFUNDERLAY',
  'DWFUNDERLAY',
  'DGNUNDERLAY',
]);

/** Whether the box round some points meets a box. */
function meets(points: readonly (readonly number[])[], b: Box): boolean {
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const p of points) {
    const x = p[0] ?? 0;
    const y = p[1] ?? 0;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  return x0 <= b.x1 && x1 >= b.x0 && y0 <= b.y1 && y1 >= b.y0;
}

/** How an object plots: colour, width in paper units, opacity. */
interface Pen {
  color: string;
  width: number;
  alpha?: number;
}

class Sheet {
  readonly groups: Group[] = [];
  /**
   * Where each masked text falls among a group's lines, in the drawing's
   * order: by the insert it lies in and its handle.
   */
  private readonly maskAt = new WeakMap<Group, Map<string, number>>();
  readonly tally: Tally = {
    solidFills: 0,
    patternLines: 0,
    gradients: 0,
    patternFills: 0,
    dashed: 0,
    undashed: 0,
    missingStyles: 0,
    missingChars: 0,
    missingTexts: 0,
    transparent: 0,
    masks: 0,
    undrawn: new Map(),
  };
  private points = 0;
  /** Whether lines plot with their lineweights, or all thin. */
  lineweights = true;
  private readonly linetypes: Map<string, number[]>;

  private readonly d: Drawing;
  private readonly table: PlotStyleTable | null;
  private readonly pageMm: number;
  private readonly region: Box | null;
  private readonly limit: number;
  private readonly fonts: Fonts;

  constructor(
    d: Drawing,
    table: PlotStyleTable | null,
    pageMm: number,
    region: Box | null,
    limit: number,
    fonts: Fonts,
  ) {
    this.d = d;
    this.table = table;
    this.pageMm = pageMm;
    this.region = region;
    this.limit = limit;
    this.fonts = fonts;
    this.linetypes = new Map(
      d.linetypes.map((l) => [l.name.toLowerCase(), l.pattern]),
    );
  }

  private count(n: number) {
    this.points += n;
    if (this.points > this.limit)
      throw new AxiError(
        'too_large',
        `The plot would hold more than ${this.limit} points. Plot part of the sheet with --region x0,y0,x1,y1 in paper units.`,
        { points: this.points, limit: this.limit },
      );
  }

  private style(
    color: number,
    rgb: string | undefined,
    lw: number,
    pstyle: string | undefined,
    tr = 0,
  ): Pen {
    const p = plotted(this.table, color, rgb, lw, pstyle);
    if (!p.found) this.tally.missingStyles++;
    const width = (this.lineweights ? p.mm : HAIRLINE_MM) / this.pageMm;
    if (!(tr > 0)) return { color: p.color, width };
    this.tally.transparent++;
    return { color: p.color, width, alpha: 1 - Math.min(90, tr) / 100 };
  }

  private stroke(g: Group, s: Ink) {
    const parts = this.region
      ? clipShape(
          {
            points: s.points.map((p) => [p[0], p[1], 0] as P3),
            closed: s.closed,
            color: s.color,
          },
          this.region,
        ).map((c) => ({
          ...s,
          closed: c.closed,
          points: c.points.map((p) => [p[0], p[1]] as P2),
        }))
      : [s];
    for (const part of parts) {
      this.count(part.points.length);
      g.inks.push(part);
    }
  }

  private fill(g: Group, f: Fill) {
    if (this.region) {
      const r = this.region;
      const pts = f.rings.flat();
      if (
        !pts.some((p) => p[0] >= r.x0 && p[0] <= r.x1) ||
        !pts.some((p) => p[1] >= r.y0 && p[1] <= r.y1)
      )
        return;
    }
    this.count(f.rings.reduce((n, r) => n + r.length, 0));
    g.fills.push(f);
  }

  /** The dashes of a linetype, in drawing units, or null for a whole line. */
  private dashes(item: WorldItem, src: Source): number[] | null {
    const pattern = this.linetypes.get(item.linetype.toLowerCase());
    if (!pattern?.length || !pattern.some((v) => v < 0)) return null;
    const scale = src.lineScale * (item.e.lts ?? 1);
    if (!(scale > 0)) return null;
    const dashes = pattern.map((v) => v * scale);
    const period = dashes.reduce((s, v) => s + Math.abs(v), 0);
    if (period * src.ratio * this.pageMm < FINEST_DASH_MM) {
      this.tally.undashed++;
      return null;
    }
    return dashes;
  }

  /** Strokes of an outline in drawing units, cut to the view and dashed. */
  private outline(
    g: Group,
    points: P3[],
    closed: boolean,
    dashes: number[] | null,
    src: Source,
    ink: Pen,
  ) {
    const pieces = src.clip
      ? clipShape({ points, closed, color: ink.color }, src.clip)
      : [{ points, closed, color: ink.color }];
    for (const piece of pieces) {
      let parts: P3[][] = [piece.points];
      let shut = piece.closed;
      if (dashes) {
        const cut = dashOutline(piece.points, piece.closed, dashes, MAX_DASHES);
        if (cut) {
          parts = cut;
          shut = false;
        } else this.tally.undashed++;
      }
      for (const part of parts)
        this.stroke(g, {
          points: part.map(src.map),
          closed: shut,
          ...ink,
        });
    }
  }

  /** A hatch: a fill, or its pattern lines, never its boundary. */
  private hatch(g: Group, item: WorldItem, src: Source, ink: Pen) {
    const e = item.e;
    const m = then(ocs(e.n), item.m);
    const loops = (e.loops ?? []).filter((l) => l.length >= 3);
    if (!loops.length) return;
    const rings = loops.map((l) => placed(l, m, e.elev ?? 0));
    // A hatch wholly outside the view draws nothing there.
    if (src.clip && !meets(rings.flat(), src.clip)) return;
    const asFill = () =>
      this.fill(g, {
        rings: rings.map((r) => r.map(src.map)),
        color: ink.color,
        ...(ink.alpha === undefined ? {} : { alpha: ink.alpha }),
      });
    if (e.solid || e.gradient) {
      if (e.gradient) this.tally.gradients++;
      else this.tally.solidFills++;
      asFill();
      return;
    }
    const segments = e.plines?.length
      ? patternSegments(loops, e.plines, MAX_HATCH_LINES)
      : null;
    if (!segments) {
      this.tally.patternFills++;
      asFill();
      return;
    }
    this.tally.patternLines++;
    for (const [a, b] of segments) {
      const pts = placed([a, b], m, e.elev ?? 0);
      const pieces = src.clip
        ? clipShape({ points: pts, closed: false, color: ink.color }, src.clip)
        : [{ points: pts, closed: false }];
      for (const piece of pieces)
        this.stroke(g, {
          points: piece.points.map(src.map),
          closed: false,
          ...ink,
        });
    }
  }

  /** Draw one entity of a space onto a group. */
  item(g: Group, item: WorldItem, src: Source): number {
    const e = item.e;
    if (e.kind === 'MTEXT' && e.bg) {
      let at = this.maskAt.get(g);
      if (!at) {
        at = new Map();
        this.maskAt.set(g, at);
      }
      at.set(`${item.insert ?? ''}/${e.h}`, g.inks.length);
    }
    if (UNDRAWN.has(e.kind)) {
      this.tally.undrawn.set(e.kind, (this.tally.undrawn.get(e.kind) ?? 0) + 1);
      return 0;
    }
    const ink = this.style(item.color, item.rgb, item.lw, item.pstyle, item.tr);
    if (e.kind === 'HATCH') {
      this.hatch(g, item, src, ink);
      return 1;
    }
    if (e.kind === 'SOLID' && e.pts) {
      const [o] = outlinesOf(item);
      if (o && (!src.clip || meets(o.points, src.clip)))
        this.fill(g, {
          rings: [o.points.map(src.map)],
          color: ink.color,
          ...(ink.alpha === undefined ? {} : { alpha: ink.alpha }),
        });
      return 1;
    }
    const outlines = outlinesOf(item);
    const dashes = outlines.length ? this.dashes(item, src) : null;
    if (dashes) this.tally.dashed++;
    for (const o of outlines)
      this.outline(g, o.points, o.closed, dashes, src, ink);
    return outlines.length;
  }

  /** Lay out a text in its style's fonts and place it on a group. */
  text(g: Group, t: TextItem, src: Source): boolean {
    if (!(t.height > 0) || !t.text.trim()) return false;
    const chain = this.fonts.chain(t.style);
    const fonts = chain.map((i) => this.fonts.all[i] as Font);
    const style = this.d.styles.find(
      (s) => s.name.toLowerCase() === t.style.toLowerCase(),
    );
    const ink = this.style(t.color, t.rgb, t.lw ?? -3, t.pstyle);
    const laid = layoutText(
      {
        text: t.text,
        at: [t.at[0], t.at[1]],
        ...(t.align ? { align: [t.align[0], t.align[1]] as P2 } : {}),
        height: t.height,
        rotation: t.rotation,
        halign: t.halign,
        valign: t.valign,
        attach: t.attach,
        width: t.width,
        wf: t.wf ?? (t.kind === 'MTEXT' ? style?.width : undefined),
        mtext: t.kind === 'MTEXT',
        mask: t.mask?.scale,
      },
      fonts,
      ink.color,
    );
    if (laid.missing) {
      this.tally.missingChars += laid.missing;
      this.tally.missingTexts++;
    }
    const placedText: PlacedText = moveText(
      {
        ...laid.text,
        lines: laid.text.lines.map((l) => ({
          ...l,
          runs: l.runs.map((r) => ({ ...r, font: chain[r.font] as number })),
        })),
      },
      (p) => src.map(p),
      src.ratio,
    );
    if (this.region) {
      const b = textBox(placedText);
      const r = this.region;
      if (b.x1 < r.x0 || b.x0 > r.x1 || b.y1 < r.y0 || b.y0 > r.y1)
        return false;
    }
    if (laid.frame && t.mask) {
      const color = t.mask.window
        ? '#ffffff'
        : this.style(t.mask.color, t.mask.rgb, -3, t.pstyle).color;
      g.masks ??= [];
      const at = this.maskAt.get(g)?.get(`${t.insert ?? ''}/${t.h}`);
      g.masks.push({
        rings: [laid.frame.map((p) => src.map(p))],
        color,
        ...(at === undefined ? {} : { at }),
      });
      this.tally.masks++;
    }
    g.texts.push(placedText);
    return true;
  }
}

/** The box round everything drawn, or null. */
function extents(groups: readonly Group[]): Box | null {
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
  for (const g of groups) {
    for (const s of g.inks) for (const p of s.points) see(p);
    for (const f of g.fills) for (const r of f.rings) for (const p of r) see(p);
    for (const t of g.texts) {
      const tb = textBox(t);
      see([tb.x0, tb.y0]);
      see([tb.x1, tb.y1]);
    }
  }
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

/** What --only-layers and --hide-layers left out, by name. */
function layersChosen(
  only: readonly string[] | null,
  hide: readonly string[] | null,
  left: number,
): string | null {
  const parts: string[] = [];
  if (only)
    parts.push(
      `--only-layers plotted ${plural(only.length, 'layer')}: ${only.join(', ')}`,
    );
  if (hide)
    parts.push(
      `--hide-layers left out ${plural(hide.length, 'layer')}: ${hide.join(', ')}`,
    );
  if (!parts.length) return null;
  return `${parts.join('; ')}; ${plural(left, 'layer')} left out in all, as if frozen in every viewport and in paper space`;
}

/** Counts as `label: n` items, for what the plot drew and how. */
const counted = (items: Array<[string, number]>): string | null => {
  const shown = items.filter(([, n]) => n > 0).map(([l, n]) => `${l}: ${n}`);
  return shown.length ? shown.join('; ') : null;
};

function tallyLines(t: Tally, styles: Styles, format: 'pdf' | 'svg') {
  return {
    hatches: counted([
      ['solid, filled', t.solidFills],
      ['pattern, drawn as its pattern lines', t.patternLines],
      ['gradient, filled in its colour without the gradient', t.gradients],
      [
        'pattern, filled in its colour as the pattern is too dense to draw or not stored',
        t.patternFills,
      ],
    ]),
    linetypes: counted([
      ["drawn with their linetype's dashes", t.dashed],
      [
        `drawn whole, as the dashes are finer than ${FINEST_DASH_MM} mm on paper or too many`,
        t.undashed,
      ],
    ]),
    transparency: counted([
      ['objects plotted with their transparency', t.transparent],
    ]),
    masks: counted([['text backgrounds drawn', t.masks]]),
    not_drawn: t.undrawn.size
      ? `${[...t.undrawn.entries()].map(([k, n]) => `${k}: ${n}`).join('; ')}: raster images, wipeouts, OLE objects and underlays are not plotted`
      : null,
    colors:
      t.missingStyles && styles.table?.kind === 'stb'
        ? `${styles.note}; objects that name a plot style the table lacks, plotted in their own colour and lineweight: ${t.missingStyles}`
        : styles.note,
    missing: t.missingTexts
      ? format === 'pdf'
        ? `texts: ${t.missingTexts}, characters: ${t.missingChars}, that no embedded font has; they are left out, never drawn as ?`
        : `texts: ${t.missingTexts}, characters: ${t.missingChars}, that the bundled fonts lack; an SVG viewer draws them only if its own fonts have them`
      : null,
  };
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
  const styleFile = str(input.values, 'plot-style');
  const fontsFolder = str(input.values, 'fonts');
  const region = regionOf(input.values);
  const limit = positiveInt(
    input.values,
    'max-points',
    MAX_POINTS,
    MAX_POINTS_CAP,
  );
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
  const styles = styleFile
    ? givenStyles(resolvePath(input.io, styleFile), layout, d.header)
    : stylesOf(
        layout,
        drawingPath,
        stylesFolder ? resolvePath(input.io, stylesFolder) : null,
        true,
      );
  // Layers the caller leaves out, as if frozen in every viewport and in
  // paper space: an insert on one hides what it holds.
  const only = layerFlag(d, input.values, 'only-layers');
  const hide = layerFlag(d, input.values, 'hide-layers');
  const chosen = new Set<string>(hide ?? []);
  if (only)
    for (const l of d.layers) if (!only.includes(l.name)) chosen.add(l.name);
  const units = sheetUnits(layout, d.header);
  const fonts = fontsOf(
    d,
    drawingPath,
    fontsFolder ? resolvePath(input.io, fontsFolder) : null,
  );
  const sheet = new Sheet(
    d,
    styles.table,
    units.mm,
    region ?? null,
    limit,
    fonts,
  );
  sheet.lineweights =
    styleFile !== undefined ||
    layout.plot_styles !== false ||
    layout.plot_lw !== false;
  const layers = layerMap(d);
  const plots = (layer: string) => layers.get(layer)?.plot !== false;
  const ltscale = d.header.ltscale > 0 ? d.header.ltscale : 1;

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
    const src: Source = {
      map: (p) => [
        cx + ((p[0] ?? 0) - centre[0]) * ratio,
        cy + ((p[1] ?? 0) - centre[1]) * ratio,
      ],
      ratio,
      clip: viewBox,
      // With PSLTSCALE, dashes are as long on paper in every viewport.
      lineScale: layout.psltscale === false ? ltscale : ltscale / ratio,
    };
    const group: Group = { clip: paper, fills: [], inks: [], texts: [] };
    const frozen = new Set(v.e.frozen ?? []);
    const left = new Set([...frozen, ...chosen]);
    let shapes = 0;
    for (const item of walk(d, model, { dimensions: true, frozen: left })) {
      if (item.hidden || !plots(item.layer)) continue;
      shapes += sheet.item(group, item, src);
    }
    let shown = 0;
    for (const t of collectTexts(d, model, {
      dimensions: true,
      frozen: left,
    })) {
      if (t.hidden || !plots(t.layer) || !textIn(t, viewBox)) continue;
      if (sheet.text(group, t, src)) shown++;
    }
    sheet.groups.push(group);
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
  const paperSrc: Source = {
    map: (p) => [p[0] ?? 0, p[1] ?? 0],
    ratio: 1,
    clip: null,
    lineScale: ltscale,
  };
  const paperGroup: Group = { fills: [], inks: [], texts: [] };
  let paperShapes = 0;
  for (const item of walk(d, [layout.block], {
    dimensions: true,
    frozen: chosen,
  })) {
    if (item.hidden || !plots(item.layer)) continue;
    const e = item.e;
    if (e.kind === 'VIEWPORT') {
      // A viewport's frame plots on its layer; the paper view has none.
      if (paperViews.has(e) || item.depth > 0) continue;
      const [x, y] = e.c ?? [];
      if (x === undefined || y === undefined || !e.w || !e.ht) continue;
      paperShapes++;
      const p = plotted(
        styles.table,
        item.color,
        item.rgb,
        item.lw,
        item.pstyle,
      );
      paperGroup.inks.push({
        points: [
          [x - e.w / 2, y - e.ht / 2],
          [x + e.w / 2, y - e.ht / 2],
          [x + e.w / 2, y + e.ht / 2],
          [x - e.w / 2, y + e.ht / 2],
        ],
        closed: true,
        color: p.color,
        width: p.mm / units.mm,
      });
      continue;
    }
    paperShapes += sheet.item(paperGroup, item, paperSrc);
  }
  let paperTexts = 0;
  for (const t of collectTexts(d, [layout.block], {
    dimensions: true,
    frozen: chosen,
  })) {
    if (t.hidden || !plots(t.layer)) continue;
    if (sheet.text(paperGroup, t, paperSrc)) paperTexts++;
  }
  sheet.groups.push(paperGroup);

  const box = region ?? extents(sheet.groups);
  if (!box)
    throw new AxiError(
      'not_found',
      'The layout plots nothing: its paper space and viewports show no layer that plots.',
    );
  const page: Page = { box, mm: units.mm };
  let bytes: Buffer | string;
  let fitted = false;
  let embedded: string[] = [];
  if (format === 'pdf') {
    const pdf = plotPdf(sheet.groups, page, fonts.all);
    bytes = pdf.bytes;
    fitted = pdf.fitted;
    embedded = pdf.fonts;
  } else bytes = plotSvg(sheet.groups, page);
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
  const told = tallyLines(sheet.tally, styles, format);
  const fontNote =
    format === 'pdf'
      ? `${embedded.length ? `embedded ${embedded.join(', ')}` : 'none embedded'}; ${fonts.report()}`
      : `named, not embedded: an SVG viewer draws the text in its own fonts; ${fonts.report()}`;
  return listOutput({
    key: 'viewports',
    summary: `${plural(plottedViews, 'viewport')} plotted on layout ${layout.name}`,
    head: {
      written: path.split(/[\\/]/).at(-1) ?? out,
      layout: layout.name,
      page: `${w} x ${h} mm, ${region ? 'the --region box' : 'the extents of what the layout plots'}${fitted ? '; made smaller to fit the largest PDF page' : ''}`,
      page_box: boxText(box),
      paper_units: units.name,
      colors: told.colors,
      paper: `${plural(paperShapes, 'shape')}, ${plural(paperTexts, 'text')}`,
      not_plotted: notPlotted(d),
      layers_chosen: layersChosen(only, hide, chosen.size),
      fonts: fontNote,
      texts_missing_characters: told.missing,
      hatches: told.hatches,
      linetypes: told.linetypes,
      transparency: told.transparency,
      text_backgrounds: told.masks,
      not_drawn: told.not_drawn,
      lineweights: sheet.lineweights
        ? null
        : `all lines plot ${HAIRLINE_MM} mm wide: the layout plots neither lineweights nor plot styles`,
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
      paper_units: sheetUnits(l, d.header).name,
      paper:
        (l.paper_w ?? 0) > 0 && (l.paper_h ?? 0) > 0
          ? `${r2(l.paper_w as number)} x ${r2(l.paper_h as number)} mm`
          : null,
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
