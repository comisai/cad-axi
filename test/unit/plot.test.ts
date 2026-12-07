// Plot style tables, colour-dependent and named, read as a CAD program saves
// them, and the colour and lineweight each object plots with; text laid out
// in drawing order; hatch patterns and linetypes as strokes.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { visualOrder } from '../../src/picture/bidi.ts';
import { bundledFonts } from '../../src/picture/font.ts';
import { dashOutline, patternSegments } from '../../src/picture/pattern.ts';
import { layoutText, plotted, readPlotStyles } from '../../src/picture/plot.ts';
import { writeCtb, writeStb } from '../fixtures/plot.ts';

const omit = ({
  found: _,
  ...rest
}: {
  found: boolean;
  color: string;
  mm: number;
}) => rest;

describe('plot style tables', () => {
  it('maps a colour index to the colour and lineweight of its style', () => {
    const table = readPlotStyles(
      writeCtb({
        1: { rgb: [0, 0, 0], lineweight: 0.5 },
        3: { lineweight: 0.35 },
      }),
    );
    assert.equal(table.kind, 'ctb');
    assert.deepEqual(omit(plotted(table, 1, undefined, -3)), {
      color: '#000000',
      mm: 0.5,
    });
    // The object's own colour, the table's lineweight.
    assert.deepEqual(omit(plotted(table, 3, undefined, 70)), {
      color: '#00ff00',
      mm: 0.35,
    });
    // The object's own colour and lineweight.
    assert.deepEqual(omit(plotted(table, 5, undefined, 70)), {
      color: '#0000ff',
      mm: 0.7,
    });
  });

  it('uses screen colours and object lineweights with no table', () => {
    assert.deepEqual(plotted(null, 1, undefined, -3), {
      color: '#ff0000',
      mm: 0.25,
      found: true,
    });
    // White plots black on white paper.
    assert.deepEqual(omit(plotted(null, 7, undefined, 0)), {
      color: '#000000',
      mm: 0.05,
    });
  });

  it('maps a named plot style, and says when the table lacks one', () => {
    const table = readPlotStyles(
      writeStb({ Heavy: { rgb: [0, 0, 255], lineweight: 0.7 } }),
    );
    assert.equal(table.kind, 'stb');
    assert.deepEqual(plotted(table, 1, undefined, -3, 'heavy'), {
      color: '#0000ff',
      mm: 0.7,
      found: true,
    });
    // Normal: the object's own colour and lineweight.
    assert.deepEqual(plotted(table, 1, undefined, 35, undefined), {
      color: '#ff0000',
      mm: 0.35,
      found: true,
    });
    assert.equal(plotted(table, 1, undefined, -3, 'Thin').found, false);
  });

  it('reads a table whose sizes are written in 8 bytes each', () => {
    const plain = writeCtb({ 2: { rgb: [10, 20, 30] } });
    const wide = Buffer.concat([
      plain.subarray(0, 48),
      Buffer.alloc(24),
      plain.subarray(60),
    ]);
    assert.equal(
      plotted(readPlotStyles(wide), 2, undefined, -3).color,
      '#0a141e',
    );
  });

  it('refuses bytes that are not a plot style table', () => {
    assert.throws(() => readPlotStyles(Buffer.from('not a table')));
    const other = writeCtb({});
    other.write('PIAFILEVERSION_2.0,PC3VER1,compress', 0, 'latin1');
    assert.throws(() => readPlotStyles(other));
    const cut = writeCtb({}).subarray(0, 100);
    assert.throws(() => readPlotStyles(cut));
  });
});

describe('text in drawing order', () => {
  it('runs Hebrew right to left and keeps numbers in reading order', () => {
    // "floor 12" in Hebrew letters, made up: the number stays 12.
    assert.equal(
      visualOrder('\u05e7\u05d5\u05de\u05d4 12'),
      '12 \u05d4\u05de\u05d5\u05e7',
    );
    assert.equal(
      visualOrder('\u05d0\u05d1 3.50 \u05d2'),
      '\u05d2 3.50 \u05d1\u05d0',
    );
    // Latin words keep their order inside a Hebrew line.
    assert.equal(visualOrder('\u05d0 AB \u05d1'), '\u05d1 AB \u05d0');
    // Brackets are mirrored in a right-to-left run.
    assert.equal(visualOrder('\u05d0(\u05d1)'), '(\u05d1)\u05d0');
    // A Latin line with a Hebrew word: the word alone reverses.
    assert.equal(visualOrder('A \u05d0\u05d1 B'), 'A \u05d1\u05d0 B');
    assert.equal(visualOrder('Plain 1:50'), 'Plain 1:50');
  });

  it('draws Hebrew in the bundled Hebrew font, and counts what no font has', () => {
    const fonts = bundledFonts();
    const laid = layoutText(
      {
        text: '\u05d0\u05d1 12',
        at: [0, 0],
        height: 2,
        rotation: 0,
        mtext: false,
      },
      fonts,
      '#000000',
    );
    const runs = laid.text.lines[0]?.runs ?? [];
    assert.deepEqual(
      runs.map((r) => [r.font, r.chars.join('')]),
      [
        [0, '12 '],
        [1, '\u05d1\u05d0'],
      ],
    );
    assert.equal(laid.missing, 0);
    const cjk = layoutText(
      { text: 'A\u4e00', at: [0, 0], height: 2, rotation: 0, mtext: false },
      fonts,
      '#000000',
    );
    assert.equal(cjk.missing, 1);
  });

  it('places a centred text about its alignment point', () => {
    const laid = layoutText(
      {
        text: 'ABC',
        at: [0, 0],
        align: [100, 50],
        halign: 1,
        valign: 0,
        height: 10,
        rotation: 0,
        mtext: false,
      },
      bundledFonts(),
      '#000000',
    );
    const line = laid.text.lines[0];
    assert.ok(line);
    assert.ok(Math.abs(line.origin[0] + line.width / 2 - 100) < 1e-9);
    assert.equal(line.origin[1], 50);
  });
});

describe('hatch patterns and linetypes', () => {
  it('cuts pattern lines to the inside of the boundary', () => {
    const square = [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
    ];
    // Horizontal lines 2 apart, solid.
    const segments = patternSegments([square], [[0, 0, 0, 0, 2]], 1000);
    assert.ok(segments);
    // y = 0, 2, 4, 6 and 8: the top edge, half open, is not crossed.
    assert.equal(segments.length, 5);
    for (const [a, b] of segments) {
      assert.equal(a[0], 0);
      assert.equal(b[0], 10);
    }
    // A hole is left empty, by the even-odd rule.
    const hole = [
      [4, 0.5],
      [6, 0.5],
      [6, 9.5],
      [4, 9.5],
    ];
    const holed = patternSegments([square, hole], [[0, 0, 0, 0, 2]], 1000);
    assert.equal(holed?.length, 9);
    // Too many lines: null, for the caller to fill instead.
    assert.equal(patternSegments([square], [[0, 0, 0, 0, 0.001]], 1000), null);
  });

  it('starts each repeat of a dashed pattern line at its own base point, moved along by the offset', () => {
    const box = [
      [0, 0],
      [20, 0],
      [20, 10],
      [0, 10],
    ];
    // Dashes 5 on, 5 off; each repeat 2 up and 5 along, as a brick or
    // herringbone pattern staggers its rows.
    const segments = patternSegments([box], [[0, 0, 0, 5, 2, 5, -5]], 1000);
    assert.ok(segments);
    const starts = (y: number) =>
      segments
        .filter(([a]) => a[1] === y)
        .map(([a]) => a[0])
        .sort((p, q) => p - q);
    assert.deepEqual(starts(0), [0, 10]);
    assert.deepEqual(starts(2), [5, 15]);
    assert.deepEqual(starts(4), [0, 10]);
    assert.deepEqual(starts(6), [5, 15]);
  });

  it('breaks an outline into its linetype dashes', () => {
    const pieces = dashOutline(
      [
        [0, 0],
        [10, 0],
      ],
      false,
      [2, -1],
      100,
    );
    assert.ok(pieces);
    assert.equal(pieces.length, 4);
    assert.deepEqual(pieces[0], [
      [0, 0],
      [2, 0],
    ]);
    assert.deepEqual(pieces[3], [
      [9, 0],
      [10, 0],
    ]);
  });
});
