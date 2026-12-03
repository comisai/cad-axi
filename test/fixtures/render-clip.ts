// An invented sheet like a Revit export: a bound model is one block, inserted
// once at 0,0, whose contents span far more than one view on the sheet.

import { type Ent, writeDxf } from './dxf.ts';

/** 1000 short lines, 100 units apart, over x 10 to 100,000. */
export const LINES = 1000;
export const VIEW = '0,0,10000,10000';

export function boundModelDxf(): Buffer {
  const entities: Ent[] = [];
  for (let i = 0; i < LINES; i++) {
    const x = i * 100 + 10;
    const y = 1000 + (i % 10) * 800;
    entities.push({
      kind: 'LINE',
      layer: '0',
      from: [x, y],
      to: [x + 50, y + 400],
    });
  }
  // One long line across the whole sheet, and a closed outline over the
  // view's right edge: both must be cut at the view box.
  entities.push({
    kind: 'LINE',
    layer: 'PIPE',
    from: [-50000, 500],
    to: [150000, 500],
  });
  entities.push({
    kind: 'LWPOLYLINE',
    layer: 'PIPE',
    pts: [
      [9000, 9000],
      [11000, 9000],
      [11000, 9500],
      [9000, 9500],
    ],
    closed: true,
  });
  entities.push(
    {
      kind: 'TEXT',
      layer: 'NOTE',
      at: [5000, 200],
      height: 100,
      value: 'INSIDE',
    },
    {
      kind: 'TEXT',
      layer: 'NOTE',
      at: [50000, 200],
      height: 100,
      value: 'OUTSIDE',
    },
  );
  return writeDxf({
    units: 4,
    layers: [
      { name: 'MODEL', color: 8 },
      { name: 'PIPE', color: 1 },
      { name: 'NOTE', color: 3 },
    ],
    blocks: [{ name: 'BOUND-MODEL', entities }],
    model: [
      { kind: 'INSERT', layer: 'MODEL', block: 'BOUND-MODEL', at: [0, 0] },
    ],
  });
}
