import { IDBFactory, IDBKeyRange, IDBObjectStore } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi, afterEach } from 'vitest';

import { planDocumentGeometry } from '@/lib/document/documentGeometry';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import * as LayerModule from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import type { PixelBuffer } from '@/lib/export/exportFormats';
import { IndexedDbTileStore, extractRgbaTiles, type StoredRecoveryResourceRecord } from '@/lib/platform/tileStore';
import { writeLegacyTileDocument, type LegacyTileResourceFixture } from '@/lib/platform/legacyTileStore.testFixture';
import {
  MAX_DOCUMENT_VERSIONS,
  claimTileDeletion,
  deleteProjectWithTileIntegrity,
  loadProject,
  loadTileMaintenanceRecords,
  removeProjectDocument,
  pushProjectDocumentVersionIfCapacityV1,
  saveProject,
} from './libraryDb';
import {
  TILE_DELETE_LEASE_MS,
  TILE_EXPLICIT_DELETE_GRACE_MS,
  TILE_RETRY_BASE_MS,
} from './tileIntegrity';

import {
  MAX_PROJECT_SNAPSHOT_AGGREGATE_BYTES,
  MAX_PROJECT_SNAPSHOT_RECORD_BYTES,
  MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES,
  PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID,
  PROJECT_SNAPSHOT_TILE_DATABASE,
  assembleSnapshotPixelBuffer,
  assessProjectSnapshotCapacity,
  projectSnapshotStorageHeadroom,
  deleteProjectDocumentSnapshot,
  downsamplePixelBuffer,
  estimateProjectSnapshotBytes,
  loadProjectDocumentComposite,
  loadProjectDocumentFittedComposite,
  loadProjectDocumentSnapshotHeader,
  loadProjectDocumentSnapshotResource,
  loadProjectDocumentSnapshot,
  projectSnapshotLayerMaskResourceId,
  projectSnapshotLayerSourceResourceId,
  projectDocumentToFile,
  projectSnapshotBudgetError,
  reconcileProjectDocumentTileIntegrity,
  saveProjectDocumentSnapshot,
  saveProjectDocumentSnapshotDetailed,
  saveProjectDocumentSnapshotAtIdV1,
  prepareProjectDocumentSnapshot,
  savePreparedProjectDocumentSnapshot,
  savePreparedLinkedProjectDocumentSnapshots,
  discardFreshProjectDocumentSnapshotV1,
  ProjectSnapshotCapacityError,
  listProjectSnapshotCasHashes,
  snapshotBytesForRefs,
  withProjectSnapshotDeletionQueue,
} from './projectDocuments';
import { saveStreamingProjectDocumentSnapshotAtIdV1 } from './streamProjectDocument';
import { primeDeviceMemoryFromHost, resetDeviceMemoryForTests } from '@/lib/platform/deviceMemoryBudget';
import { installPlatformHost, webPlatformHost } from '@/lib/platform/host/platformHost';
import { StorageFullError } from '@/lib/platform/storageFullCopy';
import { loadSnapshotFittedComposite } from './projectSnapshotCompositeRead';
import { PROJECT_SNAPSHOT_RECORD_BYTES_MESSAGE } from './libraryRecordGuards';
import type { LibraryDocumentRef } from './types';
import { computeCompressedPayloadChecksum } from '@/lib/platform/recoveryResourceCodec';
import { setRecoveryResourceWorkerFactoryForTests, type RecoveryResourceWorkerLike } from '@/lib/platform/recoveryResourceClient';
import { whenResourceIntegrityChecksIdle } from '@/lib/platform/resourceIntegrityVerify';
import type { RecoveryResourceWorkerRequest, RecoveryResourceWorkerResponse } from '@/lib/platform/recoveryResourceWorkerProtocol';

function solidBuffer(width: number, height: number, seed: number): PixelBuffer {
  const data = new Uint8Array(width * height * 4);

  for (let index = 0; index < data.length; index += 1) {
    data[index] = (index * 7 + seed) % 256;
  }

  return { width, height, data };
}

function twoLayerDocument() {
  const background = createRasterLayer({ name: 'Background', width: 6, height: 4 });
  const overlay = createRasterLayer({ name: 'Overlay', width: 6, height: 4, hasMask: true });
  const document = createDocument({
    name: 'Snapshot Test',
    width: 6,
    height: 4,
    layers: [background, overlay],
  });

  const composite = solidBuffer(6, 4, 1);
  const sources = new Map<string, PixelBuffer>([
    [background.id, solidBuffer(6, 4, 30)],
    [overlay.id, solidBuffer(6, 4, 90)],
  ]);
  const masks = new Map<string, PixelBuffer>([[overlay.id, solidBuffer(6, 4, 200)]]);

  return { document, background, overlay, composite, sources, masks };
}

async function storeRawSnapshot(
  tileDocumentId: string,
  document: ReturnType<typeof createDocument>,
  resources: ReadonlyMap<string, PixelBuffer>,
  fidelity?: 'editable' | 'flattened',
): Promise<void> {
  const savedAt = 10;
  const saves: LegacyTileResourceFixture[] = [...resources].map(([resourceId, pixels]) => ({
    checkpoint: {
      documentId: tileDocumentId,
      height: pixels.height,
      layerId: resourceId,
      revision: document.revision,
      savedAt,
      tileSize: 256,
      width: pixels.width,
    },
    tiles: extractRgbaTiles(pixels.data, pixels.width, pixels.height),
  }));
  await writeLegacyTileDocument({
    documentId: tileDocumentId,
    estimatedBytes: [...resources].reduce((total, [, pixels]) => total + pixels.data.byteLength, 0),
    payload: fidelity === undefined
      ? { version: 1 as const, document }
      : { version: 1 as const, document, fidelity },
    resourceIds: saves.map((resource) => resource.checkpoint.layerId),
    savedAt,
    sessionKey: tileDocumentId,
    version: 1,
  }, saves, 'gimpshop-library-tiles');
}

/**
 * Fields present when snapshot v1 shipped. A stored v1 record without one is
 * corrupt rather than old; every field added later must be defaulted by the
 * reader because an older release could not have written it.
 */
const SNAPSHOT_V1_DOCUMENT_FIELDS: ReadonlySet<keyof Document> = new Set([
  'activeLayerId',
  'colorSettings',
  'dpi',
  'embeddedColorProfile',
  'guides',
  'height',
  'id',
  'layers',
  'name',
  'revision',
  'selection',
  'width',
]);

const snapshotDocumentFields = Object.keys(twoLayerDocument().document) as Array<keyof Document>;
const additiveSnapshotDocumentFields = snapshotDocumentFields.filter((field) => (
  !SNAPSHOT_V1_DOCUMENT_FIELDS.has(field)
));

describe('assembleSnapshotPixelBuffer', () => {
  it('reconstructs the exact RGBA buffer from extracted tiles', () => {
    const original = solidBuffer(5, 3, 11);
    const tiles = extractRgbaTiles(original.data, 5, 3, undefined, 2);
    const assembled = assembleSnapshotPixelBuffer(tiles, 5, 3, 2);

    expect(assembled.width).toBe(5);
    expect(assembled.height).toBe(3);
    expect(assembled.data).toEqual(original.data);
  });
});

describe('projectSnapshotBudgetError', () => {
  it('accepts a snapshot that fits both budgets', () => {
    expect(projectSnapshotBudgetError(1024, 1024)).toBeNull();
  });

  it('rejects a single snapshot larger than the per-record cap', () => {
    expect(projectSnapshotBudgetError(MAX_PROJECT_SNAPSHOT_RECORD_BYTES + 1, 0)).toBe(PROJECT_SNAPSHOT_RECORD_BYTES_MESSAGE);
  });

  it('rejects a snapshot that overflows the aggregate cap', () => {
    // Under the per-record cap, but the running aggregate pushes it over.
    const estimate = MAX_PROJECT_SNAPSHOT_RECORD_BYTES - 1;
    const aggregate = MAX_PROJECT_SNAPSHOT_AGGREGATE_BYTES - estimate + 1;
    expect(projectSnapshotBudgetError(estimate, aggregate)).toMatch(/aggregate/);
  });

  it('rejects a non-finite estimate', () => {
    expect(projectSnapshotBudgetError(Number.POSITIVE_INFINITY, 0)).toBe(PROJECT_SNAPSHOT_RECORD_BYTES_MESSAGE);
  });
});

describe('snapshot estimation and capacity', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
  });

  it('counts composite, raster sources, masks, selection, and profile metadata', () => {
    const base = twoLayerDocument();
    const profile = new Uint8Array([1, 2, 3, 4, 5, 6]);
    const selection = createSelectionFromMask(6, 4, new Float32Array(24).fill(0.5), 2);
    const enriched = { ...base.document, embeddedColorProfile: profile, selection };
    const stripped = { ...base.document, embeddedColorProfile: null, selection: null };
    const flattened = estimateProjectSnapshotBytes(enriched, 'flattened');
    const editable = estimateProjectSnapshotBytes(enriched, 'editable');

    expect(flattened).toBeGreaterThan(enriched.width * enriched.height * 4);
    expect(editable - flattened).toBe(6 * 4 * 4 * 3); // two raster sources + one mask
    expect(flattened - estimateProjectSnapshotBytes(stripped, 'flattened'))
      .toBeGreaterThanOrEqual(profile.byteLength + selection.data.byteLength);
  });

  it('admits 24 MP and 50 MP single-layer adjustment edits as editable, while offering flattened for huge multi-layer stacks', async () => {
    // 24 MP (6016×4016) single-layer photo with non-destructive adjustment layers.
    const base24 = createRasterLayer({ name: 'Photo 24MP', width: 6_016, height: 4_016 });
    const adjExposure = {
      ...createRasterLayer({ name: 'Exposure', width: 6_016, height: 4_016 }),
      type: 'adjustment' as const,
      adjustment: { type: 'exposure' as const, params: { exposure: 0.5, offset: 0, gammaCorrection: 1 } },
    };
    const doc24 = createDocument({
      name: '24MP Edit',
      width: 6_016,
      height: 4_016,
      layers: [base24, adjExposure as unknown as typeof base24],
    });
    const res24 = await assessProjectSnapshotCapacity(doc24, 'editable');
    expect(res24.requested.transientLimitExceeded).toBe(false);
    expect(res24.decision).toBe('save-requested');

    // 50.3 MP (5792×8688) single-layer photo with non-destructive adjustment layers.
    const base50 = createRasterLayer({ name: 'Photo 50MP', width: 5_792, height: 8_688 });
    const doc50 = createDocument({
      name: '50MP Edit',
      width: 5_792,
      height: 8_688,
      layers: [base50, { ...adjExposure, width: 5_792, height: 8_688 } as unknown as typeof base50],
    });
    const res50 = await assessProjectSnapshotCapacity(doc50, 'editable');
    expect(res50.requested.transientLimitExceeded).toBe(false);
    expect(res50.decision).toBe('save-requested');

    // Multi-layer stack exceeding the editable transient ceiling still offers flattened rather than silently downgrading.
    const multiLayers = Array.from({ length: 4 }, (_, index) =>
      createRasterLayer({ name: `Layer ${index}`, width: 5_792, height: 8_688 }),
    );
    const hugeMulti = createDocument({ name: 'Huge Stack', width: 5_792, height: 8_688, layers: multiLayers });
    const multiRes = await assessProjectSnapshotCapacity(hugeMulti, 'editable');
    expect(multiRes.requested.estimatedBytes).toBeGreaterThan(MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES);
    expect(multiRes.requested.transientLimitExceeded).toBe(true);
    expect(multiRes.flattenedAlternative?.canSave).toBe(true);
    expect(multiRes.decision).toBe('offer-flattened');
  });

  it('includes current aggregate tile residency in the capacity result', async () => {
    const first = twoLayerDocument();
    const saved = await saveProjectDocumentSnapshotDetailed({
      document: first.document,
      composite: first.composite,
      readLayerPixels: () => null,
    });
    const result = await assessProjectSnapshotCapacity(first.document, 'flattened');
    expect(result.aggregateBytes).toBe(saved.estimatedBytes);
    expect(result.requested.fidelity).toBe('flattened');
  });

  it('returns an explicit unavailable decision when durable storage is absent', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const result = await assessProjectSnapshotCapacity(twoLayerDocument().document, 'editable');
    expect(result).toMatchObject({
      decision: 'storage-unavailable',
      aggregateBytes: null,
      requested: { fidelity: 'editable', canSave: false },
    });
  });
});

describe('project document snapshots', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
  });

  it('round-trips document dimensions, composite, and per-layer pixel data', async () => {
    const { document, background, overlay, composite, sources, masks } = twoLayerDocument();

    const tileDocumentId = await saveProjectDocumentSnapshot({
      document,
      composite,
      readLayerPixels: (layer) => sources.get(layer.id) ?? null,
      readMaskPixels: (layer) => masks.get(layer.id) ?? null,
    });

    expect(tileDocumentId).toMatch(/^library-doc-/);

    const loaded = await loadProjectDocumentSnapshot(tileDocumentId);
    expect(loaded).not.toBeNull();
    expect(loaded?.fidelity).toBe('editable');
    expect(loaded?.document.width).toBe(6);
    expect(loaded?.document.height).toBe(4);
    expect(loaded?.document.layers.map((layer) => layer.id)).toEqual([background.id, overlay.id]);

    expect(loaded?.composite.data).toEqual(composite.data);
    expect(loaded?.layerPixels.get(background.id)?.data).toEqual(sources.get(background.id)?.data);
    expect(loaded?.layerPixels.get(overlay.id)?.data).toEqual(sources.get(overlay.id)?.data);
    expect(loaded?.maskPixels.get(overlay.id)?.data).toEqual(masks.get(overlay.id)?.data);
    expect(loaded?.maskPixels.has(background.id)).toBe(false);
  });

  it('gives back an 8-bit document from a version of a 16-bit photo that holds only 8-bit pixels', async () => {
    const { document, composite, sources, masks } = twoLayerDocument();
    const tileDocumentId = await saveProjectDocumentSnapshot({
      document: { ...document, bitDepth: 16 }, composite,
      readLayerPixels: (layer) => sources.get(layer.id) ?? null, readMaskPixels: (layer) => masks.get(layer.id) ?? null,
    });
    expect((await loadProjectDocumentSnapshot(tileDocumentId))?.document).not.toHaveProperty('bitDepth');
  });

  it('keeps the 16 bits and named selections of a photo, and falls back to its 8 bits', async () => {
    const { packDeepHalfPixelsAsRgba8, unpackDeepHalfPixelsFromRgba8 } = await import('./deepHalfPixelPack');
    const { createSelectionFromMask } = await import('@/model/Selection');
    const { createSavedSelection } = await import('@/model/SavedSelection');
    const { document, background, overlay, composite, sources, masks } = twoLayerDocument();
    const makeHalf = (w: number, h: number, seed: number) => {
      const data = new Uint16Array(w * h * 4);
      for (let i = 0; i < data.length; i += 4) {
        data[i] = 0x3555 + seed;
        data[i + 1] = 0x3666;
        data[i + 2] = 0x3777;
        data[i + 3] = 0x3c00;
      }
      return { width: w, height: h, data };
    };
    const deepById = new Map([
      [background.id, makeHalf(background.sourceSize.w, background.sourceSize.h, 1)],
      [overlay.id, makeHalf(overlay.sourceSize.w, overlay.sourceSize.h, 2)],
    ]);
    const bgHalf = deepById.get(background.id)!;
    const mask = new Float32Array(document.width * document.height).fill(1);
    const savedSel = createSavedSelection({ id: 'sel-1', name: 'Subject', selection: createSelectionFromMask(document.width, document.height, mask, 2) })!;
    const saved = await saveProjectDocumentSnapshotDetailed({
      document: { ...document, bitDepth: 16 },
      savedSelections: [savedSel],
      fidelity: 'editable',
      composite,
      readLayerPixels: (layer) => sources.get(layer.id) ?? null,
      readLayerDeepPixels: (layer) => {
        const half = deepById.get(layer.id);
        return half ? packDeepHalfPixelsAsRgba8(half) : null;
      },
      readMaskPixels: (layer) => masks.get(layer.id) ?? null,
    });
    expect(saved.storedDepth).toBe(16);
    const header = await loadProjectDocumentSnapshotHeader(saved.tileDocumentId);
    expect(header?.document.bitDepth).toBe(16);
    expect(header?.savedSelections?.map((s) => s.name)).toEqual(['Subject']);
    const bgDeepId = header?.layerDeepResourceIds?.get(background.id);
    expect(bgDeepId).toBeTruthy();
    const deepBuf = await loadProjectDocumentSnapshotResource(saved.tileDocumentId, bgDeepId!);
    const unpacked = deepBuf ? unpackDeepHalfPixelsFromRgba8(deepBuf, background.sourceSize.w, background.sourceSize.h) : null;
    expect(unpacked?.data).toEqual(bgHalf.data);
    const loaded = await loadProjectDocumentSnapshot(saved.tileDocumentId, Infinity);
    expect(loaded?.document.bitDepth).toBe(16);
    expect(loaded?.savedSelections?.map((s) => s.name)).toEqual(['Subject']);
    expect(loaded?.layerDeepPixels?.get(background.id)?.data).toEqual(packDeepHalfPixelsAsRgba8(bgHalf).data);

    // Two layers of 6 × 4 pixels take 384 bytes in 16 bits: with less room for them, or once one is gone, the photo is its 8-bit self.
    const inEightBits = async (maxDeepBytes?: number) => {
      const eight = await loadProjectDocumentSnapshot(saved.tileDocumentId, maxDeepBytes);
      expect(eight?.document).not.toHaveProperty('bitDepth');
      expect(eight?.layerDeepPixels).toBeUndefined();
      expect(eight?.layerPixels.get(background.id)?.data).toEqual(sources.get(background.id)?.data);
      expect(eight?.savedSelections).toHaveLength(1);
    };
    await inEightBits();
    await inEightBits(383);
    const store = new IndexedDbTileStore({ databaseName: 'gimpshop-library-tiles' });
    // A 16-bit copy is stored twice as wide as its layer.
    const contentHash = [...await store.listCasResourceHashes()].find((hash) => hash.startsWith('rgba8:12x4:'))!;
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open('gimpshop-library-tiles', 2);
      request.onsuccess = () => resolve(request.result);
    });
    await new Promise<void>((resolve) => {
      const removal = db.transaction('tiles', 'readwrite').objectStore('tiles').delete(`__cas__:${contentHash}`);
      removal.onsuccess = () => resolve();
    });
    db.close();
    await inEightBits(Infinity);
  });

  it('opens a version whose document says 16 bits without the mark that its pixels do as the 8 bits it holds', async () => {
    const { document, background, overlay, composite, sources, masks } = twoLayerDocument();
    await storeRawSnapshot('says-16', { ...document, bitDepth: 16 }, new Map([
      [PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID, composite],
      ...[background, overlay].map(({ id }) => [projectSnapshotLayerSourceResourceId(id), sources.get(id)!] as const),
      [projectSnapshotLayerMaskResourceId(overlay.id), masks.get(overlay.id)!],
    ]), 'editable');
    expect((await loadProjectDocumentSnapshotHeader('says-16'))?.document).not.toHaveProperty('bitDepth');
    expect((await loadProjectDocumentSnapshot('says-16', Infinity))?.fidelity).toBe('editable');
  });

  it('never refuses a photo for its 16-bit copies, and stores them for every pixel layer or for none', async () => {
    const { deepCopiesBytes, packDeepHalfPixelsAsRgba8 } = await import('./deepHalfPixelPack');
    const layers24mp = Array.from({ length: 4 }, (_, index) => createRasterLayer({
      id: `l-${index}`, name: `Layer ${index}`, width: 6000, height: 4000,
    }));
    const doc8 = createDocument({ name: 'Big8', width: 6000, height: 4000, layers: layers24mp, activeLayerId: layers24mp[0]!.id });
    expect((await assessProjectSnapshotCapacity({ ...doc8, bitDepth: 16 }, 'editable')).decision).toBe('save-requested');
    const eightBitBytes = estimateProjectSnapshotBytes(doc8, 'editable');
    expect(deepCopiesBytes(layers24mp, eightBitBytes)).toBeNull();
    expect(deepCopiesBytes(layers24mp.slice(1), eightBitBytes)).toBe(3 * 6000 * 4000 * 8);

    const { document, background, composite, sources, masks } = twoLayerDocument();
    const partialSaved = await saveProjectDocumentSnapshotDetailed({
      document: { ...document, bitDepth: 16 },
      fidelity: 'editable',
      composite,
      readLayerPixels: (layer) => sources.get(layer.id) ?? null,
      readLayerDeepPixels: (layer) => (layer.id === background.id
        ? packDeepHalfPixelsAsRgba8({ width: background.sourceSize.w, height: background.sourceSize.h, data: new Uint16Array(background.sourceSize.w * background.sourceSize.h * 4) })
        : null),
      readMaskPixels: (layer) => masks.get(layer.id) ?? null,
    });
    expect(partialSaved.storedDepth).toBeUndefined();
    const partialHeader = await loadProjectDocumentSnapshotHeader(partialSaved.tileDocumentId);
    expect(partialHeader?.document.bitDepth).toBeUndefined();
    expect(partialHeader?.layerDeepResourceIds).toBeUndefined();

    // Without a pixel layer there is nothing to copy, and the photo still edits in 16 bits.
    const groupOnly = createDocument({
      name: 'VectorOnly16', width: 6, height: 4, bitDepth: 16,
      layers: [{ ...createRasterLayer({ id: 'grp', name: 'Group', width: 6, height: 4 }), type: 'group' }],
      activeLayerId: 'grp',
    });
    const zeroSaved = await saveProjectDocumentSnapshotDetailed({
      document: groupOnly,
      fidelity: 'editable',
      composite,
      readLayerPixels: () => null,
    });
    expect(zeroSaved.storedDepth).toBe(16);
    expect((await loadProjectDocumentSnapshotHeader(zeroSaved.tileDocumentId))?.document.bitDepth).toBe(16);
  });

  it('retains source bytes in editable snapshots and accounts for them once', async () => {
    const { document, background, overlay, composite, sources, masks } = twoLayerDocument();
    background.smartObject = { version: 1, name: 'Preview', originalSourceId: 'embedded-library' };
    overlay.smartObject = { version: 1, name: 'Preview', originalSourceId: 'embedded-library' };
    document.originalEmbeddedSources = { 'embedded-library': new Blob([new Uint8Array([4, 5, 6])]) };
    const before = estimateProjectSnapshotBytes(document, 'editable');
    document.originalEmbeddedSources = { 'embedded-library': new Blob([new Uint8Array(10)]) };
    expect(estimateProjectSnapshotBytes(document, 'editable') - before).toBe(7);
    document.originalEmbeddedSources = { 'embedded-library': new Blob([new Uint8Array([4, 5, 6])]) };
    const id = await saveProjectDocumentSnapshot({ document, composite, readLayerPixels: (layer) => sources.get(layer.id) ?? null, readMaskPixels: (layer) => masks.get(layer.id) ?? null });
    const loaded = await loadProjectDocumentSnapshot(id);
    expect(loaded?.document.layers.map(layer => layer.smartObject?.originalSourceId)).toEqual(['embedded-library', 'embedded-library']);
    expect([...new Uint8Array(await loaded!.document.originalEmbeddedSources['embedded-library']!.arrayBuffer())]).toEqual([4, 5, 6]);
  });

  it('normalizes a compatibility writer with incomplete resources to one flattened layer', async () => {
    const { document, background, overlay, composite, sources } = twoLayerDocument();

    const tileDocumentId = await saveProjectDocumentSnapshot({
      document,
      composite,
      readLayerPixels: (layer) => (layer.id === background.id ? sources.get(layer.id) ?? null : null),
    });

    const loaded = await loadProjectDocumentSnapshot(tileDocumentId);
    expect(loaded?.fidelity).toBe('flattened');
    expect(loaded?.document.layers).toHaveLength(1);
    expect(loaded?.document.layers[0]?.type).toBe('raster');
    const flatLayerId = loaded?.document.layers[0]?.id;
    expect(flatLayerId).toBeTruthy();
    expect(loaded?.layerPixels.get(flatLayerId ?? '')?.data).toEqual(composite.data);
    expect(loaded?.layerPixels.has(background.id)).toBe(false);
    expect(loaded?.layerPixels.has(overlay.id)).toBe(false);
  });

  it('defaults literal legacy editable and flattened snapshots without annotations, LUT assets, or layout frames', async () => {
    const { document, background, overlay, composite, sources, masks } = twoLayerDocument();
    const legacy = { ...document } as Partial<typeof document>;
    delete legacy.annotations;
    delete legacy.lutAssets;
    delete legacy.layoutFrames;
    await storeRawSnapshot('legacy-lut-editable', legacy as typeof document, new Map([
      [PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID, composite],
      [projectSnapshotLayerSourceResourceId(background.id), sources.get(background.id)!],
      [projectSnapshotLayerSourceResourceId(overlay.id), sources.get(overlay.id)!],
      [projectSnapshotLayerMaskResourceId(overlay.id), masks.get(overlay.id)!],
    ]), 'editable');
    await storeRawSnapshot('legacy-lut-flat', legacy as typeof document, new Map([[PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID, composite]]), 'flattened');

    const editableHeader = await loadProjectDocumentSnapshotHeader('legacy-lut-editable');
    const flattenedHeader = await loadProjectDocumentSnapshotHeader('legacy-lut-flat');
    const editable = await loadProjectDocumentSnapshot('legacy-lut-editable');
    const flattened = await loadProjectDocumentSnapshot('legacy-lut-flat');
    expect(editableHeader!.document.annotations).toEqual([]);
    expect(flattenedHeader!.document.annotations).toEqual([]);
    expect(editable!.document.annotations).toEqual([]);
    expect(flattened!.document.annotations).toEqual([]);
    expect(Object.getPrototypeOf(editable!.document.lutAssets)).toBeNull();
    expect(Object.getPrototypeOf(flattened!.document.lutAssets)).toBeNull();
    expect(editable!.document.lutAssets).toEqual({});
    expect(flattened!.document.lutAssets).toEqual({});
    expect(editable!.document.layoutFrames).toEqual([]);
    expect(flattened!.document.layoutFrames).toEqual([]);
    // Canvas Size, Image Size, Rotate, Flip, and Crop all call this planner;
    // its annotation mapping is intentionally unguarded after publication.
    expect(planDocumentGeometry(editable!.document, {
      kind: 'resize-canvas',
      width: 8,
      height: 8,
      anchor: 'top-left',
    })).toMatchObject({ kind: 'planned' });
  });

  it('enumerates every additive document field through the current constructor shape', () => {
    expect(additiveSnapshotDocumentFields).toEqual(expect.arrayContaining([
      'annotations',
      'layoutFrames',
      'lutAssets',
    ]));
    expect(snapshotDocumentFields.length).toBeGreaterThanOrEqual(15);
  });

  it.each(additiveSnapshotDocumentFields)(
    'defaults stored v1 document field %s through header and full snapshot loads',
    async (field) => {
      const { document, background, overlay, composite, sources, masks } = twoLayerDocument();
      const storedDocument = { ...document } as Partial<Document>;
      delete storedDocument[field];
      const tileDocumentId = `legacy-missing-${field}`;
      await storeRawSnapshot(tileDocumentId, storedDocument as Document, new Map([
        [PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID, composite],
        [projectSnapshotLayerSourceResourceId(background.id), sources.get(background.id)!],
        [projectSnapshotLayerSourceResourceId(overlay.id), sources.get(overlay.id)!],
        [projectSnapshotLayerMaskResourceId(overlay.id), masks.get(overlay.id)!],
      ]), 'editable');

      const header = await loadProjectDocumentSnapshotHeader(tileDocumentId);
      const loaded = await loadProjectDocumentSnapshot(tileDocumentId);
      expect(
        header?.document[field],
        `The snapshot header left additive field "${field}" undefined.`,
      ).toBeDefined();
      expect(
        loaded?.document[field],
        `The full snapshot load left additive field "${field}" undefined.`,
      ).toBeDefined();
    },
  );

  it('classifies a complete legacy v1 resource inventory as editable', async () => {
    const { document, background, overlay, composite, sources, masks } = twoLayerDocument();
    const tileDocumentId = 'legacy-editable';
    await storeRawSnapshot(tileDocumentId, document, new Map([
      [PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID, composite],
      [projectSnapshotLayerSourceResourceId(background.id), sources.get(background.id)!],
      [projectSnapshotLayerSourceResourceId(overlay.id), sources.get(overlay.id)!],
      [projectSnapshotLayerMaskResourceId(overlay.id), masks.get(overlay.id)!],
    ]));

    const loaded = await loadProjectDocumentSnapshot(tileDocumentId);
    expect(loaded?.fidelity).toBe('editable');
    expect(loaded?.document.layers.map((layer) => layer.id)).toEqual([background.id, overlay.id]);
    expect(loaded?.layerPixels.get(overlay.id)?.data).toEqual(sources.get(overlay.id)?.data);
    expect(loaded?.maskPixels.get(overlay.id)?.data).toEqual(masks.get(overlay.id)?.data);
  });

  it.each([
    ['composite-only', false],
    ['partially populated', true],
  ])('classifies a %s legacy v1 snapshot as flattened', async (suffix, includeOneSource) => {
    const { document, background, composite, sources } = twoLayerDocument();
    const tileDocumentId = `legacy-flat-${suffix}`;
    const resources = new Map<string, PixelBuffer>([[PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID, composite]]);
    if (includeOneSource) {
      resources.set(projectSnapshotLayerSourceResourceId(background.id), sources.get(background.id)!);
    }
    await storeRawSnapshot(tileDocumentId, document, resources);

    const loaded = await loadProjectDocumentSnapshot(tileDocumentId);
    expect(loaded?.fidelity).toBe('flattened');
    expect(loaded?.document.layers).toHaveLength(1);
    expect(loaded?.layerPixels.get(loaded.document.layers[0]!.id)?.data).toEqual(composite.data);
  });

  it('rejects an explicit editable snapshot whose resource inventory is incomplete', async () => {
    const { document, composite } = twoLayerDocument();
    await storeRawSnapshot(
      'modern-editable-corrupt',
      document,
      new Map([[PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID, composite]]),
      'editable',
    );

    await expect(loadProjectDocumentSnapshotHeader('modern-editable-corrupt'))
      .rejects.toThrow(/required layer resources are missing/);
    await expect(loadProjectDocumentSnapshot('modern-editable-corrupt'))
      .rejects.toThrow(/required layer resources are missing/);
  });

  it('normalizes explicit flattened snapshots while preserving document metadata and selection', async () => {
    const { document, composite } = twoLayerDocument();
    const selection = createSelectionFromMask(6, 4, new Float32Array(24).fill(0.25), 3);
    const enriched = {
      ...document,
      name: 'Preserved Name',
      dpi: 144,
      guides: [{ id: 'guide-1', orientation: 'vertical' as const, position: 2.5 }],
      annotations: [{ id: 'annotation-1', x: 3, y: 2, text: 'Review this edge', createdAt: 123 }],
      embeddedColorProfile: new Uint8Array([9, 8, 7, 6]),
      colorSettings: {
        ...document.colorSettings,
        sourceProfile: { ...document.colorSettings.sourceProfile, name: 'Proof Profile' },
      },
      selection,
    };
    await storeRawSnapshot(
      'modern-flat',
      enriched,
      new Map([[PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID, composite]]),
      'flattened',
    );

    const loaded = await loadProjectDocumentSnapshot('modern-flat');
    const header = await loadProjectDocumentSnapshotHeader('modern-flat');
    expect(loaded?.fidelity).toBe('flattened');
    expect(header?.document.annotations).toEqual(enriched.annotations);
    expect(loaded?.document).toMatchObject({
      name: 'Preserved Name',
      width: 6,
      height: 4,
      dpi: 144,
      guides: enriched.guides,
      annotations: enriched.annotations,
      colorSettings: enriched.colorSettings,
      selection,
    });
    expect(loaded?.document.embeddedColorProfile).toEqual(enriched.embeddedColorProfile);
    expect(loaded?.document.layers).toHaveLength(1);
    const flatLayer = loaded!.document.layers[0]!;
    expect(loaded?.layerPixels.get(flatLayer.id)).toBe(loaded?.composite);
    expect(loaded?.layerPixels.get(flatLayer.id)?.data).toEqual(composite.data);
  });

  it('reads snapshot headers and one resource at a time', async () => {
    const { document, background, composite, sources } = twoLayerDocument();
    const saved = await saveProjectDocumentSnapshotDetailed({
      document,
      composite,
      readLayerPixels: (layer) => sources.get(layer.id) ?? null,
    });

    const header = await loadProjectDocumentSnapshotHeader(saved.tileDocumentId);
    expect(header?.fidelity).toBe('flattened');
    expect(header?.compositeResource).toMatchObject({
      contentHash: expect.stringMatching(/^rgba8:/u), width: composite.width, height: composite.height,
    });
    const flatLayerId = header?.document.layers[0]?.id ?? '';
    expect(header?.layerSourceResourceIds.get(flatLayerId)).toBe(PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID);
    expect((await loadProjectDocumentSnapshotResource(
      saved.tileDocumentId,
      PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID,
    ))?.data).toEqual(composite.data);
    expect(await loadProjectDocumentSnapshotResource(
      saved.tileDocumentId,
      projectSnapshotLayerSourceResourceId(background.id),
    )).not.toBeNull();
    expect(await loadProjectDocumentSnapshotResource(saved.tileDocumentId, 'missing')).toBeNull();
    expect(await loadProjectDocumentSnapshotResource(
      saved.tileDocumentId, PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID, composite.width * composite.height - 1,
    )).toBeNull();
    expect((await loadProjectDocumentSnapshotResource(
      saved.tileDocumentId, PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID, composite.width * composite.height,
    ))?.data).toEqual(composite.data);
  });

  it('reuses a staged source only for the content hash in the current snapshot manifest', async () => {
    const { document, composite, sources } = twoLayerDocument();
    const save = (pixels: PixelBuffer) => saveProjectDocumentSnapshotDetailed({
      document, composite: pixels, readLayerPixels: layer => sources.get(layer.id) ?? null,
    });
    const first = await save(composite);
    const newer = solidBuffer(composite.width, composite.height, 80);
    const second = await save(newer);
    const cached = new Map<string, PixelBuffer>();
    const cache = {
      take(hash: string) { const pixels = cached.get(hash); cached.delete(hash); return pixels; },
      remember(hash: string, pixels: PixelBuffer) { cached.set(hash, pixels); },
    };
    const read = (id: string) => loadProjectDocumentSnapshotResource(id, PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID, undefined, cache);
    const original = await read(first.tileDocumentId);
    expect(original?.data).toEqual(composite.data);
    expect(await read(first.tileDocumentId)).toBe(original);
    expect((await read(second.tileDocumentId))?.data).toEqual(newer.data);
  });

  it('retains a fitted composite source for the later full-size read and checks its live manifest', async () => {
    const { document, composite, sources } = twoLayerDocument();
    const saved = await saveProjectDocumentSnapshotDetailed({
      document, composite, readLayerPixels: layer => sources.get(layer.id) ?? null,
    });
    const cached = new Map<string, PixelBuffer>();
    const take = vi.fn((hash: string) => { const pixels = cached.get(hash); cached.delete(hash); return pixels; });
    const remember = vi.fn((hash: string, pixels: PixelBuffer) => { cached.set(hash, pixels); });
    const cache = { take, remember };
    const fitted = await loadProjectDocumentFittedComposite(saved.tileDocumentId, 3, cache);
    expect(fitted?.pixels).toEqual(downsamplePixelBuffer(composite, 3));
    const original = [...cached.values()][0];
    expect(original?.data).toEqual(composite.data);
    expect(await loadProjectDocumentFittedComposite(saved.tileDocumentId, 3, cache)).toEqual(fitted);
    expect(cached.size).toBe(1);
    expect(await loadProjectDocumentSnapshotResource(saved.tileDocumentId, PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID, undefined, cache)).toBe(original);
    expect(take).toHaveBeenCalledTimes(3);
    expect(remember).toHaveBeenCalledTimes(2);
    cache.remember('irrelevant', original!);
    await deleteProjectDocumentSnapshot(saved.tileDocumentId);
    expect(await loadProjectDocumentFittedComposite(saved.tileDocumentId, 3, cache)).toBeNull();
  });

  it('rejects a composite whose dimensions disagree with the document', async () => {
    const { document, sources } = twoLayerDocument();

    await expect(
      saveProjectDocumentSnapshot({
        document,
        composite: solidBuffer(6, 5, 1),
        readLayerPixels: (layer) => sources.get(layer.id) ?? null,
      }),
    ).rejects.toThrow(/composite/);
  });

  it('deletes a snapshot and cascades its tiles', async () => {
    const { document, composite, sources, masks } = twoLayerDocument();

    const tileDocumentId = await saveProjectDocumentSnapshot({
      document,
      composite,
      readLayerPixels: (layer) => sources.get(layer.id) ?? null,
      readMaskPixels: (layer) => masks.get(layer.id) ?? null,
    });

    await deleteProjectDocumentSnapshot(tileDocumentId);

    expect(await loadProjectDocumentSnapshot(tileDocumentId)).toBeNull();

    // No manifest or tile rows for this document survive the cascade.
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('gimpshop-library-tiles', 2);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    expect(db.version).toBe(2);
    const remainingTileKeys = await new Promise<IDBValidKey[]>((resolve, reject) => {
      const request = db.transaction('tiles', 'readonly').objectStore('tiles').getAllKeys();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    expect(remainingTileKeys.filter((key) => typeof key === 'string' && key.startsWith(`${tileDocumentId}:`))).toHaveLength(0);
  });

  it('reclaims a deleted project snapshot from aggregate residency in the same session', async () => {
    const fixture = twoLayerDocument();
    const savedHead = await saveProjectDocumentSnapshotDetailed({
      document: fixture.document,
      composite: fixture.composite,
      readLayerPixels: (layer) => fixture.sources.get(layer.id) ?? null,
    });
    const savedVersion = await saveProjectDocumentSnapshotDetailed({
      document: fixture.document,
      composite: fixture.composite,
      readLayerPixels: (layer) => fixture.sources.get(layer.id) ?? null,
    });
    const ref: LibraryDocumentRef = {
      id: 'ref-delete-residency',
      title: 'Snapshot',
      width: fixture.document.width,
      height: fixture.document.height,
      layerCount: fixture.document.layers.length,
      thumbnail: null,
      source: { kind: 'snapshot', tileDocumentId: savedHead.tileDocumentId },
      storageBytes: savedHead.estimatedBytes,
      versions: [{
        id: 'version-delete-residency',
        tileDocumentId: savedVersion.tileDocumentId,
        savedAt: 9,
        estimatedBytes: savedVersion.estimatedBytes,
        revisionAtSave: 1,
      }],
      addedAt: 10,
    };
    await saveProject({
      id: 'project-delete-residency',
      name: 'Delete residency',
      createdAt: 10,
      updatedAt: 10,
      documents: [ref],
    });

    expect((await assessProjectSnapshotCapacity(fixture.document, 'flattened')).aggregateBytes)
      .toBe(savedHead.estimatedBytes + savedVersion.estimatedBytes);

    await deleteProjectWithTileIntegrity('project-delete-residency');

    expect(await snapshotBytesForRefs([ref])).toBe(0);
    expect((await assessProjectSnapshotCapacity(fixture.document, 'flattened')).aggregateBytes)
      .toBe(0);
    expect(await loadProjectDocumentSnapshot(savedHead.tileDocumentId)).toBeNull();
    expect(await loadProjectDocumentSnapshot(savedVersion.tileDocumentId)).toBeNull();
    expect(await loadTileMaintenanceRecords()).toEqual([]);
  });

  it('keeps a shared snapshot until the final project reference is deleted', async () => {
    const fixture = twoLayerDocument();
    const saved = await saveProjectDocumentSnapshotDetailed({
      document: fixture.document,
      composite: fixture.composite,
      readLayerPixels: (layer) => fixture.sources.get(layer.id) ?? null,
    });
    const sharedRef = (id: string): LibraryDocumentRef => ({
      id,
      title: 'Shared snapshot',
      width: fixture.document.width,
      height: fixture.document.height,
      layerCount: fixture.document.layers.length,
      thumbnail: null,
      source: { kind: 'snapshot', tileDocumentId: saved.tileDocumentId },
      storageBytes: saved.estimatedBytes,
      addedAt: 10,
    });
    await saveProject({
      id: 'project-shared-a',
      name: 'Shared A',
      createdAt: 10,
      updatedAt: 10,
      documents: [sharedRef('shared-a')],
    });
    await saveProject({
      id: 'project-shared-b',
      name: 'Shared B',
      createdAt: 10,
      updatedAt: 10,
      documents: [sharedRef('shared-b')],
    });

    await deleteProjectWithTileIntegrity('project-shared-a', 100);
    expect(await loadProjectDocumentSnapshot(saved.tileDocumentId)).not.toBeNull();
    expect(await loadTileMaintenanceRecords()).toEqual([]);

    await deleteProjectWithTileIntegrity('project-shared-b', 101);
    expect(await loadProjectDocumentSnapshot(saved.tileDocumentId)).toBeNull();
    expect(await loadTileMaintenanceRecords()).toEqual([]);
  });

  it('owns eager deletion before a competing maintenance worker can lease it', async () => {
    const fixture = twoLayerDocument();
    const saved = await saveProjectDocumentSnapshotDetailed({
      document: fixture.document,
      composite: fixture.composite,
      readLayerPixels: (layer) => fixture.sources.get(layer.id) ?? null,
    });
    const ref: LibraryDocumentRef = {
      id: 'ref-delete-lease-race',
      title: 'Snapshot',
      width: fixture.document.width,
      height: fixture.document.height,
      layerCount: fixture.document.layers.length,
      thumbnail: null,
      source: { kind: 'snapshot', tileDocumentId: saved.tileDocumentId },
      storageBytes: saved.estimatedBytes,
      addedAt: 10,
    };
    await saveProject({
      id: 'project-delete-lease-race',
      name: 'Delete lease race',
      createdAt: 10,
      updatedAt: 10,
      documents: [ref],
    });

    let competingClaim: Awaited<ReturnType<typeof claimTileDeletion>> | undefined;
    let intercepted = false;
    const navigatorMock: {
      locks?: { request<T>(name: string, callback: () => Promise<T>): Promise<T> };
    } = {};
    const locks = {
      request: async <T,>(_name: string, callback: () => Promise<T>): Promise<T> => {
        const result = await callback();
        if (!intercepted) {
          intercepted = true;
          navigatorMock.locks = undefined;
          competingClaim = await claimTileDeletion('competing-worker', 100);
          navigatorMock.locks = locks;
        }
        return result;
      },
    };
    navigatorMock.locks = locks;
    vi.stubGlobal('navigator', navigatorMock);
    try {
      await deleteProjectWithTileIntegrity('project-delete-lease-race', 100);
    } finally {
      vi.stubGlobal('navigator', undefined);
    }

    expect(competingClaim).toBeNull();
    expect(await loadProjectDocumentSnapshot(saved.tileDocumentId)).toBeNull();
    expect(await loadTileMaintenanceRecords()).toEqual([]);
  });

  it('mints eager deletion leases only after the snapshot mutation queue reaches the delete', async () => {
    const fixture = twoLayerDocument();
    const saved = await saveProjectDocumentSnapshotDetailed({
      document: fixture.document,
      composite: fixture.composite,
      readLayerPixels: (layer) => fixture.sources.get(layer.id) ?? null,
    });
    const ref: LibraryDocumentRef = {
      id: 'ref-delete-queue-lease',
      title: 'Snapshot',
      width: fixture.document.width,
      height: fixture.document.height,
      layerCount: fixture.document.layers.length,
      thumbnail: null,
      source: { kind: 'snapshot', tileDocumentId: saved.tileDocumentId },
      storageBytes: saved.estimatedBytes,
      addedAt: 10,
    };
    await saveProject({
      id: 'project-delete-queue-lease',
      name: 'Delete queue lease',
      createdAt: 10,
      updatedAt: 10,
      documents: [ref],
    });

    let releaseQueue: (() => void) | undefined;
    let markQueueEntered: (() => void) | undefined;
    const queueEntered = new Promise<void>((resolve) => {
      markQueueEntered = resolve;
    });
    const queueGate = new Promise<void>((resolve) => {
      releaseQueue = resolve;
    });
    const blocker = withProjectSnapshotDeletionQueue(async () => {
      markQueueEntered?.();
      await queueGate;
    });
    await queueEntered;

    let clock = 100;
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => clock);
    try {
      const deletion = deleteProjectWithTileIntegrity('project-delete-queue-lease', clock);
      await Promise.resolve();
      clock += TILE_DELETE_LEASE_MS + 1;

      expect(await loadProject('project-delete-queue-lease')).not.toBeNull();
      expect(await loadTileMaintenanceRecords()).toEqual([]);

      releaseQueue?.();
      await blocker;
      await expect(deletion).resolves.toMatchObject({ id: 'project-delete-queue-lease' });
    } finally {
      releaseQueue?.();
      nowSpy.mockRestore();
    }

    expect(await loadProjectDocumentSnapshot(saved.tileDocumentId)).toBeNull();
    expect(await loadTileMaintenanceRecords()).toEqual([]);
  });

  it('deletes a project’s pictures together while their claims hold', async () => {
    const fixture = twoLayerDocument();
    const saved = await Promise.all(Array.from({ length: 3 }, () => saveProjectDocumentSnapshotDetailed({
      document: fixture.document,
      composite: fixture.composite,
      readLayerPixels: (layer) => fixture.sources.get(layer.id) ?? null,
    })));
    const [head, firstVersion, secondVersion] = saved;
    if (!head || !firstVersion || !secondVersion) throw new Error('Expected three saved snapshots.');
    const ref: LibraryDocumentRef = {
      id: 'ref-delete-renew-claims',
      title: 'Snapshot',
      width: fixture.document.width,
      height: fixture.document.height,
      layerCount: fixture.document.layers.length,
      thumbnail: null,
      source: { kind: 'snapshot', tileDocumentId: head.tileDocumentId },
      storageBytes: head.estimatedBytes,
      versions: [
        {
          id: 'renew-version-1',
          tileDocumentId: firstVersion.tileDocumentId,
          savedAt: 8,
          estimatedBytes: firstVersion.estimatedBytes,
          revisionAtSave: 1,
        },
        {
          id: 'renew-version-2',
          tileDocumentId: secondVersion.tileDocumentId,
          savedAt: 9,
          estimatedBytes: secondVersion.estimatedBytes,
          revisionAtSave: 1,
        },
      ],
      addedAt: 10,
    };
    await saveProject({
      id: 'project-delete-renew-claims',
      name: 'Delete renew claims',
      createdAt: 10,
      updatedAt: 10,
      documents: [ref],
    });

    let clock = 100;
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => clock);
    const originalDelete = IndexedDbTileStore.prototype.deleteDocuments;
    const competingClaims: Awaited<ReturnType<typeof claimTileDeletion>>[] = [];
    const deletedTogether: number[] = [];
    const deleteSpy = vi.spyOn(IndexedDbTileStore.prototype, 'deleteDocuments')
      .mockImplementation(async function (this: IndexedDbTileStore, tileDocumentIds: readonly string[]): Promise<void> {
        deletedTogether.push(tileDocumentIds.length);
        await originalDelete.call(this, tileDocumentIds);
        clock += Math.floor(TILE_DELETE_LEASE_MS * 0.6);
        competingClaims.push(await claimTileDeletion('competing-renewal-worker', clock));
      });
    try {
      await deleteProjectWithTileIntegrity('project-delete-renew-claims', clock);
    } finally {
      deleteSpy.mockRestore();
      nowSpy.mockRestore();
    }

    expect(deletedTogether).toEqual([3]);
    expect(competingClaims).toEqual([null]);
    await expect(Promise.all(saved.map(({ tileDocumentId }) => (
      loadProjectDocumentSnapshot(tileDocumentId)
    )))).resolves.toEqual([null, null, null]);
    expect(await loadTileMaintenanceRecords()).toEqual([]);
  });

  it('does not drain unrelated due maintenance during a project delete', async () => {
    const fixture = twoLayerDocument();
    const unrelated = await saveProjectDocumentSnapshotDetailed({
      document: fixture.document,
      composite: fixture.composite,
      readLayerPixels: (layer) => fixture.sources.get(layer.id) ?? null,
    });
    const target = await saveProjectDocumentSnapshotDetailed({
      document: fixture.document,
      composite: fixture.composite,
      readLayerPixels: (layer) => fixture.sources.get(layer.id) ?? null,
    });
    const refFor = (id: string, tileDocumentId: string, estimatedBytes: number): LibraryDocumentRef => ({
      id,
      title: 'Snapshot',
      width: fixture.document.width,
      height: fixture.document.height,
      layerCount: fixture.document.layers.length,
      thumbnail: null,
      source: { kind: 'snapshot', tileDocumentId },
      storageBytes: estimatedBytes,
      addedAt: 10,
    });
    await saveProject({
      id: 'project-unrelated-maintenance',
      name: 'Unrelated maintenance',
      createdAt: 10,
      updatedAt: 10,
      documents: [refFor('unrelated-ref', unrelated.tileDocumentId, unrelated.estimatedBytes)],
    });
    await removeProjectDocument('project-unrelated-maintenance', 'unrelated-ref', 20, 100);
    await saveProject({
      id: 'project-target-delete',
      name: 'Target delete',
      createdAt: 10,
      updatedAt: 10,
      documents: [refFor('target-ref', target.tileDocumentId, target.estimatedBytes)],
    });

    await deleteProjectWithTileIntegrity('project-target-delete', 100 + TILE_EXPLICIT_DELETE_GRACE_MS);

    expect(await loadProjectDocumentSnapshot(target.tileDocumentId)).toBeNull();
    expect(await loadProjectDocumentSnapshot(unrelated.tileDocumentId)).not.toBeNull();
    expect(await loadTileMaintenanceRecords()).toMatchObject([{
      tileDocumentId: unrelated.tileDocumentId,
      phase: 'candidate',
      reason: 'document-remove',
    }]);
  });

  it('keeps a failed eager project deletion retryable for integrity reconciliation', async () => {
    const fixture = twoLayerDocument();
    const saved = await saveProjectDocumentSnapshotDetailed({
      document: fixture.document,
      composite: fixture.composite,
      readLayerPixels: (layer) => fixture.sources.get(layer.id) ?? null,
    });
    const ref: LibraryDocumentRef = {
      id: 'ref-delete-retry',
      title: 'Snapshot',
      width: fixture.document.width,
      height: fixture.document.height,
      layerCount: fixture.document.layers.length,
      thumbnail: null,
      source: { kind: 'snapshot', tileDocumentId: saved.tileDocumentId },
      storageBytes: saved.estimatedBytes,
      addedAt: 10,
    };
    await saveProject({
      id: 'project-delete-retry',
      name: 'Delete retry',
      createdAt: 10,
      updatedAt: 10,
      documents: [ref],
    });

    let clock = 100;
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => clock);
    try {
      const deleteSpy = vi.spyOn(IndexedDbTileStore.prototype, 'deleteDocuments')
        .mockRejectedValueOnce(new Error('forced tile delete failure'));
      try {
        await expect(deleteProjectWithTileIntegrity('project-delete-retry', clock)).resolves
          .toMatchObject({ id: 'project-delete-retry' });
        expect(await snapshotBytesForRefs([ref])).toBe(saved.estimatedBytes);
        expect(await loadTileMaintenanceRecords()).toMatchObject([{
          tileDocumentId: saved.tileDocumentId,
          phase: 'candidate',
          reason: 'project-delete',
          attemptCount: 1,
        }]);
      } finally {
        deleteSpy.mockRestore();
      }

      clock += TILE_RETRY_BASE_MS;
      const repaired = await reconcileProjectDocumentTileIntegrity();
      expect(repaired.deletedTileIds).toEqual([saved.tileDocumentId]);
      expect(await snapshotBytesForRefs([ref])).toBe(0);
      expect(await loadTileMaintenanceRecords()).toEqual([]);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('does not reject a committed project delete when eager tile deletion fails', async () => {
    const fixture = twoLayerDocument();
    const saved = await saveProjectDocumentSnapshotDetailed({
      document: fixture.document,
      composite: fixture.composite,
      readLayerPixels: (layer) => fixture.sources.get(layer.id) ?? null,
    });
    const ref: LibraryDocumentRef = {
      id: 'ref-delete-claim-failure',
      title: 'Snapshot',
      width: fixture.document.width,
      height: fixture.document.height,
      layerCount: fixture.document.layers.length,
      thumbnail: null,
      source: { kind: 'snapshot', tileDocumentId: saved.tileDocumentId },
      storageBytes: saved.estimatedBytes,
      addedAt: 10,
    };
    await saveProject({
      id: 'project-delete-claim-failure',
      name: 'Delete claim failure',
      createdAt: 10,
      updatedAt: 10,
      documents: [ref],
    });

    let clock = 100;
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => clock);
    try {
      const deleteSpy = vi.spyOn(IndexedDbTileStore.prototype, 'deleteDocuments')
        .mockRejectedValueOnce(new Error('forced eager tile deletion failure'));
      try {
        await expect(deleteProjectWithTileIntegrity('project-delete-claim-failure', clock)).resolves
          .toMatchObject({ id: 'project-delete-claim-failure' });
        expect(deleteSpy).toHaveBeenCalledWith([saved.tileDocumentId]);
      } finally {
        deleteSpy.mockRestore();
      }

      expect(await loadProject('project-delete-claim-failure')).toBeNull();
      expect(await snapshotBytesForRefs([ref])).toBe(saved.estimatedBytes);
      expect(await loadTileMaintenanceRecords()).toMatchObject([{
        tileDocumentId: saved.tileDocumentId,
        phase: 'candidate',
        reason: 'project-delete',
        attemptCount: 1,
      }]);

      clock += TILE_RETRY_BASE_MS;
      const repaired = await reconcileProjectDocumentTileIntegrity();
      expect(repaired.deletedTileIds).toEqual([saved.tileDocumentId]);
      expect(await snapshotBytesForRefs([ref])).toBe(0);
      expect(await loadTileMaintenanceRecords()).toEqual([]);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('keeps distinct snapshots independent under concurrent saves', async () => {
    const first = twoLayerDocument();
    const second = twoLayerDocument();

    const [idA, idB] = await Promise.all([
      saveProjectDocumentSnapshot({
        document: first.document,
        composite: first.composite,
        readLayerPixels: (layer) => first.sources.get(layer.id) ?? null,
      }),
      saveProjectDocumentSnapshot({
        document: second.document,
        composite: second.composite,
        readLayerPixels: (layer) => second.sources.get(layer.id) ?? null,
      }),
    ]);

    expect(idA).not.toBe(idB);
    const loadedA = await loadProjectDocumentSnapshot(idA);
    const loadedB = await loadProjectDocumentSnapshot(idB);
    expect(loadedA?.composite.data).toEqual(first.composite.data);
    expect(loadedB?.composite.data).toEqual(second.composite.data);
  });

  it('recovers a snapshot-write crash window through provisioning and fenced drain', async () => {
    let clock = 100;
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => clock);
    try {
      const { document, composite, sources } = twoLayerDocument();
      const tileDocumentId = await saveProjectDocumentSnapshot({
        document,
        composite,
        readLayerPixels: (layer) => sources.get(layer.id) ?? null,
      });
      expect(await loadTileMaintenanceRecords()).toMatchObject([
        { tileDocumentId, phase: 'provisioning', reason: 'snapshot-provision' },
      ]);

      // Simulate no metadata attach before the 24-hour grace expires.
      clock += 24 * 60 * 60 * 1000 + 1;
      const result = await reconcileProjectDocumentTileIntegrity();
      expect(result.deletedTileIds).toEqual([tileDocumentId]);
      expect(await loadProjectDocumentSnapshot(tileDocumentId)).toBeNull();
      expect(await loadTileMaintenanceRecords()).toEqual([]);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('does not overwrite bytes when generated tile id collides with a durable reference', async () => {
    const first = twoLayerDocument();
    const originalId = await saveProjectDocumentSnapshot({
      document: first.document,
      composite: first.composite,
      readLayerPixels: (layer) => first.sources.get(layer.id) ?? null,
    });
    await saveProject({
      id: 'project-owner',
      name: 'Owner',
      createdAt: 1,
      updatedAt: 1,
      documents: [{
        id: 'ref-owner',
        title: 'Owned',
        width: first.document.width,
        height: first.document.height,
        layerCount: first.document.layers.length,
        thumbnail: null,
        source: { kind: 'snapshot', tileDocumentId: originalId },
        addedAt: 1,
      }],
    });
    const before = await loadProjectDocumentSnapshot(originalId);
    const second = twoLayerDocument();
    second.composite.data.fill(255);
    const idSpy = vi.spyOn(LayerModule, 'createId').mockReturnValue(originalId);
    try {
      await expect(saveProjectDocumentSnapshot({
        document: second.document,
        composite: second.composite,
        readLayerPixels: (layer) => second.sources.get(layer.id) ?? null,
      })).rejects.toThrow(/already referenced and immutable/);
    } finally {
      idSpy.mockRestore();
    }

    const after = await loadProjectDocumentSnapshot(originalId);
    expect(after?.composite.data).toEqual(before?.composite.data);
    expect(after?.composite.data).not.toEqual(second.composite.data);
    expect(await loadTileMaintenanceRecords()).toEqual([]);
  });

  it('returns null when loading an unknown snapshot id', async () => {
    expect(await loadProjectDocumentSnapshot('library-doc-missing')).toBeNull();
  });

  it('projectDocumentToFile returns null for a non-snapshot ref', async () => {
    const ref: LibraryDocumentRef = {
      id: 'ref-1',
      title: 'Handle backed',
      width: 6,
      height: 4,
      layerCount: 1,
      thumbnail: null,
      source: { kind: 'handle', handle: {} as FileSystemFileHandle },
      addedAt: Date.now(),
    };

    expect(await projectDocumentToFile(ref)).toBeNull();
  });

  it('saveProjectDocumentSnapshotDetailed returns the recorded estimatedBytes', async () => {
    const { document, composite, sources, masks } = twoLayerDocument();

    const saved = await saveProjectDocumentSnapshotDetailed({
      document,
      composite,
      readLayerPixels: (layer) => sources.get(layer.id) ?? null,
      readMaskPixels: (layer) => masks.get(layer.id) ?? null,
    });

    expect(saved.tileDocumentId).toMatch(/^library-doc-/);
    expect(saved.estimatedBytes).toBeGreaterThan(0);
    expect(saved.fidelity).toBe('editable');

    // The detailed byte count matches the record persisted in the tile store,
    // which snapshotBytesForRefs later reads back.
    const ref: LibraryDocumentRef = {
      id: 'ref-detailed',
      title: 'Snapshot',
      width: 6,
      height: 4,
      layerCount: 2,
      thumbnail: null,
      source: { kind: 'snapshot', tileDocumentId: saved.tileDocumentId },
      addedAt: Date.now(),
    };
    expect(await snapshotBytesForRefs([ref])).toBe(saved.estimatedBytes);
  });
});

describe('snapshotBytesForRefs', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
  });

  function snapshotRef(id: string, tileDocumentId: string): LibraryDocumentRef {
    return {
      id,
      title: 'Snapshot',
      width: 6,
      height: 4,
      layerCount: 1,
      thumbnail: null,
      source: { kind: 'snapshot', tileDocumentId },
      addedAt: Date.now(),
    };
  }

  it('sums estimatedBytes only across the requested snapshot refs', async () => {
    const first = twoLayerDocument();
    const second = twoLayerDocument();

    const savedA = await saveProjectDocumentSnapshotDetailed({
      document: first.document,
      composite: first.composite,
      readLayerPixels: (layer) => first.sources.get(layer.id) ?? null,
    });
    const savedB = await saveProjectDocumentSnapshotDetailed({
      document: second.document,
      composite: second.composite,
      readLayerPixels: (layer) => second.sources.get(layer.id) ?? null,
    });

    // Only ref A is requested, so ref B's bytes are excluded.
    expect(await snapshotBytesForRefs([snapshotRef('a', savedA.tileDocumentId)])).toBe(savedA.estimatedBytes);
    expect(await snapshotBytesForRefs([
      snapshotRef('a', savedA.tileDocumentId),
      snapshotRef('b', savedB.tileDocumentId),
    ])).toBe(savedA.estimatedBytes + savedB.estimatedBytes);
  });

  it('includes every retained version tile in a snapshot ref size', async () => {
    const fixture = twoLayerDocument();
    const savedSnapshots = [];

    for (let index = 0; index <= MAX_DOCUMENT_VERSIONS; index += 1) {
      savedSnapshots.push(await saveProjectDocumentSnapshotDetailed({
        document: fixture.document,
        composite: fixture.composite,
        readLayerPixels: (layer) => fixture.sources.get(layer.id) ?? null,
      }));
    }

    const [head, ...versions] = savedSnapshots;
    expect(head).toBeDefined();
    expect(new Set(savedSnapshots.map((saved) => saved.tileDocumentId)).size).toBe(
      MAX_DOCUMENT_VERSIONS + 1,
    );

    const ref: LibraryDocumentRef = {
      ...snapshotRef('versioned', head!.tileDocumentId),
      versions: versions.map((saved, index) => ({
        id: `version-${index}`,
        tileDocumentId: saved.tileDocumentId,
        savedAt: index + 1,
        estimatedBytes: saved.estimatedBytes,
        revisionAtSave: index + 1,
      })),
    };

    expect(await snapshotBytesForRefs([ref])).toBe(
      head!.estimatedBytes * (MAX_DOCUMENT_VERSIONS + 1),
    );
  });

  it('ignores handle and placeholder refs and returns 0 with no snapshot refs', async () => {
    const handleRef: LibraryDocumentRef = {
      id: 'h',
      title: 'Handle',
      width: 6,
      height: 4,
      layerCount: 1,
      thumbnail: null,
      source: { kind: 'handle', handle: {} as FileSystemFileHandle },
      addedAt: Date.now(),
    };
    const placeholderRef: LibraryDocumentRef = {
      id: 'p',
      title: 'Placeholder',
      width: 6,
      height: 4,
      layerCount: 1,
      thumbnail: null,
      source: { kind: 'placeholder', reason: 'remote-pending' },
      addedAt: Date.now(),
    };

    expect(await snapshotBytesForRefs([handleRef, placeholderRef])).toBe(0);
    expect(await snapshotBytesForRefs([])).toBe(0);
  });

  it('counts an unknown snapshot id as zero bytes', async () => {
    expect(await snapshotBytesForRefs([snapshotRef('missing', 'library-doc-missing')])).toBe(0);
  });

  it('returns null when IndexedDB is unavailable', async () => {
    vi.stubGlobal('indexedDB', undefined);
    expect(await snapshotBytesForRefs([snapshotRef('a', 'library-doc-any')])).toBeNull();
  });
});


describe('preallocated fresh project snapshots', () => {
  beforeEach(() => { vi.stubGlobal('indexedDB', new IDBFactory()); vi.stubGlobal('IDBKeyRange', IDBKeyRange); });
  function input() {
    const source = twoLayerDocument();
    return { document: source.document, composite: source.composite, fidelity: 'editable' as const,
      readLayerPixels: (layer: ReturnType<typeof createRasterLayer>) => source.sources.get(layer.id) ?? null,
      readMaskPixels: (layer: ReturnType<typeof createRasterLayer>) => source.masks.get(layer.id) ?? null };
  }

  it('reserves the linked archive and prepared result without reading a project', async () => {
    const original = prepareProjectDocumentSnapshot(input(), new Set());
    const result = prepareProjectDocumentSnapshot(input(), new Set(original.casWrites.map(write => write.contentHash)));
    const scan = vi.spyOn(IDBObjectStore.prototype, 'getAll');
    try {
      const saved = await savePreparedLinkedProjectDocumentSnapshots(original, result, () => true);
      expect(saved?.original.tileDocumentId).not.toBe(saved?.result.tileDocumentId);
      expect(scan.mock.contexts.filter(store => (store as IDBObjectStore).name === 'projects')).toHaveLength(0);
      const tiles = new IndexedDbTileStore({ databaseName: PROJECT_SNAPSHOT_TILE_DATABASE });
      expect(await tiles.loadDocuments()).toHaveLength(2);
      expect(await loadTileMaintenanceRecords()).toHaveLength(2);
    } finally {
      scan.mockRestore();
    }
  });

  it('cleans up its original and unclaimed result reservation when Keep stops between saves', async () => {
    const original = prepareProjectDocumentSnapshot(input(), new Set());
    const result = prepareProjectDocumentSnapshot(input(), new Set(original.casWrites.map(write => write.contentHash)));
    const canContinue = vi.fn().mockReturnValueOnce(true).mockReturnValue(false);
    await expect(savePreparedLinkedProjectDocumentSnapshots(original, result, canContinue)).resolves.toBeNull();
    const tiles = new IndexedDbTileStore({ databaseName: PROJECT_SNAPSHOT_TILE_DATABASE });
    expect(await tiles.loadDocuments()).toEqual([]);
    expect(await loadTileMaintenanceRecords()).toEqual([]);
  });

  it('publishes detached CAS bytes with the same snapshot resources and deduplicates concurrent preparation', async () => {
    const { document, composite, sources, masks } = twoLayerDocument();
    const input = { document, composite, fidelity: 'editable' as const,
      readLayerPixels: (layer: Document['layers'][number]) => sources.get(layer.id) ?? null,
      readMaskPixels: (layer: Document['layers'][number]) => masks.get(layer.id) ?? null };
    const detached = structuredClone(prepareProjectDocumentSnapshot(input, new Set()));
    const beforeWrite = new IndexedDbTileStore({ databaseName: PROJECT_SNAPSHOT_TILE_DATABASE });
    expect(await beforeWrite.loadDocuments()).toEqual([]);
    const serial = await saveProjectDocumentSnapshotAtIdV1(input, 'serial');
    const saveCas = vi.spyOn(IndexedDbTileStore.prototype, 'saveCasDocument');
    try {
      const parallel = await savePreparedProjectDocumentSnapshot(detached);
      expect(parallel.estimatedBytes).toBe(serial.estimatedBytes);
      expect(saveCas.mock.lastCall?.[1]).toEqual([]);
      const [expected, actual] = await Promise.all([
        beforeWrite.loadDocument(serial.tileDocumentId), beforeWrite.loadDocument(parallel.tileDocumentId),
      ]);
      expect(actual?.payload).toEqual(expected?.payload);
      expect(actual?.resourceHashes).toEqual(expected?.resourceHashes);
      expect(await loadProjectDocumentSnapshot(parallel.tileDocumentId)).toEqual(await loadProjectDocumentSnapshot(serial.tileDocumentId));
    } finally {
      saveCas.mockRestore();
    }
  });

  it('reads committed headers and headroom while an unrelated snapshot write is queued', async () => {
    const source = input();
    await saveProjectDocumentSnapshotAtIdV1(source, 'existing-head');
    let resume!: () => void;
    let writing!: () => void;
    const started = new Promise<void>(resolve => { writing = resolve; });
    const wait = new Promise<void>(resolve => { resume = resolve; });
    const save = IndexedDbTileStore.prototype.saveCasDocument;
    const blocked = vi.spyOn(IndexedDbTileStore.prototype, 'saveCasDocument').mockImplementationOnce(async function (this: IndexedDbTileStore, ...args) {
      writing();
      await wait;
      return save.apply(this, args);
    });
    const pending = saveProjectDocumentSnapshotAtIdV1(source, 'pending-head');
    await started;
    let finished = false;
    const reading = Promise.all([
      loadProjectDocumentSnapshotHeader('existing-head', 'committed-only'),
      loadProjectDocumentSnapshotHeader('pending-head', 'committed-only'),
      projectSnapshotStorageHeadroom('committed-only'),
    ]).then(results => { finished = true; return results; });
    try {
      await vi.waitFor(() => expect(finished).toBe(true));
      const [existing, unwritten, headroom] = await reading;
      expect(existing?.document).toEqual(source.document);
      expect(unwritten).toBeNull();
      expect(headroom).toBeGreaterThan(0);
    } finally {
      resume();
      await pending;
      blocked.mockRestore();
    }
    expect(await loadProjectDocumentSnapshotHeader('pending-head')).not.toBeNull();
  });

  it('round-trips editable resources under exactly the preallocated ID', async () => {
    const source = input();
    const saved = await saveProjectDocumentSnapshotAtIdV1(source, 'journal-output');
    expect(saved).toMatchObject({ tileDocumentId: 'journal-output', fidelity: 'editable' });
    const loaded = await loadProjectDocumentSnapshot(saved.tileDocumentId);
    expect(loaded?.composite.data).toEqual(source.composite.data);
    expect(loaded?.layerPixels.size).toBe(2);
    expect(loaded?.maskPixels.size).toBe(1);
    expect((await loadTileMaintenanceRecords())[0]).toMatchObject({ tileDocumentId: 'journal-output', phase: 'provisioning' });
  });

  it('reports a budget another tab filled after the preflight as a snapshot capacity error and releases its reservation', async () => {
    vi.spyOn(IndexedDbTileStore.prototype, 'saveCasDocument').mockImplementation(async function (this: IndexedDbTileStore, ...args: Parameters<IndexedDbTileStore['saveCasDocument']>) {
      // The commit sees what the preflight could not: the budget is now full.
      expect(args[3]).toMatchObject({ mode: 'create-only', maxAggregateBytes: MAX_PROJECT_SNAPSHOT_AGGREGATE_BYTES });
      throw Object.assign(new Error('The tile document aggregate budget is exceeded.'), { name: 'TileAggregateBudgetError' });
    });

    await expect(saveProjectDocumentSnapshotAtIdV1(input(), 'journal-output'))
      .rejects.toMatchObject({ name: 'ProjectSnapshotCapacityError', message: expect.stringContaining('There isn’t room on this device') });
    vi.restoreAllMocks();
    expect(await loadTileMaintenanceRecords()).toEqual([]);
  });

  it('admits one concurrent fresh creator and never refreshes its reservation', async () => {
    const source = input();
    const results = await Promise.allSettled([saveProjectDocumentSnapshotAtIdV1(source, 'journal-output'), saveProjectDocumentSnapshotAtIdV1(source, 'journal-output')]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(result => result.status === 'rejected')).toHaveLength(1);
    expect((await loadProjectDocumentSnapshot('journal-output'))?.composite.data).toEqual(source.composite.data);
  });

  it('preserves existing orphan snapshot bytes and cancels only the failed new reservation', async () => {
    const original = twoLayerDocument();
    await storeRawSnapshot('journal-output', original.document, new Map([[PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID, original.composite]]), 'flattened');
    await expect(saveProjectDocumentSnapshotAtIdV1(input(), 'journal-output')).rejects.toThrow('already exists');
    expect((await loadProjectDocumentSnapshot('journal-output'))?.composite.data).toEqual(original.composite.data);
    expect(await loadTileMaintenanceRecords()).toEqual([]);
  });

  it('rolls back partial resources and releases its reservation after a failed create', async () => {
    const put = IDBObjectStore.prototype.put;
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
      const request = put.apply(this, args); if (this.name === 'tiles') this.transaction.abort(); return request;
    });
    await expect(saveProjectDocumentSnapshotAtIdV1(input(), 'journal-output')).rejects.toThrow();
    spy.mockRestore();
    expect(await loadProjectDocumentSnapshot('journal-output')).toBeNull();
    expect(await loadTileMaintenanceRecords()).toEqual([]);
  });

  it('discards only its own unreferenced output after a definite archive CAS refusal', async () => {
    const source = input();
    const old = await saveProjectDocumentSnapshotDetailed(source);
    await saveProject({ id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [{ id: 'doc', title: 'Photo', width: 6, height: 4,
      layerCount: 2, thumbnail: '', addedAt: 1, source: { kind: 'snapshot', tileDocumentId: old.tileDocumentId } }] });
    const output = await saveProjectDocumentSnapshotAtIdV1(source, 'journal-output');
    expect(await pushProjectDocumentVersionIfCapacityV1('project', 'doc', output, 'version', 2,
      { mode: 'archive-head', expectedHeadTileDocumentId: 'wrong-head', expectedVersionCount: 0, expectedProjectUpdatedAt: 1 }))
      .toEqual({ status: 'refused', reason: 'head-moved' });
    expect(await discardFreshProjectDocumentSnapshotV1(output)).toEqual({ status: 'deleted' });
    expect(await loadProjectDocumentSnapshot(output.tileDocumentId)).toBeNull();
    expect((await loadProjectDocumentSnapshot(old.tileDocumentId))?.composite.data).toEqual(source.composite.data);
    expect((await loadProject('project'))?.documents[0].versions).toBeUndefined();
  });

  it('reports failed discard and leaves a fenced retry for reconciliation', async () => {
    const output = await saveProjectDocumentSnapshotAtIdV1(input(), 'journal-output');
    const spy = vi.spyOn(IndexedDbTileStore.prototype, 'deleteDocuments').mockRejectedValueOnce(new Error('storage failure'));
    await expect(discardFreshProjectDocumentSnapshotV1(output)).rejects.toThrow('storage failure');
    spy.mockRestore();
    expect((await loadTileMaintenanceRecords())[0]).toMatchObject({ tileDocumentId: 'journal-output', phase: 'candidate', attemptCount: 1 });
    expect(await loadProjectDocumentSnapshot(output.tileDocumentId)).not.toBeNull();
    expect(await discardFreshProjectDocumentSnapshotV1(output)).toEqual({ status: 'retained', reason: 'referenced-or-moved' });
  });

  it('retains a successfully attached output and rejects copied cleanup receipts', async () => {
    const output = await saveProjectDocumentSnapshotAtIdV1(input(), 'journal-output');
    expect(await discardFreshProjectDocumentSnapshotV1({ ...output })).toEqual({ status: 'retained', reason: 'not-owned' });
    await saveProject({ id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [{ id: 'doc', title: 'Photo', width: 6, height: 4,
      layerCount: 2, thumbnail: '', addedAt: 1, source: { kind: 'snapshot', tileDocumentId: output.tileDocumentId } }] });
    expect(await discardFreshProjectDocumentSnapshotV1(output)).toEqual({ status: 'retained', reason: 'referenced-or-moved' });
    expect(await loadProjectDocumentSnapshot(output.tileDocumentId)).not.toBeNull();
  });

  it('reclaims physical snapshot bytes immediately when removeDocumentFromProject removes a snapshot', async () => {
    const { useLibraryStore } = await import('@/state/libraryStore');
    const source = input();
    const saved = await saveProjectDocumentSnapshotDetailed(source);
    const project = await useLibraryStore.getState().createProject('Immediate reclaim');
    const ref: LibraryDocumentRef = {
      id: 'doc-reclaim',
      title: 'Large photo',
      width: source.document.width,
      height: source.document.height,
      layerCount: source.document.layers.length,
      thumbnail: null,
      source: { kind: 'snapshot', tileDocumentId: saved.tileDocumentId, fidelity: saved.fidelity },
      storageBytes: saved.estimatedBytes,
      addedAt: 10,
    };
    await useLibraryStore.getState().addDocumentToProject(project.id, ref);

    const before = await assessProjectSnapshotCapacity(source.document, 'editable');
    expect(before.aggregateBytes).toBeGreaterThan(0);

    // Remove the snapshot from the project WITHOUT reloading or running hydration reconciliation.
    await useLibraryStore.getState().removeDocumentFromProject(project.id, ref.id);

    expect(await loadProjectDocumentSnapshot(saved.tileDocumentId)).toBeNull();
    const after = await assessProjectSnapshotCapacity(source.document, 'editable');
    expect(after.aggregateBytes).toBe(0);
    expect(await loadTileMaintenanceRecords()).toEqual([]);
  });

  it('keeps shared snapshot bytes when removing from one project and reclaims immediately on the final removal', async () => {
    const { useLibraryStore } = await import('@/state/libraryStore');
    const source = input();
    const saved = await saveProjectDocumentSnapshotDetailed(source);
    const first = await useLibraryStore.getState().createProject('First');
    const ref: LibraryDocumentRef = {
      id: 'doc-shared',
      title: 'Shared photo',
      width: source.document.width,
      height: source.document.height,
      layerCount: source.document.layers.length,
      thumbnail: null,
      source: { kind: 'snapshot', tileDocumentId: saved.tileDocumentId, fidelity: saved.fidelity },
      storageBytes: saved.estimatedBytes,
      addedAt: 10,
    };
    await useLibraryStore.getState().addDocumentToProject(first.id, ref);
    const duplicate = await useLibraryStore.getState().duplicateProject(first.id);
    expect(duplicate).not.toBeNull();

    // Removing from the first project keeps the shared physical snapshot alive.
    await useLibraryStore.getState().removeDocumentFromProject(first.id, ref.id);
    expect(await loadProjectDocumentSnapshot(saved.tileDocumentId)).not.toBeNull();

    // Removing from the duplicate project reclaims physical bytes immediately.
    await useLibraryStore.getState().removeDocumentFromProject(duplicate!.id, duplicate!.documents[0]!.id);
    expect(await loadProjectDocumentSnapshot(saved.tileDocumentId)).toBeNull();
    expect((await assessProjectSnapshotCapacity(source.document, 'editable')).aggregateBytes).toBe(0);
  });

  it('downsamples saved composites to fitted display resolution without upscaling smaller snapshots', async () => {
    const width = 600;
    const height = 400;
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = 180;
      data[i + 1] = 120;
      data[i + 2] = 60;
      data[i + 3] = 255;
    }
    const layer = createRasterLayer({ id: 'layer-fit', name: 'Landscape', width, height });
    const doc = createDocument({ name: 'Landscape', width, height, layers: [layer], activeLayerId: layer.id });
    const saved = await saveProjectDocumentSnapshotDetailed({
      document: doc,
      fidelity: 'flattened',
      composite: { width, height, data },
      readLayerPixels: () => null,
    });

    const fitted = await loadProjectDocumentFittedComposite(saved.tileDocumentId, 256);
    expect(fitted).not.toBeNull();
    expect(fitted!.sourceWidth).toBe(width);
    expect(fitted!.sourceHeight).toBe(height);
    expect(fitted!.pixels.width).toBe(256);
    expect(fitted!.pixels.height).toBe(171);
    expect(fitted!.pixels.data[0]).toBe(180);
    expect(fitted!.pixels.data[1]).toBe(120);
    expect(fitted!.pixels.data[2]).toBe(60);
    expect(fitted!.pixels.data[3]).toBe(255);

    // Smaller than maxEdge: returns exact dimensions without upscaling.
    const unscaled = downsamplePixelBuffer({ width: 120, height: 80, data: data.subarray(0, 120 * 80 * 4) }, 1024);
    expect(unscaled.width).toBe(120);
    expect(unscaled.height).toBe(80);
  });

  it('stores the base raster source once across unadjusted and adjusted editable snapshots while persisting adjustments as data', async () => {
    const width = 64;
    const height = 48;
    const sourceData = new Uint8Array(width * height * 4);
    for (let i = 0; i < sourceData.length; i += 4) {
      sourceData[i] = (i * 13) & 255;
      sourceData[i + 1] = (i * 29) & 255;
      sourceData[i + 2] = (i * 53) & 255;
      sourceData[i + 3] = 255;
    }
    const basePixels: PixelBuffer = { width, height, data: sourceData };
    const baseLayer = createRasterLayer({ id: 'photo-base', name: 'Photo', width, height });
    const uneditedDoc = createDocument({
      name: 'Camera Shot',
      width,
      height,
      layers: [baseLayer],
      activeLayerId: baseLayer.id,
    });

    // Initial unedited snapshot: composite and layer source are identical and must share a single physical CAS entry.
    const initialSaved = await saveProjectDocumentSnapshotDetailed({
      document: uneditedDoc,
      fidelity: 'editable',
      composite: basePixels,
      readLayerPixels: (layer) => (layer.id === baseLayer.id ? basePixels : null),
    });

    const countCasEntries = async (): Promise<string[]> => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('gimpshop-library-tiles', 2);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
        const req = db.transaction('tiles', 'readonly').objectStore('tiles').getAllKeys();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      db.close();
      return keys.filter((k): k is string => typeof k === 'string' && k.startsWith('__cas__:'));
    };

    const casAfterInitial = await countCasEntries();
    expect(casAfterInitial).toHaveLength(1);

    // Apply non-destructive adjustment: composite changes, base source pixels stay identical.
    const adjustedData = new Uint8Array(sourceData.length);
    for (let i = 0; i < sourceData.length; i += 4) {
      adjustedData[i] = Math.min(255, sourceData[i]! + 30);
      adjustedData[i + 1] = Math.min(255, sourceData[i + 1]! + 20);
      adjustedData[i + 2] = Math.max(0, sourceData[i + 2]! - 10);
      adjustedData[i + 3] = 255;
    }
    const adjustedLayer = {
      ...baseLayer,
      adjustments: [{ id: 'adj-1', type: 'brightness-contrast' as const, enabled: true, params: { brightness: 18, contrast: 12 } }],
    };
    const editedDoc = {
      ...uneditedDoc,
      revision: 2,
      layers: [adjustedLayer as unknown as typeof baseLayer],
    };

    const editedSaved = await saveProjectDocumentSnapshotDetailed({
      document: editedDoc,
      fidelity: 'editable',
      composite: { width, height, data: adjustedData },
      readLayerPixels: (layer) => (layer.id === baseLayer.id ? basePixels : null),
    });

    // Only ONE new CAS entry (for the new composite) was added; the base source was reused!
    const casAfterEdit = await countCasEntries();
    expect(casAfterEdit).toHaveLength(2);

    // Deleting the initial snapshot keeps the shared base source intact for the edited snapshot.
    await deleteProjectDocumentSnapshot(initialSaved.tileDocumentId);
    const loadedEdited = await loadProjectDocumentSnapshot(editedSaved.tileDocumentId);
    expect(loadedEdited?.fidelity).toBe('editable');
    expect(loadedEdited?.layerPixels.get(baseLayer.id)?.data).toEqual(sourceData);
    expect(loadedEdited?.composite.data).toEqual(adjustedData);
    expect((loadedEdited?.document.layers[0] as unknown as { adjustments?: unknown[] })?.adjustments).toEqual([
      { id: 'adj-1', type: 'brightness-contrast', enabled: true, params: { brightness: 18, contrast: 12 } },
    ]);
  });

  it('enforces real origin quota with headroom and reports both needed space and reclaimable Library bytes when full', async () => {
    const existing = twoLayerDocument();
    const savedHead = await saveProjectDocumentSnapshotDetailed({
      document: existing.document,
      composite: existing.composite,
      readLayerPixels: (layer) => existing.sources.get(layer.id) ?? null,
    });
    const savedOldVersion = await saveProjectDocumentSnapshotDetailed({
      document: existing.document,
      composite: existing.composite,
      readLayerPixels: (layer) => existing.sources.get(layer.id) ?? null,
    });
    await saveProject({
      id: 'proj-quota',
      name: 'Quota Test',
      createdAt: 1,
      updatedAt: 1,
      documents: [{
        id: 'doc-quota',
        title: 'Existing',
        width: existing.document.width,
        height: existing.document.height,
        layerCount: existing.document.layers.length,
        thumbnail: null,
        source: { kind: 'snapshot', tileDocumentId: savedHead.tileDocumentId, fidelity: 'editable' },
        storageBytes: savedHead.estimatedBytes,
        versions: [{
          id: 'ver-quota-1',
          tileDocumentId: savedOldVersion.tileDocumentId,
          savedAt: 1,
          estimatedBytes: savedOldVersion.estimatedBytes,
          revisionAtSave: 1,
          fidelity: 'editable',
        }],
        addedAt: 1,
      }],
    });

    // Plenty of origin quota (12 GiB total, 200 MiB used): 24 MP editable capture is admitted.
    vi.stubGlobal('navigator', {
      storage: {
        estimate: vi.fn(async () => ({
          usage: 200 * 1024 * 1024,
          quota: 12 * 1024 * 1024 * 1024,
        })),
      },
    });
    try {
      const layer24 = createRasterLayer({ name: 'Photo', width: 6_016, height: 4_016 });
      const doc24 = createDocument({ name: 'Photo', width: 6_016, height: 4_016, layers: [layer24] });
      const ample = await assessProjectSnapshotCapacity(doc24, 'editable');
      expect(ample.decision).toBe('save-requested');

      // Exhausted origin quota (500 MiB quota, 495 MiB used -> 0 B available after headroom).
      vi.stubGlobal('navigator', {
        storage: {
          estimate: vi.fn(async () => ({
            usage: 495 * 1024 * 1024,
            quota: 500 * 1024 * 1024,
          })),
        },
      });

      const tight = await assessProjectSnapshotCapacity(doc24, 'editable');
      expect(tight.decision).toBe('blocked');
      expect(tight.reclaimableBytes).toBeGreaterThan(0);
      // The version shares every raster with the current photo: removing it frees
      // nothing, and shared rasters are counted once in the total.
      expect(tight.versionReclaimableBytes).toBe(0);
      expect(tight.reclaimableBytes).toBeLessThanOrEqual(savedHead.estimatedBytes);

      // Attempting a physical snapshot save when origin quota is exhausted names both needed and reclaimable bytes.
      const nextPixels = new Uint8Array(existing.composite.data.length);
      for (let i = 0; i < nextPixels.length; i += 4) {
        nextPixels[i] = (i * 73) & 255;
        nextPixels[i + 1] = (i * 41) & 255;
        nextPixels[i + 2] = (i * 19) & 255;
        nextPixels[i + 3] = 255;
      }
      await expect(saveProjectDocumentSnapshotDetailed({
        document: existing.document,
        fidelity: 'flattened',
        composite: { width: existing.document.width, height: existing.document.height, data: nextPixels },
        readLayerPixels: () => null,
      })).rejects.toThrow(/needs .*free up to/i);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('snapshot format compatibility (legacy tiles beside shared resources)', () => {
  beforeEach(() => { vi.stubGlobal('indexedDB', new IDBFactory()); vi.stubGlobal('IDBKeyRange', IDBKeyRange); });

  async function libraryTileKeys(): Promise<string[]> {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(PROJECT_SNAPSHOT_TILE_DATABASE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
      const request = db.transaction('tiles', 'readonly').objectStore('tiles').getAllKeys();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return keys.filter((key): key is string => typeof key === 'string');
  }

  it('opens a snapshot written by an older build identically after newer snapshots share the database', async () => {
    const { document, background, overlay, composite, sources, masks } = twoLayerDocument();
    await storeRawSnapshot('legacy-head', document, new Map([
      [PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID, composite],
      [projectSnapshotLayerSourceResourceId(background.id), sources.get(background.id)!],
      [projectSnapshotLayerSourceResourceId(overlay.id), sources.get(overlay.id)!],
      [projectSnapshotLayerMaskResourceId(overlay.id), masks.get(overlay.id)!],
    ]), 'editable');
    const before = await loadProjectDocumentSnapshot('legacy-head');
    const fittedBefore = await loadProjectDocumentFittedComposite('legacy-head', 3);

    // A newer build saves a version whose base raster equals the legacy one.
    const saved = await saveProjectDocumentSnapshotDetailed({
      document: { ...document, revision: document.revision + 1 },
      fidelity: 'editable',
      composite: solidBuffer(6, 4, 7),
      readLayerPixels: (layer) => sources.get(layer.id) ?? null,
      readMaskPixels: (layer) => masks.get(layer.id) ?? null,
    });
    expect((await libraryTileKeys()).some((key) => key.startsWith('__cas__:'))).toBe(true);

    const after = await loadProjectDocumentSnapshot('legacy-head');
    expect(after?.fidelity).toBe('editable');
    expect(after?.document).toEqual(before?.document);
    expect(after?.composite.data).toEqual(composite.data);
    expect(after?.layerPixels.get(background.id)?.data).toEqual(sources.get(background.id)?.data);
    expect(after?.layerPixels.get(overlay.id)?.data).toEqual(sources.get(overlay.id)?.data);
    expect(after?.maskPixels.get(overlay.id)?.data).toEqual(masks.get(overlay.id)?.data);
    expect(await loadProjectDocumentFittedComposite('legacy-head', 3)).toEqual(fittedBefore);

    // Removing either format leaves the other intact, and integrity repair keeps shared rasters.
    await deleteProjectDocumentSnapshot('legacy-head');
    await reconcileProjectDocumentTileIntegrity();
    const newer = await loadProjectDocumentSnapshot(saved.tileDocumentId);
    expect(newer?.layerPixels.get(overlay.id)?.data).toEqual(sources.get(overlay.id)?.data);
    expect(newer?.maskPixels.get(overlay.id)?.data).toEqual(masks.get(overlay.id)?.data);
    expect(newer?.composite.data).toEqual(solidBuffer(6, 4, 7).data);

    await storeRawSnapshot('legacy-second', document, new Map([[PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID, composite]]), 'flattened');
    await deleteProjectDocumentSnapshot(saved.tileDocumentId);
    expect((await libraryTileKeys()).some((key) => key.startsWith('__cas__:'))).toBe(false);
    expect((await loadProjectDocumentComposite('legacy-second'))?.data).toEqual(composite.data);
  });

  it('loadSnapshotFittedComposite matches loadProjectDocumentFittedComposite pixel-for-pixel on CAS and legacy-tile snapshots', async () => {
    const { document, composite, sources, masks } = twoLayerDocument();
    // CAS snapshot
    const savedCas = await saveProjectDocumentSnapshotDetailed({
      document,
      fidelity: 'editable',
      composite,
      readLayerPixels: (layer) => sources.get(layer.id) ?? null,
      readMaskPixels: (layer) => masks.get(layer.id) ?? null,
    });
    const casFromPage = await loadProjectDocumentFittedComposite(savedCas.tileDocumentId, 3);
    const casFromWorkerReader = await loadSnapshotFittedComposite(savedCas.tileDocumentId, 3);
    expect(casFromPage).not.toBeNull();
    expect(casFromWorkerReader).toEqual(casFromPage);
    expect(casFromWorkerReader?.pixels.data).toEqual(casFromPage?.pixels.data);

    // Legacy tiled snapshot (downsampled and exact-size paths)
    await storeRawSnapshot('legacy-fitted-parity', document, new Map([
      [PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID, composite],
    ]), 'flattened');
    for (const edge of [3, 64]) {
      const legacyFromPage = await loadProjectDocumentFittedComposite('legacy-fitted-parity', edge);
      const legacyFromWorkerReader = await loadSnapshotFittedComposite('legacy-fitted-parity', edge);
      expect(legacyFromPage).not.toBeNull();
      expect(legacyFromWorkerReader).toEqual(legacyFromPage);
      expect(legacyFromWorkerReader?.pixels.data).toEqual(legacyFromPage?.pixels.data);
    }
  });
});


describe('project snapshot storage headroom', () => {
  it('reserves origin safety headroom without reclaiming any stored data', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('navigator', { storage: { estimate: async () => ({ quota: 1000, usage: 700 }) } });
    try { expect(await projectSnapshotStorageHeadroom()).toBe(250); }
    finally { vi.unstubAllGlobals(); }
  });
  it('reports unavailable storage rather than granting an unchecked write', async () => {
    vi.stubGlobal('indexedDB', undefined);
    try { expect(await projectSnapshotStorageHeadroom()).toBeNull(); }
    finally { vi.unstubAllGlobals(); }
  });
});

describe('projectDocuments.codecCompat', () => {
  // Stored snapshot pixel bytes as the main-thread sync codec (fflate deflateSync, level 1) wrote them before
  // hub ingest moved to the recovery worker. Never regenerate these: they are what users already have on disk.
  const W = 16;
  const H = 12;
  const OLD_CODEC_RECORDS = {
    composite: {
      contentHash: 'rgba8:16x12:19af8533-f4f4a27a-ff4bbaa6-8cffb8c8', format: 'rgba8', rawByteLength: 768,
      compression: 'deflate', byteLength: 63, compressedChecksum: 3160331731,
      base64: 'hcoxAQAgDMRA5FQESlCCzhqCKWP6w21X67xJBzzDMzzDMzzDM7VnHfAMz/AMz/AMz9SddcAzPMMzPMMzPPMB',
    },
    source: {
      contentHash: 'rgba8:16x12:da09ab3b-e4f56f38-5b50db98-ae46bbae', format: 'rgba8', rawByteLength: 768,
      compression: 'raw', byteLength: 768, compressedChecksum: 3019356559,
      base64: 'zCYLoMWBBzOXIzbmNx5fvDf5JiKHwrr4V+EdyNHSER6Uw6w7XDMnGZAff9AsVV789R0i5wF3x/VdHCZizKJfmspCjbQqhqvupSiAJwZxkogoPtaCOPDkM63va+oDdCJBAKlVdPnHBK4R1tf62xldCseJSxEjRGHN2hskrOpDoB1aOcvjs7Fuhws7XmxEVINffwZGTj8TZFMdcgPrVWLD2JaNaAl4fuRaE6uxfgmO3AcUI8uf1b2CHUQ+MI70h3jS707Isl1fBgnsjqutnY2rYr97+GNSHlJEMZCq2ujfg5PNV6U9XRU/FuPigLzkq1Wlidnkvtw8k6hoXUapY9g/DpMz+6KVtMxRSVdvjt5U1VNjz+z+efJYkpQosPU+Yb8xVVPFtUm0tJJggnS/8zwhVrAmSdbXii9gfvMM+z9vY7Gxi3rQ18clOztVZjgZU+G2mdWKSxbRSZguhqOLskBtd/4xYYVX9wK7FUlYF55sicBA6i3GYUKULUUdGqBHBg5DhLF4OWjaO+Dbc2wID9HA86EZcH5pWiowZxOhj+8XfSLO+wZVlcs1R+gHlOw2OHRqozM2nkb9ny/Vr/H4KrYvSYMUY5b629xmxbRlyNoW/Xi1Xc/QMAMmXdb258R/sGESF8pFP7eQiGM43X90/r/RF60UXg5/51UeFumFQVo6Bsf9sGk0I4SmRG0l/J5+wREoE0lcKCZJWf1rwZer4uhOVZSaVBJL5lUeOv9wKzBc3thKphqs8uGitt6lRphDU+/Z7cdMtmidyCv/MI70v52LjXTAajGpNZndrFdCTIdDUvwH1eYl0YiDepd5R2SmdMRvRITmWHfEucW9GCJ6CWd2f/RCqVCkRtv+XVqqZ9/LXSJj03VyNugouuYLSDkx/mXEZwzRKHv9XXITe70vbJeoucIV3jqIB4TZ4OuH/FciYlaY48Ks4F7heMQ6D28jT65dm7+v8UHRN09q/YrNSSHADx1cnrUrfu6Zr7/XCypWCt1gkiYMD/lhYsgBAX200Enu',
    },
    mask: {
      contentHash: 'mask8:16x12:ba6a65e7-cfd11105-b9472dcd-764d7998', format: 'mask8', rawByteLength: 192,
      compression: 'deflate', byteLength: 12, compressedChecksum: 4142740501,
      base64: 'Y1BwSGhYcODBUKUB',
    },
  } as const;

  function fixtureBytes(name: keyof typeof OLD_CODEC_RECORDS): Uint8Array {
    return new Uint8Array(Buffer.from(OLD_CODEC_RECORDS[name].base64, 'base64'));
  }

  function compositePixels(): PixelBuffer {
    const data = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i += 1) {
      data[i * 4] = (i % W) < 8 ? 40 : 210;
      data[i * 4 + 1] = (i >> 6) * 60;
      data[i * 4 + 2] = 90;
      data[i * 4 + 3] = 255;
    }
    return { width: W, height: H, data };
  }

  function sourcePixels(): PixelBuffer {
    const data = new Uint8Array(W * H * 4);
    let seed = 7;
    for (let i = 0; i < data.length; i += 1) {
      seed = (seed * 1103515245 + 12345) >>> 0;
      data[i] = seed >>> 24;
    }
    return { width: W, height: H, data };
  }

  function maskPixels(): PixelBuffer {
    const data = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i += 1) {
      const value = ((i % W) * 32) & 255;
      data.set([value, value, value, 255], i * 4);
    }
    return { width: W, height: H, data };
  }

  function photoDocument() {
    const layer = createRasterLayer({ name: 'Photo', width: W, height: H, hasMask: true });
    const document = createDocument({ name: 'Codec compatibility', width: W, height: H, layers: [layer] });
    const ids = {
      composite: PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID,
      source: projectSnapshotLayerSourceResourceId(layer.id),
      mask: projectSnapshotLayerMaskResourceId(layer.id),
    } as const;
    return { layer, document, ids };
  }

  /** Runs the real recovery worker module in-process, with structured-clone transfer like a browser Worker. */
  async function installInProcessRecoveryWorker(): Promise<{ encode: number; decode: number }> {
    const counts = { encode: 0, decode: 0 };
    let workerOnMessage: ((event: { data: RecoveryResourceWorkerRequest }) => void) | null = null;
    let client: RecoveryResourceWorkerLike | null = null;
    vi.stubGlobal('self', {
      set onmessage(handler: typeof workerOnMessage) { workerOnMessage = handler; },
      get onmessage() { return workerOnMessage; },
      postMessage(message: RecoveryResourceWorkerResponse, transfer: Transferable[] = []) {
        const cloned = structuredClone(message, { transfer });
        setTimeout(() => client?.onmessage?.({ data: cloned } as MessageEvent<RecoveryResourceWorkerResponse>), 0);
      },
    });
    vi.resetModules();
    await import('@/lib/platform/recoveryResource.worker');
    setRecoveryResourceWorkerFactoryForTests(() => {
      client = {
        onmessage: null,
        onerror: null,
        postMessage(message, transfer = []) {
          counts[message.type] += 1;
          const cloned = structuredClone(message, { transfer });
          setTimeout(() => workerOnMessage?.({ data: cloned }), 0);
        },
        terminate() { client = null; },
      };
      return client;
    });
    return counts;
  }

  /** A worker that dies on every request, as a crashed or blocked browser Worker would. */
  function installDeadRecoveryWorker(): { posted: number } {
    const counts = { posted: 0 };
    setRecoveryResourceWorkerFactoryForTests(() => {
      const worker: RecoveryResourceWorkerLike = {
        onmessage: null,
        onerror: null,
        postMessage() {
          counts.posted += 1;
          setTimeout(() => worker.onerror?.({ message: 'worker died' } as ErrorEvent), 0);
        },
        terminate() {},
      };
      return worker;
    });
    return counts;
  }

  /** Writes a snapshot exactly as main writes one: payload v1 with resourceRefs, CAS rows of the old codec's bytes. */
  async function storeOldCodecSnapshot(tileDocumentId: string, overrides: Partial<Record<keyof typeof OLD_CODEC_RECORDS, Uint8Array>> = {}) {
    const { document, ids } = photoDocument();
    const names = ['composite', 'source', 'mask'] as const;
    const casWrites: StoredRecoveryResourceRecord[] = names.map((name) => {
      const fixture = OLD_CODEC_RECORDS[name];
      const data = overrides[name] ?? fixtureBytes(name);
      return {
        contentHash: fixture.contentHash,
        format: fixture.format,
        width: W,
        height: H,
        rawByteLength: fixture.rawByteLength,
        byteLength: data.byteLength,
        compression: fixture.compression,
        compressedChecksum: overrides[name] ? computeCompressedPayloadChecksum(data) : fixture.compressedChecksum,
        data,
        savedAt: 10,
      };
    });
    const resourceRefs = Object.fromEntries(names.map((name) => [ids[name], {
      contentHash: OLD_CODEC_RECORDS[name].contentHash, format: OLD_CODEC_RECORDS[name].format, width: W, height: H,
    }]));
    const hashes = names.map((name) => OLD_CODEC_RECORDS[name].contentHash);
    const store = new IndexedDbTileStore({ databaseName: PROJECT_SNAPSHOT_TILE_DATABASE });
    await store.saveCasDocument({
      documentId: tileDocumentId,
      estimatedBytes: W * H * 4 * 3,
      payload: { version: 1 as const, document, fidelity: 'editable' as const, resourceRefs },
      resourceIds: names.map((name) => ids[name]),
      resourceHashes: hashes,
      savedAt: 10,
      sessionKey: tileDocumentId,
      version: 1,
    }, casWrites, hashes);
    return ids;
  }

  describe('project snapshot pixel codec compatibility across the move to the recovery worker', () => {
    beforeEach(() => {
      vi.stubGlobal('indexedDB', new IDBFactory());
    });

    afterEach(() => {
      setRecoveryResourceWorkerFactoryForTests(null);
      vi.unstubAllGlobals();
    });

    it('writes byte-identical CAS rows to the old main-thread codec through the worker', async () => {
      const counts = await installInProcessRecoveryWorker();
      const { document } = photoDocument();
      const composite = compositePixels();
      const source = sourcePixels();
      const mask = maskPixels();
      const input = {
        document, fidelity: 'editable' as const, composite,
        readLayerPixels: () => source, readMaskPixels: () => mask,
      };

      await saveProjectDocumentSnapshot(input);

      expect(counts.encode).toBe(3);
      const store = new IndexedDbTileStore({ databaseName: PROJECT_SNAPSHOT_TILE_DATABASE });
      for (const name of ['composite', 'source', 'mask'] as const) {
        const fixture = OLD_CODEC_RECORDS[name];
        const stored = await store.loadCasResource(fixture.contentHash);
        expect(stored, name).not.toBeNull();
        expect({
          format: stored!.format, rawByteLength: stored!.rawByteLength, compression: stored!.compression,
          byteLength: stored!.byteLength, compressedChecksum: stored!.compressedChecksum,
        }, name).toEqual({
          format: fixture.format, rawByteLength: fixture.rawByteLength, compression: fixture.compression,
          byteLength: fixture.byteLength, compressedChecksum: fixture.compressedChecksum,
        });
        expect(Buffer.from(stored!.compressed).toString('base64'), name).toBe(fixture.base64);
      }
      // The caller's pixels are not transferred away from it.
      expect(composite.data.byteLength).toBe(W * H * 4);
      expect(source.data.byteLength).toBe(W * H * 4);

      // The sync prepare (still used inside the Keep worker) produces the same rows.
      const sync = prepareProjectDocumentSnapshot(input, new Set());
      expect(sync.casWrites.map((write) => [write.contentHash, Buffer.from(write.data as Uint8Array).toString('base64')]))
        .toEqual((['composite', 'source', 'mask'] as const).map((name) => [OLD_CODEC_RECORDS[name].contentHash, OLD_CODEC_RECORDS[name].base64]));
    });

    it('reads a snapshot stored by the old codec through the worker, pixel for pixel', async () => {
      const counts = await installInProcessRecoveryWorker();
      const ids = await storeOldCodecSnapshot('old-codec-doc');

      const composite = await loadProjectDocumentSnapshotResource('old-codec-doc', ids.composite);
      const source = await loadProjectDocumentSnapshotResource('old-codec-doc', ids.source);
      const mask = await loadProjectDocumentSnapshotResource('old-codec-doc', ids.mask);

      expect(counts.decode).toBe(3);
      expect(composite?.data).toEqual(compositePixels().data);
      expect(source?.data).toEqual(sourcePixels().data);
      expect(mask?.data).toEqual(maskPixels().data);
    });

    it('reads every layer and mask before the first encode goes to the worker, so one save is one moment', async () => {
      const counts = await installInProcessRecoveryWorker();
      const { document } = photoDocument();
      const readsAt: number[] = [];
      await saveProjectDocumentSnapshot({
        document, fidelity: 'editable', composite: compositePixels(),
        readLayerPixels: () => { readsAt.push(counts.encode); return sourcePixels(); },
        readMaskPixels: () => { readsAt.push(counts.encode); return maskPixels(); },
      });

      expect(readsAt).toEqual([0, 0]);
      expect(counts.encode).toBe(3);
    });

    it('still saves and reads when the worker dies', async () => {
      const dead = installDeadRecoveryWorker();
      const ids = await storeOldCodecSnapshot('old-codec-doc');
      expect(await loadProjectDocumentSnapshotResource('old-codec-doc', ids.composite))
        .toEqual({ width: W, height: H, data: compositePixels().data });

      const { document } = photoDocument();
      const saved = await saveProjectDocumentSnapshot({
        document, fidelity: 'editable', composite: compositePixels(),
        readLayerPixels: () => sourcePixels(), readMaskPixels: () => maskPixels(),
      });
      expect(dead.posted).toBeGreaterThan(0);
      const reread = await loadProjectDocumentSnapshotResource(saved, PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID);
      expect(reread?.data).toEqual(compositePixels().data);
    });

    it('still refuses a stored row whose pixels do not match its content hash', async () => {
      const counts = await installInProcessRecoveryWorker();
      const tampered = fixtureBytes('source');
      tampered[5] ^= 0xff;
      const ids = await storeOldCodecSnapshot('tampered-doc', { source: tampered });

      expect(await loadProjectDocumentSnapshotResource('tampered-doc', ids.source)).toBeNull();
      expect(counts.decode).toBe(1);
      expect(await loadProjectDocumentSnapshotResource('tampered-doc', ids.composite)).not.toBeNull();
    });

    it('reads an old-shape multi-resource snapshot through loadProjectDocumentSnapshot on the worker pool', async () => {
      const counts = await installInProcessRecoveryWorker();
      await storeOldCodecSnapshot('old-codec-full-load');

      const loaded = await loadProjectDocumentSnapshot('old-codec-full-load');
      expect(loaded).not.toBeNull();
      expect(counts.decode).toBe(3);
      expect(loaded!.composite.data).toEqual(compositePixels().data);
      const layerId = loaded!.document.layers[0]!.id;
      expect(loaded!.layerPixels.get(layerId)?.data).toEqual(sourcePixels().data);
      expect(loaded!.maskPixels.get(layerId)?.data).toEqual(maskPixels().data);
    });

    it('pipelines multi-layer snapshot save and load across the worker pool with deterministic dedup and order', async () => {
      vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
      let activeEncode = 0;
      let maxActiveEncode = 0;
      let activeDecode = 0;
      let maxActiveDecode = 0;
      let seq = 0;

      const { decodeRecoveryPixelResource, encodeRecoveryPixelResource } = await import('@/lib/platform/recoveryResourceCodec');
      setRecoveryResourceWorkerFactoryForTests(() => {
        const worker: RecoveryResourceWorkerLike = {
          onmessage: null,
          onerror: null,
          postMessage(request, transfer = []) {
            const idx = seq;
            seq += 1;
            const isEncode = request.type === 'encode';
            if (isEncode) {
              activeEncode += 1;
              maxActiveEncode = Math.max(maxActiveEncode, activeEncode);
            } else {
              activeDecode += 1;
              maxActiveDecode = Math.max(maxActiveDecode, activeDecode);
            }
            const cloned = structuredClone(request, { transfer });
            const delayMs = Math.max(1, 20 - (idx % 6) * 3);
            setTimeout(() => {
              if (isEncode) activeEncode -= 1;
              else activeDecode -= 1;
              if (cloned.type === 'encode') {
                const pixels = new Uint8Array(cloned.buffer, cloned.byteOffset, cloned.byteLength);
                const encoded = encodeRecoveryPixelResource({
                  kind: cloned.kind,
                  width: cloned.width,
                  height: cloned.height,
                  pixels,
                  knownHashes: cloned.knownHashes.length > 0 ? new Set(cloned.knownHashes) : undefined,
                });
                const buffer = encoded.compressed ? (encoded.compressed.buffer as ArrayBuffer) : null;
                worker.onmessage?.({
                  data: structuredClone({
                    type: 'encoded',
                    requestId: cloned.requestId,
                    contentHash: encoded.contentHash,
                    format: encoded.format,
                    width: encoded.width,
                    height: encoded.height,
                    rawByteLength: encoded.rawByteLength,
                    alreadyStored: encoded.alreadyStored,
                    compression: encoded.compression,
                    byteLength: encoded.byteLength,
                    compressedChecksum: encoded.compressedChecksum,
                    buffer,
                  }, { transfer: buffer ? [buffer] : [] }),
                } as MessageEvent<RecoveryResourceWorkerResponse>);
                return;
              }
              const compressed = new Uint8Array(cloned.buffer, cloned.byteOffset, cloned.byteLength);
              const decoded = decodeRecoveryPixelResource({
                contentHash: cloned.contentHash,
                format: cloned.format,
                width: cloned.width,
                height: cloned.height,
                rawByteLength: cloned.rawByteLength,
                compression: cloned.compression,
                compressedChecksum: cloned.compressedChecksum,
                compressed,
              });
              if (!decoded) {
                worker.onmessage?.({ data: { type: 'decoded', requestId: cloned.requestId, ok: false } } as MessageEvent<RecoveryResourceWorkerResponse>);
                return;
              }
              const rawBuffer = decoded.data.buffer as ArrayBuffer;
              worker.onmessage?.({
                data: structuredClone({
                  type: 'decoded',
                  requestId: cloned.requestId,
                  ok: true,
                  format: decoded.format,
                  width: decoded.width,
                  height: decoded.height,
                  buffer: rawBuffer,
                  byteLength: decoded.data.byteLength,
                  byteOffset: decoded.data.byteOffset,
                }, { transfer: [rawBuffer] }),
              } as MessageEvent<RecoveryResourceWorkerResponse>);
            }, delayMs);
          },
          terminate: vi.fn(),
        };
        return worker;
      });

      const layers = Array.from({ length: 5 }, (_, i) => createRasterLayer({
        name: `L${i}`,
        width: W,
        height: H,
        hasMask: i === 1,
      }));
      const doc = createDocument({ name: 'Multi-layer pooled snapshot', width: W, height: H, layers });
      const composite = compositePixels();
      const mask = maskPixels();
      const layerBuffers = layers.map((_, i) => {
        if (i === 0) return composite; // Alias composite.
        if (i === 2 || i === 4) return sourcePixels(); // Identical pixels across layers 2 & 4.
        const data = new Uint8Array(W * H * 4);
        for (let p = 0; p < data.length; p += 4) {
          data.set([(p + i * 23) & 0xff, (i * 55) & 0xff, 120, 255], p);
        }
        return { width: W, height: H, data };
      });

      const input = {
        document: doc,
        fidelity: 'editable' as const,
        composite,
        readLayerPixels: (layer: typeof layers[number]) => layerBuffers[layers.findIndex((l) => l.id === layer.id)]!,
        readMaskPixels: () => mask,
      };

      const syncExpected = prepareProjectDocumentSnapshot(input, new Set());
      const savedId = await saveProjectDocumentSnapshot(input);

      expect(maxActiveEncode).toBeGreaterThan(1);
      expect(maxActiveEncode).toBeLessThanOrEqual(4);
      // Caller buffers remain intact (not transferred away).
      expect(composite.data.byteLength).toBe(W * H * 4);
      layerBuffers.forEach((buf) => expect(buf.data.byteLength).toBe(W * H * 4));

      const store = new IndexedDbTileStore({ databaseName: PROJECT_SNAPSHOT_TILE_DATABASE });
      const storedRecord = await store.loadDocument<{ resourceRefs?: Record<string, { contentHash: string }> }>(savedId);
      expect(storedRecord?.resourceIds).toEqual(syncExpected.orderedResourceIds);
      expect(storedRecord?.payload.resourceRefs).toMatchObject(syncExpected.resourceRefs);

      const loadDocSpy = vi.spyOn(IndexedDbTileStore.prototype, 'loadDocument');
      const loaded = await loadProjectDocumentSnapshot(savedId);
      expect(loaded).not.toBeNull();
      // Snapshot document record read once instead of once per layer.
      expect(loadDocSpy).toHaveBeenCalledTimes(1);
      expect(maxActiveDecode).toBeGreaterThan(1);
      expect(maxActiveDecode).toBeLessThanOrEqual(4);
      expect(loaded!.composite.data).toEqual(composite.data);
      layers.forEach((layer, idx) => {
        expect(loaded!.layerPixels.get(layer.id)?.data).toEqual(layerBuffers[idx]!.data);
      });
      expect(loaded!.maskPixels.get(layers[1]!.id)?.data).toEqual(mask.data);
    });

    async function flipStoredCasBit(contentHash: string): Promise<void> {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(PROJECT_SNAPSHOT_TILE_DATABASE);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction('tiles', 'readwrite');
          const store = tx.objectStore('tiles');
          const key = `__cas__:${contentHash}`;
          const getReq = store.get(key);
          getReq.onsuccess = () => {
            const row = getReq.result as { data: Uint8Array };
            const mutated = row.data.slice();
            mutated[mutated.byteLength >> 1]! ^= 0x01;
            store.put({ ...row, data: mutated }, key);
          };
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    }

    it('rewrites a bit-flipped project layer on the next save, batch hashScope save, and post-save check', async () => {
      await installInProcessRecoveryWorker();
      const { document } = photoDocument();
      const composite = compositePixels();
      const source = sourcePixels();
      const mask = maskPixels();
      const input = {
        document,
        fidelity: 'editable' as const,
        composite,
        readLayerPixels: () => source,
        readMaskPixels: () => mask,
      };
      const store = new IndexedDbTileStore({ databaseName: PROJECT_SNAPSHOT_TILE_DATABASE });

      // S1 after failed read: second save rewrites the damaged row so the new version opens.
      const v1 = await saveProjectDocumentSnapshotDetailed(input);
      const v1Record = await store.loadDocument<{ resourceRefs: Record<string, { contentHash: string }> }>(v1.tileDocumentId);
      const sourceHash = v1Record!.payload.resourceRefs[`layer:${document.layers[0]!.id}:source`]!.contentHash;
      await flipStoredCasBit(sourceHash);
      await expect(loadProjectDocumentSnapshot(v1.tileDocumentId)).rejects.toThrow();

      const v2 = await saveProjectDocumentSnapshotDetailed(input);
      const loaded2 = await loadProjectDocumentSnapshot(v2.tileDocumentId);
      expect(loaded2?.layerPixels.get(document.layers[0]!.id)?.data).toEqual(source.data);

      // Batch save with a shared hashScope that already cached the damaged hash.
      const hashScope = {};
      await saveProjectDocumentSnapshotAtIdV1(input, 'batch-v1', hashScope);
      await flipStoredCasBit(sourceHash);
      await expect(loadProjectDocumentSnapshot('batch-v1')).rejects.toThrow();
      await saveProjectDocumentSnapshotAtIdV1(input, 'batch-v2', hashScope);
      const loadedBatch = await loadProjectDocumentSnapshot('batch-v2');
      expect(loadedBatch?.layerPixels.get(document.layers[0]!.id)?.data).toEqual(source.data);

      // Silent bit flip without a prior read: post-save worker verification catches and repairs it.
      const freshDb = new IDBFactory();
      vi.stubGlobal('indexedDB', freshDb);
      const s1 = await saveProjectDocumentSnapshotDetailed(input);
      await flipStoredCasBit(sourceHash);
      const s2 = await saveProjectDocumentSnapshotDetailed(input);
      await whenResourceIntegrityChecksIdle();
      const loadedSilent = await loadProjectDocumentSnapshot(s2.tileDocumentId);
      expect(loadedSilent?.layerPixels.get(document.layers[0]!.id)?.data).toEqual(source.data);
      expect((await loadProjectDocumentSnapshot(s1.tileDocumentId))?.layerPixels.get(document.layers[0]!.id)?.data).toEqual(source.data);
    });

    it('sets depthUnreadable only when 16-bit copies were requested and damaged', async () => {
      await installInProcessRecoveryWorker();
      const layer = createRasterLayer({ id: 'layer-deep', name: 'Deep', width: W, height: H });
      const doc = createDocument({ id: 'doc-deep', name: 'Deep Photo', width: W, height: H, bitDepth: 16, layers: [layer] });
      const composite = compositePixels();
      const source = sourcePixels();
      const deepData = new Uint8Array(W * 2 * H * 4);
      for (let i = 0; i < deepData.length; i += 1) deepData[i] = (i * 19 + 7) & 0xff;
      const deep = { width: W * 2, height: H, data: deepData };
      const saved = await saveProjectDocumentSnapshotDetailed({
        document: doc,
        fidelity: 'editable',
        composite,
        readLayerPixels: () => source,
        readLayerDeepPixels: () => deep,
      });

      const full = await loadProjectDocumentSnapshot(saved.tileDocumentId, Infinity);
      expect(full?.document.bitDepth).toBe(16);
      expect(full?.depthUnreadable).toBeUndefined();

      // Not requested or over budget: 8-bit without depthUnreadable.
      expect((await loadProjectDocumentSnapshot(saved.tileDocumentId, 0))?.depthUnreadable).toBeUndefined();
      expect((await loadProjectDocumentSnapshot(saved.tileDocumentId, 1))?.depthUnreadable).toBeUndefined();

      const store = new IndexedDbTileStore({ databaseName: PROJECT_SNAPSHOT_TILE_DATABASE });
      const rec = await store.loadDocument<{ resourceRefs: Record<string, { contentHash: string }> }>(saved.tileDocumentId);
      const deepHash = rec!.payload.resourceRefs[`layer:${layer.id}:deep`]!.contentHash;
      await flipStoredCasBit(deepHash);

      const fallback = await loadProjectDocumentSnapshot(saved.tileDocumentId, Infinity);
      expect(fallback?.document.bitDepth).not.toBe(16);
      expect(fallback?.depthUnreadable).toBe(true);
      // Unrequested still does not flag depthUnreadable.
      expect((await loadProjectDocumentSnapshot(saved.tileDocumentId, 0))?.depthUnreadable).toBeUndefined();
    });
  });

  describe('large layered Mac snapshots and streaming persistence', () => {
    const GIB = 1024 ** 3;
    const onMac = async (ramGb: number) => {
      resetDeviceMemoryForTests();
      installPlatformHost({
        ...webPlatformHost,
        memory: { limits: async () => ({ ok: true, value: { deviceMemoryBytes: ramGb * GIB, heapLimitBytes: 4 * GIB } }) },
      });
      await primeDeviceMemoryFromHost();
    };

    beforeEach(() => {
      vi.stubGlobal('indexedDB', new IDBFactory());
      vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    });

    afterEach(() => {
      installPlatformHost(webPlatformHost);
      resetDeviceMemoryForTests();
    });

    it('admits 50 MP 5- and 8-layer editable versions on >= 16 GB Macs while keeping 8 GB and browser ceilings unchanged', async () => {
      const make50Mp = (count: number) => createDocument({
        name: `50MP-${count}`,
        width: 8660,
        height: 5773,
        layers: Array.from({ length: count }, (_, i) => createRasterLayer({ id: `l-${i}`, name: `L${i}`, width: 8660, height: 5773 })),
      });
      const doc5 = make50Mp(5);
      const doc8 = make50Mp(8);
      const doc12 = make50Mp(12);

      // Browser keeps 640 MiB transient and 1 GiB record ceilings.
      expect(await assessProjectSnapshotCapacity(doc5, 'editable')).toMatchObject({
        decision: 'offer-flattened',
        requested: { transientLimitExceeded: true, recordLimitExceeded: true, canSave: false },
      });

      // 8 GB Mac keeps every browser limit unchanged.
      await onMac(8);
      expect(await assessProjectSnapshotCapacity(doc5, 'editable')).toMatchObject({
        decision: 'offer-flattened',
        requested: { transientLimitExceeded: true, recordLimitExceeded: true, canSave: false },
      });

      // 16 GB and 32 GB Macs stream one plane at a time and admit up to 2 GiB (5 and 8 layers of 50 MP), still refusing > 2 GiB.
      for (const ramGb of [16, 32]) {
        await onMac(ramGb);
        expect(await assessProjectSnapshotCapacity(doc5, 'editable')).toMatchObject({
          decision: 'save-requested',
          requested: { transientLimitExceeded: false, recordLimitExceeded: false, canSave: true },
        });
        expect(await assessProjectSnapshotCapacity(doc8, 'editable')).toMatchObject({
          decision: 'save-requested',
          requested: { transientLimitExceeded: false, recordLimitExceeded: false, canSave: true },
        });
        expect(await assessProjectSnapshotCapacity(doc12, 'editable')).toMatchObject({
          decision: 'offer-flattened',
          requested: { transientLimitExceeded: false, recordLimitExceeded: true, canSave: false },
        });
      }
    });

    it('streams one plane at a time, sweeps partial writes on mid-save full disk or edit, and refuses > 1 GiB reopen in a browser', async () => {
      const { document, background, overlay, composite, sources, masks } = twoLayerDocument();
      const events: string[] = [];
      const saved = await saveStreamingProjectDocumentSnapshotAtIdV1({
        document,
        fidelity: 'editable',
        readComposite: async () => { events.push('read:composite'); return { ...composite, data: composite.data.slice() }; },
        readLayerPixels: async (layer) => {
          events.push(`read:layer:${layer.id}`);
          const buf = sources.get(layer.id)!;
          return { ...buf, data: buf.data.slice() };
        },
        readMaskPixels: async (layer) => {
          events.push(`read:mask:${layer.id}`);
          const buf = masks.get(layer.id)!;
          return { ...buf, data: buf.data.slice() };
        },
      }, 'stream-v1');

      expect(events).toEqual([
        'read:composite',
        `read:layer:${background.id}`,
        `read:layer:${overlay.id}`,
        `read:mask:${overlay.id}`,
      ]);
      const loaded = await loadProjectDocumentSnapshot(saved.tileDocumentId);
      expect(loaded?.fidelity).toBe('editable');
      expect(loaded?.composite.data).toEqual(composite.data);
      expect(loaded?.layerPixels.get(background.id)?.data).toEqual(sources.get(background.id)?.data);
      expect(loaded?.layerPixels.get(overlay.id)?.data).toEqual(sources.get(overlay.id)?.data);
      expect(loaded?.maskPixels.get(overlay.id)?.data).toEqual(masks.get(overlay.id)?.data);
      const casAfterV1 = [...await listProjectSnapshotCasHashes()].sort();

      // Mid-save full disk (QuotaExceededError on 2nd new CAS write): throws StorageFullError, keeps v1 intact, sweeps partial CAS keys.
      const v2Composite = solidBuffer(6, 4, 141);
      const v2Bg = solidBuffer(6, 4, 151);
      const v2Overlay = solidBuffer(6, 4, 161);
      const v2Mask = solidBuffer(6, 4, 171);
      const origPut = IDBObjectStore.prototype.put;
      let putCount = 0;
      IDBObjectStore.prototype.put = function (...args: Parameters<IDBObjectStore['put']>) {
        if (this.name === 'tiles') {
          putCount += 1;
          if (putCount === 2) throw new DOMException('Quota exceeded', 'QuotaExceededError');
        }
        return origPut.apply(this, args);
      };
      try {
        await expect(saveStreamingProjectDocumentSnapshotAtIdV1({
          document,
          fidelity: 'editable',
          readComposite: async () => ({ ...v2Composite, data: v2Composite.data.slice() }),
          readLayerPixels: async (layer) => {
            const buf = layer.id === background.id ? v2Bg : v2Overlay;
            return { ...buf, data: buf.data.slice() };
          },
          readMaskPixels: async () => ({ ...v2Mask, data: v2Mask.data.slice() }),
        }, 'stream-v2-full-disk')).rejects.toThrow(StorageFullError);
      } finally {
        IDBObjectStore.prototype.put = origPut;
      }
      expect(await loadProjectDocumentSnapshotHeader('stream-v2-full-disk')).toBeNull();
      expect([...await listProjectSnapshotCasHashes()].sort()).toEqual(casAfterV1);
      expect((await loadProjectDocumentSnapshot(saved.tileDocumentId))?.composite.data).toEqual(composite.data);

      // Mid-save edit (assertStillValid throws after layer 1): aborts cleanly and sweeps partial CAS keys.
      let reads = 0;
      await expect(saveStreamingProjectDocumentSnapshotAtIdV1({
        document,
        fidelity: 'editable',
        assertStillValid: () => { if (reads >= 2) throw new Error('edited mid-save'); },
        readComposite: async () => { reads += 1; return { ...v2Composite, data: v2Composite.data.slice() }; },
        readLayerPixels: async (layer) => {
          reads += 1;
          const buf = layer.id === background.id ? v2Bg : v2Overlay;
          return { ...buf, data: buf.data.slice() };
        },
        readMaskPixels: async () => ({ ...v2Mask, data: v2Mask.data.slice() }),
      }, 'stream-v2-edited')).rejects.toThrow('edited mid-save');
      expect(await loadProjectDocumentSnapshotHeader('stream-v2-edited')).toBeNull();
      expect([...await listProjectSnapshotCasHashes()].sort()).toEqual(casAfterV1);

      // A > 1 GiB stored version header opens on a 32 GB Mac and is refused in plain words in a browser and on an 8 GB Mac.
      const bigLayers = Array.from({ length: 5 }, (_, i) => createRasterLayer({ id: `big-${i}`, name: `Big ${i}`, width: 8660, height: 5773 }));
      const bigDoc = createDocument({ name: 'Big 50MP', width: 8660, height: 5773, layers: bigLayers });
      const bigIds = [PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID, ...bigLayers.map((l) => projectSnapshotLayerSourceResourceId(l.id))];
      const bigRefs = Object.fromEntries(bigIds.map((id, i) => [id, { contentHash: `rgba8:8660x5773:${i.toString().padStart(8, '0')}`, format: 'rgba8' as const, width: 8660, height: 5773, byteLength: 1024 }]));
      const db = await new Promise<IDBDatabase>((resolve) => {
        const req = indexedDB.open(PROJECT_SNAPSHOT_TILE_DATABASE, 2);
        req.onsuccess = () => resolve(req.result);
      });
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('documents', 'readwrite');
        tx.objectStore('documents').put({
          documentId: 'stored-2gb',
          estimatedBytes: 6 * 1024,
          payload: { version: 1, document: bigDoc, fidelity: 'editable', resourceRefs: bigRefs },
          resourceIds: bigIds,
          resourceHashes: Object.values(bigRefs).map((r) => r.contentHash),
          savedAt: Date.now(),
          sessionKey: 'stored-2gb',
          version: 1,
        }, 'stored-2gb');
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();

      await onMac(32);
      expect((await loadProjectDocumentSnapshotHeader('stored-2gb'))?.document.layers).toHaveLength(5);

      installPlatformHost(webPlatformHost);
      resetDeviceMemoryForTests();
      await expect(loadProjectDocumentSnapshotHeader('stored-2gb')).rejects.toThrow(ProjectSnapshotCapacityError);
      await expect(loadProjectDocumentSnapshotHeader('stored-2gb')).rejects.toThrow(/too large to open in a browser/u);

      await onMac(8);
      await expect(loadProjectDocumentSnapshotHeader('stored-2gb')).rejects.toThrow(ProjectSnapshotCapacityError);
      await expect(loadProjectDocumentSnapshotHeader('stored-2gb')).rejects.toThrow(/too large for this device/u);
    });
  });
});
