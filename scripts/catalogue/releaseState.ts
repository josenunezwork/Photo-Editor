import { randomUUID } from 'node:crypto';
import { lstat, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isRecord } from '@/lib/guards';
import { batchRead, missing, refuseHeldOutPath } from './batchJournal';
import { atomic } from './storage';

export const RELEASE_STATE = 'release-state.json';
export const RELEASE_TREE_REPORT = 'release-tree.json';
const RELEASE_RUN = 'release-run.json';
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
export const RELEASE_STAGES: ReadonlySet<string> = new Set([...KINDS].filter(([, kind]) => kind === 'stage').map(([name]) => name));

export function isReleaseEntry(name: string): boolean {
  if (KINDS.has(name)) return true;
  const half = /^(.+)\.pending-[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/u.exec(name)?.[1];
  const kind = half === undefined ? undefined : KINDS.get(half);
  return kind === 'start' || kind === 'run';
}

async function isReleaseFolder(at: string): Promise<boolean> {
  const entries = await readdir(refuseHeldOutPath(at), { withFileTypes: true });
  if (entries.some(entry => entry.name === RELEASE_RUN)) return true;
  for (const entry of entries) if (!isReleaseEntry(entry.name) && !(entry.isDirectory() && await isReleaseFolder(join(at, entry.name)))) return false;
  return true;
}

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

export const markRelease = (out: string, form: ReleaseForm, state: 'working' | 'complete') => atomic(out, RELEASE_STATE, { schema: SCHEMA, form, state, mark: randomUUID() });

const absent = (error: unknown) => missing(error) || (error as NodeJS.ErrnoException).code === 'ENOTDIR';

async function readState(out: string): Promise<Record<string, unknown> | null> {
  const bytes = await batchRead(join(out, RELEASE_STATE)).catch(error => { if (absent(error)) return null; throw error; });
  if (!bytes) return null;
  try {
    const value: unknown = JSON.parse(bytes.toString('utf8'));
    if (isRecord(value) && value.schema === SCHEMA) return value;
  } catch { /* Damaged. */ }
  return {};
}

export async function releaseForm(out: string): Promise<ReleaseForm | null> {
  const has = (name: string) => lstat(join(out, name)).then(() => true, error => { if (absent(error)) return false; throw error; });
  const form = (await readState(out))?.form;
  if (form === 'flat' || form === 'recursive') return form;
  return await has(RELEASE_TREE_REPORT) ? 'recursive' : await has(RELEASE_RUN) ? 'flat' : null;
}

export async function releaseRoot(folder: string): Promise<string> {
  for (let at = dirname(folder); at !== dirname(at); at = dirname(at)) if (await releaseForm(at) === 'recursive') return at;
  return folder;
}

export async function refuseWorkingRelease(out: string): Promise<string> {
  const state = await readState(out);
  if (!state || state.state === 'complete') return String(state?.mark);
  throw new Error('This release is not finished: its last run stopped early or is still going. Run the same catalogue:release command again to finish it. Nothing was changed: ' + out);
}

export async function refuseOtherForm(out: string, form: ReleaseForm): Promise<void> {
  const root = await releaseRoot(out);
  if (root !== out) throw new Error(`This --out is one folder of the recursive release in ${root}. Run catalogue:release with --recursive on that whole release, or use an --out outside it. Nothing was changed.`);
  const saved = await releaseForm(out);
  if (!saved || saved === form) return;
  throw new Error((saved === 'recursive' ? 'This --out holds a release made with --recursive. Run the command again with --recursive'
    : 'This --out holds a release made without --recursive. Run the command again without --recursive') + ', or use a fresh --out. Nothing was changed.');
}
