// An invented sheet to plot: one layout, a paper view and two viewports
// onto the same model box, at 1:10 and 1:20. Layer G is frozen in the first
// viewport only, N does not plot, OFF is off and FRZ is frozen everywhere;
// A shows everywhere. The two viewports lie on N, as offices keep their
// frames off the plot. A block inserted on G holds a line on layer 0 and one
// on A: freezing G in a viewport hides both there. Names and numbers are
// made up.
import { deflateSync } from 'node:zlib';
import type { DxfDrawing, Ent } from './dxf.ts';

/** Where each viewport sits on the sheet: x0, y0, x1, y1 in millimetres. */
export const VIEWPORT_1 = { x0: 50, y0: 50, x1: 150, y1: 150 };
export const VIEWPORT_2 = { x0: 250, y0: 50, x1: 350, y1: 150 };

const line = (
  layer: string,
  from: [number, number],
  to: [number, number],
): Ent => ({ kind: 'LINE', layer, from, to });

export function plotSheet(
  options: { plotStyles?: string; clipShape?: boolean } = {},
): DxfDrawing {
  return {
    units: 4,
    paperUnits: 1,
    layers: [
      { name: 'A', color: 1 },
      { name: 'G', color: 3 },
      { name: 'N', color: 5, plot: false },
      { name: 'OFF', color: 6, off: true },
      { name: 'FRZ', color: 4, frozen: true },
    ],
    blocks: [
      {
        name: 'K',
        entities: [
          line('0', [100, 100], [200, 100]),
          line('A', [100, 150], [200, 150]),
        ],
      },
    ],
    model: [
      line('A', [100, 500], [900, 500]),
      line('G', [100, 300], [900, 300]),
      line('N', [100, 700], [900, 700]),
      line('OFF', [100, 800], [900, 800]),
      line('FRZ', [100, 200], [900, 200]),
      // Wider than either viewport's view: cut at its edges.
      line('A', [-800, 900], [1800, 900]),
      { kind: 'INSERT', layer: 'G', block: 'K', at: [0, 0] },
      { kind: 'TEXT', layer: 'A', at: [500, 600], height: 50, value: 'A1' },
      { kind: 'TEXT', layer: 'G', at: [500, 400], height: 50, value: 'G1' },
    ],
    paper: [
      {
        kind: 'LWPOLYLINE',
        layer: 'A',
        pts: [
          [0, 0],
          [420, 0],
          [420, 297],
          [0, 297],
        ],
        closed: true,
      },
      line('N', [10, 280], [410, 280]),
      { kind: 'TEXT', layer: 'A', at: [300, 20], height: 5, value: 'SHEET' },
      // The layout's own paper view.
      {
        kind: 'VIEWPORT',
        layer: '0',
        center: [210, 148.5],
        width: 420,
        height: 297,
        viewHeight: 297,
        viewCenter: [210, 148.5],
        id: 1,
      },
      {
        kind: 'VIEWPORT',
        layer: 'N',
        center: [100, 100],
        width: 100,
        height: 100,
        viewHeight: 1000,
        viewCenter: [500, 500],
        frozen: ['G'],
        id: 2,
      },
      {
        kind: 'VIEWPORT',
        layer: 'N',
        center: [300, 100],
        width: 100,
        height: 100,
        viewHeight: 2000,
        viewCenter: [500, 500],
        id: 3,
        ...(options.clipShape ? { clipShape: true } : {}),
      },
    ],
    ...(options.plotStyles ? { plotStyles: options.plotStyles } : {}),
  };
}

/** A drawing with model space only: no layouts at all, as R12 writes. */
export const NO_LAYOUTS: DxfDrawing = {
  units: 4,
  layouts: false,
  layers: [{ name: 'A', color: 1 }],
  model: [line('A', [0, 0], [100, 0])],
};

export interface CtbStyle {
  /** The colour it plots in, or undefined for the object's own colour. */
  rgb?: [number, number, number];
  /** Millimetres, or undefined for the object's own lineweight. */
  lineweight?: number;
}

const LINEWEIGHTS = [
  0, 0.05, 0.09, 0.1, 0.13, 0.15, 0.18, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5,
  0.53, 0.6, 0.65, 0.7, 0.8, 0.9, 1, 1.06, 1.2, 1.4, 1.58, 2, 2.11,
];

/**
 * A colour-dependent plot style table as AutoCAD saves one: a 60-byte
 * header, then zlib-compressed text with a style per colour index.
 */
export function writeCtb(styles: Record<number, CtbStyle>): Buffer {
  const lines = [
    'description="made up',
    'aci_table_available=TRUE',
    'scale_factor=1.0',
    'apply_factor=FALSE',
    'custom_lineweight_display_units=0',
    'plot_style{',
  ];
  for (let aci = 1; aci <= 255; aci++) {
    const s = styles[aci] ?? {};
    const color = s.rgb
      ? (0xc2000000 | (s.rgb[0] << 16) | (s.rgb[1] << 8) | s.rgb[2]) >> 0
      : -1;
    const weight =
      s.lineweight === undefined ? 0 : LINEWEIGHTS.indexOf(s.lineweight);
    if (weight < 0) throw new Error('not a standard lineweight');
    lines.push(
      ` ${aci - 1}{`,
      `  name="Color_${aci}`,
      `  localized_name="Color_${aci}`,
      '  description="',
      `  color=${color}`,
      ...(s.rgb ? [`  mode_color=${color}`] : []),
      '  color_policy=1',
      '  physical_pen_number=0',
      '  virtual_pen_number=0',
      '  screen=100',
      '  linepattern_size=0.5',
      '  linetype=31',
      '  adaptive_linetype=TRUE',
      `  lineweight=${weight}`,
      '  fill_style=73',
      '  end_style=4',
      '  join_style=5',
      ' }',
    );
  }
  lines.push('}', 'custom_lineweight_table{');
  LINEWEIGHTS.forEach((w, i) => {
    lines.push(` ${i}=${w.toFixed(2)}`);
  });
  lines.push('}', '');
  const text = Buffer.concat([Buffer.from(lines.join('\n')), Buffer.of(0)]);
  const body = deflateSync(text);
  const head = Buffer.alloc(60);
  head.write('PIAFILEVERSION_2.0,CTBVER1,compress\r\npmzlibcodec', 'latin1');
  head.writeUInt32LE(text.length, 52);
  head.writeUInt32LE(body.length, 56);
  return Buffer.concat([head, body]);
}
