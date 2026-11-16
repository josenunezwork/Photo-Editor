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
