/**
 * What a project deleted for good leaves outside its Library row: imported originals, photo preparation, Check
 * Consistency rows, runs with their prepared photos and previews, and this device's records about it. The removal is
 * journaled in the transaction that deletes the project's row and leaves the journal only when every step worked, so a
 * closed tab or a refused store is finished at the next deletion or Library check. Rows are matched by project id and creation time, so nothing of
 * another project, or of this one restored later under the same id, is touched. Per-key formats live with their
 * writers; `projectLeftovers.test.ts` fails when a listed one is left behind.
 */
import { isRecord } from '@/lib/guards';
import { idbRequestResult, openExistingDatabase } from '@/lib/platform/indexedDb';
import { programMemoryStorageKeyForProject } from '@/lib/automation/generalImage/programMemoryStorage';
import { fileHandleNames, removeUnusedImportedOriginals, type OpenLibrary } from './importedOriginals';
import { publishLibraryChange } from './libraryNotifications';
import type { LibraryProject } from './types';

const FAILED = 'What the deleted project left on this device could not be removed.';
const JOBS_DATABASE = 'gimpshop-automation-jobs';
const PREP_DATABASE = 'gimpshop-project-prep';
const SIMILAR_SHOTS_DATABASE = 'gimpshop-project-similar-shots';
/** The running total beside the prepared photos (`projectMethodStorage.ts`). */
const CANDIDATE_TOTAL_ID = 'method-candidate-storage-total-v1';

/** Rows beside the projects in the Library, keyed `[kind, project id, creation time]` like its other companion rows. */
export const PROJECT_REMOVAL_ROW = 'project-removal-v1';
const REMOVED_ORIGINALS_ROW = 'removed-photo-originals-v1';

interface Removal {
  readonly projectId: string;
  readonly projectCreatedAt: number;
  readonly deletedAt: number;
  /** File names of the imported originals its photos used; the project row that named them is gone. */
  readonly originals: readonly string[];
  /** Runs found at an earlier attempt. Their rows may be gone while something keyed by them is left. */
  readonly jobIds: readonly string[];
}

const ask = <T>(request: IDBRequest<T>): Promise<T> => idbRequestResult(request, FAILED);

/** An imported copy's name is random (`automationProjectOriginal.ts`). A linked file's own name is never written down. */
const IMPORTED_NAME = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\./;
const importedNames = (value: unknown) => [...fileHandleNames(value)].filter(name => IMPORTED_NAME.test(name));
const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter(item => typeof item === 'string') : [];

function rememberedOriginals(rows: readonly unknown[], project: LibraryProject): string[] {
  const row = rows.find(value => isRecord(value) && Array.isArray(value.id) && value.id[0] === REMOVED_ORIGINALS_ROW
    && value.id[1] === project.id && value.id[2] === project.createdAt);
  return isRecord(row) ? strings(row.originals) : [];
}

/**
 * Call in the transaction that takes photos out of a project. Their imported originals stay, because each may be the
 * only copy; the names are kept so that deleting the project for good can still find them.
 */
export function rememberRemovedOriginals(store: IDBObjectStore, rows: readonly unknown[], project: LibraryProject, removed: LibraryProject['documents']): void {
  const names = importedNames(removed);
  if (names.length) store.put({ id: [REMOVED_ORIGINALS_ROW, project.id, project.createdAt], originals: [...new Set([...rememberedOriginals(rows, project), ...names])] });
}

/** Call in the transaction that deletes the project's row, so the two commit together and a closed tab loses nothing. */
export function journalProjectRemoval(store: IDBObjectStore, rows: readonly unknown[], project: LibraryProject): void {
  store.delete([REMOVED_ORIGINALS_ROW, project.id, project.createdAt]);
  store.put({ id: [PROJECT_REMOVAL_ROW, project.id, project.createdAt], deletedAt: Date.now(),
    originals: [...new Set([...importedNames(project.documents), ...rememberedOriginals(rows, project)])] });
}

async function pendingRemovals(openLibrary: OpenLibrary): Promise<Removal[]> {
  const db = await openLibrary();
  try {
    const range = IDBKeyRange.bound([PROJECT_REMOVAL_ROW], [PROJECT_REMOVAL_ROW, []]);
    const rows = await ask<unknown[]>(db.transaction('projects', 'readonly').objectStore('projects').getAll(range));
    return rows.flatMap(row => {
      if (!isRecord(row) || !Array.isArray(row.id) || typeof row.deletedAt !== 'number') return [];
      const [, projectId, projectCreatedAt] = row.id as unknown[];
      return typeof projectId === 'string' && typeof projectCreatedAt === 'number'
        ? [{ projectId, projectCreatedAt, deletedAt: row.deletedAt, originals: strings(row.originals), jobIds: strings(row.jobIds) }] : [];
    });
  } finally { db.close(); }
}

/** Writes the runs into the journal before any of them goes, so a later attempt still knows their names. */
async function journalJobs(openLibrary: OpenLibrary, removal: Removal, jobIds: readonly string[]): Promise<void> {
  if (jobIds.every(id => removal.jobIds.includes(id))) return;
  const db = await openLibrary();
  try {
    const { projectId, projectCreatedAt, deletedAt, originals } = removal;
    await ask(db.transaction('projects', 'readwrite').objectStore('projects')
      .put({ id: [PROJECT_REMOVAL_ROW, projectId, projectCreatedAt], deletedAt, originals, jobIds }));
  } finally { db.close(); }
}

async function dropRemoval(openLibrary: OpenLibrary, { projectId, projectCreatedAt }: Removal): Promise<void> {
  const db = await openLibrary();
  try { await ask(db.transaction('projects', 'readwrite').objectStore('projects').delete([PROJECT_REMOVAL_ROW, projectId, projectCreatedAt])); }
  finally { db.close(); }
}

/** Runs `work` in one transaction over the stores that exist, resolving after it commits. */
async function inStores<T>(name: string, wanted: readonly string[], mode: IDBTransactionMode, empty: T,
  work: (store: (name: string) => IDBObjectStore | null) => Promise<T>): Promise<T> {
  const db = await openExistingDatabase(name);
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
      // Without this the half that worked would commit.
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

async function removeSimilarShots(removal: Removal): Promise<void> {
  await inStores<void>(SIMILAR_SHOTS_DATABASE, ['features'], 'readwrite', undefined, async store => {
    store('features')!.delete(IDBKeyRange.bound([removal.projectId, removal.projectCreatedAt], [removal.projectId, removal.projectCreatedAt, []]));
  });
}

/** Keys that name the project by id alone, so they are left when a project with this id is in the Library again. */
const ID_KEYS = ['gimpshop.hotFolder.v1:', 'gimpshop.reshot.v1:', 'gimpshop.keptFiles.v1:', 'gimpshop.projectLeftAt.v1:',
  'gimpshop.projectBackupLooks.v1:', 'gimpshop.projectGrid.v1:', 'gimpshop.projectMethodAuthoring.v1:', 'gimpshop.projectCapabilityAuthoring.v1:',
  'gimpshop.projectExportSettings.v1:', 'gimpshop.projectPhotoExport.v1:',
  'gimpshop.projectPhotoExportSeeThrough.v1:', 'gimpshop.projectPhotoExportOrdinary.v1:', 'gimpshop.projectBrandKit.v1:'] as const;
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
    ...['projectMethodFixes', 'projectMethodReview.holds', 'projectMethodReview.asides', 'projectStart'].map(name => `gimpshop.${name}.v1:${id}:${createdAt}`),
    programMemoryStorageKeyForProject(id, createdAt),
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
  rewriteList(storage, 'gimpshop.projectPins.v1', 'pins', thisProject);
  rewriteList(storage, 'gimpshop.givenEdits', 'given', row => isRecord(row) && row.projectId === id && row.createdAt === createdAt);
  const ofPhoto = (row: unknown) => isRecord(row) && typeof row.key === 'string' && row.key.startsWith(`[${JSON.stringify(id)},${createdAt},`);
  rewriteList(storage, 'gimpshop:ask-photo-edit-memory:v1', 'photos', ofPhoto);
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
  // The journal commits with the deletion, so a project found here was put back later. What is stored for it is in use.
  if (current === removal.projectCreatedAt) return true;
  // A project this build cannot read may be the same one, so everything is kept and looked at again later.
  if (current === 'other') return false;
  const jobIds = [...new Set([...removal.jobIds, ...await projectJobIds(removal)])];
  const { projectId, projectCreatedAt } = removal;
  await journalJobs(openLibrary, removal, jobIds);
  const removePreviews = async () => {
    if (!jobIds.length) return;
    const { deleteBatchResultPreviewsForJob } = await import('@/lib/automation/project/jobs/batchResultPreviews');
    for (const id of jobIds) if (!await deleteBatchResultPreviewsForJob(id)) throw new Error(FAILED);
  };
  const removeRuns = async () => {
    await removePreviews();
    await removeJobs(removal, jobIds);
    // Another tab that saw the run a moment ago may have written a preview since; now that the run is gone it takes back its own.
    await removePreviews();
    if (jobIds[0]) publishLibraryChange({ kind: 'look-results-changed', jobId: jobIds[0] });
  };
  const steps = await Promise.allSettled([
    removeRuns(),
    // The list these rows were in before goes first, or a move under way could put a row back.
    (async () => {
      removeKeys(removal, jobIds, current !== null);
      await (await import('./projectRows')).deleteProjectRows({ projectId, projectCreatedAt });
    })(),
    removeUnusedImportedOriginals(openLibrary, removal.originals).then(done => { if (!done) throw new Error(FAILED); }),
    removePrep(removal),
    removeSimilarShots(removal),
    import('./projectConsistencyDatabase').then(({ deleteProjectConsistency }) => deleteProjectConsistency({ id: projectId, createdAt: projectCreatedAt })),
    import('./projectFilmDatabase').then(({ deleteProjectFilm }) => deleteProjectFilm({ id: projectId, createdAt: projectCreatedAt })),
    import('./shownOutlineStore').then(({ deleteShownOutlines }) => deleteShownOutlines({ projectId, projectCreatedAt })),
    import('./askPhotoConversations').then(({ deleteAskPhotoConversations }) => deleteAskPhotoConversations({ projectId, projectCreatedAt })),
    import('./deliverables/deliveryStore').then(({ removeProjectDeliveries }) => removeProjectDeliveries({ projectId, projectCreatedAt })),
    Promise.all([import('@/lib/automation/project/jobs/database'), import('@/lib/automation/project/record/deleteProjectRecord')])
      .then(([{ automationJobsDatabase }, { removeProjectRecordOrQueue }]) => removeProjectRecordOrQueue(automationJobsDatabase, { projectId, projectCreatedAt })),
  ]);
  return steps.every(step => step.status === 'fulfilled');
}

let running: Promise<void> = Promise.resolve();

/** Finishes every journaled removal it can. Never throws; what fails is tried again at the next call. */
export function finishProjectRemovals(openLibrary: OpenLibrary): Promise<void> {
  return running = running.then(async () => {
    for (const removal of await pendingRemovals(openLibrary)) {
      if (await removeOne(openLibrary, removal).catch(() => false)) await dropRemoval(openLibrary, removal);
    }
  }).catch(() => undefined);
}

/** A removed photo's preparation is worked out from its pixels, so it goes at once, with any outline a person showed and what was said about it. Best effort. */
export async function removePhotoPrep(project: LibraryProject, photoIds: readonly string[]): Promise<void> {
  try {
    const { deleteAskPhotoConversations } = await import('./askPhotoConversations');
    await deleteAskPhotoConversations({ projectId: project.id, projectCreatedAt: project.createdAt }, photoIds);
  } catch { /* The project's own removal takes what is left. */ }
  try {
    const { deleteShownOutlines } = await import('./shownOutlineStore');
    await deleteShownOutlines({ projectId: project.id, projectCreatedAt: project.createdAt }, photoIds);
  } catch { /* The project's own removal takes what is left. */ }
  try {
    const { invalidateProjectPhotoPrep } = await import('./projectPhotoPrepStore');
    for (const id of photoIds) await invalidateProjectPhotoPrep(project.id, project.createdAt, id);
  } catch { /* The preparation store's own limit reclaims what is left. */ }
}
