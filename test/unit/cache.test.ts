// The parse cache without an engine: eviction, and reads that must not be kept.

import assert from 'node:assert/strict';
import {
  mkdtempSync,
  readdirSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { ParseCache, readThrough } from '../../src/bridge/cache.ts';
import type { EngineRecord } from '../../src/bridge/engine.ts';

const folder = () => mkdtempSync(join(tmpdir(), 'cad-axi-cache-'));

const END: EngineRecord = { p: 1, type: 'end' };
const layer = (name: string): EngineRecord => ({ p: 1, type: 'layer', name });

/** Stand in for the engine: the records it would print, then what it did. */
function engine(records: EngineRecord[], meanwhile: () => void = () => {}) {
  const calls = { count: 0 };
  const run = async (
    onRecord: (record: EngineRecord, line: string) => void,
  ) => {
    calls.count++;
    for (const r of records) onRecord(r, JSON.stringify(r));
    meanwhile();
  };
  return { calls, run };
}

async function read(
  cache: ParseCache,
  file: string,
  run: ReturnType<typeof engine>['run'],
  keep?: () => boolean,
) {
  const seen: EngineRecord[] = [];
  const state = await readThrough({
    cache,
    file,
    read: ['entities'],
    run,
    onRecord: (r) => seen.push(r),
    ...(keep ? { keep } : {}),
  });
  return { state, seen };
}

function drawing(dir: string, name: string, text = name): string {
  const path = join(dir, name);
  writeFileSync(path, text);
  return path;
}

describe('the parse cache', () => {
  it('replays the records a read gave', async () => {
    const dir = folder();
    const cache = ParseCache.at(join(dir, 'kept')) as ParseCache;
    const file = drawing(dir, 'a.dxf');
    const records = [layer('אבג'), layer('x'.repeat(3 * 1024 * 1024)), END];
    const e = engine(records);
    assert.deepEqual(await read(cache, file, e.run), {
      state: 'miss',
      seen: records,
    });
    assert.deepEqual(await read(cache, file, e.run), {
      state: 'hit',
      seen: records,
    });
    assert.equal(e.calls.count, 1);
  });

  it('keeps nothing when the file changes while it is read', async () => {
    const dir = folder();
    const kept = join(dir, 'kept');
    const cache = ParseCache.at(kept) as ParseCache;
    const file = drawing(dir, 'a.dxf', 'before');
    const e = engine([END], () => writeFileSync(file, 'after!'));
    assert.equal((await read(cache, file, e.run)).state, 'miss');
    assert.deepEqual(readdirSync(kept), []);
  });

  it('keeps nothing from a read that failed, was cut short or is refused', async () => {
    const dir = folder();
    const kept = join(dir, 'kept');
    const cache = ParseCache.at(kept) as ParseCache;
    const file = drawing(dir, 'a.dxf');
    await assert.rejects(
      read(cache, file, async (onRecord) => {
        onRecord(layer('half'), JSON.stringify(layer('half')));
        throw new Error('stopped');
      }),
    );
    await read(cache, file, engine([layer('no end')]).run);
    await read(cache, file, engine([END]).run, () => false);
    assert.deepEqual(readdirSync(kept), []);
  });

  it('drops the least recently used entries past its size', async () => {
    const dir = folder();
    const kept = join(dir, 'kept');
    const files = ['a', 'b', 'c'].map((n) => drawing(dir, `${n}.dxf`));
    const e = engine([layer('one'), END]);
    const probe = ParseCache.at(join(dir, 'probe')) as ParseCache;
    await read(probe, files[0] as string, e.run);
    const [name] = readdirSync(join(dir, 'probe')) as [string];
    const size = statSync(join(dir, 'probe', name)).size;
    // Room for two entries, not three.
    const cache = ParseCache.at(kept, {
      maxBytes: size * 2 + (size >> 1),
    }) as ParseCache;
    const [a, b, c] = files as [string, string, string];
    await read(cache, a, e.run);
    const first = readdirSync(kept) as [string];
    await read(cache, b, e.run);
    // Both written long ago; then the first is used again.
    for (const n of readdirSync(kept))
      utimesSync(join(kept, n), new Date(0), new Date(0));
    assert.equal((await read(cache, a, e.run)).state, 'hit');
    await read(cache, c, e.run);
    assert.equal(readdirSync(kept).length, 2);
    assert.ok(readdirSync(kept).includes(first[0]));
    assert.equal((await read(cache, a, e.run)).state, 'hit');
    assert.equal((await read(cache, b, e.run)).state, 'miss');
  });

  it('does not keep an entry larger than the whole cache', async () => {
    const dir = folder();
    const kept = join(dir, 'kept');
    const cache = ParseCache.at(kept, { maxBytes: 64 }) as ParseCache;
    const file = drawing(dir, 'a.dxf');
    await read(cache, file, engine([layer('one'), END]).run);
    assert.deepEqual(readdirSync(kept), []);
  });
});
