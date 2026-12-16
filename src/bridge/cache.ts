// A drawing, once read, is kept: the engine's records, in a private folder, so
// the next command on the same file does not parse it again. A large drawing
// takes seconds and about a gigabyte of memory to parse, and a takeoff runs
// many commands on it.
//
// An entry is named by a hash of the file's path, size, modification time and
// SHA-256, the engine and package versions and how the file was read, so a
// changed file or another reading is another entry. Only a whole, successful
// read is kept, and only if the file did not change while it was read. An
// entry is checked against its own SHA-256 before use, and the least recently
// used are dropped past a total size. Anything that goes wrong with the cache
// is a miss: the engine reads the file as before.

import { createHash, randomBytes } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { usage } from '../errors.ts';
import { VERSION } from '../version.ts';
import { type EngineRecord, PROTOCOL } from './engine.ts';

/** All entries together stay under this many bytes by default. */
export const CACHE_BYTES = 512 * 1024 * 1024;
/** Raised when the layout of an entry changes. */
const FORMAT = 1;
const MAGIC = Buffer.from(`CADAXI${String(FORMAT).padStart(2, '0')}`);
/** magic, key, SHA-256 of the payload; then the payload, gzip members. */
const HEADER = MAGIC.length + 32 + 32;
/** Records are compressed this many characters at a time. */
const CHUNK = 1024 * 1024;
/** A temporary file left by a command that was stopped is removed after this. */
const STALE_MS = 60 * 60 * 1000;
const ENTRY = /^[0-9a-f]{64}\.records$/;
const TEMPORARY = /^[0-9a-f]{64}\.records\.[0-9a-f]+\.tmp$/;

/** `hit`: from the cache. `miss`: read now. `off`: no cache was used. */
export type CacheState = 'hit' | 'miss' | 'off';

/**
 * The folder entries are kept in, or null when the cache is off.
 * CAD_AXI_CACHE names the folder, or turns the cache off with `off`;
 * otherwise it is `cad-axi` in XDG_CACHE_HOME, or in ~/.cache.
 */
export function cacheFolder(env: NodeJS.ProcessEnv): string | null {
  const named = env.CAD_AXI_CACHE?.trim();
  if (named) {
    if (/^(off|0|false|no)$/i.test(named)) return null;
    if (!isAbsolute(named))
      throw usage('CAD_AXI_CACHE must be `off` or the full path of a folder.');
    return named;
  }
  const xdg = env.XDG_CACHE_HOME;
  if (xdg) return isAbsolute(xdg) ? join(xdg, 'cad-axi') : null;
  const home = env.HOME;
  return home && isAbsolute(home) ? join(home, '.cache', 'cad-axi') : null;
}

export class ParseCache {
  readonly dir: string;
  readonly maxBytes: number;

  private constructor(dir: string, maxBytes: number) {
    this.dir = dir;
    this.maxBytes = maxBytes;
  }

  /** The cache the environment asks for, or null when it is off or unsafe. */
  static open(env: NodeJS.ProcessEnv): ParseCache | null {
    const dir = cacheFolder(env);
    return dir === null ? null : ParseCache.at(dir);
  }

  /**
   * A cache in this folder, made if missing. Null when the folder cannot be
   * made, is a link, belongs to someone else, or others may write to it: an
   * entry there could be swapped for another drawing.
   */
  static at(
    dir: string,
    options: { maxBytes?: number } = {},
  ): ParseCache | null {
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const stat = lstatSync(dir);
      if (!stat.isDirectory()) return null;
      if (process.getuid && stat.uid !== process.getuid()) return null;
      if (stat.mode & 0o022) return null;
    } catch {
      return null;
    }
    return new ParseCache(dir, options.maxBytes ?? CACHE_BYTES);
  }

  private path(key: string): string {
    return join(this.dir, `${key}.records`);
  }

  /** The records kept under this key, one JSON line each, or null. */
  get(key: string): Buffer | null {
    const path = this.path(key);
    let fd: number | undefined;
    try {
      fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.size <= HEADER || stat.size > this.maxBytes)
        return null;
      const data = readFileSync(fd);
      const payload = data.subarray(HEADER);
      if (
        !data.subarray(0, MAGIC.length).equals(MAGIC) ||
        data.toString('hex', MAGIC.length, MAGIC.length + 32) !== key ||
        !data.subarray(MAGIC.length + 32, HEADER).equals(sha256(payload))
      )
        return null;
      const records = gunzipSync(payload);
      // Recently used: the last entries dropped.
      try {
        const now = new Date();
        utimesSync(path, now, now);
      } catch {}
      return records;
    } catch {
      return null;
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
  }

  /** Keep these gzip members under this key. Never fails the command. */
  put(key: string, members: Buffer[]): void {
    let temporary: string | undefined;
    try {
      const payload = Buffer.concat(members);
      if (HEADER + payload.length > this.maxBytes) return;
      const path = this.path(key);
      // Written whole under another name, then moved into place, so a
      // command running beside this one never reads half an entry.
      temporary = `${path}.${randomBytes(6).toString('hex')}.tmp`;
      writeFileSync(
        temporary,
        Buffer.concat([
          MAGIC,
          Buffer.from(key, 'hex'),
          sha256(payload),
          payload,
        ]),
        { flag: 'wx', mode: 0o600 },
      );
      renameSync(temporary, path);
      temporary = undefined;
      this.prune();
    } catch {
    } finally {
      try {
        if (temporary !== undefined) unlinkSync(temporary);
      } catch {}
    }
  }

  /** Drop the least recently used entries past the size. */
  private prune(): void {
    const kept: Array<{ path: string; bytes: number; used: number }> = [];
    const now = Date.now();
    for (const name of readdirSync(this.dir)) {
      const path = join(this.dir, name);
      try {
        if (ENTRY.test(name)) {
          const stat = statSync(path);
          kept.push({ path, bytes: stat.size, used: stat.mtimeMs });
        } else if (
          TEMPORARY.test(name) &&
          now - statSync(path).mtimeMs > STALE_MS
        )
          unlinkSync(path);
      } catch {}
    }
    kept.sort((a, b) => b.used - a.used);
    let bytes = 0;
    for (const entry of kept) {
      bytes += entry.bytes;
      if (bytes > this.maxBytes)
        try {
          unlinkSync(entry.path);
        } catch {}
    }
  }
}

const sha256 = (data: Buffer): Buffer =>
  createHash('sha256').update(data).digest();

/** A file's size, modification time and content, or null when unreadable. */
function fingerprint(path: string): string | null {
  let fd: number | undefined;
  try {
    fd = openSync(path, 'r');
    const stat = fstatSync(fd, { bigint: true });
    if (!stat.isFile()) return null;
    const hash = createHash('sha256');
    const chunk = Buffer.allocUnsafe(CHUNK);
    for (;;) {
      const n = readSync(fd, chunk, 0, chunk.length, null);
      if (!n) break;
      hash.update(chunk.subarray(0, n));
    }
    return `${stat.size} ${stat.mtimeNs} ${hash.digest('hex')}`;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function sourceHash(path: string): string | null {
  return fingerprint(path)?.split(' ')[2] ?? null;
}

/**
 * Give `onRecord` a drawing's records: from the cache when this reading of
 * this very file is kept, else from `run`, which reads the file.
 */
export async function readThrough(options: {
  cache: ParseCache | null;
  file: string;
  /** What else the records depend on: the engine and how it is asked. */
  read: ReadonlyArray<string | number>;
  run: (
    onRecord: (record: EngineRecord, line: string) => void,
  ) => Promise<unknown>;
  onRecord: (record: EngineRecord) => void;
  /** Asked after a read: false when it is not fit to keep. */
  keep?: () => boolean;
}): Promise<CacheState> {
  const { cache, file, run, onRecord } = options;
  const before = cache ? fingerprint(file) : null;
  if (!cache || before === null) {
    await run(onRecord);
    return 'off';
  }
  const key = sha256(
    Buffer.from(
      JSON.stringify([VERSION, PROTOCOL, file, before, ...options.read]),
    ),
  ).toString('hex');
  const records = cache.get(key);
  if (records) {
    // Decoded a line at a time: together they can pass the longest string.
    for (let at = 0; at < records.length; ) {
      const end = records.indexOf(10, at);
      onRecord(JSON.parse(records.toString('utf8', at, end)) as EngineRecord);
      at = end + 1;
    }
    return 'hit';
  }

  const members: Buffer[] = [];
  let pending = '';
  let size = 0;
  let last = '';
  const flush = () => {
    if (!pending || size > cache.maxBytes) return;
    const member = gzipSync(pending, { level: 1 });
    pending = '';
    size += member.length;
    members.push(member);
  };
  await run((record, line) => {
    onRecord(record);
    last = record.type;
    // The engine's own line: writing the record again could change a number.
    if (size > cache.maxBytes) return;
    pending += `${line}\n`;
    if (pending.length >= CHUNK) flush();
  });
  flush();
  if (
    last === 'end' &&
    size <= cache.maxBytes &&
    (options.keep?.() ?? true) &&
    fingerprint(file) === before
  )
    cache.put(key, members);
  return 'miss';
}
