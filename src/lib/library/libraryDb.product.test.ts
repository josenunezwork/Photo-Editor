import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { buildProjectArchiveWithManifest } from '@/lib/project/projectArchive';

import {
  loadProject,
  loadProjects,
  MAX_PRODUCT_HANDLE_CHARS,
  MAX_PRODUCT_IMAGE_POSITION,
  MAX_PRODUCT_SKU_CHARS,
  MAX_PRODUCT_TITLE_CHARS,
  mutateProject,
  reconcileTileIntegrity,
  saveProject,
} from './libraryDb';
import { saveProjectProductListMatches } from './organization-lazy/productListMatch';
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
            vendor: 'Salsbury',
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
            vendor: 'Salsbury',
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
      vendor: 'Salsbury',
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
          product: { sku: '61362GY-A', vendor: 'Salsbury' } as never,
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

  it('excludes local product metadata from Cloud sync and portable .gimpshoproj archives', async () => {
    const start = SYNC_ENGINE_SOURCE.indexOf('function toSyncableProject(');
    const end = SYNC_ENGINE_SOURCE.indexOf('\n}\n', start);
    expect(SYNC_ENGINE_SOURCE.slice(start, end)).not.toMatch(/\bproduct\b/u);

    const project = makeProject({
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
        },
      ],
    });
    const built = await buildProjectArchiveWithManifest(project, {
      loadSnapshot: async () => null,
      resolveHandleFile: async () => new File([new Uint8Array([1, 2, 3])], 'IMG_0001.jpg', { type: 'image/jpeg' }),
    });
    const serialized = JSON.stringify(built.manifest);
    expect(serialized).not.toContain('SKU-LOCAL-999');
    expect(serialized).not.toContain('standard-metal-locker');
    expect(serialized).not.toContain('Standard Metal Locker');
    expect(built.manifest.documents[0]).not.toHaveProperty('product');
  });
});
