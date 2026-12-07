// A plotted sheet as SVG or PDF, at its paper size, and the colour-dependent
// plot style table (.ctb) that maps each colour index to the colour and
// lineweight it plots with. Nothing from the file goes into either but
// numbers and escaped text: no links, scripts, images or embedded fonts.

import { deflateSync, inflateSync } from 'node:zlib';
import type { P2 } from '../model/drawing.ts';
import type { Box } from '../model/geometry.ts';
import { aciColor } from './svg.ts';

/** A stroke on the sheet, in paper units. */
export interface Ink {
  points: P2[];
  closed: boolean;
  /** #rrggbb */
  color: string;
  /** Line width in paper units. */
  width: number;
}

/** Text on the sheet, in paper units. */
export interface InkText {
  at: P2;
  height: number;
  /** Radians. */
  rotation: number;
  text: string;
  color: string;
}

export interface Page {
  box: Box;
  /** Millimetres per paper unit: 25.4 for inches. */
  mm: number;
  /** The SVG length unit of a paper unit. */
  unit: 'mm' | 'in' | 'px';
}

/** Paper units as a layout states them: 0 inches, 1 millimetres, 2 pixels. */
export function paperUnits(code: number | undefined): {
  mm: number;
  unit: Page['unit'];
  name: string;
} {
  if (code === 0) return { mm: 25.4, unit: 'in', name: 'inches' };
  if (code === 2) return { mm: 25.4 / 96, unit: 'px', name: 'pixels' };
  return { mm: 1, unit: 'mm', name: 'millimetres' };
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
  /** By colour index, 1 to 255. */
  styles: Map<number, PlotStyle>;
}

/** The lineweights a table refers to by index when it lists none of its own. */
const LINEWEIGHTS = [
  0, 0.05, 0.09, 0.1, 0.13, 0.15, 0.18, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5,
  0.53, 0.6, 0.65, 0.7, 0.8, 0.9, 1, 1.06, 1.2, 1.4, 1.58, 2, 2.11,
];

/** The two values a table writes for "use the object's colour". */
const OBJECT_COLORS = new Set([-1, -1006632961]);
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
const MAX_TEXT = 8 * 1024 * 1024;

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

/**
 * Read a colour-dependent plot style table. Throws when the bytes are not
 * one: the caller refuses rather than plot with a table it misread.
 */
export function readCtb(bytes: Buffer): PlotStyleTable {
  const head = bytes.subarray(0, 48).toString('latin1');
  if (!/^PIAFILEVERSION_2\.0,CTBVER1,compress/.test(head))
    throw new Error('not a colour-dependent plot style table');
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
  for (const [k, v] of plotStyles) {
    const index = Number(k);
    if (!(v instanceof Map) || !Number.isInteger(index)) continue;
    if (index < 0 || index > 254) continue;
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
    styles.set(index + 1, style);
  }
  if (!styles.size) throw new Error('no plot styles');
  return { styles };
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
 * index (by layer and block resolved), its true colour if any, and its
 * lineweight in hundredths of a millimetre (-3 the default).
 */
export function plotted(
  table: PlotStyleTable | null,
  index: number,
  rgb: string | undefined,
  lw: number,
): { color: string; mm: number } {
  const aci = index >= 1 && index <= 255 ? index : 7;
  const own = aciColor(aci, rgb);
  const objectMm = lw >= 0 ? lw / 100 : DEFAULT_LINEWEIGHT;
  const style = table?.styles.get(aci);
  if (!style) return { color: own, mm: Math.max(HAIRLINE, objectMm) };
  let c = style.rgb ?? rgbOf(own);
  if (style.grayscale) {
    const l = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
    c = [l, l, l];
  }
  if (style.screen < 100)
    c = c.map((v) => 255 - ((255 - v) * style.screen) / 100) as typeof c;
  return {
    color: hexOf(c),
    mm: Math.max(HAIRLINE, style.lineweight ?? objectMm),
  };
}

// --- Writers ----------------------------------------------------------------

const num = (v: number) => {
  const r = Number((Number.isFinite(v) ? v : 0).toFixed(3));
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

/** CAD text height is the height of a capital; a font's em is about this much taller. */
const EM_PER_CAP = 1 / 0.718;
/** Line spacing of multi-line text, in text heights. */
const LINE_SPACING = 5 / 3;

/** Each line of a text, with its baseline point. */
function textLines(t: InkText): Array<{ at: P2; line: string }> {
  const lines = t.text.split('\n');
  const dx = Math.sin(t.rotation);
  const dy = -Math.cos(t.rotation);
  return lines.map((line, i) => ({
    at: [
      t.at[0] + dx * i * t.height * LINE_SPACING,
      t.at[1] + dy * i * t.height * LINE_SPACING,
    ],
    line,
  }));
}

export function plotSvg(
  inks: readonly Ink[],
  texts: readonly InkText[],
  page: Page,
): string {
  const { box } = page;
  const w = box.x1 - box.x0;
  const h = box.y1 - box.y0;
  const X = (x: number) => num(x - box.x0);
  const Y = (y: number) => num(box.y1 - y);
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${num(w)}${page.unit}" height="${num(h)}${page.unit}" viewBox="0 0 ${num(w)} ${num(h)}">`,
    `<rect width="${num(w)}" height="${num(h)}" fill="#ffffff"/>`,
  ];
  for (const s of inks) {
    if (s.points.length < 2) {
      const p = s.points[0];
      if (p)
        parts.push(
          `<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="${num(s.width / 2)}" fill="${s.color}"/>`,
        );
      continue;
    }
    const d = s.points
      .map((p, i) => `${i ? 'L' : 'M'}${X(p[0])} ${Y(p[1])}`)
      .join('');
    parts.push(
      `<path d="${d}${s.closed ? 'Z' : ''}" fill="none" stroke="${s.color}" stroke-width="${num(s.width)}" stroke-linecap="round" stroke-linejoin="round"/>`,
    );
  }
  for (const t of texts) {
    const size = num(t.height * EM_PER_CAP);
    const angle = num((-t.rotation * 180) / Math.PI);
    for (const { at, line } of textLines(t)) {
      if (!line) continue;
      parts.push(
        `<text x="${X(at[0])}" y="${Y(at[1])}" font-size="${size}" font-family="sans-serif" fill="${t.color}" transform="rotate(${angle} ${X(at[0])} ${Y(at[1])})">${escapeXml(line)}</text>`,
      );
    }
  }
  parts.push('</svg>');
  return `${parts.join('\n')}\n`;
}

/** Points per millimetre. */
const PT = 72 / 25.4;
/** The largest page side PDF readers take, in points: 200 inches. */
export const MAX_PAGE_PT = 14_400;

/** A string in a PDF text operator: Latin-1 text only, the rest as "?". */
function pdfString(s: string): { text: string; missing: boolean } {
  let missing = false;
  let out = '';
  for (const ch of s) {
    const c = ch.codePointAt(0) as number;
    if (c < 0x20 || (c >= 0x7f && c < 0xa0) || c > 0xff) {
      missing = true;
      out += '?';
    } else if (ch === '(' || ch === ')' || ch === '\\') out += `\\${ch}`;
    else out += ch;
  }
  return { text: out, missing };
}

const pdfColor = (hex: string) =>
  rgbOf(hex)
    .map((c) => num(Math.round((c / 255) * 1000) / 1000))
    .join(' ');

export interface Pdf {
  bytes: Buffer;
  /** Texts with characters the PDF's built-in font does not hold. */
  missing: number;
  /** Page points per paper unit. */
  scale: number;
  /** Whether the page was made smaller to fit the largest PDF page. */
  fitted: boolean;
}

export function plotPdf(
  inks: readonly Ink[],
  texts: readonly InkText[],
  page: Page,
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
  let stroke = '';
  let width = Number.NaN;
  for (const s of inks) {
    if (!s.points.length) continue;
    const c = pdfColor(s.color);
    if (c !== stroke) ops.push(`${c} RG`);
    stroke = c;
    if (s.width !== width) ops.push(`${num(s.width)} w`);
    width = s.width;
    const [first, ...rest] = s.points as [P2, ...P2[]];
    const path = [`${num(first[0])} ${num(first[1])} m`];
    // A point is drawn as a dot: a line of no length with round caps.
    if (!rest.length) rest.push(first);
    for (const p of rest) path.push(`${num(p[0])} ${num(p[1])} l`);
    ops.push(`${path.join(' ')} ${s.closed ? 's' : 'S'}`);
  }
  let missing = 0;
  for (const t of texts) {
    const size = num(t.height * EM_PER_CAP);
    const cos = num(Math.cos(t.rotation));
    const sin = num(Math.sin(t.rotation));
    const msin = num(-Math.sin(t.rotation));
    let lacks = false;
    for (const { at, line } of textLines(t)) {
      if (!line) continue;
      const s = pdfString(line);
      lacks ||= s.missing;
      ops.push(
        `BT ${pdfColor(t.color)} rg /F1 ${size} Tf ${cos} ${sin} ${msin} ${cos} ${num(at[0])} ${num(at[1])} Tm (${s.text}) Tj ET`,
      );
    }
    if (lacks) missing++;
  }
  const content = deflateSync(Buffer.from(ops.join('\n'), 'latin1'));
  const objects: Buffer[] = [
    Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),
    Buffer.from('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),
    Buffer.from(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${(w * fit).toFixed(2)} ${(h * fit).toFixed(2)}] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>`,
    ),
    Buffer.concat([
      Buffer.from(
        `<< /Length ${content.length} /Filter /FlateDecode >>\nstream\n`,
      ),
      content,
      Buffer.from('\nendstream'),
    ]),
    Buffer.from(
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    ),
  ];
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
    `<< /Size ${objects.length + 1} /Root 1 0 R >>`,
    'startxref',
    String(offset),
    '%%EOF',
    '',
  ].join('\n');
  parts.push(Buffer.from(xref, 'latin1'));
  return { bytes: Buffer.concat(parts), missing, scale: k, fitted: fit < 1 };
}
