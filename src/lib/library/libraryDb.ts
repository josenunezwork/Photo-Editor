/**
 * `gimpshop-library` — the client-side Home & Library database (IMP6). Two
 * in-line-keyed object stores back the durable local-first library:
 *
 *   - `projects`      persistent, unbounded {@link LibraryProject} collections.
 *   - `recentAssets`  the heavy/non-JSON side-table for the localStorage MRU.
 *
 * This is the third hand-rolled IndexedDB database in the app. It deliberately
 * copies `sessionRecovery.ts`'s open-with-timeout / `onblocked` race handling
 * and its module-level serialized mutation queue verbatim, and applies the same
 * best-effort read tolerance (corrupt records are skipped, never thrown) and
 * self-imposed byte budgets. The `editorStore` is intentionally untouched;
 * library state is exposed elsewhere through a small dedicated zustand store.
 */

import type { RecentFileKind } from '@/lib/recent';

import type {
  LibraryDocumentRef,
  LibraryDocumentSource,
  LibraryDocumentVersion,
  LibraryProject,
  LibraryProjectSyncMeta,
  ProjectColorTag,
  RecentAsset,
} from './types';

const DB_NAME = 'gimpshop-library';
// Version 2 (IMP7) adds only optional fields to existing records — no new stores
// and no record rewrite — so the object stores are byte-identical to v1.
const DB_VERSION = 2;
const PROJECTS_STORE = 'projects';
const RECENT_ASSETS_STORE = 'recentAssets';
const KEY_PATH = 'id';

const LIBRARY_DB_OPEN_TIMEOUT_MS = 8000;

/** Preview data URL cap, mirrored in `types.ts` doc comments. */
export const MAX_LIBRARY_THUMBNAIL_BYTES = 48 * 1024;
/** Per-project serialized-metadata cap (thumbnails included, handles excluded). */
export const MAX_LIBRARY_PROJECT_BYTES = 4 * 1024 * 1024;
/** Hard cap on a project's free-form `notes` field. */
export const MAX_LIBRARY_PROJECT_NOTES_CHARS = 10_000;
/** Residency cap for the recent-asset side-table. */
export const MAX_RECENT_ASSETS = 24;
/** Hard cap on retained per-document versions (oldest-`savedAt` LRU evicted). */
export const MAX_DOCUMENT_VERSIONS = 5;

/** The eight valid project color-tag values (see {@link ProjectColorTag}). */
const PROJECT_COLOR_TAGS: ReadonlySet<ProjectColorTag> = new Set<ProjectColorTag>([
  'red',
  'orange',
  'yellow',
  'green',
  'blue',
  'purple',
  'pink',
  'gray',
]);

let libraryMutationQueue: Promise<void> = Promise.resolve();

function idbAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}

/**
 * Deterministic recent-asset id derived from a file name + kind, so the same
 * file re-opened later collapses onto one side-table record (matching the
 * localStorage MRU dedupe on name + kind).
 */
export function recentAssetId(name: string, kind: RecentFileKind): string {
  return `${kind}:${name}`;
}

// --- Connection + transaction plumbing (copied from sessionRecovery.ts) ------

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    let settled = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;

    const finish = (): void => {
      settled = true;
      if (timeout !== undefined) {
        clearTimeout(timeout);
        timeout = undefined;
      }
    };

    request.onupgradeneeded = () => {
      const db = request.result;

      // This is the repo's first versioned upgrade (v1 → v2). The upgrade is
      // deliberately trivial: v2 only added *optional* fields to existing
      // records, so there is nothing to migrate — a v1 record is already a valid
      // v2 record. We therefore run the same idempotent, oldVersion-agnostic
      // store-creation as the initial install (guarded by `contains`), which
      // covers both a fresh v2 install and an in-place v1 → v2 open.
      if (!db.objectStoreNames.contains(PROJECTS_STORE)) {
        db.createObjectStore(PROJECTS_STORE, { keyPath: KEY_PATH });
      }

      if (!db.objectStoreNames.contains(RECENT_ASSETS_STORE)) {
        db.createObjectStore(RECENT_ASSETS_STORE, { keyPath: KEY_PATH });
      }
    };

    request.onsuccess = () => {
      if (settled) {
        // Arrived after we already timed out/rejected; close it so the stray
        // connection cannot block a later version upgrade.
        request.result.close();
        return;
      }
      finish();
      resolve(request.result);
    };
    request.onerror = () => {
      if (settled) {
        return;
      }
      finish();
      reject(request.error ?? new Error('Failed to open library database.'));
    };
    request.onblocked = () => {
      if (settled) {
        return;
      }
      finish();
      reject(new Error('Library database upgrade blocked by another open connection.'));
    };
    timeout = setTimeout(() => {
      if (settled) {
        return;
      }
      finish();
      reject(new Error('Timed out opening library database.'));
    }, LIBRARY_DB_OPEN_TIMEOUT_MS);
  });
}

function runStore<T>(
  storeName: string,
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const request = work(tx.objectStore(storeName));
        let result: T;
        let settled = false;

        request.onsuccess = () => {
          result = request.result;
        };
        request.onerror = () => {
          settled = true;
          db.close();
          reject(request.error ?? new Error('Library store operation failed.'));
        };
        tx.oncomplete = () => {
          db.close();

          if (!settled) {
            settled = true;
            resolve(result);
          }
        };
        tx.onabort = () => {
          db.close();

          if (!settled) {
            settled = true;
            reject(tx.error ?? new Error('Library transaction aborted.'));
          }
        };
      }),
  );
}

function enqueueLibraryMutation<T>(work: () => Promise<T>): Promise<T> {
  const pending = libraryMutationQueue.then(work, work);
  libraryMutationQueue = pending.then(() => undefined, () => undefined);
  return pending;
}

// --- Byte-budget validation --------------------------------------------------

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

/**
 * Serialized metadata size of a project. Thumbnails count against the budget;
 * file handles are replaced with a placeholder because IndexedDB structure-clones
 * them independently (and they are not JSON-serializable). Exported for the IMP7
 * analytics strip, which reports this same figure as the project's metadata bytes.
 */
export function projectMetadataBytes(project: LibraryProject): number {
  const serializable = {
    ...project,
    documents: project.documents.map((doc) => ({
      ...doc,
      source: doc.source.kind === 'handle' ? { kind: 'handle' } : doc.source,
    })),
  };

  return utf8ByteLength(JSON.stringify(serializable));
}

/** Throws if a project fails a shape or byte-budget invariant. */
function assertProjectStorable(project: LibraryProject): void {
  // Distinct-message checks run first so a valid-string-but-too-long notes field
  // or an out-of-set color tag reports the specific reason rather than being
  // swallowed by the generic `isLibraryProject` rejection below.
  if (typeof project.notes === 'string' && project.notes.length > MAX_LIBRARY_PROJECT_NOTES_CHARS) {
    throw new Error(`Library project notes exceed the ${MAX_LIBRARY_PROJECT_NOTES_CHARS}-character cap.`);
  }

  if (project.colorTag !== undefined && !PROJECT_COLOR_TAGS.has(project.colorTag)) {
    throw new Error(`Library project color tag "${String(project.colorTag)}" is not one of the eight allowed swatches.`);
  }

  if (!isNonEmptyString(project.id) || !isLibraryProject(project)) {
    throw new Error('Cannot store a malformed library project.');
  }

  for (const doc of project.documents) {
    if (typeof doc.thumbnail === 'string' && utf8ByteLength(doc.thumbnail) > MAX_LIBRARY_THUMBNAIL_BYTES) {
      throw new Error(`Library document "${doc.title}" thumbnail exceeds the ${MAX_LIBRARY_THUMBNAIL_BYTES}-byte cap.`);
    }
  }

  if (projectMetadataBytes(project) > MAX_LIBRARY_PROJECT_BYTES) {
    throw new Error('Library project metadata exceeds the storage budget.');
  }
}

/** Throws if a recent asset fails a shape or byte-budget invariant. */
function assertRecentAssetStorable(asset: RecentAsset): void {
  if (!isRecentAsset(asset)) {
    throw new Error('Cannot store a malformed recent asset.');
  }

  if (typeof asset.thumbnail === 'string' && utf8ByteLength(asset.thumbnail) > MAX_LIBRARY_THUMBNAIL_BYTES) {
    throw new Error(`Recent asset "${asset.id}" thumbnail exceeds the ${MAX_LIBRARY_THUMBNAIL_BYTES}-byte cap.`);
  }
}

// --- Projects ----------------------------------------------------------------

/** Inserts or replaces a project. Throws on malformed input or budget overflow. */
export async function saveProject(project: LibraryProject): Promise<void> {
  assertProjectStorable(project);

  if (!idbAvailable()) {
    throw new Error('IndexedDB is unavailable; cannot persist library project.');
  }

  await enqueueLibraryMutation(() => runStore(PROJECTS_STORE, 'readwrite', (store) => store.put(project)));
}

export async function loadProject(id: string): Promise<LibraryProject | null> {
  if (!idbAvailable()) {
    return null;
  }

  try {
    await libraryMutationQueue;
    const value = await runStore<unknown>(PROJECTS_STORE, 'readonly', (store) => store.get(id));
    return isLibraryProject(value) ? value : null;
  } catch {
    return null;
  }
}

/** Loads every valid project, newest-updated first. Corrupt records are skipped. */
export async function loadProjects(): Promise<LibraryProject[]> {
  if (!idbAvailable()) {
    return [];
  }

  try {
    await libraryMutationQueue;
    const values = await runStore<unknown[]>(PROJECTS_STORE, 'readonly', (store) => store.getAll());
    return values.filter(isLibraryProject).sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

export async function deleteProject(id: string): Promise<void> {
  if (!idbAvailable()) {
    return;
  }

  try {
    await enqueueLibraryMutation(() => runStore(PROJECTS_STORE, 'readwrite', (store) => store.delete(id)));
  } catch {
    /* best-effort cleanup */
  }
}

// --- Recent assets -----------------------------------------------------------

/**
 * Inserts or replaces a recent-asset side-table record, then prunes to
 * `MAX_RECENT_ASSETS` (oldest `updatedAt` evicted first). Throws on malformed
 * input or an oversized thumbnail.
 */
export async function saveRecentAsset(asset: RecentAsset): Promise<void> {
  assertRecentAssetStorable(asset);

  if (!idbAvailable()) {
    throw new Error('IndexedDB is unavailable; cannot persist recent asset.');
  }

  await enqueueLibraryMutation(async () => {
    await runStore(RECENT_ASSETS_STORE, 'readwrite', (store) => store.put(asset));
    const existing = await runStore<unknown[]>(RECENT_ASSETS_STORE, 'readonly', (store) => store.getAll());
    const valid = existing.filter(isRecentAsset);

    if (valid.length <= MAX_RECENT_ASSETS) {
      return;
    }

    // Evict the oldest entries beyond the residency cap. Ties break on id so the
    // eviction is deterministic under concurrent writes.
    const doomed = [...valid]
      .sort((a, b) => (a.updatedAt - b.updatedAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .slice(0, valid.length - MAX_RECENT_ASSETS);

    for (const victim of doomed) {
      await runStore(RECENT_ASSETS_STORE, 'readwrite', (store) => store.delete(victim.id));
    }
  });
}

export async function loadRecentAsset(id: string): Promise<RecentAsset | null> {
  if (!idbAvailable()) {
    return null;
  }

  try {
    await libraryMutationQueue;
    const value = await runStore<unknown>(RECENT_ASSETS_STORE, 'readonly', (store) => store.get(id));
    return isRecentAsset(value) ? value : null;
  } catch {
    return null;
  }
}

/** Loads every valid recent asset, newest-touched first. Corrupt records are skipped. */
export async function loadRecentAssets(): Promise<RecentAsset[]> {
  if (!idbAvailable()) {
    return [];
  }

  try {
    await libraryMutationQueue;
    const values = await runStore<unknown[]>(RECENT_ASSETS_STORE, 'readonly', (store) => store.getAll());
    return values.filter(isRecentAsset).sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

export async function deleteRecentAsset(id: string): Promise<void> {
  if (!idbAvailable()) {
    return;
  }

  try {
    await enqueueLibraryMutation(() => runStore(RECENT_ASSETS_STORE, 'readwrite', (store) => store.delete(id)));
  } catch {
    /* best-effort cleanup */
  }
}

export async function clearRecentAssets(): Promise<void> {
  if (!idbAvailable()) {
    return;
  }

  try {
    await enqueueLibraryMutation(() => runStore(RECENT_ASSETS_STORE, 'readwrite', (store) => store.clear()));
  } catch {
    /* best-effort cleanup */
  }
}

// --- Type guards (load-time corrupt-record tolerance) ------------------------

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function validDimension(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

/** Optional finite number: absent, or a finite `number` when present. */
function isOptionalFiniteNumber(value: unknown): value is number | undefined {
  return value === undefined || (typeof value === 'number' && Number.isFinite(value));
}

/** Optional cull rating: absent, or an integer 1..5 when present. */
function isOptionalRating(value: unknown): value is number | undefined {
  return value === undefined
    || (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5);
}

/** Optional cull flag: absent, or exactly `'pick'`/`'reject'` when present. */
function isOptionalFlag(value: unknown): value is 'pick' | 'reject' | undefined {
  return value === undefined || value === 'pick' || value === 'reject';
}

/** A single version entry: numbers/ids only, every field required and finite. */
function isLibraryDocumentVersion(value: unknown): value is LibraryDocumentVersion {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const version = value as Partial<LibraryDocumentVersion>;
  return isNonEmptyString(version.id)
    && isNonEmptyString(version.tileDocumentId)
    && typeof version.savedAt === 'number' && Number.isFinite(version.savedAt)
    && typeof version.estimatedBytes === 'number' && Number.isFinite(version.estimatedBytes)
    && typeof version.revisionAtSave === 'number' && Number.isFinite(version.revisionAtSave);
}

/** Optional version history: absent, or an array of well-shaped entries. */
function isOptionalVersions(value: unknown): value is readonly LibraryDocumentVersion[] | undefined {
  return value === undefined || (Array.isArray(value) && value.every(isLibraryDocumentVersion));
}

function isLibraryDocumentSource(value: unknown): value is LibraryDocumentSource {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const source = value as {
    kind?: unknown;
    handle?: unknown;
    tileDocumentId?: unknown;
    reason?: unknown;
  };

  if (source.kind === 'handle') {
    return Boolean(source.handle) && typeof source.handle === 'object';
  }

  if (source.kind === 'snapshot') {
    return isNonEmptyString(source.tileDocumentId);
  }

  if (source.kind === 'placeholder') {
    return source.reason === 'remote-handle' || source.reason === 'remote-pending';
  }

  return false;
}

function isLibraryDocumentRef(value: unknown): value is LibraryDocumentRef {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const ref = value as Partial<LibraryDocumentRef>;
  return isNonEmptyString(ref.id)
    && typeof ref.title === 'string'
    && validDimension(ref.width)
    && validDimension(ref.height)
    && typeof ref.layerCount === 'number'
    && Number.isInteger(ref.layerCount)
    && (ref.thumbnail === null || typeof ref.thumbnail === 'string')
    && typeof ref.addedAt === 'number'
    && Number.isFinite(ref.addedAt)
    && isLibraryDocumentSource(ref.source)
    // Optional IMP7 analytics fields: absent on v1 records, finite when present.
    && isOptionalFiniteNumber(ref.lastOpenedAt)
    && isOptionalFiniteNumber(ref.openCount)
    && isOptionalFiniteNumber(ref.revisionAtAdd)
    && isOptionalFiniteNumber(ref.storageBytes)
    // Optional IMP9 cull fields: rating is an integer 1..5, flag is pick/reject.
    && isOptionalRating(ref.rating)
    && isOptionalFlag(ref.flag)
    // Optional IMP9 version history: an array of well-shaped entries when present.
    && isOptionalVersions(ref.versions);
}

/** Optional cloud-backup bookkeeping: absent, or a well-shaped meta object. */
function isLibraryProjectSyncMeta(value: unknown): value is LibraryProjectSyncMeta | undefined {
  if (value === undefined) {
    return true;
  }

  if (!value || typeof value !== 'object') {
    return false;
  }

  const meta = value as Partial<LibraryProjectSyncMeta>;
  return typeof meta.enabled === 'boolean'
    && (meta.syncedAt === null || (typeof meta.syncedAt === 'number' && Number.isFinite(meta.syncedAt)))
    && (meta.remoteRev === null || (typeof meta.remoteRev === 'number' && Number.isFinite(meta.remoteRev)))
    && (meta.lastError === null || typeof meta.lastError === 'string')
    && (meta.replacedRemoteAt === null
      || (typeof meta.replacedRemoteAt === 'number' && Number.isFinite(meta.replacedRemoteAt)));
}

function isLibraryProject(value: unknown): value is LibraryProject {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const project = value as Partial<LibraryProject>;
  return isNonEmptyString(project.id)
    && typeof project.name === 'string'
    && typeof project.createdAt === 'number'
    && Number.isFinite(project.createdAt)
    && typeof project.updatedAt === 'number'
    && Number.isFinite(project.updatedAt)
    && Array.isArray(project.documents)
    && project.documents.every(isLibraryDocumentRef)
    // Optional IMP7 fields: absent on v1 records, well-typed when present.
    && (project.notes === undefined || typeof project.notes === 'string')
    && (project.colorTag === undefined || (typeof project.colorTag === 'string' && PROJECT_COLOR_TAGS.has(project.colorTag)))
    && isOptionalFiniteNumber(project.lastOpenedAt)
    && isOptionalFiniteNumber(project.openCount)
    && isLibraryProjectSyncMeta(project.sync);
}

function isRecentAsset(value: unknown): value is RecentAsset {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const asset = value as Partial<RecentAsset>;
  return isNonEmptyString(asset.id)
    && typeof asset.updatedAt === 'number'
    && Number.isFinite(asset.updatedAt)
    && (asset.thumbnail === undefined || typeof asset.thumbnail === 'string')
    && (asset.handle === undefined || (Boolean(asset.handle) && typeof asset.handle === 'object'));
}
