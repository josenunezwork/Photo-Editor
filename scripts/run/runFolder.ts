/** `run-v1` files on disk, in `<out>/run-v1/`. The contract itself is src/lib/run/contract/ and touches no files. */
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, open, readdir, realpath, rmdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';

import { PHOTOS_FILE, readRunRecord, RUN_FILE, RUN_FOLDER, type RunFolder } from '@/lib/run/contract';
import { batchRead, batchWrite, clearPendingBatchWrites, missing } from '../catalogue/batchJournal';
import { directory, message } from '../catalogue/storage';

/** The command that asked for the run: see request.ts. */
export const REQUEST_FILE = 'request.json';
export const EARLIER_FOLDER = 'earlier';
const EARLIER_KEPT = 5;

const read = async (path: string): Promise<string | null> =>
  (await batchRead(path).catch((error: unknown) => { if (!missing(error)) throw error; }))?.toString('utf8') ?? null;

/** The earlier records in `at`, oldest first. A folder without a readable `run.json` is not ours, or its copy never ended. */
async function earlierRuns(at: string): Promise<string[]> {
  const found: { name: string; startedAt: string }[] = [];
  for (const entry of await readdir(at, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const run = readRunRecord(await read(join(at, entry.name, RUN_FILE)) ?? '');
    if (run.ok) found.push({ name: entry.name, startedAt: run.value.startedAt });
  }
  return found.sort((a, b) => a.startedAt < b.startedAt ? -1 : a.startedAt > b.startedAt ? 1 : 0).map(({ name }) => name);
}

/** Removes the copies made here and nothing else. `run.json` goes last, so that a stop in between is found again. */
async function forget(folder: string): Promise<void> {
  for (const name of [PHOTOS_FILE, REQUEST_FILE, RUN_FILE]) await unlink(join(folder, name)).catch((error: unknown) => { if (!missing(error)) throw error; });
  await rmdir(folder).catch((error: unknown) => { if ((error as NodeJS.ErrnoException).code !== 'ENOTEMPTY') throw error; });
}

/** Text only: pictures that a newer one takes the place of are kept in `.replaced-outputs/`. */
async function keepEarlier(root: string, runId: string, files: Readonly<Record<string, string>>): Promise<void> {
  const at = join(root, EARLIER_FOLDER);
  await directory(at);
  // A record says its own name, and any text can be one. A folder has to stay in here.
  const name = /^[\w-][\w.-]{0,99}$/u.test(runId) ? runId : createHash('sha256').update(runId).digest('hex');
  const others = (await earlierRuns(at)).filter(other => other !== name), last = others.at(-1);
  await directory(join(at, name));
  const request = await read(join(root, REQUEST_FILE));
  for (const [file, text] of [...request === null ? [] : [[REQUEST_FILE, request]], ...Object.entries(files)] as [string, string][]) await batchWrite(root, join(EARLIER_FOLDER, name, file), text);
  // Running a finished command again gives the same answers. Five of those must not push out the run to compare with.
  if (last !== undefined && await read(join(at, last, PHOTOS_FILE)) === files[PHOTOS_FILE]) { await forget(join(at, last)); others.pop(); }
  for (const old of others.slice(0, Math.max(0, others.length + 1 - EARLIER_KEPT))) await forget(join(at, old));
}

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
    read: name => read(join(root, name)),
    replace: (name, text) => batchWrite(root, name, text),
    append: async (name, text) => {
      const handle = await open(join(root, name), constants.O_APPEND | constants.O_WRONLY | constants.O_NOFOLLOW);
      try { await handle.writeFile(text); await handle.sync(); } finally { await handle.close(); }
    },
    keep: (runId, files) => keepEarlier(root, runId, files).catch((error: unknown) => {
      process.stderr.write('The record of the run before this one could not be kept: ' + message(error) + '\n');
    }),
  };
}
