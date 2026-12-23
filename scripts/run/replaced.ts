/** A file that a run in the same folder makes again is never overwritten or deleted: the earlier one is set aside first. */
import { constants } from 'node:fs';
import { lstat, open, rename } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, join, parse, sep } from 'node:path';

import { isRecord } from '@/lib/guards';
import { batchRead, batchWrite, missing } from '../catalogue/batchJournal';
import { directory } from '../catalogue/storage';

/** Hidden, because the input scan skips dot folders and so no photo folder maps here. */
export const REPLACED = '.replaced-outputs';
/** Which photo each of those files was made for, so that a later run can still say it. */
const LIST = '.replaced-outputs.ndjson';

const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const absent = <T>(read: Promise<T>): Promise<T | undefined> => read.catch((error: unknown) => {
  if (!missing(error)) throw error;
  return undefined;
});

const exists = async (path: string) => await absent(lstat(path)) !== undefined;

/** Moves `path` into the set-aside folder. `photo` is null for a file that belongs to no single photo. */
export async function setAside(root: string, path: string, photo: string | null): Promise<void> {
  let kept = join(REPLACED, path);
  await directory(dirname(join(root, kept)));
  // The same output may have been replaced before, and rename would overwrite that earlier copy.
  const { dir, name, ext } = parse(kept);
  for (let copy = 2; await exists(join(root, kept)); copy++) kept = join(dir, `${name} (${copy})${ext}`);
  if (photo !== null) {
    const entry = { photo, path: kept.split(sep).join('/'), sha256: hash(await batchRead(join(root, path))) };
    const list = await open(join(root, LIST), constants.O_CREAT | constants.O_APPEND | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600);
    // Written before the move, so that no file is set aside without a line; a line whose file never moved is dropped by
    // the reader. The first newline ends a line that a killed run left half written.
    try { await list.writeFile('\n' + JSON.stringify(entry) + '\n'); await list.sync(); } finally { await list.close(); }
  }
  await rename(join(root, path), join(root, kept));
}

/** Writes a photo's file, setting an earlier one with other content aside. */
export async function replaceOutput(root: string, name: string, bytes: Uint8Array, photo: string): Promise<void> {
  const before = await absent(batchRead(join(root, name)));
  if (before && hash(before) === hash(bytes)) return;
  if (before) await setAside(root, name, photo);
  await batchWrite(root, name, bytes);
}

/** The earlier files of one photo that are still there. */
export async function replacedFiles(root: string, photo: string): Promise<{ path: string; sha256: string }[]> {
  const text = (await absent(batchRead(join(root, LIST))))?.toString('utf8') ?? '';
  const found = new Map<string, { path: string; sha256: string }>();
  for (const line of text.split('\n').slice(0, -1)) {
    let entry: unknown;
    try { entry = JSON.parse(line); } catch { continue; }
    if (!isRecord(entry) || entry.photo !== photo || typeof entry.path !== 'string' || typeof entry.sha256 !== 'string'
      || !entry.path.startsWith(REPLACED + '/') || entry.path.split('/').includes('..')) continue;
    if (await exists(join(root, entry.path))) found.set(entry.path, { path: entry.path, sha256: entry.sha256 });
  }
  return [...found.values()];
}
