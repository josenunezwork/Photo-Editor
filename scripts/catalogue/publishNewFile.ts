/** Writing a finished file under a name that must be free. */
import { link, open, readFile, unlink } from 'node:fs/promises';
import { basename } from 'node:path';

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
