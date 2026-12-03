import type { CommandInput } from '../cli/table.ts';
import { AxiError, usage } from '../errors.ts';
import { planArea } from '../model/area.ts';
import { needMetres, unitsOf } from '../model/units.ts';
import { walk } from '../model/world.ts';
import { listOutput, type Row } from '../output/views.ts';
import {
  list,
  load,
  pickLayer,
  positiveInt,
  save,
  spaceOf,
  str,
} from './common.ts';
import { roomFlags, rooms } from './rooms.ts';

export async function area(input: CommandInput): Promise<string> {
  const { values } = input;
  const file = input.positionals[0];
  if (!file) throw usage('Missing <file>.');
  const roomSelection = roomFlags(input);
  if (roomSelection) return rooms(input, roomSelection);
  const limit = positiveInt(values, 'limit', 20);
  const { drawing } = await load(input, file, true);
  const units = unitsOf(drawing.header.insunits, str(values, 'units'));
  const factor = needMetres(units) ** 2;
  const { owners, name: space } = spaceOf(drawing, values);
  const layers = new Set(
    list(values, 'layer').map((l) => pickLayer(drawing, l)),
  );
  const full = values.full === true;
  const target = str(values, 'save');
  const rows: Row[] = [];
  let count = 0;
  for (const item of walk(drawing, owners)) {
    if (
      (item.hidden && !values.all) ||
      (layers.size && !layers.has(item.layer))
    )
      continue;
    const area = planArea(item.e, item.m);
    if (area === null) continue;
    const area_m2 = area * factor;
    if (!Number.isFinite(area_m2))
      throw new AxiError(
        'damaged',
        'An outline exceeds the numeric range for area.',
      );
    count++;
    if (full || target || rows.length < limit)
      rows.push({
        h: item.e.h,
        layer: item.layer,
        kind: item.e.kind,
        insert: item.insert,
        area_m2,
      });
  }
  const head = { space, units: units.name, units_basis: units.basis };
  const saved = save(input.io, target, { ...head, areas: rows });
  const shown = full ? rows : rows.slice(0, limit);
  return listOutput({
    key: 'areas',
    summary: `${shown.length} of ${count} closed outlines`,
    head: { ...head, ...(saved ? { saved } : {}) },
    rows: shown,
    columns: ['h', 'layer', 'kind', 'insert', 'area_m2'],
    help: [
      'Run `cad-axi query <file> --type LWPOLYLINE --full` to inspect polyline vertices',
    ],
    full,
    narrower: '--layer or --limit',
  });
}
