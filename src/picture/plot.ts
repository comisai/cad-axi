// A plotted sheet as SVG or PDF, at its paper size, and the plot style
// tables that map each object to the colour and lineweight it plots with:
// colour-dependent (.ctb), by colour index, and named (.stb), by the plot
// style name of the object or its layer. Nothing from the file goes into
// either output but numbers, escaped text and the fonts text is drawn in:
// no links, scripts or images.

import { deflateSync, inflateSync } from 'node:zlib';
import type { P2 } from '../model/drawing.ts';
import type { Box } from '../model/geometry.ts';
import { visualOrder } from './bidi.ts';
import type { Font } from './font.ts';

/** A stroke on the sheet, in paper units. */
export interface Ink {
  points: P2[];
  closed: boolean;
  /** #rrggbb */
  color: string;
  /** Line width in paper units. */
  width: number;
  /** Opacity, 0 to 1; absent when opaque. */
  alpha?: number;
}

/** A filled area on the sheet: rings filled by the even-odd rule. */
export interface Fill {
  rings: P2[][];
  color: string;
  /** Opacity, 0 to 1; absent when opaque. */
  alpha?: number;
  /**
   * A mask: the number of the group's lines drawn before it, as its text is
   * placed in the drawing's order. It covers those and not the lines after.
   */
  at?: number;
}

/** The masks to draw before line `i`: those placed at or before it. */
function masksBefore(
  masks: readonly Fill[],
  i: number,
  from: { next: number },
): Fill[] {
  const out: Fill[] = [];
  while (from.next < masks.length && (masks[from.next]?.at ?? Infinity) <= i)
    out.push(masks[from.next++] as Fill);
  return out;
}

/** A group's masks in the order they are drawn among its lines. */
const masksInOrder = (g: Group) =>
  [...(g.masks ?? [])].sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));

/** A run of glyphs of one font along a text line. */
export interface GlyphRun {
  /** Index into the fonts the plot was given. */
  font: number;
  gids: number[];
  /** The character each glyph draws, for copying text out of the PDF. */
  chars: string[];
  /** Where the run starts along the line, in the text's units. */
  offset: number;
}

/** A line of text placed on the sheet. */
export interface TextLine {
  /** The left end of its baseline, as drawn. */
  origin: P2;
  /** The line in drawing order, left to right. */
  visual: string;
  runs: GlyphRun[];
  /** Its drawn length. */
  width: number;
}

export interface PlacedText {
  color: string;
  /** Em size. */
  size: number;
  /** Horizontal scale: the width factor. */
  hscale: number;
  /** Radians. */
  rotation: number;
  lines: TextLine[];
}

/** What one viewport, or paper space, draws; a viewport is clipped to its box. */
export interface Group {
  clip?: Box;
  fills: Fill[];
  inks: Ink[];
  /** Text backgrounds: over the lines, under the text. */
  masks?: Fill[];
  texts: PlacedText[];
}

export interface Page {
  box: Box;
  /** Millimetres per paper unit. */
  mm: number;
}

// --- Colours ----------------------------------------------------------------

/** The 256 colours of the colour index, as a CAD program shows them. */
const ACI = [
  '000000ff0000ffff0000ff0000ffff0000ffff00ffffffff808080c0c0c0ff0000ff7f7f',
  'a50000a552527f00007f3f3f4c00004c2626260000261313ff3f00ff9f7fa52900a56752',
  '7f1f007f4f3f4c13004c2f26260900261713ff7f00ffbf7fa55200a57c527f3f007f5f3f',
  '4c26004c3926261300261c13ffbf00ffdf7fa57c00a591527f5f007f6f3f4c39004c4226',
  '261c00262113ffff00ffff7fa5a500a5a5527f7f007f7f3f4c4c004c4c26262600262613',
  'bfff00dfff7f7ca50091a5525f7f006f7f3f394c00424c261c26002126137fff00bfff7f',
  '52a5007ca5523f7f005f7f3f264c00394c261326001c26133fff009fff7f29a50067a552',
  '1f7f004f7f3f134c002f4c2609260017261300ff007fff7f00a50052a552007f003f7f3f',
  '004c00264c2600260013261300ff3f7fff9f00a52952a567007f1f3f7f4f004c13264c2f',
  '00260913581700ff7f7fffbf00a55252a57c007f3f3f7f5f004c26264c3900261313581c',
  '00ffbf7fffdf00a57c52a591007f5f3f7f6f004c39264c4200261c13585800ffff7fffff',
  '00a5a552a5a5007f7f3f7f7f004c4c264c4c00262613585800bfff7fdfff007ca55291a5',
  '005f7f3f6f7f00394c26427e001c26135858007fff7fbfff0052a5527ca5003f7f3f5f7f',
  '00264c26397e001326131c58003fff7f9fff0029a55267a5001f7f3f4f7f00134c262f7e',
  '0009261317580000ff7f7fff0000a55252a500007f3f3f7f00004c26267e000026131358',
  '3f00ff9f7fff2900a56752a51f007f4f3f7f13004c2f267e0900261713587f00ffbf7fff',
  '5200a57c52a53f007f5f3f7f26004c39267e1300261c1358bf00ffdf7fff7c00a59152a5',
  '5f007f6f3f7f39004c42264c1c0026581358ff00ffff7fffa500a5a552a57f007f7f3f7f',
  '4c004c4c264c260026581358ff00bfff7fdfa5007ca552917f005f7f3f6f4c00394c2642',
  '26001c581358ff007fff7fbfa50052a5527c7f003f7f3f5f4c00264c263926001358131c',
  'ff003fff7f9fa50029a552677f001f7f3f4f4c00134c262f260009581317000000656565',
  '666666999999ccccccffffff',
].join('');

/**
 * The colour an object plots in without a plot style table: its true
 * colour, else its colour index. White (7) plots black on white paper.
 */
export function plotColor(index: number, rgb?: string): string {
  if (rgb && /^#[0-9a-f]{6}$/i.test(rgb)) return rgb.toLowerCase();
  const i = index >= 1 && index <= 255 ? index : 7;
  if (i === 7) return '#000000';
  return `#${ACI.slice(i * 6, i * 6 + 6)}`;
}

// --- Plot style tables -----------------------------------------------------

export interface PlotStyle {
  /** The colour it plots in; absent for the object's own colour. */
  rgb?: [number, number, number];
  /** Millimetres; absent for the object's own lineweight. */
  lineweight?: number;
  /** Ink intensity, 0 to 100. */
  screen: number;
  grayscale: boolean;
}

export interface PlotStyleTable {
  kind: 'ctb' | 'stb';
  /** .ctb: by colour index, 1 to 255. */
  styles: Map<number, PlotStyle>;
  /** .stb: by style name, lower case. */
  named: Map<string, PlotStyle>;
}

/** The lineweights a table refers to by index when it lists none of its own. */
const LINEWEIGHTS = [
  0, 0.05, 0.09, 0.1, 0.13, 0.15, 0.18, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5,
  0.53, 0.6, 0.65, 0.7, 0.8, 0.9, 1, 1.06, 1.2, 1.4, 1.58, 2, 2.11,
];

/** The two values a table writes for "use the object's colour". */
const OBJECT_COLORS = new Set([-1, -1006632961]);
const MAX_TEXT = 8 * 1024 * 1024;

/**
 * The compressed text starts after a 48-byte title and three 4-byte numbers;
 * some writers store the numbers in 8 bytes each. The stream is found by its
 * zlib header in that range.
 */
function streamStart(bytes: Buffer): number {
  for (const at of [60, 72]) {
    const cmf = bytes[at];
    const flg = bytes[at + 1];
    if (cmf === 0x78 && flg !== undefined && (cmf * 256 + flg) % 31 === 0)
      return at;
  }
  throw new Error('no compressed text');
}

type Tree = Map<string, string | Tree>;

/** Nested `name{ ... }` blocks and `name=value` lines, as the tables write them. */
function parseTree(text: string): Tree {
  const root: Tree = new Map();
  const stack: Tree[] = [root];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const top = stack.at(-1) as Tree;
    if (line === '}') {
      if (stack.length === 1) throw new Error('unbalanced');
      stack.pop();
    } else if (line.endsWith('{')) {
      const child: Tree = new Map();
      top.set(line.slice(0, -1).trim(), child);
      stack.push(child);
    } else {
      const at = line.indexOf('=');
      if (at < 0) throw new Error('not a table line');
      let value = line.slice(at + 1).trim();
      // A string is written with an opening quote only; a number can carry
      // a bracketed appendix.
      if (value.startsWith('"')) value = value.slice(1);
      else if (value.endsWith(')')) value = value.split(' ')[0] ?? '';
      top.set(line.slice(0, at).trim(), value);
    }
  }
  if (stack.length !== 1) throw new Error('unbalanced');
  return root;
}

const int = (v: string | Tree | undefined): number | undefined => {
  if (typeof v !== 'string' || !/^-?\d+$/.test(v)) return;
  return Number(v);
};

function styleOf(v: Tree, weights: readonly number[]): PlotStyle {
  const color = int(v.get('mode_color')) ?? int(v.get('color')) ?? -1;
  const policy = int(v.get('color_policy')) ?? 1;
  const weight = weights[int(v.get('lineweight')) ?? 0];
  const screen = int(v.get('screen')) ?? 100;
  const style: PlotStyle = {
    screen: Math.min(100, Math.max(0, screen)),
    grayscale: (policy & 2) !== 0,
  };
  if (!OBJECT_COLORS.has(color)) {
    const c = color >>> 0;
    style.rgb = [(c >> 16) & 0xff, (c >> 8) & 0xff, c & 0xff];
  }
  if (weight !== undefined && weight > 0) style.lineweight = weight;
  return style;
}

/**
 * Read a plot style table, colour-dependent (.ctb) or named (.stb). Throws
 * when the bytes are not one: the caller refuses rather than plot with a
 * table it misread.
 */
export function readPlotStyles(bytes: Buffer): PlotStyleTable {
  const head = bytes.subarray(0, 48).toString('latin1');
  const kind = /^PIAFILEVERSION_2\.0,CTBVER1,compress/.test(head)
    ? 'ctb'
    : /^PIAFILEVERSION_2\.0,STBVER1,compress/.test(head)
      ? 'stb'
      : null;
  if (!kind) throw new Error('not a plot style table');
  let text = inflateSync(bytes.subarray(streamStart(bytes)), {
    maxOutputLength: MAX_TEXT,
  }).toString('latin1');
  if (text.endsWith('\0')) text = text.slice(0, -1);
  const tree = parseTree(text);
  const listed = tree.get('custom_lineweight_table');
  const weights: number[] = [...LINEWEIGHTS];
  if (listed instanceof Map)
    for (const [k, v] of listed) {
      const i = Number(k);
      const w = Number(v);
      if (Number.isInteger(i) && i >= 0 && i < 256 && Number.isFinite(w))
        weights[i] = w;
    }
  const plotStyles = tree.get('plot_style');
  if (!(plotStyles instanceof Map)) throw new Error('no plot styles');
  const styles = new Map<number, PlotStyle>();
  const named = new Map<string, PlotStyle>();
  for (const [k, v] of plotStyles) {
    const index = Number(k);
    if (!(v instanceof Map) || !Number.isInteger(index)) continue;
    const style = styleOf(v, weights);
    if (kind === 'ctb') {
      if (index >= 0 && index <= 254) styles.set(index + 1, style);
    } else {
      const name = v.get('name');
      if (typeof name === 'string' && name)
        named.set(name.toLowerCase(), style);
    }
  }
  if (!styles.size && !named.size) throw new Error('no plot styles');
  return { kind, styles, named };
}

const hexOf = (rgb: readonly number[]) =>
  `#${rgb.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`;

const rgbOf = (hex: string): [number, number, number] => [
  Number.parseInt(hex.slice(1, 3), 16),
  Number.parseInt(hex.slice(3, 5), 16),
  Number.parseInt(hex.slice(5, 7), 16),
];

/** Lineweight a drawing uses for "default", in millimetres. */
export const DEFAULT_LINEWEIGHT = 0.25;
/** The thinnest line drawn, in millimetres: lineweight 0 plots as a hairline. */
const HAIRLINE = 0.05;

/**
 * The colour and lineweight (millimetres) an object plots with: its colour
 * index (by layer and block resolved), its true colour if any, its
 * lineweight in hundredths of a millimetre (-3 the default) and, for a named
 * table, its plot style name. `found` is false when a named table lacks the
 * object's style: it then plots with its own colour and lineweight.
 */
export function plotted(
  table: PlotStyleTable | null,
  index: number,
  rgb: string | undefined,
  lw: number,
  pstyle?: string,
): { color: string; mm: number; found: boolean } {
  const aci = index >= 1 && index <= 255 ? index : 7;
  const own = plotColor(aci, rgb);
  const objectMm = lw >= 0 ? lw / 100 : DEFAULT_LINEWEIGHT;
  let style: PlotStyle | undefined;
  let found = true;
  if (table?.kind === 'ctb') style = table.styles.get(aci);
  else if (table?.kind === 'stb') {
    style = table.named.get((pstyle ?? 'Normal').toLowerCase());
    found = style !== undefined;
  }
  if (!style) return { color: own, mm: Math.max(HAIRLINE, objectMm), found };
  let c = style.rgb ?? rgbOf(own);
  if (style.grayscale) {
    const l = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
    c = [l, l, l];
  }
  const screen = style.screen;
  if (screen < 100)
    c = c.map((v) => 255 - ((255 - v) * screen) / 100) as typeof c;
  return {
    color: hexOf(c),
    mm: Math.max(HAIRLINE, style.lineweight ?? objectMm),
    found,
  };
}

// --- Text -------------------------------------------------------------------

/** Line spacing of multi-line text, in text heights. */
const LINE_SPACING = 5 / 3;
/** The room a space no font maps takes, in ems. */
const SPACE_EM = 0.26;

export interface TextSpec {
  /** Lines split by \n; a single-line text draws only its first. */
  text: string;
  at: P2;
  /** TEXT: the alignment point, when it is aligned. */
  align?: P2 | undefined;
  height: number;
  rotation: number;
  halign?: number | undefined;
  valign?: number | undefined;
  /** MTEXT: attachment 1 to 9 and wrapping width. */
  attach?: number | undefined;
  width?: number | undefined;
  /** MTEXT: how far a background reaches, in text heights; none when absent. */
  mask?: number | undefined;
  wf?: number | undefined;
  mtext: boolean;
}

interface Shaped {
  runs: GlyphRun[];
  /** Length in ems. */
  em: number;
  /** Characters no font holds. */
  missing: number;
}

/** A line in drawing order as glyph runs, each from the first font holding it. */
function shape(visual: string, fonts: readonly Font[]): Shaped {
  const runs: GlyphRun[] = [];
  let em = 0;
  let missing = 0;
  for (const ch of visual) {
    const cp = ch.codePointAt(0) as number;
    let f = -1;
    let gid = 0;
    for (let i = 0; i < fonts.length && f < 0; i++) {
      gid = (fonts[i] as Font).glyph(cp);
      if (gid) f = i;
    }
    if (f < 0) {
      if (/\s/.test(ch)) em += SPACE_EM;
      else if (!/\p{Cc}|\p{Cf}/u.test(ch)) missing++;
      continue;
    }
    const font = fonts[f] as Font;
    const last = runs.at(-1);
    if (last && last.font === f) {
      last.gids.push(gid);
      last.chars.push(ch);
    } else runs.push({ font: f, gids: [gid], chars: [ch], offset: em });
    em += font.advance(gid) / font.unitsPerEm;
  }
  return { runs, em, missing };
}

/** Lines of an MTEXT wrapped to its width, words kept whole. */
function wrap(
  lines: readonly string[],
  width: number | undefined,
  measure: (s: string) => number,
): string[] {
  if (!width || !(width > 0)) return [...lines];
  const out: string[] = [];
  for (const line of lines) {
    let current = '';
    for (const w of line.split(' ')) {
      const next = current ? `${current} ${w}` : w;
      if (current && measure(next) > width * 1.001) {
        out.push(current);
        current = w;
      } else current = next;
    }
    out.push(current);
  }
  return out;
}

/**
 * Place a text as a CAD program draws it: its alignment, width factor and
 * line breaks, each line in drawing order (right-to-left runs reversed,
 * numbers kept in reading order) with the glyphs of the first font that
 * holds them. The text's height is the height of its capitals.
 */
export function layoutText(
  t: TextSpec,
  fonts: readonly Font[],
  color: string,
): { text: PlacedText; missing: number; frame?: P2[] } {
  const primary = fonts[0] as Font;
  const size = (t.height * primary.unitsPerEm) / primary.capHeight;
  let hscale = t.wf && t.wf > 0 ? t.wf : 1;
  const measure = (s: string) =>
    shape(visualOrder(s), fonts).em * size * hscale;
  const stored = t.text.split('\n');
  const lines = t.mtext ? wrap(stored, t.width, measure) : stored.slice(0, 1);
  let rotation = t.rotation;
  let missing = 0;
  const shaped = lines.map((line) => {
    const visual = visualOrder(line);
    const s = shape(visual, fonts);
    missing += s.missing;
    return { visual, ...s };
  });
  let anchor: P2 = t.at;
  const h = t.halign ?? 0;
  const v = t.valign ?? 0;
  if (!t.mtext && (h || v) && t.align) {
    anchor = t.align;
    // Aligned and fit text span the baseline between their two points.
    if ((h === 3 || h === 5) && shaped[0]) {
      const dx = t.align[0] - t.at[0];
      const dy = t.align[1] - t.at[1];
      const len = Math.hypot(dx, dy);
      const natural = shaped[0].em * size;
      if (len > 0 && natural > 0) {
        hscale = len / natural;
        rotation = Math.atan2(dy, dx);
        anchor = t.at;
      }
    }
  }
  const widths = shaped.map((s) => s.em * size * hscale);
  const xs: number[] = [];
  const ys: number[] = [];
  if (t.mtext) {
    const a = t.attach && t.attach >= 1 && t.attach <= 9 ? t.attach : 1;
    const col = (a - 1) % 3;
    const row = Math.floor((a - 1) / 3);
    const spacing = t.height * LINE_SPACING;
    const n = shaped.length;
    const block = t.height + (n - 1) * spacing;
    const first =
      row === 0
        ? -t.height
        : row === 1
          ? block / 2 - t.height
          : (n - 1) * spacing;
    for (let i = 0; i < n; i++) {
      const w = widths[i] as number;
      ys.push(first - i * spacing);
      xs.push(col === 0 ? 0 : col === 1 ? -w / 2 : -w);
    }
  } else {
    const w = widths[0] ?? 0;
    const below = (-primary.descent / primary.unitsPerEm) * size;
    xs.push(h === 1 || h === 4 ? -w / 2 : h === 2 ? -w : 0);
    ys.push(
      h === 4 || v === 2
        ? -t.height / 2
        : v === 1
          ? below
          : v === 3
            ? -t.height
            : 0,
    );
  }
  const dir: P2 = [Math.cos(rotation), Math.sin(rotation)];
  const up: P2 = [-dir[1], dir[0]];
  const at = (x: number, y: number): P2 => [
    anchor[0] + dir[0] * x + up[0] * y,
    anchor[1] + dir[1] * x + up[1] * y,
  ];
  let frame: P2[] | undefined;
  if (t.mask !== undefined && shaped.length) {
    // The background spans the lines as they are laid, not the column
    // the text may wrap to, as a CAD program plots it: a frame drawn
    // around the column beside the text stays whole. It reaches past
    // them by the border factor.
    const x0 = Math.min(...xs);
    const w = Math.max(...xs.map((x, i) => x + (widths[i] as number))) - x0;
    const top = Math.max(...ys) + t.height;
    const bottom = Math.min(...ys);
    const m = ((t.mask - 1) / 2) * t.height;
    frame = [
      at(x0 - m, bottom - m),
      at(x0 + w + m, bottom - m),
      at(x0 + w + m, top + m),
      at(x0 - m, top + m),
    ];
  }
  return {
    ...(frame ? { frame } : {}),
    missing,
    text: {
      color,
      size,
      hscale,
      rotation,
      lines: shaped.map((s, i) => {
        const x = xs[i] as number;
        const y = ys[i] as number;
        return {
          origin: [
            anchor[0] + dir[0] * x + up[0] * y,
            anchor[1] + dir[1] * x + up[1] * y,
          ] as P2,
          visual: s.visual,
          runs: s.runs.map((r) => ({ ...r, offset: r.offset * size * hscale })),
          width: widths[i] as number,
        };
      }),
    },
  };
}

/** A placed text moved to the sheet: origins mapped, lengths scaled. */
export function moveText(
  t: PlacedText,
  map: (p: P2) => P2,
  scale: number,
): PlacedText {
  return {
    ...t,
    size: t.size * scale,
    lines: t.lines.map((l) => ({
      ...l,
      origin: map(l.origin),
      width: l.width * scale,
      runs: l.runs.map((r) => ({ ...r, offset: r.offset * scale })),
    })),
  };
}

/** The box round a placed text. */
export function textBox(t: PlacedText): Box {
  const dir: P2 = [Math.cos(t.rotation), Math.sin(t.rotation)];
  const up: P2 = [-dir[1], dir[0]];
  const b = {
    x0: Number.POSITIVE_INFINITY,
    y0: Number.POSITIVE_INFINITY,
    x1: Number.NEGATIVE_INFINITY,
    y1: Number.NEGATIVE_INFINITY,
  };
  for (const l of t.lines)
    for (const [u, v] of [
      [0, -0.25],
      [l.width, -0.25],
      [0, 0.75],
      [l.width, 0.75],
    ] as Array<[number, number]>) {
      const x = l.origin[0] + dir[0] * u + up[0] * v * t.size;
      const y = l.origin[1] + dir[1] * u + up[1] * v * t.size;
      b.x0 = Math.min(b.x0, x);
      b.y0 = Math.min(b.y0, y);
      b.x1 = Math.max(b.x1, x);
      b.y1 = Math.max(b.y1, y);
    }
  return b;
}

// --- Writers ----------------------------------------------------------------

const num = (v: number) => {
  const r = Number((Number.isFinite(v) ? v : 0).toFixed(4));
  return String(Object.is(r, -0) ? 0 : r);
};

const escapeXml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ] as string,
  );

const opacity = (what: 'fill' | 'stroke', alpha: number | undefined) =>
  alpha !== undefined && alpha < 1 ? ` ${what}-opacity="${num(alpha)}"` : '';

/** An SVG names the fonts; a PDF embeds them. */
const FAMILY = "'Noto Sans', 'Noto Sans Hebrew', Arial, sans-serif";

export function plotSvg(groups: readonly Group[], page: Page): string {
  const { box } = page;
  const w = box.x1 - box.x0;
  const h = box.y1 - box.y0;
  const X = (x: number) => num(x - box.x0);
  const Y = (y: number) => num(box.y1 - y);
  const mmW = w * page.mm;
  const mmH = h * page.mm;
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${num(mmW)}mm" height="${num(mmH)}mm" viewBox="0 0 ${num(w)} ${num(h)}">`,
    `<rect width="${num(w)}" height="${num(h)}" fill="#ffffff"/>`,
  ];
  const ring = (r: readonly P2[]) =>
    `${r.map((p, i) => `${i ? 'L' : 'M'}${X(p[0])} ${Y(p[1])}`).join('')}Z`;
  groups.forEach((g, i) => {
    if (g.clip)
      parts.push(
        `<clipPath id="v${i}"><rect x="${X(g.clip.x0)}" y="${Y(g.clip.y1)}" width="${num(g.clip.x1 - g.clip.x0)}" height="${num(g.clip.y1 - g.clip.y0)}"/></clipPath>`,
        `<g clip-path="url(#v${i})">`,
      );
    for (const f of g.fills)
      parts.push(
        `<path d="${f.rings.map(ring).join('')}" fill="${f.color}" fill-rule="evenodd"${opacity('fill', f.alpha)} stroke="none"/>`,
      );
    const masks = masksInOrder(g);
    const next = { next: 0 };
    const mask = (f: Fill) =>
      parts.push(
        `<path d="${f.rings.map(ring).join('')}" fill="${f.color}" stroke="none"/>`,
      );
    g.inks.forEach((s, i) => {
      for (const f of masksBefore(masks, i, next)) mask(f);
      const d = s.points
        .map((p, j) => `${j ? 'L' : 'M'}${X(p[0])} ${Y(p[1])}`)
        .join('');
      // A point is a line of no length with round caps: a dot.
      const dot = s.points.length === 1 ? 'h0' : '';
      parts.push(
        `<path d="${d}${dot}${s.closed ? 'Z' : ''}" fill="none" stroke="${s.color}" stroke-width="${num(s.width)}" stroke-linecap="round" stroke-linejoin="round"${opacity('stroke', s.alpha)}/>`,
      );
    });
    for (const f of masksBefore(masks, Infinity, next)) mask(f);
    for (const t of g.texts) {
      const angle = num((-t.rotation * 180) / Math.PI);
      for (const l of t.lines) {
        if (!l.visual.trim() || !(l.width > 0)) continue;
        const x = X(l.origin[0]);
        const y = Y(l.origin[1]);
        // The line is already in drawing order: no reordering by the viewer.
        parts.push(
          `<text x="${x}" y="${y}" font-size="${num(t.size)}" font-family="${FAMILY}" fill="${t.color}" direction="ltr" unicode-bidi="bidi-override" textLength="${num(l.width)}" lengthAdjust="spacingAndGlyphs" transform="rotate(${angle} ${x} ${y})">${escapeXml(l.visual)}</text>`,
        );
      }
    }
    if (g.clip) parts.push('</g>');
  });
  parts.push('</svg>');
  return `${parts.join('\n')}\n`;
}

/** Points per millimetre. */
const PT = 72 / 25.4;
/** The largest page side PDF readers take, in points: 200 inches. */
export const MAX_PAGE_PT = 14_400;

const pdfColor = (hex: string) =>
  rgbOf(hex)
    .map((c) => num(Math.round((c / 255) * 1000) / 1000))
    .join(' ');

export interface Pdf {
  bytes: Buffer;
  /** Whether the page was made smaller to fit the largest PDF page. */
  fitted: boolean;
  /** The fonts embedded, by name. */
  fonts: string[];
}

const hex4 = (n: number) => n.toString(16).toUpperCase().padStart(4, '0');

function utf16Hex(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) out += hex4(s.charCodeAt(i));
  return out;
}

/** A ToUnicode map, so text can be found and copied out of the PDF. */
function toUnicode(map: ReadonlyMap<number, string>): string {
  const entries = [...map.entries()].sort((a, b) => a[0] - b[0]);
  const blocks: string[] = [];
  for (let i = 0; i < entries.length; i += 100) {
    const chunk = entries.slice(i, i + 100);
    blocks.push(
      `${chunk.length} beginbfchar\n${chunk.map(([g, s]) => `<${hex4(g)}> <${utf16Hex(s)}>`).join('\n')}\nendbfchar`,
    );
  }
  return [
    '/CIDInit /ProcSet findresource begin',
    '12 dict begin',
    'begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '/CMapName /Adobe-Identity-UCS def',
    '/CMapType 2 def',
    '1 begincodespacerange',
    '<0000> <FFFF>',
    'endcodespacerange',
    ...blocks,
    'endcmap',
    'CMapName currentdict /CMap defineresource pop',
    'end',
    'end',
  ].join('\n');
}

export function plotPdf(
  groups: readonly Group[],
  page: Page,
  fonts: readonly Font[],
): Pdf {
  const { box } = page;
  const full = page.mm * PT;
  const w = (box.x1 - box.x0) * full;
  const h = (box.y1 - box.y0) * full;
  const fit = Math.min(1, MAX_PAGE_PT / Math.max(w, h, 1e-9));
  const k = full * fit;
  const ops: string[] = [
    '1 J 1 j',
    `${num(k)} 0 0 ${num(k)} ${num(-box.x0 * k)} ${num(-box.y0 * k)} cm`,
  ];
  // The glyphs used, by font, with the character each draws.
  const used = new Map<number, Map<number, string>>();
  // One graphics state for each opacity drawn with, by name.
  const states = new Map<string, string>();
  let alpha = '1';
  const opacityOf = (a: number | undefined) => {
    const v = num(a !== undefined && a < 1 ? Math.max(0, a) : 1);
    if (v === alpha) return;
    alpha = v;
    let name = states.get(v);
    if (!name) {
      name = `G${states.size}`;
      states.set(v, name);
    }
    ops.push(`/${name} gs`);
  };
  for (const g of groups) {
    ops.push('q');
    alpha = '1';
    if (g.clip)
      ops.push(
        `${num(g.clip.x0)} ${num(g.clip.y0)} ${num(g.clip.x1 - g.clip.x0)} ${num(g.clip.y1 - g.clip.y0)} re W n`,
      );
    let fill = '';
    for (const f of g.fills) {
      const path: string[] = [];
      for (const r of f.rings) {
        if (r.length < 3) continue;
        path.push(
          r
            .map((p, i) => `${num(p[0])} ${num(p[1])} ${i ? 'l' : 'm'}`)
            .join(' '),
          'h',
        );
      }
      if (!path.length) continue;
      opacityOf(f.alpha);
      const c = pdfColor(f.color);
      if (c !== fill) ops.push(`${c} rg`);
      fill = c;
      ops.push(`${path.join(' ')} f*`);
    }
    let stroke = '';
    let width = Number.NaN;
    const masks = masksInOrder(g);
    const next = { next: 0 };
    const mask = (f: Fill) => {
      const [r] = f.rings;
      if (!r || r.length < 3) return;
      opacityOf(1);
      ops.push(
        `${pdfColor(f.color)} rg ${r.map((p, i) => `${num(p[0])} ${num(p[1])} ${i ? 'l' : 'm'}`).join(' ')} h f`,
      );
    };
    for (const [i, s] of g.inks.entries()) {
      for (const f of masksBefore(masks, i, next)) mask(f);
      const [first, ...rest] = s.points;
      if (!first) continue;
      opacityOf(s.alpha);
      const c = pdfColor(s.color);
      if (c !== stroke) ops.push(`${c} RG`);
      stroke = c;
      if (s.width !== width) ops.push(`${num(s.width)} w`);
      width = s.width;
      const path = [`${num(first[0])} ${num(first[1])} m`];
      // A point is drawn as a dot: a line of no length with round caps.
      if (!rest.length) rest.push(first);
      for (const p of rest) path.push(`${num(p[0])} ${num(p[1])} l`);
      ops.push(`${path.join(' ')} ${s.closed ? 's' : 'S'}`);
    }
    opacityOf(1);
    for (const f of masksBefore(masks, Infinity, next)) mask(f);
    for (const t of g.texts) {
      const cos = Math.cos(t.rotation);
      const sin = Math.sin(t.rotation);
      const matrix = `${num(cos * t.hscale)} ${num(sin * t.hscale)} ${num(-sin)} ${num(cos)}`;
      const lines: string[] = [];
      for (const l of t.lines)
        for (const r of l.runs) {
          let map = used.get(r.font);
          if (!map) {
            map = new Map();
            used.set(r.font, map);
          }
          r.gids.forEach((gid, i) => {
            if (!map.has(gid)) map.set(gid, r.chars[i] ?? '');
          });
          const x = l.origin[0] + cos * r.offset;
          const y = l.origin[1] + sin * r.offset;
          lines.push(
            `/F${r.font} ${num(t.size)} Tf ${matrix} ${num(x)} ${num(y)} Tm <${r.gids.map(hex4).join('')}> Tj`,
          );
        }
      if (lines.length)
        ops.push(`BT ${pdfColor(t.color)} rg ${lines.join(' ')} ET`);
    }
    ops.push('Q');
  }
  const content = deflateSync(Buffer.from(ops.join('\n'), 'latin1'));
  const objects: Buffer[] = [];
  const add = (body: Buffer | string) => {
    objects.push(typeof body === 'string' ? Buffer.from(body, 'latin1') : body);
    return objects.length;
  };
  const stream = (dict: string, data: Buffer) =>
    Buffer.concat([
      Buffer.from(`<< ${dict} /Length ${data.length} >>\nstream\n`, 'latin1'),
      data,
      Buffer.from('\nendstream', 'latin1'),
    ]);
  const catalog = add('');
  const pages = add('');
  const pageObj = add('');
  const contents = add(stream('/Filter /FlateDecode', content));
  const fontRefs: string[] = [];
  const names: string[] = [];
  for (const [index, glyphs] of [...used.entries()].sort(
    (p, q) => p[0] - q[0],
  )) {
    const font = fonts[index] as Font;
    const scale = 1000 / font.unitsPerEm;
    const file = add(
      stream(
        `/Filter /FlateDecode /Length1 ${font.bytes.length}`,
        deflateSync(font.bytes),
      ),
    );
    const descriptor = add(
      `<< /Type /FontDescriptor /FontName /${font.name} /Flags 32 /FontBBox [${font.bbox.map((v) => Math.round(v * scale)).join(' ')}] /ItalicAngle 0 /Ascent ${Math.round(font.ascent * scale)} /Descent ${Math.round(font.descent * scale)} /CapHeight ${Math.round(font.capHeight * scale)} /StemV 80 /FontFile2 ${file} 0 R >>`,
    );
    const widths = [...glyphs.keys()]
      .sort((p, q) => p - q)
      .map((g) => `${g} [${Math.round(font.advance(g) * scale)}]`)
      .join(' ');
    const cid = add(
      `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${font.name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${descriptor} 0 R /DW 1000 /W [${widths}] /CIDToGIDMap /Identity >>`,
    );
    const unicode = add(
      stream(
        '/Filter /FlateDecode',
        deflateSync(Buffer.from(toUnicode(glyphs), 'latin1')),
      ),
    );
    const type0 = add(
      `<< /Type /Font /Subtype /Type0 /BaseFont /${font.name} /Encoding /Identity-H /DescendantFonts [${cid} 0 R] /ToUnicode ${unicode} 0 R >>`,
    );
    fontRefs.push(`/F${index} ${type0} 0 R`);
    names.push(font.name);
  }
  const gsRefs = [...states.entries()].map(
    ([v, name]) =>
      `/${name} ${add(`<< /Type /ExtGState /ca ${v} /CA ${v} >>`)} 0 R`,
  );
  objects[catalog - 1] = Buffer.from(
    `<< /Type /Catalog /Pages ${pages} 0 R >>`,
  );
  objects[pages - 1] = Buffer.from(
    `<< /Type /Pages /Kids [${pageObj} 0 R] /Count 1 >>`,
  );
  objects[pageObj - 1] = Buffer.from(
    `<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 ${(w * fit).toFixed(2)} ${(h * fit).toFixed(2)}] /Resources << /Font << ${fontRefs.join(' ')} >>${gsRefs.length ? ` /ExtGState << ${gsRefs.join(' ')} >>` : ''} >> /Contents ${contents} 0 R >>`,
  );
  const parts: Buffer[] = [
    Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1'),
  ];
  let offset = parts[0]?.length ?? 0;
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(offset);
    const chunk = Buffer.concat([
      Buffer.from(`${i + 1} 0 obj\n`),
      body,
      Buffer.from('\nendobj\n'),
    ]);
    parts.push(chunk);
    offset += chunk.length;
  });
  const xref = [
    'xref',
    `0 ${objects.length + 1}`,
    '0000000000 65535 f ',
    ...offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n `),
    'trailer',
    `<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>`,
    'startxref',
    String(offset),
    '%%EOF',
    '',
  ].join('\n');
  parts.push(Buffer.from(xref, 'latin1'));
  return { bytes: Buffer.concat(parts), fitted: fit < 1, fonts: names };
}
