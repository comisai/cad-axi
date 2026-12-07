// An invented sheet to plot: one layout, a paper view and two viewports
// onto the same model box, at 1:10 and 1:20. Layer G is frozen in the first
// viewport only, N does not plot, OFF is off and FRZ is frozen everywhere;
// A shows everywhere. The two viewports lie on N, as offices keep their
// frames off the plot. A block inserted on G holds a line on layer 0 and one
// on A: freezing G in a viewport hides both there. Names and numbers are
// made up.
import { deflateSync } from 'node:zlib';
import type { DxfDrawing, DxfPair, Ent } from './dxf.ts';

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
  const entries: Array<[string, CtbStyle]> = [];
  for (let aci = 1; aci <= 255; aci++)
    entries.push([`Color_${aci}`, styles[aci] ?? {}]);
  return writeTable('CTBVER1', entries);
}

/** A named plot style table: Normal first, then the styles given. */
export function writeStb(styles: Record<string, CtbStyle>): Buffer {
  return writeTable('STBVER1', [['Normal', {}], ...Object.entries(styles)]);
}

function writeTable(
  kind: 'CTBVER1' | 'STBVER1',
  entries: Array<[string, CtbStyle]>,
): Buffer {
  const lines = [
    'description="made up',
    `aci_table_available=${kind === 'CTBVER1' ? 'TRUE' : 'FALSE'}`,
    'scale_factor=1.0',
    'apply_factor=FALSE',
    'custom_lineweight_display_units=0',
    'plot_style{',
  ];
  entries.forEach(([name, s], index) => {
    const color = s.rgb
      ? (0xc2000000 | (s.rgb[0] << 16) | (s.rgb[1] << 8) | s.rgb[2]) >> 0
      : -1;
    const weight =
      s.lineweight === undefined ? 0 : LINEWEIGHTS.indexOf(s.lineweight);
    if (weight < 0) throw new Error('not a standard lineweight');
    lines.push(
      ` ${index}{`,
      `  name="${name}`,
      `  localized_name="${name}`,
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
  });
  lines.push('}', 'custom_lineweight_table{');
  LINEWEIGHTS.forEach((w, i) => {
    lines.push(` ${i}=${w.toFixed(2)}`);
  });
  lines.push('}', '');
  const text = Buffer.concat([Buffer.from(lines.join('\n')), Buffer.of(0)]);
  const body = deflateSync(text);
  const head = Buffer.alloc(60);
  head.write(`PIAFILEVERSION_2.0,${kind},compress\r\npmzlibcodec`, 'latin1');
  head.writeUInt32LE(text.length, 52);
  head.writeUInt32LE(body.length, 56);
  return Buffer.concat([head, body]);
}

const dxfClass = (name: string, cpp: string, app: string): DxfPair[] => [
  [0, 'CLASS'],
  [1, name],
  [2, cpp],
  [3, app],
  [90, '0'],
  [91, '1'],
  [280, '0'],
  [281, '0'],
];

const hatchSquare = (
  handle: string,
  layer: string,
  x0: number,
  pattern: 'SOLID' | 'LINES',
  transparency?: number,
): DxfPair[] => [
  [0, 'HATCH'],
  [5, handle],
  [330, '$PAPER'],
  [100, 'AcDbEntity'],
  [67, 1],
  [8, layer],
  // Transparency as a CAD program stores it: the alpha, 0 to 255, in the
  // low byte, with 0x02000000 set.
  ...(transparency === undefined
    ? []
    : ([
        [440, 0x02000000 | Math.round(255 * (1 - transparency / 100))],
      ] as DxfPair[])),
  [100, 'AcDbHatch'],
  [10, 0],
  [20, 0],
  [30, 0],
  [210, 0],
  [220, 0],
  [230, 1],
  [2, pattern],
  [70, pattern === 'SOLID' ? 1 : 0],
  [71, 0],
  [91, 1],
  [92, 2],
  [72, 0],
  [73, 1],
  [93, 4],
  [10, x0],
  [20, 10],
  [10, x0 + 40],
  [20, 10],
  [10, x0 + 40],
  [20, 50],
  [10, x0],
  [20, 50],
  [97, 0],
  [75, 0],
  [76, 1],
  ...(pattern === 'SOLID'
    ? []
    : ([
        [52, 0],
        [41, 1],
        [77, 0],
        // One family of lines: level, 5 apart, unbroken.
        [78, 1],
        [53, 0],
        [43, 0],
        [44, 0],
        [45, 0],
        [46, 5],
        [79, 0],
      ] as DxfPair[])),
  [98, 0],
];

/** Hebrew for "floor" and a number, made up, as DXF escapes it. */
export const HEBREW_FLOOR = '\\U+05E7\\U+05D5\\U+05DE\\U+05D4 12';
/** The same as drawn, left to right: the number first, the word reversed. */
export const HEBREW_FLOOR_DRAWN = '12 \u05d4\u05de\u05d5\u05e7';

/**
 * A sheet of paper-space features: a solid hatch on A, a hatch of level
 * lines on G, a dashed line on D, a Hebrew text with a number, and a text
 * with a character no bundled font has, a half transparent hatch, and a
 * note that masks the dashed line behind it. Layer A names the plot style
 * Heavy.
 * Without hatches it converts to DWG, as the writer keeps no hatch yet.
 */
export function featureSheet(
  options: { plotStyles?: string; hatches?: boolean } = {},
): DxfDrawing {
  return {
    units: 4,
    paperUnits: 1,
    ...(options.plotStyles ? { plotStyles: options.plotStyles } : {}),
    linetypes: [{ name: 'DASHED', description: '__ __', pattern: [10, -5] }],
    layers: [
      { name: 'A', color: 1, pstyle: 'A002' },
      { name: 'G', color: 3 },
      { name: 'D', color: 5, linetype: 'DASHED' },
    ],
    model: [],
    paper: [
      { kind: 'LINE', layer: 'D', from: [10, 100], to: [100, 100] },
      {
        kind: 'TEXT',
        layer: 'A',
        at: [10, 150],
        height: 5,
        value: HEBREW_FLOOR,
      },
      {
        kind: 'TEXT',
        layer: 'G',
        at: [10, 170],
        height: 5,
        value: 'Z\\U+4E00',
      },
    ],
    raw: {
      root: [['ACAD_PLOTSTYLENAME', 'A000']],
      classes: [
        ...dxfClass(
          'ACDBDICTIONARYWDFLT',
          'AcDbDictionaryWithDefault',
          'ObjectDBX Classes',
        ),
        ...dxfClass('ACDBPLACEHOLDER', 'AcDbPlaceHolder', 'ObjectDBX Classes'),
      ],
      paper:
        options.hatches === false
          ? []
          : [
              ...hatchSquare('A010', 'A', 10, 'SOLID'),
              ...hatchSquare('A011', 'G', 60, 'LINES'),
              // Half transparent, on G.
              ...hatchSquare('A012', 'G', 110, 'SOLID', 50),
              // A note with a background mask in the window's colour,
              // over the dashed line.
              [0, 'MTEXT'],
              [5, 'A013'],
              [330, '$PAPER'],
              [100, 'AcDbEntity'],
              [67, 1],
              [8, 'G'],
              [100, 'AcDbMText'],
              [10, 40],
              [20, 103],
              [30, 0],
              [40, 4],
              [41, 20],
              [71, 1],
              [1, 'NOTE'],
              [90, 3],
              [63, 256],
              [45, 1.5],
              // A frame line drawn after the note, through its mask: it
              // stays on top, as a mask covers only what is drawn before it.
              [0, 'LINE'],
              [5, 'A014'],
              [330, '$PAPER'],
              [100, 'AcDbEntity'],
              [67, 1],
              [8, 'G'],
              [62, 6],
              [100, 'AcDbLine'],
              [10, 30],
              [20, 104],
              [30, 0],
              [11, 60],
              [21, 104],
              [31, 0],
            ],
      objects: [
        [0, 'ACDBDICTIONARYWDFLT'],
        [5, 'A000'],
        [330, '$ROOT'],
        [100, 'AcDbDictionary'],
        [281, 1],
        [3, 'Normal'],
        [350, 'A001'],
        [3, 'Heavy'],
        [350, 'A002'],
        [100, 'AcDbDictionaryWithDefault'],
        [340, 'A001'],
        [0, 'ACDBPLACEHOLDER'],
        [5, 'A001'],
        [330, 'A000'],
        [0, 'ACDBPLACEHOLDER'],
        [5, 'A002'],
        [330, 'A000'],
      ],
    },
  };
}
