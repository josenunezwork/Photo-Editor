import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { resetDocumentThumbnailCacheForTests } from './documentThumbnailStore';
import {
  LIBRARY_PROJECT_DOCUMENT_LIMIT_MESSAGE,
  MAX_LIBRARY_PROJECT_DOCUMENTS,
  appendProjectDocuments,
  deleteProjectWithTileIntegrity,
  loadProject,
  loadProjects,
  mutateProject,
  removeProjectDocument,
  replaceProjectDocumentThumbnail,
  saveProject,
} from './libraryDb';
import type { LibraryDocumentRef, LibraryProject } from './types';

/**
 * A thumbnail-sized data URL with the byte length of a real 192px PNG preview
 * (about 38 KB), with varied bytes so no two photos share a thumbnail.
 */
function realisticThumbnail(seed: number, bytes = 28 * 1024): string {
  const data = new Uint8Array(bytes);
  let state = seed * 2_654_435_761 + 1;
  for (let index = 0; index < bytes; index += 1) {
    state = (state * 1_103_515_245 + 12_345) >>> 0;
    data[index] = state >>> 24;
  }
  let binary = '';
  for (let offset = 0; offset < data.length; offset += 0x8000) binary += String.fromCharCode(...data.subarray(offset, offset + 0x8000));
  return `data:image/png;base64,${btoa(binary)}`;
}

function photo(index: number, thumbnail: string | null = realisticThumbnail(index)): LibraryDocumentRef {
  return {
    id: `ref-${index.toString()}`,
    title: `IMG_${index.toString().padStart(4, '0')}`,
    width: 6000,
    height: 4000,
    layerCount: 1,
    thumbnail,
    source: { kind: 'handle', handle: { kind: 'file', name: `IMG_${index.toString()}.jpg` } as unknown as FileSystemFileHandle },
    addedAt: 1_000 + index,
    capture: { capturedAt: 1_700_000_000_000 + index, make: 'FUJIFILM', model: 'X-T5', orientation: 1 },
  };
}

function emptyProject(id = 'big'): LibraryProject {
  return { id, name: 'Catalogue', createdAt: 1, updatedAt: 2, documents: [] };
}

function rawRead<T>(store: string, key?: IDBValidKey): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('gimpshop-library');
    open.onsuccess = () => {
      const db = open.result;
      const objectStore = db.transaction(store, 'readonly').objectStore(store);
      const request = key === undefined ? objectStore.getAll() : objectStore.get(key);
      request.onsuccess = () => { db.close(); resolve(request.result as T); };
      request.onerror = () => { db.close(); reject(request.error ?? new Error('raw read failed')); };
    };
    open.onerror = () => reject(open.error ?? new Error('raw open failed'));
  });
}

/** Writes a project row exactly as a version-8 build stored it, thumbnails inline. */
function putLegacyRow(project: LibraryProject): Promise<void> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('gimpshop-library', 8);
    open.onupgradeneeded = () => {
      if (!open.result.objectStoreNames.contains('projects')) open.result.createObjectStore('projects', { keyPath: 'id' });
    };
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('projects', 'readwrite');
      tx.objectStore('projects').put(project);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error ?? new Error('legacy put failed')); };
    };
    open.onerror = () => reject(open.error ?? new Error('legacy open failed'));
  });
}

async function addInBatches(projectId: string, refs: readonly LibraryDocumentRef[], batch = 25): Promise<void> {
  for (let start = 0; start < refs.length; start += batch) {
    const result = await appendProjectDocuments(projectId, refs.slice(start, start + batch), 10 + start);
    expect(result.status).toBe('changed');
  }
}

/** Simulates another tab, or a reload: nothing about stored thumbnails is known in memory. */
function freshTab(): void {
  resetDocumentThumbnailCacheForTests();
}

describe('project thumbnails in their own store', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
  });

  it('stores a 500-photo project with realistic thumbnails and reads every thumbnail back', async () => {
    const refs = Array.from({ length: 500 }, (_, index) => photo(index));
    await saveProject(emptyProject());

    await addInBatches('big', refs);
    freshTab();

    const loaded = await loadProject('big');
    expect(loaded?.documents).toHaveLength(500);
    expect(loaded?.documents.map((doc) => doc.thumbnail)).toEqual(refs.map((ref) => ref.thumbnail));
    const row = await rawRead<LibraryProject>('projects', 'big');
    expect(row.documents.every((doc) => doc.thumbnail === null)).toBe(true);
    expect(await rawRead<unknown[]>('documentThumbnails')).toHaveLength(500);
  }, 60_000);

  it('migrates a legacy project on its next write, keeping every thumbnail identical', async () => {
    const legacy = { ...emptyProject('legacy'), documents: Array.from({ length: 12 }, (_, index) => photo(index, realisticThumbnail(index, 2_000))) };
    await putLegacyRow(legacy);

    // A read alone changes nothing on disk.
    expect(await loadProject('legacy')).toEqual(legacy);
    expect((await rawRead<LibraryProject>('projects', 'legacy')).documents[0]!.thumbnail).toBe(legacy.documents[0]!.thumbnail);

    const rated = await mutateProject('legacy', (project) => ({
      ...project,
      documents: project.documents.map((doc, index) => (index === 3 ? { ...doc, rating: 5 } : doc)),
    }));
    expect(rated.status).toBe('changed');

    const row = await rawRead<LibraryProject>('projects', 'legacy');
    expect(row.documents.every((doc) => doc.thumbnail === null)).toBe(true);
    freshTab();
    const migrated = await loadProject('legacy');
    expect(migrated?.documents.map((doc) => doc.thumbnail)).toEqual(legacy.documents.map((doc) => doc.thumbnail));
    expect(migrated?.documents[3]?.rating).toBe(5);
  });

  it('keeps an inline thumbnail that its stored copy would not reproduce exactly', async () => {
    // "AB==" decodes to one zero byte, which encodes back as "AA==": not the same string.
    const odd = 'data:image/png;base64,AB==';
    const legacy = { ...emptyProject('odd'), documents: [photo(0, odd), photo(1, realisticThumbnail(1, 600))] };
    await putLegacyRow(legacy);

    await mutateProject('odd', (project) => ({ ...project, name: 'Renamed' }));

    const row = await rawRead<LibraryProject>('projects', 'odd');
    expect(row.documents[0]!.thumbnail).toBe(odd);
    expect(row.documents[1]!.thumbnail).toBeNull();
    freshTab();
    expect((await loadProject('odd'))?.documents.map((doc) => doc.thumbnail)).toEqual([odd, legacy.documents[1]!.thumbnail]);
  });

  it('refuses photos past the supported maximum with a plain sentence, adding none of the batch', async () => {
    await saveProject(emptyProject('full'));
    const refs = Array.from({ length: MAX_LIBRARY_PROJECT_DOCUMENTS - 5 }, (_, index) => photo(index, null));
    await appendProjectDocuments('full', refs, 10);

    await expect(appendProjectDocuments('full', Array.from({ length: 6 }, (_, index) => photo(10_000 + index, null)), 20))
      .rejects.toThrow(LIBRARY_PROJECT_DOCUMENT_LIMIT_MESSAGE);
    expect((await loadProject('full'))?.documents).toHaveLength(MAX_LIBRARY_PROJECT_DOCUMENTS - 5);

    await appendProjectDocuments('full', Array.from({ length: 5 }, (_, index) => photo(10_000 + index, null)), 30);
    expect((await loadProject('full'))?.documents).toHaveLength(MAX_LIBRARY_PROJECT_DOCUMENTS);
  }, 60_000);

  it('rates a photo without rewriting any thumbnail', async () => {
    await saveProject(emptyProject());
    await addInBatches('big', Array.from({ length: 30 }, (_, index) => photo(index)));
    const before = await rawRead<unknown[]>('documentThumbnails');

    const result = await mutateProject('big', (project) => ({
      ...project,
      documents: project.documents.map((doc) => (doc.id === 'ref-7' ? { ...doc, flag: 'pick' as const } : doc)),
    }));

    expect(result.status === 'changed' && result.project.documents[7]?.thumbnail).toBe(photo(7).thumbnail);
    expect(await rawRead<unknown[]>('documentThumbnails')).toEqual(before);
    expect(JSON.stringify(await rawRead<LibraryProject>('projects', 'big')).length).toBeLessThan(30 * 1_024);
  });

  it('replaces a grid thumbnail in its record only, and only when the ref still matches', async () => {
    await saveProject({ ...emptyProject(), documents: [photo(1), photo(2)] });
    const rowBefore = await rawRead<LibraryProject>('projects', 'big');
    const sharper = realisticThumbnail(99, 1_000);

    const stale = await replaceProjectDocumentThumbnail('big', 'ref-1', (current) => current.thumbnail === 'something else', sharper);
    expect(stale.status).toBe('no-op');
    const replaced = await replaceProjectDocumentThumbnail('big', 'ref-1', (current) => current.thumbnail === photo(1).thumbnail, sharper);

    expect(replaced.status === 'changed' && replaced.project.documents[0]?.thumbnail).toBe(sharper);
    expect(await rawRead<LibraryProject>('projects', 'big')).toEqual(rowBefore);
    freshTab();
    expect((await loadProject('big'))?.documents.map((doc) => doc.thumbnail)).toEqual([sharper, photo(2).thumbnail]);
  });

  it('removes the thumbnail with its photo and every thumbnail with its project', async () => {
    await saveProject({ ...emptyProject(), documents: [photo(1), photo(2), photo(3)] });
    await saveProject({ ...emptyProject('other'), documents: [photo(1)] });

    await removeProjectDocument('big', 'ref-2', 50);
    const keys = (await rawRead<{ id: string }[]>('documentThumbnails')).map((record) => record.id).sort();
    expect(keys).toEqual([
      JSON.stringify(['document-thumbnail', 'big', 'ref-1']),
      JSON.stringify(['document-thumbnail', 'big', 'ref-3']),
      JSON.stringify(['document-thumbnail', 'other', 'ref-1']),
    ]);

    await deleteProjectWithTileIntegrity('big');
    expect((await rawRead<{ projectId: string }[]>('documentThumbnails')).map((record) => record.projectId)).toEqual(['other']);
    freshTab();
    expect((await loadProjects()).map((project) => project.documents[0]?.thumbnail)).toEqual([photo(1).thumbnail]);
  });

  it('deletes a thumbnail the writer cleared, so a reload does not bring it back', async () => {
    await saveProject({ ...emptyProject(), documents: [photo(1), photo(2)] });

    await mutateProject('big', (project) => ({
      ...project,
      documents: project.documents.map((doc) => (doc.id === 'ref-1' ? { ...doc, thumbnail: null } : doc)),
    }));
    freshTab();

    expect((await loadProject('big'))?.documents.map((doc) => doc.thumbnail)).toEqual([null, photo(2).thumbnail]);
    expect(await rawRead<unknown[]>('documentThumbnails')).toHaveLength(1);
  });
});
