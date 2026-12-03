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
