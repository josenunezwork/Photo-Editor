import { IDBFactory, IDBKeyRange, IDBObjectStore } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { planDocumentGeometry } from '@/lib/document/documentGeometry';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import * as LayerModule from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import type { PixelBuffer } from '@/lib/export/encode';
import { IndexedDbTileStore, extractRgbaTiles, type TileDocumentResourceSave } from '@/lib/platform/tileStore';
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
  snapshotBytesForRefs,
  withProjectSnapshotDeletionQueue,
} from './projectDocuments';
import { loadSnapshotFittedComposite } from './projectSnapshotCompositeRead';
import { PROJECT_SNAPSHOT_RECORD_BYTES_MESSAGE } from './libraryRecordGuards';
import type { LibraryDocumentRef } from './types';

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
  const saves: TileDocumentResourceSave[] = [...resources].map(([resourceId, pixels]) => ({
    checkpoint: {
      documentId: tileDocumentId,
      height: pixels.height,
      layerId: resourceId,
      revision: document.revision,
      savedAt,
      tileSize: 256,
      width: pixels.width,
    },
    mode: 'replace',
    tiles: extractRgbaTiles(pixels.data, pixels.width, pixels.height),
  }));
  const store = new IndexedDbTileStore({ databaseName: 'gimpshop-library-tiles' });
  await store.saveDocument({
    documentId: tileDocumentId,
    estimatedBytes: [...resources.values()].reduce((total, pixels) => total + pixels.data.byteLength, 0),
    payload: fidelity === undefined
      ? { version: 1 as const, document }
      : { version: 1 as const, document, fidelity },
    resourceIds: saves.map((resource) => resource.checkpoint.layerId),
    savedAt,
    sessionKey: tileDocumentId,
    version: 1,
  }, saves);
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

  it('gives back an 8-bit document, since a project version holds 8-bit pixels', async () => {
    const { document, composite, sources, masks } = twoLayerDocument();
    const tileDocumentId = await saveProjectDocumentSnapshot({
      document: { ...document, bitDepth: 16 }, composite,
      readLayerPixels: (layer) => sources.get(layer.id) ?? null, readMaskPixels: (layer) => masks.get(layer.id) ?? null,
    });
    expect((await loadProjectDocumentSnapshot(tileDocumentId))?.document).not.toHaveProperty('bitDepth');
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

  it('renews every remaining eager claim between successive physical deletes', async () => {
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
    const originalDelete = IndexedDbTileStore.prototype.deleteDocument;
    const competingClaims: Awaited<ReturnType<typeof claimTileDeletion>>[] = [];
    const deleteSpy = vi.spyOn(IndexedDbTileStore.prototype, 'deleteDocument')
      .mockImplementation(async function (this: IndexedDbTileStore, tileDocumentId: string): Promise<void> {
        await originalDelete.call(this, tileDocumentId);
        clock += Math.floor(TILE_DELETE_LEASE_MS * 0.6);
        competingClaims.push(await claimTileDeletion('competing-renewal-worker', clock));
      });
    try {
      await deleteProjectWithTileIntegrity('project-delete-renew-claims', clock);
    } finally {
      deleteSpy.mockRestore();
      nowSpy.mockRestore();
    }

    expect(competingClaims).toEqual([null, null, null]);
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
      const deleteSpy = vi.spyOn(IndexedDbTileStore.prototype, 'deleteDocument')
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
      const deleteSpy = vi.spyOn(IndexedDbTileStore.prototype, 'deleteDocument')
        .mockRejectedValueOnce(new Error('forced eager tile deletion failure'));
      try {
        await expect(deleteProjectWithTileIntegrity('project-delete-claim-failure', clock)).resolves
          .toMatchObject({ id: 'project-delete-claim-failure' });
        expect(deleteSpy).toHaveBeenCalledWith(saved.tileDocumentId);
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

  it('reserves the linked archive and prepared result in one Library scan', async () => {
    const original = prepareProjectDocumentSnapshot(input(), new Set());
    const result = prepareProjectDocumentSnapshot(input(), new Set(original.casWrites.map(write => write.contentHash)));
    const scan = vi.spyOn(IDBObjectStore.prototype, 'getAll');
    try {
      const saved = await savePreparedLinkedProjectDocumentSnapshots(original, result, () => true);
      expect(saved?.original.tileDocumentId).not.toBe(saved?.result.tileDocumentId);
      expect(scan.mock.contexts.filter(store => (store as IDBObjectStore).name === 'projects')).toHaveLength(1);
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
    const spy = vi.spyOn(IndexedDbTileStore.prototype, 'deleteDocument').mockRejectedValueOnce(new Error('storage failure'));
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
