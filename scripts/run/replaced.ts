import { constants } from 'node:fs';
import { lstat, open, realpath, rename } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, join, parse, sep } from 'node:path';

import { isRecord } from '@/lib/guards';
import { batchRead, batchWrite, missing } from '../catalogue/batchJournal';
import { directory } from '../catalogue/storage';

/** Hidden, because the input scan skips dot folders and so no photo folder maps here. */
export const REPLACED = '.replaced-outputs';
const LIST = '.replaced-outputs.ndjson';

const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const absent = <T>(read: Promise<T>): Promise<T | undefined> => read.catch((error: unknown) => {
  if (!missing(error)) throw error;
  return undefined;
});

export const exists = async (path: string) => await absent(lstat(path)) !== undefined;

export type MadeFor = (path: string, sha256: string) => string | null;
interface Entry { readonly photo: string; readonly path: string; readonly sha256: string }

async function readList(root: string): Promise<Map<string, Entry>> {
  const text = (await absent(batchRead(join(root, LIST))))?.toString('utf8') ?? '';
  const entries = new Map<string, Entry>();
  for (const line of text.split('\n').slice(0, -1)) {
    let entry: unknown;
    try { entry = JSON.parse(line); } catch { continue; }
    if (!isRecord(entry) || typeof entry.photo !== 'string' || typeof entry.path !== 'string' || typeof entry.sha256 !== 'string'
      || !entry.path.startsWith(REPLACED + '/') || entry.path.split('/').includes('..')) continue;
    entries.set(entry.path, { photo: entry.photo, path: entry.path, sha256: entry.sha256 });
  }
  return entries;
}

async function foldersFor(root: string, path: string): Promise<void> {
  let at = root;
  for (const name of dirname(path).split(sep)) await directory(at = join(at, name));
}

async function placeAside(root: string, path: string, bytes: Uint8Array, madeFor: MadeFor): Promise<{ readonly kept: string; readonly there: boolean }> {
  const sha256 = hash(bytes), photo = madeFor(path, sha256), first = join(REPLACED, path);
  await foldersFor(root, first);
  const entries = await readList(root);
  const { dir, name, ext } = parse(first);
  let kept = first;
  for (let copy = 2; await exists(join(root, kept)); copy++) {
    const entry = entries.get(kept.split(sep).join('/'));
    if (photo !== null && entry?.photo === photo && entry.sha256 === sha256 && hash(await batchRead(join(root, kept))) === sha256) return { kept, there: true };
    kept = join(dir, `${name} (${copy})${ext}`);
  }
  if (photo !== null) {
    const list = await open(join(root, LIST), constants.O_CREAT | constants.O_APPEND | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600);
    // Write and sync the manifest entry before setting the file aside so no moved file goes unlisted.
    // The leading newline terminates any partial line left by a killed run.
    try { await list.writeFile('\n' + JSON.stringify({ photo, path: kept.split(sep).join('/'), sha256 } satisfies Entry) + '\n'); await list.sync(); }
    finally { await list.close(); }
  }
  return { kept, there: false };
}

export async function setAside(root: string, path: string, madeFor: MadeFor): Promise<void> {
  const from = join(root, path);
  if (await realpath(dirname(from)) !== dirname(from)) throw new Error('Unsafe batch output path: ' + path);
  const { kept } = await placeAside(root, path, await batchRead(from), madeFor);
  await rename(from, join(root, kept));
}

// Write new bytes first, copy the old file aside, then rename the new file into place.
// A crash at any step must leave the destination holding one of the two files whole.
export async function replaceOutput(root: string, name: string, bytes: Uint8Array, madeFor: MadeFor): Promise<boolean> {
  const before = await absent(batchRead(join(root, name)));
  if (before && hash(before) === hash(bytes)) return false;
  await batchWrite(root, name, bytes, async () => {
    if (!before) return;
    const { kept, there } = await placeAside(root, name, before, madeFor);
    if (!there) await batchWrite(root, kept, before);
  });
  return before !== undefined;
}

export async function replacedFiles(root: string, photo: string): Promise<{ path: string; sha256: string }[]> {
  const found: { path: string; sha256: string }[] = [];
  for (const entry of (await readList(root)).values()) {
    if (entry.photo === photo && await exists(join(root, entry.path))) found.push({ path: entry.path, sha256: entry.sha256 });
  }
  return found;
}
