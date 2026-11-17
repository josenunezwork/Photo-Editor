import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, expect, it, vi } from 'vitest';
import { loadProject, loadTileMaintenanceRecords, mutateProject, readProjectIncarnationV1 } from '@/lib/library/libraryDb';
import { useLibraryStore } from './libraryStore';

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  useLibraryStore.setState({ projects: [], lastDeletedProjectId: null, hubProjectId: null });
});
it('soft deletion preserves every photo and version through hydration and Undo', async () => {
  const store = useLibraryStore.getState();
  const project = await store.createProject('Keep my work');
  await store.addDocumentToProject(project.id, {
    id: 'photo', title: 'Photo', width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: 'head' },
    versions: [{ id: 'v1', tileDocumentId: 'version', savedAt: 1, estimatedBytes: 1, revisionAtSave: 1 }],
  });
  const before = await loadProject(project.id);
  await store.deleteProject(project.id);
  expect((await loadProject(project.id))?.documents).toEqual(before?.documents);
  expect((await loadProject(project.id))?.deletedAt).toEqual(expect.any(Number));
  expect(await loadTileMaintenanceRecords()).toEqual([]);
  await store.hydrateLibrary();
  expect(useLibraryStore.getState().projects.find(item => item.id === project.id)?.deletedAt).toEqual(expect.any(Number));
  await store.restoreDeletedProject(project.id);
  expect(await loadProject(project.id)).toEqual(before);
});
it('archives and unarchives without removing stored content', async () => {
  const store = useLibraryStore.getState();
  const project = await store.createProject('Archive');
  await store.archiveProject(project.id, true);
  expect((await loadProject(project.id))?.archivedAt).toEqual(expect.any(Number));
  await store.archiveProject(project.id, false);
  expect(await loadProject(project.id)).toEqual(project);
});
it('refuses permanent deletion of an active or restored project', async () => {
  const store = useLibraryStore.getState();
  const project = await store.createProject('Active');
  await expect(store.permanentlyDeleteProject(project.id)).rejects.toThrow('Recently deleted');
  expect(await loadProject(project.id)).toEqual(project);
  expect(await loadTileMaintenanceRecords()).toEqual([]);
});
it('respects an expected incarnation when moving to trash', async () => {
  const store = useLibraryStore.getState();
  const project = await store.createProject('Identity');
  expect(await readProjectIncarnationV1(project.id)).toBeTruthy();
  await store.deleteProject(project.id, 'different');
  expect(await loadProject(project.id)).toEqual(project);
});
it('never expires stored work as a hydration side effect after 30 days', async () => {
  const store = useLibraryStore.getState();
  const project = await store.createProject('Older trash');
  await mutateProject(project.id, current => ({ ...current, deletedAt: Date.now() - 31 * 86400000 }));
  await store.hydrateLibrary();
  expect(await loadProject(project.id)).not.toBeNull();
  await store.restoreDeletedProject(project.id);
  expect((await loadProject(project.id))?.deletedAt).toBeUndefined();
});

it('refuses a stale permanent confirmation after restore and a newer deletion', async () => {
  const store = useLibraryStore.getState();
  const project = await store.createProject('Changed trash');
  await store.deleteProject(project.id);
  const first = (await loadProject(project.id))!.deletedAt!;
  await mutateProject(project.id, current => ({ ...current, deletedAt: first + 1 }));
  await expect(store.permanentlyDeleteProject(project.id, first)).rejects.toThrow('Recently deleted');
  expect(await loadProject(project.id)).not.toBeNull();
});
