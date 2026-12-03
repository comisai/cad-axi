// Answers that used to mislead: a dropped --by, a save that went unsaid,
// warnings that were counted and never listed, two counts for one refusal,
// and a damaged drawing sent to the PDF tool.

import assert from 'node:assert/strict';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import {
  hatchAndMaterialDxf,
  manyTextsDxf,
  missingStyleDxf,
  twoColourDxf,
} from '../fixtures/plain-answers.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

let dir: string;
const run = (...args: string[]) => runBinary(args, dir);
const answer = async (exit: number, ...args: string[]) => {
  const r = await run(...args);
  assert.equal(r.code, exit, `${args.join(' ')}: ${r.stdout}`);
  return body(r.stdout);
};
const ok = (...args: string[]) => answer(0, ...args);

before(async () => {
  dir = realpathSync(tempDir());
  writeFileSync(join(dir, 'two.dxf'), twoColourDxf());
  writeFileSync(join(dir, 'many.dxf'), manyTextsDxf(3000));
  writeFileSync(join(dir, 'hatch.dxf'), hatchAndMaterialDxf());
  writeFileSync(join(dir, 'style.dxf'), missingStyleDxf());
  writeFileSync(
    join(dir, 'spec.json'),
    JSON.stringify({
      entities: [
        { kind: 'line', from: [0, 0], to: [10, 0] },
        { kind: 'text', at: [0, 2], height: 1, value: 'note' },
      ],
    }),
  );
  await ok('create', '--spec', 'spec.json', '--out', 'small.dwg');
});

describe('measure --by with --layer or --group', () => {
  const lengths = async (...args: string[]) =>
    new Map(
      rowsOf(await ok('measure', 'two.dxf', ...args), 'groups').map((r) => [
        r.group,
        r.length,
      ]),
    );

  it('splits each layer by colour', async () => {
    assert.deepEqual(
      await lengths('--by', 'color', '--layer', 'WET-AXIS'),
      new Map([
        ['WET-AXIS · 3', 10],
        ['WET-AXIS · 1', 4],
      ]),
    );
  });

  it('splits each group by linetype', async () => {
    assert.deepEqual(
      await lengths('--by', 'linetype', '--group', 'wet=WET-AXIS'),
      new Map([
        ['wet · Continuous', 10],
        ['wet · DASHED', 4],
      ]),
    );
  });

  it('keeps one row for each layer without --by', async () => {
    assert.deepEqual(
      await lengths('--layer', 'WET-AXIS'),
      new Map([['WET-AXIS', 14]]),
    );
  });
});

describe('--save with a --full output over the limit', () => {
  it('says which file was saved, and how many rows it holds', async () => {
    const doc = await answer(
      1,
      'texts',
      'many.dxf',
      '--full',
      '--save',
      'all.json',
    );
    assert.equal(doc.code, 'output_too_large');
    assert.equal(doc.saved, 'all.json (3000 rows)');
    const saved = JSON.parse(readFileSync(join(dir, 'all.json'), 'utf8')) as {
      texts: unknown[];
    };
    assert.equal(saved.texts.length, 3000);
  });

  it('says nothing about a file when none was asked for', async () => {
    const doc = await answer(1, 'texts', 'many.dxf', '--full');
    assert.equal(doc.code, 'output_too_large');
    assert.equal(doc.saved, undefined);
  });
});

describe('read warnings', () => {
  it('info --full and check --full list what info and check count', async () => {
    // Text in a style the drawing does not define: the reader warns.
    const short = await ok('info', 'style.dxf');
    assert.ok(Number(short.read_warnings) > 0, 'the drawing warns');
    assert.equal(short.read_notes, undefined);

    for (const command of ['info', 'check']) {
      const doc = await ok(command, 'style.dxf', '--full');
      const notes = rowsOf(doc, 'read_notes');
      assert.ok(
        notes.some(
          (n) =>
            n.level === 'warning' &&
            /TextStyle table reference .* not found/.test(String(n.text)),
        ),
        JSON.stringify(notes),
      );
      assert.equal(
        notes.reduce((s, n) => s + Number(n.count), 0),
        short.read_warnings,
      );
    }
  });
});

describe('a reader message that holds a path', () => {
  it('keeps only the last name', async () => {
    const doc = await ok('info', 'style.dxf', '--full');
    const texts = rowsOf(doc, 'read_notes').map((n) => String(n.text));
    assert.ok(
      texts.some((t) => t.includes('Absent-Style')),
      JSON.stringify(texts),
    );
    assert.doesNotMatch(JSON.stringify(texts), /invented|deeper/);
  });
});

describe('a drawing the writer cannot carry', () => {
  it('counts the same kinds in info and convert, and names the DXF extra', async () => {
    const info = await ok('info', 'hatch.dxf');
    assert.equal(info.editable, 'no');
    const reason = String(info.editable_reason);
    const count = Number(/holds (\d+) kinds?/.exec(reason)?.[1]);
    assert.ok(count >= 1, reason);
    assert.match(
      reason,
      /DXF copy would also drop .*MATERIAL \(in DXF\) \(1\)/,
    );
    for (const out of ['hatch-copy.dwg', 'hatch-copy.dxf']) {
      const doc = await answer(1, 'convert', 'hatch.dxf', '--out', out);
      assert.equal(doc.code, 'would_lose');
      assert.equal(doc.losses, count);
      assert.match(String(doc.message), new RegExp(`holds ${count} kinds?`));
      assert.equal(
        doc.dxf_only,
        out.endsWith('.dxf') ? 'MATERIAL (in DXF) x1' : undefined,
      );
    }
  });
});

describe('a drawing whose beginning is gone', () => {
  it('is damaged, not a file for the PDF tool', async () => {
    const whole = readFileSync(join(dir, 'small.dwg'));
    writeFileSync(join(dir, 'cut.dwg'), whole.subarray(128));
    writeFileSync(join(dir, 'CUT.DXF'), 'no drawing starts like this\n');
    writeFileSync(join(dir, 'cut.bin'), whole.subarray(128));
    for (const [file, format] of [
      ['cut.dwg', 'DWG'],
      ['CUT.DXF', 'DXF'],
    ] as const) {
      const doc = await answer(1, 'info', file);
      assert.equal(doc.code, 'damaged');
      assert.match(
        String(doc.message),
        new RegExp(`does not start like a ${format}.*Ask for the file again`),
      );
      assert.doesNotMatch(String(doc.message), /PDF|cut/i);
    }
    // A file that does not say it is a drawing is still not one.
    assert.equal((await answer(1, 'info', 'cut.bin')).code, 'not_cad');
  });
});
