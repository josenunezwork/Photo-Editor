import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it, vi } from 'vitest';
import { RESOURCE_PAGE_STRIP_BYTES, writeDocumentResourcePage } from './documentResourcePage';
import type { RawTextureTileSnapshot } from './gl/rawTextureTileSnapshot';

afterEach(() => vi.unstubAllGlobals());

it('stores and restores exact History tiles with at most one bounded strip per readback', async () => {
  const idb = new IDBFactory();
  vi.stubGlobal('indexedDB', idb);
  vi.stubGlobal('window', { addEventListener: vi.fn() });
  const source = { width: 1024, height: 300, storage: 'rgba16f-float32' as const };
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
    request.onsuccess = () => resolve((request.result as RawTextureTileSnapshot[]).map(tile => tile.data.byteLength)); request.onerror = () => reject(request.error);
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
