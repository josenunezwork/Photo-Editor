/**
 * Crash / accidental-close recovery. The working document lives only in RAM, so
 * a tab crash or an errant "Leave site" loses everything. We debounce-autosave a
 * serialized `.gimpshop` archive of the dirty document into IndexedDB (chosen over
 * localStorage because archives are binary and can exceed the ~5MB string quota),
 * and offer to restore it on next load. All IDB access is guarded so the app still
 * works where IndexedDB is unavailable (private mode, tests) — recovery just no-ops.
 */

export interface SessionRecoveryMeta {
  name: string;
  width: number;
  height: number;
  layerCount: number;
  savedAt: number;
}

export interface StoredSession extends SessionRecoveryMeta {
  archive: Uint8Array;
}

const DB_NAME = 'gimpshop-recovery';
const DB_VERSION = 1;
const STORE = 'session';
const KEY = 'current';

function idbAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE);
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open recovery database.'));
  });
}

function runStore<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const request = work(tx.objectStore(STORE));

        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error('Recovery store operation failed.'));
        tx.oncomplete = () => db.close();
        tx.onabort = () => {
          db.close();
          reject(tx.error ?? new Error('Recovery transaction aborted.'));
        };
      }),
  );
}

export async function saveRecoverySession(archive: Uint8Array, meta: SessionRecoveryMeta): Promise<void> {
  if (!idbAvailable()) {
    return;
  }

  const record: StoredSession = { ...meta, archive };

  try {
    await runStore('readwrite', (store) => store.put(record, KEY));
  } catch {
    /* recovery is best-effort; never surface storage errors to the editing flow */
  }
}

export async function loadRecoverySession(): Promise<StoredSession | null> {
  if (!idbAvailable()) {
    return null;
  }

  try {
    const record = await runStore<StoredSession | undefined>('readonly', (store) => store.get(KEY));

    if (!record || !(record.archive instanceof Uint8Array) || record.archive.byteLength === 0) {
      return null;
    }

    return record;
  } catch {
    return null;
  }
}

export async function clearRecoverySession(): Promise<void> {
  if (!idbAvailable()) {
    return;
  }

  try {
    await runStore('readwrite', (store) => store.delete(KEY));
  } catch {
    /* ignore */
  }
}

/** Human summary of a recoverable session, e.g. "Untitled · 1600 × 1000 · 7 layers". */
export function recoverySummary(meta: SessionRecoveryMeta): string {
  const name = meta.name.trim() || 'Untitled';
  const layers = meta.layerCount === 1 ? '1 layer' : meta.layerCount.toString() + ' layers';

  return name + ' · ' + meta.width.toString() + ' × ' + meta.height.toString() + ' · ' + layers;
}

/** Relative age label for a saved session, e.g. "just now", "3 min ago", "2 hr ago". */
export function recoveryAgeLabel(savedAt: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - savedAt) / 1000));

  if (seconds < 45) {
    return 'just now';
  }

  const minutes = Math.round(seconds / 60);

  if (minutes < 60) {
    return minutes <= 1 ? '1 min ago' : minutes.toString() + ' min ago';
  }

  const hours = Math.round(minutes / 60);

  if (hours < 24) {
    return hours <= 1 ? '1 hr ago' : hours.toString() + ' hr ago';
  }

  const days = Math.round(hours / 24);

  return days <= 1 ? '1 day ago' : days.toString() + ' days ago';
}
