import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it, vi } from 'vitest';
import { RESOURCE_PAGE_STRIP_BYTES, writeDocumentResourcePage } from './documentResourcePage';

afterEach(() => vi.unstubAllGlobals());

it('stores and restores exact History tiles with at most one bounded strip per readback', async () => {
  const idb = new IDBFactory();
  vi.stubGlobal('indexedDB', idb);
  vi.stubGlobal('window', { addEventListener: vi.fn() });
  const source = { width: 2048, height: 600, storage: 'rgba16f-float32' as const };
  let peak = 0;
  const page = await writeDocumentResourcePage(source, null, (_kind, rect) => {
    const data = new Float32Array(rect.width * rect.height * 4).fill(rect.y / 256);
    peak = Math.max(peak, data.byteLength);
    return { ...rect, data, role: 'resource-color', storage: source.storage, glY: source.height - rect.y - rect.height };
  });
  expect(peak).toBeLessThanOrEqual(RESOURCE_PAGE_STRIP_BYTES);
  expect(peak).toBeLessThan(source.width * source.height * 16);
  const [{ name }] = await idb.databases();
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = idb.open(name!); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
  });
  const sizes: number[] = await new Promise((resolve, reject) => {
    const request = database.transaction('pages').objectStore('pages').getAll();
    request.onsuccess = () => resolve((request.result as Array<{ data: ArrayBuffer }>).map(tile => tile.data.byteLength)); request.onerror = () => reject(request.error);
  });
  expect(sizes).toHaveLength(2);
  expect(Math.max(...sizes)).toBeLessThanOrEqual(RESOURCE_PAGE_STRIP_BYTES);
  let restoredRows = 0;
  await page.restore((kind, tile) => {
    expect(kind).toBe('layer');
    expect(tile.data.byteLength).toBeLessThanOrEqual(RESOURCE_PAGE_STRIP_BYTES);
    expect(tile.data.every(value => value === tile.y / 256)).toBe(true);
    restoredRows += tile.height;
  });
  expect(restoredRows).toBe(source.height);
  await page.remove();
  await expect(page.restore(() => {})).rejects.toThrow(/unavailable/);
  database.close();
});

it('streams exact native words to a local file and publishes no page when its final write has no room', async () => {
  const files = new Map<string, Blob>();
  let noRoom = false;
  const abort = vi.fn();
  const directory = {
    getFileHandle: async (name: string) => {
      files.set(name, new Blob());
      return {
        getFile: async () => { const file = files.get(name); if (!file) throw new Error('missing'); return file; },
        createWritable: async () => {
          const chunks: Uint8Array<ArrayBuffer>[] = [];
          return {
            write: async (data: Uint8Array) => { chunks.push(new Uint8Array(data)); },
            close: async () => { if (noRoom) throw new DOMException('full', 'QuotaExceededError'); files.set(name, new Blob(chunks)); },
            abort,
          };
        },
      };
    },
    removeEntry: async (name: string) => { files.delete(name); },
  };
  vi.stubGlobal('navigator', { storage: { getDirectory: async () => ({ getDirectoryHandle: async () => directory }) } });
  vi.stubGlobal('FileSystemFileHandle', class { createWritable() {} });
  const source = { width: 1024, height: 600, storage: 'rgba16f-half' as const };
  const capture: Parameters<typeof writeDocumentResourcePage>[2] = (_kind, rect) => ({
    ...rect, data: new Uint16Array(rect.width * rect.height * 4).fill(rect.y + 0x3c00), role: 'resource-color',
    storage: source.storage, glY: source.height - rect.y - rect.height,
  });
  const page = await writeDocumentResourcePage(source, null, capture);
  expect(files.size).toBe(1);
  let rows = 0;
  await page.restore((_kind, tile) => {
    expect(tile.data).toBeInstanceOf(Uint16Array);
    expect(tile.data.every(value => value === tile.y + 0x3c00)).toBe(true);
    expect(tile.data.byteLength).toBeLessThanOrEqual(RESOURCE_PAGE_STRIP_BYTES);
    rows += tile.height;
  });
  expect(rows).toBe(source.height);
  noRoom = true;
  await expect(writeDocumentResourcePage(source, null, capture)).rejects.toThrow('full');
  expect(abort).toHaveBeenCalledOnce();
  expect(files.size).toBe(1);
  await page.remove();
  expect(files.size).toBe(0);
});

const uuid = (digit: string) => `${digit.repeat(8)}-${digit.repeat(4)}-${digit.repeat(4)}-${digit.repeat(4)}-${digit.repeat(12)}`;
const DEAD = `o-${uuid('a')}`;
const LIVE = `o-${uuid('b')}`;
const releases: Array<() => void> = [];
afterEach(() => { for (const release of releases.splice(0)) release(); });

function holdPageLockAsAnotherWindow(owner: string): Promise<void> {
  return new Promise<void>(granted => {
    void navigator.locks.request(`gimpshop-photo-pages-session:${owner}`, { mode: 'exclusive' }, () => {
      granted();
      return new Promise<void>(release => { releases.push(release); });
    });
  });
}

async function createDatabase(factory: IDBFactory, name: string): Promise<void> {
  const request = factory.open(name, 1);
  request.onupgradeneeded = () => request.result.createObjectStore('pages');
  const db = await new Promise<IDBDatabase>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
  db.close();
}

it('sweeps only a crashed window\'s photo pages: a live window (restoring a crash) and older builds keep theirs, recovery is untouched', async () => {
  vi.resetModules();
  const realLocks = navigator.locks;
  const idb = new IDBFactory();
  const files = new Map<string, Blob>();
  const directory = {
    getFileHandle: async (name: string) => {
      files.set(name, new Blob());
      return {
        getFile: async () => files.get(name)!,
        createWritable: async () => {
          const chunks: Uint8Array<ArrayBuffer>[] = [];
          return { write: async (data: Uint8Array) => { chunks.push(new Uint8Array(data)); }, close: async () => { files.set(name, new Blob(chunks)); } };
        },
      };
    },
    removeEntry: async (name: string) => { files.delete(name); },
    keys: async function* () { yield* [...files.keys()]; },
  };
  vi.stubGlobal('indexedDB', idb);
  vi.stubGlobal('window', { addEventListener: vi.fn() });
  vi.stubGlobal('navigator', { locks: realLocks, storage: { getDirectory: async () => ({ getDirectoryHandle: async () => directory }) } });

  await holdPageLockAsAnotherWindow(LIVE);
  const legacyFile = `${uuid('c')}.bin`;
  for (const name of [`${DEAD}--${uuid('1')}.bin`, `${LIVE}--${uuid('2')}.bin`, legacyFile, 'notes.bin']) files.set(name, new Blob([new Uint8Array([1])]));
  for (const name of [`gimpshop-resource-pages-${DEAD}`, `gimpshop-resource-pages-${LIVE}`, `gimpshop-resource-pages-${uuid('d')}`, 'gimpshop-recovery']) {
    await createDatabase(idb, name);
  }

  const { writeDocumentResourcePage, documentResourcePageSweepForTests } = await import('./documentResourcePage');
  const source = { width: 4, height: 2, storage: 'rgba8' as const };
  const page = await writeDocumentResourcePage(source, null, (_kind, rect) => ({
    ...rect, data: new Uint8Array(rect.width * rect.height * 4).fill(9), role: 'resource-color', storage: 'rgba8', glY: 0,
  }));
  await expect(documentResourcePageSweepForTests()).resolves.toBe(2);

  const own = [...files.keys()].find(name => /^o-[0-9a-f-]{36}--[0-9a-f-]{36}\.bin$/.test(name) && !name.startsWith(LIVE));
  expect(own).toBeDefined();
  expect([...files.keys()].sort()).toEqual([own!, `${LIVE}--${uuid('2')}.bin`, legacyFile, 'notes.bin'].sort());
  expect((await idb.databases()).map(({ name }) => name).sort()).toEqual(
    [`gimpshop-resource-pages-${LIVE}`, `gimpshop-resource-pages-${uuid('d')}`, 'gimpshop-recovery'].sort(),
  );
  let restored = 0;
  await page.restore((_kind, tile) => { restored += tile.height; expect(tile.data.every(value => value === 9)).toBe(true); });
  expect(restored).toBe(source.height);
});

it('without a lock manager photo pages keep the older names and nothing is swept', async () => {
  vi.resetModules();
  const idb = new IDBFactory();
  vi.stubGlobal('indexedDB', idb);
  vi.stubGlobal('window', { addEventListener: vi.fn() });
  vi.stubGlobal('navigator', {});
  await createDatabase(idb, `gimpshop-resource-pages-${DEAD}`);

  const { writeDocumentResourcePage, documentResourcePageSweepForTests } = await import('./documentResourcePage');
  await writeDocumentResourcePage({ width: 1, height: 1, storage: 'rgba8' }, null, (_kind, rect) => ({
    ...rect, data: new Uint8Array(4), role: 'resource-color', storage: 'rgba8', glY: 0,
  }));
  await expect(documentResourcePageSweepForTests()).resolves.toBe(0);
  const names = (await idb.databases()).map(({ name }) => name);
  expect(names).toContain(`gimpshop-resource-pages-${DEAD}`);
  expect(names.filter(name => name !== `gimpshop-resource-pages-${DEAD}`)).toEqual([expect.stringMatching(/^gimpshop-resource-pages-[0-9a-f-]{36}$/)]);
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

function pagesOpfs() {
  const files = new Map<string, Uint8Array>();
  const directory = {
    getFileHandle: async (name: string, options?: { create?: boolean }) => {
      if (!options?.create && !files.has(name)) throw new Error(`Missing ${name}`);
      let pending = new Uint8Array(0);
      return {
        createWritable: async () => ({ write: async (data: Uint8Array) => { pending = new Uint8Array(data); }, close: async () => { files.set(name, pending); } }),
        getFile: async () => {
          const data = files.get(name);
          if (!data) throw new Error(`Missing ${name}`);
          return new Blob([data.slice()]);
        },
      };
    },
    removeEntry: async (name: string) => { files.delete(name); },
    keys: async function* () { yield* [...files.keys()]; },
  };
  return { files, storage: { getDirectory: async () => ({ getDirectoryHandle: async () => directory }) } };
}

it.each(['refused', 'not yet granted'] as const)('a live window whose page lock was %s keeps its paged photo through a sibling\'s sweep', async (lockState) => {
  const lm = controllableLocks();
  if (lockState === 'refused') lm.rejectNext();
  vi.stubGlobal('window', { addEventListener: vi.fn() });
  vi.stubGlobal('navigator', { storage: pagesOpfs().storage, locks: lm.locks });
  vi.stubGlobal('indexedDB', new IDBFactory());
  const source = { width: 4, height: 2, storage: 'rgba8' as const };
  const capture = (fill: number): Parameters<typeof writeDocumentResourcePage>[2] => (_kind, rect) => ({
    ...rect, data: new Uint8Array(rect.width * rect.height * 4).fill(fill), role: 'resource-color', storage: 'rgba8', glY: 0,
  });

  vi.resetModules();
  const windowA = await import('./documentResourcePage');
  const pageA = await windowA.writeDocumentResourcePage(source, null, capture(5));
  vi.resetModules();
  const windowB = await import('./documentResourcePage');
  const writeB = windowB.writeDocumentResourcePage(source, null, capture(6));
  if (lockState === 'refused') lm.grantAll();
  await writeB;
  await windowB.documentResourcePageSweepForTests();
  lm.grantAll();

  let rows = 0;
  await pageA.restore((_kind, tile) => { rows += tile.height; });
  expect(rows).toBe(source.height);
});
