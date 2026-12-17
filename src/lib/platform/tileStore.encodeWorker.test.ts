import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { configureTileEncodeClientForTests, type TileEncodeWorkerLike } from './tileEncodeClient';
import {
  IndexedDbTileStore,
  encodeTilesInline,
  tileAddressKey,
  type RasterTile,
} from './tileStore';

const TILE = 256;

function syntheticLayer(width: number, height: number): RasterTile[] {
  const tiles: RasterTile[] = [];
  let seed = 12345;
  for (let row = 0; row * TILE < height; row += 1) {
    for (let column = 0; column * TILE < width; column += 1) {
      const w = Math.min(TILE, width - column * TILE);
      const h = Math.min(TILE, height - row * TILE);
      const data = new Uint8Array(w * h * 4);
      const kind = (column + row) % 3;
      for (let i = 0; i < data.length; i += 4) {
        if (kind === 0) { data[i] = 10; data[i + 1] = 20; data[i + 2] = 30; data[i + 3] = 255; } // flat
        else if (kind === 1) {
          seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
          data[i] = seed >>> 24; data[i + 1] = seed >>> 16; data[i + 2] = seed >>> 8; data[i + 3] = 255; // noisy
        } else {
          const run = (i >> 9) & 1; // RLE-friendly stripes
          data[i] = run ? 200 : 0; data[i + 1] = run ? 100 : 0; data[i + 2] = 0; data[i + 3] = run ? 255 : 0;
        }
      }
      tiles.push({ column, row, width: w, height: h, data });
    }
  }
  return tiles;
}

interface FakeWorker extends TileEncodeWorkerLike { requests: Array<{ tiles: Array<{ data: Uint8Array }> }>; }

function fakeWorker(mode: 'ok' | 'error' = 'ok'): FakeWorker {
  const worker: FakeWorker = {
    requests: [],
    onmessage: null,
    onerror: null,
    postMessage(message) {
      const { requestId, tiles } = message as { requestId: number; tiles: Array<RasterTile & { previousFingerprint: string | null }> };
      worker.requests.push({ tiles });
      setTimeout(() => {
        if (mode === 'error') {
          worker.onmessage?.({ data: { type: 'error', requestId, message: 'boom' } } as MessageEvent);
          return;
        }
        const previous: Record<string, string> = {};
        for (const tile of tiles) if (tile.previousFingerprint !== null) previous[tileAddressKey(tile)] = tile.previousFingerprint;
        const results = encodeTilesInline(tiles.map(({ column, row, width, height, data }) => ({ column, row, width, height, data })), previous);
        worker.onmessage?.({ data: { type: 'encoded', requestId, results } } as MessageEvent);
      }, 0);
    },
  };
  return worker;
}

async function readAllTiles(name: string): Promise<Array<[string, unknown]>> {
  const open = indexedDB.open(name);
  const db = await new Promise<IDBDatabase>((resolve, reject) => { open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error); });
  const rows: Array<[string, unknown]> = [];
  await new Promise<void>((resolve, reject) => {
    const cursor = db.transaction('tiles', 'readonly').objectStore('tiles').openCursor();
    cursor.onsuccess = () => {
      const c = cursor.result;
      if (!c) { resolve(); return; }
      rows.push([String(c.key), c.value]); c.continue();
    };
    cursor.onerror = () => reject(cursor.error);
  });
  db.close();
  return rows;
}

function save(store: IndexedDbTileStore, tiles: readonly RasterTile[], savedAt = 1, mode: 'merge' | 'replace' = 'replace') {
  return store.saveDocument(
    { documentId: 'doc', estimatedBytes: 0, payload: null, resourceIds: ['layer'], savedAt, sessionKey: 's', version: 1 },
    [{ checkpoint: { documentId: 'doc', layerId: 'layer', revision: savedAt, savedAt, tileSize: TILE, width: 2048, height: 1024 }, tiles, mode }],
  );
}

describe('tile encode worker path', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  });
  afterEach(() => {
    configureTileEncodeClientForTests();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('stores byte-identical records through the worker and inline', async () => {
    const tiles = syntheticLayer(2048, 1024); // 8 MB raw: above the inline threshold
    const worker = fakeWorker();
    configureTileEncodeClientForTests({ factory: () => worker });
    await save(new IndexedDbTileStore({ databaseName: 'viaWorker' } as never), tiles);
    expect(worker.requests.length).toBeGreaterThan(0);

    configureTileEncodeClientForTests({ factory: () => { throw new Error('no worker'); } });
    await save(new IndexedDbTileStore({ databaseName: 'inline' } as never), tiles);

    const a = await readAllTiles('viaWorker');
    const b = await readAllTiles('inline');
    expect(a.length).toBe(tiles.length);
    expect(a).toEqual(b);
    const encodings = new Set(a.map(([, v]) => (v as { encoding?: string }).encoding));
    expect(encodings.size).toBeGreaterThan(1);
  });

  it('keeps the caller buffers and chunks requests under the raw byte limit', async () => {
    const tiles = syntheticLayer(2048, 1024);
    const copy = tiles.map((tile) => tile.data.slice());
    const worker = fakeWorker();
    configureTileEncodeClientForTests({ factory: () => worker, chunkRawBytes: 1024 * 1024 });
    await save(new IndexedDbTileStore({ databaseName: 'chunks' } as never), tiles);
    expect(worker.requests.length).toBeGreaterThanOrEqual(8);
    for (const request of worker.requests) {
      expect(request.tiles.reduce((n, t) => n + t.data.byteLength, 0)).toBeLessThanOrEqual(1024 * 1024);
    }
    tiles.forEach((tile, i) => expect(tile.data).toEqual(copy[i]));
  });

  it('skips unchanged tiles without re-encoding them', async () => {
    const tiles = syntheticLayer(2048, 1024);
    configureTileEncodeClientForTests({ factory: () => fakeWorker() });
    const store = new IndexedDbTileStore({ databaseName: 'skip' } as never);
    await save(store, tiles, 1);
    tiles[0]!.data[0] = tiles[0]!.data[0]! ^ 0xff;
    const second = await save(store, tiles, 2, 'merge');
    expect(second.written).toBe(1);
    expect(second.unchanged).toBe(tiles.length - 1);
  });

  it('falls back inline when the worker errors', async () => {
    const tiles = syntheticLayer(2048, 1024);
    configureTileEncodeClientForTests({ factory: () => fakeWorker('error') });
    const store = new IndexedDbTileStore({ databaseName: 'err' } as never);
    const result = await save(store, tiles);
    expect(result.written).toBe(tiles.length);
    await save(store, tiles, 2);
  });

  it('keeps the previous checkpoint when encoding fails everywhere', async () => {
    const good = syntheticLayer(2048, 1024);
    configureTileEncodeClientForTests({ factory: () => fakeWorker() });
    const store = new IndexedDbTileStore({ databaseName: 'atomic' } as never);
    await save(store, good, 1);
    const before = await readAllTiles('atomic');
    const bad = syntheticLayer(2048, 1024);
    bad[3] = { ...bad[3]!, data: null as unknown as Uint8Array };
    await expect(save(store, bad, 2)).rejects.toThrow();
    expect(await readAllTiles('atomic')).toEqual(before);
  });

  it('keeps small writes on the calling thread', async () => {
    const worker = fakeWorker();
    configureTileEncodeClientForTests({ factory: () => worker });
    await save(new IndexedDbTileStore({ databaseName: 'small' } as never), syntheticLayer(256, 256));
    expect(worker.requests.length).toBe(0);
  });

  it('stores byte-identical records across a multi-worker pool with out-of-order replies', async () => {
    const tiles = syntheticLayer(2048, 1024);
    const workers: FakeWorker[] = [];
    configureTileEncodeClientForTests({
      poolSize: 4,
      factory: () => {
        const index = workers.length;
        const worker: FakeWorker = {
          requests: [],
          onmessage: null,
          onerror: null,
          postMessage(message) {
            const { requestId, tiles: batch } = message as {
              requestId: number;
              tiles: Array<RasterTile & { previousFingerprint: string | null }>;
            };
            worker.requests.push({ tiles: batch });
            setTimeout(() => {
              const previous: Record<string, string> = {};
              for (const tile of batch) if (tile.previousFingerprint !== null) previous[tileAddressKey(tile)] = tile.previousFingerprint;
              const results = encodeTilesInline(batch.map(({ column, row, width, height, data }) => ({ column, row, width, height, data })), previous);
              worker.onmessage?.({ data: { type: 'encoded', requestId, results } } as MessageEvent);
            }, (4 - index) * 5);
          },
          terminate() {},
        };
        workers.push(worker);
        return worker;
      },
    });
    await save(new IndexedDbTileStore({ databaseName: 'viaPool' } as never), tiles);
    expect(workers).toHaveLength(4);
    expect(workers.every((w) => w.requests.length > 0)).toBe(true);

    configureTileEncodeClientForTests({ factory: () => { throw new Error('no worker'); } });
    await save(new IndexedDbTileStore({ databaseName: 'inlinePoolRef' } as never), tiles);

    expect(await readAllTiles('viaPool')).toEqual(await readAllTiles('inlinePoolRef'));
  });
});
