// @vitest-environment jsdom
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import * as db from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { refreshCachedProjectFromStorage, useLibraryStore } from './libraryStore';

// An import that finds a photo already in the project stored sideways sets its record upright straight
// in storage. The grid reads the store, so the store must pick that write up without a reload.

const OLD_THUMB = 'data:image/png;base64,b2xk';
const NEW_THUMB = 'data:image/png;base64,bmV3';
const hash = 'a'.repeat(64);
const handle = { kind: 'file', name: 'big.jpg' } as unknown as FileSystemFileHandle;
const doc: LibraryDocumentRef = {
  id: 'd1', title: 'big', width: 2400, height: 1600, layerCount: 1, thumbnail: OLD_THUMB,
  source: { kind: 'handle', handle }, addedAt: 1, sourceByteHash: hash,
};
const sideways: LibraryProject = { id: 'p1', name: 'Catalogue', createdAt: 1, updatedAt: 2, documents: [doc] };
// An import that sets a sideways record upright writes storage only (see reconcileSidewaysRecord). The store
// test needs only that storage write, so it makes it directly rather than through the import's proof.
async function writeUprightToStorage(): Promise<void> {
  const stored = (await db.loadProjectStrict('p1'))!;
  await db.saveProject({
    ...stored,
    updatedAt: stored.updatedAt + 1,
    documents: stored.documents.map((ref) => (ref.id === 'd1' ? { ...ref, width: 1600, height: 2400, thumbnail: NEW_THUMB } : ref)),
  });
}

const cachedDoc = () => useLibraryStore.getState().projects.find((project) => project.id === 'p1')?.documents[0];

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  await db.saveProject(sideways);
  useLibraryStore.setState({ hydrated: true, projects: [(await db.loadProjectStrict('p1'))!] });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('shows the upright size and new thumbnail after a reconcile, with no reload', async () => {
  const before = cachedDoc()!;
  expect({ w: before.width, h: before.height }).toEqual({ w: 2400, h: 1600 });
  await writeUprightToStorage();
  // The reconcile wrote storage only; the cache still holds the sideways row until it is refreshed.
  expect(cachedDoc()).toMatchObject({ width: 2400, height: 1600 });

  await expect(refreshCachedProjectFromStorage('p1')).resolves.toBe(true);
  const after = cachedDoc()!;
  expect({ w: after.width, h: after.height }).toEqual({ w: 1600, h: 2400 });
  expect(after.thumbnail).not.toBe(before.thumbnail);
  const shown = await db.withLibraryThumbnailDataUrls(useLibraryStore.getState().projects[0]!);
  expect(shown.documents[0]!.thumbnail).toBe(NEW_THUMB);
});

it('keeps a newer row the store wrote while the read was in flight', async () => {
  await writeUprightToStorage();
  const stale = (await db.loadProjectStrict('p1'))!;
  const newer = { ...stale, name: 'Renamed here', updatedAt: stale.updatedAt + 10 };
  vi.spyOn(db, 'loadProjectStrict').mockImplementationOnce(async () => {
    useLibraryStore.setState({ projects: [newer] });
    return stale;
  });
  await expect(refreshCachedProjectFromStorage('p1')).resolves.toBe(false);
  expect(useLibraryStore.getState().projects).toEqual([newer]);
});

it('never adds back a project that is not cached', async () => {
  useLibraryStore.setState({ projects: [] });
  await writeUprightToStorage();
  const read = vi.spyOn(db, 'loadProjectStrict');
  await expect(refreshCachedProjectFromStorage('p1')).resolves.toBe(false);
  expect(useLibraryStore.getState().projects).toEqual([]);
  expect(read).not.toHaveBeenCalled();
});

it('leaves the cache in place when the read fails', async () => {
  const cached = useLibraryStore.getState().projects;
  vi.spyOn(db, 'loadProjectStrict').mockRejectedValueOnce(new Error('blocked'));
  await expect(refreshCachedProjectFromStorage('p1')).resolves.toBe(false);
  expect(useLibraryStore.getState().projects).toBe(cached);
});
