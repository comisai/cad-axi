import assert from 'node:assert/strict';
import { it } from 'node:test';
import { buildFaces, faceAt, type Segment } from '../../src/model/faces.ts';

const seg = (a: [number, number], b: [number, number], h = '1'): Segment => ({
  a,
  b,
  h,
});

it('lines that cross close the face between them; their free ends are dropped', () => {
  // A # of four lines: only the middle square is closed.
  const faces = buildFaces(
    [
      seg([0, 10], [30, 10], 'A'),
      seg([0, 20], [30, 20], 'B'),
      seg([10, 0], [10, 30], 'C'),
      seg([20, 0], [20, 30], 'D'),
    ],
    0.001,
  );
  assert.equal(faces.length, 1);
  assert.equal(faces[0]?.area, 100);
  assert.deepEqual(faces[0]?.bbox, [10, 10, 20, 20]);
  assert.deepEqual([...(faces[0]?.handles ?? [])].sort(), ['A', 'B', 'C', 'D']);
  assert.equal(faceAt(faces, 15, 15)?.id, faces[0]?.id);
  assert.equal(faceAt(faces, 5, 5), null);
});

it('ends within the snap distance meet, and an island is a hole', () => {
  const square = (x: number, y: number, s: number, gap = 0): Segment[] => [
    seg([x, y], [x + s, y]),
    seg([x + s, y], [x + s, y + s]),
    seg([x + s, y + s], [x, y + s]),
    seg([x, y + s], [x, y + gap]),
  ];
  // The outer square's last side stops 0.0005 short of its corner.
  const faces = buildFaces(
    [...square(0, 0, 10, 0.0005), ...square(4, 4, 2)],
    0.001,
  );
  const outer = faces.find((f) => f.bbox[0] === 0);
  assert.ok(outer);
  assert.ok(Math.abs(outer.area - 96) < 1e-6);
  assert.equal(outer.holes.length, 1);
  assert.equal(faceAt(faces, 5, 5)?.area, 4);
  assert.equal(faceAt(faces, 1, 1)?.id, outer.id);
});

it('a collinear overlap and a duplicate line make no extra face', () => {
  const faces = buildFaces(
    [
      seg([0, 0], [10, 0]),
      seg([5, 0], [15, 0]),
      seg([15, 0], [15, 10]),
      seg([15, 10], [0, 10]),
      seg([0, 10], [0, 0]),
      seg([0, 10], [0, 0]),
    ],
    0.001,
  );
  assert.equal(faces.length, 1);
  assert.equal(faces[0]?.area, 150);
});
