import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { joinLines, type LinePiece } from '../../src/model/lines.ts';
import {
  centreLineOf,
  onLabelLayer,
  sizeLabels,
} from '../../src/takeoff/sizes.ts';

let next = 1;
const piece = (
  text: string,
  x: number,
  y = 300,
  extra: Partial<LinePiece> = {},
): LinePiece => ({
  h: (next++).toString(16).toUpperCase(),
  layer: 'WET-TAGS',
  block: null,
  text,
  at: [x, y, 0],
  height: 200,
  rotation: 0,
  ...extra,
});

/** A tag split the way some programs export it: one text per piece. */
const splitTag = (x0 = 1000, y = 300) => [
  piece('Ø', x0, y),
  piece('160', x0 + 200, y),
  piece('-', x0 + 700, y),
  piece('1.0', x0 + 880, y),
  piece('%', x0 + 1220, y),
  piece('ניקוז בדיקה', x0 + 1520, y),
];

describe('label lines', () => {
  it('joins the pieces of one tag in visual order, with their handles', () => {
    const tag = splitTag();
    // Stored out of order, as a file may hold them.
    const { lines, joined, duplicates } = joinLines([...tag].reverse());
    assert.equal(lines.length, 1);
    const line = lines[0];
    assert.equal(line?.text, 'Ø 160 - 1.0 % ניקוז בדיקה');
    assert.equal(line?.parts, 6);
    assert.deepEqual(
      line?.handles,
      tag.map((t) => t.h),
    );
    assert.deepEqual(line?.at, [1000, 300, 0]);
    assert.equal(line?.height, 200);
    assert.equal(joined, 6);
    assert.equal(duplicates, 0);
  });

  it('keeps two tags apart when the gap is wider than 2.5 text heights', () => {
    const { lines } = joinLines([
      piece('Ø', 0),
      piece('110', 200),
      // "110" ends near 620; the next tag starts 3 heights later.
      piece('Ø', 620 + 600),
      piece('160', 620 + 800),
    ]);
    assert.deepEqual(
      lines.map((l) => l.text),
      ['Ø 110', 'Ø 160'],
    );
  });

  it('counts a repeated piece at the same point once', () => {
    const { lines, duplicates } = joinLines([
      piece('Ø', 0),
      piece('110', 200),
      piece('110', 200.4, 300.3),
    ]);
    assert.equal(duplicates, 1);
    assert.deepEqual(
      lines.map((l) => [l.text, l.parts]),
      [['Ø 110', 2]],
    );
  });

  it('does not join pieces of another rotation, height, layer, block or baseline', () => {
    const cases: Array<Partial<LinePiece>> = [
      { rotation: 0.05 },
      { height: 230 },
      { layer: 'OTHER' },
      { block: 'TAG' },
      { at: [200, 300 + 200, 0] },
    ];
    for (const extra of cases) {
      const { lines } = joinLines([
        piece('Ø', 0),
        piece('110', 200, 300, extra),
      ]);
      assert.equal(lines.length, 2, JSON.stringify(extra));
    }
    // Within the tolerances they join.
    const { lines } = joinLines([
      piece('Ø', 0),
      piece('110', 200, 300, {
        rotation: 0.005,
        height: 208,
        at: [200, 300 + 100, 0],
      }),
    ]);
    assert.equal(lines.length, 1);
  });

  it('joins along a rotated baseline', () => {
    const r = Math.PI / 2;
    const { lines } = joinLines([
      piece('110', 0, 200, { rotation: r }),
      piece('Ø', 0, 0, { rotation: r }),
    ]);
    assert.deepEqual(
      lines.map((l) => l.text),
      ['Ø 110'],
    );
  });

  it('leaves a text of several lines alone', () => {
    const { lines } = joinLines([piece('Ø\n110', 0), piece('note', 300)]);
    assert.equal(lines.length, 2);
  });

  it('an apart rule keeps two complete labels on one baseline apart', () => {
    const pieces = [piece('Ø110', 0), piece('Ø160', 900)];
    assert.equal(joinLines(pieces).lines.length, 1);
    const apart = (a: string, b: string) => a.includes('Ø') && b.includes('Ø');
    assert.equal(joinLines(pieces, { apart }).lines.length, 2);
  });

  it('a joined line gives a size label with its pieces', () => {
    const { lines } = joinLines(splitTag());
    const labels = sizeLabels(lines);
    assert.equal(labels.length, 1);
    assert.equal(labels[0]?.size, 'Ø160');
    assert.equal(labels[0]?.parts.length, 6);
    // The middle of the joined line, not of its first piece.
    assert.ok((labels[0]?.x ?? 0) > 1800);
  });
});

describe('label and pipe layers', () => {
  it('knows a centre-line layer by the layer it is named after', () => {
    assert.ok(centreLineOf('WET-CNTR', 'WET'));
    assert.ok(centreLineOf('WET', 'WET_CL'));
    assert.ok(centreLineOf('WET-AXIS', 'WET'));
    assert.ok(!centreLineOf('WET-CNTR', 'DRY'));
    assert.ok(!centreLineOf('WET-VENT', 'WET'));
    assert.ok(!centreLineOf('WET', 'WET'));
  });

  it('takes a leader from the tag layer or one named after it', () => {
    assert.ok(onLabelLayer('WET-TAGS', 'WET-TAGS'));
    assert.ok(onLabelLayer('WET-TAGS', 'A-WET-TAGS-LEADER'));
    assert.ok(!onLabelLayer('WET-TAGS', 'WET'));
    // A centre-line layer is a pipe layer even when it holds the name.
    assert.ok(!onLabelLayer('WET', 'WET-CNTR'));
    assert.ok(!onLabelLayer(null, 'WET'));
  });
});
