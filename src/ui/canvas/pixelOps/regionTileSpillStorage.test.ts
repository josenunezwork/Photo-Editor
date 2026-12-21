import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
  createRegionTileSpillId,
  readRegionTileSpillRecord,
  REGION_TILE_SPILL_SESSION_LOCK,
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

  await writeRegionTileSpillRecord(createRegionTileSpillId(), new Uint8Array([1]));
  await regionTileSpillSweepForTests();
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

it('a freshly loaded page takes its lock and names its first record with its owner', async () => {
  vi.resetModules();
  vi.stubGlobal('navigator', { storage: memoryOpfs().storage, locks: realLocks });
  const fresh = await import('./regionTileSpillStore');
  const owner = fresh.regionTileSpillOwner(fresh.createRegionTileSpillId());
  expect(owner).toMatch(/^o-/);
  const probe = await realLocks.request(REGION_TILE_SPILL_SESSION_LOCK + owner, { ifAvailable: true }, (lock) => lock);
  expect(probe).toBeNull();
});
