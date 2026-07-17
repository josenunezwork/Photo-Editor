import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { loadProject, loadProjects, loadRecentAsset } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, RecentAsset } from '@/lib/library/types';

import { useLibraryStore } from './libraryStore';

// The delete cascade must call into the durable tile-snapshot database. Mock the
// module so we can assert the cascade without allocating real tiles.
const deleteProjectDocumentSnapshot = vi.fn(async (_id: string) => {});
vi.mock('@/lib/library/projectDocuments', () => ({
  deleteProjectDocumentSnapshot: (id: string) => deleteProjectDocumentSnapshot(id),
}));

function snapshotRef(overrides: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef {
  return {
    id: 'doc-1',
    title: 'hero.png',
    width: 800,
    height: 600,
    layerCount: 2,
    thumbnail: null,
    source: { kind: 'snapshot', tileDocumentId: 'library/doc-1' },
    addedAt: 10,
    ...overrides,
  };
}

function resetStore(): void {
  useLibraryStore.setState({ hydrated: false, projects: [], recentAssets: {} });
}

describe('useLibraryStore', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    deleteProjectDocumentSnapshot.mockClear();
    resetStore();
  });

  it('hydrates projects and recent assets from IndexedDB', async () => {
    const project = await useLibraryStore.getState().createProject('Campaign');
    const asset: RecentAsset = { id: 'image:photo.png', thumbnail: 'data:x', updatedAt: 5 };
    await useLibraryStore.getState().putRecentAsset(asset.id, asset);

    resetStore();
    expect(useLibraryStore.getState().hydrated).toBe(false);

    await useLibraryStore.getState().hydrateLibrary();

    const state = useLibraryStore.getState();
    expect(state.hydrated).toBe(true);
    expect(state.projects.map((p) => p.id)).toEqual([project.id]);
    expect(state.recentAssets[asset.id]).toEqual(asset);
  });

  it('creates a project, persisting it to the DB and caching it', async () => {
    const project = await useLibraryStore.getState().createProject('Launch');

    expect(project.name).toBe('Launch');
    expect(project.documents).toEqual([]);
    expect(useLibraryStore.getState().projects).toContainEqual(project);
    expect(await loadProject(project.id)).toEqual(project);
  });

  it('renames a project and bumps updatedAt', async () => {
    const project = await useLibraryStore.getState().createProject('Old');

    await useLibraryStore.getState().renameProject(project.id, 'New');

    const cached = useLibraryStore.getState().projects.find((p) => p.id === project.id);
    expect(cached?.name).toBe('New');
    expect(cached?.updatedAt).toBeGreaterThanOrEqual(project.updatedAt);
    expect((await loadProject(project.id))?.name).toBe('New');
  });

  it('renameProject is a no-op for an unknown id', async () => {
    await useLibraryStore.getState().renameProject('missing', 'Nope');
    expect(useLibraryStore.getState().projects).toEqual([]);
  });

  it('keeps projects sorted newest-updated first', async () => {
    // Pin Date.now to strictly increasing values so the three writes cannot
    // land in the same millisecond and tie the updatedAt sort.
    let clock = 1_000_000;
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => (clock += 1));
    try {
      const a = await useLibraryStore.getState().createProject('A');
      const b = await useLibraryStore.getState().createProject('B');
      // Renaming A bumps its updatedAt above B, so A should sort first.
      await useLibraryStore.getState().renameProject(a.id, 'A2');

      expect(useLibraryStore.getState().projects.map((p) => p.id)).toEqual([a.id, b.id]);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('adds and removes documents, persisting each change', async () => {
    const project = await useLibraryStore.getState().createProject('Docs');
    const ref = snapshotRef();

    await useLibraryStore.getState().addDocumentToProject(project.id, ref);
    expect((await loadProject(project.id))?.documents).toEqual([ref]);

    await useLibraryStore.getState().removeDocumentFromProject(project.id, ref.id);
    expect((await loadProject(project.id))?.documents).toEqual([]);
  });

  it('cascades snapshot deletion when removing a snapshot-backed document', async () => {
    const project = await useLibraryStore.getState().createProject('Docs');
    const ref = snapshotRef({ source: { kind: 'snapshot', tileDocumentId: 'library/tile-42' } });
    await useLibraryStore.getState().addDocumentToProject(project.id, ref);

    await useLibraryStore.getState().removeDocumentFromProject(project.id, ref.id);

    expect(deleteProjectDocumentSnapshot).toHaveBeenCalledWith('library/tile-42');
  });

  it('does not cascade snapshot deletion for handle-backed documents', async () => {
    const project = await useLibraryStore.getState().createProject('Docs');
    const handle = { name: 'hero.psd', kind: 'file' } as unknown as FileSystemFileHandle;
    const ref = snapshotRef({ source: { kind: 'handle', handle } });
    await useLibraryStore.getState().addDocumentToProject(project.id, ref);

    await useLibraryStore.getState().removeDocumentFromProject(project.id, ref.id);

    expect(deleteProjectDocumentSnapshot).not.toHaveBeenCalled();
  });

  it('deletes a project and cascades snapshot deletions for its documents', async () => {
    const project = await useLibraryStore.getState().createProject('Doomed');
    await useLibraryStore.getState().addDocumentToProject(
      project.id,
      snapshotRef({ id: 'd-a', source: { kind: 'snapshot', tileDocumentId: 'tile-a' } }),
    );
    await useLibraryStore.getState().addDocumentToProject(
      project.id,
      snapshotRef({ id: 'd-b', source: { kind: 'snapshot', tileDocumentId: 'tile-b' } }),
    );

    await useLibraryStore.getState().deleteProject(project.id);

    expect(deleteProjectDocumentSnapshot).toHaveBeenCalledWith('tile-a');
    expect(deleteProjectDocumentSnapshot).toHaveBeenCalledWith('tile-b');
    expect(useLibraryStore.getState().projects).toEqual([]);
    expect(await loadProjects()).toEqual([]);
  });

  it('round-trips a recent asset through putRecentAsset/getRecentAsset', async () => {
    const asset: RecentAsset = { id: 'image:shot.jpg', thumbnail: 'data:y', updatedAt: 9 };

    await useLibraryStore.getState().putRecentAsset(asset.id, asset);

    expect(useLibraryStore.getState().getRecentAsset(asset.id)).toEqual(asset);
    expect(await loadRecentAsset(asset.id)).toEqual(asset);
  });

  it('forces the stored recent asset id to match the key argument', async () => {
    const asset: RecentAsset = { id: 'stale-id', updatedAt: 1 };

    await useLibraryStore.getState().putRecentAsset('image:canonical.png', asset);

    const cached = useLibraryStore.getState().getRecentAsset('image:canonical.png');
    expect(cached?.id).toBe('image:canonical.png');
    expect((await loadRecentAsset('image:canonical.png'))?.id).toBe('image:canonical.png');
  });
});
