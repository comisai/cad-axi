// The engine bridge: which binary, how it is started, and how its output is
// read. The engine runs once per command as a child process, with arguments
// only, a memory share, a time limit and a hard kill at the deadline. Its
// stdout is newline-delimited JSON; every line is checked against the
// protocol.

import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { totalmem } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AxiError, type ErrorCode } from '../errors.ts';

export const PROTOCOL = 1;
/** An engine line longer than this is refused. */
export const MAX_LINE = 1024 * 1024;
/**
 * The engine's time limit when neither COMIS_DEADLINE nor --time-limit is
 * set. A read that just fits a 5.5 GiB workbench took 177 s alone under
 * gVisor (docs/engine-proof.md); this leaves room for two sharing the
 * processors.
 */
export const ENGINE_TIME_MS = 600_000;
/** The most time one engine run is given, whatever the deadline. */
export const ENGINE_TIME_CAP_MS = 3_600_000;

const RECORD_TYPES = new Set([
  'probe',
  'header',
  'linetype',
  'style',
  'layer',
  'block',
  'external',
  'entity',
  'kind',
  'class',
  'object',
  'content',
  'note',
  'end',
  'error',
]);

export type EngineRecord = { p: number; type: string } & Record<
  string,
  unknown
>;

const PLATFORMS: Record<string, string> = {
  'linux-x64': 'linux-x64',
  'linux-arm64': 'linux-arm64',
};

/** The engine binary for this platform, or `unsupported_platform`. */
export function enginePath(): string {
  const rid = PLATFORMS[`${process.platform}-${process.arch}`];
  if (!rid)
    throw new AxiError(
      'unsupported_platform',
      'There is no cad-axi engine for this operating system and processor. It runs on Linux on x64 and arm64.',
    );
  const here = dirname(fileURLToPath(import.meta.url));
  const root = join(here, '..', '..');
  // In the package the engines sit in dist/engine/<platform>/; in a source
  // checkout they are built into engine/out/<platform>/.
  const built = here.split(/[\\/]/).includes('dist');
  const path = built
    ? join(root, 'dist', 'engine', rid, 'cad-axi-engine')
    : join(root, 'engine', 'out', rid, 'cad-axi-engine');
  if (!existsSync(path))
    throw new AxiError(
      'unsupported_platform',
      built
        ? 'The engine for this platform is missing from the package. Reinstall cad-axi.'
        : 'The engine is not built. Build it with `dotnet publish` (CONTRIBUTING.md).',
    );
  return path;
}

const MiB = 1024 * 1024;
/** The least heap an engine is given. */
const MIN_HEAP = 256 * MiB;
/** Of the memory limit: the most the engine's heap may take. */
const ONE_ENGINE = 0.6;

/** The container's memory limit in bytes, or the machine's memory. */
export function memoryLimit(): number {
  let limit = totalmem();
  for (const file of [
    '/sys/fs/cgroup/memory.max',
    '/sys/fs/cgroup/memory/memory.limit_in_bytes',
  ]) {
    try {
      const text = readFileSync(file, 'utf8').trim();
      if (/^\d+$/.test(text)) {
        const n = Number(text);
        if (n > 0 && n < limit) limit = n;
        break;
      }
    } catch {
      // No such control file.
    }
  }
  return limit;
}

export interface MemoryShare {
  /** The engine's heap cap, in bytes. */
  heap: number;
  /** The engine's address-space limit, in bytes: its heap and the rest. */
  addressSpace: number;
}

/**
 * The memory one engine may use: a heap of 60% of the container's limit,
 * leaving room for Node and the rest of the workbench, and an address-space
 * limit of that heap, the collector's tables (an eighth of the heap) and
 * 256 MiB of code and native memory. The kernel, gVisor's included, refuses
 * the engine more, so an over-large read fails alone with `out_of_memory`
 * instead of taking the container's memory (docs/engine-proof.md).
 */
export function memoryShare(limit = memoryLimit()): MemoryShare {
  const heap = Math.floor(Math.max(MIN_HEAP, limit * ONE_ENGINE));
  return { heap, addressSpace: heap + Math.floor(heap / 8) + 256 * MiB };
}

export interface RunOptions {
  /** Tests only: another engine binary. Never taken from the environment. */
  engine?: string;
  /** Tests only: the memory share, in place of the machine's. */
  share?: MemoryShare;
  /** Epoch milliseconds after which the engine is stopped. */
  deadline?: number | undefined;
  /** The most time this run may take, from --time-limit. */
  timeLimitMs?: number | undefined;
  now: () => number;
  /** Each record, with the line the engine printed it on. */
  onRecord?: (record: EngineRecord, line: string) => void;
}

export interface EngineResult {
  records: EngineRecord[];
  last: EngineRecord;
}

function missingGlibc(stderr: string): string | undefined {
  let required: string | undefined;
  for (const match of stderr.matchAll(
    /version [`']GLIBC_(\d+\.\d+(?:\.\d+)?)' not found\b/g,
  )) {
    const version = match[1] as string;
    if (
      !required ||
      version.localeCompare(required, 'en', { numeric: true }) > 0
    )
      required = version;
  }
  return required;
}

const MESSAGES: Partial<Record<ErrorCode, string>> = {
  not_found: 'No file at that path.',
  not_cad:
    'The file is not a DWG or DXF drawing. cad-axi reads DWG files from AutoCAD R14 to 2018 and later, and DXF files; for a drawing plotted to PDF use drawing-axi.',
  encrypted:
    'The drawing declares encrypted data or properties. Ask for a copy saved without password protection.',
  damaged:
    'The drawing could not be read: it is damaged or uses a structure the engine does not handle. Ask for a copy saved again from the CAD program, or run AUDIT and RECOVER there.',
  unsupported:
    'The drawing uses a version or feature the engine does not handle, such as DWG from R13 or older. Ask for a copy saved as AutoCAD 2000 or later.',
  too_large:
    'The drawing is larger than this tool reads at once: over the size or entity limit.',
  timed_out:
    'The engine ran out of time before it finished. Run the command again with more time, or in a worker.',
  exists: 'The output file is already there. Name a new file with --out.',
  unknown_handle:
    'An operation names a handle the drawing does not hold. Take handles from `cad-axi query`.',
  unknown_layer: 'An operation names a layer the drawing does not hold.',
  unknown_block: 'An insert names a block the drawing does not define.',
  invalid_spec:
    'The specification or operations could not be applied to this drawing.',
};

const ENGINE_CODES = new Set<ErrorCode>([
  'not_found',
  'not_cad',
  'encrypted',
  'damaged',
  'unsupported',
  'too_large',
  'timed_out',
  'out_of_memory',
  'exists',
  'unknown_handle',
  'unknown_layer',
  'unknown_block',
  'invalid_spec',
]);

function outOfMemory(share: MemoryShare, stopped: boolean): AxiError {
  return new AxiError(
    'out_of_memory',
    `${stopped ? 'The engine was stopped by the system, most likely for lack of memory.' : `The drawing needs more memory than this read may use here, ${share.heap} bytes.`} Run large drawing reads one at a time, never several at once; if it fails when run alone, the drawing is too large for this machine.`,
    { memory_limit: share.heap },
  );
}

function engineError(record: EngineRecord, share: MemoryShare): AxiError {
  const code = String(record.code);
  if (code === 'out_of_memory') return outOfMemory(share, false);
  const exception =
    typeof record.exception === 'string' &&
    /^[A-Za-z][A-Za-z0-9_.]{0,80}$/.test(record.exception)
      ? record.exception
      : undefined;
  if (ENGINE_CODES.has(code as ErrorCode)) {
    const fields: Record<string, string> = exception ? { exception } : {};
    return new AxiError(
      code as ErrorCode,
      MESSAGES[code as ErrorCode] ?? 'The engine refused the drawing.',
      fields,
    );
  }
  return new AxiError(
    'internal_error',
    'The engine failed on this drawing. Run `cad-axi check <file>`; if it fails again, report it with a made-up drawing that shows the problem.',
    exception ? { exception } : {},
  );
}

/** Run one engine verb and collect its records. */
export function runEngine(
  args: string[],
  options: RunOptions,
): Promise<EngineResult> {
  const engine = options.engine ?? enginePath();
  const now = options.now();
  // COMIS_DEADLINE alone bounds the run when it is set; --time-limit, when
  // given, may only shorten it.
  let remaining =
    options.timeLimitMs ??
    (options.deadline === undefined ? ENGINE_TIME_MS : ENGINE_TIME_CAP_MS);
  if (options.deadline !== undefined)
    remaining = Math.min(remaining, options.deadline - now);
  remaining = Math.min(remaining, ENGINE_TIME_CAP_MS);
  if (remaining <= 0)
    return Promise.reject(
      new AxiError(
        'timed_out',
        'The command reached its deadline before the engine could start.',
      ),
    );
  const limit = Math.max(1, Math.floor(remaining));
  const share = options.share ?? memoryShare();
  return new Promise((resolve, reject) => {
    // The shell sets the address-space limit and becomes the engine. A
    // system that refuses the limit still runs the engine, with its heap cap.
    const child = spawn(
      '/bin/sh',
      [
        '-c',
        'ulimit -v "$1" 2>/dev/null; shift; exec "$0" "$@"',
        engine,
        String(Math.ceil(share.addressSpace / 1024)),
        ...args,
        '--time-limit-ms',
        String(limit),
      ],
      {
        stdio: ['ignore', 'pipe', 'pipe'],
        // Only what the engine needs: never the caller's environment. The
        // collector reserves only its heap, so the reservation fits under
        // the address-space limit.
        env: {
          DOTNET_GCHeapHardLimit: share.heap.toString(16),
          DOTNET_GCRegionRange: share.heap.toString(16),
          DOTNET_gcServer: '0',
        },
      },
    );
    const records: EngineRecord[] = [];
    let buffer = '';
    let stderr = '';
    let failure: AxiError | null = null;
    let killed = false;
    const fail = (error: AxiError) => {
      if (!failure) failure = error;
      if (!killed) {
        killed = true;
        child.kill('SIGKILL');
      }
    };
    const timer = setTimeout(() => {
      fail(
        new AxiError(
          'timed_out',
          'The engine ran out of time before it finished. Run the command again with more time, or in a worker.',
        ),
      );
    }, limit + 1500);
    const line = (text: string) => {
      if (!text) return;
      let record: unknown;
      try {
        record = JSON.parse(text);
      } catch {
        fail(
          new AxiError(
            'engine_failed',
            'The engine printed output this tool does not read.',
          ),
        );
        return;
      }
      if (
        !record ||
        typeof record !== 'object' ||
        Array.isArray(record) ||
        typeof (record as EngineRecord).type !== 'string'
      ) {
        fail(
          new AxiError(
            'engine_failed',
            'The engine printed a record this tool does not read.',
          ),
        );
        return;
      }
      const r = record as EngineRecord;
      if (r.p !== PROTOCOL) {
        fail(
          new AxiError(
            'engine_failed',
            'The engine speaks a protocol version this tool does not know. Reinstall cad-axi.',
          ),
        );
        return;
      }
      if (!RECORD_TYPES.has(r.type)) {
        fail(
          new AxiError(
            'engine_failed',
            'The engine printed a record of a kind this tool does not know.',
          ),
        );
        return;
      }
      records.push(r);
      options.onRecord?.(r, text);
    };
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      // Collect just enough to recognize startup errors. Diagnostics can
      // include local paths and are never printed.
      stderr += chunk.slice(0, 4096 - stderr.length);
    });
    child.stdout.on('data', (chunk: string) => {
      if (failure) return;
      buffer += chunk;
      let at = buffer.indexOf('\n');
      while (at >= 0 && !failure) {
        if (at > MAX_LINE) {
          fail(
            new AxiError(
              'engine_failed',
              'The engine printed a line longer than this tool reads.',
            ),
          );
          return;
        }
        line(buffer.slice(0, at));
        buffer = buffer.slice(at + 1);
        at = buffer.indexOf('\n');
      }
      if (buffer.length > MAX_LINE)
        fail(
          new AxiError(
            'engine_failed',
            'The engine printed a line longer than this tool reads.',
          ),
        );
    });
    child.on('error', () => {
      clearTimeout(timer);
      reject(
        new AxiError(
          'unsupported_platform',
          'The engine could not be started on this machine.',
        ),
      );
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (failure) {
        reject(failure);
        return;
      }
      if (buffer.trim()) line(buffer.trim());
      const last = records.at(-1);
      if (last?.type === 'error') {
        reject(engineError(last, share));
        return;
      }
      // Killed, and not by this tool: on Linux that is the system's
      // out-of-memory killer.
      if (signal === 'SIGKILL') {
        reject(outOfMemory(share, true));
        return;
      }
      if (code !== 0 || !last) {
        const glibc = code && !last ? missingGlibc(stderr) : undefined;
        if (glibc) {
          reject(
            new AxiError(
              'unsupported_platform',
              `This cad-axi engine needs glibc ${glibc} or later.`,
            ),
          );
          return;
        }
        // The shell could not run the engine at all.
        if ((code === 126 || code === 127) && !last) {
          reject(
            new AxiError(
              'unsupported_platform',
              'The engine could not be started on this machine.',
            ),
          );
          return;
        }
        reject(
          new AxiError(
            'engine_failed',
            'The engine stopped without saying why. This is treated as a bug: report it with a made-up drawing that shows it.',
          ),
        );
        return;
      }
      resolve({ records, last });
    });
  });
}
