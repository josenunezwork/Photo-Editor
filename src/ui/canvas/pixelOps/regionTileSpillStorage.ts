/**
 * Ephemeral on-device spill storage for region-tile undo history.
 *
 * Old raster and mask tile diffs spill out of JS heap memory into the Origin
 * Private File System (OPFS), written by a worker, or into IndexedDB when that
 * worker cannot do it. Nothing leaves the device.
 *
 * Never write these files with `createWritable`: in Chrome one such write that
 * fills the disk throws out everything the site has stored, Projects and
 * recovery included, lasting storage granted or not. The worker's handle and
 * IndexedDB only say that the disk is full.
 * A record is removed when its history command is disposed, when its page is
 * discarded (pagehide), or by a later session's sweep once its owner's lock is
 * free (a crash or an interrupted pagehide).
 */

const SPILL_NAMESPACE = 'gimpshop-undo-spill';
const SPILL_IDB_STORE = 'spills';
const SPILL_OPEN_TIMEOUT_MS = 4_000;
/** A worker that has not started by then never will: its file did not arrive. Nothing is written yet, so no file is held. */
const FILE_WORKER_START_TIMEOUT_MS = 4_000;

import { isQuotaExceededError } from '@/lib/platform/errorLog';
import {
  REGION_TILE_SPILL_SESSION_LOCK,
  regionTileSpillOwner,
  type RegionTileSpillLockManager,
  type RegionTileSpillResult,
} from './regionTileSpillStore';
import type { SpillFileAnswer, SpillFileRequest } from './regionTileSpillFile.worker';

interface OpfsFileHandleLike {
  getFile: () => Promise<File>;
}

interface OpfsDirectoryHandleLike {
  getDirectoryHandle: (name: string, options?: { create?: boolean }) => Promise<OpfsDirectoryHandleLike>;
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<OpfsFileHandleLike>;
  removeEntry: (name: string) => Promise<void>;
  keys?: () => AsyncIterable<string>;
}

let cachedOpfsDirPromise: Promise<OpfsDirectoryHandleLike | null> | null = null;
let opfsDisabledForSession = false;

function hasOpfsCandidate(): boolean {
  if (opfsDisabledForSession) {
    return false;
  }
  const storage = (globalThis.navigator as { storage?: { getDirectory?: unknown } } | undefined)?.storage;
  return typeof storage?.getDirectory === 'function';
}

function hasIndexedDbCandidate(): boolean {
  return typeof globalThis.indexedDB !== 'undefined' && globalThis.indexedDB !== null;
}

/** Synchronous capability check used by history planning to decide whether commands can spill. */
export function isRegionTileSpillAvailable(): boolean {
  return (hasOpfsCandidate() && typeof Worker !== 'undefined' && !fileWorkerRefused) || hasIndexedDbCandidate();
}

async function resolveOpfsDirectory(): Promise<OpfsDirectoryHandleLike | null> {
  if (!hasOpfsCandidate()) {
    return null;
  }
  if (!cachedOpfsDirPromise) {
    cachedOpfsDirPromise = (async () => {
      try {
        const storage = (globalThis.navigator as unknown as {
          storage: { getDirectory: () => Promise<OpfsDirectoryHandleLike> };
        }).storage;
        const root = await storage.getDirectory();
        return await root.getDirectoryHandle(SPILL_NAMESPACE, { create: true });
      } catch (error) {
        if (isQuotaExceededError(error)) {
          cachedOpfsDirPromise = null;
          throw error;
        }
        opfsDisabledForSession = true;
        return null;
      }
    })();
  }
  return cachedOpfsDirPromise;
}

let fileWorker: Worker | null = null;
let fileWorkerRefused = false;
let nextFileRequest = 0;
let fileWorkerStart: ReturnType<typeof setTimeout> | undefined;
const fileRequests = new Map<number, { resolve: (bytes: Uint8Array | null) => void; reject: (error: unknown) => void }>();

/** No worker, or one that cannot do it: new records go to IndexedDB for the rest of the session. Files written before stay readable. */
function refuseFileWorker(error: unknown): void {
  fileWorkerRefused = true;
  clearTimeout(fileWorkerStart);
  fileWorker?.terminate();
  fileWorker = null;
  for (const request of fileRequests.values()) request.reject(error);
  fileRequests.clear();
}

/** Writes `bytes`, or reads the record when there are none. The bytes are copied, so the caller keeps its own. */
function askFileWorker(spillId: string, bytes: Uint8Array | null): Promise<Uint8Array | null> {
  if (fileWorkerRefused || typeof Worker === 'undefined') return Promise.reject(new Error('Undo files have no worker here.'));
  if (!fileWorker) {
    try { fileWorker = new Worker(new URL('./regionTileSpillFile.worker.ts', import.meta.url), { type: 'module' }); }
    catch (error) { refuseFileWorker(error); return Promise.reject(error instanceof Error ? error : new Error(String(error))); }
    fileWorker.onerror = () => { refuseFileWorker(new Error('The worker for Undo files stopped.')); };
    fileWorkerStart = setTimeout(() => { refuseFileWorker(new Error('The worker for Undo files did not start.')); }, FILE_WORKER_START_TIMEOUT_MS);
    fileWorker.onmessage = ({ data }: MessageEvent<SpillFileAnswer>) => {
      clearTimeout(fileWorkerStart);
      const request = fileRequests.get(data.id);
      fileRequests.delete(data.id);
      if (data.error) request?.reject(new DOMException(data.error.message, data.error.name));
      else request?.resolve(data.bytes ?? null);
    };
  }
  const id = nextFileRequest += 1;
  return new Promise((resolve, reject) => {
    fileRequests.set(id, { resolve, reject });
    try { fileWorker!.postMessage({ id, directory: SPILL_NAMESPACE, name: `${spillId}.bin`, bytes: bytes as Uint8Array<ArrayBuffer> | null } satisfies SpillFileRequest); }
    catch (error) { fileRequests.delete(id); reject(error instanceof Error ? error : new Error(String(error))); }
  });
}

function openSpillIdb(): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    if (!hasIndexedDbCandidate()) {
      reject(new Error('IndexedDB is unavailable for undo tile spilling.'));
      return;
    }

    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error('Timed out opening IndexedDB undo spill store.'));
      }
    }, SPILL_OPEN_TIMEOUT_MS);

    let request: IDBOpenDBRequest;
    try {
      request = globalThis.indexedDB.open(SPILL_NAMESPACE, 1);
    } catch (error) {
      clearTimeout(timer);
      reject(error instanceof Error ? error : new Error(String(error)));
      return;
    }

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SPILL_IDB_STORE)) {
        db.createObjectStore(SPILL_IDB_STORE);
      }
    };
    request.onsuccess = () => {
      if (settled) {
        request.result.close();
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve(request.result);
    };
    request.onerror = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(request.error ?? new Error('Failed to open IndexedDB undo spill store.'));
    };
    request.onblocked = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error('IndexedDB undo spill store open was blocked.'));
    };
  });
}

async function writeIdbSpill(spillId: string, payload: Uint8Array): Promise<void> {
  const db = await openSpillIdb();
  await new Promise<void>((resolve, reject) => {
    try {
      const tx = db.transaction(SPILL_IDB_STORE, 'readwrite');
      const request = tx.objectStore(SPILL_IDB_STORE).put(payload, spillId);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error ?? new Error('Undo spill transaction aborted.'));
      };
      tx.onerror = (event) => {
        reject(tx.error ?? (event.target === request ? request.error : null) ?? new Error('Undo spill write failed.'));
      };
    } catch (error) {
      db.close();
      reject(error);
    }
  });
}

async function readIdbSpill(spillId: string): Promise<Uint8Array | null> {
  const db = await openSpillIdb();
  return new Promise<Uint8Array | null>((resolve, reject) => {
    try {
      const tx = db.transaction(SPILL_IDB_STORE, 'readonly');
      const req = tx.objectStore(SPILL_IDB_STORE).get(spillId);
      let value: unknown = null;
      req.onsuccess = () => {
        value = req.result;
      };
      tx.oncomplete = () => {
        db.close();
        if (value instanceof Uint8Array) {
          resolve(
            value.byteOffset === 0 && value.byteLength === value.buffer.byteLength
              ? value
              : new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength)),
          );
        } else if (value instanceof ArrayBuffer) {
          resolve(new Uint8Array(value));
        } else if (ArrayBuffer.isView(value)) {
          resolve(
            value.byteOffset === 0 && value.byteLength === value.buffer.byteLength
              ? new Uint8Array(value.buffer)
              : new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength)),
          );
        } else {
          resolve(null);
        }
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error ?? new Error('Undo spill read aborted.'));
      };
      tx.onerror = () => {
        reject(tx.error ?? new Error('Undo spill read failed.'));
      };
    } catch (error) {
      db.close();
      reject(error);
    }
  });
}

async function deleteIdbSpill(spillId: string): Promise<void> {
  const db = await openSpillIdb();
  await new Promise<void>((resolve, reject) => {
    try {
      const tx = db.transaction(SPILL_IDB_STORE, 'readwrite');
      tx.objectStore(SPILL_IDB_STORE).delete(spillId);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error ?? new Error('Undo spill delete aborted.'));
      };
      tx.onerror = () => {
        reject(tx.error ?? new Error('Undo spill delete failed.'));
      };
    } catch (error) {
      db.close();
      reject(error);
    }
  });
}

const backendBySpillId = new Map<string, 'opfs' | 'idb'>();
let pagehideCleanupAttached = false;

/** A discarded page can never Undo again; a page kept for back/forward (persisted) still can. */
function attachPagehideCleanup(): void {
  if (pagehideCleanupAttached) return;
  pagehideCleanupAttached = true;
  globalThis.window?.addEventListener('pagehide', (event: PageTransitionEvent) => {
    if (event.persisted) return;
    for (const spillId of [...backendBySpillId.keys()]) void deleteRegionTileSpillRecord(spillId);
  });
}

async function spillIdbExists(): Promise<boolean> {
  const factory = globalThis.indexedDB as IDBFactory & { databases?: () => Promise<Array<{ name?: string }>> };
  if (typeof factory.databases !== 'function') return false;
  return (await factory.databases()).some(database => database.name === SPILL_NAMESPACE);
}

async function listIdbSpillKeys(): Promise<string[]> {
  const db = await openSpillIdb();
  return new Promise<string[]>((resolve, reject) => {
    try {
      const request = db.transaction(SPILL_IDB_STORE, 'readonly').objectStore(SPILL_IDB_STORE).getAllKeys();
      request.onsuccess = () => { db.close(); resolve(request.result.filter((key): key is string => typeof key === 'string')); };
      request.onerror = () => { db.close(); reject(request.error ?? new Error('Undo spill listing failed.')); };
    } catch (error) {
      db.close();
      reject(error);
    }
  });
}

/**
 * Removes records left by windows that are gone. A record goes only when its
 * name carries an owner, that owner is not this session, and that owner's lock
 * can be taken right now; every other record (a live window's, an older build's,
 * anything unreadable) stays. Returns the number of records removed.
 */
export async function sweepOrphanedRegionTileSpills(ownOwner: string, locks: RegionTileSpillLockManager): Promise<number> {
  const removalsByOwner = new Map<string, Array<() => Promise<void>>>();
  const collect = (spillId: string, remove: () => Promise<void>) => {
    const owner = regionTileSpillOwner(spillId);
    if (owner === null || owner === ownOwner) return;
    removalsByOwner.set(owner, [...(removalsByOwner.get(owner) ?? []), remove]);
  };

  const opfsDir = hasOpfsCandidate() ? await resolveOpfsDirectory().catch(() => null) : null;
  if (opfsDir && typeof opfsDir.keys === 'function') {
    try {
      for await (const name of opfsDir.keys()) {
        if (name.endsWith('.bin')) collect(name.slice(0, -4), () => opfsDir.removeEntry(name));
      }
    } catch { /* A partial listing only means fewer leftovers go this time. */ }
  }
  if (hasIndexedDbCandidate()) {
    try {
      if (await spillIdbExists()) {
        for (const key of await listIdbSpillKeys()) collect(key, () => deleteIdbSpill(key));
      }
    } catch { /* As above. */ }
  }

  let removed = 0;
  for (const [owner, removals] of removalsByOwner) {
    try {
      await locks.request(REGION_TILE_SPILL_SESSION_LOCK + owner, { ifAvailable: true, mode: 'exclusive' }, async (lock) => {
        if (lock === null || lock === undefined) return;
        for (const remove of removals) {
          try { await remove(); removed += 1; } catch { /* Left for a later sweep. */ }
        }
      });
    } catch { /* No answer from the lock manager: keep that owner's records. */ }
  }
  return removed;
}

export async function writeRegionTileSpillRecord(
  spillId: string,
  payload: Uint8Array,
): Promise<RegionTileSpillResult> {
  let quota = false;
  const opfsDir = await resolveOpfsDirectory().catch((error: unknown) => {
    quota = isQuotaExceededError(error);
    return null;
  });
  const isRewrite = backendBySpillId.has(spillId);
  // A record written before is replaced in IndexedDB: the old file stays until the new record is whole.
  if (opfsDir && !isRewrite) {
    try {
      await askFileWorker(spillId, payload);
      backendBySpillId.set(spillId, 'opfs');
      attachPagehideCleanup();
      return 'opfs';
    } catch (error) {
      await opfsDir.removeEntry(`${spillId}.bin`).catch(() => undefined);
      // The disk is full: another copy of the same bytes has no more room.
      if (isQuotaExceededError(error)) return 'quota';
    }
  }

  if (hasIndexedDbCandidate()) {
    try {
      await writeIdbSpill(spillId, payload);
      if (backendBySpillId.get(spillId) === 'opfs') await opfsDir?.removeEntry(`${spillId}.bin`).catch(() => undefined);
      backendBySpillId.set(spillId, 'idb');
      attachPagehideCleanup();
      return 'idb';
    } catch (error) {
      // Chrome says DataError when a large record finds no room on the disk.
      quota ||= isQuotaExceededError(error) || (error instanceof DOMException && error.name === 'DataError');
    }
  }

  return quota ? 'quota' : 'unavailable';
}

export async function readRegionTileSpillRecord(spillId: string): Promise<Uint8Array | null> {
  const preferred = backendBySpillId.get(spillId);

  if (preferred === 'opfs' || preferred === undefined) {
    const opfsDir = await resolveOpfsDirectory().catch(() => null);
    if (opfsDir) {
      const bytes = await askFileWorker(spillId, null).catch(() => null);
      if (bytes) return bytes;
      try {
        const fileHandle = await opfsDir.getFileHandle(`${spillId}.bin`, { create: false });
        const file = await fileHandle.getFile();
        return new Uint8Array(await file.arrayBuffer());
      } catch {
        if (preferred === 'opfs') {
          return null;
        }
      }
    }
  }

  if (preferred === 'idb' || preferred === undefined) {
    if (hasIndexedDbCandidate()) {
      try {
        return await readIdbSpill(spillId);
      } catch {
        return null;
      }
    }
  }

  return null;
}

export async function deleteRegionTileSpillRecord(spillId: string): Promise<void> {
  const backend = backendBySpillId.get(spillId);
  backendBySpillId.delete(spillId);

  if (backend === 'opfs' || backend === undefined) {
    const opfsDir = await resolveOpfsDirectory().catch(() => null);
    if (opfsDir) {
      try {
        await opfsDir.removeEntry(`${spillId}.bin`);
      } catch {
        // Entry may already have been absent or cleaned up.
      }
    }
  }

  if (backend === 'idb' || backend === undefined) {
    if (hasIndexedDbCandidate()) {
      try {
        await deleteIdbSpill(spillId);
      } catch {
        // Best-effort cleanup on retirement.
      }
    }
  }
}

/** Resets cached OPFS state between isolated unit test runs. */
export function resetRegionTileSpillStoreForTests(): void {
  cachedOpfsDirPromise = null;
  opfsDisabledForSession = false;
  backendBySpillId.clear();
  pagehideCleanupAttached = false;
  refuseFileWorker(new Error('Reset.'));
  fileWorkerRefused = false;
}
