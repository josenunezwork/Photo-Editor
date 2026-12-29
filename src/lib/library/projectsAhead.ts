/**
 * A year of projects takes the browser some fifty steps to hand over. `public/theme.js` asks for them while the app is
 * still loading, and the first read of the Library takes them from there, once. Whatever was written since is read again:
 * every write gives a project's row a new `storageRevision`, and the index says which rows still carry the one read.
 * Both read key by key, and rows missing ahead are simply read: a year of projects takes Chrome twice as long in one `getAll`.
 */
import { isRecord } from '@/lib/guards';
import { idbRequestResult } from '@/lib/platform/indexedDb';

/** `public/theme.js` reads ahead for this version only; change both together. */
export const PROJECTS_AHEAD_DB_VERSION = 12;
/** A read ahead that takes longer than this is left behind. */
const AHEAD_WAIT_MS = 2_000;
const FAILED = 'Library store operation failed.';

/** The rows read ahead, or null. The second call always gets null. */
export async function takeProjectsAhead(): Promise<readonly unknown[] | null> {
  const page = globalThis as { projectsAhead?: unknown };
  const ahead = page.projectsAhead;
  if (!ahead) return null;
  page.projectsAhead = undefined;
  const rows = await Promise.race([Promise.resolve(ahead).catch(() => null), new Promise(resolve => { setTimeout(resolve, AHEAD_WAIT_MS); })]);
  return Array.isArray(rows) ? rows : null;
}

/** Every row of the projects store as it is in this transaction, in the order of the keys. */
export async function projectValues(store: IDBObjectStore, revisionIndex: string, ahead: readonly unknown[] | null): Promise<unknown[]> {
  const index = store.index(revisionIndex);
  const [keys, unchanged] = await Promise.all([
    idbRequestResult(store.getAllKeys(), FAILED),
    Promise.all((ahead ?? []).map(async row => isRecord(row) && typeof row.id === 'string' && typeof row.storageRevision === 'string'
      && await idbRequestResult(index.getKey([row.id, row.storageRevision]), FAILED) !== undefined ? [row.id, row] as const : null)),
  ]);
  const known = new Map<IDBValidKey, unknown>(unchanged.filter(entry => entry !== null));
  return Promise.all(keys.map(key => known.get(key) ?? idbRequestResult<unknown>(store.get(key), FAILED)));
}
