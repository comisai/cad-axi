// Hatch patterns and linetypes as the strokes a plot draws. A pattern line
// family repeats a dashed line at its offset across the hatch, and each
// line is cut to the inside of the boundary loops, by the even-odd rule. A
// linetype breaks an outline into its dashes, gaps and dots.

/** A pattern line as stored: angle (radians), base point, offset, dashes. */
export type PatternLine = number[];

type XY = [number, number];

/** A dot is drawn as a dash this long, in units of the pattern's own period. */
const DOT = 1e-3;

/** The intervals of [a, b] a dash pattern draws, from a phase origin at 0. */
function dashed(
  a: number,
  b: number,
  dashes: readonly number[],
  dot: number,
  out: Array<[number, number]>,
  limit: number,
): boolean {
  const period = dashes.reduce((s, d) => s + Math.abs(d), 0);
  if (!dashes.length || !(period > 0)) {
    out.push([a, b]);
    return true;
  }
  if (!dashes.some((d) => d >= 0)) return true;
  if ((b - a) / period > limit) return false;
  for (
    let start = Math.floor(a / period) * period;
    start < b;
    start += period
  ) {
    let at = start;
    for (const d of dashes) {
      const len = Math.abs(d);
      if (d >= 0) {
        const s = Math.max(at, a);
        const e = Math.min(d === 0 ? at + dot : at + len, b);
        if (e > s) {
          out.push([s, e]);
          if (out.length > limit) return false;
        }
      }
      at += len;
    }
  }
  return true;
}

/**
 * The segments a hatch pattern draws inside its loops, in the loops' own
 * coordinates; null when it would take more than `limit` segments.
 */
export function patternSegments(
  loops: readonly (readonly number[][])[],
  lines: readonly PatternLine[],
  limit: number,
): Array<[XY, XY]> | null {
  const edges: Array<[XY, XY]> = [];
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const loop of loops) {
    for (let i = 0; i < loop.length; i++) {
      const p = loop[i] as number[];
      const q = loop[(i + 1) % loop.length] as number[];
      const a: XY = [p[0] ?? 0, p[1] ?? 0];
      const b: XY = [q[0] ?? 0, q[1] ?? 0];
      edges.push([a, b]);
      x0 = Math.min(x0, a[0]);
      y0 = Math.min(y0, a[1]);
      x1 = Math.max(x1, a[0]);
      y1 = Math.max(y1, a[1]);
    }
  }
  if (!edges.length || !Number.isFinite(x0)) return [];
  const out: Array<[XY, XY]> = [];
  for (const line of lines) {
    const [angle = 0, bx = 0, by = 0, ox = 0, oy = 0, ...dashes] = line;
    const d: XY = [Math.cos(angle), Math.sin(angle)];
    const nrm: XY = [-d[1], d[0]];
    const step = ox * nrm[0] + oy * nrm[1];
    const shift = ox * d[0] + oy * d[1];
    if (!(Math.abs(step) > 1e-12)) continue;
    const base = bx * nrm[0] + by * nrm[1];
    const corners = [
      [x0, y0],
      [x1, y0],
      [x0, y1],
      [x1, y1],
    ].map((c) => (c[0] as number) * nrm[0] + (c[1] as number) * nrm[1]);
    const lo = Math.min(...corners);
    const hi = Math.max(...corners);
    const k0 = Math.ceil(Math.min((lo - base) / step, (hi - base) / step));
    const k1 = Math.floor(Math.max((lo - base) / step, (hi - base) / step));
    if (k1 - k0 > limit) return null;
    const period = dashes.reduce((s, v) => s + Math.abs(v), 0);
    const dot = Math.max(period * DOT, Math.abs(step) * DOT);
    for (let k = k0; k <= k1; k++) {
      // This line's origin: the base point moved k offsets.
      const o: XY = [bx + k * ox, by + k * oy];
      const ts: number[] = [];
      for (const [a, b] of edges) {
        // Where the edge crosses the line o + t d.
        const ea = (a[0] - o[0]) * nrm[0] + (a[1] - o[1]) * nrm[1];
        const eb = (b[0] - o[0]) * nrm[0] + (b[1] - o[1]) * nrm[1];
        if ((ea > 0 && eb > 0) || (ea <= 0 && eb <= 0)) continue;
        const f = ea / (ea - eb);
        const px = a[0] + (b[0] - a[0]) * f;
        const py = a[1] + (b[1] - a[1]) * f;
        ts.push((px - o[0]) * d[0] + (py - o[1]) * d[1]);
      }
      ts.sort((p, q) => p - q);
      const spans: Array<[number, number]> = [];
      for (let i = 0; i + 1 < ts.length; i += 2) {
        // Dashes are measured from the line's own origin, moved along the
        // line by k shifts, as the pattern defines them.
        const phase = k * shift;
        const ok = dashed(
          (ts[i] as number) - phase,
          (ts[i + 1] as number) - phase,
          dashes,
          dot,
          spans,
          limit,
        );
        if (!ok) return null;
        for (const s of spans.splice(0)) {
          out.push([
            [o[0] + d[0] * (s[0] + phase), o[1] + d[1] * (s[0] + phase)],
            [o[0] + d[0] * (s[1] + phase), o[1] + d[1] * (s[1] + phase)],
          ]);
          if (out.length > limit) return null;
        }
      }
    }
  }
  return out;
}

/**
 * An outline broken into the dashes of a linetype: lengths in the outline's
 * units, positive a dash, negative a gap, 0 a dot. Null when it would take
 * more than `limit` pieces.
 */
export function dashOutline<P extends number[]>(
  points: readonly P[],
  closed: boolean,
  dashes: readonly number[],
  limit: number,
): P[][] | null {
  const path =
    closed && points.length > 1 ? [...points, points[0] as P] : [...points];
  if (path.length < 2) return [path];
  const lengths: number[] = [0];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1] as P;
    const b = path[i] as P;
    lengths.push(
      (lengths[i - 1] as number) +
        Math.hypot((b[0] ?? 0) - (a[0] ?? 0), (b[1] ?? 0) - (a[1] ?? 0)),
    );
  }
  const total = lengths.at(-1) as number;
  const period = dashes.reduce((s, d) => s + Math.abs(d), 0);
  if (!(total > 0) || !(period > 0)) return [path];
  const spans: Array<[number, number]> = [];
  if (!dashed(0, total, dashes, Math.min(period * DOT, total), spans, limit))
    return null;
  const at = (s: number): P => {
    let i = 1;
    while (i < lengths.length - 1 && (lengths[i] as number) < s) i++;
    const a = path[i - 1] as P;
    const b = path[i] as P;
    const l0 = lengths[i - 1] as number;
    const l1 = lengths[i] as number;
    const f = l1 > l0 ? (s - l0) / (l1 - l0) : 0;
    return a.map((v, j) => v + ((b[j] ?? 0) - v) * f) as P;
  };
  return spans.map(([s, e]) => {
    const piece = [at(s)];
    for (let i = 1; i < path.length - 1; i++)
      if ((lengths[i] as number) > s && (lengths[i] as number) < e)
        piece.push(path[i] as P);
    piece.push(at(e));
    return piece;
  });
}
