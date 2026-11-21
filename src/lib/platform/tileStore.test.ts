import { IDBFactory, IDBKeyRange, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { encodeRecoveryPixelResource } from './recoveryResourceCodec';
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
  type TileCheckpointSaveMode,
} from './tileStore';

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
