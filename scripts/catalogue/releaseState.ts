import { lstat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isRecord } from '@/lib/guards';
import { batchRead, missing } from './batchJournal';
import { atomic } from './storage';

/**
 * The one record of whether a release, flat or recursive, is complete. It says `working` before a run changes anything
 * else and `complete` as the run's very last write, so a stopped run is known by it wherever it stopped.
 */
export const RELEASE_STATE = 'release-state.json';
/** The folders the stages write in, beside a folder's `release-run.json`. */
export const RELEASE_STAGES: ReadonlySet<string> = new Set(['prepared', 'method', 'method-updates', 'outline']);
const SCHEMA = 'catalogue-release-state-v1';
export type ReleaseForm = 'flat' | 'recursive';

export const markRelease = (out: string, form: ReleaseForm, state: 'working' | 'complete') => atomic(out, RELEASE_STATE, { schema: SCHEMA, form, state });

/** An absent file, or one below something that is not a folder. */
const absent = (error: unknown) => missing(error) || (error as NodeJS.ErrnoException).code === 'ENOTDIR';

/** Null when the folder has no record; `{}` when it cannot be read, which proves nothing finished. */
async function readState(out: string): Promise<Record<string, unknown> | null> {
  const bytes = await batchRead(join(out, RELEASE_STATE)).catch(error => { if (absent(error)) return null; throw error; });
  if (!bytes) return null;
  try {
    const value: unknown = JSON.parse(bytes.toString('utf8'));
    if (isRecord(value) && value.schema === SCHEMA) return value;
  } catch { /* Damaged. */ }
  return {};
}

/** How the release in a folder was made, from its record or, before there was one, from its files; null when it holds none. */
export async function releaseForm(out: string): Promise<ReleaseForm | null> {
  const has = (name: string) => lstat(join(out, name)).then(() => true, error => { if (absent(error)) return false; throw error; });
  const form = (await readState(out))?.form;
  if (form === 'flat' || form === 'recursive') return form;
  return await has('release-tree.json') ? 'recursive' : await has('release-run.json') ? 'flat' : null;
}

/** The release a folder belongs to: the recursive one it is part of, or the folder itself. */
export async function releaseRoot(folder: string): Promise<string> {
  for (let at = dirname(folder); at !== dirname(at); at = dirname(at)) if (await releaseForm(at) === 'recursive') return at;
  return folder;
}

/** Refuses a release a run has started on and not finished. A folder from before this record has only its report to say so. */
export async function refuseWorkingRelease(out: string): Promise<void> {
  const state = await readState(out);
  if (!state || state.state === 'complete') return;
  throw new Error('This release is not finished: its last run stopped early or is still going. Run the same catalogue:release command again to finish it. Nothing was changed: ' + out);
}

/** A release is only ever continued in the form it was started in: the other one would finish a part of it and call that the whole. */
export async function refuseOtherForm(out: string, form: ReleaseForm): Promise<void> {
  const root = await releaseRoot(out);
  if (root !== out) throw new Error(`This --out is one folder of the recursive release in ${root}. Run catalogue:release with --recursive on that whole release, or use an --out outside it. Nothing was changed.`);
  const saved = await releaseForm(out);
  if (!saved || saved === form) return;
  throw new Error((saved === 'recursive' ? 'This --out holds a release made with --recursive. Run the command again with --recursive'
    : 'This --out holds a release made without --recursive. Run the command again without --recursive') + ', or use a fresh --out. Nothing was changed.');
}
