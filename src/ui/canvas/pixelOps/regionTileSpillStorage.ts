/**
 * Ephemeral on-device spill storage for region-tile undo history.
 *
 * Old raster and mask tile diffs spill out of JS heap memory into the Origin
 * Private File System (OPFS) when available, falling back to IndexedDB when
 * OPFS synchronous/writable handles are unavailable. Nothing leaves the device,
 * and every spilled record is removed when its history command is disposed.
 */

const SPILL_NAMESPACE = 'gimpshop-undo-spill';
const SPILL_IDB_STORE = 'spills';
const SPILL_OPEN_TIMEOUT_MS = 4_000;

import { isQuotaExceededError } from '@/lib/platform/errorLog';
import type { RegionTileSpillResult } from './regionTileSpillStore';

interface OpfsWritableLike {
  write: (data: Uint8Array) => Promise<void>;
  close: () => Promise<void>;
  abort?: () => Promise<void>;
}

interface OpfsFileHandleLike {
  createWritable?: () => Promise<OpfsWritableLike>;
  getFile: () => Promise<File>;
}

interface OpfsDirectoryHandleLike {
  getDirectoryHandle: (name: string, options?: { create?: boolean }) => Promise<OpfsDirectoryHandleLike>;
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<OpfsFileHandleLike>;
  removeEntry: (name: string) => Promise<void>;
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
  return hasOpfsCandidate() || hasIndexedDbCandidate();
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

export async function writeRegionTileSpillRecord(
  spillId: string,
  payload: Uint8Array,
): Promise<RegionTileSpillResult> {
  let quota = false;
  const opfsDir = await resolveOpfsDirectory().catch((error: unknown) => {
    quota = isQuotaExceededError(error);
    return null;
  });
  if (opfsDir) {
    const name = `${spillId}.bin`;
    let writable: OpfsWritableLike | undefined;
    try {
      const fileHandle = await opfsDir.getFileHandle(name, { create: true });
      if (!fileHandle.createWritable) throw new Error('Undo spill writing is unavailable.');
      writable = await fileHandle.createWritable();
      await writable.write(payload);
      await writable.close();
      backendBySpillId.set(spillId, 'opfs');
      return 'opfs';
    } catch (error) {
      try { await writable?.abort?.(); } catch { /* The browser may already have aborted the writer. */ }
      if (backendBySpillId.get(spillId) !== 'opfs') await opfsDir.removeEntry(name).catch(() => undefined);
      quota = isQuotaExceededError(error);
      if (!quota) {
        opfsDisabledForSession = true;
        cachedOpfsDirPromise = null;
      }
    }
  }

  if (hasIndexedDbCandidate()) {
    try {
      await writeIdbSpill(spillId, payload);
      backendBySpillId.set(spillId, 'idb');
      return 'idb';
    } catch (error) {
      quota ||= isQuotaExceededError(error);
    }
  }

  return quota ? 'quota' : 'unavailable';
}

export async function readRegionTileSpillRecord(spillId: string): Promise<Uint8Array | null> {
  const preferred = backendBySpillId.get(spillId);

  if (preferred === 'opfs' || preferred === undefined) {
    const opfsDir = await resolveOpfsDirectory().catch(() => null);
    if (opfsDir) {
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
}
