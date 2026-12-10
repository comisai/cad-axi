// A space's entities in world coordinates, with block inserts opened: each
// entity inside a block is visited once per insert (an array insert once per
// column and row), through nested blocks to a depth of 16, with the layer, colour and linetype AutoCAD would draw it
// with (layer 0 and "by block" take the insert's).

import { AxiError } from '../errors.ts';
import type { Drawing, Entity, Layer } from './drawing.ts';
import { IDENTITY, insertMatrix, type Mat, then } from './geometry.ts';

export const MAX_DEPTH = 16;
/** Entities visited in one walk, inserts opened. */
export const MAX_VISITS = 5_000_000;

export interface WorldItem {
  e: Entity;
  /** Owner coordinates to world coordinates. */
  m: Mat;
  layer: string;
  linetype: string;
  color: number;
  /** The true colour, by layer and block resolved, when there is one. */
  rgb?: string;
  /** The named plot style, by layer and block resolved, when there is one. */
  pstyle?: string;
  /** Hundredths of a millimetre, by layer and block resolved; -3 the default. */
  lw: number;
  /** Transparency in percent, by layer and block resolved: 0 opaque. */
  tr: number;
  /** 0 for an entity of the space itself. */
  depth: number;
  /** The handle of the space's insert this entity lies in, or null. */
  insert: string | null;
  /** The innermost block it lies in, or null. */
  block: string | null;
  /** On a layer that is off or frozen, or inside an insert on a frozen layer. */
  hidden: boolean;
  /** On a frozen layer, or inside an insert on one: as an insert, it shows nothing. */
  frozen: boolean;
}

export interface WalkOptions {
  /** Set false to visit only the entities stored directly in the spaces. */
  inserts?: boolean;
  /**
   * Visit only block inserts, to count them. Inside a block, one that is not
   * shown (an item taken out of an array, a hidden state) is left out.
   */
  references?: boolean;
  /** Open the drawing blocks of dimensions too (for pictures). */
  dimensions?: boolean;
  /**
   * Layers frozen in the view being drawn, as a viewport freezes them: hidden
   * like a layer frozen everywhere, inserts on them included.
   */
  frozen?: ReadonlySet<string>;
}

export function layerMap(d: Drawing): Map<string, Layer> {
  return new Map(d.layers.map((l) => [l.name, l]));
}

export function* walk(
  d: Drawing,
  owners: readonly string[],
  options: WalkOptions = {},
): Generator<WorldItem> {
  const layers = layerMap(d);
  let visits = 0;
  const off = (name: string) => {
    const l = layers.get(name);
    return l ? !l.on || l.frozen : false;
  };
  const frozenHere = options.frozen ?? new Set<string>();
  const frozen = (name: string) =>
    layers.get(name)?.frozen === true || frozenHere.has(name);
  const kept = new Map<string, readonly Entity[]>();
  const childrenOf = (name: string): readonly Entity[] => {
    const all = d.byOwner.get(name) ?? [];
    if (!options.references) return all;
    let found = kept.get(name);
    if (!found) {
      found = all.filter((e) => e.kind === 'INSERT' && !e.invisible);
      kept.set(name, found);
    }
    return found;
  };

  function* inside(
    list: readonly Entity[],
    m: Mat,
    parent: {
      layer: string;
      linetype: string;
      color: number;
      rgb: string | undefined;
      pstyle: string | undefined;
      lw: number;
      tr: number;
      frozen: boolean;
    } | null,
    depth: number,
    insert: string | null,
    block: string | null,
    stack: Set<string>,
  ): Generator<WorldItem> {
    for (const e of list) {
      if (++visits > MAX_VISITS)
        throw new AxiError(
          'too_large',
          'The drawing opens into more entities than this tool reads at once, through its block inserts. Read one region or one layer.',
        );
      const layer = parent && e.layer === '0' ? parent.layer : e.layer;
      const layerInfo = layers.get(layer);
      const linetype =
        e.lt === 'ByBlock' && parent
          ? parent.linetype
          : e.lt === 'ByLayer' || e.lt === 'ByBlock'
            ? (layerInfo?.linetype ?? 'Continuous')
            : e.lt;
      const color =
        e.color === 0 && parent
          ? parent.color
          : e.color === 256
            ? (layerInfo?.color ?? 7)
            : e.color;
      const rgb =
        e.color === 0 && parent
          ? parent.rgb
          : e.color === 256
            ? layerInfo?.rgb
            : e.color === 0
              ? undefined
              : e.rgb;
      const pstyle =
        e.pstyle === 'ByBlock'
          ? parent?.pstyle
          : e.pstyle === undefined
            ? layerInfo?.pstyle
            : e.pstyle;
      const tr =
        e.tr === 100
          ? (parent?.tr ?? 0)
          : e.tr === undefined
            ? (layerInfo?.tr ?? 0)
            : e.tr;
      const lw =
        e.lw === -2 && parent
          ? parent.lw
          : e.lw === undefined || e.lw === -1
            ? (layerInfo?.lw ?? -3)
            : e.lw;
      const hidden =
        off(layer) || frozenHere.has(layer) || (parent?.frozen ?? false);
      const isFrozen = (parent?.frozen ?? false) || frozen(layer);
      yield {
        e,
        m,
        layer,
        linetype,
        color,
        ...(rgb ? { rgb } : {}),
        ...(pstyle ? { pstyle } : {}),
        lw,
        tr,
        depth,
        insert,
        block,
        hidden,
        frozen: isFrozen,
      };
      const name =
        e.kind === 'INSERT' && options.inserts !== false
          ? e.block
          : e.kind === 'DIMENSION' && options.dimensions
            ? e.block
            : undefined;
      if (!name) continue;
      const def = d.blocks.get(name);
      if (
        !def ||
        def.external ||
        def.layout ||
        depth >= MAX_DEPTH ||
        stack.has(name)
      )
        continue;
      const children = childrenOf(name);
      if (!children.length) continue;
      const next = new Set(stack).add(name);
      const own = {
        layer,
        linetype,
        color,
        rgb,
        pstyle,
        lw,
        tr,
        frozen: isFrozen,
      };
      const top = insert ?? e.h;
      if (e.kind === 'DIMENSION') {
        yield* inside(children, m, own, depth + 1, top, name, next);
        continue;
      }
      const cols = Math.max(1, e.cols ?? 1);
      const rows = Math.max(1, e.rows ?? 1);
      for (let c = 0; c < cols; c++)
        for (let r = 0; r < rows; r++)
          yield* inside(
            children,
            then(insertMatrix(e, def.base, c, r), m),
            own,
            depth + 1,
            top,
            name,
            next,
          );
    }
  }

  for (const owner of owners) {
    const own = d.byOwner.get(owner) ?? [];
    yield* inside(
      options.references ? own.filter((e) => e.kind === 'INSERT') : own,
      IDENTITY,
      null,
      0,
      null,
      null,
      new Set([owner]),
    );
  }
}
