import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Compositor } from '@/engine/Compositor';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { encodeRecoveryPixelResource } from './recoveryResourceCodec';
import {
  RECOVERY_CAS_TILE_SIZE,
  clearRecoverySession,
  estimateTiledSessionBytes,
  isTiledRecoverySession,
  loadRecoverySession,
  readRecoveryInventory,
  loadTiledRecoveryPixels,
  loadTiledRecoverySnapshot,
  saveTiledRecoverySession,
  type RecoveryReadbackPixels,
  type StoredTiledSession,
} from './sessionRecovery';
import {
  IndexedDbTileStore,
  type PixelRect,
  type TileDocumentRecord,
} from './tileStore';

function makeSyntheticRaster(width: number, height: number, seed: number): Uint8Array {
  const buf = new Uint8Array(width * height * 4);
  let s = seed | 0;
  for (let y = 0; y < height; y += 1) {
    const rowOff = y * width * 4;
    const tileRow = y >> 9;
    for (let x = 0; x < width; x += 1) {
      s = (Math.imul(s, 1664525) + 1013904223) | 0;
      const off = rowOff + x * 4;
      buf[off] = ((x + tileRow * 29 + (s >>> 28)) & 0xff);
      buf[off + 1] = ((y + (x >> 9) * 41) & 0xff);
      buf[off + 2] = ((x ^ y ^ seed) & 0xff);
      buf[off + 3] = 255;
    }
  }
  return buf;
}

function paintRect(buf: Uint8Array, width: number, rect: PixelRect, delta: number): void {
  for (let y = rect.y; y < rect.y + rect.h; y += 1) {
    const rowOff = y * width * 4;
    for (let x = rect.x; x < rect.x + rect.w; x += 1) {
      const off = rowOff + x * 4;
      buf[off] = (buf[off]! + delta) & 0xff;
      buf[off + 1] = (buf[off + 1]! ^ 0x55) & 0xff;
      buf[off + 2] = (buf[off + 2]! + delta * 3) & 0xff;
      buf[off + 3] = 255;
    }
  }
}

function readRegion(buf: Uint8Array, width: number, rect: PixelRect): RecoveryReadbackPixels {
  const data = new Uint8Array(rect.w * rect.h * 4);
  for (let row = 0; row < rect.h; row += 1) {
    const srcStart = ((rect.y + row) * width + rect.x) * 4;
    data.set(buf.subarray(srcStart, srcStart + rect.w * 4), row * rect.w * 4);
  }
  return { width: rect.w, height: rect.h, data };
}

function assertPixelsBitIdentical(actual: Uint8Array, expected: Uint8Array): void {
  expect(actual.byteLength).toBe(expected.byteLength);
  for (let i = 0; i < expected.byteLength; i += 1) {
    if (actual[i] !== expected[i]) {
      throw new Error(`Pixel mismatch at byte ${i}: got ${actual[i]}, expected ${expected[i]}`);
    }
  }
}

async function rewriteDocumentRecord(
  documentId: string,
  mutate: (record: TileDocumentRecord<StoredTiledSession>) => void,
): Promise<void> {
  const store = new IndexedDbTileStore();
  const record = await store.loadDocument<StoredTiledSession>(documentId);
  if (!record) throw new Error(`Missing document record ${documentId}`);
  mutate(record);
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.open('gimpshop-tile-checkpoints');
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction('documents', 'readwrite');
      tx.objectStore('documents').put(record, record.documentId);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  });
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('512x512 tiled CAS delta recovery checkpoints (>= 4 MP)', () => {
  const W = 2000;
  const H = 2000; // Exactly 4,000,000 px (4x4 grid of 512x512 tiles, 464px right/bottom edges)

  it('stores 512x512 tile grid, reads only dirty tiles via readLayerPixelsRegion, and restores bit-identically', async () => {
    const layer0 = createRasterLayer({ name: 'Photo', width: W, height: H });
    const layer1 = createRasterLayer({ name: 'Overlay', width: W, height: H });
    const pixels0 = makeSyntheticRaster(W, H, 17);
    const pixels1 = makeSyntheticRaster(W, H, 99);
    const doc1 = createDocument({ name: 'Delta photo', width: W, height: H, layers: [layer0, layer1] });

    let rev0 = 1;
    const rev1 = 1;
    let fullReadCount = 0;
    const regionCalls: PixelRect[] = [];

    const first = await saveTiledRecoverySession({
      document: doc1,
      tabId: 'tab-delta-1',
      viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: (layer) => {
        fullReadCount += 1;
        return { width: W, height: H, data: (layer.id === layer0.id ? pixels0 : pixels1).slice() };
      },
      readMaskPixels: () => null,
      readLayerPixelRevision: (layer) => `1:${W}x${H}:1:${layer.id === layer0.id ? rev0 : rev1}`,
      transferReadbackBuffers: true,
    });
    expect(first.status).toBe('saved');
    expect(fullReadCount).toBe(2);
    expect(first.writtenResources).toBe(32); // 16 tiles * 2 layers

    const offer1 = await loadRecoverySession('tab-delta-1');
    if (!offer1 || !isTiledRecoverySession(offer1)) throw new Error('Expected tiled offer');
    const tiles1 = offer1.layerResources[0]!.source!.tiles!;
    expect(offer1.layerResources[0]!.source!.tileSize).toBe(RECOVERY_CAS_TILE_SIZE);
    expect(offer1.layerResources[0]!.source!.contentHash).toBeUndefined();
    expect(tiles1.length).toBe(16);
    expect(tiles1[3]!.width).toBe(464); // right edge 2000 - 3*512
    expect(tiles1[15]!.height).toBe(464); // corner tile

    // Edit a 64x64 stroke strictly inside tile (1, 1): x=600..664, y=600..664
    const stroke1: PixelRect = { x: 600, y: 600, w: 64, h: 64 };
    paintRect(pixels0, W, stroke1, 23);
    rev0 = 2;
    fullReadCount = 0;
    regionCalls.length = 0;

    const second = await saveTiledRecoverySession({
      document: { ...doc1, revision: 2 },
      tabId: 'tab-delta-1',
      viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: (layer) => {
        fullReadCount += 1;
        return { width: W, height: H, data: (layer.id === layer0.id ? pixels0 : pixels1).slice() };
      },
      readLayerPixelsRegion: (layer, rect) => {
        regionCalls.push(rect);
        return readRegion(layer.id === layer0.id ? pixels0 : pixels1, W, rect);
      },
      readMaskPixels: () => null,
      readLayerPixelRevision: (layer) => `1:${W}x${H}:1:${layer.id === layer0.id ? rev0 : rev1}`,
      readLayerDirtyRect: (layer, prevRev) => (
        layer.id === layer0.id && prevRev === `1:${W}x${H}:1:1` ? stroke1 : null
      ),
      transferReadbackBuffers: true,
    });
    expect(second.status).toBe('saved');
    expect(fullReadCount).toBe(0);
    expect(regionCalls).toEqual([{ x: 512, y: 512, w: 512, h: 512 }]);
    expect(second.writtenResources).toBe(1);
    expect(second.reusedResources).toBe(16); // 15 unchanged tiles on layer0 + 1 unchanged layer1
    expect(second.collectedResources).toBe(1); // replaced tile (1, 1) GC'd

    const offer2 = await loadRecoverySession('tab-delta-1');
    if (!offer2 || !isTiledRecoverySession(offer2)) throw new Error('Expected tiled offer 2');
    const tiles2 = offer2.layerResources[0]!.source!.tiles!;
    let changedTiles = 0;
    for (let i = 0; i < 16; i += 1) {
      if (tiles2[i]!.contentHash !== tiles1[i]!.contentHash) {
        changedTiles += 1;
        expect([tiles2[i]!.column, tiles2[i]!.row]).toEqual([1, 1]);
      }
    }
    expect(changedTiles).toBe(1);
    expect(Number.isFinite(estimateTiledSessionBytes(offer2))).toBe(true);

    // Async restore parity
    const snapAsync = await loadTiledRecoverySnapshot(offer2);
    expect(snapAsync).not.toBeNull();
    const restored0 = await loadTiledRecoveryPixels(snapAsync!, offer2.layerResources[0]!.source!);
    const restored1 = await loadTiledRecoveryPixels(snapAsync!, offer2.layerResources[1]!.source!);
    expect(restored0).not.toBeNull();
    expect(restored1).not.toBeNull();
    assertPixelsBitIdentical(restored0!.data, pixels0);
    assertPixelsBitIdentical(restored1!.data, pixels1);
    snapAsync!.release();

    // Sync consume() parity
    const snapSync = await loadTiledRecoverySnapshot(offer2);
    expect(snapSync).not.toBeNull();
    const sync0 = snapSync!.consume(offer2.layerResources[0]!.source!);
    expect(sync0).not.toBeNull();
    assertPixelsBitIdentical(sync0!.data, pixels0);
    snapSync!.release();
  });

  it('handles boundary-straddling rects, corner edge tiles, empty rects, and large-rect / null-region fallbacks', async () => {
    const layer = createRasterLayer({ name: 'Canvas', width: W, height: H });
    const pixels = makeSyntheticRaster(W, H, 51);
    const doc = createDocument({ name: 'Edges', width: W, height: H, layers: [layer] });
    let rev = 1;

    await saveTiledRecoverySession({
      document: doc,
      tabId: 'tab-edges',
      viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: () => ({ width: W, height: H, data: pixels.slice() }),
      readMaskPixels: () => null,
      readLayerPixelRevision: () => `1:${W}x${H}:1:${rev}`,
    });

    // 1. Straddling the (512, 512) 4-tile corner
    const cornerStroke: PixelRect = { x: 480, y: 480, w: 64, h: 64 };
    paintRect(pixels, W, cornerStroke, 11);
    rev = 2;
    let regionReads: PixelRect[] = [];
    let fullReads = 0;

    let res = await saveTiledRecoverySession({
      document: { ...doc, revision: 2 },
      tabId: 'tab-edges',
      viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: () => { fullReads += 1; return { width: W, height: H, data: pixels.slice() }; },
      readLayerPixelsRegion: (_l, rect) => { regionReads.push(rect); return readRegion(pixels, W, rect); },
      readMaskPixels: () => null,
      readLayerPixelRevision: () => `1:${W}x${H}:1:${rev}`,
      readLayerDirtyRect: (_l, prev) => (prev === `1:${W}x${H}:1:1` ? cornerStroke : null),
    });
    expect(res.status).toBe('saved');
    expect(fullReads).toBe(0);
    expect(regionReads.length).toBe(4);
    expect(res.writtenResources).toBe(4);

    // 2. Corner edge tile (3, 3): 464x464
    const edgeStroke: PixelRect = { x: 1900, y: 1900, w: 64, h: 64 };
    paintRect(pixels, W, edgeStroke, 19);
    rev = 3;
    regionReads = [];
    res = await saveTiledRecoverySession({
      document: { ...doc, revision: 3 },
      tabId: 'tab-edges',
      viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: () => { fullReads += 1; return { width: W, height: H, data: pixels.slice() }; },
      readLayerPixelsRegion: (_l, rect) => { regionReads.push(rect); return readRegion(pixels, W, rect); },
      readMaskPixels: () => null,
      readLayerPixelRevision: () => `1:${W}x${H}:1:${rev}`,
      readLayerDirtyRect: (_l, prev) => (prev === `1:${W}x${H}:1:2` ? edgeStroke : null),
    });
    expect(res.status).toBe('saved');
    expect(fullReads).toBe(0);
    expect(regionReads).toEqual([{ x: 1536, y: 1536, w: 464, h: 464 }]);

    // 3. Empty dirty rect (e.g. mask-only regional edit) -> 0 reads, 0 writes
    rev = 4;
    regionReads = [];
    res = await saveTiledRecoverySession({
      document: { ...doc, revision: 4 },
      tabId: 'tab-edges',
      viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: () => { fullReads += 1; return { width: W, height: H, data: pixels.slice() }; },
      readLayerPixelsRegion: (_l, rect) => { regionReads.push(rect); return readRegion(pixels, W, rect); },
      readMaskPixels: () => null,
      readLayerPixelRevision: () => `1:${W}x${H}:1:${rev}`,
      readLayerDirtyRect: () => ({ x: 0, y: 0, w: 0, h: 0 }),
    });
    expect(res.status).toBe('saved');
    expect(fullReads).toBe(0);
    expect(regionReads.length).toBe(0);
    expect(res.writtenResources).toBe(0);

    // 4. Large dirty rect (> half of tiles) -> single full-layer readback, still reuses untouched tiles
    const largeRect: PixelRect = { x: 0, y: 0, w: 1600, h: 1500 }; // 12 of 16 tiles
    paintRect(pixels, W, largeRect, 7);
    rev = 5;
    regionReads = [];
    res = await saveTiledRecoverySession({
      document: { ...doc, revision: 5 },
      tabId: 'tab-edges',
      viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: () => { fullReads += 1; return { width: W, height: H, data: pixels.slice() }; },
      readLayerPixelsRegion: (_l, rect) => { regionReads.push(rect); return readRegion(pixels, W, rect); },
      readMaskPixels: () => null,
      readLayerPixelRevision: () => `1:${W}x${H}:1:${rev}`,
      readLayerDirtyRect: () => largeRect,
    });
    expect(res.status).toBe('saved');
    expect(fullReads).toBe(1);
    expect(regionReads.length).toBe(0);
    expect(res.writtenResources).toBe(12);
    expect(res.reusedResources).toBe(4);

    // 5. Region readback returning null -> falls back to full readback cleanly
    const tinyRect: PixelRect = { x: 10, y: 10, w: 32, h: 32 };
    paintRect(pixels, W, tinyRect, 5);
    rev = 6;
    fullReads = 0;
    res = await saveTiledRecoverySession({
      document: { ...doc, revision: 6 },
      tabId: 'tab-edges',
      viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: () => { fullReads += 1; return { width: W, height: H, data: pixels.slice() }; },
      readLayerPixelsRegion: () => null,
      readMaskPixels: () => null,
      readLayerPixelRevision: () => `1:${W}x${H}:1:${rev}`,
      readLayerDirtyRect: () => tinyRect,
    });
    expect(res.status).toBe('saved');
    expect(fullReads).toBe(1);
    expect(res.writtenResources).toBe(1);

    const stored = await loadRecoverySession('tab-edges');
    if (!stored || !isTiledRecoverySession(stored)) throw new Error('Expected stored');
    const snap = await loadTiledRecoverySnapshot(stored);
    const restored = await loadTiledRecoveryPixels(snap!, stored.layerResources[0]!.source!);
    assertPixelsBitIdentical(restored!.data, pixels);
    snap!.release();
  });

  it('reads an old-shape monolithic 4 MP CAS checkpoint unchanged and upgrades cleanly on next edit', async () => {
    const store = new IndexedDbTileStore({ reuseConnection: true });
    const layer = createRasterLayer({ name: 'Legacy Monolithic 4MP', width: W, height: H });
    const original = makeSyntheticRaster(W, H, 123);
    const encoded = encodeRecoveryPixelResource({ kind: 'rgba8', width: W, height: H, pixels: original });
    const tabId = 'tab-old-mono-4mp';
    const tileDocumentId = `recovery-v2/${tabId}`;
    const sourceId = `source/${layer.id}`;
    const doc = createDocument({ name: 'Old 4MP', width: W, height: H, layers: [layer] });

    await store.putResources([{
      contentHash: encoded.contentHash,
      format: encoded.format,
      width: W,
      height: H,
      rawByteLength: encoded.rawByteLength,
      byteLength: encoded.byteLength,
      compression: encoded.compression,
      compressedChecksum: encoded.compressedChecksum,
      data: new Blob([encoded.compressed! as unknown as BlobPart]),
      savedAt: 100,
    }]);
    await store.commitResourceDocument({
      documentId: tileDocumentId,
      estimatedBytes: encoded.byteLength + 1024,
      payload: {
        kind: 'tiled-v2',
        checkpointId: 'old-mono-ckpt',
        tabId,
        tileDocumentId,
        name: doc.name,
        width: W,
        height: H,
        layerCount: 1,
        savedAt: 100,
        viewport: { zoom: 1, panX: 0, panY: 0 },
        document: doc,
        layerResources: [{
          layerId: layer.id,
          source: {
            resourceId: sourceId,
            width: W,
            height: H,
            tileSize: 256,
            contentHash: encoded.contentHash,
            format: encoded.format,
            byteLength: encoded.byteLength,
          },
          mask: null,
        }],
        selectionResource: null,
      },
      resourceIds: [sourceId],
      resourceHashes: [encoded.contentHash],
      savedAt: 100,
      sessionKey: tabId,
      version: 1,
    }, [encoded.contentHash]);

    // Old monolithic 4 MP row reads unchanged through new code
    const oldOffer = await loadRecoverySession(tabId);
    if (!oldOffer || !isTiledRecoverySession(oldOffer)) throw new Error('Expected old monolithic offer');
    const oldSnap = await loadTiledRecoverySnapshot(oldOffer);
    expect(oldSnap).not.toBeNull();
    const oldPixels = await loadTiledRecoveryPixels(oldSnap!, oldOffer.layerResources[0]!.source!);
    assertPixelsBitIdentical(oldPixels!.data, original);
    oldSnap!.release();

    // Next edit upgrades seamlessly to 512x512 tiled CAS and reclaims old monolithic blob
    const edited = original.slice();
    paintRect(edited, W, { x: 20, y: 20, w: 64, h: 64 }, 41);
    const upgraded = await saveTiledRecoverySession({
      document: { ...doc, revision: 2 },
      tabId,
      viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: () => ({ width: W, height: H, data: edited.slice() }),
      readMaskPixels: () => null,
      readLayerPixelRevision: () => `1:${W}x${H}:1:2`,
    });
    expect(upgraded.status).toBe('saved');
    expect(upgraded.collectedResources).toBe(1); // old monolithic blob GC'd
    expect(await store.loadRecoveryResource(encoded.contentHash)).toBe('missing');

    const newOffer = await loadRecoverySession(tabId);
    if (!newOffer || !isTiledRecoverySession(newOffer)) throw new Error('Expected upgraded offer');
    expect(newOffer.layerResources[0]!.source!.tiles?.length).toBe(16);
    const newSnap = await loadTiledRecoverySnapshot(newOffer);
    const newPixels = await loadTiledRecoveryPixels(newSnap!, newOffer.layerResources[0]!.source!);
    assertPixelsBitIdentical(newPixels!.data, edited);
    newSnap!.release();
  });

  it('recovers prior checkpoint intact after an interrupted write between putResources and commitResourceDocument', async () => {
    const layer = createRasterLayer({ name: 'Crash', width: W, height: H });
    const v1 = makeSyntheticRaster(W, H, 7);
    const doc1 = createDocument({ name: 'V1', width: W, height: H, layers: [layer] });
    const tabId = 'tab-crash-mid';

    const saved1 = await saveTiledRecoverySession({
      document: doc1,
      tabId,
      viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: () => ({ width: W, height: H, data: v1.slice() }),
      readMaskPixels: () => null,
      readLayerPixelRevision: () => `1:${W}x${H}:1:1`,
    });
    expect(saved1.status).toBe('saved');

    const v2 = v1.slice();
    const stroke: PixelRect = { x: 600, y: 600, w: 64, h: 64 };
    paintRect(v2, W, stroke, 77);

    // Crash right after putResources succeeds, before commitResourceDocument commits metadata
    const commitSpy = vi.spyOn(IndexedDbTileStore.prototype, 'commitResourceDocument')
      .mockRejectedValueOnce(new Error('Simulated tab close before commit'));

    const failed2 = await saveTiledRecoverySession({
      document: { ...doc1, name: 'V2', revision: 2 },
      tabId,
      viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: () => ({ width: W, height: H, data: v2.slice() }),
      readLayerPixelsRegion: (_l, rect) => readRegion(v2, W, rect),
      readMaskPixels: () => null,
      readLayerPixelRevision: () => `1:${W}x${H}:1:2`,
      readLayerDirtyRect: () => stroke,
    });
    commitSpy.mockRestore();
    expect(failed2.status).toBe('failed');

    // Prior V1 checkpoint must still recover bit-identically and orphaned V2 tile must be cleaned up
    const keysAfterCrash = await new IndexedDbTileStore().listResourceKeys();
    expect(keysAfterCrash.size).toBe(16);

    const recovered = await loadRecoverySession(tabId);
    if (!recovered || !isTiledRecoverySession(recovered)) throw new Error('Expected V1 checkpoint');
    expect(recovered.name).toBe('V1');
    const snap = await loadTiledRecoverySnapshot(recovered);
    expect(snap).not.toBeNull();
    const restored = await loadTiledRecoveryPixels(snap!, recovered.layerResources[0]!.source!);
    assertPixelsBitIdentical(restored!.data, v1);
    snap!.release();
  });

  it('guard: collectReferencedResourceHashes retains shared tiles across tabs and GC sweeps only orphaned tiles', async () => {
    const layer = createRasterLayer({ name: 'Shared Grid', width: W, height: H });
    const basePixels = makeSyntheticRaster(W, H, 313);
    const editedPixels = basePixels.slice();
    const stroke: PixelRect = { x: 600, y: 600, w: 64, h: 64 };
    paintRect(editedPixels, W, stroke, 91);

    const docA = createDocument({ name: 'Tab A', width: W, height: H, layers: [layer] });
    const docB = createDocument({ name: 'Tab B', width: W, height: H, layers: [layer] });

    expect((await saveTiledRecoverySession({
      document: docA,
      tabId: 'tab-gc-a',
      viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: () => ({ width: W, height: H, data: basePixels.slice() }),
      readMaskPixels: () => null,
    })).status).toBe('saved');

    expect((await saveTiledRecoverySession({
      document: docB,
      tabId: 'tab-gc-b',
      viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: () => ({ width: W, height: H, data: editedPixels.slice() }),
      readMaskPixels: () => null,
    })).status).toBe('saved');

    const offerA = await loadRecoverySession('tab-gc-a') as StoredTiledSession;
    const offerB = await loadRecoverySession('tab-gc-b') as StoredTiledSession;
    const sharedHashes = offerA.layerResources[0]!.source!.tiles!.map((t) => t.contentHash);
    const uniqueTileB = offerB.layerResources[0]!.source!.tiles!.find(
      (t) => !sharedHashes.includes(t.contentHash),
    )!;
    expect(uniqueTileB).toBeDefined();

    // Strip record.resourceHashes on tab A so GC MUST traverse payload.layerResources[0].source.tiles!
    await rewriteDocumentRecord(offerA.tileDocumentId, (record) => {
      delete record.resourceHashes;
    });

    const store = new IndexedDbTileStore();
    const gc1 = await store.collectUnreferencedResources();
    expect(gc1.deletedCount).toBe(0);

    // Clearing tab B must delete ONLY tab B's unique edited tile while keeping all 16 tiles of tab A intact!
    expect(await clearRecoverySession('tab-gc-b')).toBe(true);
    const remainingKeys = await store.listResourceKeys();
    expect(remainingKeys.has(uniqueTileB.contentHash)).toBe(false);
    for (const hash of sharedHashes) {
      expect(remainingKeys.has(hash)).toBe(true);
    }

    const snapA = await loadTiledRecoverySnapshot(offerA);
    expect(snapA).not.toBeNull();
    const restoredA = await loadTiledRecoveryPixels(snapA!, offerA.layerResources[0]!.source!);
    assertPixelsBitIdentical(restoredA!.data, basePixels);
    snapA!.release();
  });

  it('refuses a tiled checkpoint when any single tile is missing or corrupted on disk', async () => {
    const layer = createRasterLayer({ name: 'Corrupt Check', width: W, height: H });
    const pixels = makeSyntheticRaster(W, H, 88);
    const doc = createDocument({ name: 'Integrity', width: W, height: H, layers: [layer] });
    await saveTiledRecoverySession({
      document: doc,
      tabId: 'tab-corrupt-tile',
      viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: () => ({ width: W, height: H, data: pixels.slice() }),
      readMaskPixels: () => null,
    });
    const offer = await loadRecoverySession('tab-corrupt-tile') as StoredTiledSession;
    const targetHash = offer.layerResources[0]!.source!.tiles![5]!.contentHash;

    // Corrupt tile 5 payload bytes in RESOURCE_STORE
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('gimpshop-tile-checkpoints');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('resources', 'readwrite');
        const store = tx.objectStore('resources');
        const getReq = store.get(targetHash);
        getReq.onsuccess = async () => {
          const rec = getReq.result as { data: Blob; byteLength: number };
          const bytes = new Uint8Array(await rec.data.arrayBuffer());
          bytes[bytes.length >> 1]! ^= 0xff;
          // Write corrupted bytes back in a new transaction since arrayBuffer() yielded
          const tx2 = db.transaction('resources', 'readwrite');
          tx2.objectStore('resources').put({ ...rec, data: new Blob([bytes]) }, targetHash);
          tx2.oncomplete = () => { db.close(); resolve(); };
          tx2.onabort = () => { db.close(); reject(tx2.error); };
        };
      };
    });

    // Eager decode (15.26 MiB <= 16 MiB) refuses corrupted tile immediately at snapshot admission
    await expect(loadTiledRecoverySnapshot(offer)).resolves.toBeNull();
  });

  it('skips one corrupt stored tiled row (tileSize 1, 32768x32768) without allocating or blocking healthy tabs', async () => {
    const healthyLayer = createRasterLayer({ name: 'Healthy', width: 64, height: 64 });
    const healthyDoc = createDocument({ name: 'Healthy', width: 64, height: 64, layers: [healthyLayer] });
    const bigLayer = createRasterLayer({ name: 'Big', width: W, height: H });
    const bigDoc = createDocument({ name: 'Big', width: W, height: H, layers: [bigLayer] });
    const pixels = makeSyntheticRaster(W, H, 7);
    expect((await saveTiledRecoverySession({
      document: healthyDoc,
      tabId: 'tab-healthy',
      viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: () => ({ width: 64, height: 64, data: new Uint8Array(64 * 64 * 4).fill(9) }),
      readMaskPixels: () => null,
    })).status).toBe('saved');
    expect((await saveTiledRecoverySession({
      document: bigDoc,
      tabId: 'tab-corrupt-grid',
      viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: () => ({ width: W, height: H, data: pixels.slice() }),
      readMaskPixels: () => null,
    })).status).toBe('saved');
    const big = await loadRecoverySession('tab-corrupt-grid') as StoredTiledSession;
    await rewriteDocumentRecord(big.tileDocumentId, (record) => {
      const source = record.payload.layerResources[0]!.source!;
      source.width = 32768;
      source.height = 32768;
      source.tileSize = 1;
    });

    const inventory = await readRecoveryInventory({ lockManager: null });
    expect(inventory.status).toBe('read');
    if (inventory.status !== 'read') return;
    const tabs = inventory.sessions.map((session) => session.tabId);
    expect(tabs).toContain('tab-healthy');
    expect(tabs).not.toContain('tab-corrupt-grid');
    await expect(loadRecoverySession('tab-corrupt-grid')).resolves.toBeNull();
  });
});

describe('Compositor per-layer recovery dirty-rect tracking', () => {
  function createMockCompositor() {
    interface MockCompositorHarness {
      disposed: boolean;
      isContextLost: () => boolean;
      resources: { getTexture: (id: string) => unknown };
      textureIdentityIds: WeakMap<object, number>;
      nextTextureIdentityId: number;
      sourceRevisions: Map<string, number>;
      recoveryRegionRuns: Map<string, unknown>;
      ops: { markLayerStale: () => void };
      isRenderedLayerId: () => boolean;
      invalidate: () => void;
      contentGeneration: number;
      pendingDirty: unknown;
      getLayerPixelRevisionToken: Compositor['getLayerPixelRevisionToken'];
      getLayerDirtyRectSince: Compositor['getLayerDirtyRectSince'];
      bumpLayerSourceRevisionRegion: (id: string, kind: 'layer' | 'mask', rect: PixelRect) => void;
      bumpLayerSourceRevision: (id: string) => void;
    }
    const compositor = Object.create(Compositor.prototype) as MockCompositorHarness;
    const tex = { width: 6000, height: 4000, storageMutationGeneration: 1 };
    compositor.disposed = false;
    compositor.isContextLost = () => false;
    compositor.resources = { getTexture: (id: string) => (id === 'L1' ? tex : null) };
    compositor.textureIdentityIds = new WeakMap();
    compositor.nextTextureIdentityId = 1;
    compositor.sourceRevisions = new Map([['L1', 1]]);
    compositor.recoveryRegionRuns = new Map();
    compositor.ops = { markLayerStale: () => {} };
    compositor.isRenderedLayerId = () => false;
    compositor.invalidate = () => {};
    compositor.contentGeneration = 0;
    compositor.pendingDirty = null;
    return { compositor, tex };
  }

  it('tracks dirty-rect unions across consecutive checkpoints, preserves superseded unions, and invalidates on non-regional edits', () => {
    const { compositor, tex } = createMockCompositor();
    const token1 = compositor.getLayerPixelRevisionToken('L1')!;
    expect(compositor.getLayerDirtyRectSince('L1', token1)).toEqual({ x: 0, y: 0, w: 0, h: 0 });

    // Two regional dabs before checkpoint 2 coalesce into their union
    compositor.bumpLayerSourceRevisionRegion('L1', 'layer', { x: 100, y: 200, w: 64, h: 64 });
    compositor.bumpLayerSourceRevisionRegion('L1', 'layer', { x: 150, y: 220, w: 50, h: 80 });
    const token2 = compositor.getLayerPixelRevisionToken('L1')!;
    expect(compositor.getLayerDirtyRectSince('L1', token1)).toEqual({ x: 100, y: 200, w: 100, h: 100 });

    // A new regional dab after token2 starts a fresh step
    compositor.bumpLayerSourceRevisionRegion('L1', 'layer', { x: 2000, y: 1500, w: 32, h: 32 });
    const token3 = compositor.getLayerPixelRevisionToken('L1')!;
    // Querying against committed token2 returns ONLY the new dab
    expect(compositor.getLayerDirtyRectSince('L1', token2)).toEqual({ x: 2000, y: 1500, w: 32, h: 32 });
    // Querying against older token1 (as if checkpoint 2 was superseded!) returns union of ALL dabs
    expect(compositor.getLayerDirtyRectSince('L1', token1)).toEqual({ x: 100, y: 200, w: 1932, h: 1332 });

    // Mask-only regional edit leaves color dirty rect empty
    compositor.bumpLayerSourceRevisionRegion('L1', 'mask', { x: 50, y: 50, w: 100, h: 100 });
    expect(compositor.getLayerDirtyRectSince('L1', token3)).toEqual({ x: 0, y: 0, w: 0, h: 0 });

    // Non-regional edit forces full-layer readback (null)
    compositor.bumpLayerSourceRevision('L1');
    expect(compositor.getLayerDirtyRectSince('L1', token3)).toBeNull();

    // New regional edit after full revision works against the new token
    const token4 = compositor.getLayerPixelRevisionToken('L1')!;
    compositor.bumpLayerSourceRevisionRegion('L1', 'layer', { x: 10, y: 10, w: 20, h: 20 });
    expect(compositor.getLayerDirtyRectSince('L1', token4)).toEqual({ x: 10, y: 10, w: 20, h: 20 });

    // Storage mutation invalidates dirty rect -> null
    tex.storageMutationGeneration = 2;
    expect(compositor.getLayerDirtyRectSince('L1', token4)).toBeNull();
  });
});
