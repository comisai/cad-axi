// Every text a space shows: TEXT, MTEXT and the attribute values of block
// inserts, with inserts opened, each placed in world coordinates and decoded
// beside its stored form.

import { instancePoint, placer } from './arrays.ts';
import type { Attrib, Drawing, Entity, P3 } from './drawing.ts';
import {
  apply,
  applyVec,
  type Mat,
  norm,
  ocs,
  then,
  translate,
} from './geometry.ts';
import {
  type Decoded,
  type DosMode,
  decodeText,
  hasDosGlyphs,
  keyboardStyles,
  mtextPlain,
  unicodeEscapes,
} from './text.ts';
import { type WalkOptions, type WorldItem, walk } from './world.ts';

export interface TextItem {
  h: string;
  kind: 'TEXT' | 'MTEXT' | 'ATTRIB';
  layer: string;
  tag: string | null;
  /** The innermost block it lies in, or null. */
  block: string | null;
  /** The handle of the space's insert it lies in, or null. */
  insert: string | null;
  raw: string;
  text: string;
  decoded: Decoded;
  at: P3;
  height: number;
  rotation: number;
  style: string;
  backwards: boolean;
  hidden: boolean;
  depth: number;
  /** Colour index, by layer and block resolved, and its RGB for a true colour. */
  color: number;
  rgb?: string;
  /** Named plot style, by layer and block resolved. */
  pstyle?: string;
  /** Lineweight, by layer and block resolved. */
  lw?: number;
  /** TEXT and attributes: the alignment point, placed, and the alignment. */
  align?: P3;
  halign?: number;
  valign?: number;
  /** Width factor. */
  wf?: number;
  /** MTEXT: attachment 1 to 9 and the wrapping width, placed. */
  attach?: number;
  width?: number;
  /** MTEXT: a background that masks what lies behind it. */
  mask?: { window: boolean; color: number; rgb?: string; scale: number };
}

function place(
  m: Mat,
  local: Mat,
  at: P3,
  height: number,
  rotation: number,
): { at: P3; height: number; rotation: number } {
  const full = then(local, m);
  const p = apply(full, at);
  const dir = applyVec(full, [Math.cos(rotation), Math.sin(rotation), 0]);
  const up = applyVec(full, [-Math.sin(rotation), Math.cos(rotation), 0]);
  return {
    at: p,
    height: height * norm(up),
    rotation: Math.atan2(dir[1], dir[0]),
  };
}

/** How a text is aligned, its alignment point placed in the world. */
function alignment(
  e: Entity | Attrib,
  kind: TextItem['kind'],
  m: Mat,
  local: Mat,
  placedHeight: number,
  height: number,
): Partial<TextItem> {
  const x = e as Entity;
  const out: Partial<TextItem> = {};
  if (x.wf !== undefined && x.wf > 0) out.wf = x.wf;
  if (kind === 'MTEXT') {
    if (x.attach) out.attach = x.attach;
    if (x.width && x.width > 0 && height > 0)
      out.width = (x.width * placedHeight) / height;
    if (x.bg)
      out.mask = {
        window: (x.bg & 2) !== 0,
        color: x.bg_color ?? 7,
        ...(x.bg_rgb ? { rgb: x.bg_rgb } : {}),
        scale: x.bg_scale && x.bg_scale >= 1 ? x.bg_scale : 1.5,
      };
    return out;
  }
  if (x.halign || x.valign) {
    out.halign = x.halign ?? 0;
    out.valign = x.valign ?? 0;
    if (x.align) out.align = apply(then(local, m), x.align);
  }
  return out;
}

export function collectTexts(
  d: Drawing,
  owners: readonly string[],
  options: WalkOptions = {},
): TextItem[] {
  // Which styles write Hebrew on Latin keys, decided over the whole drawing.
  const samples: Array<{ style: string; raw: string }> = [];
  for (const e of d.entities) {
    if ((e.kind === 'TEXT' || e.kind === 'ATTDEF') && e.raw)
      samples.push({ style: e.style ?? '', raw: e.raw });
    for (const a of e.attribs ?? [])
      samples.push({ style: a.style, raw: a.raw });
  }
  const keyboard = keyboardStyles(d.styles, samples);
  const declaredDos = /^(?:DOS|CP|IBM|ANSI)_?862$/i.test(
    d.header.codepage?.trim() ?? '',
  );
  const legacy = d.header.version < 'AC1021';
  const missingCodepage = d.header.codepage_assumed || !d.header.codepage;
  const shx = new Set(
    d.styles.filter((s) => s.kind === 'shx').map((s) => s.name),
  );
  const mayGuessDos = (style: string) =>
    legacy ? missingCodepage : shx.has(style);
  const dosStyles = new Set(
    samples
      .filter(
        (s) => mayGuessDos(s.style) && hasDosGlyphs(unicodeEscapes(s.raw)),
      )
      .map((s) => s.style),
  );
  for (const e of d.entities) {
    const style = e.style ?? '';
    if (
      e.kind === 'MTEXT' &&
      e.raw &&
      !dosStyles.has(style) &&
      mayGuessDos(style) &&
      mtextPlain(e.raw)
        .split('\n')
        .some((line) => hasDosGlyphs(unicodeEscapes(line)))
    )
      dosStyles.add(style);
  }
  const dosMode = (style: string): DosMode | undefined => {
    if (legacy && declaredDos) return 'declared';
    if (!mayGuessDos(style)) return undefined;
    if (dosStyles.has(style)) return 'known-style';
    return dosStyles.size ? 'known-drawing' : 'guess';
  };
  const backwardsStyle = new Set(
    d.styles.filter((s) => s.backwards).map((s) => s.name),
  );
  const out: TextItem[] = [];
  const add = (
    e: Entity | Attrib,
    kind: TextItem['kind'],
    m: Mat,
    layer: string,
    block: string | null,
    insert: string | null,
    hidden: boolean,
    depth: number,
    color: number,
    rgb: string | undefined,
    item: WorldItem,
  ) => {
    const raw = e.raw ?? '';
    const style = e.style ?? '';
    const view = decodeText(
      raw,
      kind === 'MTEXT',
      kind !== 'MTEXT' && keyboard.has(style),
      dosMode(style),
    );
    // MTEXT is placed in world coordinates; TEXT and attributes in their OCS.
    const local = kind === 'MTEXT' ? ocs(undefined) : ocs(e.n);
    const placed = place(
      m,
      local,
      e.at ?? [0, 0, 0],
      e.height ?? 0,
      e.rot ?? 0,
    );
    out.push({
      h: e.h,
      kind,
      layer,
      tag: 'tag' in e && e.tag ? e.tag : null,
      block,
      insert,
      raw,
      text: view.text,
      decoded: view.decoded,
      at: placed.at,
      height: placed.height,
      rotation: placed.rotation,
      style,
      backwards: e.backwards === true || backwardsStyle.has(style),
      hidden,
      depth,
      color,
      ...(rgb ? { rgb } : {}),
      ...(item.pstyle ? { pstyle: item.pstyle } : {}),
      lw: item.lw,
      ...alignment(e, kind, m, local, placed.height, e.height ?? 0),
    });
  };
  const instancesOf = placer();
  for (const item of walk(d, owners, options)) {
    const e = item.e;
    if (e.kind === 'TEXT' || e.kind === 'MTEXT')
      add(
        e,
        e.kind,
        item.m,
        item.layer,
        item.block,
        item.insert,
        item.hidden,
        item.depth,
        item.color,
        item.rgb,
        item,
      );
    else if (e.kind === 'INSERT' && e.attribs?.length) {
      // An array insert shows its attributes at every column and row.
      const first = instancePoint(e, 0, 0);
      for (const { at } of instancesOf(e)) {
        const m = then(
          translate([at[0] - first[0], at[1] - first[1], at[2] - first[2]]),
          item.m,
        );
        for (const a of e.attribs) {
          const layer =
            item.depth > 0 && a.layer === '0' ? item.layer : a.layer;
          add(
            a,
            'ATTRIB',
            m,
            layer,
            e.block ?? null,
            item.insert,
            item.hidden,
            item.depth,
            item.color,
            item.rgb,
            item,
          );
        }
      }
    }
  }
  return out;
}
