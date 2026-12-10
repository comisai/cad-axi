// Block names as a Revit sheet export writes them: the family and type, an
// element id, then the view the element was drawn in, as in
// `<family> - <type>-<digits or V and digits>-<view>`. Each view gets its own
// block for the same type, so counting a type means grouping its names.
//
// This is a heuristic. A suffix counts as a view when at least VIEW_SUPPORT
// names end in it after an id; a name whose suffix is rarer joins a family
// already found that way. Every other name is a family of its own.

export const VIEW_SUPPORT = 20;

export interface FamilyName {
  family: string;
  /** The view the name ends in, or null when it names none. */
  view: string | null;
}

interface Split {
  family: string;
  view: string;
}

/** Every way to read a name as family, id and view, the earliest id first. */
function splits(name: string): Split[] {
  const out: Split[] = [];
  for (const m of name.matchAll(/(?=-(V?\d+)-)/g)) {
    const family = name.slice(0, m.index);
    const view = name.slice(m.index + 2 + (m[1] as string).length);
    if (family.trim() && view.trim()) out.push({ family, view });
  }
  return out;
}

/** The family and view of each name, keyed by name. */
export function familiesOf(names: readonly string[]): Map<string, FamilyName> {
  const all = new Map(names.map((n) => [n, splits(n)]));
  const support = new Map<string, number>();
  for (const list of all.values())
    for (const view of new Set(list.map((s) => s.view)))
      support.set(view, (support.get(view) ?? 0) + 1);
  const out = new Map<string, FamilyName>();
  const families = new Set<string>();
  const rest: string[] = [];
  for (const [name, list] of all) {
    let best: Split | null = null;
    for (const s of list) {
      const n = support.get(s.view) ?? 0;
      if (n >= VIEW_SUPPORT && (!best || n > (support.get(best.view) ?? 0)))
        best = s;
    }
    if (best) {
      out.set(name, best);
      families.add(best.family);
    } else rest.push(name);
  }
  for (const name of rest) {
    const known = all.get(name)?.find((s) => families.has(s.family));
    out.set(name, known ?? { family: name, view: null });
  }
  return out;
}

/** An element id as it stands before a view: V and digits, or four digits or more. */
const ELEMENT_ID = /^(V\d+|\d{4,})$/;

/** A name read at its last element id, so sizes in the family stay in it. */
function lastIdSplit(name: string): Split | null {
  return (
    splits(name).findLast((s) =>
      ELEMENT_ID.test(
        name.slice(s.family.length + 1, name.length - s.view.length - 1),
      ),
    ) ?? null
  );
}

/**
 * `known`, plus the families that two views of one floor name apart. A
 * drawing with few blocks never has VIEW_SUPPORT names for a view; two
 * regions laid one on the other are evidence enough: a family is grouped
 * when its names in view A and view B end in different views. `a` and `b`
 * are the block names inserted in each view. A name `known` already read
 * keeps that reading.
 */
export function pairViews(
  a: readonly string[],
  b: readonly string[],
  known: ReadonlyMap<string, FamilyName>,
): Map<string, FamilyName> {
  const read = (name: string): FamilyName | null => {
    const found = known.get(name);
    return found?.view ? found : lastIdSplit(name);
  };
  const viewsOf = (names: readonly string[]) => {
    const views = new Map<string, Set<string>>();
    for (const r of names.map(read))
      if (r?.view)
        views.set(r.family, (views.get(r.family) ?? new Set()).add(r.view));
    return views;
  };
  const inA = viewsOf(a);
  const inB = viewsOf(b);
  const out = new Map(known);
  for (const name of new Set([...a, ...b])) {
    const r = read(name);
    if (!r) continue;
    const va = inA.get(r.family);
    const vb = inB.get(r.family);
    if (va && vb && new Set([...va, ...vb]).size > 1) out.set(name, r);
  }
  return out;
}

/** An element id no size is mistaken for: V and digits, or five digits or more. */
const SURE_ID = /^(V\d+|\d{5,})$/;

/**
 * The family of each name for comparing inserts drawn on one place, where a
 * wrong reading would take two items for one. Names are one family only when
 * they differ in nothing but an element id, and in the view when the drawing
 * shows it is one (`familiesOf`). `Valve-2000-PLAN` and `Valve-3000-PLAN` stay
 * apart: those may be sizes. `key` is equal for names of one family.
 */
export function itemFamilies(
  names: readonly string[],
): Map<string, { family: string; key: string }> {
  const known = familiesOf(names);
  return new Map(
    names.map((name) => {
      const r = lastIdSplit(name);
      const id =
        r && name.slice(r.family.length + 1, name.length - r.view.length - 1);
      if (!r || !id || !SURE_ID.test(id))
        return [name, { family: name, key: name }];
      const k = known.get(name);
      const viewKnown = k?.family === r.family && k.view === r.view;
      return [
        name,
        {
          family: r.family,
          key: `${r.family}\u0000${viewKnown ? '' : r.view}`,
        },
      ];
    }),
  );
}
