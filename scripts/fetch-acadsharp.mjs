#!/usr/bin/env node
// Fetches the ACadSharp source the engine is built from, at the commits
// pinned in engine/acadsharp/source.json, and applies the patches listed
// there. Git checks each commit's content by its hash. The result is in
// engine/acadsharp/src (not in the repository); a second run with the same
// pins and patches does nothing. Usage: node scripts/fetch-acadsharp.mjs
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('../engine/acadsharp/', import.meta.url));
const src = join(here, 'src');
const stamp = join(src, '.stamp');
const pins = readFileSync(join(here, 'source.json'));
const source = JSON.parse(pins.toString('utf8'));

const hash = createHash('sha256').update(pins);
for (const p of source.patches) hash.update(readFileSync(join(here, p)));
const want = hash.digest('hex');
if (existsSync(stamp) && readFileSync(stamp, 'utf8').trim() === want) {
  console.log(`ACadSharp ${source.acadsharp.version} source is ready`);
  process.exit(0);
}

const git = (cwd, ...args) =>
  execFileSync('git', ['-c', 'advice.detachedHead=false', ...args], {
    cwd,
    stdio: ['ignore', 'pipe', 'inherit'],
  })
    .toString('utf8')
    .trim();

/** One repository at one commit, fetched alone. */
function checkout(dir, repo, commit) {
  mkdirSync(dir, { recursive: true });
  git(dir, 'init', '--quiet');
  git(dir, 'fetch', '--quiet', '--depth', '1', repo, commit);
  git(dir, 'checkout', '--quiet', 'FETCH_HEAD');
  const got = git(dir, 'rev-parse', 'HEAD');
  if (got !== commit) throw new Error(`${repo}: got ${got}, want ${commit}`);
}

rmSync(src, { recursive: true, force: true });
const lib = join(src, 'ACadSharp');
checkout(lib, source.acadsharp.repo, source.acadsharp.commit);
checkout(
  join(lib, 'src', 'CSUtilities'),
  source.csutilities.repo,
  source.csutilities.commit,
);
for (const p of source.patches) git(lib, 'apply', '--check', join(here, p));
for (const p of source.patches) git(lib, 'apply', join(here, p));
writeFileSync(stamp, `${want}\n`);
console.log(
  `ACadSharp ${source.acadsharp.version} fetched, ${source.patches.length} patch${source.patches.length === 1 ? '' : 'es'} applied`,
);
