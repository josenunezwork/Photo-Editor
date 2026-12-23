/** `run-v1` files on disk, in `<out>/run-v1/`. The contract itself is src/lib/run/contract/ and touches no files. */
import { constants } from 'node:fs';
import { mkdir, open, realpath } from 'node:fs/promises';
import { join } from 'node:path';

import { RUN_FOLDER, type RunFolder } from '@/lib/run/contract';
import { batchRead, batchWrite, clearPendingBatchWrites, missing } from '../catalogue/batchJournal';

/**
 * Call it once the tool holds its lock on `out` and has written its own first file: the batch journal and `method run`
 * both refuse a folder with files in it that they did not make.
 */
export async function openRunFolder(out: string): Promise<RunFolder> {
  const wanted = join(await realpath(out), RUN_FOLDER);
  await mkdir(wanted).catch((error: unknown) => { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; });
  const root = await realpath(wanted);
  if (root !== wanted) throw new Error(`${RUN_FOLDER} is a link to another folder`);
  await clearPendingBatchWrites(root);
  return {
    read: async name => (await batchRead(join(root, name)).catch((error: unknown) => { if (!missing(error)) throw error; }))?.toString('utf8') ?? null,
    replace: (name, text) => batchWrite(root, name, text),
    append: async (name, text) => {
      const handle = await open(join(root, name), constants.O_APPEND | constants.O_WRONLY | constants.O_NOFOLLOW);
      try { await handle.writeFile(text); await handle.sync(); } finally { await handle.close(); }
    },
  };
}
