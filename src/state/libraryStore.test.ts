import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  MAX_LIBRARY_PROJECT_NOTES_CHARS,
  loadProject,
  loadProjects,
  loadRecentAsset,
} from '@/lib/library/libraryDb';
import type {
  LibraryDocumentRef,
  LibraryProject,
  LibraryProjectSyncMeta,
  RecentAsset,
} from '@/lib/library/types';

import { openProjectHub } from '@/lib/projectHub';
import { createBlankDocument } from '@/model/Document';

import { useEditorStore } from './editorStore';
import {
  getProjectSyncBackend,
  registerProjectSyncBackend,
  useLibraryStore,
  type ProjectSyncBackend,
  type RemoteProjectSummary,
} from './libraryStore';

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
  useLibraryStore.setState({
    hydrated: false,
    projects: [],
    recentAssets: {},
    hubSection: 'projects',
    hubProjectId: null,
    remoteProjects: [],
    syncBusy: {},
  });
}

describe('useLibraryStore', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    deleteProjectDocumentSnapshot.mockClear();
    registerProjectSyncBackend(null);
    resetStore();
    // The hub facade + shims touch the editor store; reset it to the boot state
    // (no document ⇒ hub open) so each test starts from a known invariant.
    useEditorStore.setState({ document: null, hubOpen: true });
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

  it('sets and clears a document cull rating, bumping updatedAt', async () => {
    const project = await useLibraryStore.getState().createProject('Cull');
    const ref = snapshotRef({ id: 'doc-r' });
    await useLibraryStore.getState().addDocumentToProject(project.id, ref);
    const before = useLibraryStore.getState().projects.find((p) => p.id === project.id)!.updatedAt;

    await useLibraryStore.getState().setDocumentRating(project.id, 'doc-r', 4);

    const rated = (await loadProject(project.id))?.documents.find((d) => d.id === 'doc-r');
    expect(rated?.rating).toBe(4);
    expect(useLibraryStore.getState().projects.find((p) => p.id === project.id)!.updatedAt)
      .toBeGreaterThanOrEqual(before);

    await useLibraryStore.getState().setDocumentRating(project.id, 'doc-r', null);
    const cleared = (await loadProject(project.id))?.documents.find((d) => d.id === 'doc-r');
    expect(cleared?.rating).toBeUndefined();
    expect('rating' in (cleared ?? {})).toBe(false);
  });

  it('sets and clears a document cull flag', async () => {
    const project = await useLibraryStore.getState().createProject('Flagged');
    const ref = snapshotRef({ id: 'doc-f' });
    await useLibraryStore.getState().addDocumentToProject(project.id, ref);

    await useLibraryStore.getState().setDocumentFlag(project.id, 'doc-f', 'pick');
    expect((await loadProject(project.id))?.documents.find((d) => d.id === 'doc-f')?.flag).toBe('pick');

    await useLibraryStore.getState().setDocumentFlag(project.id, 'doc-f', 'reject');
    expect((await loadProject(project.id))?.documents.find((d) => d.id === 'doc-f')?.flag).toBe('reject');

    await useLibraryStore.getState().setDocumentFlag(project.id, 'doc-f', null);
    const cleared = (await loadProject(project.id))?.documents.find((d) => d.id === 'doc-f');
    expect(cleared?.flag).toBeUndefined();
    expect('flag' in (cleared ?? {})).toBe(false);
  });

  it('setDocumentRating/Flag are no-ops for unknown project or ref ids', async () => {
    const project = await useLibraryStore.getState().createProject('NoOp');
    const before = useLibraryStore.getState().projects.find((p) => p.id === project.id)!.updatedAt;

    await useLibraryStore.getState().setDocumentRating('missing', 'x', 3);
    await useLibraryStore.getState().setDocumentRating(project.id, 'no-such-ref', 3);
    await useLibraryStore.getState().setDocumentFlag(project.id, 'no-such-ref', 'pick');

    // updatedAt must not churn when nothing matched.
    expect(useLibraryStore.getState().projects.find((p) => p.id === project.id)!.updatedAt).toBe(before);
  });

  it('duplicateProject clones metadata + refs, sharing sources without copying pixels', async () => {
    const source = await useLibraryStore.getState().createProject('Shoot');
    await useLibraryStore.getState().setProjectNotes(source.id, 'beach day');
    await useLibraryStore.getState().setProjectColor(source.id, 'blue');
    await useLibraryStore.getState().updateProjectSyncMeta(source.id, {
      enabled: true,
      syncedAt: 1,
      remoteRev: 1,
      lastError: null,
      replacedRemoteAt: null,
    });
    const ref = snapshotRef({ id: 'orig-ref', source: { kind: 'snapshot', tileDocumentId: 'tile-dup' } });
    await useLibraryStore.getState().addDocumentToProject(source.id, ref);

    const dup = await useLibraryStore.getState().duplicateProject(source.id);

    expect(dup).not.toBeNull();
    expect(dup!.id).not.toBe(source.id);
    expect(dup!.name).toBe('Shoot copy');
    expect(dup!.notes).toBe('beach day');
    expect(dup!.colorTag).toBe('blue');
    // Sync meta is Local-only for duplicates — never copied.
    expect(dup!.sync).toBeUndefined();
    // Fresh ref id, but the SAME immutable snapshot source (no pixel copy).
    expect(dup!.documents[0]?.id).not.toBe('orig-ref');
    expect(dup!.documents[0]?.source).toEqual({ kind: 'snapshot', tileDocumentId: 'tile-dup' });
    // Persisted and cached.
    expect((await loadProject(dup!.id))?.name).toBe('Shoot copy');
    expect(useLibraryStore.getState().projects.some((p) => p.id === dup!.id)).toBe(true);
  });

  it('duplicateProject returns null for an unknown id', async () => {
    expect(await useLibraryStore.getState().duplicateProject('missing')).toBeNull();
  });

  it('does not delete a shared tile while another project still references it', async () => {
    const source = await useLibraryStore.getState().createProject('Original');
    const ref = snapshotRef({ id: 'shared-ref', source: { kind: 'snapshot', tileDocumentId: 'tile-shared' } });
    await useLibraryStore.getState().addDocumentToProject(source.id, ref);
    const dup = await useLibraryStore.getState().duplicateProject(source.id);
    deleteProjectDocumentSnapshot.mockClear();

    // Deleting the source must NOT drop the tile — the duplicate still owns it.
    await useLibraryStore.getState().deleteProject(source.id);
    expect(deleteProjectDocumentSnapshot).not.toHaveBeenCalled();

    // Deleting the last referrer finally reclaims the tile.
    await useLibraryStore.getState().deleteProject(dup!.id);
    expect(deleteProjectDocumentSnapshot).toHaveBeenCalledWith('tile-shared');
  });

  it('removeDocumentFromProject skips a tile still shared by a duplicate', async () => {
    const source = await useLibraryStore.getState().createProject('Original');
    const ref = snapshotRef({ id: 'shared-ref', source: { kind: 'snapshot', tileDocumentId: 'tile-x' } });
    await useLibraryStore.getState().addDocumentToProject(source.id, ref);
    const dup = await useLibraryStore.getState().duplicateProject(source.id);
    const dupRefId = dup!.documents[0]!.id;
    deleteProjectDocumentSnapshot.mockClear();

    await useLibraryStore.getState().removeDocumentFromProject(source.id, 'shared-ref');
    expect(deleteProjectDocumentSnapshot).not.toHaveBeenCalled();

    await useLibraryStore.getState().removeDocumentFromProject(dup!.id, dupRefId);
    expect(deleteProjectDocumentSnapshot).toHaveBeenCalledWith('tile-x');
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

  it('sets project notes, bumps updatedAt, and round-trips through the DB', async () => {
    const project = await useLibraryStore.getState().createProject('Notes');

    await useLibraryStore.getState().setProjectNotes(project.id, 'a shoot on the beach');

    const cached = useLibraryStore.getState().projects.find((p) => p.id === project.id);
    expect(cached?.notes).toBe('a shoot on the beach');
    expect(cached?.updatedAt).toBeGreaterThanOrEqual(project.updatedAt);
    expect((await loadProject(project.id))?.notes).toBe('a shoot on the beach');
  });

  it('trims project notes to the character cap', async () => {
    const project = await useLibraryStore.getState().createProject('Big notes');
    const oversized = 'x'.repeat(MAX_LIBRARY_PROJECT_NOTES_CHARS + 500);

    await useLibraryStore.getState().setProjectNotes(project.id, oversized);

    const cached = useLibraryStore.getState().projects.find((p) => p.id === project.id);
    expect(cached?.notes?.length).toBe(MAX_LIBRARY_PROJECT_NOTES_CHARS);
    expect((await loadProject(project.id))?.notes?.length).toBe(MAX_LIBRARY_PROJECT_NOTES_CHARS);
  });

  it('setProjectNotes is a no-op for an unknown id', async () => {
    await useLibraryStore.getState().setProjectNotes('missing', 'nope');
    expect(useLibraryStore.getState().projects).toEqual([]);
  });

  it('sets and clears a project color tag, persisting each change', async () => {
    const project = await useLibraryStore.getState().createProject('Colored');

    await useLibraryStore.getState().setProjectColor(project.id, 'blue');
    expect((await loadProject(project.id))?.colorTag).toBe('blue');

    await useLibraryStore.getState().setProjectColor(project.id, null);
    const cleared = await loadProject(project.id);
    expect(cleared?.colorTag).toBeUndefined();
    expect('colorTag' in (cleared ?? {})).toBe(false);
  });

  it('touchProjectOpened bumps open-tracking without reordering or changing updatedAt', async () => {
    // Two projects, B newest so it sorts first.
    let clock = 2_000_000;
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => (clock += 1));
    let a: LibraryProject;
    let b: LibraryProject;
    try {
      a = await useLibraryStore.getState().createProject('A');
      const ref = snapshotRef({ id: 'doc-open' });
      await useLibraryStore.getState().addDocumentToProject(a.id, ref);
      b = await useLibraryStore.getState().createProject('B');
    } finally {
      nowSpy.mockRestore();
    }

    const beforeOrder = useLibraryStore.getState().projects.map((p) => p.id);
    const beforeUpdatedAt = useLibraryStore.getState().projects.find((p) => p.id === a.id)!.updatedAt;

    await useLibraryStore.getState().touchProjectOpened(a.id, 'doc-open');

    const state = useLibraryStore.getState();
    // Order must be unchanged (opening A must not float it above B).
    expect(state.projects.map((p) => p.id)).toEqual(beforeOrder);
    const opened = state.projects.find((p) => p.id === a.id)!;
    expect(opened.updatedAt).toBe(beforeUpdatedAt);
    expect(opened.lastOpenedAt).toBeGreaterThan(0);
    expect(opened.openCount).toBe(1);
    const doc = opened.documents.find((d) => d.id === 'doc-open')!;
    expect(doc.lastOpenedAt).toBe(opened.lastOpenedAt);
    expect(doc.openCount).toBe(1);

    // Persisted, and a second open increments the counters.
    const persisted = await loadProject(a.id);
    expect(persisted?.openCount).toBe(1);
    await useLibraryStore.getState().touchProjectOpened(a.id, 'doc-open');
    expect(useLibraryStore.getState().projects.find((p) => p.id === a.id)!.openCount).toBe(2);
  });

  it('touchProjectOpened is a no-op for an unknown project id', async () => {
    await useLibraryStore.getState().touchProjectOpened('missing', 'doc');
    expect(useLibraryStore.getState().projects).toEqual([]);
  });

  it('updateProjectSyncMeta persists sync meta without bumping updatedAt', async () => {
    const project = await useLibraryStore.getState().createProject('Backed up');
    const before = project.updatedAt;
    const sync: LibraryProjectSyncMeta = {
      enabled: true,
      syncedAt: 1234,
      remoteRev: 3,
      lastError: null,
      replacedRemoteAt: null,
    };

    await useLibraryStore.getState().updateProjectSyncMeta(project.id, sync);

    const cached = useLibraryStore.getState().projects.find((p) => p.id === project.id);
    expect(cached?.sync).toEqual(sync);
    expect(cached?.updatedAt).toBe(before);
    expect((await loadProject(project.id))?.sync).toEqual(sync);

    // Clearing removes the field entirely.
    await useLibraryStore.getState().updateProjectSyncMeta(project.id, undefined);
    const cleared = await loadProject(project.id);
    expect(cleared?.sync).toBeUndefined();
    expect('sync' in (cleared ?? {})).toBe(false);
  });

  it('applyRemoteProjectMetadata upserts and re-sorts by the given updatedAt', async () => {
    const older = await useLibraryStore.getState().createProject('Older');
    const remote: LibraryProject = {
      id: 'remote-1',
      name: 'From cloud',
      createdAt: 1,
      updatedAt: older.updatedAt + 10_000,
      documents: [],
      notes: 'restored',
    };

    await useLibraryStore.getState().applyRemoteProjectMetadata(remote);

    const state = useLibraryStore.getState();
    // Newer updatedAt sorts the remote-adopted project first.
    expect(state.projects[0]?.id).toBe('remote-1');
    expect(state.projects.map((p) => p.id)).toContain(older.id);
    expect((await loadProject('remote-1'))?.notes).toBe('restored');
  });

  it('defaults the hub section to Projects', () => {
    expect(useLibraryStore.getState().hubSection).toBe('projects');
    expect(useLibraryStore.getState().hubProjectId).toBeNull();
  });

  it('switches hub sections', () => {
    const store = useLibraryStore.getState();

    store.setHubSection('start');
    expect(useLibraryStore.getState().hubSection).toBe('start');

    store.setHubSection('projects');
    expect(useLibraryStore.getState().hubSection).toBe('projects');
  });

  it('selects a hub project', () => {
    const store = useLibraryStore.getState();

    store.selectHubProject('proj-9');
    expect(useLibraryStore.getState().hubProjectId).toBe('proj-9');

    store.selectHubProject(null);
    expect(useLibraryStore.getState().hubProjectId).toBeNull();
  });

  it('setHubOpen(false) is a guarded no-op when no document exists', () => {
    // Boot invariant: no document ⇒ hub open.
    expect(useEditorStore.getState().document).toBeNull();
    expect(useEditorStore.getState().hubOpen).toBe(true);

    useEditorStore.getState().setHubOpen(false);
    expect(useEditorStore.getState().hubOpen).toBe(true);

    // With a live document, leaving the hub is allowed.
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Live'));
    useEditorStore.getState().setHubOpen(false);
    expect(useEditorStore.getState().hubOpen).toBe(false);

    useEditorStore.getState().setHubOpen(true);
    expect(useEditorStore.getState().hubOpen).toBe(true);
  });

  it('openProjectHub composes both stores', () => {
    // Land a live document so the editor can leave the hub, then re-open via the facade.
    useEditorStore.getState().setDocument(createBlankDocument(10, 10, 'Doc'));
    useEditorStore.getState().setHubOpen(false);
    expect(useEditorStore.getState().hubOpen).toBe(false);

    openProjectHub({ section: 'recents', projectId: 'p-42' });

    expect(useEditorStore.getState().hubOpen).toBe(true);
    expect(useLibraryStore.getState().hubSection).toBe('recents');
    expect(useLibraryStore.getState().hubProjectId).toBe('p-42');

    // Omitted fields leave that slice untouched.
    openProjectHub();
    expect(useLibraryStore.getState().hubSection).toBe('recents');
    expect(useLibraryStore.getState().hubProjectId).toBe('p-42');
  });

  it('sets remote projects and per-project sync busy labels', () => {
    const remote: RemoteProjectSummary = {
      id: 'r-1',
      name: 'Cloud only',
      notes: '',
      colorTag: null,
      updatedAt: 42,
      documentCount: 3,
      thumbnail: null,
    };
    useLibraryStore.getState().setRemoteProjects([remote]);
    expect(useLibraryStore.getState().remoteProjects).toEqual([remote]);

    useLibraryStore.getState().setSyncBusy('p-1', 'Backing up 2 of 5…');
    expect(useLibraryStore.getState().syncBusy['p-1']).toBe('Backing up 2 of 5…');

    useLibraryStore.getState().setSyncBusy('p-1', null);
    expect(useLibraryStore.getState().syncBusy['p-1']).toBeUndefined();
    expect('p-1' in useLibraryStore.getState().syncBusy).toBe(false);
  });

  it('registers and reads the project sync backend, defaulting to null', () => {
    expect(getProjectSyncBackend()).toBeNull();

    const backend: ProjectSyncBackend = {
      refresh: vi.fn(async () => {}),
      enableBackup: vi.fn(async () => {}),
      disableBackup: vi.fn(async () => {}),
      backupNow: vi.fn(async () => {}),
      downloadRemoteProject: vi.fn(async () => {}),
      downloadRemoteDocument: vi.fn(async () => {}),
      deleteRemoteProject: vi.fn(async () => {}),
    };

    registerProjectSyncBackend(backend);
    expect(getProjectSyncBackend()).toBe(backend);

    registerProjectSyncBackend(null);
    expect(getProjectSyncBackend()).toBeNull();
  });
});
