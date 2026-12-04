import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, it } from 'node:test';
import { arrayDxf, arrayViewsDxf, bathroomsDxf } from '../fixtures/arrays.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

const dir = tempDir();

async function read(...args: string[]) {
  const result = await runBinary(args, dir);
  assert.equal(result.code, 0, result.stdout);
  return body(result.stdout);
}

const saved = (file: string) =>
  JSON.parse(readFileSync(join(dir, file), 'utf8'));

before(async () => {
  writeFileSync(join(dir, 'arrays.dxf'), arrayDxf());
  writeFileSync(join(dir, 'bathrooms.dxf'), bathroomsDxf());
  writeFileSync(join(dir, 'views.dxf'), arrayViewsDxf());
  for (const name of ['arrays', 'bathrooms', 'views'])
    await read('convert', `${name}.dxf`, '--out', `${name}.dwg`);
});

const count = (
  block: string,
  inserts: number,
  nested: number,
  region = null,
) => ({
  block,
  region,
  inserts,
  nested,
  total: inserts + nested,
});

const names = ['WC', 'BASIN', 'SHOWER', 'BATHROOM', 'BENCH'];
const flags = names.flatMap((n) => ['--block', n]);

for (const kind of ['dxf', 'dwg']) {
  it(`counts a bench of bathrooms with an array as 12 basins (${kind})`, async () => {
    const out = await read(
      'query',
      `bathrooms.${kind}`,
      '--count',
      ...['--block', 'WC', '--block', 'BASIN', '--block', 'SHOWER'],
    );
    assert.deepEqual(rowsOf(out, 'block_counts'), [
      count('WC', 4, 6),
      count('BASIN', 6, 6),
      count('SHOWER', 4, 0),
    ]);
    // Without the frozen layer's WC.
    const layer = await read(
      'query',
      `bathrooms.${kind}`,
      '--count',
      '--block',
      'WC',
      '--layer',
      '0',
    );
    assert.deepEqual(rowsOf(layer, 'block_counts'), [count('WC', 3, 6)]);
  });

  it(`counts arrays as columns x rows, and what lies inside blocks (${kind})`, async () => {
    const out = await read('query', `arrays.${kind}`, '--count', ...flags);
    assert.deepEqual(rowsOf(out, 'block_counts'), [
      // 3 x 2 turned; 6 bathrooms and a 2 x 1 array of them.
      count('WC', 6, 8),
      // 2 x 3; 8 bathrooms, two benches of 3, and the four shown items of
      // the unnamed block.
      count('BASIN', 6, 18),
      count('SHOWER', 2, 0),
      count('BATHROOM', 8, 0),
      count('BENCH', 2, 0),
    ]);
    const matched = await read(
      'query',
      `arrays.${kind}`,
      '--count',
      '--match',
      'basin',
    );
    assert.deepEqual(matched.match_counts, [
      {
        match: 'basin',
        inserts: 6,
        blocks: 1,
        nested: 18,
        total: 24,
      },
    ]);
    const paper = await read(
      'query',
      `arrays.${kind}`,
      '--count',
      '--block',
      'BASIN',
      '--space',
      'Sheet',
    );
    assert.deepEqual(rowsOf(paper, 'block_counts'), [count('BASIN', 2, 0)]);
  });

  it(`places each instance for a region (${kind})`, async () => {
    const at = async (block: string, region: string) => {
      const out = await read(
        'query',
        `arrays.${kind}`,
        '--count',
        '--block',
        block,
        '--region',
        region,
      );
      const [row] = rowsOf(out, 'block_counts');
      return [row?.inserts, row?.nested];
    };
    // The 2 x 3 array: its second column, then its two upper rows.
    assert.deepEqual(await at('BASIN', '700,6000,900,9000'), [3, 0]);
    assert.deepEqual(await at('BASIN', '-100,7000,900,9000'), [4, 0]);
    // Turned and mirrored: x 20000 and 19400, y 0, 1000 and 2000.
    assert.deepEqual(await at('WC', '19300,-100,19500,2100'), [3, 0]);
    assert.deepEqual(await at('WC', '19300,1900,20100,2100'), [2, 0]);
    assert.deepEqual(await at('WC', '20100,-100,21100,2100'), [0, 0]);
    // Mirrored by its normal: world x -30000 and -31000.
    assert.deepEqual(await at('SHOWER', '-31100,-100,-30900,100'), [1, 0]);
    assert.deepEqual(await at('SHOWER', '29000,-100,32000,100'), [0, 0]);
    // An array inside a block, plain and mirrored.
    assert.deepEqual(await at('BASIN', '400,11900,1100,12100'), [0, 2]);
    assert.deepEqual(await at('BASIN', '-1100,13900,-400,14100'), [0, 2]);
    // The second of the arrayed bathrooms.
    assert.deepEqual(await at('BASIN', '43900,-100,44100,100'), [0, 1]);
  });

  it(`lists an array once, with its size and the instances in a region (${kind})`, async () => {
    const all = await read(
      'query',
      `arrays.${kind}`,
      '--block',
      'BASIN',
      '--save',
      `list-${kind}.json`,
    );
    assert.equal(
      all.instances,
      '6 inserts in 1 entity: an array insert is one row',
    );
    const [row] = saved(`list-${kind}.json`).entities;
    assert.deepEqual(row.array, {
      columns: 2,
      rows: 3,
      column_spacing: 800,
      row_spacing: 900,
    });
    assert.equal(row.instances, 6);
    assert.equal(row.points.length, 6);
    assert.match(row.detail, /array 2 x 3/);
    // A region that holds none of the first column still finds the array.
    const part = await read(
      'query',
      `arrays.${kind}`,
      '--block',
      'BASIN',
      '--region',
      '700,6000,900,9000',
      '--save',
      `part-${kind}.json`,
    );
    assert.equal(part.summary, '1 of 1 entities');
    const [inside] = saved(`part-${kind}.json`).entities;
    assert.equal(inside.instances, 3);
    assert.deepEqual(inside.points, ['800,6500', '800,7400', '800,8300']);
  });

  it(`counts arrays in the block table (${kind})`, async () => {
    const out = await read('blocks', `arrays.${kind}`, '--all');
    const by = new Map(
      rowsOf(out, 'blocks').map((r) => [r.name, [r.inserts, r.in_model]]),
    );
    // Stored: 6 direct in model, 1 in BATHROOM, 3 in BENCH, 5 in *U1, 2 on
    // the sheet. Placed in model space: 6 + 18.
    assert.deepEqual(by.get('BASIN'), [17, 24]);
    assert.deepEqual(by.get('WC'), [7, 14]);
    assert.deepEqual(by.get('BATHROOM'), [8, 8]);
    assert.deepEqual(by.get('STUB'), [8, 8]);
  });

  it(`shows the text of every instance, and measures every instance (${kind})`, async () => {
    const texts = await read('texts', `arrays.${kind}`, '--match', 'V-7');
    assert.deepEqual(
      rowsOf(texts, 'texts').map((t) => t.at),
      ['60000,100', '60000,500', '60500,100', '60500,500'],
    );
    const measured = await read('measure', `arrays.${kind}`, '--layer', 'PIPE');
    assert.equal(rowsOf(measured, 'groups')[0]?.length, 8);
  });

  it(`matches the instances of arrays between two views (${kind})`, async () => {
    const out = await read(
      'overlap',
      `views.${kind}`,
      '--region',
      '-500,-500,9000,9000',
      '--region',
      '49500,-500,59000,9000',
      '--shift',
      '50000,0',
      '--save',
      `overlap-${kind}.json`,
    );
    assert.deepEqual(rowsOf(out, 'blocks'), [
      { block: 'DRAIN', inserts_a: 6, inserts_b: 9, shared: 6, b_only: 3 },
    ]);
    assert.match(String(out.unnamed), /^1 insert of an unnamed block/);
    const only = saved(`overlap-${kind}.json`).b_only_inserts;
    assert.deepEqual(
      only.map((i: { at: number[]; column: number }) => [
        i.at[0],
        i.at[1],
        i.column,
      ]),
      [
        [51000, 6000, 1],
        [52000, 6000, 2],
        [53000, 6000, 3],
      ],
    );
    // The vote finds the same shift from the array's own places.
    const voted = await read(
      'overlap',
      `views.${kind}`,
      '--region',
      '-500,-500,9000,9000',
      '--region',
      '49500,-500,59000,9000',
    );
    assert.equal(voted.shift, '50000,0');
  });
}

it('keeps an array insert through an edit', async () => {
  writeFileSync(
    join(dir, 'ops.json'),
    JSON.stringify({
      ops: [{ op: 'add_circle', layer: '0', center: [0, 0], radius: 1 }],
    }),
  );
  await read('edit', 'arrays.dwg', '--ops', 'ops.json', '--out', 'edited.dwg');
  const out = await read('query', 'edited.dwg', '--count', ...flags);
  assert.deepEqual(
    rowsOf(out, 'block_counts').map((r) => r.total),
    [14, 24, 2, 8, 2],
  );
});

it('refuses an array too large to place one by one', async () => {
  const { writeDxf } = await import('../fixtures/dxf.ts');
  writeFileSync(
    join(dir, 'huge.dxf'),
    writeDxf({
      units: 4,
      layers: [],
      blocks: [{ name: 'DOT', entities: [] }],
      model: [
        {
          kind: 'INSERT',
          layer: '0',
          block: 'DOT',
          at: [0, 0],
          array: { cols: 30000, rows: 30000, cs: 1, rs: 1 },
        },
      ],
    }),
  );
  // Without a region the count is arithmetic.
  const all = await read('query', 'huge.dxf', '--count', '--block', 'DOT');
  assert.equal(rowsOf(all, 'block_counts')[0]?.total, 900_000_000);
  // Listing it still works: its places are left out.
  await read('query', 'huge.dxf', '--block', 'DOT', '--save', 'huge.json');
  const [row] = saved('huge.json').entities;
  assert.equal(row.instances, 900_000_000);
  assert.equal(row.points, undefined);
  const boxed = await runBinary(
    ['query', 'huge.dxf', '--count', '--block', 'DOT', '--region', '0,0,9,9'],
    dir,
  );
  assert.equal(boxed.code, 1);
  assert.equal(body(boxed.stdout).code, 'too_large');
});
