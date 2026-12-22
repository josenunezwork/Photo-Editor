import { IDBFactory, IDBKeyRange, IDBObjectStore, IDBDatabase } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { encodeRecoveryPixelResource, computeCompressedPayloadChecksum, computeRecoveryResourceHash, decodeRecoveryPixelResource } from './recoveryResourceCodec';
import {
  IndexedDbTileStore,
  blitRgbaTiles,
  extractRgbaTiles,
  tileFingerprint,
  tileStorageKey,
  tilesForRect,
  type LayerTileCheckpoint,
  type RasterTile,
  type StoredRecoveryResourceRecord,
  type TileCheckpointSaveMode, encodeTilesInline, tileAddressKey, type TileDocumentRecord,
} from './tileStore';
import { configureTileEncodeClientForTests, type TileEncodeWorkerLike } from './tileEncodeClient';

/** Saves one resource through the document checkpoint path the app writes with. */
function saveResource(
  store: IndexedDbTileStore,
  checkpoint: Omit<LayerTileCheckpoint, 'fingerprints'>,
  tiles: readonly RasterTile[],
  mode?: TileCheckpointSaveMode,
) {
  return store.saveDocument(
    { documentId: checkpoint.documentId, estimatedBytes: 0, payload: null, resourceIds: [checkpoint.layerId], savedAt: checkpoint.savedAt, sessionKey: 'test', version: 1 },
    [{ checkpoint, tiles, mode }],
  );
}

describe('tile planning', () => {
  it('returns only tiles touched by a clipped dirty rectangle', () => {
    expect(tilesForRect(600, 400, { x: 250, y: 250, w: 20, h: 20 }, 256)).toEqual([
      { column: 0, row: 0 },
      { column: 1, row: 0 },
      { column: 0, row: 1 },
      { column: 1, row: 1 },
    ]);
    expect(tilesForRect(100, 100, { x: 200, y: 200, w: 10, h: 10 })).toEqual([]);
  });

  it('extracts edge tiles and reconstructs the exact RGBA buffer', () => {
    const pixels = new Uint8Array(5 * 3 * 4).map((_, index) => index % 251);
    const tiles = extractRgbaTiles(pixels, 5, 3, undefined, 2);

    expect(tiles.map((tile) => [tile.column, tile.row, tile.width, tile.height])).toEqual([
      [0, 0, 2, 2], [1, 0, 2, 2], [2, 0, 1, 2],
      [0, 1, 2, 1], [1, 1, 2, 1], [2, 1, 1, 1],
    ]);
    expect(blitRgbaTiles(tiles, 5, 3, 2)).toEqual(pixels);
  });

  it('fingerprints content and byte length deterministically', () => {
    expect(tileFingerprint(new Uint8Array([1, 2, 3]))).toBe(tileFingerprint(new Uint8Array([1, 2, 3])));
    expect(tileFingerprint(new Uint8Array([1, 2, 3]))).not.toBe(tileFingerprint(new Uint8Array([1, 2, 4])));
  });
});

describe('IndexedDbTileStore', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
  });

  it('coalesces connection opens and releases a reused connection on database deletion', async () => {
    const store = new IndexedDbTileStore({ databaseName: 'reused-tiles', reuseConnection: true });
    const open = vi.spyOn(indexedDB, 'open');
    await Promise.all([store.loadDocuments(), store.loadDocuments(), store.listCasResourceHashes()]);
    await store.loadDocuments();
    expect(open).toHaveBeenCalledTimes(1);

    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase('reused-tiles');
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('The reused connection blocked deletion.'));
    });
    await store.loadDocuments();
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('round-trips a checkpoint and rewrites only changed tiles', async () => {
    const store = new IndexedDbTileStore();
    const base = new Uint8Array(4 * 2 * 4).map((_, index) => index);
    const firstTiles = extractRgbaTiles(base, 4, 2, undefined, 2);
    const checkpoint = {
      documentId: 'doc',
      height: 2,
      layerId: 'layer',
      revision: 1,
      savedAt: 1,
      tileSize: 2,
      width: 4,
    };

    await expect(saveResource(store, checkpoint, firstTiles)).resolves.toEqual({ deleted: 0, retained: 0, unchanged: 0, written: 2 });
    const loaded = await store.loadLayer('doc', 'layer');
    expect(loaded?.manifest.revision).toBe(1);
    expect(blitRgbaTiles(loaded?.tiles ?? [], 4, 2, 2)).toEqual(base);

    const changed = base.slice();
    changed[0] = 255;
    const secondTiles = extractRgbaTiles(changed, 4, 2, undefined, 2);
    await expect(saveResource(store, { ...checkpoint, revision: 2 }, secondTiles)).resolves.toEqual({ deleted: 0, retained: 0, unchanged: 1, written: 1 });
    expect(blitRgbaTiles((await store.loadLayer('doc', 'layer'))?.tiles ?? [], 4, 2, 2)).toEqual(changed);
  });

  it('merges a dirty-tile update without deleting untouched addresses', async () => {
    const store = new IndexedDbTileStore();
    const base = new Uint8Array(4 * 2 * 4).map((_, index) => index);
    const checkpoint = {
      documentId: 'doc',
      height: 2,
      layerId: 'layer',
      revision: 1,
      savedAt: 1,
      tileSize: 2,
      width: 4,
    };
    await saveResource(store, checkpoint, extractRgbaTiles(base, 4, 2, undefined, 2), 'replace');

    const changed = base.slice();
    changed[0] = 255;
    const dirtyTile = extractRgbaTiles(changed, 4, 2, [{ column: 0, row: 0 }], 2);
    await expect(saveResource(store, { ...checkpoint, revision: 2 }, dirtyTile)).resolves.toEqual({
      deleted: 0,
      retained: 0,
      unchanged: 0,
      written: 1,
    });

    const loaded = await store.loadLayer('doc', 'layer');
    expect(Object.keys(loaded?.manifest.fingerprints ?? {})).toHaveLength(2);
    expect(blitRgbaTiles(loaded?.tiles ?? [], 4, 2, 2)).toEqual(changed);
  });

  it('does not treat an initial partial manifest as a complete recoverable raster', async () => {
    const store = new IndexedDbTileStore();
    const pixels = new Uint8Array(4 * 2 * 4);
    await saveResource(
      store,
      { documentId: 'doc', height: 2, layerId: 'partial', revision: 1, savedAt: 1, tileSize: 2, width: 4 },
      extractRgbaTiles(pixels, 4, 2, [{ column: 0, row: 0 }], 2),
    );

    await expect(store.loadLayer('doc', 'partial')).resolves.toBeNull();
  });

  it('prunes omitted tiles only for an explicit full replacement and rejects merged resizes', async () => {
    const store = new IndexedDbTileStore();
    const checkpoint = {
      documentId: 'doc',
      height: 2,
      layerId: 'layer',
      revision: 1,
      savedAt: 1,
      tileSize: 2,
      width: 4,
    };
    const base = new Uint8Array(4 * 2 * 4);
    await saveResource(store, checkpoint, extractRgbaTiles(base, 4, 2, undefined, 2), 'replace');

    const firstTileOnly = extractRgbaTiles(base, 4, 2, [{ column: 0, row: 0 }], 2);
    await expect(saveResource(store, { ...checkpoint, revision: 2 }, firstTileOnly, 'replace')).resolves.toEqual({
      deleted: 1,
      retained: 0,
      unchanged: 1,
      written: 0,
    });
    // The replace did prune the omitted address, so the intentionally partial
    // result is not exposed as a complete recoverable raster.
    await expect(store.loadLayer('doc', 'layer')).resolves.toBeNull();

    await expect(saveResource(
      store,
      { ...checkpoint, height: 1, revision: 3 },
      extractRgbaTiles(new Uint8Array(4 * 1 * 4), 4, 1, undefined, 2),
    )).rejects.toThrow(/must replace the complete tile set/);
  });

  it('deletes every manifest and tile for a document', async () => {
    const store = new IndexedDbTileStore();
    const tiles = extractRgbaTiles(new Uint8Array(16), 2, 2, undefined, 2);
    await store.saveDocument(
      { documentId: 'doc', estimatedBytes: 0, payload: null, resourceIds: ['a', 'b'], savedAt: 1, sessionKey: 'test', version: 1 },
      [
        { checkpoint: { documentId: 'doc', height: 2, layerId: 'a', revision: 1, savedAt: 1, tileSize: 2, width: 2 }, tiles },
        { checkpoint: { documentId: 'doc', height: 2, layerId: 'b', revision: 1, savedAt: 1, tileSize: 2, width: 2 }, tiles },
      ],
    );

    await store.deleteDocument('doc');

    await expect(store.loadLayer('doc', 'a')).resolves.toBeNull();
    await expect(store.loadLayer('doc', 'b')).resolves.toBeNull();
  });

  it('atomically stores a document record with its resource manifests and fingerprints changed tiles', async () => {
    const store = new IndexedDbTileStore();
    const pixels = new Uint8Array(4 * 2 * 4).map((_, index) => index);
    const checkpoint = {
      documentId: 'recovery-doc',
      height: 2,
      layerId: 'source/layer',
      revision: 1,
      savedAt: 1,
      tileSize: 2,
      width: 4,
    };
    const record = {
      documentId: 'recovery-doc',
      estimatedBytes: pixels.byteLength,
      payload: { revision: 1 },
      resourceIds: ['source/layer'],
      savedAt: 1,
      sessionKey: 'tab-a',
      version: 1 as const,
    };

    await expect(store.saveDocument(record, [{
      checkpoint,
      mode: 'replace',
      tiles: extractRgbaTiles(pixels, 4, 2, undefined, 2),
    }])).resolves.toEqual({ deleted: 0, retained: 0, unchanged: 0, written: 2 });
    await expect(store.loadDocument('recovery-doc')).resolves.toEqual(record);

    const changed = pixels.slice();
    changed[0] = 255;
    await expect(store.saveDocument(
      { ...record, payload: { revision: 2 }, savedAt: 2 },
      [{ checkpoint: { ...checkpoint, revision: 2, savedAt: 2 }, mode: 'replace', tiles: extractRgbaTiles(changed, 4, 2, undefined, 2) }],
    )).resolves.toEqual({ deleted: 0, retained: 0, unchanged: 1, written: 1 });
    expect(blitRgbaTiles((await store.loadLayer('recovery-doc', 'source/layer'))?.tiles ?? [], 4, 2, 2)).toEqual(changed);
  });

  it('retains an explicitly omitted resource without deleting its tiles', async () => {
    const store = new IndexedDbTileStore();
    const pixels = new Uint8Array(4 * 2 * 4).map((_, index) => index);
    const checkpoint = {
      documentId: 'recovery-doc',
      height: 2,
      layerId: 'source/layer',
      revision: 1,
      savedAt: 1,
      tileSize: 2,
      width: 4,
    };
    const record = {
      documentId: 'recovery-doc',
      estimatedBytes: pixels.byteLength,
      payload: { revision: 1 },
      resourceIds: ['source/layer'],
      savedAt: 1,
      sessionKey: 'tab-a',
      version: 1 as const,
    };
    await store.saveDocument(record, [{ checkpoint, mode: 'replace', tiles: extractRgbaTiles(pixels, 4, 2, undefined, 2) }]);

    await expect(store.saveDocument(
      { ...record, payload: { revision: 2 }, savedAt: 2 },
      [{ checkpoint: { ...checkpoint, revision: 2, savedAt: 2 } }],
    )).resolves.toEqual({ deleted: 0, retained: 2, unchanged: 0, written: 0 });
    expect(blitRgbaTiles((await store.loadLayer('recovery-doc', 'source/layer'))?.tiles ?? [], 4, 2, 2)).toEqual(pixels);
  });

  it('prunes only resources omitted from a complete document checkpoint', async () => {
    const store = new IndexedDbTileStore();
    const pixels = new Uint8Array(2 * 2 * 4);
    const makeResource = (layerId: string) => ({
      checkpoint: {
        documentId: 'recovery-doc',
        height: 2,
        layerId,
        revision: 1,
        savedAt: 1,
        tileSize: 2,
        width: 2,
      },
      mode: 'replace' as const,
      tiles: extractRgbaTiles(pixels, 2, 2, undefined, 2),
    });
    const record = {
      documentId: 'recovery-doc',
      estimatedBytes: pixels.byteLength * 2,
      payload: { revision: 1 },
      resourceIds: ['source/a', 'mask/a'],
      savedAt: 1,
      sessionKey: 'tab-a',
      version: 1 as const,
    };
    await store.saveDocument(record, [makeResource('source/a'), makeResource('mask/a')]);

    await expect(store.saveDocument(
      { ...record, resourceIds: ['source/a'], savedAt: 2 },
      [{ ...makeResource('source/a'), checkpoint: { ...makeResource('source/a').checkpoint, savedAt: 2 } }],
    )).resolves.toEqual({ deleted: 1, retained: 0, unchanged: 1, written: 0 });
    await expect(store.loadLayer('recovery-doc', 'mask/a')).resolves.toBeNull();
    await expect(store.loadLayer('recovery-doc', 'source/a')).resolves.not.toBeNull();
  });

  it('rejects a stored tile whose bytes no longer match its manifest fingerprint', async () => {
    const store = new IndexedDbTileStore();
    const checkpoint = {
      documentId: 'doc',
      height: 2,
      layerId: 'layer',
      revision: 1,
      savedAt: 1,
      tileSize: 2,
      width: 2,
    };
    await saveResource(store, checkpoint, extractRgbaTiles(new Uint8Array(16).fill(7), 2, 2, undefined, 2));
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('gimpshop-tile-checkpoints');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('tiles', 'readwrite');
      const tileStore = transaction.objectStore('tiles');
      const key = tileStorageKey('doc', 'layer', { column: 0, row: 0 });
      const request = tileStore.get(key);
      request.onsuccess = () => {
        const tile = request.result as { data: Uint8Array };
        const data = tile.data.slice();
        data[0] = 255;
        tileStore.put({ ...tile, data }, key);
      };
      transaction.oncomplete = () => {
        db.close();
        resolve();
      };
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = transaction.onerror;
    });

    await expect(store.loadLayer('doc', 'layer')).resolves.toBeNull();
  });
});

describe('openTileDb stall protection', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('rejects (rather than hanging forever) when a database open never settles', async () => {
    vi.useFakeTimers();
    const open = vi.fn(() => ({
      onupgradeneeded: null,
      onsuccess: null,
      onerror: null,
      onblocked: null,
      result: null,
    }));
    vi.stubGlobal('indexedDB', { open });

    const store = new IndexedDbTileStore();
    const load = store.loadDocuments();
    const assertion = expect(load).rejects.toThrow(/Timed out/);

    await vi.advanceTimersByTimeAsync(8000);
    await assertion;
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('closes a database that resolves after the open already timed out', async () => {
    vi.useFakeTimers();
    const close = vi.fn();
    type FakeOpenRequest = {
      onupgradeneeded: (() => void) | null;
      onsuccess: (() => void) | null;
      onerror: (() => void) | null;
      onblocked: (() => void) | null;
      result: { close: () => void };
    };
    const captured: { request: FakeOpenRequest | null } = { request: null };
    vi.stubGlobal('indexedDB', {
      open: vi.fn(() => {
        const request: FakeOpenRequest = {
          onupgradeneeded: null,
          onsuccess: null,
          onerror: null,
          onblocked: null,
          result: { close },
        };
        captured.request = request;
        return request;
      }),
    });

    const store = new IndexedDbTileStore();
    const load = store.loadDocuments();
    const assertion = expect(load).rejects.toThrow(/Timed out/);
    await vi.advanceTimersByTimeAsync(8000);
    await assertion;

    // A late, successful open must be closed so it cannot re-block upgrades.
    captured.request?.onsuccess?.();
    expect(close).toHaveBeenCalledTimes(1);
  });
});


describe('create-only document checkpoints', () => {
  beforeEach(() => { vi.stubGlobal('indexedDB', new IDBFactory()); vi.stubGlobal('IDBKeyRange', IDBKeyRange); });
  const fixture = (id = 'fresh', marker = 1) => ({
    record: { documentId: id, estimatedBytes: 16, payload: { marker }, resourceIds: ['source'], savedAt: 1, sessionKey: id, version: 1 as const },
    resources: [{ checkpoint: { documentId: id, layerId: 'source', width: 2, height: 2, tileSize: 2, revision: 1, savedAt: 1 },
      tiles: extractRgbaTiles(new Uint8Array(16).fill(marker), 2, 2, undefined, 2) }],
  });

  it('lets only one concurrent creator claim an identity and preserves its complete bytes', async () => {
    const first = new IndexedDbTileStore({ databaseName: 'fresh-tests' });
    const second = new IndexedDbTileStore({ databaseName: 'fresh-tests' });
    const a = fixture('fresh', 1); const b = fixture('fresh', 2);
    const results = await Promise.allSettled([first.saveDocument(a.record, a.resources, { mode: 'create-only' }), second.saveDocument(b.record, b.resources, { mode: 'create-only' })]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(result => result.status === 'rejected')).toHaveLength(1);
    const installed = await first.loadDocument<{ marker: number }>('fresh');
    expect(blitRgbaTiles((await first.loadLayer('fresh', 'source'))?.tiles ?? [], 2, 2, 2)).toEqual(new Uint8Array(16).fill(installed!.payload.marker));
    await expect(first.saveDocument(b.record, b.resources, { mode: 'create-only' })).rejects.toThrow('already exists');
    expect(await first.loadDocument('fresh')).toEqual(installed);
  });

  it.each(['manifests', 'tiles'])('refuses an orphan %s namespace without overwriting it', async remaining => {
    const store = new IndexedDbTileStore({ databaseName: 'fresh-tests' });
    const data = fixture();
    await saveResource(store, data.resources[0].checkpoint, data.resources[0].tiles);
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('fresh-tests');
      open.onsuccess = () => {
        // Leave only the orphan namespace: drop the document record and the other store.
        const db = open.result; const tx = db.transaction(['documents', remaining === 'tiles' ? 'manifests' : 'tiles'], 'readwrite');
        tx.objectStore('documents').clear();
        tx.objectStore(remaining === 'tiles' ? 'manifests' : 'tiles').clear();
        tx.oncomplete = () => { db.close(); resolve(); }; tx.onabort = () => reject(tx.error);
      }; open.onerror = () => reject(open.error);
    });
    await expect(store.saveDocument(data.record, data.resources, { mode: 'create-only' })).rejects.toThrow('existing resources');
    expect(await store.loadDocument('fresh')).toBeNull();
  });

  it('rolls back document, manifests and tiles when a resource write aborts', async () => {
    const store = new IndexedDbTileStore({ databaseName: 'fresh-tests' }); const data = fixture();
    const original = IDBObjectStore.prototype.put;
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
      const request = original.apply(this, args); if (this.name === 'tiles') this.transaction.abort(); return request;
    });
    await expect(store.saveDocument(data.record, data.resources, { mode: 'create-only' })).rejects.toThrow();
    spy.mockRestore();
    expect(await store.loadDocument('fresh')).toBeNull();
    expect(await store.loadLayer('fresh', 'source')).toBeNull();
  });

  it('admits the aggregate budget inside the write transaction across distinct creators', async () => {
    const first = new IndexedDbTileStore({ databaseName: 'fresh-tests' }); const second = new IndexedDbTileStore({ databaseName: 'fresh-tests' });
    const a = fixture('a'); const b = fixture('b');
    const results = await Promise.allSettled([first.saveDocument(a.record, a.resources, { mode: 'create-only', maxAggregateBytes: 16 }),
      second.saveDocument(b.record, b.resources, { mode: 'create-only', maxAggregateBytes: 16 })]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect((await first.loadDocuments()).length).toBe(1);
  });
});

describe('compressed tile encodings and legacy uncompressed tile compatibility', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  });

  it('compresses uniform, 8-bit mask, and sparse RGBA8 tiles while decoding bit-identically', async () => {
    const store = new IndexedDbTileStore({ databaseName: 'compression-tests' });
    const width = 512;
    const height = 256;

    // Tile (0,0): uniform solid white mask; Tile (1,0): painted smooth 8-bit mask gradient.
    const maskPixels = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const value = x < 256 ? 255 : (x + y) & 0xf8;
        const off = (y * width + x) * 4;
        maskPixels[off] = value;
        maskPixels[off + 1] = value;
        maskPixels[off + 2] = value;
        maskPixels[off + 3] = 255;
      }
    }

    // Sparse text-like RGBA8: mostly transparent with a solid glyph bar in tile (0,0).
    const textPixels = new Uint8Array(width * height * 4);
    for (let y = 40; y < 80; y += 1) {
      for (let x = 20; x < 180; x += 1) {
        const off = (y * width + x) * 4;
        textPixels[off] = 240;
        textPixels[off + 1] = 200;
        textPixels[off + 2] = 40;
        textPixels[off + 3] = 255;
      }
    }

    await store.saveDocument(
      {
        documentId: 'doc-compressed',
        estimatedBytes: 1024,
        payload: { ok: true },
        resourceIds: ['mask/a', 'source/text'],
        savedAt: 1,
        sessionKey: 'tab-1',
        version: 1,
      },
      [
        {
          checkpoint: { documentId: 'doc-compressed', height, layerId: 'mask/a', revision: 1, savedAt: 1, tileSize: 256, width },
          mode: 'replace',
          tiles: extractRgbaTiles(maskPixels, width, height, undefined, 256),
        },
        {
          checkpoint: { documentId: 'doc-compressed', height, layerId: 'source/text', revision: 1, savedAt: 1, tileSize: 256, width },
          mode: 'replace',
          tiles: extractRgbaTiles(textPixels, width, height, undefined, 256),
        },
      ],
    );

    const rawStoredBytes = await new Promise<number>((resolve, reject) => {
      const open = indexedDB.open('compression-tests');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction('tiles', 'readonly');
        const req = tx.objectStore('tiles').getAll();
        req.onsuccess = () => {
          const rows = req.result as Array<{ data: Uint8Array }>;
          resolve(rows.reduce((sum, row) => sum + row.data.byteLength, 0));
        };
        tx.oncomplete = () => db.close();
      };
    });

    // Uncompressed would be 2 resources * 512 * 256 * 4 = 1,048,576 bytes.
    expect(rawStoredBytes).toBeLessThan(24 * 1024);

    const maskLayer = await store.loadLayer('doc-compressed', 'mask/a');
    const textLayer = await store.loadLayer('doc-compressed', 'source/text');
    expect(blitRgbaTiles(maskLayer!.tiles, width, height, 256)).toEqual(maskPixels);
    expect(blitRgbaTiles(textLayer!.tiles, width, height, 256)).toEqual(textPixels);

    const snapshot = await store.loadDocumentSnapshotIf('doc-compressed', () => [
      { resourceId: 'mask/a', width, height, tileSize: 256 },
      { resourceId: 'source/text', width, height, tileSize: 256 },
    ]);
    expect(blitRgbaTiles(snapshot!.resources.get('mask/a')!.tiles, width, height, 256)).toEqual(maskPixels);
    expect(blitRgbaTiles(snapshot!.resources.get('source/text')!.tiles, width, height, 256)).toEqual(textPixels);
  });

  it('reads pre-compression StoredTile records written without an encoding field', async () => {
    const store = new IndexedDbTileStore({ databaseName: 'legacy-tile-tests' });
    const width = 16;
    const height = 16;
    const legacyPixels = new Uint8Array(width * height * 4).fill(128);
    const tile = extractRgbaTiles(legacyPixels, width, height, undefined, 16)[0]!;
    const fp = tileFingerprint(tile.data);

    // Seed schema via saveDocument, then overwrite the tile with an older record lacking `encoding`.
    await store.saveDocument(
      {
        documentId: 'legacy-doc',
        estimatedBytes: legacyPixels.byteLength,
        payload: { v: 'old' },
        resourceIds: ['source/base'],
        savedAt: 1,
        sessionKey: 'tab-old',
        version: 1,
      },
      [{
        checkpoint: { documentId: 'legacy-doc', height, layerId: 'source/base', revision: 1, savedAt: 1, tileSize: 16, width },
        mode: 'replace',
        tiles: [tile],
      }],
    );

    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('legacy-tile-tests');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction('tiles', 'readwrite');
        tx.objectStore('tiles').put(
          {
            column: 0,
            row: 0,
            width,
            height,
            data: legacyPixels.slice(),
            fingerprint: fp,
          },
          tileStorageKey('legacy-doc', 'source/base', { column: 0, row: 0 }),
        );
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => { db.close(); reject(tx.error); };
      };
    });

    const loadedLayer = await store.loadLayer('legacy-doc', 'source/base');
    expect(blitRgbaTiles(loadedLayer!.tiles, width, height, 16)).toEqual(legacyPixels);

    const snapshot = await store.loadDocumentSnapshotIf('legacy-doc', () => [
      { resourceId: 'source/base', width, height, tileSize: 16 },
    ]);
    expect(blitRgbaTiles(snapshot!.resources.get('source/base')!.tiles, width, height, 16)).toEqual(legacyPixels);
  });
});

describe('content-addressed resource records, commit guard, and garbage collection', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  });

  function makeResourceRecord(fill: number, format: 'rgba8' | 'mask8' = 'rgba8', width = 8, height = 8): StoredRecoveryResourceRecord {
    const pixels = new Uint8Array(width * height * (format === 'mask8' ? 1 : 4)).fill(fill);
    const encoded = encodeRecoveryPixelResource({
      kind: format,
      width,
      height,
      pixels,
    });
    const bytes = encoded.compressed!;
    return {
      contentHash: encoded.contentHash,
      format: encoded.format,
      width,
      height,
      rawByteLength: encoded.rawByteLength,
      byteLength: encoded.byteLength,
      compression: encoded.compression,
      compressedChecksum: encoded.compressedChecksum,
      data: new Blob([new Uint8Array(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength)]),
      savedAt: 1,
    };
  }

  it('writes identical content-addressed resources once and rejects commits with missing hashes without touching prior checkpoints', async () => {
    const store = new IndexedDbTileStore({ databaseName: 'resource-store-tests' });
    const resA = makeResourceRecord(10);
    const resB = makeResourceRecord(20);

    await expect(store.putResource(resA)).resolves.toEqual({ written: true, byteLength: resA.byteLength });
    await expect(store.putResource(resA)).resolves.toEqual({ written: false, byteLength: 0 });

    await store.commitResourceDocument(
      {
        documentId: 'doc-1',
        estimatedBytes: resA.byteLength,
        payload: { checkpoint: 1 },
        resourceIds: ['source/a'],
        savedAt: 10,
        sessionKey: 'tab-1',
        version: 1,
      },
      [resA.contentHash],
    );

    // Attempt to commit checkpoint 2 referencing unwritten resB: must abort and preserve checkpoint 1.
    await expect(
      store.commitResourceDocument(
        {
          documentId: 'doc-1',
          estimatedBytes: resB.byteLength,
          payload: { checkpoint: 2 },
          resourceIds: ['source/a'],
          savedAt: 20,
          sessionKey: 'tab-1',
          version: 1,
        },
        [resB.contentHash],
      ),
    ).rejects.toThrow(/missing pixel resource/);

    const loaded = await store.loadResourceDocumentSnapshotIf('doc-1', () => [
      { resourceId: 'source/a', contentHash: resA.contentHash, format: 'rgba8', width: 8, height: 8 },
    ]);
    expect(loaded?.record.payload).toEqual({ checkpoint: 1 });
    expect(loaded?.resourcesByHash.has(resA.contentHash)).toBe(true);
  });

  it('garbage-collects unreferenced resources while protecting shared and in-flight resources', async () => {
    const store = new IndexedDbTileStore({ databaseName: 'resource-gc-tests' });
    const shared = makeResourceRecord(50);
    const oldOnly = makeResourceRecord(60);
    const inFlight = makeResourceRecord(70, 'mask8');

    await store.putResource(shared);
    await store.putResource(oldOnly);
    const unpin = store.pinInFlightResources([inFlight.contentHash]);
    await store.putResource(inFlight);

    await store.commitResourceDocument(
      {
        documentId: 'doc-a',
        estimatedBytes: 100,
        payload: { v: 1 },
        resourceIds: ['source/1', 'source/2'],
        savedAt: 1,
        sessionKey: 'tab-a',
        version: 1,
      },
      [shared.contentHash, oldOnly.contentHash],
    );
    await store.commitResourceDocument(
      {
        documentId: 'doc-b',
        estimatedBytes: 50,
        payload: { v: 1 },
        resourceIds: ['source/shared'],
        savedAt: 2,
        sessionKey: 'tab-b',
        version: 1,
      },
      [shared.contentHash],
    );

    // Overwrite doc-a so oldOnly is no longer referenced by any document; inFlight stays pinned.
    await store.commitResourceDocument(
      {
        documentId: 'doc-a',
        estimatedBytes: 50,
        payload: { v: 2 },
        resourceIds: ['source/1'],
        savedAt: 3,
        sessionKey: 'tab-a',
        version: 1,
      },
      [shared.contentHash],
    );

    await expect(store.collectUnreferencedResources()).resolves.toEqual({ deletedCount: 1 });
    expect(await store.listResourceKeys()).toEqual(new Set([shared.contentHash, inFlight.contentHash]));

    // Unpinning inFlight without committing makes it eligible for GC.
    unpin();
    await expect(store.collectUnreferencedResources()).resolves.toEqual({ deletedCount: 1 });
    expect(await store.listResourceKeys()).toEqual(new Set([shared.contentHash]));

    // Deleting doc-a keeps shared alive for doc-b; deleting doc-b sweeps shared too.
    await store.deleteDocument('doc-a');
    expect(await store.listResourceKeys()).toEqual(new Set([shared.contentHash]));
    await store.deleteDocumentIf('doc-b', () => true);
    expect(await store.listResourceKeys()).toEqual(new Set());
  });

  it('upgrades a v2 database without disturbing existing v2 documents, manifests, or tiles', async () => {
    const dbName = 'upgrade-v2-to-v3';
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open(dbName, 2);
      req.onupgradeneeded = () => {
        const db = req.result;
        db.createObjectStore('manifests');
        db.createObjectStore('tiles');
        db.createObjectStore('documents');
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(['documents', 'manifests', 'tiles'], 'readwrite');
        const pixels = new Uint8Array(16).fill(77);
        const fp = tileFingerprint(pixels);
        tx.objectStore('documents').put(
          { documentId: 'v2-doc', estimatedBytes: 16, payload: { legacy: true }, resourceIds: ['source/1'], savedAt: 1, sessionKey: 'tab-v2', version: 1 },
          'v2-doc',
        );
        tx.objectStore('manifests').put(
          { documentId: 'v2-doc', layerId: 'source/1', width: 2, height: 2, tileSize: 2, revision: 1, savedAt: 1, fingerprints: { '0:0': fp } },
          'v2-doc:source/1',
        );
        tx.objectStore('tiles').put(
          { column: 0, row: 0, width: 2, height: 2, data: pixels, fingerprint: fp },
          'v2-doc:source/1:0:0',
        );
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => { db.close(); reject(tx.error); };
      };
      req.onerror = () => reject(req.error);
    });

    const store = new IndexedDbTileStore({ databaseName: dbName });
    const snapshot = await store.loadDocumentSnapshotIf('v2-doc', () => [
      { resourceId: 'source/1', width: 2, height: 2, tileSize: 2 },
    ]);
    expect(snapshot?.record.payload).toEqual({ legacy: true });
    expect(blitRgbaTiles(snapshot!.resources.get('source/1')!.tiles, 2, 2, 2)).toEqual(new Uint8Array(16).fill(77));
  });
});

describe('tileStore.encodeWorker', () => {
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
});

describe('tileStore.snapshot', () => {
  beforeEach(() => { vi.stubGlobal('indexedDB', new IDBFactory()); vi.stubGlobal('IDBKeyRange', IDBKeyRange); });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  const databaseName = 'snapshot-contract';
  const specs = ['source', 'mask'].map(resourceId => ({ resourceId, width: 3, height: 1, tileSize: 2 }));
  const record = (revision: number): TileDocumentRecord<{ revision: number }> => ({
    documentId: 'doc', payload: { revision }, estimatedBytes: 24, resourceIds: ['source', 'mask'], savedAt: revision, sessionKey: 'tab', version: 1,
  });
  function save(store: IndexedDbTileStore, revision: number) {
    return store.saveDocument(record(revision), specs.map((spec, index) => ({
      mode: 'replace' as const,
      checkpoint: { documentId: 'doc', layerId: spec.resourceId, width: 3, height: 1, tileSize: 2, revision, savedAt: revision },
      tiles: extractRgbaTiles(new Uint8Array(12).fill(revision + index), 3, 1, undefined, 2),
    })));
  }
  async function corrupt(storeName: string, edit: (store: IDBObjectStore, key: IDBValidKey, value: Record<string, unknown>) => void) {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open(databaseName);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction(storeName, 'readwrite');
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => { db.close(); reject(tx.error); };
        const store = tx.objectStore(storeName);
        const cursor = store.openCursor();
        cursor.onsuccess = () => {
          const row = cursor.result;
          if (!row) { tx.abort(); return; }
          edit(store, row.key, row.value as Record<string, unknown>);
        };
      };
    });
  }

  describe('transactional document snapshots', () => {
    it('keeps all resources from A when B is queued during admission and resolves after completion', async () => {
      const store = new IndexedDbTileStore({ databaseName });
      await save(store, 1);
      let completed = false;
      const transaction = IDBDatabase.prototype.transaction;
      vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (this: IDBDatabase, names, mode, options) {
        const tx = transaction.call(this, names, mode, options);
        if (mode === 'readonly' && Array.isArray(names) && names.length === 3) tx.addEventListener('complete', () => { completed = true; });
        return tx;
      });
      let replacement: ReturnType<typeof save> | undefined;
      const captured = await store.loadDocumentSnapshotIf('doc', current => {
        expect(current.payload).toEqual({ revision: 1 });
        replacement = save(store, 7);
        return specs;
      });
      expect(completed).toBe(true);
      expect(captured?.record.payload).toEqual({ revision: 1 });
      for (const [index, spec] of specs.entries()) {
        expect(blitRgbaTiles(captured!.resources.get(spec.resourceId)!.tiles, 3, 1, 2)).toEqual(new Uint8Array(12).fill(1 + index));
      }
      await replacement;
      const latest = await store.loadDocumentSnapshotIf('doc', () => specs);
      expect(latest?.record.payload).toEqual({ revision: 7 });
      expect(blitRgbaTiles(latest!.resources.get('mask')!.tiles, 3, 1, 2)).toEqual(new Uint8Array(12).fill(8));
    });

    it.each(['missing-tile', 'bytes', 'dimensions', 'inventory'] as const)('fails closed on corrupt %s', async kind => {
      const store = new IndexedDbTileStore({ databaseName });
      await save(store, 1);
      await corrupt(kind === 'inventory' ? 'documents' : kind === 'dimensions' ? 'manifests' : 'tiles', (objectStore, key, value) => {
        if (kind === 'missing-tile') objectStore.delete(key);
        else {
          if (kind === 'bytes') (value.data as Uint8Array)[0] = 255;
          if (kind === 'dimensions') value.width = 4;
          if (kind === 'inventory') value.resourceIds = ['source'];
          objectStore.put(value, key);
        }
      });
      if (kind === 'bytes') await expect(store.loadDocumentSnapshotIf('doc', () => specs)).resolves.toBeNull();
      else await expect(store.loadDocumentSnapshotIf('doc', () => specs)).rejects.toThrow();
    });

    it('does not publish captured buffers when the transaction aborts after tile reads', async () => {
      const store = new IndexedDbTileStore({ databaseName });
      await save(store, 1);
      const get = IDBObjectStore.prototype.get;
      let readTiles = 0;
      vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (this: IDBObjectStore, key) {
        const request = get.call(this, key);
        if (this.name === 'tiles') request.addEventListener('success', () => {
          if (++readTiles === 4) this.transaction.abort();
        });
        return request;
      });
      await expect(store.loadDocumentSnapshotIf('doc', () => specs)).rejects.toThrow();
      expect(readTiles).toBe(4);
    });
  });

  describe('snapshot save failures keep their cause', () => {
    it('admits a fresh snapshot in its own write transaction and cannot replace a concurrent creator', async () => {
      const store = new IndexedDbTileStore({ databaseName, reuseConnection: true });
      const tx = vi.spyOn(IDBDatabase.prototype, 'transaction');
      const create = (revision: number) =>
        store.saveCasDocument({ ...record(revision), resourceIds: [] }, [], [], { mode: 'create-only' });
      const results = await Promise.allSettled([create(1), create(2)]);
      expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
      expect(results.filter(result => result.status === 'rejected')).toEqual([
        expect.objectContaining({ reason: expect.objectContaining({ message: expect.stringContaining('already exists') }) }),
      ]);
      expect(tx.mock.calls.some(([, mode]) => mode === 'readonly')).toBe(false);
      const winner = results[0]!.status === 'fulfilled' ? 1 : 2;
      expect(await store.loadDocument('doc')).toMatchObject({ payload: { revision: winner } });
    });

    it('names an aggregate-budget refusal so a caller can tell it from other failures', async () => {
      const store = new IndexedDbTileStore({ databaseName });
      const { TILE_AGGREGATE_BUDGET_ERROR } = await import('./tileStore');

      await expect(store.saveCasDocument({ ...record(1), resourceIds: [] }, [], [], { mode: 'create-only', maxAggregateBytes: 1 }))
        .rejects.toMatchObject({ name: TILE_AGGREGATE_BUDGET_ERROR });
    });

    it('rejects with the failing request\'s own error, not a generic sentence', async () => {
      const store = new IndexedDbTileStore({ databaseName });
      await store.saveCasDocument({ ...record(1), resourceIds: [] }, [], []);
      const add = IDBObjectStore.prototype.add;
      // A write that fails as a request (here: a key that already exists) reaches the
      // transaction's error handler before the transaction records an error.
      vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
        return add.apply(this, args);
      });

      await expect(store.saveCasDocument({ ...record(2), resourceIds: [] }, [], [])).rejects.toMatchObject({ name: 'ConstraintError' });
    });
  });
});

describe('tileStoreRecoveryChecksum', () => {
  function record(pixels: Uint8Array, width: number, height: number, legacyChecksum: boolean): StoredRecoveryResourceRecord {
    const encoded = encodeRecoveryPixelResource({ kind: 'rgba8', width, height, pixels });
    const bytes = encoded.compressed!;
    return {
      contentHash: encoded.contentHash, format: encoded.format, width, height,
      rawByteLength: encoded.rawByteLength, byteLength: encoded.byteLength, compression: encoded.compression,
      compressedChecksum: legacyChecksum ? computeCompressedPayloadChecksum(bytes) : encoded.compressedChecksum,
      data: new Blob([new Uint8Array(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength)]),
      savedAt: 1,
    };
  }

  describe('tile store resource reads without a main-thread byte-wise checksum', () => {
    beforeEach(() => {
      vi.stubGlobal('indexedDB', new IDBFactory());
      vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    });

    it('reads old rows (real FNV) and new rows (sentinel) and decodes both', async () => {
      const width = 512;
      const height = 512;
      const noisy = new Uint8Array(width * height * 4);
      let s = 7;
      for (let i = 0; i < noisy.length; i += 1) { s = (Math.imul(s, 1664525) + 1013904223) | 0; noisy[i] = s >>> 24; }
      const smooth = new Uint8Array(width * height * 4).fill(9);
      const store = new IndexedDbTileStore({ databaseName: 'recovery-checksum-tests' });
      const rows = [record(smooth, width, height, true), record(noisy, width, height, false)];
      const expectedPixels = [smooth, noisy];
      for (const row of rows) await store.putResource(row);

      for (let i = 0; i < rows.length; i += 1) {
        const loaded = await store.loadRecoveryResource(rows[i]!.contentHash);
        expect(loaded).not.toBe('missing');
        expect(loaded).not.toBeNull();
        const loadedRecord = loaded as Exclude<typeof loaded, 'missing' | null>;
        expect(decodeRecoveryPixelResource(loadedRecord)!.data).toEqual(expectedPixels[i]);
        expect(computeRecoveryResourceHash('rgba8', width, height, expectedPixels[i]!)).toBe(rows[i]!.contentHash);
      }
      // loadRecoveryResource must not run the byte-wise checksum itself: a row whose stored checksum disagrees
      // still loads (decode verifies contentHash over the raw bytes), and a damaged payload is refused at decode.
      const odd = { ...record(smooth, width, height, true), compressedChecksum: 123 };
      await store.putResource(odd);
      const oddLoaded = await store.loadRecoveryResource(odd.contentHash);
      expect(oddLoaded).not.toBeNull();
      expect(oddLoaded).not.toBe('missing');
      const damaged = (oddLoaded as { compressed: Uint8Array }).compressed.slice();
      damaged[damaged.length >> 1]! ^= 0xff;
      expect(decodeRecoveryPixelResource({ ...(oddLoaded as Exclude<typeof oddLoaded, 'missing' | null>), compressed: damaged })).toBeNull();
    });
  });
});
