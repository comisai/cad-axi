// The order a line of text is drawn in, left to right, from the order it is
// stored in: the Unicode bidirectional algorithm (UAX #9) for one line with
// no explicit embeddings. Hebrew and Arabic letters run right to left;
// numbers and Latin words inside them keep their reading order; brackets
// in a right-to-left run are mirrored. The line's direction is that of its
// first strong letter, as a CAD program draws a single line.

type Bidi = 'L' | 'R' | 'EN' | 'AN' | 'ES' | 'ET' | 'CS' | 'NSM' | 'WS' | 'ON';

const MIRROR: Record<string, string> = {
  '(': ')',
  ')': '(',
  '[': ']',
  ']': '[',
  '{': '}',
  '}': '{',
  '<': '>',
  '>': '<',
  '«': '»',
  '»': '«',
};

function typeOf(cp: number): Bidi {
  if (cp >= 0x30 && cp <= 0x39) return 'EN';
  if (cp >= 0x6f0 && cp <= 0x6f9) return 'EN';
  if ((cp >= 0x660 && cp <= 0x669) || cp === 0x66b || cp === 0x66c) return 'AN';
  // Hebrew points and Arabic marks take the type of the letter before them.
  if (
    (cp >= 0x591 && cp <= 0x5bd) ||
    cp === 0x5bf ||
    cp === 0x5c1 ||
    cp === 0x5c2 ||
    cp === 0x5c4 ||
    cp === 0x5c5 ||
    cp === 0x5c7 ||
    (cp >= 0x610 && cp <= 0x61a) ||
    (cp >= 0x64b && cp <= 0x65f) ||
    (cp >= 0x300 && cp <= 0x36f)
  )
    return 'NSM';
  if (
    (cp >= 0x590 && cp <= 0x8ff) ||
    (cp >= 0xfb1d && cp <= 0xfdff) ||
    (cp >= 0xfe70 && cp <= 0xfeff)
  )
    return 'R';
  if (cp === 0x2b || cp === 0x2d) return 'ES';
  if (
    cp === 0x23 ||
    cp === 0x24 ||
    cp === 0x25 ||
    cp === 0xb0 ||
    cp === 0xb1 ||
    cp === 0x2030 ||
    (cp >= 0x20a0 && cp <= 0x20cf) ||
    cp === 0xa2 ||
    cp === 0xa3 ||
    cp === 0xa5
  )
    return 'ET';
  if (cp === 0x2c || cp === 0x2e || cp === 0x2f || cp === 0x3a || cp === 0xa0)
    return 'CS';
  if (
    cp === 0x20 ||
    cp === 0x09 ||
    cp === 0x3000 ||
    (cp >= 0x2000 && cp <= 0x200a)
  )
    return 'WS';
  const ch = String.fromCodePoint(cp);
  if (/\p{L}|\p{Nd}|\p{Mc}/u.test(ch)) return 'L';
  return 'ON';
}

/** Whether a line holds any right-to-left letter. */
export function hasRtl(text: string): boolean {
  for (const ch of text) {
    const t = typeOf(ch.codePointAt(0) as number);
    if (t === 'R' || t === 'AN') return true;
  }
  return false;
}

/** The characters of one line in the order they are drawn, left to right. */
export function visualOrder(text: string): string {
  const chars = [...text];
  if (!chars.length || !hasRtl(text)) return text;
  const types = chars.map((c) => typeOf(c.codePointAt(0) as number));
  const first = types.find((t) => t === 'L' || t === 'R');
  const para = first === 'R' ? 1 : 0;
  const sos: Bidi = para ? 'R' : 'L';
  const n = types.length;
  // W1: marks take the type before them.
  for (let i = 0; i < n; i++)
    if (types[i] === 'NSM') types[i] = i ? (types[i - 1] as Bidi) : sos;
  // W4: one separator between two numbers of a kind joins them.
  for (let i = 1; i + 1 < n; i++) {
    const t = types[i];
    if (
      (t === 'ES' || t === 'CS') &&
      types[i - 1] === 'EN' &&
      types[i + 1] === 'EN'
    )
      types[i] = 'EN';
    else if (t === 'CS' && types[i - 1] === 'AN' && types[i + 1] === 'AN')
      types[i] = 'AN';
  }
  // W5: currency and percent signs next to a number join it.
  for (let i = 0; i < n; i++) {
    if (types[i] !== 'ET') continue;
    let j = i;
    while (j < n && types[j] === 'ET') j++;
    if ((i > 0 && types[i - 1] === 'EN') || (j < n && types[j] === 'EN'))
      for (let k = i; k < j; k++) types[k] = 'EN';
    i = j - 1;
  }
  // W6: other separators are neutral.
  for (let i = 0; i < n; i++) {
    const t = types[i];
    if (t === 'ES' || t === 'ET' || t === 'CS') types[i] = 'ON';
  }
  // W7: a number after a Latin letter is Latin.
  let strong: Bidi = sos;
  for (let i = 0; i < n; i++) {
    const t = types[i];
    if (t === 'L' || t === 'R') strong = t;
    else if (t === 'EN' && strong === 'L') types[i] = 'L';
  }
  // N1, N2: neutrals take the direction of the text on both sides when it
  // agrees, numbers counting as right-to-left, else the line's.
  const dirOf = (t: Bidi | undefined): 'L' | 'R' | null =>
    t === 'L' ? 'L' : t === 'R' || t === 'EN' || t === 'AN' ? 'R' : null;
  for (let i = 0; i < n; i++) {
    if (types[i] !== 'WS' && types[i] !== 'ON') continue;
    let j = i;
    while (j < n && (types[j] === 'WS' || types[j] === 'ON')) j++;
    const before = i ? dirOf(types[i - 1]) : sos;
    const after = j < n ? dirOf(types[j]) : sos;
    const take: Bidi = before && before === after ? before : sos;
    for (let k = i; k < j; k++) types[k] = take;
    i = j - 1;
  }
  // I1, I2: levels.
  const levels = types.map((t) =>
    para === 0
      ? t === 'R'
        ? 1
        : t === 'EN' || t === 'AN'
          ? 2
          : 0
      : t === 'L' || t === 'EN' || t === 'AN'
        ? 2
        : 1,
  );
  // L1: trailing white space at the line's level.
  for (let i = n - 1; i >= 0 && /\s/.test(chars[i] as string); i--)
    levels[i] = para;
  // L4: mirror brackets at odd levels.
  const shown = chars.map((c, i) =>
    (levels[i] as number) % 2 ? (MIRROR[c] ?? c) : c,
  );
  // L2: reverse runs from the highest level down to the lowest odd one.
  const order = shown.map((_, i) => i);
  const max = Math.max(...levels);
  for (let level = max; level >= 1; level--) {
    for (let i = 0; i < n; i++) {
      if ((levels[order[i] as number] as number) < level) continue;
      let j = i;
      while (j < n && (levels[order[j] as number] as number) >= level) j++;
      const run = order.slice(i, j).reverse();
      order.splice(i, j - i, ...run);
      i = j - 1;
    }
  }
  return order.map((i) => shown[i]).join('');
}
