// Block names from building-model exports carry the family and type, an
// element id and the view: `Drain - Type A-1001-PLAN`. One item drawn in two
// views is two blocks; its family is the name without the id and the view.

/** A view suffix counts when at least this many block names share it. */
export const FAMILY_MIN = 20;

export interface Family {
  family: string;
  view: string;
}

/** Each place a name could split into family, `-<id>-` and view. */
function splits(name: string): Family[] {
  const out: Family[] = [];
  for (const m of name.matchAll(/-(?=(\d+|V\d+)-)/g)) {
    const id = m[1] as string;
    const family = name.slice(0, m.index);
    const view = name.slice(m.index + id.length + 2);
    if (family.trim() && view.trim()) out.push({ family, view });
  }
  return out;
}

/**
 * The family and view of each name that ends in `-<digits or V+digits>-<view>`,
 * where at least `min` names share the view. Other names are left out.
 */
export function familiesOf(
  names: Iterable<string>,
  min = FAMILY_MIN,
): Map<string, Family> {
  const unique = [...new Set(names)];
  const count = new Map<string, number>();
  const options = new Map<string, Family[]>();
  for (const name of unique) {
    const found = splits(name);
    options.set(name, found);
    for (const view of new Set(found.map((f) => f.view)))
      count.set(view, (count.get(view) ?? 0) + 1);
  }
  const out = new Map<string, Family>();
  for (const name of unique) {
    const chosen = options
      .get(name)
      ?.find((f) => (count.get(f.view) ?? 0) >= min);
    if (chosen) out.set(name, chosen);
  }
  return out;
}
