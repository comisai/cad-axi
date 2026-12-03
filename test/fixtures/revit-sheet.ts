// A sheet as a building-model program exports it, made up: pipes, size tags
// written in pieces, a leader drawn as a line, two viewports that print the same place, and
// the records such exports carry and the writer must keep: visual styles,
// xrecords in a named dictionary and on an entity, a raster image with its
// definition, reactor and raster variables, and a draw-order table. Every
// name, number and file name in it is invented.

import { type DxfPair, writeDxf } from './dxf.ts';

/** Handles the tests name. */
export const REVIT = {
  /** A line with an xrecord in its extension dictionary, first in draw order. */
  tagged: 'A030',
  /** Another line, last in draw order. */
  ordered: 'A034',
  image: 'A013',
  imageDef: 'A011',
};

const dict = (
  h: string,
  owner: string,
  entries: Array<[string, string]>,
  hard = false,
): DxfPair[] => [
  [0, 'DICTIONARY'],
  [5, h],
  [330, owner],
  [100, 'AcDbDictionary'],
  [280, '0'],
  [281, '1'],
  ...entries.flatMap(([name, child]): DxfPair[] => [
    [3, name],
    [hard ? 360 : 350, child],
  ]),
];

const object = (type: string, h: string, owner: string): DxfPair[] => [
  [0, type],
  [5, h],
  [102, '{ACAD_REACTORS'],
  [330, owner],
  [102, '}'],
  [330, owner],
];

const xrecord = (h: string, owner: string, pairs: DxfPair[]): DxfPair[] => [
  ...object('XRECORD', h, owner),
  [100, 'AcDbXrecord'],
  [280, '1'],
  ...pairs,
];

const visualStyle = (
  h: string,
  name: string,
  type: string,
  face: string,
  edges: string,
): DxfPair[] => [
  ...object('VISUALSTYLE', h, 'A000'),
  [100, 'AcDbVisualStyle'],
  [2, name],
  [70, type],
  [71, face],
  [72, '1'],
  [73, '0'],
  [90, '0'],
  [40, '0.6'],
  [41, '30.0'],
  [62, '5'],
  [63, '7'],
  [74, edges],
  [91, '2'],
  [64, '7'],
  [65, '257'],
  [75, '2'],
  [175, '1'],
  [42, '1.0'],
  [92, '8'],
  [66, '257'],
  [43, '1.0'],
  [76, '1'],
  [77, '6'],
  [78, '2'],
  [67, '7'],
  [79, '5'],
  [170, '0'],
  [171, '4'],
  [290, '0'],
  [174, '0'],
  [93, '13'],
  [44, '0.0'],
  [173, '0'],
  [291, '1'],
];

const line = (
  h: string,
  layer: string,
  from: [number, number],
  to: [number, number],
  xdict?: string,
): DxfPair[] => [
  [0, 'LINE'],
  [5, h],
  ...(xdict
    ? ([
        [102, '{ACAD_XDICTIONARY'],
        [360, xdict],
        [102, '}'],
      ] as DxfPair[])
    : []),
  [330, '$MODEL'],
  [100, 'AcDbEntity'],
  [8, layer],
  [100, 'AcDbLine'],
  [10, String(from[0])],
  [20, String(from[1])],
  [30, '0.0'],
  [11, String(to[0])],
  [21, String(to[1])],
  [31, '0.0'],
];

/** A class declaration, for an object type the CAD library does not know. */
const dxfClass = (name: string, cpp: string, app: string): DxfPair[] => [
  [0, 'CLASS'],
  [1, name],
  [2, cpp],
  [3, app],
  [90, '1'],
  [91, '1'],
  [280, '0'],
  [281, '0'],
];

/**
 * The sheet, as DXF: the tests turn it into a DWG with the engine. With
 * `unknown`, it also holds a section view style and an Advance Steel record,
 * object types the CAD library does not know.
 */
export function revitSheetDxf(unknown = false): Buffer {
  const pipe = 'P-SANR-PIPE';
  const tag = 'P-SANR-TAG';
  return writeDxf({
    units: 4,
    layers: [
      { name: pipe, color: 3 },
      { name: tag, color: 2 },
      { name: 'SHEET-LOGO', color: 7 },
      { name: 'G-VPRT', color: 8 },
      { name: 'NOTE', color: 1 },
    ],
    model: [
      { kind: 'LINE', layer: pipe, from: [0, 0], to: [6000, 0] },
      { kind: 'LINE', layer: pipe, from: [6000, 0], to: [6000, 4000] },
      // A size tag in two pieces on one baseline, and its leader.
      { kind: 'TEXT', layer: tag, at: [2000, 300], height: 150, value: 'Ø' },
      { kind: 'TEXT', layer: tag, at: [2110, 300], height: 150, value: '110' },
      // The exporter draws the leader as a plain line.
      { kind: 'LINE', layer: tag, from: [2050, 280], to: [2400, 0] },
      { kind: 'LINE', layer: 'NOTE', from: [0, -1000], to: [3000, -1000] },
    ],
    paper: [
      // Two views of one floor that print on the same place.
      {
        kind: 'VIEWPORT',
        layer: 'G-VPRT',
        center: [400, 300],
        width: 600,
        height: 400,
        viewHeight: 8000,
        id: 2,
        viewCenter: [3000, 2000],
      },
      {
        kind: 'VIEWPORT',
        layer: 'G-VPRT',
        center: [400, 300],
        width: 600,
        height: 400,
        viewHeight: 8000,
        id: 3,
        viewCenter: [3000, 2000],
      },
    ],
    raw: {
      root: [
        ['ACAD_VISUALSTYLE', 'A000'],
        ['ACAD_IMAGE_DICT', 'A010'],
        ['ACAD_IMAGE_VARS', 'A012'],
        ['ACME_SHEET_EXPORT', 'A020'],
        ...(unknown
          ? ([
              ['ACAD_SECTION_VIEW_STYLE', 'A060'],
              ['AST_DWG_ID', 'A062'],
            ] as Array<[string, string]>)
          : []),
      ],
      classes: unknown
        ? [
            ...dxfClass(
              'ACDBSECTIONVIEWSTYLE',
              'AcDbSectionViewStyle',
              'ObjectDBX Classes',
            ),
            ...dxfClass('ASTDWGID', 'AstDwgId', 'AdvanceSteel'),
          ]
        : [],
      modelXdict: 'A040',
      model: [
        ...line('A030', pipe, [0, 4000], [6000, 4000], 'A031'),
        ...line('A034', pipe, [0, 0], [0, 4000]),
      ],
      paper: [
        [0, 'IMAGE'],
        [5, 'A013'],
        [330, '$PAPER'],
        [100, 'AcDbEntity'],
        [67, '1'],
        [8, 'SHEET-LOGO'],
        [100, 'AcDbRasterImage'],
        [90, '0'],
        [10, '700.0'],
        [20, '20.0'],
        [30, '0.0'],
        [11, '0.5'],
        [21, '0.0'],
        [31, '0.0'],
        [12, '0.0'],
        [22, '0.5'],
        [32, '0.0'],
        [13, '200.0'],
        [23, '100.0'],
        [340, 'A011'],
        [70, '7'],
        [280, '0'],
        [281, '60'],
        [282, '40'],
        [283, '10'],
        [360, 'A014'],
        [71, '1'],
        [91, '2'],
        [14, '-0.5'],
        [24, '-0.5'],
        [14, '199.5'],
        [24, '99.5'],
      ],
      objects: [
        ...dict('A000', '$ROOT', [
          ['2dWireframe', 'A001'],
          ['Conceptual', 'A002'],
          ['Realistic', 'A003'],
        ]),
        ...visualStyle('A001', '2dWireframe', '4', '0', '1'),
        ...visualStyle('A002', 'Conceptual', '1', '2', '2'),
        ...visualStyle('A003', 'Realistic', '2', '1', '1'),
        ...dict('A010', '$ROOT', [['company-logo', 'A011']]),
        [0, 'IMAGEDEF'],
        [5, 'A011'],
        [102, '{ACAD_REACTORS'],
        [330, 'A010'],
        [330, 'A014'],
        [102, '}'],
        [330, 'A010'],
        [100, 'AcDbRasterImageDef'],
        [90, '0'],
        [1, 'logos\\company-logo.png'],
        [10, '200.0'],
        [20, '100.0'],
        [11, '1.0'],
        [21, '1.0'],
        [280, '1'],
        [281, '0'],
        [0, 'IMAGEDEF_REACTOR'],
        [5, 'A014'],
        [330, 'A013'],
        [100, 'AcDbRasterImageDefReactor'],
        [90, '2'],
        [330, 'A013'],
        ...object('RASTERVARIABLES', 'A012', '$ROOT'),
        [100, 'AcDbRasterVariables'],
        [90, '0'],
        [70, '0'],
        [71, '1'],
        [72, '5'],
        // What the exporter records about the sheet, in a dictionary of its own.
        ...dict('A020', '$ROOT', [
          ['SOURCE', 'A021'],
          ['VIEWS', 'A022'],
        ]),
        ...xrecord('A021', 'A020', [
          [1, 'Invented Model Exporter 7'],
          [1, 'Sheet A-101 Plumbing'],
          [70, '3'],
          [90, '20260101'],
          [40, '0.001'],
          [10, '1.0'],
          [20, '2.0'],
          [30, '3.0'],
        ]),
        ...xrecord('A022', 'A020', [
          [1, 'Floor'],
          [1, 'Raft'],
          [340, 'A011'],
          [290, '1'],
        ]),
        // An element id on one pipe.
        ...dict('A031', 'A030', [['ACME_ELEMENT', 'A032']], true),
        ...xrecord('A032', 'A031', [
          [90, '424242'],
          [1, 'Pipe Types: Invented PVC'],
        ]),
        // The model's draw order: the tagged line first, the other last.
        ...dict('A040', '$MODEL', [['ACAD_SORTENTS', 'A041']], true),
        ...object('SORTENTSTABLE', 'A041', 'A040'),
        [100, 'AcDbSortentsTable'],
        [330, '$MODEL'],
        [331, 'A030'],
        [5, 'A0F0'],
        [331, 'A034'],
        [5, 'A0F2'],
        ...(unknown
          ? ([
              ...dict('A060', '$ROOT', [['Metric50', 'A061']]),
              [0, 'ACDBSECTIONVIEWSTYLE'],
              [5, 'A061'],
              [330, 'A060'],
              [100, 'AcDbModelDocViewStyle'],
              [70, '0'],
              [3, 'Metric50'],
              [0, 'ASTDWGID'],
              [5, 'A062'],
              [330, '$ROOT'],
              [100, 'AstDwgId'],
              [1, 'invented-drawing-id'],
            ] as DxfPair[])
          : []),
      ],
    },
  });
}
