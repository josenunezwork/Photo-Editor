/** Reading and writing one photo of a folder run that keeps no journal: one photo that goes away never costs the others their results. */
import { link, open, readFile, unlink } from 'node:fs/promises';
import { basename } from 'node:path';
import { missing } from './batchJournal';

export const GONE_REASON = 'It is no longer in the folder. It was moved, renamed or deleted while this ran.';

/** The bytes of a photo, or null when it left the folder after the folder was listed. */
export const readListedPhoto = (path: string): Promise<Buffer | null> => readFile(path).catch((error: unknown) => {
  if (missing(error)) return null;
  throw error;
});

/** Writes a new file, never over another one. When the disk is full, no cut-off picture stays under the photo's name. */
export async function writeWholePhoto(path: string, bytes: Uint8Array): Promise<void> {
  const file = await open(path, 'wx');
  try {
    try { await file.writeFile(bytes); } finally { await file.close(); }
  } catch (error) {
    await unlink(path);
    throw error;
  }
}

/**
 * One text for all names a Mac's disk takes as the same file: capitals, both spellings of ü, ß and ss, σ and ς.
 * Lower before upper, or ẞ stays apart from ß; ı keeps its own place, as it does on the disk.
 */
const diskName = (name: string): string => name.normalize('NFD').toLowerCase().replace(/[^ı]+/gu, part => part.toUpperCase()).normalize('NFD');

/** The places of the first two names that would be one file on a Mac, or null when each is a file of its own. */
export function firstSameFile(names: readonly string[]): readonly [number, number] | null {
  const seen = new Map<string, number>();
  for (const [index, name] of names.entries()) {
    const earlier = seen.get(diskName(name));
    if (earlier !== undefined) return [earlier, index];
    seen.set(diskName(name), index);
  }
  return null;
}

/** Drives without links: a USB stick (exFAT) and some network folders. */
const NO_LINKS = new Set(['ENOTSUP', 'EOPNOTSUPP', 'EPERM', 'ENOSYS']);

/** Gives a finished file its name. A file that has the name already stays, and this fails: a rename would replace it. */
export async function publishNewFile(pending: string, path: string): Promise<void> {
  try {
    await link(pending, path).catch(async (error: unknown) => {
      if (!NO_LINKS.has((error as NodeJS.ErrnoException).code ?? '')) throw error;
      await writeWholePhoto(path, await readFile(pending));
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    throw new Error(`${basename(path)} is in the output folder already and was not replaced`, { cause: error });
  }
  await unlink(pending);
}
