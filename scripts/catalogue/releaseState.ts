import { randomUUID } from 'node:crypto';
import { lstat, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isRecord } from '@/lib/guards';
import { batchRead, missing, refuseHeldOutPath } from './batchJournal';
import { atomic } from './storage';

/**
 * The one record of whether a release, flat or recursive, is complete. It says `working` before a run changes anything
 * else and `complete` as the run's very last write, so a stopped run is known by it wherever it stopped.
 */
export const RELEASE_STATE = 'release-state.json';
/** The tree-level report of a recursive release; each folder's own `report.json` holds its rows. */
export const RELEASE_TREE_REPORT = 'release-tree.json';
const RELEASE_RUN = 'release-run.json';
/**
 * Every name `catalogue:release` and `catalogue:review` write in a release or one of its folders, and the only list of them.
 * `stage`: a folder a stage works in. `run`: a file a run writes only after its `release-run.json`. `start`: the other
 * files a run writes. `folder`, `review`: what the locks, the review sheet and the answers leave, also where no run was.
 * A new one belongs here first: a name that is not listed makes a folder "not a release run".
 */
export const RELEASE_ENTRIES = {
  'release-state.json': 'start', 'release-work.json': 'start', [RELEASE_RUN]: 'start', [RELEASE_TREE_REPORT]: 'start',
  'report.json': 'run', 'listings.json': 'run', 'spec.json': 'run', 'remove-logo.look.json': 'run', 'prepare-held-sources.json': 'run',
  prepared: 'stage', method: 'stage', 'method-updates': 'stage', outline: 'stage', 'second-outline': 'stage', 'first-outline': 'stage',
  'review-decisions.json': 'review', 'review.html': 'review', 'review.json': 'review',
  'accepted-by.json': 'review', '.review-check': 'review',
  'shown-products.json': 'review', 'shown-products': 'review',
  '.batch-locks': 'folder', '.batch-pending': 'folder', '.batch-thumbnails': 'folder',
} as const satisfies Record<string, 'start' | 'run' | 'stage' | 'review' | 'folder'>;
const KINDS: ReadonlyMap<string, string> = new Map(Object.entries(RELEASE_ENTRIES));
/** The folders the stages write in, beside a folder's `release-run.json`. */
export const RELEASE_STAGES: ReadonlySet<string> = new Set([...KINDS].filter(([, kind]) => kind === 'stage').map(([name]) => name));

/** Whether this tool gives that name to something in a release folder: a listed one, or a run's file it was stopped in the middle of. */
export function isReleaseEntry(name: string): boolean {
  if (KINDS.has(name)) return true;
  const half = /^(.+)\.pending-[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/u.exec(name)?.[1];
  const kind = half === undefined ? undefined : KINDS.get(half);
  return kind === 'start' || kind === 'run';
}

/** Whether this is a folder of a recursive release, also one whose photos have all left it: it holds a run, or only such folders and this tool's own files. */
async function isReleaseFolder(at: string): Promise<boolean> {
  const entries = await readdir(refuseHeldOutPath(at), { withFileTypes: true });
  if (entries.some(entry => entry.name === RELEASE_RUN)) return true;
  for (const entry of entries) if (!isReleaseEntry(entry.name) && !(entry.isDirectory() && await isReleaseFolder(join(at, entry.name)))) return false;
  return true;
}

/**
 * Refuses to start a release in a folder that has no `release-run.json` but holds anything this tool does not write, or
 * finished work whose run is not recorded. `folders` are the subfolders a recursive release makes there; null for a flat one.
 */
export async function refuseForeignRelease(out: string, folders: readonly string[] | null): Promise<void> {
  const entries = await readdir(out, { withFileTypes: true });
  for (const entry of entries) {
    if (isReleaseEntry(entry.name) || folders?.includes(entry.name)) continue;
    if (folders && entry.isDirectory() && await isReleaseFolder(join(out, entry.name))) continue;
    throw new Error(`Destination is not a release run; use a fresh --out. This tool did not write "${entry.name}" there.`);
  }
  const lost = entries.find(({ name }) => !folders?.includes(name) && ['run', 'stage'].includes(KINDS.get(name) ?? ''));
  if (lost) throw new Error(`Destination holds "${lost.name}" but no ${RELEASE_RUN}, so nothing in it can be proven; use a fresh --out.`);
}
const SCHEMA = 'catalogue-release-state-v1';
export type ReleaseForm = 'flat' | 'recursive';

/** `mark` is new each time, so a reader can tell that a whole run came and went while it was reading. */
export const markRelease = (out: string, form: ReleaseForm, state: 'working' | 'complete') => atomic(out, RELEASE_STATE, { schema: SCHEMA, form, state, mark: randomUUID() });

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
  return await has(RELEASE_TREE_REPORT) ? 'recursive' : await has(RELEASE_RUN) ? 'flat' : null;
}

/** The release a folder belongs to: the recursive one it is part of, or the folder itself. */
export async function releaseRoot(folder: string): Promise<string> {
  for (let at = dirname(folder); at !== dirname(at); at = dirname(at)) if (await releaseForm(at) === 'recursive') return at;
  return folder;
}

/** Refuses a release a run has started on and not finished, and returns its mark. A folder from before this record has only its report to say so, and no mark. */
export async function refuseWorkingRelease(out: string): Promise<string> {
  const state = await readState(out);
  if (!state || state.state === 'complete') return String(state?.mark);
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
