/**
 * What a project deleted for good leaves outside its Library row: imported originals, photo preparation, Check
 * Consistency rows, runs with their prepared photos and previews, and this device's records about it. The removal is
 * queued before the project's row is gone and leaves the queue only when every step worked, so a closed tab or a
 * refused store is finished at the next deletion or Library check. Rows are matched by project id and creation time, so nothing of
 * another project, or of this one restored later under the same id, is touched. Per-key formats live with their
 * writers; `projectLeftovers.test.ts` fails when a listed one is left behind.
 */
import { isRecord } from '@/lib/guards';
import { idbRequestResult } from '@/lib/platform/indexedDb';
import { fileHandleNames, removeUnusedImportedOriginals, type OpenLibrary } from './importedOriginals';
import { publishLibraryChange } from './libraryNotifications';
import type { LibraryProject } from './types';

const PENDING_KEY = 'gimpshop.projectRemovalPending.v1';
const FAILED = 'What the deleted project left on this device could not be removed.';
const JOBS_DATABASE = 'gimpshop-automation-jobs';
const PREP_DATABASE = 'gimpshop-project-prep';
/** The running total beside the prepared photos (`projectMethodStorage.ts`). */
const CANDIDATE_TOTAL_ID = 'method-candidate-storage-total-v1';

interface Removal {
  readonly projectId: string;
  readonly projectCreatedAt: number;
  readonly deletedAt: number;
  /** File names of the imported originals its photos used; the project row that named them is gone. */
  readonly originals: readonly string[];
}

const ask = <T>(request: IDBRequest<T>): Promise<T> => idbRequestResult(request, FAILED);

function pendingRemovals(): Removal[] {
  try {
    const list: unknown = JSON.parse(globalThis.localStorage.getItem(PENDING_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((entry): entry is Removal => isRecord(entry)
      && typeof entry.projectId === 'string' && typeof entry.projectCreatedAt === 'number' && typeof entry.deletedAt === 'number'
      && Array.isArray(entry.originals) && entry.originals.every(name => typeof name === 'string')) : [];
  } catch { return []; }
}

function writePending(list: readonly Removal[]): void {
  try {
    if (list.length) globalThis.localStorage.setItem(PENDING_KEY, JSON.stringify(list));
    else globalThis.localStorage.removeItem(PENDING_KEY);
  } catch { /* Storage refused: the removal still runs now, once. */ }
}

const same = (a: Removal, b: Removal) => a.projectId === b.projectId && a.projectCreatedAt === b.projectCreatedAt;

/** Opens a database only if it exists, at whatever version it has. */
async function openExisting(name: string): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name);
    let absent = false;
    request.onupgradeneeded = () => { absent = true; request.transaction?.abort(); };
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => absent ? resolve(null) : reject(request.error ?? new Error(FAILED));
  });
}

/** Runs `work` in one transaction over the stores that exist, resolving after it commits. */
async function inStores<T>(name: string, wanted: readonly string[], mode: IDBTransactionMode, empty: T,
  work: (store: (name: string) => IDBObjectStore | null) => Promise<T>): Promise<T> {
  const db = await openExisting(name);
  if (!db) return empty;
  try {
    const present = wanted.filter(store => db.objectStoreNames.contains(store));
    if (!present.length) return empty;
    const tx = db.transaction(present, mode);
    const committed = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error(FAILED));
    });
    committed.catch(() => undefined);
    try {
      const result = await work(store => present.includes(store) ? tx.objectStore(store) : null);
      await committed;
      return result;
    } catch (error) {
      // Without this the half that worked would commit, and the running total could no longer be put right.
      try { tx.abort(); } catch { /* It already ended. */ }
      throw error;
    }
  } finally { db.close(); }
}

/** Calls `visit` for every row, one at a time: a jobs store can hold large plans. */
function eachRow(store: IDBObjectStore, visit: (value: unknown, cursor: IDBCursorWithValue) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = store.openCursor();
    request.onerror = () => reject(request.error ?? new Error(FAILED));
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) { resolve(); return; }
      visit(cursor.value, cursor);
      cursor.continue();
    };
  });
}

/** Look runs name the project's creation time. Older kinds do not, so they are matched by having existed at the deletion. */
function isJobOf(removal: Removal, value: unknown): value is { id: string } {
  if (!isRecord(value) || typeof value.id !== 'string' || !isRecord(value.plan)) return false;
  const { target, projectMethod } = value.plan;
  if (!isRecord(target) || target.kind !== 'project' || target.projectId !== removal.projectId) return false;
  const createdAt = isRecord(projectMethod) ? projectMethod.projectCreatedAt : undefined;
  return typeof createdAt === 'number' ? createdAt === removal.projectCreatedAt
    : typeof value.createdAt === 'number' && value.createdAt >= removal.projectCreatedAt && value.createdAt <= removal.deletedAt;
}

async function projectJobIds(removal: Removal): Promise<string[]> {
  return inStores(JOBS_DATABASE, ['jobs'], 'readonly', [], async store => {
    const ids: string[] = [];
    await eachRow(store('jobs')!, value => { if (isJobOf(removal, value)) ids.push(value.id); });
    return ids;
  });
}

/**
 * Deletes the jobs with everything stored under them, in one transaction. A run still working loses its row, and every
 * write a worker makes is refused once its job is missing, so it cannot store another prepared photo.
 */
async function removeJobs(removal: Removal, jobIds: readonly string[]): Promise<void> {
  const ids = new Set(jobIds);
  await inStores<void>(JOBS_DATABASE, ['jobs', 'events', 'jobItems', 'interactiveRunCheckpoints', 'methodCandidates', 'methodPublications'],
    'readwrite', undefined, async store => {
      let freed = 0;
      for (const id of ids) {
        const items = store('jobItems');
        for (const item of items ? await ask<unknown[]>(items.index('byJobId').getAll(id)) : []) {
          const bytes = isRecord(item) && isRecord(item.methodResult) ? item.methodResult.storageBytes : 0;
          if (typeof bytes === 'number') freed += bytes;
        }
        for (const name of ['events', 'jobItems', 'methodCandidates']) {
          const rows = store(name);
          for (const key of rows ? await ask(rows.index('byJobId').getAllKeys(id)) : []) rows!.delete(key);
        }
        store('interactiveRunCheckpoints')?.delete(id);
        store('jobs')?.delete(id);
      }
      const candidates = store('methodCandidates');
      const total: unknown = candidates && freed ? await ask(candidates.get(CANDIDATE_TOTAL_ID)) : null;
      if (isRecord(total) && typeof total.bytes === 'number') candidates!.put({ ...total, bytes: Math.max(0, total.bytes - freed) });
      const publications = store('methodPublications');
      if (publications) await eachRow(publications, (value, cursor) => {
        if (isRecord(value) && typeof value.jobId === 'string' && ids.has(value.jobId)) cursor.delete();
      });
    });
}

/** The preparation store swallows its own failures, so the rows are counted afterwards. */
async function removePrep(removal: Removal): Promise<void> {
  const { deleteProjectPrep } = await import('./projectPhotoPrepStore');
  await deleteProjectPrep(removal.projectId, removal.projectCreatedAt);
  const left = await inStores(PREP_DATABASE, ['eviction'], 'readonly', 0, async store =>
    (await ask<unknown[]>(store('eviction')!.index('byProjectId').getAll(removal.projectId)))
      .filter(row => isRecord(row) && row.projectCreatedAt === removal.projectCreatedAt).length);
  if (left) throw new Error(FAILED);
}

/** Keys that name the project by id alone, so they are left when a project with this id is in the Library again. */
const ID_KEYS = ['gimpshop.hotFolder.v1:', 'gimpshop.projectMethodAuthoring.v1:', 'gimpshop.projectCapabilityAuthoring.v1:'] as const;
/** `<prefix>["<project id>",…]`: one key per look, job or reason. */
const LIST_KEYS = ['gimpshop.projectContextForget.v1:', 'gimpshop.projectContextNotes.v1:', 'gimpshop.projectContextPreselect.v1:',
  'gimpshop.photoSceneLog.v1:', 'gimpshop.projectMethodReviewLedger.v1:'] as const;

/** The rows of a shared list that are not this project's, or null when there is nothing to take out. */
function withoutProject(rows: unknown, owned: (row: unknown) => boolean): unknown[] | null {
  if (!Array.isArray(rows)) return null;
  const kept = rows.filter(row => !owned(row));
  return kept.length === rows.length ? null : kept;
}

function rewriteList(storage: Storage, key: string, field: string | null, owned: (row: unknown) => boolean): void {
  let stored: unknown;
  try { stored = JSON.parse(storage.getItem(key) ?? 'null'); } catch { return; /* Unreadable: no row can be told apart. */ }
  const kept = withoutProject(field === null ? stored : isRecord(stored) ? stored[field] : null, owned);
  if (kept) storage.setItem(key, JSON.stringify(field === null ? kept : { ...stored as object, [field]: kept }));
}

function removeKeys(removal: Removal, jobIds: readonly string[], idInUse: boolean): void {
  const { projectId: id, projectCreatedAt: createdAt } = removal;
  const scoped = new Set([
    `gimpshop.projectMethodGroupDecisions:${JSON.stringify([id, createdAt])}`,
    `gimpshop.projectMethodGroupDecisionReasons:${JSON.stringify([id, createdAt])}`,
    `gimpshop.projectMethodFixes.v1:${id}:${createdAt}`,
    `gimpshop:ask-project-conversation:v1:${encodeURIComponent(id)}:${createdAt}`,
    `gimpshop.lookScope.pending.v1:${id}\u0000${createdAt}`,
    ...idInUse ? [] : ID_KEYS.map(prefix => prefix + id),
  ]);
  const listed = idInUse ? [] : LIST_KEYS.flatMap(prefix => [`${prefix}[${JSON.stringify(id)},`, `${prefix}[${JSON.stringify(id)}]`]);
  for (const storage of [globalThis.localStorage, globalThis.sessionStorage]) {
    if (!storage) continue;
    const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index) ?? '');
    for (const key of keys) if (scoped.has(key) || listed.some(start => key.startsWith(start))) storage.removeItem(key);
  }
  const storage = globalThis.localStorage;
  if (!storage) return;
  const thisProject = (row: unknown) => isRecord(row) && row.projectId === id && row.projectCreatedAt === createdAt;
  rewriteList(storage, 'gimpshop.projectExportActivity.v1', 'receipts', thisProject);
  rewriteList(storage, 'gimpshop.projectExportsInFlight.v1', 'exports', thisProject);
  rewriteList(storage, 'gimpshop.projectDeliveryLedger.v1', 'projects', thisProject);
  rewriteList(storage, 'gimpshop.runStoppedByQuit.v1', null, row => jobIds.includes(row as string));
  if (idInUse) return;
  rewriteList(storage, 'gimpshop.runSchedule.v1', null, row => isRecord(row) && row.projectId === id);
  rewriteList(storage, 'gimpshop.batchExportSeveralPresets.v1', null, row => Array.isArray(row) && row[0] === id);
  rewriteList(storage, 'gimpshop:lookProposalDismissed', null, row => row === id);
  rewriteList(storage, 'gimpshop:agentAssignments', 'assignments', row => isRecord(row) && isRecord(row.scope) && row.scope.projectId === id);
}

/** The creation time of the Library's project with this id, `'other'` for one that cannot be read, or null. */
async function projectNow(openLibrary: OpenLibrary, projectId: string): Promise<number | 'other' | null> {
  const db = await openLibrary();
  try {
    const row: unknown = await ask(db.transaction('projects', 'readonly').objectStore('projects').get(projectId));
    if (row === undefined) return null;
    return isRecord(row) && typeof row.createdAt === 'number' ? row.createdAt : 'other';
  } finally { db.close(); }
}

async function removeOne(openLibrary: OpenLibrary, removal: Removal): Promise<boolean> {
  const current = await projectNow(openLibrary, removal.projectId);
  // The project is in the Library: its deletion never committed, or it was put back. What is stored for it is in use.
  if (current === removal.projectCreatedAt) return true;
  // A project this build cannot read may be the same one, so everything is kept and looked at again later.
  if (current === 'other') return false;
  const jobIds = await projectJobIds(removal);
  const steps = await Promise.allSettled([
    // Previews first: once the jobs are gone nothing names them.
    (async () => {
      if (jobIds.length) {
        const { deleteBatchResultPreviewsForJob } = await import('@/lib/automation/project/jobs/batchResultPreviews');
        for (const id of jobIds) if (!await deleteBatchResultPreviewsForJob(id)) throw new Error(FAILED);
      }
      await removeJobs(removal, jobIds);
      if (jobIds[0]) publishLibraryChange({ kind: 'look-results-changed', jobId: jobIds[0] });
    })(),
    removeUnusedImportedOriginals(openLibrary, removal.originals).then(done => { if (!done) throw new Error(FAILED); }),
    removePrep(removal),
    import('./projectConsistencyDatabase').then(({ deleteProjectConsistency }) =>
      deleteProjectConsistency({ id: removal.projectId, createdAt: removal.projectCreatedAt })),
    (async () => removeKeys(removal, jobIds, current !== null))(),
  ]);
  return steps.every(step => step.status === 'fulfilled');
}

let running: Promise<void> = Promise.resolve();

/** Finishes every queued removal it can. Never throws. */
export function finishProjectRemovals(openLibrary: OpenLibrary): Promise<void> {
  return running = running.then(async () => {
    for (const removal of pendingRemovals()) {
      if (await removeOne(openLibrary, removal).catch(() => false)) writePending(pendingRemovals().filter(entry => !same(entry, removal)));
    }
  });
}

function queueRemoval(project: LibraryProject, deletedAt: number): Removal {
  const removal: Removal = { projectId: project.id, projectCreatedAt: project.createdAt, deletedAt,
    originals: [...fileHandleNames(project.documents)] };
  writePending([...pendingRemovals().filter(entry => !same(entry, removal)), removal]);
  return removal;
}

/**
 * Call inside the transaction that deletes the row, so a tab closed right after the commit still leaves the removal
 * queued. If the deletion does not commit, the project is found in the Library and the entry is dropped unused.
 */
export function queueProjectRemoval(project: LibraryProject): void { queueRemoval(project, Date.now()); }

/** Call only after the project's row is gone, with the row as it was. Never throws; what fails is tried again later. */
export async function removeProjectLeftovers(openLibrary: OpenLibrary, project: LibraryProject, deletedAt = Date.now()): Promise<void> {
  // Queued again: another tab may have dropped the first entry before the deletion committed.
  const removal = queueRemoval(project, deletedAt);
  const queued = pendingRemovals().some(entry => same(entry, removal));
  if (!queued) await removeOne(openLibrary, removal).catch(() => false);
  await finishProjectRemovals(openLibrary);
}

/** The same for photos taken out of a project that stays. Best effort: a missed file goes when its project does not name it and the workspace is erased. */
export async function removePhotoLeftovers(openLibrary: OpenLibrary, before: LibraryProject, photoIds: readonly string[]): Promise<void> {
  const removed = before.documents.filter(photo => photoIds.includes(photo.id));
  await Promise.allSettled([
    removeUnusedImportedOriginals(openLibrary, [...fileHandleNames(removed)]),
    import('./projectPhotoPrepStore').then(async ({ invalidateProjectPhotoPrep }) => {
      for (const { id } of removed) await invalidateProjectPhotoPrep(before.id, before.createdAt, id);
    }),
  ]);
}
