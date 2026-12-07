import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { encodePixelsToBlob, type PixelBuffer } from '@/lib/export/encode';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { IndexedDbTileStore } from '@/lib/platform/tileStore';

import { ingestFilesToProject, type IngestDeps, type IngestSource } from './bulkIngest';
import {
  discardFreshProjectDocumentSnapshotV1,
  loadProjectDocumentSnapshot,
  saveProjectDocumentSnapshotAtIdV1,
  type ProjectSnapshotHashScope,
} from './projectDocuments';
import type { LibraryDocumentRef } from './types';

// Safari and Firefox drops carry no file handle, so every photo is saved as a snapshot. Real snapshot
// saves on fake IndexedDB; only the image decode is replaced, by the repo's own PNG decoder.

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  const openModule = await import('@/lib/image/open');
  const { decodePngPixels } = await import('@/lib/image/pngDecoder');
  vi.spyOn(openModule, 'openImageFile').mockImplementation(async (file) => {
    const decoded = await decodePngPixels(new Uint8Array(await file.arrayBuffer()));
    return { width: decoded.width, height: decoded.height, originalWidth: decoded.width, originalHeight: decoded.height, pixels: decoded } as never;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** A distinct 2x2 photo per index, so every photo stores its own pixel resource. */
async function photoSources(count: number): Promise<IngestSource[]> {
  const sources: IngestSource[] = [];
  for (let index = 0; index < count; index += 1) {
    const data = new Uint8Array(16);
    for (let pixel = 0; pixel < 4; pixel += 1) data.set([index & 255, (index >> 8) & 255, pixel * 60, 255], pixel * 4);
    const blob = await encodePixelsToBlob({ width: 2, height: 2, data }, { format: 'png' });
    sources.push({ file: new File([new Uint8Array(await blob.arrayBuffer())], `photo-${index}.png`, { type: 'image/png' }) });
  }
  return sources;
}

function collectingDeps(): { deps: IngestDeps; refs: LibraryDocumentRef[] } {
  const refs: LibraryDocumentRef[] = [];
  return {
    refs,
    deps: {
      addDocumentToProject: async (_projectId, ref) => { refs.push(ref); },
      addDocumentsToProject: async (_projectId, batch) => { refs.push(...batch); },
      readConcurrency: 3,
    },
  };
}

async function measure(count: number): Promise<{ listings: number; keysListed: number; ms: number; added: number }> {
  const sources = await photoSources(count);
  const listing = vi.spyOn(IndexedDbTileStore.prototype, 'listCasResourceHashes');
  const { deps } = collectingDeps();
  const started = performance.now();
  const summary = await ingestFilesToProject(sources, 'project', deps);
  const ms = performance.now() - started;
  const listings = listing.mock.calls.length;
  let keysListed = 0;
  for (const result of listing.mock.results) keysListed += (await (result.value as Promise<Set<string>>)).size;
  listing.mockRestore();
  return { listings, keysListed, ms, added: summary.added };
}

describe('stored pixel hashes during a snapshot import', () => {
  it('lists the stored hashes once per batch, not once per photo', async () => {
    const result = await measure(60);
    expect(result.added).toBe(60);
    expect(result.listings).toBe(1);
  });

  it('stores the same pixel resources as listing before every photo', async () => {
    const sources = await photoSources(30);
    // Two photos whose pixels match an earlier one: the batch hint must reuse, not rewrite, their resource.
    sources.push({ file: new File([await sources[3]!.file.arrayBuffer()], 'again-3.png', { type: 'image/png' }) });
    sources.push({ file: new File([await sources[17]!.file.arrayBuffer()], 'again-17.png', { type: 'image/png' }) });
    const { deps, refs } = collectingDeps();
    const summary = await ingestFilesToProject(sources, 'project', deps);
    expect(summary.added).toBe(32);
    const hashes = await new IndexedDbTileStore({ databaseName: 'gimpshop-library-tiles' }).listCasResourceHashes();
    expect(hashes.size).toBe(30);
    for (const ref of refs) {
      if (ref.source.kind !== 'snapshot') throw new Error('expected snapshot refs');
      expect(await loadProjectDocumentSnapshot(ref.source.tileDocumentId)).not.toBeNull();
    }
  });

  it('lists again when a listed resource was deleted since, instead of failing the save', async () => {
    const layer = createRasterLayer({ name: 'Background', width: 2, height: 2 });
    const document = createDocument({ name: 'Photo', width: 2, height: 2, layers: [layer] });
    const composite: PixelBuffer = { width: 2, height: 2, data: new Uint8Array(16).fill(77) };
    const input = { document, composite, readLayerPixels: () => composite, readMaskPixels: () => null, fidelity: 'flattened' as const };
    const scope: ProjectSnapshotHashScope = {};

    const first = await saveProjectDocumentSnapshotAtIdV1(input, 'first-photo', scope);
    // A photo whose ref never landed is discarded mid-batch, taking its only pixel resource with it.
    expect(await discardFreshProjectDocumentSnapshotV1(first)).toEqual({ status: 'deleted' });
    expect((await scope.stored)?.size).toBeGreaterThan(0);

    const listing = vi.spyOn(IndexedDbTileStore.prototype, 'listCasResourceHashes');
    const second = await saveProjectDocumentSnapshotAtIdV1(input, 'second-photo', scope);
    expect(listing).toHaveBeenCalledTimes(1);
    expect((await loadProjectDocumentSnapshot(second.tileDocumentId))?.composite.data).toEqual(composite.data);
  });

  // Measurement, not a gate: INGEST_HASH_BENCH=1 npx vitest run src/lib/library/bulkIngest.hashListing.test.ts
  it.runIf(process.env.INGEST_HASH_BENCH === '1')('measures 200, 1,000 and 3,000 photos', async () => {
    // Safari and Firefox report a storage estimate; without one every save also sums all stored
    // documents (the no-estimate fallback), which would swamp the listing cost being measured.
    vi.stubGlobal('navigator', { storage: { estimate: async () => ({ quota: 1e12, usage: 0 }) } });
    const sizes = (process.env.INGEST_HASH_BENCH_SIZES ?? '200,1000,3000').split(',').map(Number);
    for (const count of sizes) {
      vi.stubGlobal('indexedDB', new IDBFactory());
      const result = await measure(count);
      console.log(`[ingest-hash-bench] N=${count} listings=${result.listings} keysListed=${result.keysListed} ms=${result.ms.toFixed(0)} added=${result.added}`);
      expect(result.added).toBe(count);
    }
  }, 1_800_000);
});
