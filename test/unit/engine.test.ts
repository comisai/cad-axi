// The engine bridge's limits: the memory share an engine gets, the
// address-space limit and heap cap it starts under, the time it is given,
// and how running out of memory is reported. Fake engines are shell scripts
// that print what they were given.

import assert from 'node:assert/strict';
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  ENGINE_TIME_CAP_MS,
  ENGINE_TIME_MS,
  type EngineRecord,
  type MemoryShare,
  memoryShare,
  runEngine,
} from '../../src/bridge/engine.ts';
import type { AxiError } from '../../src/errors.ts';
import { tempDir } from '../helpers.ts';

const MiB = 1024 * 1024;
const GiB = 1024 * MiB;
/** An invented workbench: 5.5 GiB. */
const LIMIT = 5.5 * GiB;

const fake = (script: string): string => {
  const path = join(tempDir(), 'cad-axi-engine');
  writeFileSync(path, `#!/bin/sh\n${script}\n`);
  chmodSync(path, 0o755);
  return path;
};

/** A fake engine that prints its arguments, settings and limits. */
const ECHO = fake(
  `printf '{"p":1,"type":"end","args":"%s","as_kib":"%s","heap":"%s","range":"%s","server":"%s"}\\n' "$*" "$(ulimit -v)" "$DOTNET_GCHeapHardLimit" "$DOTNET_GCRegionRange" "$DOTNET_gcServer"`,
);

const SHARE: MemoryShare = { heap: 512 * MiB, addressSpace: 1024 * MiB };

async function given(
  options: Partial<Parameters<typeof runEngine>[1]> = {},
): Promise<EngineRecord> {
  const r = await runEngine(['read', 'x.dwg'], {
    engine: ECHO,
    share: SHARE,
    now: () => Date.now(),
    ...options,
  });
  return r.last;
}

const timeLimit = (r: EngineRecord): number =>
  Number(/--time-limit-ms (\d+)/.exec(String(r.args))?.[1]);

describe('the memory share', () => {
  it('gives the engine 60% of the limit', () => {
    assert.equal(memoryShare(LIMIT).heap, Math.floor(LIMIT * 0.6));
  });

  it('never gives less than 256 MiB', () => {
    assert.equal(memoryShare(256 * MiB).heap, 256 * MiB);
  });

  it('bounds the address space to the heap, its tables and 256 MiB', () => {
    const share = memoryShare(LIMIT);
    assert.equal(
      share.addressSpace,
      share.heap + Math.floor(share.heap / 8) + 256 * MiB,
    );
    // One engine at its limit still leaves the container room.
    assert.ok(share.addressSpace < LIMIT * 0.75);
  });
});

describe('the engine is started', () => {
  it('under its address-space limit, heap cap and region range', async () => {
    const r = await given();
    assert.equal(Number(r.as_kib), SHARE.addressSpace / 1024);
    assert.equal(r.heap, SHARE.heap.toString(16));
    assert.equal(r.range, SHARE.heap.toString(16));
    assert.equal(r.server, '0');
  });

  it('as an engine the shell cannot run: unsupported_platform', async () => {
    const path = join(tempDir(), 'cad-axi-engine');
    writeFileSync(path, 'not a program');
    await assert.rejects(
      runEngine(['probe'], { engine: path, share: SHARE, now: () => 0 }),
      (error: AxiError) => error.code === 'unsupported_platform',
    );
  });
});

describe('the time the engine is given', () => {
  it(`is ${ENGINE_TIME_MS / 1000} s without a deadline`, async () => {
    assert.equal(ENGINE_TIME_MS, 600_000);
    assert.equal(timeLimit(await given()), ENGINE_TIME_MS);
  });

  it('runs to COMIS_DEADLINE when it is set, past the default', async () => {
    const now = Date.now();
    const deadline = now + 1_500_000;
    const ms = timeLimit(await given({ deadline, now: () => now }));
    assert.equal(ms, 1_500_000);
  });

  it('is at most an hour, whatever the deadline', async () => {
    const now = Date.now();
    const ms = timeLimit(
      await given({ deadline: now + 5 * 3_600_000, now: () => now }),
    );
    assert.equal(ms, ENGINE_TIME_CAP_MS);
  });

  it('is --time-limit when given, which a sooner deadline still cuts', async () => {
    const now = Date.now();
    assert.equal(timeLimit(await given({ timeLimitMs: 30_000 })), 30_000);
    assert.equal(
      timeLimit(
        await given({
          timeLimitMs: 30_000,
          deadline: now + 1_000_000,
          now: () => now,
        }),
      ),
      30_000,
    );
    assert.equal(
      timeLimit(
        await given({
          timeLimitMs: 900_000,
          deadline: now + 20_000,
          now: () => now,
        }),
      ),
      20_000,
    );
  });
});

describe('running out of memory', () => {
  const failure = (script: string) =>
    runEngine(['read', 'x.dwg'], {
      engine: fake(script),
      share: SHARE,
      now: () => Date.now(),
    }).then(
      () => assert.fail('the engine succeeded'),
      (error: AxiError) => error,
    );

  it('is out_of_memory, with the share and what to do', async () => {
    const error = await failure(
      `echo '{"p":1,"type":"error","code":"out_of_memory"}'; exit 1`,
    );
    assert.equal(error.code, 'out_of_memory');
    assert.equal(error.fields.memory_limit, SHARE.heap);
    assert.match(error.message, /one at a time/);
  });

  it('is out_of_memory when the system kills the engine', async () => {
    const error = await failure('kill -KILL $$');
    assert.equal(error.code, 'out_of_memory');
    assert.match(error.message, /stopped by the system/);
  });

  it('is still timed_out when this tool stops the engine at its deadline', async () => {
    const error = await runEngine(['read', 'x.dwg'], {
      engine: fake('exec sleep 30'),
      share: SHARE,
      deadline: Date.now() + 300,
      now: () => Date.now(),
    }).then(
      () => assert.fail('the engine succeeded'),
      (e: AxiError) => e,
    );
    assert.equal(error.code, 'timed_out');
  });
});
