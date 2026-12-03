// A sheet as Revit exports it holds hatches and splines. Each is
// written, read back in full and kept through an edit that does not name it
// (test/write, scripts/oracles/write-matrix.mjs).
// Layers and numbers are made up.
export const SHEET = {
  units: 'mm',
  time: '2026-01-01T00:00:00Z',
  layers: [
    { name: 'FILL', color: 8 },
    { name: 'CURVE', color: 4 },
    { name: 'NOTE', color: 1 },
  ],
  entities: [
    {
      kind: 'hatch',
      layer: 'FILL',
      loops: [
        [
          [0, 0],
          [1000, 0],
          [1000, 500],
          [0, 500],
        ],
      ],
    },
    {
      kind: 'hatch',
      layer: 'FILL',
      pattern: 'ANSI31',
      pattern_scale: 20,
      pattern_angle: 15,
      loops: [
        [
          [2000, 0],
          [3000, 0],
          [3000, 800],
          [2000, 800],
        ],
        [
          [2200, 200],
          [2400, 200],
          [2400, 400],
          [2200, 400],
        ],
      ],
    },
    {
      kind: 'hatch',
      layer: 'FILL',
      pattern: 'ANSI37',
      loops: [
        [
          [4000, 0],
          [4500, 0],
          [4250, 400],
        ],
      ],
    },
    {
      kind: 'spline',
      layer: 'CURVE',
      ctrl: [
        [0, 1000],
        [500, 1500],
        [1000, 1000],
        [1500, 1500],
      ],
    },
    {
      kind: 'spline',
      layer: 'CURVE',
      degree: 2,
      ctrl: [
        [2000, 1000],
        [2500, 1600],
        [3000, 1000],
      ],
      knots: [0, 0, 0, 1, 1, 1],
      weights: [1, 0.5, 1],
    },
    {
      kind: 'spline',
      layer: 'CURVE',
      fit: [
        [4000, 1000],
        [4400, 1400],
        [4800, 1100],
        [5200, 1500],
      ],
    },
    { kind: 'line', layer: 'NOTE', from: [0, -1000], to: [5000, -1000] },
  ],
};
