// TrueType fonts for plotted text: what a PDF needs to embed one and to
// place its glyphs. A font is read from its file: the character map, the
// advance widths and the vertical metrics. The fonts the package carries
// (Noto Sans and Noto Sans Hebrew, SIL Open Font License, assets/fonts/)
// are the fallback for every text; a TrueType font a text style names is
// used first when it is found and allows embedding.

import { readFileSync } from 'node:fs';

export interface Font {
  /** PostScript name, letters, digits and hyphens only. */
  name: string;
  bytes: Buffer;
  unitsPerEm: number;
  ascent: number;
  descent: number;
  capHeight: number;
  bbox: [number, number, number, number];
  /** The glyph for a code point, or 0 when the font has none. */
  glyph(cp: number): number;
  /** Advance width of a glyph, in font units. */
  advance(gid: number): number;
}

const MAX_FONT_BYTES = 64 * 1024 * 1024;

function tables(b: Buffer): Map<string, { at: number; length: number }> {
  const version = b.readUInt32BE(0);
  if (version !== 0x00010000 && version !== 0x74727565)
    throw new Error('not a TrueType font');
  const count = b.readUInt16BE(4);
  const out = new Map<string, { at: number; length: number }>();
  for (let i = 0; i < count; i++) {
    const r = 12 + i * 16;
    const tag = b.toString('latin1', r, r + 4);
    const at = b.readUInt32BE(r + 8);
    const length = b.readUInt32BE(r + 12);
    if (at + length > b.length) throw new Error('a table lies past the end');
    out.set(tag, { at, length });
  }
  return out;
}

/** Code point to glyph, from a format 4 or 12 subtable. */
function charMap(b: Buffer, at: number): Map<number, number> {
  const count = b.readUInt16BE(at + 2);
  let best = -1;
  let bestRank = -1;
  for (let i = 0; i < count; i++) {
    const r = at + 4 + i * 8;
    const platform = b.readUInt16BE(r);
    const encoding = b.readUInt16BE(r + 2);
    const sub = at + b.readUInt32BE(r + 4);
    const format = b.readUInt16BE(sub);
    const rank =
      format === 12 && (platform === 3 || platform === 0)
        ? 3
        : format === 4 && platform === 3 && encoding === 1
          ? 2
          : format === 4 && platform === 0
            ? 1
            : -1;
    if (rank > bestRank) {
      bestRank = rank;
      best = sub;
    }
  }
  if (best < 0) throw new Error('no Unicode character map');
  const map = new Map<number, number>();
  const format = b.readUInt16BE(best);
  if (format === 12) {
    const groups = b.readUInt32BE(best + 12);
    for (let g = 0; g < groups; g++) {
      const r = best + 16 + g * 12;
      const start = b.readUInt32BE(r);
      const end = Math.min(b.readUInt32BE(r + 4), start + 0x10000);
      const first = b.readUInt32BE(r + 8);
      for (let c = start; c <= end; c++) map.set(c, first + c - start);
    }
    return map;
  }
  const segs = b.readUInt16BE(best + 6) / 2;
  const ends = best + 14;
  const starts = ends + segs * 2 + 2;
  const deltas = starts + segs * 2;
  const ranges = deltas + segs * 2;
  for (let s = 0; s < segs; s++) {
    const end = b.readUInt16BE(ends + s * 2);
    const start = b.readUInt16BE(starts + s * 2);
    const delta = b.readInt16BE(deltas + s * 2);
    const range = b.readUInt16BE(ranges + s * 2);
    for (let c = start; c <= end && c !== 0xffff; c++) {
      let g: number;
      if (range === 0) g = (c + delta) & 0xffff;
      else {
        const r = ranges + s * 2 + range + (c - start) * 2;
        if (r + 2 > b.length) continue;
        g = b.readUInt16BE(r);
        if (g !== 0) g = (g + delta) & 0xffff;
      }
      if (g) map.set(c, g);
    }
  }
  return map;
}

function postScriptName(b: Buffer, at: number | undefined): string | null {
  if (at === undefined) return null;
  const count = b.readUInt16BE(at + 2);
  const strings = at + b.readUInt16BE(at + 4);
  for (let i = 0; i < count; i++) {
    const r = at + 6 + i * 12;
    if (b.readUInt16BE(r + 6) !== 6) continue;
    const platform = b.readUInt16BE(r);
    const length = b.readUInt16BE(r + 8);
    const offset = strings + b.readUInt16BE(r + 10);
    const raw = b.subarray(offset, offset + length);
    const text =
      platform === 1
        ? raw.toString('latin1')
        : Buffer.from(raw).swap16().toString('utf16le');
    const clean = text.replace(/[^A-Za-z0-9-]/g, '');
    if (clean) return clean.slice(0, 63);
  }
  return null;
}

/**
 * Read a TrueType font. Throws when the bytes are not one, and when the
 * font's licence bits forbid embedding it in a document.
 */
export function readFont(bytes: Buffer, fallbackName: string): Font {
  if (bytes.length > MAX_FONT_BYTES) throw new Error('too large');
  const t = tables(bytes);
  const need = (tag: string) => {
    const r = t.get(tag);
    if (!r) throw new Error(`no ${tag} table`);
    return r.at;
  };
  const head = need('head');
  const hhea = need('hhea');
  const hmtx = need('hmtx');
  const maxp = need('maxp');
  const cmap = need('cmap');
  if (!t.has('glyf')) throw new Error('not a TrueType outline font');
  const os2 = t.get('OS/2')?.at;
  // Restricted licence embedding (bit 1) forbids putting it in a PDF.
  if (os2 !== undefined && (bytes.readUInt16BE(os2 + 8) & 0x000f) === 2)
    throw new Error('the font does not allow embedding');
  const unitsPerEm = bytes.readUInt16BE(head + 18) || 1000;
  const bbox: [number, number, number, number] = [
    bytes.readInt16BE(head + 36),
    bytes.readInt16BE(head + 38),
    bytes.readInt16BE(head + 40),
    bytes.readInt16BE(head + 42),
  ];
  const ascent = bytes.readInt16BE(hhea + 4);
  const descent = bytes.readInt16BE(hhea + 6);
  const metrics = bytes.readUInt16BE(hhea + 34);
  const glyphs = bytes.readUInt16BE(maxp + 4);
  let capHeight = Math.round(ascent * 0.7);
  if (os2 !== undefined && bytes.readUInt16BE(os2) >= 2) {
    const c = bytes.readInt16BE(os2 + 88);
    if (c > 0) capHeight = c;
  }
  const map = charMap(bytes, cmap);
  const widths = new Uint16Array(glyphs);
  let last = 0;
  for (let g = 0; g < glyphs; g++) {
    if (g < metrics) last = bytes.readUInt16BE(hmtx + g * 4);
    widths[g] = last;
  }
  return {
    name: postScriptName(bytes, t.get('name')?.at) ?? fallbackName,
    bytes,
    unitsPerEm,
    ascent,
    descent,
    capHeight,
    bbox,
    glyph: (cp) => {
      const g = map.get(cp) ?? 0;
      return g < glyphs ? g : 0;
    },
    advance: (gid) => widths[gid] ?? 0,
  };
}

let bundled: Font[] | null = null;

/** The fonts the package carries: Latin, Greek and Cyrillic, then Hebrew. */
export function bundledFonts(): Font[] {
  if (!bundled) {
    const dir = new URL('../../assets/fonts/', import.meta.url);
    bundled = [
      ['NotoSans-Regular.ttf', 'NotoSans-Regular'],
      ['NotoSansHebrew-Regular.ttf', 'NotoSansHebrew-Regular'],
    ].map(([file, name]) =>
      readFont(readFileSync(new URL(file as string, dir)), name as string),
    );
  }
  return bundled;
}
