/** Reading and writing one photo of a folder run that keeps no journal: one photo that goes away never costs the others their results. */
import { readFile } from 'node:fs/promises';
import { missing } from './batchJournal';

export { writeWholePhoto } from './publishNewFile';

export const GONE_REASON = 'It is no longer in the folder. It was moved, renamed or deleted while this ran.';

/** The bytes of a photo, or null when it left the folder after the folder was listed. */
export const readListedPhoto = (path: string): Promise<Buffer | null> => readFile(path).catch((error: unknown) => {
  if (missing(error)) return null;
  throw error;
});
