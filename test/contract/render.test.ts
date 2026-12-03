import assert from 'node:assert/strict';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, it } from 'node:test';
import { boundModelDxf, VIEW } from '../fixtures/render-clip.ts';
import { body, runBinary, tempDir } from '../helpers.ts';

const dir = tempDir();

async function read(...args: string[]) {
  const result = await runBinary(args, dir);
  assert.equal(result.code, 0, result.stdout);
  return body(result.stdout);
}

/** Every x,y pair the picture draws or writes at. */
function coordinates(svg: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const [, d] of svg.matchAll(/ d="([^"]*)"/g))
    for (const [, x, y] of (d as string).matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g))
      out.push([Number(x), Number(y)]);
  for (const [, x, y] of svg.matchAll(/<text x="(-?[\d.]+)" y="(-?[\d.]+)"/g))
    out.push([Number(x), Number(y)]);
  return out;
}

before(async () => {
  writeFileSync(join(dir, 'sheet.dxf'), boundModelDxf());
  await read('convert', 'sheet.dxf', '--out', 'sheet.dwg');
});

for (const file of ['sheet.dxf', 'sheet.dwg']) {
  it(`render --region cuts the contents of a block that spans the sheet in ${file}`, async () => {
    const out = `view-${file}.svg`;
    const doc = await read('render', file, '--out', out, '--region', VIEW);
    // 100 short lines in the view, the long line cut once, and three of the
    // outline's four sides (a polyline draws side by side), two of them cut.
    assert.equal(doc.shapes, 104);
    assert.equal(doc.texts, 1);
    const path = join(dir, out);
    assert.ok(statSync(path).size < 50_000, `${statSync(path).size} bytes`);
    const svg = readFileSync(path, 'utf8');
    const [, width, height] = svg.match(/viewBox="0 0 (\d+) (\d+)"/) ?? [];
    const points = coordinates(svg);
    assert.ok(points.length > 200);
    for (const [x, y] of points) {
      assert.ok(x >= 0 && x <= Number(width), `x ${x} outside the view`);
      assert.ok(y >= 0 && y <= Number(height), `y ${y} outside the view`);
    }
    assert.ok(svg.includes('INSIDE'));
    assert.ok(!svg.includes('OUTSIDE'));
  });

  it(`render names smaller regions when a picture of ${file} is too large`, async () => {
    const result = await runBinary(
      ['render', file, '--out', `all-${file}.svg`, '--max-points', '500'],
      dir,
    );
    assert.equal(result.code, 1, result.stdout);
    const doc = body(result.stdout);
    assert.equal(doc.code, 'too_large');
    assert.match(String(doc.message), /--region/);
    assert.equal(doc.limit, 500);
    assert.ok(Number(doc.points) > 500);
    const boxes = String(doc.suggested_regions)
      .split(' ')
      .map((b) => b.split(',').map(Number));
    assert.equal(boxes.length, 4);
    // The four boxes tile the extents of what would be drawn.
    const xs = boxes.flatMap(([x0, , x1]) => [x0, x1]) as number[];
    const ys = boxes.flatMap(([, y0, , y1]) => [y0, y1]) as number[];
    assert.ok(Math.min(...xs) <= -50000 && Math.max(...xs) >= 150000);
    assert.ok(Math.min(...ys) <= 200 && Math.max(...ys) >= 9500);

    // Each suggested box draws within the same limit's reach of the view.
    const first = boxes[0]?.join(',') as string;
    const part = await read(
      'render',
      file,
      '--out',
      `part-${file}.svg`,
      '--region',
      first,
    );
    assert.ok(Number(part.shapes) > 0);
  });
}
