/**
 * Sharp grid previews of stored photos, kept so a grid tile inflates a photo's full-size saved
 * composite once rather than on every visit, size change, or scroll back past the session cache.
 *
 * A stored photo's snapshot never changes under its `tileDocumentId` (an edit saves a new one), so a
 * preview keyed by that id stays true until the snapshot is deleted. The snapshot delete removes it
 * and leaves a marker, so a render that finishes after the delete cannot store it again. Entries are
 * local WebP images at most 1024 pixels on the long side. The store keeps the newest entries within
 * {@link MAX_GRID_DERIVATIVE_BYTES} and {@link MAX_GRID_DERIVATIVES}, and it is a cache: a photo save
 * short of space empties it ({@link clearGridDerivatives}) before refusing.
 *
 * Every operation is best effort: a failure reads as "not stored" and the caller renders from the
 * composite as before.
 */

export const PROJECT_GRID_DERIVATIVE_DATABASE = 'gimpshop-library-grid-derivatives';
const STORE = 'derivatives';
const SAVED_AT_INDEX = 'savedAt';
/** The running byte total, kept beside the entries and changed in the same transactions. */
const TOTAL_KEY = '\u0000total';

/** About 150-300 KB each, so the byte cap is usually what limits the store. */
export const MAX_GRID_DERIVATIVES = 2000;
export const MAX_GRID_DERIVATIVE_BYTES = 128 * 1024 * 1024;

export interface StoredGridDerivative {
  /** The long edge the preview was rendered at. */
  readonly edge: number;
  readonly displayUrl: string;
}

interface DerivativeRecord extends StoredGridDerivative {
  readonly tileDocumentId: string;
  readonly savedAt: number;
  readonly bytes: number;
}

interface DeletedMarker {
  readonly tileDocumentId: string;
  readonly savedAt: number;
  readonly deleted: true;
}

interface TotalRecord {
  readonly tileDocumentId: typeof TOTAL_KEY;
  readonly bytes: number;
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

function request<T>(source: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    source.onsuccess = () => resolve(source.result);
    source.onerror = () => reject(source.error ?? new Error('The grid preview store request failed.'));
  });
}

function isDerivativeRecord(value: unknown, tileDocumentId: string): value is DerivativeRecord {
  if (!value || typeof value !== 'object') return false;
  const record = value as Partial<DerivativeRecord>;
  return record.tileDocumentId === tileDocumentId
    && typeof record.edge === 'number' && Number.isFinite(record.edge) && record.edge > 0
    && typeof record.displayUrl === 'string'
    && typeof record.bytes === 'number';
}

function recordBytes(value: unknown): number {
  const bytes = (value as { bytes?: unknown } | undefined)?.bytes;
  return typeof bytes === 'number' && Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
}

/** The stored preview for a snapshot, or null when there is none or the store cannot be read. */
export async function readGridDerivative(tileDocumentId: string): Promise<StoredGridDerivative | null> {
  try {
    const db = await open();
    const value = await request(db.transaction(STORE, 'readonly').objectStore(STORE).get(tileDocumentId));
    if (!isDerivativeRecord(value, tileDocumentId)) return null;
    return { edge: value.edge, displayUrl: value.displayUrl };
  } catch {
    return null;
  }
}

/**
 * Keeps a snapshot's rendered preview, dropping the oldest entries past the caps. Nothing is kept for
 * a snapshot deleted since its render started.
 */
export async function writeGridDerivative(tileDocumentId: string, derivative: StoredGridDerivative): Promise<void> {
  try {
    const db = await open();
    const transaction = db.transaction(STORE, 'readwrite');
    const store = transaction.objectStore(STORE);
    const bytes = derivative.displayUrl.length;
    const [existing, total] = await Promise.all([request(store.get(tileDocumentId)), request(store.get(TOTAL_KEY))]);
    if ((existing as Partial<DeletedMarker> | undefined)?.deleted === true || bytes > MAX_GRID_DERIVATIVE_BYTES) {
      await done(transaction);
      return;
    }
    let totalBytes = recordBytes(total) - recordBytes(existing) + bytes;
    const record: DerivativeRecord = { tileDocumentId, savedAt: Date.now(), bytes, edge: derivative.edge, displayUrl: derivative.displayUrl };
    store.put(record);
    let entries = await request(store.count()) - 1;
    if (entries > MAX_GRID_DERIVATIVES || totalBytes > MAX_GRID_DERIVATIVE_BYTES) {
      const cursor = store.index(SAVED_AT_INDEX).openCursor();
      await new Promise<void>((resolve, reject) => {
        cursor.onerror = () => reject(cursor.error ?? new Error('The grid preview store could not be trimmed.'));
        cursor.onsuccess = () => {
          const current = cursor.result;
          if (!current || (entries <= MAX_GRID_DERIVATIVES && totalBytes <= MAX_GRID_DERIVATIVE_BYTES)) { resolve(); return; }
          const value = current.value as { tileDocumentId: string };
          if (value.tileDocumentId !== tileDocumentId) {
            totalBytes -= recordBytes(value);
            entries -= 1;
            current.delete();
          }
          current.continue();
        };
      });
    }
    store.put({ tileDocumentId: TOTAL_KEY, bytes: Math.max(0, totalBytes) } satisfies TotalRecord);
    await done(transaction);
  } catch {
    // Not kept: the next visit renders from the composite again.
  }
}

/** Removes a deleted snapshot's preview and marks the id so a render still in flight cannot store it. */
export async function deleteGridDerivative(tileDocumentId: string): Promise<void> {
  if (!factory()) return;
  try {
    const db = await open();
    const transaction = db.transaction(STORE, 'readwrite');
    const store = transaction.objectStore(STORE);
    const [existing, total] = await Promise.all([request(store.get(tileDocumentId)), request(store.get(TOTAL_KEY))]);
    store.put({ tileDocumentId, savedAt: Date.now(), deleted: true } satisfies DeletedMarker);
    if (recordBytes(existing) > 0) {
      store.put({ tileDocumentId: TOTAL_KEY, bytes: Math.max(0, recordBytes(total) - recordBytes(existing)) } satisfies TotalRecord);
    }
    await done(transaction);
  } catch {
    // An entry left behind is evicted by age; it is never shown for another snapshot.
  }
}

/**
 * Empties the store to give its space back to photo saves. Returns the bytes it held (0 when it held
 * none or could not be cleared), so a save knows whether checking again can help.
 */
export async function clearGridDerivatives(): Promise<number> {
  if (!factory()) return 0;
  try {
    const db = await open();
    const transaction = db.transaction(STORE, 'readwrite');
    const store = transaction.objectStore(STORE);
    const held = recordBytes(await request(store.get(TOTAL_KEY)));
    if (held > 0) store.clear();
    await done(transaction);
    return held;
  } catch {
    return 0;
  }
}

/** Test seam: forget the open connection. */
export function resetGridDerivativeStoreForTests(): void {
  opening = null;
}
