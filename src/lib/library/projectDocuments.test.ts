import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { PixelBuffer } from '@/lib/export/encode';
import { extractRgbaTiles } from '@/lib/tileStore';

import {
  MAX_PROJECT_SNAPSHOT_AGGREGATE_BYTES,
  MAX_PROJECT_SNAPSHOT_RECORD_BYTES,
  assembleSnapshotPixelBuffer,
  deleteProjectDocumentSnapshot,
  loadProjectDocumentSnapshot,
  projectDocumentToFile,
  projectSnapshotBudgetError,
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
    expect(loaded?.document.width).toBe(6);
    expect(loaded?.document.height).toBe(4);
    expect(loaded?.document.layers.map((layer) => layer.id)).toEqual([background.id, overlay.id]);

    expect(loaded?.composite.data).toEqual(composite.data);
    expect(loaded?.layerPixels.get(background.id)?.data).toEqual(sources.get(background.id)?.data);
    expect(loaded?.layerPixels.get(overlay.id)?.data).toEqual(sources.get(overlay.id)?.data);
    expect(loaded?.maskPixels.get(overlay.id)?.data).toEqual(masks.get(overlay.id)?.data);
    expect(loaded?.maskPixels.has(background.id)).toBe(false);
  });

  it('persists a layer as metadata-only when no source pixels are supplied', async () => {
    const { document, background, overlay, composite, sources } = twoLayerDocument();

    const tileDocumentId = await saveProjectDocumentSnapshot({
      document,
      composite,
      readLayerPixels: (layer) => (layer.id === background.id ? sources.get(layer.id) ?? null : null),
    });

    const loaded = await loadProjectDocumentSnapshot(tileDocumentId);
    expect(loaded?.layerPixels.has(background.id)).toBe(true);
    expect(loaded?.layerPixels.has(overlay.id)).toBe(false);
    // The overlay still round-trips as document metadata.
    expect(loaded?.document.layers.some((layer) => layer.id === overlay.id)).toBe(true);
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
