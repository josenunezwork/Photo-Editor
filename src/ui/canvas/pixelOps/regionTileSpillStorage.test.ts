import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
  createRegionTileSpillId,
  readRegionTileSpillRecord,
  REGION_TILE_SPILL_SESSION_LOCK,
  regionTileSpillOwnerReadyForTests,
  regionTileSpillSweepForTests,
  resetRegionTileSpillStoreForTests,
  writeRegionTileSpillRecord,
} from './regionTileSpillStore';

// Node ships the Web Locks API; another window is modelled by holding a lock from this test.
const realLocks = globalThis.navigator.locks;
const releases: Array<() => void> = [];

function holdLockAsAnotherWindow(owner: string): Promise<void> {
  return new Promise<void>((granted) => {
    void realLocks.request(REGION_TILE_SPILL_SESSION_LOCK + owner, { mode: 'exclusive' }, () => {
      granted();
      return new Promise<void>((release) => { releases.push(release); });
    });
  });
}

function memoryOpfs() {
  const files = new Map<string, Uint8Array>();
  const directory = {
    getDirectoryHandle: async () => directory,
    getFileHandle: async (name: string, options?: { create?: boolean }) => {
      if (!options?.create && !files.has(name)) throw new Error(`Missing ${name}`);
      let pending = new Uint8Array(0);
      return {
        createWritable: async () => ({
          write: async (data: Uint8Array) => { pending = data.slice(); },
          close: async () => { files.set(name, pending); },
        }),
        getFile: async () => ({
          arrayBuffer: async () => files.get(name)!.slice().buffer,
        }) as unknown as File,
      };
    },
    removeEntry: async (name: string) => { files.delete(name); },
    keys: async function* () { yield* [...files.keys()]; },
  };
  return { files, storage: { getDirectory: async () => directory } };
}

function idbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
}

async function openDb(factory: IDBFactory, name: string, store: string): Promise<IDBDatabase> {
  const request = factory.open(name, 1);
  request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(store)) request.result.createObjectStore(store); };
  return idbRequest(request);
}

async function seed(factory: IDBFactory, name: string, store: string, entries: Record<string, unknown>): Promise<void> {
  const db = await openDb(factory, name, store);
  const tx = db.transaction(store, 'readwrite');
  for (const [key, value] of Object.entries(entries)) tx.objectStore(store).put(value, key);
  await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); });
  db.close();
}

async function keysOf(factory: IDBFactory, name: string, store: string): Promise<string[]> {
  const db = await openDb(factory, name, store);
  const keys = await idbRequest(db.transaction(store).objectStore(store).getAllKeys());
  db.close();
  return (keys as string[]).sort();
}

let pagehide: ((event: { persisted: boolean }) => void) | null = null;

beforeEach(() => {
  resetRegionTileSpillStoreForTests();
  pagehide = null;
  vi.stubGlobal('window', { addEventListener: (type: string, listener: typeof pagehide) => { if (type === 'pagehide') pagehide = listener; } });
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
});

afterEach(() => {
  resetRegionTileSpillStoreForTests();
  vi.unstubAllGlobals();
  for (const release of releases.splice(0)) release();
});

const DEAD = 'o-mabc123-dead01';
const LIVE = 'o-mabc456-live01';
const LEGACY = 'mabc789-old001';

it('sweeps only a crashed window\'s records: a live window (restoring a crash) keeps its undo data and recovery storage is never touched', async () => {
  const opfs = memoryOpfs();
  const idb = new IDBFactory();
  vi.stubGlobal('navigator', { storage: opfs.storage, locks: realLocks });
  vi.stubGlobal('indexedDB', idb);

  // The second window is open and is itself restoring a crashed session: its spill lock is held.
  await holdLockAsAnotherWindow(LIVE);
  for (const name of [`spill-${DEAD}-1.bin`, `spill-${DEAD}-2.bin`, `spill-${LIVE}-1.bin`, `spill-${LEGACY}-1.bin`, 'notes.bin', 'spill-o-x.bin']) {
    opfs.files.set(name, new Uint8Array([7]));
  }
  await seed(idb, 'gimpshop-undo-spill', 'spills', {
    [`spill-${DEAD}-3`]: new Uint8Array([1]),
    [`spill-${LIVE}-2`]: new Uint8Array([2]),
    [`spill-${LEGACY}-2`]: new Uint8Array([3]),
  });
  await seed(idb, 'gimpshop-recovery', 'sessions', { [`spill-${DEAD}-1`]: { tabId: 'crashed' } });

  await regionTileSpillOwnerReadyForTests();
  const ownId = createRegionTileSpillId();
  expect(ownId).toMatch(/^spill-o-[0-9a-z]+-[0-9a-z]+-1$/);
  await expect(writeRegionTileSpillRecord(ownId, new Uint8Array([9, 9]))).resolves.toBe('opfs');
  await expect(regionTileSpillSweepForTests()).resolves.toBe(3);

  expect([...opfs.files.keys()].sort()).toEqual(
    [`${ownId}.bin`, 'notes.bin', 'spill-o-x.bin', `spill-${LEGACY}-1.bin`, `spill-${LIVE}-1.bin`].sort(),
  );
  expect(await keysOf(idb, 'gimpshop-undo-spill', 'spills')).toEqual([`spill-${LEGACY}-2`, `spill-${LIVE}-2`].sort());
  expect(await keysOf(idb, 'gimpshop-recovery', 'sessions')).toEqual([`spill-${DEAD}-1`]);
  await expect(readRegionTileSpillRecord(ownId)).resolves.toEqual(new Uint8Array([9, 9]));
});

it('reads a record in the shape main writes today and never sweeps it', async () => {
  const opfs = memoryOpfs();
  vi.stubGlobal('navigator', { storage: opfs.storage, locks: realLocks });
  vi.stubGlobal('indexedDB', undefined);
  const oldId = `spill-${LEGACY}-a`;
  opfs.files.set(`${oldId}.bin`, new Uint8Array([4, 5, 6]));

  await regionTileSpillOwnerReadyForTests();
  await writeRegionTileSpillRecord(createRegionTileSpillId(), new Uint8Array([1]));
  await expect(regionTileSpillSweepForTests()).resolves.toBe(0);
  await expect(readRegionTileSpillRecord(oldId)).resolves.toEqual(new Uint8Array([4, 5, 6]));
});

it('without a lock manager ids keep the older name and nothing is swept', async () => {
  const opfs = memoryOpfs();
  vi.stubGlobal('navigator', { storage: opfs.storage });
  vi.stubGlobal('indexedDB', undefined);
  opfs.files.set(`spill-${DEAD}-1.bin`, new Uint8Array([1]));

  const id = createRegionTileSpillId();
  expect(id).not.toMatch(/^spill-o-/);
  await writeRegionTileSpillRecord(id, new Uint8Array([2]));
  await expect(regionTileSpillSweepForTests()).resolves.toBe(0);
  expect(opfs.files.has(`spill-${DEAD}-1.bin`)).toBe(true);
});

it('a discarded page removes its own records; a page kept for back/forward keeps them', async () => {
  const opfs = memoryOpfs();
  const idb = new IDBFactory();
  vi.stubGlobal('navigator', { storage: opfs.storage, locks: realLocks });
  vi.stubGlobal('indexedDB', idb);
  await holdLockAsAnotherWindow(LIVE);
  opfs.files.set(`spill-${LIVE}-1.bin`, new Uint8Array([1]));

  const first = createRegionTileSpillId();
  await writeRegionTileSpillRecord(first, new Uint8Array([1]));
  expect(pagehide).not.toBeNull();

  pagehide!({ persisted: true });
  await vi.waitFor(() => expect(opfs.files.has(`${first}.bin`)).toBe(true));
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(opfs.files.has(`${first}.bin`)).toBe(true);

  const second = createRegionTileSpillId();
  await expect(writeRegionTileSpillRecord(second, new Uint8Array([2]))).resolves.toBe('opfs');
  pagehide!({ persisted: false });
  await vi.waitFor(() => expect(opfs.files.has(`${first}.bin`) || opfs.files.has(`${second}.bin`)).toBe(false));
  expect(opfs.files.has(`spill-${LIVE}-1.bin`)).toBe(true);
});

it('a discarded page removes its IndexedDB records too', async () => {
  const idb = new IDBFactory();
  vi.stubGlobal('navigator', { locks: realLocks });
  vi.stubGlobal('indexedDB', idb);
  await seed(idb, 'gimpshop-undo-spill', 'spills', { [`spill-${LEGACY}-1`]: new Uint8Array([3]) });

  const id = createRegionTileSpillId();
  await expect(writeRegionTileSpillRecord(id, new Uint8Array([1]))).resolves.toBe('idb');
  pagehide!({ persisted: false });
  await vi.waitFor(async () => expect(await keysOf(idb, 'gimpshop-undo-spill', 'spills')).toEqual([`spill-${LEGACY}-1`]));
});

it('a freshly loaded page takes its lock and names records with its owner only once the lock is granted', async () => {
  vi.resetModules();
  vi.stubGlobal('navigator', { storage: memoryOpfs().storage, locks: realLocks });
  const fresh = await import('./regionTileSpillStore');
  fresh.createRegionTileSpillId();
  await fresh.regionTileSpillOwnerReadyForTests();
  const owner = fresh.regionTileSpillOwner(fresh.createRegionTileSpillId());
  expect(owner).toMatch(/^o-/);
  const probe = await realLocks.request(REGION_TILE_SPILL_SESSION_LOCK + owner, { ifAvailable: true }, (lock) => lock);
  expect(probe).toBeNull();
});

// A lock manager whose grants and refusals the test controls (from the review-1 repro).
function controllableLocks() {
  const held = new Set<string>();
  const pending: Array<() => void> = [];
  let rejectNext = false;
  const locks = {
    request(name: string, options: { ifAvailable?: boolean; mode?: 'exclusive' }, callback: (lock: unknown) => unknown): Promise<unknown> {
      if (options.ifAvailable) {
        if (held.has(name)) return Promise.resolve(callback(null));
        held.add(name);
        return Promise.resolve().then(() => callback({ name })).finally(() => { held.delete(name); });
      }
      if (rejectNext) {
        rejectNext = false;
        return Promise.reject(new DOMException('Lock request refused.', 'SecurityError'));
      }
      return new Promise((resolve, reject) => {
        pending.push(() => {
          held.add(name);
          Promise.resolve().then(() => callback({ name })).then(resolve, reject).finally(() => { held.delete(name); });
        });
      });
    },
  };
  return { locks, rejectNext: () => { rejectNext = true; }, grantAll: () => { for (const grant of pending.splice(0)) grant(); } };
}

it.each(['refused', 'not yet granted'] as const)('a live window whose lock was %s keeps its records through a sibling\'s sweep', async (lockState) => {
  vi.resetModules();
  const lm = controllableLocks();
  if (lockState === 'refused') lm.rejectNext();
  vi.stubGlobal('navigator', { storage: memoryOpfs().storage, locks: lm.locks });
  vi.stubGlobal('indexedDB', new IDBFactory());
  const store = await import('./regionTileSpillStore');
  const storage = await import('./regionTileSpillStorage');

  const liveId = store.createRegionTileSpillId();
  await expect(store.writeRegionTileSpillRecord(liveId, new Uint8Array([42, 43]))).resolves.toBe('opfs');
  await storage.sweepOrphanedRegionTileSpills('o-sibling-win002', lm.locks);
  lm.grantAll();
  await expect(store.readRegionTileSpillRecord(liveId)).resolves.toEqual(new Uint8Array([42, 43]));
});

/** A worker over the same files as `memoryOpfs`; `answer` decides what it does with a write. */
function stubFileWorker(files: Map<string, Uint8Array>, answer: 'works' | 'stops' | 'disk full') {
  const writes: string[] = [];
  vi.stubGlobal('Worker', class {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onerror: (() => void) | null = null;
    terminate() {}
    postMessage({ id, name, bytes }: { id: number; name: string; bytes: Uint8Array | null }) {
      queueMicrotask(() => {
        if (answer === 'stops') { this.onerror?.(); return; }
        if (bytes && answer === 'disk full') { files.set(name, bytes.slice(0, 1)); this.onmessage?.({ data: { id, error: { name: 'QuotaExceededError', message: 'full' } } }); return; }
        if (bytes) { writes.push(name); files.set(name, bytes.slice()); }
        this.onmessage?.({ data: { id, ...(bytes ? {} : { bytes: files.get(name) }) } });
      });
    }
  });
  return writes;
}

it('writes and reads Undo pixels through the worker, and the page\'s own way still holds them when the worker stops', async () => {
  const opfs = memoryOpfs();
  vi.stubGlobal('navigator', { storage: opfs.storage });
  const writes = stubFileWorker(opfs.files, 'works');
  await expect(writeRegionTileSpillRecord('fast', new Uint8Array([1, 2, 3]))).resolves.toBe('opfs');
  expect(writes).toEqual(['fast.bin']);
  await expect(readRegionTileSpillRecord('fast')).resolves.toEqual(new Uint8Array([1, 2, 3]));

  resetRegionTileSpillStoreForTests();
  stubFileWorker(opfs.files, 'stops');
  await expect(writeRegionTileSpillRecord('slow', new Uint8Array([4, 5]))).resolves.toBe('opfs');
  await expect(readRegionTileSpillRecord('slow')).resolves.toEqual(new Uint8Array([4, 5]));
  await expect(readRegionTileSpillRecord('fast')).resolves.toEqual(new Uint8Array([1, 2, 3]));
});

it('a full disk in the worker leaves no half-written Undo file and says that the disk is full', async () => {
  const opfs = memoryOpfs();
  vi.stubGlobal('navigator', { storage: opfs.storage });
  vi.stubGlobal('indexedDB', undefined);
  stubFileWorker(opfs.files, 'disk full');
  await expect(writeRegionTileSpillRecord('big', new Uint8Array([1, 2, 3]))).resolves.toBe('quota');
  expect(opfs.files.size).toBe(0);
});
