// Label lines: texts a program wrote as separate pieces on one baseline,
// joined back into the line a person reads. Some programs export a tag such
// as "Ø160-1.0% <system name>" as one text per piece: "Ø", "160", "-", "1.0",
// "%" and the name. Each piece alone states nothing.
//
// Pieces join when they share layer, block, rotation and height, lie on one
// baseline and follow each other closely along it. Every distance is in text
// heights, so the rule does not depend on the drawing's units or scale.
// Pieces are kept in visual order, left to right along the text direction;
// right-to-left words therefore read in the order they are drawn.

import type { P3 } from './drawing.ts';

export interface LinePiece {
  h: string;
  layer: string;
  /** The innermost block it lies in, or null. */
  block: string | null;
  /** The handle of the space's insert it lies in, or null. */
  insert?: string | null;
  text: string;
  at: P3;
  height: number;
  /** Direction of the text, radians. */
  rotation: number;
}

export interface TextLine {
  /** The pieces' text joined by spaces, in visual order. */
  text: string;
  layer: string;
  block: string | null;
  insert: string | null;
  /** Where the first piece is placed. */
  at: P3;
  /** The first piece's height. */
  height: number;
  rotation: number;
  /** Estimated length along the text direction, first piece to last. */
  width: number;
  parts: number;
  /** The handles of the pieces, in visual order. */
  handles: string[];
}

export interface Lines {
  lines: TextLine[];
  /** Pieces that ended up in a line of two or more. */
  joined: number;
  /** Repeated texts at the same point, counted once. */
  duplicates: number;
}

/** Rotations within this many radians are one direction. */
const ROTATION = 0.01;
/** Heights within this fraction of each other are one size. */
const HEIGHT = 0.05;
/** Across the baseline, in text heights. */
const ACROSS = 0.6;
/** The widest gap along the baseline, in text heights. */
const ALONG = 2.5;
/** Two copies of one text closer than this, in drawing units, are one. */
const SAME_POINT = 1;

/** The estimated width of a one-line text, as sizeLabels() estimates it. */
export function textWidth(text: string, height: number): number {
  return [...text.trim()].length * height * 0.7;
}

/** An angle in (-π, π]. Rotation 0, the most common, sits in the middle. */
function angle(a: number): number {
  let r = a % (2 * Math.PI);
  if (r <= -Math.PI) r += 2 * Math.PI;
  if (r > Math.PI) r -= 2 * Math.PI;
  return r;
}

function dropDuplicates<T extends LinePiece>(
  pieces: readonly T[],
): { kept: T[]; duplicates: number } {
  const seen = new Map<string, T[]>();
  const kept: T[] = [];
  let duplicates = 0;
  for (const p of pieces) {
    const cx = Math.floor(p.at[0] / SAME_POINT);
    const cy = Math.floor(p.at[1] / SAME_POINT);
    let copy = false;
    for (let dx = -1; dx <= 1 && !copy; dx++)
      for (let dy = -1; dy <= 1 && !copy; dy++)
        for (const q of seen.get(
          `${p.layer}\u0000${p.text}\u0000${cx + dx},${cy + dy}`,
        ) ?? [])
          if (Math.hypot(q.at[0] - p.at[0], q.at[1] - p.at[1]) <= SAME_POINT) {
            copy = true;
            break;
          }
    if (copy) {
      duplicates++;
      continue;
    }
    const key = `${p.layer}\u0000${p.text}\u0000${cx},${cy}`;
    const list = seen.get(key);
    if (list) list.push(p);
    else seen.set(key, [p]);
    kept.push(p);
  }
  return { kept, duplicates };
}

interface Open {
  first: number;
  rotation: number;
  height: number;
  /** Across position of the first piece. */
  v: number;
  /** Along position where the last piece ends. */
  end: number;
  start: number;
  items: Array<{ index: number; text: string }>;
  text: string;
}

/**
 * Join pieces into lines. `apart` can keep a piece out of a line it would
 * otherwise join, given the line's text so far and the piece's text.
 */
export function joinLines<T extends LinePiece>(
  pieces: readonly T[],
  options: { apart?: (line: string, piece: string) => boolean } = {},
): Lines {
  const { kept, duplicates } = dropDuplicates(pieces);
  const order = new Map(kept.map((p, i) => [p, i]));
  // Pieces that can join: one line of text with a height.
  const groups = new Map<string, T[]>();
  const single: T[] = [];
  for (const p of kept) {
    if (!(p.height > 0) || p.text.includes('\n') || !p.text.trim()) {
      single.push(p);
      continue;
    }
    const key = `${p.layer}\u0000${p.block ?? ''}\u0000${p.insert ?? ''}`;
    const list = groups.get(key);
    if (list) list.push(p);
    else groups.set(key, [p]);
  }
  const made: Array<{ first: number; line: TextLine }> = [];
  const lineOf = (items: T[], rotation: number, width: number): TextLine => {
    const first = items[0] as T;
    return {
      text: items.map((p) => p.text.trim()).join(' '),
      layer: first.layer,
      block: first.block,
      insert: first.insert ?? null,
      at: first.at,
      height: first.height,
      rotation,
      width,
      parts: items.length,
      handles: items.map((p) => p.h),
    };
  };
  for (const p of single)
    made.push({
      first: order.get(p) as number,
      line: lineOf([p], p.rotation, textWidth(p.text, p.height)),
    });
  let joined = 0;
  for (const list of groups.values()) {
    // Directions: pieces within the tolerance of a cluster's first rotation.
    const byRotation = [...list].sort(
      (a, b) => angle(a.rotation) - angle(b.rotation),
    );
    const clusters: T[][] = [];
    for (const p of byRotation) {
      const last = clusters.at(-1);
      if (
        last &&
        angle(p.rotation) - angle((last[0] as T).rotation) <= ROTATION
      )
        last.push(p);
      else clusters.push([p]);
    }
    for (const cluster of clusters) {
      const rotation = angle((cluster[0] as T).rotation);
      const cos = Math.cos(rotation);
      const sin = Math.sin(rotation);
      const placed = cluster
        .map((p) => ({
          p,
          u: p.at[0] * cos + p.at[1] * sin,
          v: -p.at[0] * sin + p.at[1] * cos,
          w: textWidth(p.text, p.height),
        }))
        .sort((a, b) => a.u - b.u || a.v - b.v);
      const open: Open[] = [];
      const closed: Open[] = [];
      for (const x of placed) {
        const h = x.p.height;
        let best: Open | undefined;
        for (let i = open.length - 1; i >= 0; i--) {
          const line = open[i] as Open;
          // A line whose end lies far behind every later piece is done.
          if (x.u - line.end > ALONG * line.height * (1 + HEIGHT)) {
            closed.push(line);
            open.splice(i, 1);
            continue;
          }
          if (Math.abs(h - line.height) > HEIGHT * line.height) continue;
          if (Math.abs(x.v - line.v) > ACROSS * line.height) continue;
          if (x.u - line.end > ALONG * line.height) continue;
          if (options.apart?.(line.text, x.p.text.trim())) continue;
          if (!best || Math.abs(x.v - line.v) < Math.abs(x.v - best.v))
            best = line;
        }
        const index = order.get(x.p) as number;
        if (best) {
          best.items.push({ index, text: x.p.text.trim() });
          best.text = `${best.text} ${x.p.text.trim()}`;
          best.end = Math.max(best.end, x.u + x.w);
        } else
          open.push({
            first: index,
            rotation,
            height: h,
            v: x.v,
            start: x.u,
            end: x.u + x.w,
            items: [{ index, text: x.p.text.trim() }],
            text: x.p.text.trim(),
          });
      }
      for (const line of [...closed, ...open]) {
        const items = line.items.map((i) => kept[i.index] as T);
        if (items.length > 1) joined += items.length;
        made.push({
          first: Math.min(...line.items.map((i) => i.index)),
          line: lineOf(items, line.rotation, line.end - line.start),
        });
      }
    }
  }
  made.sort((a, b) => a.first - b.first);
  return { lines: made.map((m) => m.line), joined, duplicates };
}
