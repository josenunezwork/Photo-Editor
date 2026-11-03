/** Journal directories must have durable parent entries before an open is acknowledged. */
import { constants } from 'node:fs';
import { mkdir, open, stat } from 'node:fs/promises';
import { dirname, isAbsolute } from 'node:path';

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code;
}

/** Existing directory ownership and leaf-symlink admission remain the journal caller's responsibility. */
export async function ensureDurableJournalDirectory(directory: string): Promise<void> {
  if (!isAbsolute(directory)) throw new Error('Journal directory must be absolute');
  const parent = dirname(directory);
  try {
    await mkdir(directory, { mode: 0o700 });
  } catch (error) {
    if (hasCode(error, 'ENOENT') && parent !== directory) {
      await ensureDurableJournalDirectory(parent);
      try { await mkdir(directory, { mode: 0o700 }); }
      catch (retryError) { if (!hasCode(retryError, 'EEXIST')) throw retryError; }
    } else if (!hasCode(error, 'EEXIST')) {
      throw error;
    }
  }
  const childBefore = await stat(directory);
  if (!childBefore.isDirectory()) throw new Error('Journal directory is not a directory');
  const handle = await open(parent, constants.O_RDONLY);
  try {
    const openedParent = await handle.stat();
    if (!openedParent.isDirectory()) throw new Error('Journal parent is not a directory');
    await handle.sync();
    const [namedParent, childAfter] = await Promise.all([stat(parent), stat(directory)]);
    if (openedParent.dev !== namedParent.dev || openedParent.ino !== namedParent.ino
      || childBefore.dev !== childAfter.dev || childBefore.ino !== childAfter.ino) {
      throw new Error('Journal directory identity changed during sync');
    }
  } finally {
    await handle.close();
  }
}
