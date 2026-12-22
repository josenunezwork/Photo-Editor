import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { encodePixelsToBlob } from '@/lib/export/encode';
import { toSyncableProject } from '@/lib/hosted/syncEngine';
import { buildProjectArchiveWithManifest } from '@/lib/project/projectArchive';

import { ingestFilesToProject } from './bulkIngest';
import {
  appendProjectDocument,
  appendProjectDocuments,
  claimTileDeletion,
  duplicateProjectWithTileIntegrity,
  loadProject,
  loadProjects,
  MAX_PRODUCT_HANDLE_CHARS,
  MAX_PRODUCT_IMAGE_POSITION,
  MAX_PRODUCT_SKU_CHARS,
  MAX_PRODUCT_TITLE_CHARS,
  mutateProject,
  reconcileTileIntegrity,
  removeProjectDocument,
  saveProject,
} from './libraryDb';
import { saveProjectProductListMatches } from './organization-lazy/productListMatch';
import { TILE_REPAIR_ORPHAN_GRACE_MS } from './tileIntegrity';
import type { LibraryProject } from './types';

const SYNC_ENGINE_SOURCE = readFileSync(
  fileURLToPath(new URL('../hosted/syncEngine.ts', import.meta.url)),
  'utf8',
);

function makeProject(overrides: Partial<LibraryProject> = {}): LibraryProject {
  return {
    id: 'catalogue-1',
    name: 'Spring Catalogue',
    createdAt: 1_000,
    updatedAt: 2_000,
    documents: [
      {
        id: 'photo-1',
        title: '01-61362GY-A_f1',
        width: 1000,
        height: 1000,
        layerCount: 1,
        thumbnail: null,
        addedAt: 1_000,
        rating: 4,
        flag: 'pick',
        source: { kind: 'snapshot', tileDocumentId: 'tile-1' },
      },
    ],
    ...overrides,
  };
}

function putRawProject(value: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('gimpshop-library');
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('projects', 'readwrite');
      tx.objectStore('projects').put(value as never);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('raw put failed'));
      };
    };
    request.onerror = () => reject(request.error ?? new Error('raw open failed'));
  });
}

function getRawProject(id: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('gimpshop-library');
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('projects', 'readonly');
      const getReq = tx.objectStore('projects').get(id);
      tx.oncomplete = () => {
        db.close();
        resolve(getReq.result);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('raw get failed'));
      };
    };
    request.onerror = () => reject(request.error ?? new Error('raw open failed'));
  });
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
});

describe('LibraryDocumentRef product metadata storage boundary', () => {
  it('round-trips matched SKU, handle, title, and imagePosition while leaving existing fields untouched', async () => {
    const base = makeProject();
    await saveProject(base);
    expect((await loadProject('catalogue-1'))?.documents[0]?.product).toBeUndefined();

    const updated = await mutateProject('catalogue-1', (project) => ({
      ...project,
      updatedAt: project.updatedAt + 1,
      documents: project.documents.map((doc) => ({
        ...doc,
        product: {
          sku: '61362GY-A',
          handle: 'standard-metal-locker-single-tier-gray',
          title: 'Standard Metal Locker - Single Tier - Gray',
          imagePosition: 2,
        },
      })),
    }));

    expect(updated.status).toBe('changed');
    const loaded = await loadProject('catalogue-1');
    expect(loaded?.documents[0]).toMatchObject({
      id: 'photo-1',
      title: '01-61362GY-A_f1',
      rating: 4,
      flag: 'pick',
      product: {
        sku: '61362GY-A',
        handle: 'standard-metal-locker-single-tier-gray',
        title: 'Standard Metal Locker - Single Tier - Gray',
        imagePosition: 2,
      },
    });
  });

  it('rejects extra CSV columns and malformed product values on write while keeping the project, photo, and tile references intact on load', async () => {
    await saveProject(makeProject({ id: 'seed-db', createdAt: 1_000 }));

    await expect(
      saveProjectProductListMatches('seed-db', 1_000, [
        {
          photoId: 'photo-1',
          product: {
            sku: '61362GY-A',
            vendor: 'Acme',
          } as never,
        },
      ]),
    ).rejects.toThrow('Cannot store malformed product details.');

    const withExtraCsvField = makeProject({
      id: 'extra-col',
      documents: [
        {
          ...makeProject().documents[0]!,
          source: { kind: 'snapshot', tileDocumentId: 'tile-extra-col' },
          product: {
            sku: '61362GY-A',
            vendor: 'Acme',
            imageSrc: 'https://example.com/01.jpg',
          } as never,
        },
      ],
    });
    await expect(saveProject(withExtraCsvField)).rejects.toThrow('Cannot store a malformed library project.');

    await putRawProject(withExtraCsvField);
    const loadedExtra = await loadProject('extra-col');
    expect(loadedExtra).not.toBeNull();
    expect(loadedExtra?.documents).toHaveLength(1);
    expect(loadedExtra?.documents[0]).toMatchObject({
      id: 'photo-1',
      title: '01-61362GY-A_f1',
      rating: 4,
      flag: 'pick',
      source: { kind: 'snapshot', tileDocumentId: 'tile-extra-col' },
    });
    expect(loadedExtra?.documents[0]?.product).toBeUndefined();
    expect('product' in (loadedExtra?.documents[0] ?? {})).toBe(false);

    const allLoaded = await loadProjects();
    const fromAll = allLoaded.find((project) => project.id === 'extra-col');
    expect(fromAll?.documents[0]?.id).toBe('photo-1');
    expect(fromAll?.documents[0]?.product).toBeUndefined();

    // Reading ignores invalid product metadata without rewriting or deleting the stored row.
    const rawAfterRead = (await getRawProject('extra-col')) as {
      documents: { product?: Record<string, unknown> }[];
    };
    expect(rawAfterRead.documents[0]?.product).toEqual({
      sku: '61362GY-A',
      vendor: 'Acme',
      imageSrc: 'https://example.com/01.jpg',
    });

    // Tile maintenance still counts the project's snapshot tiles as referenced.
    const integrity = await reconcileTileIntegrity(['tile-1', 'tile-extra-col'], 10_000);
    expect(integrity.referencedTileIds).toEqual(['tile-1', 'tile-extra-col']);
    expect(integrity.orphanTileIds).toEqual([]);

    const invalidCases = [
      { id: 'empty-product', product: {} },
      { id: 'empty-sku', product: { sku: '' } },
      { id: 'control-char', product: { sku: '61362\nGY' } },
      { id: 'long-sku', product: { sku: 'X'.repeat(MAX_PRODUCT_SKU_CHARS + 1) } },
      { id: 'long-handle', product: { handle: 'h'.repeat(MAX_PRODUCT_HANDLE_CHARS + 1) } },
      { id: 'long-title', product: { title: 't'.repeat(MAX_PRODUCT_TITLE_CHARS + 1) } },
      { id: 'zero-pos', product: { sku: '61362GY-A', imagePosition: 0 } },
      { id: 'huge-pos', product: { sku: '61362GY-A', imagePosition: MAX_PRODUCT_IMAGE_POSITION + 1 } },
    ];

    for (const entry of invalidCases) {
      const tileId = `tile-${entry.id}`;
      const candidate = makeProject({
        id: entry.id,
        documents: [
          {
            ...makeProject().documents[0]!,
            source: { kind: 'snapshot', tileDocumentId: tileId },
            product: entry.product as never,
          },
        ],
      });
      await expect(saveProject(candidate)).rejects.toThrow('Cannot store a malformed library project.');
      await putRawProject(candidate);
      const survived = await loadProject(entry.id);
      expect(survived).not.toBeNull();
      expect(survived?.documents[0]?.id).toBe('photo-1');
      expect(survived?.documents[0]?.product).toBeUndefined();
      expect('product' in (survived?.documents[0] ?? {})).toBe(false);
    }

    // Mutating unrelated fields on a project that had bad product metadata succeeds, while writing bad product metadata fails.
    await expect(
      mutateProject('extra-col', (project) => ({
        ...project,
        updatedAt: project.updatedAt + 1,
        documents: project.documents.map((doc) => ({
          ...doc,
          product: { sku: '61362GY-A', vendor: 'Acme' } as never,
        })),
      })),
    ).rejects.toThrow('Cannot store a malformed library project.');

    const mutated = await mutateProject('extra-col', (project) => ({
      ...project,
      updatedAt: project.updatedAt + 1,
      notes: 'Still editable',
    }));
    expect(mutated.status).toBe('changed');
  });

  it('loads a row carrying both a malformed product and a malformed productFamily, keeps tiles referenced, and permits unrelated rating mutations', async () => {
    await saveProject(makeProject({ id: 'seed-db', createdAt: 1_000 }));

    const badProduct = { sku: '61362GY-A', vendor: 'Acme' };
    const badFamily = { kind: 'family', id: 'stem:locker', label: 'Lockers', confidence: 0.9 };
    const validProduct = { sku: '62362TN-A', handle: 'metal-locker-tan', title: 'Metal Locker - Tan', imagePosition: 1 };
    const validFamily = { kind: 'family' as const, id: 'stem:locker', label: 'Lockers' };

    const rawRow = makeProject({
      id: 'both-malformed',
      documents: [
        {
          ...makeProject().documents[0]!,
          id: 'photo-both-bad',
          source: { kind: 'snapshot', tileDocumentId: 'tile-both-bad' },
          product: badProduct as never,
          productFamily: badFamily as never,
        },
        {
          ...makeProject().documents[0]!,
          id: 'photo-good-product-bad-family',
          source: { kind: 'snapshot', tileDocumentId: 'tile-good-prod' },
          product: validProduct,
          productFamily: badFamily as never,
        },
        {
          ...makeProject().documents[0]!,
          id: 'photo-bad-product-good-family',
          source: { kind: 'snapshot', tileDocumentId: 'tile-good-fam' },
          product: badProduct as never,
          productFamily: validFamily,
        },
        {
          ...makeProject().documents[0]!,
          id: 'photo-both-valid',
          source: { kind: 'snapshot', tileDocumentId: 'tile-both-valid' },
          product: validProduct,
          productFamily: validFamily,
        },
      ],
    });

    await putRawProject(rawRow);

    const loaded = await loadProject('both-malformed');
    expect(loaded).not.toBeNull();
    expect(loaded!.documents.map((doc) => doc.id)).toEqual([
      'photo-both-bad',
      'photo-good-product-bad-family',
      'photo-bad-product-good-family',
      'photo-both-valid',
    ]);

    const bothBadDoc = loaded!.documents[0]!;
    expect(bothBadDoc.product).toBeUndefined();
    expect(bothBadDoc.productFamily).toBeUndefined();
    expect('product' in bothBadDoc).toBe(false);
    expect('productFamily' in bothBadDoc).toBe(false);

    expect(loaded!.documents[1]!.product).toEqual(validProduct);
    expect('productFamily' in loaded!.documents[1]!).toBe(false);

    expect('product' in loaded!.documents[2]!).toBe(false);
    expect(loaded!.documents[2]!.productFamily).toEqual(validFamily);

    expect(loaded!.documents[3]!.product).toEqual(validProduct);
    expect(loaded!.documents[3]!.productFamily).toEqual(validFamily);

    const fromList = (await loadProjects()).find((candidate) => candidate.id === 'both-malformed');
    expect(fromList).toBeDefined();
    expect('product' in fromList!.documents[0]!).toBe(false);
    expect('productFamily' in fromList!.documents[0]!).toBe(false);

    // Reads do not rewrite the stored row on disk.
    const storedAfterRead = (await getRawProject('both-malformed')) as {
      documents: Array<{ product?: unknown; productFamily?: unknown }>;
    };
    expect(storedAfterRead.documents[0]?.product).toEqual(badProduct);
    expect(storedAfterRead.documents[0]?.productFamily).toEqual(badFamily);

    // Tile integrity keeps every snapshot tile referenced across grace expiry.
    const physicalTiles = ['tile-1', 'tile-both-bad', 'tile-good-prod', 'tile-good-fam', 'tile-both-valid'];
    const t0 = 20_000;
    const pass1 = await reconcileTileIntegrity(physicalTiles, t0);
    expect(pass1.referencedTileIds).toEqual([...physicalTiles].sort());
    expect(pass1.orphanTileIds).toEqual([]);
    const pass2 = await reconcileTileIntegrity(physicalTiles, t0 + TILE_REPAIR_ORPHAN_GRACE_MS + 1_000);
    expect(pass2.orphanTileIds).toEqual([]);
    expect(await claimTileDeletion('worker-both-bad', t0 + TILE_REPAIR_ORPHAN_GRACE_MS + 2_000)).toBeNull();

    // Unrelated rating mutation succeeds and leaves both malformed values absent in memory.
    const rated = await mutateProject('both-malformed', (current) => ({
      ...current,
      updatedAt: current.updatedAt + 1,
      documents: current.documents.map((doc) => (doc.id === 'photo-both-bad' ? { ...doc, rating: 5 } : doc)),
    }));
    expect(rated.status).toBe('changed');
    if (rated.status === 'changed') {
      const ratedDoc = rated.project.documents[0]!;
      expect(ratedDoc.rating).toBe(5);
      expect(ratedDoc.product).toBeUndefined();
      expect(ratedDoc.productFamily).toBeUndefined();
      expect('product' in ratedDoc).toBe(false);
      expect('productFamily' in ratedDoc).toBe(false);
    }

    const reloaded = await loadProject('both-malformed');
    expect(reloaded!.documents[0]!.rating).toBe(5);
    expect('product' in reloaded!.documents[0]!).toBe(false);
    expect('productFamily' in reloaded!.documents[0]!).toBe(false);
  });

  it('loads a row carrying malformed product, productFamily, and replacedSource together, keeps tiles referenced, enforces all three write guards, and permits unrelated rating mutations', async () => {
    await saveProject(makeProject({ id: 'seed-db', createdAt: 1_000 }));

    const badProduct = { sku: '61362GY-A', vendor: 'Acme' };
    const badFamily = { kind: 'family', id: 'stem:locker', label: 'Lockers', confidence: 0.9 };
    const badReplaced = { tileDocumentId: 'tile-three-bad', archivedVersionId: 'missing-ver', priorVersionIds: ['other-ver'] };
    const validProduct = { sku: '62362TN-A', handle: 'metal-locker-tan', title: 'Metal Locker - Tan', imagePosition: 1 };
    const validFamily = { kind: 'family' as const, id: 'stem:locker', label: 'Lockers' };
    const validReplaced = { tileDocumentId: 'tile-all-valid', archivedVersionId: 'ver-1', priorVersionIds: ['ver-1'] };

    await expect(
      saveProject(makeProject({
        id: 'reject-bad-replaced',
        documents: [{
          ...makeProject().documents[0]!,
          source: { kind: 'snapshot', tileDocumentId: 'tile-reject-replaced' },
          replacedSource: badReplaced as never,
        }],
      })),
    ).rejects.toThrow('Cannot store a malformed library project.');

    const rawRow = makeProject({
      id: 'three-malformed',
      documents: [
        {
          ...makeProject().documents[0]!,
          id: 'photo-three-bad',
          source: { kind: 'snapshot', tileDocumentId: 'tile-three-bad' },
          versions: [{ id: 'ver-0', tileDocumentId: 'tile-three-ver-0', savedAt: 900, estimatedBytes: 100, revisionAtSave: 1 }],
          product: badProduct as never,
          productFamily: badFamily as never,
          replacedSource: badReplaced as never,
        },
        {
          ...makeProject().documents[0]!,
          id: 'photo-two-valid-bad-replaced',
          source: { kind: 'snapshot', tileDocumentId: 'tile-two-valid' },
          product: validProduct,
          productFamily: validFamily,
          replacedSource: badReplaced as never,
        },
        {
          ...makeProject().documents[0]!,
          id: 'photo-all-valid',
          source: { kind: 'snapshot', tileDocumentId: 'tile-all-valid' },
          versions: [{ id: 'ver-1', tileDocumentId: 'tile-all-ver-1', savedAt: 950, estimatedBytes: 100, revisionAtSave: 1 }],
          product: validProduct,
          productFamily: validFamily,
          replacedSource: validReplaced,
        },
      ],
    });

    await putRawProject(rawRow);

    const loaded = await loadProject('three-malformed');
    expect(loaded).not.toBeNull();
    expect(loaded!.documents.map((doc) => doc.id)).toEqual([
      'photo-three-bad',
      'photo-two-valid-bad-replaced',
      'photo-all-valid',
    ]);

    const threeBadDoc = loaded!.documents[0]!;
    expect(threeBadDoc.product).toBeUndefined();
    expect(threeBadDoc.productFamily).toBeUndefined();
    expect(threeBadDoc.replacedSource).toBeUndefined();
    expect('product' in threeBadDoc).toBe(false);
    expect('productFamily' in threeBadDoc).toBe(false);
    expect('replacedSource' in threeBadDoc).toBe(false);

    expect(loaded!.documents[1]!.product).toEqual(validProduct);
    expect(loaded!.documents[1]!.productFamily).toEqual(validFamily);
    expect('replacedSource' in loaded!.documents[1]!).toBe(false);

    expect(loaded!.documents[2]!.product).toEqual(validProduct);
    expect(loaded!.documents[2]!.productFamily).toEqual(validFamily);
    expect(loaded!.documents[2]!.replacedSource).toEqual(validReplaced);

    const fromList = (await loadProjects()).find((candidate) => candidate.id === 'three-malformed');
    expect(fromList).toBeDefined();
    expect('product' in fromList!.documents[0]!).toBe(false);
    expect('productFamily' in fromList!.documents[0]!).toBe(false);
    expect('replacedSource' in fromList!.documents[0]!).toBe(false);

    // Reads never rewrite the stored row on disk.
    const storedAfterRead = (await getRawProject('three-malformed')) as {
      documents: Array<{ product?: unknown; productFamily?: unknown; replacedSource?: unknown }>;
    };
    expect(storedAfterRead.documents[0]?.product).toEqual(badProduct);
    expect(storedAfterRead.documents[0]?.productFamily).toEqual(badFamily);
    expect(storedAfterRead.documents[0]?.replacedSource).toEqual(badReplaced);

    // Tile integrity keeps every head and version tile referenced through reconciliation and grace expiry.
    const physicalTiles = [
      'tile-1',
      'tile-three-bad',
      'tile-three-ver-0',
      'tile-two-valid',
      'tile-all-valid',
      'tile-all-ver-1',
    ];
    const t0 = 30_000;
    const pass1 = await reconcileTileIntegrity(physicalTiles, t0);
    expect(pass1.referencedTileIds).toEqual([...physicalTiles].sort());
    expect(pass1.orphanTileIds).toEqual([]);
    const pass2 = await reconcileTileIntegrity(physicalTiles, t0 + TILE_REPAIR_ORPHAN_GRACE_MS + 1_000);
    expect(pass2.orphanTileIds).toEqual([]);
    expect(await claimTileDeletion('worker-three-bad', t0 + TILE_REPAIR_ORPHAN_GRACE_MS + 2_000)).toBeNull();

    // Unrelated rating mutation succeeds and leaves all three malformed values absent in memory.
    const rated = await mutateProject('three-malformed', (current) => ({
      ...current,
      updatedAt: current.updatedAt + 1,
      documents: current.documents.map((doc) => (doc.id === 'photo-three-bad' ? { ...doc, rating: 5 } : doc)),
    }));
    expect(rated.status).toBe('changed');
    if (rated.status === 'changed') {
      const ratedDoc = rated.project.documents[0]!;
      expect(ratedDoc.rating).toBe(5);
      expect(ratedDoc.product).toBeUndefined();
      expect(ratedDoc.productFamily).toBeUndefined();
      expect(ratedDoc.replacedSource).toBeUndefined();
      expect('product' in ratedDoc).toBe(false);
      expect('productFamily' in ratedDoc).toBe(false);
      expect('replacedSource' in ratedDoc).toBe(false);
    }

    const reloaded = await loadProject('three-malformed');
    expect(reloaded!.documents[0]!.rating).toBe(5);
    expect('product' in reloaded!.documents[0]!).toBe(false);
    expect('productFamily' in reloaded!.documents[0]!).toBe(false);
    expect('replacedSource' in reloaded!.documents[0]!).toBe(false);
  });

  it('keeps product data out of Cloud sync and portable archives, and carries it only in a Back Up Project file', async () => {
    const start = SYNC_ENGINE_SOURCE.indexOf('function toSyncableProject(');
    const end = SYNC_ENGINE_SOURCE.indexOf('\n}\n', start);
    expect(SYNC_ENGINE_SOURCE.slice(start, end)).not.toMatch(/\bproduct\b/u);

    const project = makeProject({
      brief: { objective: 'BRIEF-LOCAL', keep: [], avoid: [], successChecks: [], updatedAt: 1 },
      decisions: [{ id: 'decision-1', at: 1, verdict: 'kept', note: 'DECISION-LOCAL' }],
      productSheet: { version: 1, products: [{ id: 'p1', name: 'SHEET-LOCAL' }], shots: [{ id: 's1', label: 'SHOT-LOCAL' }] },
      documents: [
        {
          ...makeProject().documents[0]!,
          title: 'IMG_0001',
          source: { kind: 'handle', handle: { kind: 'file', name: 'IMG_0001.jpg' } as FileSystemFileHandle },
          product: {
            sku: 'SKU-LOCAL-999',
            handle: 'standard-metal-locker',
            title: 'Standard Metal Locker',
            imagePosition: 1,
          },
          productFamily: { kind: 'family', id: 'manual:doc', label: 'FAMILY-LOCAL' },
          shot: 'shot-local',
        },
      ],
    });
    const privateTexts = ['SKU-LOCAL-999', 'standard-metal-locker', 'Standard Metal Locker', 'FAMILY-LOCAL', 'shot-local',
      'SHEET-LOCAL', 'SHOT-LOCAL', 'BRIEF-LOCAL', 'DECISION-LOCAL'];
    const deps = {
      loadSnapshot: async () => null,
      resolveHandleFile: async () => new File([new Uint8Array([1, 2, 3])], 'IMG_0001.jpg', { type: 'image/jpeg' }),
    };

    const synced = JSON.stringify(toSyncableProject(project));
    for (const text of privateTexts) expect(synced).not.toContain(text);

    const portable = await buildProjectArchiveWithManifest(project, deps);
    const shared = JSON.stringify(portable.manifest);
    for (const text of privateTexts) expect(shared).not.toContain(text);
    expect(portable.manifest.documents[0]).not.toHaveProperty('product');

    const backup = JSON.stringify((await buildProjectArchiveWithManifest(project, deps, { fullBackup: {} })).manifest);
    for (const text of privateTexts) expect(backup).toContain(text);
  });

  it('validates optional sourceByteHash on write and tolerates malformed values on load without dropping photos', async () => {
    const validHash = 'a1'.repeat(32);
    const project = makeProject({
      id: 'proj-hash',
      documents: [
        {
          ...makeProject().documents[0]!,
          id: 'doc-valid',
          sourceByteHash: validHash,
          versions: [
            {
              id: 'ver-1',
              tileDocumentId: 'tile-v1',
              savedAt: 1,
              estimatedBytes: 100,
              revisionAtSave: 1,
              sourceByteHash: 'b2'.repeat(32),
            },
          ],
        },
      ],
    });
    await saveProject(project);
    const loadedValid = await loadProject('proj-hash');
    expect(loadedValid?.documents[0]?.sourceByteHash).toBe(validHash);
    expect(loadedValid?.documents[0]?.versions?.[0]?.sourceByteHash).toBe('b2'.repeat(32));

    await expect(saveProject({
      ...project,
      documents: [{ ...project.documents[0]!, sourceByteHash: 'not-a-sha256' }],
    })).rejects.toThrow();
    await expect(saveProject({
      ...project,
      documents: [{
        ...project.documents[0]!,
        versions: [{ ...project.documents[0]!.versions![0]!, sourceByteHash: 'BAD' }],
      }],
    })).rejects.toThrow();

    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('gimpshop-library');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('projects', 'readwrite');
        const store = tx.objectStore('projects');
        const getReq = store.get('proj-hash');
        getReq.onsuccess = () => {
          const raw = getReq.result as { documents: Array<Record<string, unknown>> };
          raw.documents[0]!.sourceByteHash = 'corrupt-hash';
          (raw.documents[0]!.versions as Array<Record<string, unknown>>)[0]!.sourceByteHash = 12345;
          store.put(raw);
        };
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => { db.close(); reject(tx.error); };
      };
    });

    const sanitized = await loadProject('proj-hash');
    expect(sanitized?.documents).toHaveLength(1);
    expect(sanitized?.documents[0]?.sourceByteHash).toBeUndefined();
    expect(sanitized?.documents[0]?.versions?.[0]?.sourceByteHash).toBeUndefined();
  });

  it('validates optional importedSnapshot provenance on write, tolerates malformed values on read without rewriting storage, and excludes it from Cloud sync and archives', async () => {
    const start = SYNC_ENGINE_SOURCE.indexOf('function toSyncableProject(');
    const end = SYNC_ENGINE_SOURCE.indexOf('\n}\n', start);
    expect(SYNC_ENGINE_SOURCE.slice(start, end)).not.toMatch(/\bimportedSnapshot\b/u);

    const validProvenance = {
      tileDocumentId: 'tile-1',
      revision: 1,
      sourceByteHash: 'a1'.repeat(32),
      byteLength: 4096,
      compositeHash: 'c3'.repeat(32),
    };
    const project = makeProject({
      id: 'proj-imported-snap',
      documents: [
        {
          ...makeProject().documents[0]!,
          id: 'doc-provenance',
          sourceByteHash: 'a1'.repeat(32),
          importedSnapshot: { ...validProvenance, sourceFilename: 'Locker, blue.jpg' },
        },
      ],
    });
    await saveProject(project);
    const loaded = await loadProject('proj-imported-snap');
    expect(loaded?.documents[0]?.importedSnapshot).toEqual({ ...validProvenance, sourceFilename: 'Locker, blue.jpg' });

    const built = await buildProjectArchiveWithManifest(
      {
        ...project,
        documents: [
          {
            ...project.documents[0]!,
            title: 'IMG_0001',
            source: { kind: 'handle', handle: { kind: 'file', name: 'IMG_0001.jpg' } as FileSystemFileHandle },
          },
        ],
      },
      {
        loadSnapshot: async () => null,
        resolveHandleFile: async () => new File([new Uint8Array([1, 2, 3])], 'IMG_0001.jpg', { type: 'image/jpeg' }),
      },
    );
    expect(built.manifest.documents).toHaveLength(1);
    expect(JSON.stringify(built.manifest)).not.toContain('importedSnapshot');
    expect(JSON.stringify(built.manifest)).not.toContain('Locker, blue.jpg');
    expect(built.manifest.documents[0]).not.toHaveProperty('importedSnapshot');

    const earlierBranchProvenance = {
      tileDocumentId: 'tile-1',
      revision: 1,
      byteLength: 4096,
      compositeHash: 'c3'.repeat(32),
    };
    const badValues = [
      earlierBranchProvenance,
      { ...validProvenance, extra: true },
      { ...validProvenance, tileDocumentId: '' },
      { ...validProvenance, revision: -1 },
      { ...validProvenance, sourceByteHash: 'not-a-hash' },
      { ...validProvenance, sourceByteHash: 'A1'.repeat(32) },
      { ...validProvenance, byteLength: -5 },
      { ...validProvenance, compositeHash: 'not-a-hash' },
      { ...validProvenance, sourceFilename: '' },
      'corrupt',
    ];
    for (const bad of badValues) {
      await expect(saveProject({
        ...project,
        documents: [{ ...project.documents[0]!, importedSnapshot: bad as never }],
      })).rejects.toThrow('Cannot store a malformed library project.');
    }

    const corruptRow = makeProject({
      id: 'proj-bad-provenance',
      documents: [
        {
          ...makeProject().documents[0]!,
          id: 'doc-corrupt-prov',
          source: { kind: 'snapshot', tileDocumentId: 'tile-bad-prov' },
          importedSnapshot: { ...validProvenance, extra: 'nope' } as never,
        },
        {
          ...makeProject().documents[0]!,
          id: 'doc-earlier-prov',
          source: { kind: 'snapshot', tileDocumentId: 'tile-earlier-prov' },
          importedSnapshot: earlierBranchProvenance as never,
        },
      ],
    });
    await putRawProject(corruptRow);

    const sanitized = await loadProject('proj-bad-provenance');
    expect(sanitized?.documents).toHaveLength(2);
    expect(sanitized?.documents[0]?.id).toBe('doc-corrupt-prov');
    expect(sanitized?.documents[0]?.importedSnapshot).toBeUndefined();
    expect('importedSnapshot' in (sanitized?.documents[0] ?? {})).toBe(false);
    expect(sanitized?.documents[1]?.id).toBe('doc-earlier-prov');
    expect(sanitized?.documents[1]?.importedSnapshot).toBeUndefined();
    expect('importedSnapshot' in (sanitized?.documents[1] ?? {})).toBe(false);

    // Reads never rewrite storage on disk.
    const rawAfterRead = (await getRawProject('proj-bad-provenance')) as {
      documents: Array<{ importedSnapshot?: unknown }>;
    };
    expect(rawAfterRead.documents[0]?.importedSnapshot).toEqual({ ...validProvenance, extra: 'nope' });
    expect(rawAfterRead.documents[1]?.importedSnapshot).toEqual(earlierBranchProvenance);

    // Tile integrity keeps the snapshots referenced.
    const integrity = await reconcileTileIntegrity(['tile-1', 'tile-bad-prov', 'tile-earlier-prov'], 10_000);
    expect(integrity.referencedTileIds).toEqual(['tile-1', 'tile-bad-prov', 'tile-earlier-prov']);
    expect(integrity.orphanTileIds).toEqual([]);
  });

  it('re-reads the persisted project before skipping a duplicate drop so a photo removed mid-drop while another project shares its snapshot is imported', async () => {
    const rgba = new Uint8Array(4 * 4 * 4);
    for (let index = 0; index < rgba.length; index += 4) {
      rgba[index] = 180;
      rgba[index + 1] = 60;
      rgba[index + 2] = 40;
      rgba[index + 3] = 255;
    }
    const pngBlob = await encodePixelsToBlob({ width: 4, height: 4, data: rgba }, { format: 'png' });
    const pngBytes = new Uint8Array(await pngBlob.arrayBuffer());
    const openModule = await import('@/lib/image/open');
    const { decodePngPixels } = await import('@/lib/image/pngDecoder');
    const openSpy = vi.spyOn(openModule, 'openImageFile').mockImplementation(async (file) => {
      const decoded = await decodePngPixels(new Uint8Array(await file.arrayBuffer()));
      return {
        width: decoded.width,
        height: decoded.height,
        originalWidth: decoded.width,
        originalHeight: decoded.height,
        pixels: decoded,
      } as never;
    });
    try {
      await saveProject(makeProject({ id: 'proj-a', name: 'Project A', documents: [] }));

      const dbDeps = {
        addDocumentToProject: async (projectId: string, ref: LibraryProject['documents'][number]) => {
          const result = await appendProjectDocument(projectId, ref, Date.now());
          if (result.status !== 'changed') throw new Error('Expected project A to accept document');
        },
        addDocumentsToProject: async (projectId: string, refs: readonly LibraryProject['documents'][number][]) => {
          const result = await appendProjectDocuments(projectId, refs, Date.now());
          if (result.status !== 'changed') throw new Error('Expected project A to accept documents');
        },
      };

      const initialSummary = await ingestFilesToProject(
        [{ file: new File([pngBytes], 'shared-race.png', { type: 'image/png' }) }],
        'proj-a',
        dbDeps,
      );
      expect(initialSummary.skipped).toEqual([]);
      expect(initialSummary.added).toBe(1);

      const projectA = await loadProject('proj-a');
      expect(projectA?.documents).toHaveLength(1);
      const originalDocId = projectA!.documents[0]!.id;

      // Duplicate project A into project B so B shares the stored snapshot tile.
      const duplicated = await duplicateProjectWithTileIntegrity('proj-a', (source) => ({
        ...source,
        id: 'proj-b',
        name: 'Project B',
      }));
      expect(duplicated?.documents).toHaveLength(1);

      // Pause the incoming file's first byte read so a peer tab can remove A's photo mid-drop.
      let markReadStarted!: () => void;
      const readStarted = new Promise<void>((resolve) => { markReadStarted = resolve; });
      let resumeRead!: () => void;
      const readPaused = new Promise<void>((resolve) => { resumeRead = resolve; });

      const pausedFile = new File([pngBytes], 'shared-race.png', { type: 'image/png' });
      const originalArrayBuffer = pausedFile.arrayBuffer.bind(pausedFile);
      let pausedOnce = false;
      pausedFile.arrayBuffer = async () => {
        if (!pausedOnce) {
          pausedOnce = true;
          markReadStarted();
          await readPaused;
        }
        return originalArrayBuffer();
      };

      const dropPromise = ingestFilesToProject(
        [{ file: pausedFile }],
        'proj-a',
        dbDeps,
        { existingDocuments: projectA!.documents },
      );

      await readStarted;
      // Remove A's only photo in IndexedDB (as a peer tab would) while B keeps the snapshot alive.
      const removed = await removeProjectDocument('proj-a', originalDocId, Date.now());
      expect(removed.status).toBe('changed');
      expect((await loadProject('proj-a'))?.documents).toHaveLength(0);

      resumeRead();
      const dropSummary = await dropPromise;

      expect(dropSummary.added).toBe(1);
      expect(dropSummary.alreadyInProject).toBeUndefined();
      expect(dropSummary.skipped).toEqual([]);
      const projectAAfterImport = await loadProject('proj-a');
      expect(projectAAfterImport?.documents).toHaveLength(1);

      // Re-dropping while that untouched photo remains in project A confirms and skips.
      const repeatSummary = await ingestFilesToProject(
        [{ file: new File([pngBytes], 'shared-race.png', { type: 'image/png' }) }],
        'proj-a',
        dbDeps,
        { existingDocuments: projectAAfterImport!.documents },
      );
      expect(repeatSummary.added).toBe(0);
      expect(repeatSummary.alreadyInProject).toBe(1);
      expect((await loadProject('proj-a'))?.documents).toHaveLength(1);
    } finally {
      openSpy.mockRestore();
    }
  });

  it('imports PNG B when PNG A has a stale top-level sourceByteHash matching B in persisted storage', async () => {
    const makeSolidRgba = (r: number, g: number, b: number) => {
      const rgba = new Uint8Array(4 * 4 * 4);
      for (let index = 0; index < rgba.length; index += 4) {
        rgba[index] = r;
        rgba[index + 1] = g;
        rgba[index + 2] = b;
        rgba[index + 3] = 255;
      }
      return rgba;
    };
    const pngBlobA = await encodePixelsToBlob({ width: 4, height: 4, data: makeSolidRgba(10, 20, 30) }, { format: 'png' });
    const pngBlobB = await encodePixelsToBlob({ width: 4, height: 4, data: makeSolidRgba(30, 20, 10) }, { format: 'png' });
    const bytesA = new Uint8Array(await pngBlobA.arrayBuffer());
    const bytesB = new Uint8Array(await pngBlobB.arrayBuffer());
    expect(bytesA.byteLength).toBe(bytesB.byteLength);

    const openModule = await import('@/lib/image/open');
    const { decodePngPixels } = await import('@/lib/image/pngDecoder');
    const { sha256Bytes } = await import('@/lib/automation/core/digest');
    const hashB = await sha256Bytes(bytesB);

    const openSpy = vi.spyOn(openModule, 'openImageFile').mockImplementation(async (file) => {
      const decoded = await decodePngPixels(new Uint8Array(await file.arrayBuffer()));
      return {
        width: decoded.width,
        height: decoded.height,
        originalWidth: decoded.width,
        originalHeight: decoded.height,
        pixels: decoded,
      } as never;
    });
    try {
      await saveProject(makeProject({ id: 'proj-stale-hash', name: 'Stale Hash', documents: [] }));
      const dbDeps = {
        addDocumentToProject: async (projectId: string, ref: LibraryProject['documents'][number]) => {
          const result = await appendProjectDocument(projectId, ref, Date.now());
          if (result.status !== 'changed') throw new Error('Expected project to accept document');
        },
        addDocumentsToProject: async (projectId: string, refs: readonly LibraryProject['documents'][number][]) => {
          const result = await appendProjectDocuments(projectId, refs, Date.now());
          if (result.status !== 'changed') throw new Error('Expected project to accept documents');
        },
      };

      // Import PNG A.
      const first = await ingestFilesToProject(
        [{ file: new File([bytesA], 'product.png', { type: 'image/png' }) }],
        'proj-stale-hash',
        dbDeps,
      );
      expect(first.added).toBe(1);

      // Simulate stale metadata by mutating ONLY top-level sourceByteHash to PNG B's SHA-256.
      const mutated = await mutateProject('proj-stale-hash', (project) => ({
        ...project,
        updatedAt: project.updatedAt + 1,
        documents: project.documents.map((doc) => ({ ...doc, sourceByteHash: hashB })),
      }));
      expect(mutated.status).toBe('changed');

      const withStaleHash = await loadProject('proj-stale-hash');
      expect(withStaleHash?.documents[0]?.sourceByteHash).toBe(hashB);

      // Dropping PNG B (same name, byte length, dimensions; different pixels) MUST import.
      const second = await ingestFilesToProject(
        [{ file: new File([bytesB], 'product.png', { type: 'image/png' }) }],
        'proj-stale-hash',
        dbDeps,
        { existingDocuments: withStaleHash!.documents },
      );
      expect(second.added).toBe(1);
      expect(second.alreadyInProject).toBeUndefined();
      expect((await loadProject('proj-stale-hash'))?.documents).toHaveLength(2);
    } finally {
      openSpy.mockRestore();
    }
  });
});
