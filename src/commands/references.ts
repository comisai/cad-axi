// Inspect directory entries under the host drawing without opening the xref.
import { closeSync, constants, lstatSync, openSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Block } from '../model/drawing.ts';

export function referenceFields(host: string, block: Block) {
  const file = block.xref_file ?? null;
  const folder = block.xref_folder ?? null;
  return { file, folder, availability: availability(host, file, folder) };
}

function availability(
  host: string,
  file: string | null,
  folder: string | null,
) {
  if (!folder || !file || file === '.' || file === '..' || file.includes('/'))
    return 'unchecked';
  const parts = folder === '.' ? [] : folder.split('/');
  if (parts.some((p) => !p || p === '..' || p === '.')) return 'unchecked';
  let path = dirname(host);
  let fd: number | undefined;
  try {
    for (const part of parts) {
      // Anchor the next lookup to this directory even if a symlink replaces it.
      const next = openSync(
        join(path, part),
        constants.O_DIRECTORY | constants.O_NOFOLLOW,
      );
      if (fd !== undefined) closeSync(fd);
      fd = next;
      path = `/proc/self/fd/${fd}`;
    }
    const entry = lstatSync(join(path, file));
    if (entry.isSymbolicLink()) return 'unchecked';
    return entry.isFile() ? 'present' : 'missing';
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT'
      ? 'missing'
      : 'unchecked';
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
