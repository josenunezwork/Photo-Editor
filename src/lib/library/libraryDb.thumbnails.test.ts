import { IDBFactory, IDBIndex as FakeIndex, IDBObjectStore as FakeObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DUPLICATE_DOCUMENT_ID_MESSAGE, isLibraryThumbnailReference } from './documentThumbnailStore';
import {
  LIBRARY_PROJECT_BYTES_MESSAGE,
  LIBRARY_PROJECT_DOCUMENT_LIMIT_MESSAGE,
  MAX_LIBRARY_PROJECT_BYTES,
  MAX_LIBRARY_PROJECT_DOCUMENTS,
  appendProjectDocuments,
  deleteProjectWithTileIntegrity,
  duplicateProjectWithTileIntegrity,
  loadProject,
  loadProjects,
  mutateProject,
  removeProjectDocument,
  replaceProjectDocumentThumbnail,
  saveProject,
  withLibraryThumbnailDataUrls,
} from './libraryDb';
import type { LibraryDocumentRef, LibraryProject } from './types';
import { useLibraryStore } from '@/state/libraryStore';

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

/** Puts records straight into stores, the way another tab's committed transaction would leave them. */
function rawPut(entries: readonly { store: string; value: unknown }[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('gimpshop-library');
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction([...new Set(entries.map((entry) => entry.store))], 'readwrite');
      for (const entry of entries) tx.objectStore(entry.store).put(entry.value as never);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error ?? new Error('raw put failed')); };
    };
    open.onerror = () => reject(open.error ?? new Error('raw open failed'));
  });
}

/** Another tab replaces one thumbnail: a new record and the row naming its revision, in one transaction. */
async function otherTabReplacesThumbnail(projectId: string, refId: string, dataUrl: string): Promise<void> {
  const row = await rawRead<LibraryProject>('projects', projectId);
  const rev = 'other-tab-rev';
  const comma = dataUrl.indexOf(',');
  const binary = atob(dataUrl.slice(comma + 1));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  await rawPut([
    { store: 'documentThumbnails', value: { id: JSON.stringify(['document-thumbnail', projectId, refId]), projectId, refId, rev, header: dataUrl.slice(0, comma), bytes: bytes.buffer } },
    { store: 'projects', value: { ...row, documents: row.documents.map((doc) => (doc.id === refId ? { ...doc, thumbnailRev: rev } : doc)) } },
  ]);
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

/** The thumbnails a project read names, as the data URLs a reader that needs bytes gets. */
async function thumbnailsOf(project: LibraryProject | null | undefined): Promise<(string | null)[]> {
  return project ? (await withLibraryThumbnailDataUrls(project)).documents.map((doc) => doc.thumbnail) : [];
}

describe('project thumbnails in their own store', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('stores a 500-photo project with realistic thumbnails and reads every thumbnail back', async () => {
    const refs = Array.from({ length: 500 }, (_, index) => photo(index));
    await saveProject(emptyProject());

    await addInBatches('big', refs);

    const loaded = await loadProject('big');
    expect(loaded?.documents).toHaveLength(500);
    expect(await thumbnailsOf(loaded)).toEqual(refs.map((ref) => ref.thumbnail));
    const row = await rawRead<LibraryProject>('projects', 'big');
    expect(row.documents.every((doc) => doc.thumbnail === null)).toBe(true);
    expect(await rawRead<unknown[]>('documentThumbnails')).toHaveLength(500);
  }, 60_000);

  it('reads a 5,000-photo project without reading or holding any thumbnail', async () => {
    const refs = Array.from({ length: MAX_LIBRARY_PROJECT_DOCUMENTS }, (_, index) => photo(index, realisticThumbnail(index, 900)));
    await saveProject(emptyProject());
    await addInBatches('big', refs, 500);
    const get = vi.spyOn(FakeObjectStore.prototype, 'get');
    const getAll = vi.spyOn(FakeObjectStore.prototype, 'getAll');
    const indexGetAll = vi.spyOn(FakeIndex.prototype, 'getAll');

    const [project] = await loadProjects();
    const single = await loadProject('big');

    const thumbnailReads = [...get.mock.contexts, ...getAll.mock.contexts, ...indexGetAll.mock.contexts.map((index) => (index as IDBIndex).objectStore)]
      .filter((store) => (store as IDBObjectStore).name === 'documentThumbnails');
    expect(thumbnailReads).toHaveLength(0);
    for (const loaded of [project, single]) {
      expect(loaded?.documents).toHaveLength(MAX_LIBRARY_PROJECT_DOCUMENTS);
      expect(loaded?.documents.every((doc) => isLibraryThumbnailReference(doc.thumbnail) && doc.thumbnail.length < 160)).toBe(true);
    }
    // Every thumbnail is still there for the reader that asks for it.
    expect((await thumbnailsOf(single)).slice(4_990)).toEqual(refs.slice(4_990).map((ref) => ref.thumbnail));
  }, 120_000);

  it('writes a project read with references back without rewriting a thumbnail, even from a stale read', async () => {
    await saveProject({ ...emptyProject(), documents: [photo(1), photo(2)] });
    const staleRead = (await loadProject('big'))!;
    const newer = realisticThumbnail(600, 900);
    await otherTabReplacesThumbnail('big', 'ref-1', newer);
    const recordsBefore = await rawRead<unknown[]>('documentThumbnails');

    await saveProject({ ...staleRead, name: 'Renamed' });

    expect(await rawRead<unknown[]>('documentThumbnails')).toEqual(recordsBefore);
    // The newer thumbnail another tab committed survives the stale write.
    expect(await thumbnailsOf(await loadProject('big'))).toEqual([newer, photo(2).thumbnail]);
  });

  it('copies stored thumbnails when photos are duplicated into another project', async () => {
    await saveProject({ ...emptyProject(), documents: [photo(1), photo(2)] });

    const copy = await duplicateProjectWithTileIntegrity('big', (source) => ({ ...source, id: 'copy', name: 'Copy' }));
    await deleteProjectWithTileIntegrity('big');

    expect(copy?.documents.every((doc) => isLibraryThumbnailReference(doc.thumbnail) && doc.thumbnail.includes('copy'))).toBe(true);
    expect(await thumbnailsOf(await loadProject('copy'))).toEqual([photo(1).thumbnail, photo(2).thumbnail]);
  });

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
    const migrated = await loadProject('legacy');
    expect(await thumbnailsOf(migrated)).toEqual(legacy.documents.map((doc) => doc.thumbnail));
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
    expect(await thumbnailsOf(await loadProject('odd'))).toEqual([odd, legacy.documents[1]!.thumbnail]);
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

    expect(result.status === 'changed' && (await thumbnailsOf(result.project))[7]).toBe(photo(7).thumbnail);
    expect(await rawRead<unknown[]>('documentThumbnails')).toEqual(before);
    expect(JSON.stringify(await rawRead<LibraryProject>('projects', 'big')).length).toBeLessThan(30 * 1_024);
  });

  it('replaces a grid thumbnail only when the ref still matches, writing that one record', async () => {
    await saveProject({ ...emptyProject(), documents: [photo(1), photo(2)] });
    const recordsBefore = await rawRead<{ id: string; rev: string }[]>('documentThumbnails');
    const sharper = realisticThumbnail(99, 1_000);

    const stale = await replaceProjectDocumentThumbnail('big', 'ref-1', (current) => current.thumbnail === 'something else', sharper);
    expect(stale.status).toBe('no-op');
    const seen = (await loadProject('big'))!.documents[0]!.thumbnail;
    const replaced = await replaceProjectDocumentThumbnail('big', 'ref-1', (current) => current.thumbnail === seen, sharper);

    expect(replaced.status === 'changed' && (await thumbnailsOf(replaced.project))[0]).toBe(sharper);
    const recordsAfter = await rawRead<{ id: string; rev: string }[]>('documentThumbnails');
    expect(recordsAfter.find((record) => record.id.includes('ref-2'))).toEqual(recordsBefore.find((record) => record.id.includes('ref-2')));
    expect(await thumbnailsOf(await loadProject('big'))).toEqual([sharper, photo(2).thumbnail]);
  });

  it('does not rewrite a grid thumbnail identical to the stored one', async () => {
    await saveProject({ ...emptyProject(), documents: [photo(1)] });
    const before = await rawRead<unknown[]>('documentThumbnails');
    const seen = (await loadProject('big'))!.documents[0]!.thumbnail;

    const result = await replaceProjectDocumentThumbnail('big', 'ref-1', (current) => current.thumbnail === seen, photo(1).thumbnail!);

    expect(result.status).toBe('no-op');
    expect(await rawRead<unknown[]>('documentThumbnails')).toEqual(before);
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
    expect(await thumbnailsOf((await loadProjects())[0])).toEqual([photo(1).thumbnail]);
  });

  it('deletes a thumbnail the writer cleared, so a reload does not bring it back', async () => {
    await saveProject({ ...emptyProject(), documents: [photo(1), photo(2)] });

    await mutateProject('big', (project) => ({
      ...project,
      documents: project.documents.map((doc) => (doc.id === 'ref-1' ? { ...doc, thumbnail: null } : doc)),
    }));

    expect(await thumbnailsOf(await loadProject('big'))).toEqual([null, photo(2).thumbnail]);
    expect(await rawRead<unknown[]>('documentThumbnails')).toHaveLength(1);
  });

  it('never replaces a thumbnail another tab committed with an older render this tab started from', async () => {
    await saveProject({ ...emptyProject(), documents: [photo(1)] });
    const seenHere = (await loadProject('big'))!.documents[0]!;
    const newer = realisticThumbnail(500, 900);

    await otherTabReplacesThumbnail('big', 'ref-1', newer);

    // What Cloud backup and every reader get is the committed thumbnail, not the one this tab remembers.
    expect((await thumbnailsOf(await loadProject('big')))[0]).toBe(newer);
    const stale = await replaceProjectDocumentThumbnail('big', 'ref-1', (current) => current.thumbnail === seenHere.thumbnail, realisticThumbnail(501, 900));
    expect(stale.status).toBe('no-op');
    expect((await thumbnailsOf(await loadProject('big')))[0]).toBe(newer);
  });

  it('keeps the original row and thumbnail when the transaction aborts after the thumbnail was written', async () => {
    const legacy = { ...emptyProject('legacy'), documents: [photo(1, realisticThumbnail(1, 700))] };
    await putLegacyRow(legacy);
    await saveProject({ ...emptyProject(), documents: [photo(2)] });
    const put = FakeObjectStore.prototype.put;
    // Fail only the project row write, which happens after its thumbnail records were put.
    vi.spyOn(FakeObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      if (value && typeof value === 'object' && 'documents' in value) throw new DOMException('Injected failure.', 'UnknownError');
      return put.call(this, value, key);
    });

    await expect(mutateProject('legacy', (project) => ({ ...project, name: 'Renamed' }))).rejects.toThrow('Injected failure.');
    await expect(replaceProjectDocumentThumbnail('big', 'ref-2', () => true, realisticThumbnail(77, 700))).rejects.toThrow('Injected failure.');
    vi.restoreAllMocks();

    expect(await rawRead<LibraryProject>('projects', 'legacy')).toEqual(legacy);
    expect((await rawRead<{ projectId: string }[]>('documentThumbnails')).map((record) => record.projectId)).toEqual(['big']);
    expect((await thumbnailsOf(await loadProject('big')))[0]).toBe(photo(2).thumbnail);
  });

  it.each(['documentThumbnails', 'projects'])('reports quota at the %s write and keeps the original thumbnail and row', async (storeName) => {
    await saveProject({ ...emptyProject(), documents: [photo(2)] });
    const beforeRow = await rawRead('projects', 'big');
    const beforeThumbnails = await rawRead('documentThumbnails');
    const put = FakeObjectStore.prototype.put;
    vi.spyOn(FakeObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      if (this.name === storeName) throw new DOMException('Injected quota refusal.', 'QuotaExceededError');
      return put.call(this, value, key);
    });

    await expect(replaceProjectDocumentThumbnail('big', 'ref-2', () => true, realisticThumbnail(77, 700)))
      .rejects.toThrow(/the thumbnail was not saved\..*Projects.*about [\d.]+ [KMG]?B needed/u);
    expect(await rawRead('projects', 'big')).toEqual(beforeRow);
    expect(await rawRead('documentThumbnails')).toEqual(beforeThumbnails);
  });

  it('lets a project already above the photo limit be edited and reduced, but not grown', async () => {
    const over = { ...emptyProject('over'), documents: Array.from({ length: MAX_LIBRARY_PROJECT_DOCUMENTS + 2 }, (_, index) => photo(index, null)) };
    await putLegacyRow(over);

    expect((await mutateProject('over', (project) => ({ ...project, name: 'Renamed' }))).status).toBe('changed');
    expect((await removeProjectDocument('over', 'ref-0', 50)).status).toBe('changed');
    await expect(appendProjectDocuments('over', [photo(90_000, null)], 60)).rejects.toThrow(LIBRARY_PROJECT_DOCUMENT_LIMIT_MESSAGE);
    expect((await loadProject('over'))?.documents).toHaveLength(MAX_LIBRARY_PROJECT_DOCUMENTS + 1);
  }, 60_000);

  it('measures the row as written, so thumbnails that stay inline still count against the byte cap', async () => {
    // Whitespace makes each thumbnail impossible to reproduce byte for byte, so each stays inline.
    const body = 'A'.repeat(44 * 1024);
    const inline = (index: number) => `data:image/png;base64,${index.toString(36)} ${body}`;
    const count = Math.ceil(MAX_LIBRARY_PROJECT_BYTES / (44 * 1024)) + 4;
    await saveProject(emptyProject('wide'));

    await expect(appendProjectDocuments('wide', Array.from({ length: count }, (_, index) => photo(index, inline(index))), 10))
      .rejects.toThrow(LIBRARY_PROJECT_BYTES_MESSAGE);
    expect((await loadProject('wide'))?.documents).toHaveLength(0);
    expect(await rawRead<unknown[]>('documentThumbnails')).toHaveLength(0);
  }, 60_000);

  it('keeps the inline thumbnails of refs that already share an id, and refuses a new shared id', async () => {
    const first = realisticThumbnail(1, 500);
    const second = realisticThumbnail(2, 500);
    const legacy = { ...emptyProject('twins'), documents: [photo(1, first), { ...photo(1, second), title: 'Second' }, photo(3, realisticThumbnail(3, 500))] };
    await putLegacyRow(legacy);

    await mutateProject('twins', (project) => ({ ...project, name: 'Renamed' }));
    expect(await thumbnailsOf(await loadProject('twins'))).toEqual([first, second, legacy.documents[2]!.thumbnail]);
    const row = await rawRead<LibraryProject>('projects', 'twins');
    expect(row.documents.map((doc) => doc.thumbnail)).toEqual([first, second, null]);

    await expect(appendProjectDocuments('twins', [photo(3)], 70)).rejects.toThrow(DUPLICATE_DOCUMENT_ID_MESSAGE);
  });

  it('adds nothing to a project in Recently deleted, and the add facades say so', async () => {
    await saveProject({ ...emptyProject('trashed'), documents: [photo(1)], deletedAt: 5 });

    const direct = await appendProjectDocuments('trashed', [photo(2)], 10);
    expect(direct.status).toBe('no-op');
    await expect(useLibraryStore.getState().addDocumentsToProject('trashed', [photo(3)])).rejects.toMatchObject({ name: 'LibraryProjectMissingError' });
    await expect(useLibraryStore.getState().addDocumentToProject('trashed', photo(4))).rejects.toMatchObject({ name: 'LibraryProjectMissingError' });
    expect((await loadProject('trashed'))?.documents.map((doc) => doc.id)).toEqual(['ref-1']);
  });

  it('refuses a third photo reusing an id two old photos already share', async () => {
    const legacy = { ...emptyProject('twins'), documents: [photo(1, realisticThumbnail(1, 500)), photo(1, realisticThumbnail(2, 500))] };
    await putLegacyRow(legacy);

    await expect(appendProjectDocuments('twins', [photo(1, null)], 10)).rejects.toThrow(DUPLICATE_DOCUMENT_ID_MESSAGE);
    expect((await loadProject('twins'))?.documents).toHaveLength(2);
    // Removing one of the pair is allowed; the count only shrinks.
    expect((await mutateProject('twins', (project) => ({ ...project, documents: project.documents.slice(0, 1) }))).status).toBe('changed');
  });

  it('does not replace a grid thumbnail when its id names more than one photo', async () => {
    const first = realisticThumbnail(1, 500);
    const second = realisticThumbnail(2, 500);
    await putLegacyRow({ ...emptyProject('twins'), documents: [photo(1, first), photo(1, second)] });

    const result = await replaceProjectDocumentThumbnail('twins', 'ref-1', () => true, realisticThumbnail(3, 500));

    expect(result.status).toBe('no-op');
    expect(await thumbnailsOf(await loadProject('twins'))).toEqual([first, second]);
  });

  it('never hands a storage revision back to callers, even one a caller supplied', async () => {
    await saveProject(emptyProject());
    const smuggled = { ...photo(1), thumbnailRev: 'caller-made' } as LibraryDocumentRef;

    const appended = await appendProjectDocuments('big', [smuggled], 10);
    const rated = await mutateProject('big', (project) => ({ ...project, name: 'Renamed' }));

    for (const result of [appended, rated]) {
      expect(result.status).toBe('changed');
      if (result.status === 'changed') expect(result.project.documents.every((doc) => !('thumbnailRev' in doc))).toBe(true);
    }
    expect((await loadProject('big'))?.documents.every((doc) => !('thumbnailRev' in doc))).toBe(true);
    expect((await rawRead<{ documents: { thumbnailRev?: string }[] }>('projects', 'big')).documents[0]?.thumbnailRev).not.toBe('caller-made');
  });
});
