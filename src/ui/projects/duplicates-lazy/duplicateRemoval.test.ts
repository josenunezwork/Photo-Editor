import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it, vi } from 'vitest';
import { loadProjectStrict, loadTileMaintenanceRecords, mutateProject, removeProjectDocumentWithTileIntegrity, saveProject } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { duplicateRemovalTarget } from './duplicateRemoval';
import { PROJECT_DUPLICATE_COPY as COPY } from './projectDuplicateCopy';

afterEach(() => vi.unstubAllGlobals());

it('refuses to detach a reviewed duplicate if the durable keeper or duplicate changes', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const photo = (id: string): LibraryDocumentRef => ({ id, title: id, width: 100, height: 100, addedAt: 1, thumbnail: null,
    layerCount: 1, source: { kind: 'snapshot', tileDocumentId: id } });
  const duplicate = photo('duplicate'), keeper = photo('keeper');
  const project: LibraryProject = { id: 'catalogue', createdAt: 1, updatedAt: 1, name: 'Catalogue', documents: [keeper, duplicate] };
  await saveProject(project);
  const target = duplicateRemovalTarget(project.createdAt, duplicate, keeper);
  await mutateProject(project.id, current => ({ ...current, documents: [{ ...keeper, rating: 5 }, duplicate] }));
  await expect(removeProjectDocumentWithTileIntegrity(project.id, target.id, 2, 2, target.removalGuard)).rejects.toThrow(COPY.changed);
  expect((await loadProjectStrict(project.id))?.documents).toEqual([{ ...keeper, rating: 5 }, duplicate]);
  expect(await loadTileMaintenanceRecords()).toEqual([]);

  const fresh = duplicateRemovalTarget(project.createdAt, duplicate, { ...keeper, rating: 5 });
  await mutateProject(project.id, current => ({ ...current, documents: [{ ...keeper, rating: 5 }, { ...duplicate, flag: 'pick' }] }));
  await expect(removeProjectDocumentWithTileIntegrity(project.id, fresh.id, 3, 3, fresh.removalGuard)).rejects.toThrow(COPY.changed);
  expect((await loadProjectStrict(project.id))?.documents).toEqual([{ ...keeper, rating: 5 }, { ...duplicate, flag: 'pick' }]);

  const confirmed = duplicateRemovalTarget(project.createdAt, { ...duplicate, flag: 'pick' }, { ...keeper, rating: 5 });
  expect((await removeProjectDocumentWithTileIntegrity(project.id, confirmed.id, 4, 4, confirmed.removalGuard)).status).toBe('changed');
  expect((await loadProjectStrict(project.id))?.documents).toEqual([{ ...keeper, rating: 5 }]);
});
