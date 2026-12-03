// Invented block names in the shape a Revit sheet export writes them:
// `<family> - <type>-<element id or V and digits>-<view>`, one block per view.

import { type Ent, writeDxf } from './dxf.ts';

export const PLAN_VIEW = '-100,-100,1000,1000';

export function blockFamilyDxf(): Buffer {
  const fillers = Array.from({ length: 20 }, (_, i) => ({
    name: `Filler ${i} - Type ${i}-${2000 + i}-PLAN`,
    entities: [] as Ent[],
  }));
  const mark: Ent[] = [
    { kind: 'CIRCLE', layer: '0', center: [0, 0], radius: 50 },
  ];
  const insert = (block: string, x: number, y: number): Ent => ({
    kind: 'INSERT',
    layer: 'FIXTURES',
    block,
    at: [x, y],
  });
  return writeDxf({
    units: 4,
    layers: [{ name: 'FIXTURES', color: 4 }],
    blocks: [
      { name: 'Drain - Type A-1001-PLAN', entities: mark },
      { name: 'Drain - Type A-V22-PLAN', entities: mark },
      { name: 'Drain - Type A-1001-SECTION', entities: mark },
      { name: 'Valve - Gate-3003-PLAN', entities: mark },
      { name: 'TITLE-BLOCK', entities: mark },
      ...fillers,
    ],
    model: [
      insert('Drain - Type A-1001-PLAN', 100, 100),
      insert('Drain - Type A-1001-PLAN', 200, 100),
      insert('Drain - Type A-1001-PLAN', 300, 100),
      insert('Drain - Type A-V22-PLAN', 100, 500),
      insert('Drain - Type A-V22-PLAN', 200, 500),
      insert('Drain - Type A-1001-SECTION', 50000, 100),
      insert('Valve - Gate-3003-PLAN', 400, 400),
      insert('TITLE-BLOCK', 0, 0),
    ],
  });
}
