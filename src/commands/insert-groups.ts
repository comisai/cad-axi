// What `query` says of inserts that may stand for one item: the groups that
// src/takeoff/duplicates.ts finds, in words and rows.

import { usage } from '../errors.ts';
import { arraySize, type Instance } from '../model/arrays.ts';
import type { Drawing, Entity } from '../model/drawing.ts';
import { itemFamilies } from '../model/families.ts';
import { boxText } from '../model/viewports.ts';
import type { WorldItem } from '../model/world.ts';
import { plural, type Row } from '../output/views.ts';
import type { Box3, DrawnBoxes } from '../takeoff/boxes.ts';
import {
  type Candidate,
  type Comparison,
  compareInserts,
  DEFAULT_SHARE,
  type Group,
  MAX_COMPARED,
} from '../takeoff/duplicates.ts';
import { at, round, str } from './common.ts';

/** One insert, or one instance of an array, that a command counted or listed. */
export interface Counted extends Candidate {
  handle: string;
  name: string;
  layer: string;
  kind: 'counts' | 'nested';
}

/** Groups printed beside the rows; --save holds every one. */
const SHOWN = 5;
const SHOWN_FULL = 100;
/** Inserts of one group printed; --save holds every one. */
const MEMBERS = 4;
const MEMBERS_FULL = 20;

export function shareOf(values: Parameters<typeof str>[0]): number {
  const raw = str(values, 'overlap-share');
  if (raw === undefined) return DEFAULT_SHARE;
  const n = Number(raw);
  if (!/^\d+(\.\d+)?$/.test(raw) || n < 50 || n > 100)
    throw usage('--overlap-share must be a percentage from 50 to 100.');
  return n / 100;
}

export const boxNumbers = (b: Box3): number[] =>
  [b.x0, b.y0, b.x1, b.y1].map((v) => round(v, 2));

function attributesOf(e: Entity): string {
  return JSON.stringify(
    (e.attribs ?? []).map((a) => [a.tag, a.raw.trim()]).sort(),
  );
}

/** Gathers inserts as a command meets them, and compares them once. */
export class InsertGroups {
  private readonly items: Counted[] = [];
  private readonly families: ReturnType<typeof itemFamilies>;
  private readonly spaces: Map<string, string>;
  private readonly boxes: DrawnBoxes;
  private readonly share: number;
  private tooMany = false;
  private result: Comparison<Counted> | null = null;

  constructor(d: Drawing, boxes: DrawnBoxes, share: number) {
    this.boxes = boxes;
    this.share = share;
    this.families = itemFamilies([...d.blocks.keys()]);
    // An insert inside a block lies in the space of the insert it came by.
    this.spaces = new Map(
      d.entities.filter((e) => e.kind === 'INSERT').map((e) => [e.h, e.owner]),
    );
  }

  /** Whether `n` more can be compared; past the bound none are. */
  room(n: number): boolean {
    if (this.items.length + n > MAX_COMPARED) this.tooMany = true;
    return !this.tooMany;
  }

  add(
    item: WorldItem,
    places: readonly Instance[],
    kind: Counted['kind'],
  ): void {
    const e = item.e;
    const name = e.block as string;
    const family = this.families.get(name) ?? { family: name, key: name };
    const space = this.spaces.get(item.insert ?? e.h) ?? '';
    const { columns, rows } = arraySize(e);
    const handle = item.insert ? `${item.insert}/${e.h}` : e.h;
    const attributes = attributesOf(e);
    for (const p of places)
      this.items.push({
        placement: this.boxes.place(item, p.column, p.row),
        key: `${space}\u0000${family.key}`,
        family: family.family,
        at: p.at,
        attributes,
        handle: columns * rows > 1 ? `${handle}[${p.column},${p.row}]` : handle,
        name,
        layer: item.layer,
        kind,
      });
  }

  get compared(): Comparison<Counted> {
    this.result ??= this.tooMany
      ? {
          groups: [],
          unboxed: 0,
          refused: `there are more than ${MAX_COMPARED} inserts to compare`,
        }
      : compareInserts(this.items, this.boxes, this.share);
    return this.result;
  }

  get duplicates(): Group<Counted>[] {
    return this.compared.groups.filter((g) => g.finding === 'duplicate');
  }

  /** The groups in a sentence and rows, and hints for what they leave open. */
  report(options: { full: boolean; merged: boolean; count: boolean }): {
    head: Row;
    saved: Row;
    help: string[];
  } {
    const { groups, unboxed, refused } = this.compared;
    const percent = `${round(this.share * 100, 2)}%`;
    if (refused) {
      const overlaps = `not checked: ${refused}. Read less with --block, --match or --region`;
      return { head: { overlaps }, saved: { overlaps }, help: [] };
    }
    const extra = this.duplicates.reduce((n, g) => n + g.members.length - 1, 0);
    const others = groups.length - this.duplicates.length;
    const overlaps = [
      extra
        ? `${plural(extra, 'insert')} may be ${extra === 1 ? 'a duplicate' : 'duplicates'}, covering another of the same family by ${percent} or more. ${
            !options.count
              ? '--count --merge-overlaps counts each duplicate group once'
              : options.merged
                ? 'Each duplicate group is counted once'
                : 'All are counted; --merge-overlaps counts each duplicate group once'
          }`
        : `none: no inserts of one family cover each other by ${percent} or more as duplicates do`,
      ...(others
        ? [
            `${plural(others, 'stacked or adjoining group')} always counted in full`,
          ]
        : []),
      ...(unboxed
        ? [
            `${unboxed} ${unboxed === 1 ? 'has' : 'have'} no drawn box and ${unboxed === 1 ? 'was' : 'were'} not compared`,
          ]
        : []),
    ].join('; ');
    const shown = groups.slice(0, options.full ? SHOWN_FULL : SHOWN);
    const fields = (g: Group<Counted>) => ({
      finding: g.finding,
      family: g.members[0]?.family,
      inserts: g.members.length,
      blocks: new Set(g.members.map((m) => m.name)).size,
      covered: Math.floor(g.covered * 100 + 1e-6),
      apart: round(g.apart, 3),
    });
    const layersOf = (g: Group<Counted>) => [
      ...new Set(g.members.map((m) => m.layer)),
    ];
    // A long group is cut here; --save has all of it.
    const most = options.full ? MEMBERS_FULL : MEMBERS;
    const some = <T>(list: readonly T[], text: (v: T) => string) =>
      list.slice(0, most).map(text).join('; ') +
      (list.length > most ? `; and ${list.length - most} more` : '');
    return {
      head: {
        overlaps,
        ...(shown.length
          ? {
              ...(shown.length < groups.length
                ? {
                    overlap_groups_shown: `${shown.length} of ${groups.length}; --save has every group`,
                  }
                : {}),
              overlap_groups: shown.map((g) => ({
                ...fields(g),
                handles: some(g.members, (m) => m.handle),
                at: some(g.members, (m) => at(m.at) as string),
                boxes: some(g.boxes, boxText),
                layers: layersOf(g).join(', '),
              })),
            }
          : {}),
      },
      saved: {
        overlaps,
        overlap_groups: groups.map((g) => ({
          ...fields(g),
          handles: g.members.map((m) => m.handle),
          names: g.members.map((m) => m.name),
          at: g.members.map((m) => m.at),
          boxes: g.boxes.map(boxNumbers),
          layers: layersOf(g),
        })),
      },
      help: [
        ...(extra
          ? [
              'Check a duplicate group before merging it: a section, or a plan exported flat, draws items behind or above one another on one place',
            ]
          : []),
        ...(groups.some((g) => g.finding === 'adjoining')
          ? [
              'Adjoining inserts may be lengths of one item, such as a channel, or items side by side: check the labels beside them before counting items',
            ]
          : []),
      ],
    };
  }
}
