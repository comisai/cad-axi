// A drawing read once is kept in the caller's private cache, and the next
// command on the same file prints the same answer from it. A changed file, a
// damaged entry and a refused read are never served from the cache.

import assert from 'node:assert/strict';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { type Ent, writeDxf } from '../fixtures/dxf.ts';
import { body, runBinary, tempDir } from '../helpers.ts';

/** An invented sheet of about 2 MB: pipe runs, valve symbols and tags. */
function largeDxf(): Buffer {
  const model: Ent[] = [];
  for (let i = 0; i < 4200; i++) {
    const x = (i % 70) * 400;
    const y = Math.floor(i / 70) * 700;
    model.push({
      kind: 'LINE',
      layer: 'PIPE-EDGE',
      from: [x, y],
      to: [x + 350.5, y],
    });
    model.push({
      kind: 'LWPOLYLINE',
      layer: 'PIPE-CL',
      pts: [
        [x, y + 50],
        [x + 100.25, y + 80],
        [x + 350, y + 50],
      ],
    });
    if (i % 4 === 0)
      model.push({
        kind: 'INSERT',
        layer: 'SYM',
        block: 'VALVE',
        at: [x, y + 100],
      });
    if (i % 5 === 0)
      model.push({
        kind: 'TEXT',
        layer: 'TAG',
        at: [x, y + 150],
        height: 100,
        value: `TAG ${i % 90}`,
      });
  }
  return writeDxf({
    units: 4,
    layers: ['PIPE-EDGE', 'PIPE-CL', 'SYM', 'TAG'].map((name, i) => ({
      name,
      color: i + 1,
    })),
    blocks: [
      {
        name: 'VALVE',
        entities: [
          { kind: 'CIRCLE', layer: 'SYM', center: [0, 0], radius: 20 },
        ],
      },
    ],
    model,
  });
}

let source: Buffer;
before(() => {
  source = largeDxf();
});

/** A folder of its own with the drawing in it and an empty cache. */
function work() {
  const dir = tempDir();
  const kept = join(dir, 'kept');
  const file = join(dir, 'large.dxf');
  writeFileSync(file, source);
  const run = (args: string[], env: Record<string, string> = {}) =>
    runBinary(args, dir, { CAD_AXI_CACHE: kept, ...env });
  const ok = async (args: string[], env: Record<string, string> = {}) => {
    const r = await run(args, env);
    assert.equal(r.code, 0, `${args.join(' ')}: ${r.stdout}`);
    assert.equal(r.stderr, '');
    return r.stdout;
  };
  const state = async (...args: string[]) =>
    body(await ok(['info', ...args])).cache;
  const entries = () =>
    existsSync(kept) ? readdirSync(kept).sort() : ([] as string[]);
  /** Each entry's inode: a read that was kept again has a new one. */
  const written = () => entries().map((n) => statSync(join(kept, n)).ino);
  return { dir, kept, file, run, ok, state, entries, written };
}

/** Change bytes of the drawing without changing its size or its mtime. */
function rewrite(file: string, from: string, to: string): void {
  assert.equal(from.length, to.length);
  const stat = statSync(file);
  const text = readFileSync(file, 'latin1');
  assert.ok(text.includes(from));
  writeFileSync(file, text.replaceAll(from, to), 'latin1');
  utimesSync(file, stat.atime, stat.mtime);
}

describe('a drawing already read is reused', () => {
  it('misses first, then hits, and prints byte-identical output', async () => {
    assert.ok(source.length > 1.5 * 1024 * 1024);
    const w = work();
    const first = await w.ok(['layers', 'large.dxf', '--full']);
    assert.equal(w.entries().length, 1);
    const kept = w.written();
    const second = await w.ok(['layers', 'large.dxf', '--full']);
    assert.equal(second, first);
    assert.deepEqual(w.written(), kept);
    assert.equal(await w.ok(['layers', 'large.dxf', '--full']), first);
    const fresh = await w.ok(['layers', 'large.dxf', '--full', '--no-cache']);
    assert.equal(fresh, first);
  });

  it('says in info whether the read was a hit or a miss', async () => {
    const w = work();
    const first = body(await w.ok(['info', 'large.dxf', '--full']));
    const second = body(await w.ok(['info', 'large.dxf', '--full']));
    assert.equal(first.cache, 'miss');
    assert.equal(second.cache, 'hit');
    assert.deepEqual({ ...second, cache: 'miss' }, first);
  });

  it('answers every reading command the same from the cache', async () => {
    const w = work();
    copyFileSync(w.file, join(w.dir, 'other.dxf'));
    for (const args of [
      ['blocks', 'large.dxf'],
      ['texts', 'large.dxf'],
      ['query', 'large.dxf', '--type', 'INSERT'],
      ['measure', 'large.dxf'],
      ['runs', 'large.dxf', '--layer', 'PIPE-CL'],
      ['texts', 'large.dxf', '--lines'],
      ['measure', 'large.dxf', '--by', 'size', '--layer', 'PIPE-CL'],
      [
        'runs',
        'large.dxf',
        '--layer',
        'PIPE-CL',
        '--region',
        '0,0,7000,7000',
        '--full',
      ],
      ['area', 'large.dxf'],
      ['check', 'large.dxf'],
      [
        'overlap',
        'large.dxf',
        '--region',
        '0,0,14000,7000',
        '--region',
        '14000,0,28000,7000',
        '--shift',
        '14000,0',
      ],
      ['diff', 'large.dxf', 'other.dxf'],
    ]) {
      const fresh = await w.ok([...args, '--no-cache']);
      await w.ok(args);
      assert.equal(await w.ok(args), fresh, args.join(' '));
    }
  });

  it('reads again when a byte of the file changes, at the same size and time', async () => {
    const w = work();
    await w.ok(['layers', 'large.dxf']);
    assert.equal(await w.state('large.dxf'), 'miss');
    assert.equal(await w.state('large.dxf'), 'hit');
    rewrite(w.file, 'PIPE-EDGE', 'PIPE-EDGY');
    assert.equal(await w.state('large.dxf'), 'miss');
    assert.match(await w.ok(['layers', 'large.dxf']), /PIPE-EDGY/);
  });

  it('reads again when the file is written again or lives elsewhere', async () => {
    const w = work();
    assert.equal(await w.state('large.dxf'), 'miss');
    const later = new Date(statSync(w.file).mtimeMs + 5000);
    utimesSync(w.file, later, later);
    assert.equal(await w.state('large.dxf'), 'miss');
    const other = join(w.dir, 'copy.dxf');
    copyFileSync(w.file, other);
    utimesSync(other, later, later);
    assert.equal(await w.state('copy.dxf'), 'miss');
    assert.equal(await w.state('large.dxf'), 'hit');
  });

  it('keeps one entry for each way of reading', async () => {
    const w = work();
    await w.ok(['info', 'large.dxf']);
    assert.equal(w.entries().length, 1);
    await w.ok(['layers', 'large.dxf']);
    assert.equal(w.entries().length, 2);
    await w.ok(['layers', 'large.dxf', '--max-bytes', '100000000']);
    assert.equal(w.entries().length, 3);
  });

  it('ignores a damaged or cut entry and replaces it', async () => {
    const w = work();
    const first = await w.ok(['layers', 'large.dxf']);
    const [name] = w.entries() as [string];
    const path = join(w.kept, name);
    const whole = readFileSync(path);
    const flipped = Buffer.from(whole);
    const at = flipped.length - 20;
    flipped[at] = (flipped[at] as number) ^ 0xff;
    for (const damaged of [
      flipped,
      whole.subarray(0, whole.length >> 1),
      Buffer.from('not an entry'),
      Buffer.alloc(0),
    ]) {
      writeFileSync(path, damaged);
      assert.equal(await w.ok(['layers', 'large.dxf']), first);
      assert.deepEqual(w.entries(), [name]);
      // Replaced by a good entry, which the next command uses as it is.
      assert.notDeepEqual(readFileSync(path), damaged);
      const kept = w.written();
      assert.equal(await w.ok(['layers', 'large.dxf']), first);
      assert.deepEqual(w.written(), kept);
    }
  });

  it('lets two commands read one drawing at the same time', async () => {
    const w = work();
    const both = await Promise.all([
      w.ok(['layers', 'large.dxf']),
      w.ok(['layers', 'large.dxf']),
    ]);
    assert.equal(both[0], both[1]);
    assert.equal(w.entries().length, 1);
    assert.equal(await w.ok(['layers', 'large.dxf']), both[0]);
  });
});

describe('what is kept, and where', () => {
  it('is private to its owner', async () => {
    const w = work();
    await w.ok(['layers', 'large.dxf']);
    assert.equal(statSync(w.kept).mode & 0o777, 0o700);
    for (const name of w.entries())
      assert.equal(statSync(join(w.kept, name)).mode & 0o777, 0o600);
  });

  it('goes to XDG_CACHE_HOME, or to ~/.cache', async () => {
    const w = work();
    const xdg = join(w.dir, 'xdg');
    await w.ok(['layers', 'large.dxf'], {
      CAD_AXI_CACHE: '',
      XDG_CACHE_HOME: xdg,
    });
    assert.equal(readdirSync(join(xdg, 'cad-axi')).length, 1);
    await w.ok(['layers', 'large.dxf'], { CAD_AXI_CACHE: '' });
    assert.equal(readdirSync(join(w.dir, '.cache', 'cad-axi')).length, 1);
  });

  it('is nothing with --no-cache or CAD_AXI_CACHE=off', async () => {
    const w = work();
    assert.equal(await w.state('large.dxf', '--no-cache'), 'off');
    const off = body(
      await w.ok(['info', 'large.dxf'], { CAD_AXI_CACHE: 'off' }),
    );
    assert.equal(off.cache, 'off');
    assert.deepEqual(w.entries(), []);
    assert.equal(existsSync(join(w.dir, '.cache')), false);
  });

  it('refuses a cache folder that is not a full path', async () => {
    const w = work();
    const r = await w.run(['layers', 'large.dxf'], { CAD_AXI_CACHE: 'kept' });
    assert.equal(r.code, 2, r.stdout);
    assert.equal(body(r.stdout).code, 'usage');
  });

  it('is not used in a folder others can write to', async () => {
    const w = work();
    mkdirSync(w.kept);
    chmodSync(w.kept, 0o777);
    assert.equal(await w.state('large.dxf'), 'off');
    assert.deepEqual(w.entries(), []);
  });

  it('does not stop a command when it cannot be made', async () => {
    const w = work();
    writeFileSync(w.kept, 'a file where the folder should be\n');
    const doc = body(await w.ok(['info', 'large.dxf']));
    assert.equal(doc.cache, 'off');
  });

  it('never holds a refused read', async () => {
    const w = work();
    writeFileSync(
      join(w.dir, 'fake.dwg'),
      'AC1032 but nothing else of a drawing',
    );
    for (let i = 0; i < 2; i++) {
      const r = await w.run(['layers', 'fake.dwg']);
      assert.equal(r.code, 1, r.stdout);
      assert.deepEqual(w.entries(), []);
    }
  });

  it('does not outlast COMIS_DEADLINE', async () => {
    const w = work();
    await w.ok(['layers', 'large.dxf']);
    const r = await w.run(['layers', 'large.dxf'], {
      COMIS_DEADLINE: String(Date.now() - 1000),
    });
    assert.equal(r.code, 1, r.stdout);
    assert.equal(body(r.stdout).code, 'timed_out');
  });

  it('is not what a written drawing is checked against', async () => {
    const w = work();
    await w.ok(['convert', 'large.dxf', '--out', 'copy.dwg']);
    assert.deepEqual(w.entries(), []);
  });
});
