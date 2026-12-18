/**
 * Removes every record row of one project when the project is deleted for good (ADR draft-ps-m1-recorder). The only
 * file besides `projectRecordDb.ts` that opens the record stores, and only to remove. `recordMeta` holds the install
 * id, which belongs to no project, so it stays. The soft delete never calls this: a restored project keeps its record.
 */
import { idbRequestResult } from '@/lib/automation/core/index';
import type { AutomationProjectRecordStoreName } from '@/lib/automation/project/jobs/database';
import type { ProjectRecordDbPort } from './projectRecordDb';
import { isProjectKeyParts, type ProjectKeyV1 } from './recordPrimitives';

/** Projects whose removal failed twice, kept until the next record handle drains them. Cleared by local erase (`gimpshop.` prefix). */
export const RECORD_REMOVAL_PENDING_KEY = 'gimpshop.recordRemovalPending.v1';
const MAX_PENDING = 200;

const PREFIXED_STORES = ['projectRecord', 'rememberedFixes', 'photoFeatures', 'photoLatest', 'resultEvidence'] as const satisfies readonly AutomationProjectRecordStoreName[];
const BINDINGS = 'runBindings' as const satisfies AutomationProjectRecordStoreName;

type KeyRange = Pick<typeof IDBKeyRange, 'bound' | 'only'>;
const ask = <T>(request: IDBRequest<T>): Promise<T> => idbRequestResult(request, 'Project record removal failed.');

/** One readwrite transaction: every row keyed under `[projectId, projectCreatedAt]`, and every run binding of the project. */
export async function deleteProjectRecord(port: ProjectRecordDbPort, project: ProjectKeyV1, keyRange: KeyRange = globalThis.IDBKeyRange): Promise<void> {
  if (!isProjectKeyParts(project.projectId, project.projectCreatedAt)) return;
  const key = [project.projectId, project.projectCreatedAt];
  await port.transactProjectRecord([...PREFIXED_STORES, BINDINGS], 'readwrite', async tx => {
    // An empty array sorts above every number and string, so this covers every key that starts with these parts.
    const range = keyRange.bound(key, [...key, []]);
    for (const name of PREFIXED_STORES) await ask(tx.objectStore(name).delete(range));
    const bindings = tx.objectStore(BINDINGS);
    const jobIds = await ask(bindings.index('byProject').getAllKeys(keyRange.only(key)));
    for (const jobId of jobIds) await ask(bindings.delete(jobId));
  });
}

function storage(): Storage | null {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

/** The pending list. Anything unreadable in it is dropped. */
export function readPendingRecordRemovals(store: Storage | null = storage()): ProjectKeyV1[] {
  try {
    const parsed: unknown = JSON.parse(store?.getItem(RECORD_REMOVAL_PENDING_KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((p): p is ProjectKeyV1 => !!p && typeof p === 'object'
      && isProjectKeyParts((p as ProjectKeyV1).projectId, (p as ProjectKeyV1).projectCreatedAt))
      .map(p => ({ projectId: p.projectId, projectCreatedAt: p.projectCreatedAt }));
  } catch { return []; }
}

function writePending(list: readonly ProjectKeyV1[], store: Storage | null): void {
  try {
    if (!store) return;
    if (list.length === 0) store.removeItem(RECORD_REMOVAL_PENDING_KEY);
    else store.setItem(RECORD_REMOVAL_PENDING_KEY, JSON.stringify(list.slice(-MAX_PENDING)));
  } catch { /* Storage refused: the rows stay until a later delete of the same project. */ }
}

const same = (a: ProjectKeyV1, b: ProjectKeyV1) => a.projectId === b.projectId && a.projectCreatedAt === b.projectCreatedAt;

/** Adds one project to the pending list once. */
export function queueRecordRemoval(project: ProjectKeyV1, store: Storage | null = storage()): void {
  const list = readPendingRecordRemovals(store);
  if (!list.some(p => same(p, project))) writePending([...list, { projectId: project.projectId, projectCreatedAt: project.projectCreatedAt }], store);
}

/**
 * Removes the record of a project deleted for good: one attempt, one retry, then the pending list. A removal that
 * works also retries the pending list. Never throws.
 */
export async function removeProjectRecordOrQueue(port: ProjectRecordDbPort, project: ProjectKeyV1, options: {
  readonly keyRange?: KeyRange; readonly storage?: Storage | null;
} = {}): Promise<'removed' | 'queued'> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await deleteProjectRecord(port, project, options.keyRange);
      await drainPendingRecordRemovals(port, options);
      return 'removed';
    } catch { /* Retried once, then queued. */ }
  }
  queueRecordRemoval(project, options.storage === undefined ? storage() : options.storage);
  return 'queued';
}

/** Retries every queued removal once. Called when the record handle is first made. Never throws. */
export async function drainPendingRecordRemovals(port: ProjectRecordDbPort, options: {
  readonly keyRange?: KeyRange; readonly storage?: Storage | null;
} = {}): Promise<number> {
  const store = options.storage === undefined ? storage() : options.storage;
  let removed = 0;
  for (const project of readPendingRecordRemovals(store)) {
    try {
      await deleteProjectRecord(port, project, options.keyRange);
      writePending(readPendingRecordRemovals(store).filter(p => !same(p, project)), store);
      removed += 1;
    } catch { /* Left in the list for the next handle. */ }
  }
  return removed;
}
