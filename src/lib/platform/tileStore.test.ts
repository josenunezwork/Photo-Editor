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
  type TileDocumentRecord,
} from './tileStore';
import { writeLegacyTileDocument } from './legacyTileStore.testFixture';

/** Seeds one legacy tile-manifest resource so tests can exercise backwards-compatible readers. */
function seedLegacyResource(
  checkpoint: Omit<LayerTileCheckpoint, 'fingerprints'>,
  tiles: readonly RasterTile[],
  databaseName?: string,
) {
  return writeLegacyTileDocument(
    { documentId: checkpoint.documentId, estimatedBytes: 0, payload: null, resourceIds: [checkpoint.layerId], savedAt: checkpoint.savedAt, sessionKey: 'test', version: 1 },
    [{ checkpoint, tiles }],
    databaseName,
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

  it('does not treat an initial partial manifest as a complete recoverable raster', async () => {
    const store = new IndexedDbTileStore();
    const pixels = new Uint8Array(4 * 2 * 4);
    await seedLegacyResource(
      { documentId: 'doc', height: 2, layerId: 'partial', revision: 1, savedAt: 1, tileSize: 2, width: 4 },
      extractRgbaTiles(pixels, 4, 2, [{ column: 0, row: 0 }], 2),
    );

    await expect(store.loadLayer('doc', 'partial')).resolves.toBeNull();
  });

  it('deletes every manifest and tile for a document', async () => {
    const store = new IndexedDbTileStore();
    const tiles = extractRgbaTiles(new Uint8Array(16), 2, 2, undefined, 2);
    await writeLegacyTileDocument(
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
    await seedLegacyResource(checkpoint, extractRgbaTiles(new Uint8Array(16).fill(7), 2, 2, undefined, 2));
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


describe('compressed tile encodings and legacy uncompressed tile compatibility', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  });

  it('decodes legacy solid, 8-bit mask, and sparse RGBA8 tiles bit-identically', async () => {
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

    await writeLegacyTileDocument(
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
          tiles: extractRgbaTiles(maskPixels, width, height, undefined, 256),
        },
        {
          checkpoint: { documentId: 'doc-compressed', height, layerId: 'source/text', revision: 1, savedAt: 1, tileSize: 256, width },
          tiles: extractRgbaTiles(textPixels, width, height, undefined, 256),
        },
      ],
      'compression-tests',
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

    // Seed schema via legacy fixture, then overwrite the tile with an older record lacking `encoding`.
    await writeLegacyTileDocument(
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
        tiles: [tile],
      }],
      'legacy-tile-tests',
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

describe('tileStore.snapshot', () => {
  beforeEach(() => { vi.stubGlobal('indexedDB', new IDBFactory()); vi.stubGlobal('IDBKeyRange', IDBKeyRange); });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  const databaseName = 'snapshot-contract';
  const specs = ['source', 'mask'].map(resourceId => ({ resourceId, width: 3, height: 1, tileSize: 2 }));
  const record = (revision: number): TileDocumentRecord<{ revision: number }> => ({
    documentId: 'doc', payload: { revision }, estimatedBytes: 24, resourceIds: ['source', 'mask'], savedAt: revision, sessionKey: 'tab', version: 1,
  });
  function save(_store: IndexedDbTileStore, revision: number) {
    return writeLegacyTileDocument(record(revision), specs.map((spec, index) => ({
      checkpoint: { documentId: 'doc', layerId: spec.resourceId, width: 3, height: 1, tileSize: 2, revision, savedAt: revision },
      tiles: extractRgbaTiles(new Uint8Array(12).fill(revision + index), 3, 1, undefined, 2),
    })), databaseName);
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
