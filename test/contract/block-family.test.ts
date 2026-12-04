import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, it } from 'node:test';
import { blockFamilyDxf, PLAN_VIEW } from '../fixtures/block-family.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

const dir = tempDir();

async function read(...args: string[]) {
  const result = await runBinary(args, dir);
  assert.equal(result.code, 0, result.stdout);
  return body(result.stdout);
}

before(async () => {
  writeFileSync(join(dir, 'sheet.dxf'), blockFamilyDxf());
  await read('convert', 'sheet.dxf', '--out', 'sheet.dwg');
});

for (const file of ['sheet.dxf', 'sheet.dwg']) {
  it(`query --count --match counts inserts of every block whose name holds the text in ${file}`, async () => {
    const all = await read(
      'query',
      file,
      '--count',
      '--match',
      'drain - type a',
      '--save',
      `match-${file}.json`,
    );
    assert.deepEqual(rowsOf(all, 'match_counts'), [
      { match: 'drain - type a', inserts: 6, blocks: 3, nested: 0, total: 6 },
    ]);
    assert.deepEqual(rowsOf(all, 'block_counts'), [
      {
        block: 'Drain - Type A-1001-PLAN',
        region: null,
        inserts: 3,
        nested: 0,
        total: 3,
      },
      {
        block: 'Drain - Type A-V22-PLAN',
        region: null,
        inserts: 2,
        nested: 0,
        total: 2,
      },
      {
        block: 'Drain - Type A-1001-SECTION',
        region: null,
        inserts: 1,
        nested: 0,
        total: 1,
      },
    ]);
    const saved = JSON.parse(
      readFileSync(join(dir, `match-${file}.json`), 'utf8'),
    );
    assert.equal(saved.match_counts[0].inserts, 6);
    assert.equal(saved.block_counts.length, 3);

    const plan = await read(
      'query',
      file,
      '--count',
      '--match',
      'Drain - Type A',
      '--match',
      'Gate',
      '--region',
      PLAN_VIEW,
    );
    assert.deepEqual(rowsOf(plan, 'match_counts'), [
      {
        match: 'Drain - Type A',
        region: PLAN_VIEW,
        inserts: 5,
        blocks: 2,
        nested: 0,
        total: 5,
      },
      {
        match: 'Gate',
        region: PLAN_VIEW,
        inserts: 1,
        blocks: 1,
        nested: 0,
        total: 1,
      },
    ]);
    // A matched name with no insert in any region gets no row.
    assert.deepEqual(
      rowsOf(plan, 'block_counts').map((r) => [r.block, r.inserts]),
      [
        ['Drain - Type A-1001-PLAN', 3],
        ['Drain - Type A-V22-PLAN', 2],
        ['Valve - Gate-3003-PLAN', 1],
      ],
    );

    const rows = rowsOf(
      await read('query', file, '--match', 'type a', '--region', PLAN_VIEW),
      'entities',
    );
    assert.equal(rows.length, 5);
    assert.ok(rows.every((r) => r.kind === 'INSERT'));
  });

  it(`blocks --by family groups the names of one family by view in ${file}`, async () => {
    const doc = await read(
      'blocks',
      file,
      '--by',
      'family',
      '--full',
      '--save',
      `families-${file}.json`,
    );
    const rows = rowsOf(doc, 'families');
    assert.deepEqual(rows[0], {
      family: 'Drain - Type A',
      views: 'PLAN: 5, SECTION: 1',
      inserts: 6,
      blocks: 3,
      names:
        'Drain - Type A-1001-PLAN; Drain - Type A-V22-PLAN; Drain - Type A-1001-SECTION',
    });
    const byFamily = new Map(rows.map((r) => [r.family, r]));
    assert.equal(byFamily.get('Valve - Gate')?.views, 'PLAN: 1');
    // A name without a view is its own family.
    assert.equal(byFamily.get('TITLE-BLOCK')?.views, null);
    assert.equal(byFamily.get('TITLE-BLOCK')?.inserts, 1);
    assert.equal(byFamily.get('Filler 3 - Type 3')?.views, 'PLAN: 0');
    assert.deepEqual(rowsOf(doc, 'views'), [
      { view: 'PLAN', blocks: 23, inserts: 6 },
      { view: 'SECTION', blocks: 1, inserts: 1 },
    ]);
    const saved = JSON.parse(
      readFileSync(join(dir, `families-${file}.json`), 'utf8'),
    );
    assert.deepEqual(saved.families[0].names, [
      'Drain - Type A-1001-PLAN',
      'Drain - Type A-V22-PLAN',
      'Drain - Type A-1001-SECTION',
    ]);
    assert.deepEqual(saved.families[0].views, { PLAN: 5, SECTION: 1 });
  });
}

it('keeps every name whole when fewer than 20 names share a view', async () => {
  writeFileSync(
    join(dir, 'few.dxf'),
    Buffer.from(
      blockFamilyDxf()
        .toString('latin1')
        .replace(/Filler (\d+) - Type \d+-\d+-PLAN/g, 'Filler $1'),
      'latin1',
    ),
  );
  const rows = rowsOf(
    await read('blocks', 'few.dxf', '--by', 'family', '--full'),
    'families',
  );
  assert.ok(rows.some((r) => r.family === 'Drain - Type A-1001-PLAN'));
  assert.ok(rows.every((r) => r.views === null));
});

it('rejects a --by that is not family and an empty --match', async () => {
  for (const args of [
    ['blocks', 'missing.dwg', '--by', 'type'],
    ['query', 'missing.dwg', '--count', '--match', ''],
  ]) {
    const result = await runBinary(args, dir);
    assert.equal(result.code, 2, result.stdout);
  }
});
