/**
 * Sharp grid previews of stored photos, kept so a grid tile inflates a photo's full-size saved
 * composite once rather than on every visit, size change, or scroll back past the session cache.
 *
 * A stored photo's snapshot never changes under its `tileDocumentId` (an edit saves a new one), so a
 * preview keyed by that id stays true until the snapshot is deleted, and the snapshot delete removes
 * it too. Entries are local WebP images at most {@link MAX_RENDERED_GRID_THUMBNAIL_EDGE} pixels on the
 * long side; the store keeps the most recently written {@link MAX_GRID_DERIVATIVES}.
 *
 * Every operation is best effort: a failure reads as "not stored" and the caller renders from the
 * composite as before.
 */

export const PROJECT_GRID_DERIVATIVE_DATABASE = 'gimpshop-library-grid-derivatives';
const STORE = 'derivatives';
const SAVED_AT_INDEX = 'savedAt';

/** About 100-300 KB each at 1024 px, so a few hundred MB at most; a project's snapshots are far larger. */
export const MAX_GRID_DERIVATIVES = 2000;

export interface StoredGridDerivative {
  /** The long edge the preview was rendered at. */
  readonly edge: number;
  readonly displayUrl: string;
  /** The bounded copy for a photo that has no stored thumbnail yet, or null when none fits. */
  readonly durableUrl: string | null;
}

interface DerivativeRecord extends StoredGridDerivative {
  readonly tileDocumentId: string;
  readonly savedAt: number;
}

function factory(): IDBFactory | null {
  return typeof indexedDB === 'undefined' ? null : indexedDB;
}

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  const idb = factory();
  if (!idb) return Promise.reject(new Error('IndexedDB is unavailable.'));
  if (opening) return opening;
  const pending = new Promise<IDBDatabase>((resolve, reject) => {
    const request = idb.open(PROJECT_GRID_DERIVATIVE_DATABASE, 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE, { keyPath: 'tileDocumentId' });
      store.createIndex(SAVED_AT_INDEX, 'savedAt');
    };
    request.onsuccess = () => {
      const db = request.result;
      // Another tab deleting or upgrading the database closes this connection; the next call reopens.
      db.onversionchange = () => { db.close(); if (opening === pending) opening = null; };
      resolve(db);
    };
    request.onerror = () => reject(request.error ?? new Error('The grid preview store could not be opened.'));
    request.onblocked = () => reject(new Error('The grid preview store is blocked.'));
  });
  opening = pending;
  pending.catch(() => { if (opening === pending) opening = null; });
  return pending;
}

function done(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('The grid preview store transaction failed.'));
    transaction.onabort = () => reject(transaction.error ?? new Error('The grid preview store transaction was aborted.'));
  });
}

function isDerivativeRecord(value: unknown, tileDocumentId: string): value is DerivativeRecord {
  if (!value || typeof value !== 'object') return false;
  const record = value as Partial<DerivativeRecord>;
  return record.tileDocumentId === tileDocumentId
    && typeof record.edge === 'number' && Number.isFinite(record.edge) && record.edge > 0
    && typeof record.displayUrl === 'string'
    && (record.durableUrl === null || typeof record.durableUrl === 'string');
}

/** The stored preview for a snapshot, or null when there is none or the store cannot be read. */
export async function readGridDerivative(tileDocumentId: string): Promise<StoredGridDerivative | null> {
  try {
    const db = await open();
    const transaction = db.transaction(STORE, 'readonly');
    const value = await new Promise<unknown>((resolve, reject) => {
      const request = transaction.objectStore(STORE).get(tileDocumentId);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('The grid preview could not be read.'));
    });
    if (!isDerivativeRecord(value, tileDocumentId)) return null;
    return { edge: value.edge, displayUrl: value.displayUrl, durableUrl: value.durableUrl };
  } catch {
    return null;
  }
}

/** Keeps a snapshot's rendered preview, dropping the oldest entries past {@link MAX_GRID_DERIVATIVES}. */
export async function writeGridDerivative(tileDocumentId: string, derivative: StoredGridDerivative): Promise<void> {
  try {
    const db = await open();
    const transaction = db.transaction(STORE, 'readwrite');
    const store = transaction.objectStore(STORE);
    const record: DerivativeRecord = { tileDocumentId, savedAt: Date.now(), ...derivative };
    store.put(record);
    const count = store.count();
    count.onsuccess = () => {
      let excess = count.result - MAX_GRID_DERIVATIVES;
      if (excess <= 0) return;
      const cursor = store.index(SAVED_AT_INDEX).openCursor();
      cursor.onsuccess = () => {
        const current = cursor.result;
        if (!current || excess <= 0) return;
        if ((current.value as DerivativeRecord).tileDocumentId !== tileDocumentId) {
          current.delete();
          excess -= 1;
        }
        current.continue();
      };
    };
    await done(transaction);
  } catch {
    // Not kept: the next visit renders from the composite again.
  }
}

/** Removes a deleted snapshot's preview. */
export async function deleteGridDerivative(tileDocumentId: string): Promise<void> {
  if (!factory()) return;
  try {
    const db = await open();
    const transaction = db.transaction(STORE, 'readwrite');
    transaction.objectStore(STORE).delete(tileDocumentId);
    await done(transaction);
  } catch {
    // An entry left behind is evicted by age; it is never shown for another snapshot.
  }
}

/** Test seam: forget the open connection. */
export function resetGridDerivativeStoreForTests(): void {
  opening = null;
}
