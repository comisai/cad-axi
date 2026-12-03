// Invented drawings for the cases where an answer used to mislead.

import { type Ent, writeDxf } from './dxf.ts';
import { dxfWithMaterials } from './edit-guard.ts';

/** One layer with lines in two colours and two linetypes. */
export function twoColourDxf(): Buffer {
  return writeDxf({
    units: 6,
    linetypes: [
      { name: 'DASHED', description: 'dashed', pattern: [0.5, -0.2] },
    ],
    layers: [{ name: 'WET-AXIS', color: 3 }],
    model: [
      { kind: 'LINE', layer: 'WET-AXIS', from: [0, 0], to: [10, 0] },
      {
        kind: 'LINE',
        layer: 'WET-AXIS',
        from: [0, 5],
        to: [4, 5],
        color: 1,
        linetype: 'DASHED',
      },
    ],
  });
}

/** Text in a style the drawing does not define, whose name reads as a path. */
export function missingStyleDxf(): Buffer {
  return writeDxf({
    units: 6,
    layers: [{ name: 'NOTES', color: 7 }],
    model: [
      {
        kind: 'TEXT',
        layer: 'NOTES',
        at: [0, 0],
        height: 1,
        value: 'note',
        style: 'C:\\invented folder\\deeper\\Absent-Style',
      },
    ],
  });
}

/** Enough text that --full output passes its limit. */
export function manyTextsDxf(count: number): Buffer {
  const model: Ent[] = Array.from({ length: count }, (_, i) => ({
    kind: 'TEXT',
    layer: 'NOTES',
    at: [i % 100, Math.floor(i / 100)],
    height: 0.2,
    value: `invented note number ${i} for the size limit of full output`,
  }));
  return writeDxf({
    units: 6,
    layers: [{ name: 'NOTES', color: 7 }],
    model,
  });
}

/**
 * A drawing with a solid hatch and a material of its own: neither the writer
 * nor a DXF copy can carry it.
 */
export function hatchAndMaterialDxf(): string {
  const text = dxfWithMaterials(['Global', 'ByLayer', 'ByBlock', 'Brass-01']);
  const hatch = [
    [0, 'HATCH'],
    [5, 'F300'],
    [100, 'AcDbEntity'],
    [8, 'MARK'],
    [100, 'AcDbHatch'],
    [10, 0],
    [20, 0],
    [30, 0],
    [210, 0],
    [220, 0],
    [230, 1],
    [2, 'SOLID'],
    [70, 1],
    [71, 0],
    [91, 1],
    [92, 2],
    [72, 0],
    [73, 1],
    [93, 3],
    [10, 0],
    [20, 0],
    [10, 10],
    [20, 0],
    [10, 10],
    [20, 10],
    [97, 0],
    [75, 0],
    [76, 1],
    [98, 0],
  ]
    .flat()
    .join('\r\n');
  return text.replace(
    /(\r\n2\r\nENTITIES\r\n)/,
    (found) => `${found}${hatch}\r\n`,
  );
}
