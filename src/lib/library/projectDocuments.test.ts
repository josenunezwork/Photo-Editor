import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import * as LayerModule from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import type { PixelBuffer } from '@/lib/export/encode';
import { IndexedDbTileStore, extractRgbaTiles, type TileDocumentResourceSave } from '@/lib/tileStore';
import { MAX_DOCUMENT_VERSIONS, loadTileMaintenanceRecords, saveProject } from './libraryDb';

import {
  MAX_PROJECT_SNAPSHOT_AGGREGATE_BYTES,
  MAX_PROJECT_SNAPSHOT_RECORD_BYTES,
  MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES,
  PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID,
  assembleSnapshotPixelBuffer,
  assessProjectSnapshotCapacity,
  deleteProjectDocumentSnapshot,
  estimateProjectSnapshotBytes,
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
  snapshotBytesForRefs,
} from './projectDocuments';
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
    expect(projectSnapshotBudgetError(MAX_PROJECT_SNAPSHOT_RECORD_BYTES + 1, 0)).toMatch(/per-record/);
  });

  it('rejects a snapshot that overflows the aggregate cap', () => {
    // Under the per-record cap, but the running aggregate pushes it over.
    const estimate = MAX_PROJECT_SNAPSHOT_RECORD_BYTES - 1;
    const aggregate = MAX_PROJECT_SNAPSHOT_AGGREGATE_BYTES - estimate + 1;
    expect(projectSnapshotBudgetError(estimate, aggregate)).toMatch(/aggregate/);
  });

  it('rejects a non-finite estimate', () => {
    expect(projectSnapshotBudgetError(Number.POSITIVE_INFINITY, 0)).toMatch(/per-record/);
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

  it('offers rather than silently selecting flattened when editable exceeds the transient ceiling', async () => {
    const layer = createRasterLayer({ name: 'Large', width: 6_000, height: 6_000 });
    const document = createDocument({ name: 'Large', width: 6_000, height: 6_000, layers: [layer] });
    const result = await assessProjectSnapshotCapacity(document, 'editable');

    expect(result.requested.estimatedBytes).toBeGreaterThan(MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES);
    expect(result.requested.transientLimitExceeded).toBe(true);
    expect(result.flattenedAlternative?.canSave).toBe(true);
    expect(result.decision).toBe('offer-flattened');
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

  it('defaults literal legacy editable and flattened snapshots without LUT assets or layout frames', async () => {
    const { document, background, overlay, composite, sources, masks } = twoLayerDocument();
    const legacy = { ...document } as Partial<typeof document>;
    delete legacy.lutAssets;
    delete legacy.layoutFrames;
    await storeRawSnapshot('legacy-lut-editable', legacy as typeof document, new Map([
      [PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID, composite],
      [projectSnapshotLayerSourceResourceId(background.id), sources.get(background.id)!],
      [projectSnapshotLayerSourceResourceId(overlay.id), sources.get(overlay.id)!],
      [projectSnapshotLayerMaskResourceId(overlay.id), masks.get(overlay.id)!],
    ]), 'editable');
    await storeRawSnapshot('legacy-lut-flat', legacy as typeof document, new Map([[PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID, composite]]), 'flattened');

    const editable = await loadProjectDocumentSnapshot('legacy-lut-editable');
    const flattened = await loadProjectDocumentSnapshot('legacy-lut-flat');
    expect(Object.getPrototypeOf(editable!.document.lutAssets)).toBeNull();
    expect(Object.getPrototypeOf(flattened!.document.lutAssets)).toBeNull();
    expect(editable!.document.lutAssets).toEqual({});
    expect(flattened!.document.lutAssets).toEqual({});
    expect(editable!.document.layoutFrames).toEqual([]);
    expect(flattened!.document.layoutFrames).toEqual([]);
  });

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
    expect(loaded?.fidelity).toBe('flattened');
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
