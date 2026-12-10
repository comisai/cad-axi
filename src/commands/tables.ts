// `layers`, `blocks`, `texts` and `query`: what a drawing holds, by name.

import type { CommandInput } from '../cli/table.ts';
import { AxiError, usage } from '../errors.ts';
import {
  arraySize,
  holdsArrays,
  type Instance,
  instanceCount,
  placer,
} from '../model/arrays.ts';
import {
  type Drawing,
  type Entity,
  layoutOf,
  type P3,
  spaceBlocks,
} from '../model/drawing.ts';
import { familiesOf, VIEW_SUPPORT } from '../model/families.ts';
import {
  apply,
  type Box,
  IDENTITY,
  lengthIn,
  ocs,
  polylinePoint,
  primLength,
} from '../model/geometry.ts';
import { joinLines } from '../model/lines.ts';
import { collectTexts, type TextItem } from '../model/texts.ts';
import { insertScale } from '../model/unit-evidence.ts';
import { metres, unitsOf } from '../model/units.ts';
import { boxText, type ViewportView, viewportsOf } from '../model/viewports.ts';
import { type WorldItem, walk } from '../model/world.ts';
import { countLine, listOutput, plural, type Row } from '../output/views.ts';
import { DrawnBoxes } from '../takeoff/boxes.ts';
import {
  CURVES,
  elevationFields,
  elevationOf,
  lengthMode,
  piecesOf,
  worldPrims,
} from '../takeoff/lengths.ts';
import {
  at,
  layerState,
  list,
  load,
  parseBox,
  pickLayer,
  positiveInt,
  regionOf,
  round,
  save,
  spaceOf,
  str,
} from './common.ts';
import { boxNumbers, InsertGroups, shareOf } from './insert-groups.ts';
import { referenceFields } from './references.ts';

function fileArg(input: CommandInput): string {
  const file = input.positionals[0];
  if (!file) throw usage('Missing <file>.');
  return file;
}

/** A case-insensitive pattern from --match, bounded so it cannot run away. */
export function matcher(input: CommandInput): RegExp | null {
  const m = str(input.values, 'match');
  if (m === undefined) return null;
  if ([...m].length > 200) throw usage('--match is limited to 200 characters.');
  try {
    return new RegExp(m, 'iu');
  } catch {
    throw usage('--match is not a valid regular expression.');
  }
}

export async function layers(input: CommandInput): Promise<string> {
  const { drawing: d } = await load(input, fileArg(input), true);
  const units = unitsOf(d.header.insunits, str(input.values, 'units'));
  const { owners, name: space } = spaceOf(d, input.values);
  const region = regionOf(input.values);
  const match = str(input.values, 'match')?.toLowerCase();
  const selectedLayers = d.layers.filter(
    (l) => match === undefined || l.name.toLowerCase().includes(match),
  );
  const spatial = input.values['3d'] === true;
  const { pieces, elevation } = piecesOf(d, owners, region, {
    all: true,
    spatial,
    ...(match === undefined
      ? {}
      : { layers: new Set(selectedLayers.map((l) => l.name)) }),
  });
  const length = new Map<string, number>();
  for (const p of pieces)
    length.set(p.item.layer, (length.get(p.item.layer) ?? 0) + p.length);
  const all = selectedLayers
    .map((l) => {
      const raw = length.get(l.name) ?? 0;
      return {
        name: l.name,
        state: layerState(l),
        color: l.rgb ?? l.color,
        entities: l.entities,
        length:
          units.metres === null ? round(raw, 3) : metres(raw * units.metres),
        linetype: l.linetype,
      };
    })
    .sort(
      (a, b) =>
        b.length - a.length ||
        b.entities - a.entities ||
        a.name.localeCompare(b.name),
    );
  const limit = positiveInt(input.values, 'limit', 20);
  const full = input.values.full === true;
  const shown = full ? all : all.slice(0, limit);
  const geometry = {
    length_mode: lengthMode(spatial),
    ...elevationFields(elevation),
  };
  const saved = save(input.io, str(input.values, 'save'), {
    ...geometry,
    layers: all,
  });
  const unit =
    units.metres === null
      ? 'drawing units (the file states none)'
      : `metres, from ${units.name} (${units.basis === 'file' ? 'stated by the file' : 'given'})`;
  return listOutput({
    key: 'layers',
    summary: all.length
      ? `${shown.length} of ${all.length} layers`
      : `0 layers match; the drawing has ${d.layers.length}`,
    head: {
      space,
      lengths: unit,
      ...geometry,
      ...(region ? { region: str(input.values, 'region') } : {}),
      ...(saved ? { saved } : {}),
    },
    rows: shown,
    columns: full
      ? ['name', 'state', 'color', 'entities', 'length', 'linetype']
      : ['name', 'state', 'color', 'entities', 'length'],
    help: all.length
      ? [
          'Run `cad-axi measure <file> --layer <layer>` for lengths with what is in blocks shown apart',
          'Run `cad-axi texts <file> --layer <layer>` for the text on one layer',
        ]
      : ['Run `cad-axi layers <file>` without --match for every layer'],
    full,
    narrower: '--match or --limit',
  });
}

const IN_MODEL =
  'inserts: references stored anywhere, block definitions included, an array as columns x rows. in_model: how many model space shows, through arrays and nested blocks';
const NOT_PLACED =
  'in_model is not given: the drawing opens into more nested inserts than this tool reads at once';

/** How often each block shows in model space, or null when too many to read. */
function placedInModel(d: Drawing): Map<string, number> | null {
  const out = new Map<string, number>();
  try {
    for (const { e } of walk(d, spaceBlocks(d, 'model'), { references: true }))
      if (e.block) out.set(e.block, (out.get(e.block) ?? 0) + instanceCount(e));
  } catch (error) {
    if (error instanceof AxiError && error.code === 'too_large') return null;
    throw error;
  }
  return out;
}

export async function blocks(input: CommandInput): Promise<string> {
  const by = str(input.values, 'by');
  if (by !== undefined && by !== 'family')
    throw usage('--by takes family: block names grouped by family and view.');
  const { path, drawing: d } = await load(input, fileArg(input), true);
  const inserts = new Map<string, number>();
  for (const e of d.entities)
    if (e.kind === 'INSERT' && e.block)
      inserts.set(e.block, (inserts.get(e.block) ?? 0) + instanceCount(e));
  const nested = input.values.nested === true || holdsArrays(d);
  const placed = nested ? placedInModel(d) : null;
  const withAll = input.values.all === true;
  const match = str(input.values, 'match')?.toLowerCase();
  const rows = [...d.blocks.values()]
    .filter((b) => !b.layout && (withAll || !b.anonymous))
    .filter((b) => match === undefined || b.name.toLowerCase().includes(match))
    .map((b) => ({
      name: b.name,
      kind: b.external
        ? b.overlay
          ? 'xref overlay'
          : 'xref'
        : b.anonymous
          ? 'anonymous'
          : 'block',
      inserts: inserts.get(b.name) ?? 0,
      ...(nested
        ? { in_model: placed ? (placed.get(b.name) ?? 0) : null }
        : {}),
      entities: b.entities,
      attributes: b.attributes.join(', ') || null,
      ...(b.external ? referenceFields(path, b) : {}),
    }))
    .sort((a, b) => b.inserts - a.inserts || a.name.localeCompare(b.name));
  const limit = positiveInt(input.values, 'limit', 20);
  const full = input.values.full === true;
  if (by) return familyOutput(input, rows, nested, limit, full);
  const shown = full ? rows : rows.slice(0, limit);
  const saved = save(input.io, str(input.values, 'save'), { blocks: rows });
  const differs = nested && rows.some((r) => r.in_model !== r.inserts);
  return listOutput({
    key: 'blocks',
    summary: rows.length
      ? `${shown.length} of ${rows.length} blocks`
      : '0 blocks',
    head: {
      ...(differs ? { counted: placed ? IN_MODEL : NOT_PLACED } : {}),
      ...(saved ? { saved } : {}),
    },
    rows: shown,
    columns: [
      'name',
      'kind',
      'inserts',
      ...(differs ? ['in_model'] : []),
      'entities',
      'attributes',
      ...(full && shown.some((row) => 'file' in row)
        ? ['file', 'folder', 'availability']
        : []),
    ],
    help: rows.length
      ? [
          'Run `cad-axi query <file> --block <name>` for where one block is inserted',
          'Run `cad-axi texts <file> --match <tag value>` for attribute values',
        ]
      : ['Run `cad-axi blocks <file> --all` to include anonymous blocks'],
    full,
    narrower: '--match or --limit',
  });
}

export async function texts(input: CommandInput): Promise<string> {
  const { drawing: d } = await load(input, fileArg(input), true);
  const { owners, name: space } = spaceOf(d, input.values, true);
  const region = regionOf(input.values);
  const wanted = new Set(
    list(input.values, 'layer').map((l) => pickLayer(d, l)),
  );
  const match = matcher(input);
  const placed = collectTexts(d, owners).filter(
    (t) =>
      (!wanted.size || wanted.has(t.layer)) &&
      (!region ||
        (t.at[0] >= region.x0 &&
          t.at[0] <= region.x1 &&
          t.at[1] >= region.y0 &&
          t.at[1] <= region.y1)) &&
      t.text !== '',
  );
  const full = input.values.full === true;
  const limit = positiveInt(input.values, 'limit', 20);
  if (input.values.lines === true)
    return textLines(input, space, placed, match, { full, limit });
  const items = placed.filter(
    (t) => !match || match.test(t.text) || match.test(t.raw),
  );
  const shown = full ? items : items.slice(0, limit);
  const styles = new Map(d.styles.map((s) => [s.name, s]));
  const row = (t: TextItem): Row => ({
    h: t.h,
    layer: t.layer,
    text: t.text,
    at: at(t.at),
    block: t.tag ? `${t.block ?? 'attribute'}: ${t.tag}` : t.block,
    ...(full
      ? {
          kind: t.kind,
          raw: t.raw,
          height: round(t.height, 3),
          style: t.style,
          font: styles.get(t.style)?.font ?? null,
          font_kind: styles.get(t.style)?.kind ?? null,
          backwards: t.backwards ? 'yes' : null,
          decoded: t.decoded,
        }
      : {}),
  });
  const saved = save(input.io, str(input.values, 'save'), {
    texts: items.map((t) => ({ ...t, at: t.at })),
  });
  const keyboard = items.filter((t) => t.decoded === 'keyboard').length;
  const dos = items.filter((t) => t.decoded === 'dos-hebrew').length;
  const notes = [
    keyboard
      ? `${keyboard} texts were typed on Latin keys for a Hebrew stroke font and are shown decoded`
      : '',
    dos ? `${dos} texts were decoded as DOS Hebrew` : '',
  ].filter(Boolean);
  return listOutput({
    key: 'texts',
    summary: items.length
      ? `${shown.length} of ${items.length} texts`
      : '0 texts match',
    head: {
      space,
      ...(notes.length
        ? {
            note: `${notes.join('. ')}. Use --full to see the raw text and decoding rule.`,
          }
        : {}),
      ...(saved ? { saved } : {}),
    },
    rows: shown.map(row),
    columns: full
      ? [
          'h',
          'layer',
          'text',
          'at',
          'block',
          'kind',
          'raw',
          'height',
          'style',
          'font',
          'font_kind',
          'backwards',
          'decoded',
        ]
      : ['h', 'layer', 'text', 'at', 'block'],
    help: items.length
      ? [
          'Run `cad-axi texts <file> --match <regex>` to find one label',
          'Run `cad-axi texts <file> --full` for each text as stored, with its style and font',
        ]
      : [
          'Run `cad-axi texts <file> --space all` to include paper space layouts',
          'Run `cad-axi texts <file>` without filters for every text',
        ],
    full,
    narrower: '--layer, --match, --region or --limit',
  });
}

/** `texts --lines`: the texts joined into the lines a person reads. */
function textLines(
  input: CommandInput,
  space: string,
  placed: readonly TextItem[],
  match: RegExp | null,
  options: { full: boolean; limit: number },
): string {
  const { full, limit } = options;
  const joined = joinLines(placed);
  const lines = joined.lines.filter((l) => !match || match.test(l.text));
  const shown = full ? lines : lines.slice(0, limit);
  const saved = save(input.io, str(input.values, 'save'), {
    lines: lines.map((l) => ({
      text: l.text,
      layer: l.layer,
      block: l.block,
      at: l.at,
      height: l.height,
      rotation: l.rotation,
      parts: l.parts,
      handles: l.handles,
    })),
  });
  const pieces = lines.filter((l) => l.parts > 1);
  return listOutput({
    key: 'lines',
    summary: lines.length
      ? `${shown.length} of ${lines.length} lines`
      : '0 lines match',
    head: {
      space,
      joined: `${joined.joined} texts joined into ${joined.lines.filter((l) => l.parts > 1).length} lines; texts on one baseline with the same layer, block, rotation and height, at most 2.5 text heights apart`,
      ...(pieces.length
        ? {
            order:
              'pieces left to right along the text, as drawn; right-to-left words read in drawn order',
          }
        : {}),
      ...(joined.duplicates
        ? {
            duplicates: `${joined.duplicates} repeated texts at the same point counted once`,
          }
        : {}),
      ...(saved ? { saved } : {}),
    },
    rows: shown.map((l) => ({
      layer: l.layer,
      text: l.text,
      at: at(l.at),
      height: round(l.height, 3),
      parts: l.parts,
      handles: l.handles.join(','),
      ...(full ? { block: l.block } : {}),
    })),
    columns: full
      ? ['layer', 'text', 'at', 'height', 'parts', 'handles', 'block']
      : ['layer', 'text', 'at', 'height', 'parts', 'handles'],
    help: lines.length
      ? [
          'Run `cad-axi texts <file> --lines --match <regex>` to find one label',
          'Run `cad-axi query <file> --handle <h>` for one piece',
        ]
      : ['Run `cad-axi texts <file> --lines` without filters for every line'],
    full,
    narrower: '--layer, --match, --region or --limit',
  });
}

/** One place to show for an entity: its start, centre or insert point. */
function anchor(e: Entity): readonly number[] | undefined {
  if (e.a) return e.a;
  if (e.c) return e.c;
  if (e.at)
    return e.kind === 'TEXT' || e.kind === 'ATTDEF' || e.kind === 'INSERT'
      ? apply(ocs(e.n), e.at)
      : e.at;
  const p = e.pts?.[0];
  if (p) return apply(e.d3 ? IDENTITY : ocs(e.n), polylinePoint(e, p));
  return undefined;
}

function vertexFields(e: Entity): Row {
  if (e.kind === 'LINE' && e.a && e.b) return { vertices: [e.a, e.b] };
  if (e.kind !== 'LWPOLYLINE' && e.kind !== 'POLYLINE') return {};
  const frame = e.d3 ? IDENTITY : ocs(e.n);
  return {
    vertices: e.pts?.map((p) => apply(frame, polylinePoint(e, p))),
    closed: e.closed,
    ...(e.d3 ? {} : { bulges: e.bulges, normal: e.n ?? [0, 0, 1] }),
  };
}

function detail(
  d: Drawing,
  e: Entity,
  length: number | null,
  z: string,
  scale: P3 | undefined,
  view: ViewportView | undefined,
  box: Box | null,
): string | null {
  if (length !== null && e.kind !== 'CIRCLE')
    return `length ${round(length, 3)}${z}`;
  if (e.kind === 'CIRCLE' && e.r !== undefined)
    return `radius ${round(e.r, 3)}${z}`;
  if (e.kind === 'INSERT') {
    const block = e.block ? d.blocks.get(e.block) : undefined;
    const units = unitsOf(block?.units ?? 0, undefined).name ?? 'not stated';
    return [
      ...(scale ? [`scale ${scale.join(',')}`] : []),
      `block ${e.block ?? ''}`,
      ...(block?.external ? [`reference units ${units}`] : []),
      ...(e.attribs?.length ? [`${e.attribs.length} attributes`] : []),
      ...(box ? [`box ${boxText(box)}`] : []),
    ].join(', ');
  }
  if (e.kind === 'DIMENSION') {
    const m = e.measurement;
    return [
      m === undefined
        ? 'measurement unavailable'
        : e.measurement_kind === 'length'
          ? `drawn ${round(m, 6)}`
          : `measurement ${round(m, 6)}${e.measurement_kind === 'angle' ? ' rad' : ''}`,
      ...(e.dimension_factor === undefined
        ? []
        : [`display factor ${e.dimension_factor}`]),
      ...(e.dimension_suffix ? [`style suffix ${e.dimension_suffix}`] : []),
      `text ${e.text || '<>'}`,
    ].join(', ');
  }
  if (e.kind === 'VIEWPORT') {
    const layout = layoutOf(d, e.owner);
    const ratio = view?.ratio;
    return [
      ...(layout ? [layout] : []),
      ...(e.w !== undefined && e.ht !== undefined
        ? [`paper ${round(e.w, 3)} × ${round(e.ht, 3)}`]
        : []),
      ...(view?.paperView
        ? ["the layout's paper view"]
        : [
            ...(e.view_height === undefined
              ? []
              : [`view height ${round(e.view_height, 3)}`]),
            ...(ratio === undefined
              ? []
              : [
                  `paper/model ${Number(ratio.toPrecision(8))}`,
                  `scale ${view?.scale}`,
                ]),
            view?.viewBox
              ? `view box ${boxText(view.viewBox)}`
              : `view box not given: ${view?.reason ?? 'unknown'}`,
          ]),
    ].join(', ');
  }
  if (e.raw !== undefined) return [...e.raw].slice(0, 40).join('');
  if (e.unknown || e.proxy)
    return 'not read: an object this engine does not model';
  return null;
}

/** The size of an array insert, in words. */
function arrayText(e: Entity): string {
  const { columns, rows } = arraySize(e);
  return `array ${columns} x ${rows} (columns x rows)`;
}

function insideBox(p: readonly number[] | undefined, box: Box): boolean {
  const [x, y] = p ?? [];
  return (
    x !== undefined &&
    y !== undefined &&
    x >= box.x0 &&
    x <= box.x1 &&
    y >= box.y0 &&
    y <= box.y1
  );
}

/** `blocks --by family`: names grouped by family, with inserts per view. */
function familyOutput(
  input: CommandInput,
  blockRows: ReadonlyArray<{
    name: string;
    inserts: number;
    in_model?: number | null;
  }>,
  nested: boolean,
  limit: number,
  full: boolean,
): string {
  const named = familiesOf(blockRows.map((b) => b.name));
  const families = new Map<
    string,
    {
      names: string[];
      views: Map<string, number>;
      inserts: number;
      in_model: number | null;
    }
  >();
  const views = new Map<string, { blocks: number; inserts: number }>();
  for (const b of blockRows) {
    const { family, view } = named.get(b.name) ?? {
      family: b.name,
      view: null,
    };
    const f = families.get(family) ?? {
      names: [],
      views: new Map<string, number>(),
      inserts: 0,
      in_model: 0,
    };
    families.set(family, f);
    f.names.push(b.name);
    f.inserts += b.inserts;
    f.in_model =
      f.in_model === null || b.in_model === null
        ? null
        : f.in_model + (b.in_model ?? 0);
    if (view === null) continue;
    f.views.set(view, (f.views.get(view) ?? 0) + b.inserts);
    const v = views.get(view) ?? { blocks: 0, inserts: 0 };
    views.set(view, v);
    v.blocks += 1;
    v.inserts += b.inserts;
  }
  const byCount = <T>(m: Map<string, T>, n: (v: T) => number) =>
    [...m].sort((a, b) => n(b[1]) - n(a[1]) || a[0].localeCompare(b[0]));
  const rows = byCount(families, (f) => f.inserts).map(([family, f]) => {
    const perView = byCount(f.views, (n) => n);
    return {
      family,
      views: perView.length
        ? perView.map(([v, n]) => `${v}: ${n}`).join(', ')
        : null,
      view_inserts: perView.length ? Object.fromEntries(perView) : null,
      inserts: f.inserts,
      ...(nested ? { in_model: f.in_model } : {}),
      blocks: f.names.length,
      names: f.names,
    };
  });
  const viewRows = byCount(views, (v) => v.blocks).map(([view, v]) => ({
    view,
    ...v,
  }));
  const shown = full ? rows : rows.slice(0, limit);
  const saved = save(input.io, str(input.values, 'save'), {
    views: viewRows,
    families: rows.map(({ view_inserts, ...r }) => ({
      ...r,
      views: view_inserts,
    })),
  });
  const differs = nested && rows.some((r) => r.in_model !== r.inserts);
  return listOutput({
    key: 'families',
    summary: `${countLine(shown.length, rows.length, 'family', 'families')} from ${plural(blockRows.length, 'block')}, ${plural(viewRows.length, 'view')}`,
    head: {
      views: viewRows,
      ...(differs
        ? {
            counted: blockRows.some((b) => b.in_model === null)
              ? NOT_PLACED
              : IN_MODEL,
          }
        : {}),
      ...(saved ? { saved } : {}),
    },
    rows: shown.map((r) => ({ ...r, names: r.names.join('; ') })),
    columns: [
      'family',
      'views',
      'inserts',
      ...(differs ? ['in_model'] : []),
      'blocks',
      ...(full ? ['names'] : []),
    ],
    help: [
      `A family is a block name without its trailing -<id>-<view>. A view is a suffix ${VIEW_SUPPORT} or more names share, or any suffix of a family found that way. This is a guess from names: check them with --full`,
      'Run `cad-axi query <file> --count --match <family> --region <view box>` to count one view on the sheet',
    ],
    full,
    narrower: '--match or --limit',
  });
}

/** Places listed for one array insert in `query`; a larger one gives none. */
const MAX_LISTED_POINTS = 10_000;

// Count mode can return a row for every block and region pair, even for an empty drawing.
const MAX_BLOCK_COUNTS = 100_000;

export async function query(input: CommandInput): Promise<string> {
  const limit = positiveInt(input.values, 'limit', 20);
  const full = input.values.full === true;
  const count = input.values.count === true;
  const blocks = new Set(list(input.values, 'block'));
  const regions = [...new Set(list(input.values, 'region'))].map((region) => ({
    region,
    box: parseBox(region, 'region'),
  }));
  const matches = [...new Set(list(input.values, 'match'))];
  for (const m of matches) {
    if (!m.trim()) throw usage('--match needs some text of a block name.');
    if ([...m].length > 200)
      throw usage('--match is limited to 200 characters.');
  }
  if (input.values.nested === true && !count)
    throw usage('--nested adds to --count: give both.');
  const merge = input.values['merge-overlaps'] === true;
  if (merge && !count)
    throw usage('--merge-overlaps changes --count: give both.');
  const share = shareOf(input.values);
  if (count && !blocks.size && !matches.length)
    throw usage('--count needs at least one --block <name> or --match <text>.');
  if (count && blocks.size * Math.max(1, regions.length) > MAX_BLOCK_COUNTS)
    throw usage(
      `--count takes up to ${MAX_BLOCK_COUNTS} block and region pairs.`,
    );
  const lowered = matches.map((m) => m.toLowerCase());
  const matchedBy = new Map<string, string[]>();
  /** The --match texts a block name holds, case ignored. */
  const matching = (name: string): string[] => {
    let hit = matchedBy.get(name);
    if (!hit) {
      const lower = name.toLowerCase();
      hit = matches.filter((_, i) => lower.includes(lowered[i] as string));
      matchedBy.set(name, hit);
    }
    return hit;
  };
  const picked = (name: string | undefined) =>
    name !== undefined &&
    (blocks.has(name) || (matches.length > 0 && matching(name).length > 0));
  const types = new Set(list(input.values, 'type').map((t) => t.toUpperCase()));
  const layers = list(input.values, 'layer');
  if (layers.some((layer) => !layer.trim()))
    throw usage('A layer name is missing.');
  const handles = new Set(
    list(input.values, 'handle').map((h) => h.toUpperCase()),
  );
  for (const h of handles)
    if (!/^[0-9A-F]{1,16}$/.test(h))
      throw usage('--handle takes a hexadecimal handle, as `query` prints it.');
  const { drawing: d } = await load(input, fileArg(input), true);
  const { owners, name: space } = spaceOf(d, input.values, true);
  const wanted = new Set(layers.map((l) => pickLayer(d, l)));
  for (const b of blocks)
    if (!d.blocks.has(b))
      throw new AxiError(
        'unknown_block',
        'The drawing defines no block by that name. Run `cad-axi blocks <file>` for the names.',
      );
  const withNested = count && (input.values.nested === true || holdsArrays(d));
  const countRegions = count
    ? (regions.length ? regions : [{ region: null, box: null }]).map((r) => ({
        ...r,
        counts: new Map<string, number>(),
        nested: new Map<string, number>(),
        /** The duplicates among them, beyond the one each group stands for. */
        extra: {
          counts: new Map<string, number>(),
          nested: new Map<string, number>(),
        },
      }))
    : [];
  const missingHandles = new Set(handles);
  const rows: Array<Row & { scale?: P3 | string | undefined }> = [];
  const views = new Map(viewportsOf(d).map((v) => [v.e, v]));
  const spatial = input.values['3d'] === true;
  const instancesOf = placer();
  // Apart from the listing's, so comparing never spends what a listing may place.
  const comparedOf = placer();
  const boxes = new DrawnBoxes(d);
  // Inserts are compared when they are what was asked for.
  const compare =
    count || blocks.size || matches.length || types.has('INSERT')
      ? new InsertGroups(d, boxes, share)
      : null;
  const inRegions = (p: Instance) =>
    !regions.length || regions.some(({ box }) => insideBox(p.at, box));
  /** Add an insert's instances, those inside each region, to its counts. */
  const tally = (item: WorldItem, kind: 'counts' | 'nested'): boolean => {
    const e = item.e;
    const name = e.block as string;
    const places = regions.length ? instancesOf(e, item.m) : null;
    let found = false;
    for (const region of countRegions) {
      const box = region.box;
      const n =
        box && places
          ? places.filter((p) => insideBox(p.at, box)).length
          : instanceCount(e);
      if (!n) continue;
      region[kind].set(name, (region[kind].get(name) ?? 0) + n);
      found = true;
    }
    if (found && compare) {
      const kept = places?.filter(inRegions);
      if (compare.room(kept?.length ?? instanceCount(e)))
        compare.add(item, kept ?? comparedOf(e, item.m), kind);
    }
    return found;
  };
  let arrays = 0;
  let listedInstances = 0;
  let listedInserts = 0;
  for (const item of walk(d, owners, { inserts: false })) {
    const e = item.e;
    if (types.size && !types.has(e.kind)) continue;
    if (wanted.size && !wanted.has(e.layer)) continue;
    if (
      (blocks.size || matches.length) &&
      !(e.kind === 'INSERT' && picked(e.block))
    )
      continue;
    if (handles.size && !handles.has(e.h)) continue;
    const p = anchor(e);
    if (count && e.block) {
      if (tally(item, 'counts')) missingHandles.delete(e.h);
      continue;
    }
    const prims = CURVES.has(e.kind) ? worldPrims(item) : [];
    // An array insert lies in a region when any of its instances does.
    const array = e.kind === 'INSERT' && instanceCount(e) > 1;
    let places: Instance[] | null = null;
    // Without a region the places are only listed, and a large array's are
    // left out rather than refused.
    const listed =
      (full || input.values.save) && instanceCount(e) <= MAX_LISTED_POINTS;
    if (array && (regions.length || listed)) {
      places = instancesOf(e);
      if (regions.length)
        places = places.filter((q) =>
          regions.some(({ box }) => insideBox(q.at, box)),
        );
    }
    if (
      regions.length &&
      !(array
        ? places?.length
        : regions.some(
            ({ box }) =>
              insideBox(p, box) ||
              prims.some((q) => lengthIn(q, box, true) > 0),
          ))
    )
      continue;
    const instances = array
      ? regions.length
        ? (places?.length ?? 0)
        : instanceCount(e)
      : 1;
    if (e.kind === 'INSERT') {
      listedInserts++;
      listedInstances += instances;
      if (array) arrays++;
      if (compare?.room(instances))
        compare.add(
          item,
          regions.length && places ? places : comparedOf(e),
          'counts',
        );
    }
    const length = prims.length
      ? prims.reduce((s, p) => s + primLength(p, spatial), 0)
      : null;
    const z =
      length === null
        ? {}
        : elevationFields(
            elevationOf(
              prims,
              spatial ? prims.reduce((s, p) => s + primLength(p), 0) : length,
            ),
          );
    const scale = e.kind === 'INSERT' ? insertScale(e) : undefined;
    const view = views.get(e);
    const box = e.kind === 'INSERT' ? boxes.ofInsert(item) : null;
    const text = detail(
      d,
      e,
      length,
      z.z_span === undefined
        ? ''
        : `, Z span ${round(z.z_span, 3)}${z.z_dominant_entities ? ' (Z-dominant)' : ''}`,
      scale,
      view,
      // With --full it has a column of its own.
      full ? null : box,
    );
    rows.push({
      h: e.h,
      kind: e.kind,
      layer: e.layer,
      at: at(p),
      detail: array
        ? `${text}, ${arrayText(e)}${regions.length ? `, ${instances} in region` : ''}`
        : text,
      ...(e.kind === 'INSERT'
        ? { block: e.block, scale, box: box && boxNumbers(box) }
        : {}),
      ...(array
        ? {
            array: {
              ...arraySize(e),
              column_spacing: e.cs ?? 0,
              row_spacing: e.rs ?? 0,
            },
            instances,
            ...(places && places.length <= MAX_LISTED_POINTS
              ? { points: places.map((q) => at(q.at)) }
              : {}),
          }
        : {}),
      ...(view && !view.paperView
        ? {
            scale: view.scale,
            view_box: view.viewBox ? boxText(view.viewBox) : null,
          }
        : {}),
      ...(full || input.values.save ? vertexFields(e) : {}),
    });
    missingHandles.delete(e.h);
  }
  if (missingHandles.size)
    throw new AxiError(
      'unknown_handle',
      'No entity of that space has that handle. Run `cad-axi query <file>` for handles.',
    );
  if (count) {
    // Those inside other blocks. A handle names only what it points at.
    if (withNested && !handles.size && (!types.size || types.has('INSERT')))
      for (const item of walk(d, owners, { references: true }))
        if (
          item.depth > 0 &&
          picked(item.e.block) &&
          (!wanted.size || wanted.has(item.layer))
        )
          tally(item, 'nested');
    if (merge && compare?.compared.refused)
      throw new AxiError(
        'too_large',
        `--merge-overlaps cannot compare these inserts: ${compare.compared.refused}. Count fewer blocks or one region.`,
      );
    const duplicates = compare?.duplicates ?? [];
    for (const { box, extra } of countRegions)
      for (const g of duplicates)
        for (const m of g.members
          .filter((m) => !box || insideBox(m.at, box))
          .slice(1))
          extra[m.kind].set(m.name, (extra[m.kind].get(m.name) ?? 0) + 1);
    /** The duplicates a --match counts in a region, by its own names only. */
    const extraOf = (match: string, box: Box | null) => {
      const n = { counts: 0, nested: 0 };
      for (const g of duplicates)
        for (const m of g.members
          .filter(
            (m) =>
              (!box || insideBox(m.at, box)) &&
              matching(m.name).includes(match),
          )
          .slice(1))
          n[m.kind]++;
      return n;
    };
    /** Count fields, with duplicates left out or told, as was asked. */
    const tallied = (
      inserts: number,
      within: number,
      extra: { counts: number; nested: number },
      more: Row = {},
    ) => {
      const a = merge ? inserts - extra.counts : inserts;
      const b = merge ? within - extra.nested : within;
      const n = extra.counts + extra.nested;
      return {
        inserts: a,
        ...more,
        ...(withNested ? { nested: b, total: a + b } : {}),
        ...(duplicates.length
          ? merge
            ? { duplicates_left_out: n }
            : { without_duplicates: a + b - n }
          : {}),
      };
    };
    // Named blocks always get rows; a matched name only when it is drawn.
    const sum = (kind: 'counts' | 'nested') => {
      const out = new Map<string, number>();
      for (const region of countRegions)
        for (const [name, n] of region[kind])
          out.set(name, (out.get(name) ?? 0) + n);
      return out;
    };
    const totals = sum('counts');
    const inner = sum('nested');
    const matched = [...new Set([...totals.keys(), ...inner.keys()])]
      .filter((name) => !blocks.has(name) && matching(name).length)
      .sort(
        (a, b) =>
          (totals.get(b) ?? 0) - (totals.get(a) ?? 0) ||
          (inner.get(b) ?? 0) - (inner.get(a) ?? 0) ||
          a.localeCompare(b),
      );
    const names = [...blocks, ...matched];
    const counts = countRegions.flatMap(({ region, counts, nested, extra }) =>
      names.map((block) => ({
        block,
        region,
        ...tallied(counts.get(block) ?? 0, nested.get(block) ?? 0, {
          counts: extra.counts.get(block) ?? 0,
          nested: extra.nested.get(block) ?? 0,
        }),
      })),
    );
    const matchCounts = matches.flatMap((match) =>
      countRegions.map(({ region, box, counts, nested }) => {
        let inserts = 0;
        let blocks = 0;
        let within = 0;
        for (const [name, n] of counts)
          if (n > 0 && matching(name).includes(match)) {
            inserts += n;
            blocks += 1;
          }
        for (const [name, n] of nested)
          if (matching(name).includes(match)) within += n;
        return {
          match,
          region,
          ...tallied(inserts, within, extraOf(match, box), { blocks }),
        };
      }),
    );
    const shown = full ? counts : counts.slice(0, limit);
    const found = compare?.report({ full, merged: merge, count });
    const saved = save(input.io, str(input.values, 'save'), {
      ...(matches.length ? { match_counts: matchCounts } : {}),
      block_counts: counts,
      ...found?.saved,
    });
    return listOutput({
      key: 'block_counts',
      summary: `${shown.length} of ${counts.length} block count rows`,
      head: {
        space,
        ...(matches.length ? { match_counts: matchCounts } : {}),
        ...(counts.some((r) => r.nested)
          ? {
              counted:
                'total is inserts (stored in the space itself) plus nested (inside other blocks); report total for how many are drawn',
            }
          : {}),
        ...found?.head,
        ...(saved ? { saved } : {}),
      },
      rows: shown,
      columns: [
        'block',
        'region',
        'inserts',
        ...(withNested ? ['nested', 'total'] : []),
        ...(duplicates.length
          ? [merge ? 'duplicates_left_out' : 'without_duplicates']
          : []),
      ],
      help: [
        ...(found?.help ?? []),
        withNested
          ? 'Run `cad-axi query <file> --block <name>` for the inserts stored in the space'
          : 'Run `cad-axi query <file> --block <name>` for individual inserts',
        ...(matches.length
          ? [
              'Run `cad-axi blocks <file> --by family` to see how the matched names group by view',
            ]
          : []),
      ],
      full,
      narrower: '--block, --region or --limit',
    });
  }
  const shown = full ? rows : rows.slice(0, limit);
  const columns = ['h', 'kind', 'layer', 'at', 'detail'];
  const showInsertFields = full && shown.some((r) => r.kind === 'INSERT');
  const showViewFields = full && shown.some((r) => 'view_box' in r);
  if (showInsertFields) columns.push('block', 'scale', 'box');
  else if (showViewFields) columns.push('scale');
  if (showViewFields) columns.push('view_box');
  if (full && shown.some((r) => 'vertices' in r)) columns.push('vertices');
  if (full && shown.some((r) => 'closed' in r))
    columns.push('closed', 'bulges', 'normal');
  if (full && shown.some((r) => 'array' in r))
    columns.push('instances', 'points');
  const length_mode = lengthMode(spatial);
  const found = listedInserts
    ? compare?.report({ full, merged: false, count })
    : undefined;
  const saved = save(input.io, str(input.values, 'save'), {
    length_mode,
    entities: rows,
    ...found?.saved,
  });
  return listOutput({
    key: 'entities',
    summary: rows.length
      ? `${shown.length} of ${rows.length} entities`
      : '0 entities match',
    head: {
      space,
      length_mode,
      ...(arrays
        ? {
            instances: `${listedInstances} inserts in ${plural(listedInserts, 'entity', 'entities')}: an array insert is one row`,
          }
        : {}),
      ...(boxes.exhausted
        ? {
            boxes:
              'not given for every insert: the blocks hold more geometry than this tool opens at once',
          }
        : {}),
      ...found?.head,
      ...(saved ? { saved } : {}),
    },
    rows: showInsertFields
      ? shown.map((r) => ({
          ...r,
          ...(Array.isArray(r.scale) ? { scale: r.scale.join(',') } : {}),
          ...(Array.isArray(r.box) ? { box: r.box.join(',') } : {}),
          ...(Array.isArray(r.points) ? { points: r.points.join('; ') } : {}),
        }))
      : shown,
    columns,
    help: rows.length
      ? [
          ...(found?.help ?? []),
          'Run `cad-axi query <file> --handle <h>` for one entity',
          'Name handles from here in an `edit` operations file',
        ]
      : [
          'Run `cad-axi query <file>` without filters for every entity of the space',
          'Run `cad-axi info <file>` for the entity kinds it holds',
        ],
    full,
    narrower: '--type, --layer, --region or --limit',
  });
}
