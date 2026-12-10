import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, it } from 'node:test';
import {
  overlapArrayDxf,
  overlapInsertsDxf,
} from '../fixtures/overlap-inserts.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

const dir = tempDir();

async function read(...args: string[]) {
  const result = await runBinary(args, dir);
  assert.equal(result.code, 0, result.stdout);
  return body(result.stdout);
}

const count = (file: string, ...args: string[]) =>
  read('query', file, '--count', ...args);

type Doc = Record<string, unknown>;
const groups = (doc: Doc) =>
  doc.overlap_groups === undefined ? [] : rowsOf(doc, 'overlap_groups');
const findings = (doc: Doc) =>
  groups(doc).map((g) => [g.finding, g.family, g.inserts]);

before(async () => {
  writeFileSync(join(dir, 'items.dxf'), overlapInsertsDxf());
  writeFileSync(join(dir, 'array.dxf'), overlapArrayDxf());
  writeFileSync(join(dir, 'huge.dxf'), overlapArrayDxf(500, 500));
  await read('convert', 'items.dxf', '--out', 'items.dwg');
});

for (const file of ['items.dxf', 'items.dwg']) {
  it(`gives each insert's drawn box, turned, scaled and nested, in ${file}`, async () => {
    const boxes = async (block: string) =>
      rowsOf(await read('query', file, '--block', block, '--full'), 'entities');
    assert.equal((await boxes('UNIT'))[0]?.box, '19960,-20,20000,180');
    assert.equal((await boxes('ARCH'))[0]?.box, '24900,-70.71,25070.71,100');
    assert.equal((await boxes('ASSEMBLY'))[0]?.box, '29900,60,30000,100');
    // What a frozen layer holds is not drawn; text has no measured width.
    assert.equal((await boxes('DESK'))[0]?.box, '40000,0,40200,200');
    const plain = rowsOf(
      await read('query', file, '--block', 'DRAIN'),
      'entities',
    );
    assert.match(String(plain[0]?.detail), /box -100,-100,100,100/);
    const notes = await read('query', file, '--block', 'NOTE', '--full');
    assert.ok(rowsOf(notes, 'entities').every((r) => !r.box));
    assert.match(String(notes.overlaps), /2 have no drawn box/);

    await read('query', file, '--block', 'UNIT', '--save', `b-${file}.json`);
    const saved = JSON.parse(readFileSync(join(dir, `b-${file}.json`), 'utf8'));
    assert.deepEqual(saved.entities[0].box, [19960, -20, 20000, 180]);
  });

  it(`reports exact and shifted duplicates of ${file} and counts them as before`, async () => {
    const exact = await count(file, '--block', 'DRAIN');
    assert.deepEqual(rowsOf(exact, 'block_counts'), [
      { block: 'DRAIN', region: null, inserts: 3, without_duplicates: 2 },
    ]);
    const [group] = groups(exact);
    assert.equal(groups(exact).length, 1);
    assert.equal(group?.finding, 'duplicate');
    assert.equal(group?.inserts, 2);
    assert.equal(group?.covered, 100);
    assert.equal(group?.apart, 0);
    assert.equal(group?.layers, 'ITEMS, OTHER');
    assert.equal(String(group?.handles).split('; ').length, 2);
    assert.equal(group?.boxes, '-100,-100,100,100; -100,-100,100,100');
    assert.match(String(exact.overlaps), /80%/);
    assert.match(String(exact.overlaps), /--merge-overlaps/);

    const shifted = await count(file, '--block', 'HEAD', '--space', 'all');
    assert.deepEqual(findings(shifted), [['duplicate', 'HEAD', 2]]);
    assert.equal(groups(shifted)[0]?.apart, 5);
    assert.deepEqual(rowsOf(shifted, 'block_counts'), [
      { block: 'HEAD', region: null, inserts: 4, without_duplicates: 3 },
    ]);
  });

  it(`counts duplicates once only when asked, in ${file}`, async () => {
    const merged = await count(
      file,
      '--block',
      'DRAIN',
      '--match',
      'HEAD',
      '--merge-overlaps',
    );
    assert.deepEqual(rowsOf(merged, 'block_counts'), [
      { block: 'DRAIN', region: null, inserts: 2, duplicates_left_out: 1 },
      { block: 'HEAD', region: null, inserts: 2, duplicates_left_out: 1 },
    ]);
    assert.deepEqual(rowsOf(merged, 'match_counts'), [
      { match: 'HEAD', inserts: 2, blocks: 1, duplicates_left_out: 1 },
    ]);
    assert.equal(groups(merged).length, 2);
    // A pair cut by a region's edge is one insert in that region.
    const cut = await count(
      file,
      '--block',
      'HEAD',
      '--merge-overlaps',
      '--region',
      '-1,9000,2,11000',
      '--region',
      '-1,9000,9,11000',
    );
    assert.deepEqual(
      rowsOf(cut, 'block_counts').map((r) => r.inserts),
      [1, 1],
    );
  });

  it(`takes another share, and never chains a row of inserts into one, in ${file}`, async () => {
    const chain = await count(file, '--block', 'CHAIN');
    assert.deepEqual(findings(chain)[0], ['duplicate', 'CHAIN', 2]);
    assert.equal(rowsOf(chain, 'block_counts')[0]?.without_duplicates, 2);
    const loose = await count(
      file,
      '--block',
      'CHAIN',
      '--overlap-share',
      '70',
    );
    assert.deepEqual(findings(loose), [['duplicate', 'CHAIN', 3]]);
    const strict = await count(
      file,
      '--block',
      'CHAIN',
      '--overlap-share',
      '95',
    );
    assert.ok(findings(strict).every(([f]) => f !== 'duplicate'));
    assert.deepEqual(rowsOf(strict, 'block_counts'), [
      { block: 'CHAIN', region: null, inserts: 3 },
    ]);
  });

  it(`keeps items stacked on purpose apart, and says so, in ${file}`, async () => {
    const tanks = await count(file, '--block', 'TANK', '--merge-overlaps');
    assert.deepEqual(findings(tanks), [
      ['stacked: elevations differ', 'TANK', 2],
    ]);
    assert.equal(rowsOf(tanks, 'block_counts')[0]?.inserts, 2);
    const sockets = await count(file, '--block', 'SOCKET', '--merge-overlaps');
    assert.deepEqual(findings(sockets), [
      ['duplicate', 'SOCKET', 2],
      ['stacked: attributes differ', 'SOCKET', 2],
    ]);
    assert.equal(rowsOf(sockets, 'block_counts')[0]?.inserts, 3);
  });

  it(`compares turned and scaled inserts by what they draw in ${file}`, async () => {
    const unit = await count(file, '--block', 'UNIT', '--merge-overlaps');
    assert.deepEqual(findings(unit), [['duplicate', 'UNIT', 2]]);
    assert.equal(rowsOf(unit, 'block_counts')[0]?.inserts, 3);
    // Neighbours at 45 degrees: their upright boxes cover each other, they do not.
    for (const block of ['GRILLE', 'BAKED']) {
      const doc = await count(file, '--block', block, '--merge-overlaps');
      assert.ok(
        findings(doc).every(([f]) => f !== 'duplicate'),
        block,
      );
      assert.equal(rowsOf(doc, 'block_counts')[0]?.inserts, 2);
    }
    const desks = await count(file, '--block', 'DESK');
    assert.ok(findings(desks).every(([f]) => f !== 'duplicate'));
  });

  it(`compares the inserts inside other blocks with --nested in ${file}`, async () => {
    const plain = await count(file, '--block', 'PUMP');
    assert.equal(groups(plain).length, 0);
    assert.match(String(plain.overlaps), /^none/);
    const nested = await count(file, '--block', 'PUMP', '--nested');
    assert.deepEqual(findings(nested), [['duplicate', 'PUMP', 2]]);
    assert.deepEqual(rowsOf(nested, 'block_counts'), [
      {
        block: 'PUMP',
        region: null,
        inserts: 1,
        nested: 1,
        total: 2,
        without_duplicates: 1,
      },
    ]);
    const merged = await count(
      file,
      '--block',
      'PUMP',
      '--nested',
      '--merge-overlaps',
    );
    assert.deepEqual(rowsOf(merged, 'block_counts'), [
      {
        block: 'PUMP',
        region: null,
        inserts: 1,
        nested: 0,
        total: 1,
        duplicates_left_out: 1,
      },
    ]);
  });

  it(`never merges different families on one insertion point in ${file}`, async () => {
    const doc = await count(
      file,
      '--match',
      'Basin',
      '--match',
      'Mirror',
      '--match',
      'Valve',
      '--merge-overlaps',
    );
    // One family, two element ids, drawn 5 mm apart from one insertion point.
    assert.deepEqual(findings(doc), [['duplicate', 'Basin - 600', 2]]);
    assert.equal(groups(doc)[0]?.apart, 0);
    assert.equal(groups(doc)[0]?.blocks, 2);
    assert.ok((doc.help as string[]).some((h) => /before merging/.test(h)));
    assert.deepEqual(
      rowsOf(doc, 'match_counts').map((r) => [r.match, r.inserts]),
      [
        ['Basin', 2],
        ['Mirror', 1],
        ['Valve', 2],
      ],
    );
  });

  it(`says when inserts adjoin, and never merges them, in ${file}`, async () => {
    const doc = await count(file, '--match', 'Channel', '--merge-overlaps');
    assert.deepEqual(findings(doc), [['adjoining', 'Channel - 200', 2]]);
    assert.equal(groups(doc)[0]?.covered, 0);
    assert.equal(groups(doc)[0]?.apart, 12);
    assert.equal(
      groups(doc)[0]?.boxes,
      '59900,-1200,60100,0; 59900,12,60100,712',
    );
    assert.equal(rowsOf(doc, 'match_counts')[0]?.inserts, 2);
    assert.ok((doc.help as string[]).some((h) => /labels/.test(h)));
  });
}

it('compares the instances of an array insert', async () => {
  const doc = await count('array.dxf', '--block', 'HEAD', '--merge-overlaps');
  assert.deepEqual(findings(doc), [['duplicate', 'HEAD', 2]]);
  assert.match(String(groups(doc)[0]?.handles), /\[1,0\]/);
  assert.equal(rowsOf(doc, 'block_counts')[0]?.total, 3);
});

it('saves every group, and lists them for inserts queried one by one', async () => {
  const doc = await read(
    'query',
    'items.dxf',
    '--type',
    'INSERT',
    '--save',
    'all.json',
  );
  const saved = JSON.parse(readFileSync(join(dir, 'all.json'), 'utf8'));
  assert.ok(groups(doc).length <= saved.overlap_groups.length);
  assert.equal(
    saved.overlap_groups.filter((g: Doc) => g.finding === 'duplicate').length,
    6,
  );
  assert.deepEqual(saved.overlap_groups[0].boxes[0], [-100, -100, 100, 100]);
});

it('says when there are too many inserts to compare, and refuses to merge them', async () => {
  const doc = await count('huge.dxf', '--block', 'HEAD');
  assert.equal(rowsOf(doc, 'block_counts')[0]?.total, 250_001);
  assert.match(String(doc.overlaps), /^not checked/);
  const refused = await runBinary(
    ['query', 'huge.dxf', '--count', '--block', 'HEAD', '--merge-overlaps'],
    dir,
  );
  assert.equal(refused.code, 1, refused.stdout);
  assert.equal(body(refused.stdout).code, 'too_large');
});

it('rejects the overlap flags where they mean nothing', async () => {
  for (const [args, message] of [
    [['--merge-overlaps'], /--count/],
    [['--overlap-share', '49'], /--overlap-share/],
    [['--overlap-share', '101'], /--overlap-share/],
    [['--overlap-share', 'most'], /--overlap-share/],
  ] as const) {
    const result = await runBinary(['query', 'missing.dwg', ...args], dir);
    assert.equal(result.code, 2, result.stdout);
    assert.match(String(body(result.stdout).message), message);
  }
});
