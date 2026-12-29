/** Reading and writing one photo of a folder run that keeps no journal: one photo that goes away never costs the others their results. */
import { open, readFile, unlink } from 'node:fs/promises';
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
