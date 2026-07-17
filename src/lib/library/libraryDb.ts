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
  LibraryProject,
  RecentAsset,
} from './types';

const DB_NAME = 'gimpshop-library';
const DB_VERSION = 1;
const PROJECTS_STORE = 'projects';
const RECENT_ASSETS_STORE = 'recentAssets';
const KEY_PATH = 'id';

const LIBRARY_DB_OPEN_TIMEOUT_MS = 8000;

/** Preview data URL cap, mirrored in `types.ts` doc comments. */
export const MAX_LIBRARY_THUMBNAIL_BYTES = 48 * 1024;
/** Per-project serialized-metadata cap (thumbnails included, handles excluded). */
export const MAX_LIBRARY_PROJECT_BYTES = 4 * 1024 * 1024;
/** Residency cap for the recent-asset side-table. */
export const MAX_RECENT_ASSETS = 24;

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
 * them independently (and they are not JSON-serializable).
 */
function projectMetadataBytes(project: LibraryProject): number {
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

function isLibraryDocumentSource(value: unknown): value is LibraryDocumentSource {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const source = value as { kind?: unknown; handle?: unknown; tileDocumentId?: unknown };

  if (source.kind === 'handle') {
    return Boolean(source.handle) && typeof source.handle === 'object';
  }

  if (source.kind === 'snapshot') {
    return isNonEmptyString(source.tileDocumentId);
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
    && isLibraryDocumentSource(ref.source);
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
    && project.documents.every(isLibraryDocumentRef);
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
