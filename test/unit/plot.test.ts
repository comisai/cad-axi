// Colour-dependent plot style tables: read as AutoCAD saves them, and the
// colour and lineweight each colour index plots with.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { plotted, readCtb } from '../../src/picture/plot.ts';
import { writeCtb } from '../fixtures/plot.ts';

describe('plot style tables', () => {
  it('maps a colour index to the colour and lineweight of its style', () => {
    const table = readCtb(
      writeCtb({
        1: { rgb: [0, 0, 0], lineweight: 0.5 },
        3: { lineweight: 0.35 },
      }),
    );
    assert.deepEqual(plotted(table, 1, undefined, -3), {
      color: '#000000',
      mm: 0.5,
    });
    // The object's own colour, the table's lineweight.
    assert.deepEqual(plotted(table, 3, undefined, 70), {
      color: '#00a000',
      mm: 0.35,
    });
    // The object's own colour and lineweight.
    assert.deepEqual(plotted(table, 5, undefined, 70), {
      color: '#0000ff',
      mm: 0.7,
    });
  });

  it('uses screen colours and object lineweights with no table', () => {
    assert.deepEqual(plotted(null, 1, undefined, -3), {
      color: '#ff0000',
      mm: 0.25,
    });
    assert.deepEqual(plotted(null, 7, undefined, 0), {
      color: '#000000',
      mm: 0.05,
    });
  });

  it('reads a table whose sizes are written in 8 bytes each', () => {
    const plain = writeCtb({ 2: { rgb: [10, 20, 30] } });
    const wide = Buffer.concat([
      plain.subarray(0, 48),
      Buffer.alloc(24),
      plain.subarray(60),
    ]);
    assert.equal(plotted(readCtb(wide), 2, undefined, -3).color, '#0a141e');
  });

  it('refuses bytes that are not a colour-dependent table', () => {
    assert.throws(() => readCtb(Buffer.from('not a table')));
    const named = writeCtb({});
    named.write('PIAFILEVERSION_2.0,STBVER1,compress', 0, 'latin1');
    assert.throws(() => readCtb(named));
    const cut = writeCtb({}).subarray(0, 100);
    assert.throws(() => readCtb(cut));
  });
});
