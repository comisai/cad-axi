// Dimensions as another program stores them: the dimension and the block that
// is its picture. `create` does not draw dimensions, so the tests start from
// this DXF. Layers and numbers are made up.

type Pair = [number, string | number];

const point = (base: number, x: number, y: number): Pair[] => [
  [base, x],
  [base + 10, y],
  [base + 20, 0],
];

const picture = (name: string): Pair[] => [
  [0, 'BLOCK'],
  [8, '0'],
  [2, name],
  [70, 1],
  ...point(10, 0, 0),
  [0, 'LINE'],
  [8, '0'],
  ...point(10, 0, -300),
  ...point(11, 1000, -300),
  [0, 'ENDBLK'],
  [8, '0'],
];

const dimension = (
  block: string,
  type: number,
  at: [number, number],
  rest: Pair[],
): Pair[] => [
  [0, 'DIMENSION'],
  [100, 'AcDbEntity'],
  [8, 'DIMS'],
  [100, 'AcDbDimension'],
  [2, block],
  ...point(10, ...at),
  ...point(11, 500, -250),
  [70, type],
  [3, 'Standard'],
  ...rest,
];

/** An aligned, a linear and an angular dimension, and one line on NOTE. */
export function dimensionsDxf(): string {
  const pairs: Pair[] = [
    [0, 'SECTION'],
    [2, 'HEADER'],
    [9, '$ACADVER'],
    [1, 'AC1015'],
    [9, '$INSUNITS'],
    [70, 4],
    [0, 'ENDSEC'],
    [0, 'SECTION'],
    [2, 'TABLES'],
    [0, 'TABLE'],
    [2, 'LAYER'],
    ...['0', 'DIMS', 'NOTE'].flatMap((name): Pair[] => [
      [0, 'LAYER'],
      [2, name],
      [70, 0],
      [62, 7],
      [6, 'CONTINUOUS'],
    ]),
    [0, 'ENDTAB'],
    [0, 'ENDSEC'],
    [0, 'SECTION'],
    [2, 'BLOCKS'],
    ...picture('*D1'),
    ...picture('*D2'),
    ...picture('*D3'),
    [0, 'ENDSEC'],
    [0, 'SECTION'],
    [2, 'ENTITIES'],
    // 32 marks the picture block; 1 aligned, 0 linear, 5 three-point angle.
    ...dimension(
      '*D1',
      33,
      [1000, -300],
      [
        [100, 'AcDbAlignedDimension'],
        ...point(13, 0, 0),
        ...point(14, 1000, 0),
      ],
    ),
    ...dimension(
      '*D2',
      32,
      [3000, -300],
      [
        [100, 'AcDbAlignedDimension'],
        ...point(13, 2000, 0),
        ...point(14, 3000, 800),
        [50, 0],
        [100, 'AcDbRotatedDimension'],
      ],
    ),
    ...dimension(
      '*D3',
      37,
      [4300, 150],
      [
        [1, '<> TYP'],
        [100, 'AcDb3PointAngularDimension'],
        ...point(13, 4500, 0),
        ...point(14, 4250, 400),
        ...point(15, 4000, 0),
      ],
    ),
    [0, 'LINE'],
    [8, 'NOTE'],
    ...point(10, 0, -1000),
    ...point(11, 5000, -1000),
    [0, 'ENDSEC'],
    [0, 'EOF'],
  ];
  return pairs.map(([code, value]) => `${code}\n${value}\n`).join('');
}
