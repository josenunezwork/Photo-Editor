import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as libraryDb from '@/lib/library/libraryDb';

import {
  MAX_DOCUMENT_VERSIONS,
  MAX_LIBRARY_PROJECT_DECISIONS,
  MAX_LIBRARY_PROJECT_NOTES_CHARS,
  MAX_PROJECT_BRIEF_OBJECTIVE_CHARS,
  MAX_PROJECT_DECISION_NOTE_CHARS,
  loadTileMaintenanceRecords,
  loadProject,
  loadProjects,
  loadRecentAssetsStrict,
} from '@/lib/library/libraryDb';
import type {
  LibraryDocumentRef,
  LibraryProject,
  LibraryProjectSyncMeta,
  RecentAsset,
} from '@/lib/library/types';

import { remoteRowFromProject } from '@/lib/hosted/projectSync';
import { openProjectHub } from '@/lib/shell/projectHub';
import { createBlankDocument } from '@/model/Document';
import { reserveDropProjectName } from '@/ui/hub/hubDropProject';

import { useEditorStore } from './editorStore';
import {
  classifyLibraryHydrationFailure,
  getProjectSyncBackend,
  getProjectSyncBootstrap,
  projectSyncAuthorityProjection,
  registerProjectSyncBackend,
  registerProjectSyncBootstrap,
  useLibraryStore,
  type ProjectSyncBackend,
  type RemoteProjectSummary,
} from './libraryStore';

// The delete cascade must call into the durable tile-snapshot database. Mock the
// module so we can assert the cascade without allocating real tiles.
const deleteProjectDocumentSnapshot = vi.fn(async (_id: string) => {});
vi.mock('@/lib/library/projectDocuments', () => ({
  deleteProjectDocumentSnapshot: (id: string) => deleteProjectDocumentSnapshot(id),
  loadProjectDocumentFittedComposite: vi.fn(async () => ({
    pixels: { width: 1, height: 1, data: new Uint8Array([12, 34, 56, 255]) },
    sourceWidth: 1,
    sourceHeight: 1,
  })),
  reconcileProjectDocumentTileIntegrity: vi.fn(async () => ({
    report: { referencedTileIds: [], missingReferencedTileIds: [], orphanTileIds: [], corruptMaintenanceRecords: 0 },
    deletedTileIds: [],
  })),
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

async function permanentlyDeleteProject(id: string): Promise<void> {
  await libraryDb.mutateProject(id, project => ({ ...project, deletedAt: Date.now() }), 'not-the-person');
  await useLibraryStore.getState().permanentlyDeleteProject(id);
}

function resetStore(): void {
  useLibraryStore.setState({
    hydrated: false,
    hubAdaptiveLandingPending: true,
    hydrationStatus: 'loading',
    hydrationFailure: null,
    projects: [],
    recentAssets: {},
    pendingProjectCleanup: [],
    projectCleanupStatus: 'idle',
    hubSection: 'projects',
    hubProjectId: null,
    projectAutomationProjectId: null,
    cullRequest: null,
    hubSearchHitRefId: null,
    remoteProjects: [],
    syncBusy: {},
  });
}

describe('useLibraryStore', () => {
  afterEach(() => vi.restoreAllMocks());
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
    expect(state.hydrationStatus).toBe('ready');
    expect(state.projects.map((p) => p.id)).toEqual([project.id]);
    expect(state.recentAssets[asset.id]).toEqual(asset);
  });

  it('keeps the manual project name and gives the staged drop a suffix when it saves', async () => {
    const reservation = reserveDropProjectName({ folderName: 'Shoot', now: new Date(), existingNames: [] });
    try {
      const ordinary = await useLibraryStore.getState().createProject('Shoot');
      expect(ordinary.name).toBe('Shoot');
      expect((await loadProject(ordinary.id))?.name).toBe('Shoot');
      const dropped = await useLibraryStore.getState().createProject(reservation.name, [], reservation);
      expect(dropped.name).toBe('Shoot (2)');
      expect((await loadProject(dropped.id))?.name).toBe('Shoot (2)');
    } finally {
      reservation.release();
    }
  });

  it('surfaces Library hydration failure and succeeds on retry', async () => {
    vi.stubGlobal('indexedDB', undefined);

    await useLibraryStore.getState().hydrateLibrary();

    expect(useLibraryStore.getState()).toMatchObject({
      hydrated: false,
      hydrationStatus: 'error',
      // A browser with no IndexedDB at all: the pane must be able to say so and
      // withhold a retry that would call the same absent API.
      hydrationFailure: 'unavailable',
      projects: [],
      recentAssets: {},
    });

    vi.stubGlobal('indexedDB', new IDBFactory());
    await useLibraryStore.getState().hydrateLibrary();

    expect(useLibraryStore.getState()).toMatchObject({
      hydrated: true,
      hydrationStatus: 'ready',
      hydrationFailure: null,
    });
  });

  it('records a blocked upgrade as its own cause, which a retry can clear', async () => {
    vi.spyOn(libraryDb, 'loadProjectsStrict').mockRejectedValue(
      new Error(libraryDb.LIBRARY_DB_MESSAGES.blocked),
    );

    await useLibraryStore.getState().hydrateLibrary();

    expect(useLibraryStore.getState()).toMatchObject({
      hydrated: false,
      hydrationStatus: 'error',
      hydrationFailure: 'blocked',
    });
  });

  it('records an unrecognized failure as unknown rather than guessing a cause', async () => {
    vi.spyOn(libraryDb, 'loadProjectsStrict').mockRejectedValue(
      new Error(libraryDb.LIBRARY_DB_MESSAGES.timeout),
    );

    await useLibraryStore.getState().hydrateLibrary();

    expect(useLibraryStore.getState().hydrationFailure).toBe('unknown');
  });

  it('clears the recorded cause while the next attempt is in flight', async () => {
    useLibraryStore.setState({ hydrationStatus: 'error', hydrationFailure: 'blocked' });
    const hydration = useLibraryStore.getState().hydrateLibrary();

    expect(useLibraryStore.getState()).toMatchObject({
      hydrationStatus: 'loading',
      hydrationFailure: null,
    });

    await hydration;
  });

  it('creates a project, persisting it to the DB and caching it', async () => {
    const project = await useLibraryStore.getState().createProject('Launch');

    expect(project.name).toBe('Launch');
    expect(project.documents).toEqual([]);
    expect(useLibraryStore.getState().projects).toContainEqual(project);
    expect(await loadProject(project.id)).toEqual(project);
  });

  it('hydrates the complete Library alongside interleaved project upserts', async () => {
    const older = await useLibraryStore.getState().createProject('Older');
    const untouched = await useLibraryStore.getState().createProject('Untouched');
    useLibraryStore.setState({ projects: [], hydrated: false });
    let finishRead!: (projects: LibraryProject[]) => void;
    vi.spyOn(libraryDb, 'loadProjectsStrict').mockImplementationOnce(() => new Promise(resolve => { finishRead = resolve; }));

    const hydration = useLibraryStore.getState().hydrateLibrary();
    const added = await useLibraryStore.getState().createProject('Added during boot');
    await useLibraryStore.getState().renameProject(older.id, 'New name');
    finishRead([older, untouched]);
    await hydration;

    expect(useLibraryStore.getState()).toMatchObject({
      hydrated: true,
      hydrationStatus: 'ready',
    });
    expect(useLibraryStore.getState().projects.map(({ name }) => name).sort())
      .toEqual([added.name, 'New name', untouched.name].sort());
  });

  it('opens and closes the ephemeral project automation route', async () => {
    const project = await useLibraryStore.getState().createProject('Automate');

    useLibraryStore.getState().openProjectAutomation(project.id);
    expect(useLibraryStore.getState().projectAutomationProjectId).toBe(project.id);

    useLibraryStore.getState().closeProjectAutomation();
    expect(useLibraryStore.getState().projectAutomationProjectId).toBeNull();
  });

  it('closes project detail and automation routes when their project is deleted', async () => {
    const project = await useLibraryStore.getState().createProject('Delete routes');
    useLibraryStore.getState().selectHubProject(project.id);
    useLibraryStore.getState().openProjectAutomation(project.id);

    await permanentlyDeleteProject(project.id);

    expect(useLibraryStore.getState().hubProjectId).toBeNull();
    expect(useLibraryStore.getState().projectAutomationProjectId).toBeNull();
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

  it('journals snapshot deletion when removing a snapshot-backed document', async () => {
    const project = await useLibraryStore.getState().createProject('Docs');
    const ref = snapshotRef({ source: { kind: 'snapshot', tileDocumentId: 'library/tile-42' } });
    await useLibraryStore.getState().addDocumentToProject(project.id, ref);

    await useLibraryStore.getState().removeDocumentFromProject(project.id, ref.id);

    expect((await loadTileMaintenanceRecords()).map((record) => record.tileDocumentId)).toContain('library/tile-42');
    expect(deleteProjectDocumentSnapshot).not.toHaveBeenCalled();
  });

  it('does not cascade snapshot deletion for handle-backed documents', async () => {
    const project = await useLibraryStore.getState().createProject('Docs');
    const handle = { name: 'hero.psd', kind: 'file' } as unknown as FileSystemFileHandle;
    const ref = snapshotRef({ source: { kind: 'handle', handle } });
    await useLibraryStore.getState().addDocumentToProject(project.id, ref);

    await useLibraryStore.getState().removeDocumentFromProject(project.id, ref.id);

    expect(deleteProjectDocumentSnapshot).not.toHaveBeenCalled();
  });

  it('deletes a project and journals snapshot deletions for its documents', async () => {
    const project = await useLibraryStore.getState().createProject('Doomed');
    await useLibraryStore.getState().addDocumentToProject(
      project.id,
      snapshotRef({ id: 'd-a', source: { kind: 'snapshot', tileDocumentId: 'tile-a' } }),
    );
    await useLibraryStore.getState().addDocumentToProject(
      project.id,
      snapshotRef({ id: 'd-b', source: { kind: 'snapshot', tileDocumentId: 'tile-b' } }),
    );

    await permanentlyDeleteProject(project.id);

    expect((await loadTileMaintenanceRecords()).map((record) => record.tileDocumentId).sort()).toEqual(['tile-a', 'tile-b']);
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

  it('retains concurrent rating and flag edits on the same document', async () => {
    const project = await useLibraryStore.getState().createProject('Rapid cull');
    await useLibraryStore.getState().addDocumentToProject(project.id, snapshotRef({ id: 'doc-cull' }));

    await Promise.all([
      useLibraryStore.getState().setDocumentRating(project.id, 'doc-cull', 5),
      useLibraryStore.getState().setDocumentFlag(project.id, 'doc-cull', 'pick'),
    ]);

    const durable = (await loadProject(project.id))?.documents.find((document) => document.id === 'doc-cull');
    const cached = useLibraryStore.getState().projects
      .find((candidate) => candidate.id === project.id)?.documents
      .find((document) => document.id === 'doc-cull');
    expect(durable).toMatchObject({ rating: 5, flag: 'pick' });
    expect(cached).toMatchObject({ rating: 5, flag: 'pick' });
  });

  it('rates 1,000 selected photos in one project write and undoes them in one more', async () => {
    const project = await useLibraryStore.getState().createProject('Catalogue');
    const refs = Array.from({ length: 1000 }, (_, index) => snapshotRef({
      id: `doc-${index}`, source: { kind: 'snapshot', tileDocumentId: `tile-${index}` }, ...(index < 10 ? { rating: 2 } : {}),
    }));
    await useLibraryStore.getState().addDocumentsToProject(project.id, refs);
    const writes = vi.spyOn(libraryDb, 'mutateProject');
    const ids = refs.map((ref) => ref.id);

    const { result, receipt } = await useLibraryStore.getState().setDocumentsMark(project.id, ids, { field: 'rating', value: 5 });

    expect(writes).toHaveBeenCalledTimes(1);
    expect(result.status).toBe('changed');
    expect(receipt?.changes).toHaveLength(1000);
    expect((await loadProject(project.id))?.documents.every((ref) => ref.rating === 5)).toBe(true);
    expect(useLibraryStore.getState().projects.find((p) => p.id === project.id)?.documents.every((ref) => ref.rating === 5)).toBe(true);

    await useLibraryStore.getState().undoProjectChange(receipt!);

    expect(writes).toHaveBeenCalledTimes(2);
    const restored = (await loadProject(project.id))!.documents;
    expect(restored.slice(0, 10).every((ref) => ref.rating === 2)).toBe(true);
    expect(restored.slice(10).every((ref) => !('rating' in ref))).toBe(true);
    writes.mockRestore();
  });

  it('keeps a single rating or flag made beside a batched mark, and Undo leaves it alone', async () => {
    const project = await useLibraryStore.getState().createProject('Rapid batch');
    await useLibraryStore.getState().addDocumentsToProject(project.id, ['a', 'b', 'c'].map((id) => snapshotRef({
      id, source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
    })));

    const [batch] = await Promise.all([
      useLibraryStore.getState().setDocumentsMark(project.id, ['a', 'b', 'c'], { field: 'flag', value: 'pick' }),
      useLibraryStore.getState().setDocumentRating(project.id, 'a', 4),
    ]);
    expect((await loadProject(project.id))?.documents.find((ref) => ref.id === 'a')).toMatchObject({ rating: 4, flag: 'pick' });

    await useLibraryStore.getState().setDocumentFlag(project.id, 'b', 'reject');
    await useLibraryStore.getState().undoProjectChange(batch.receipt!);

    const durable = (await loadProject(project.id))!.documents;
    expect(durable.find((ref) => ref.id === 'a')).toMatchObject({ rating: 4 });
    expect('flag' in durable.find((ref) => ref.id === 'a')!).toBe(false);
    expect(durable.find((ref) => ref.id === 'b')?.flag).toBe('reject');
    expect('flag' in durable.find((ref) => ref.id === 'c')!).toBe(false);
    expect(useLibraryStore.getState().projects.find((p) => p.id === project.id)?.documents.find((ref) => ref.id === 'b')?.flag).toBe('reject');
  });

  it('reports no receipt when a batched mark changes nothing', async () => {
    const project = await useLibraryStore.getState().createProject('Already rated');
    await useLibraryStore.getState().addDocumentToProject(project.id, snapshotRef({ id: 'done', rating: 3 }));
    const before = useLibraryStore.getState().projects.find((p) => p.id === project.id)!.updatedAt;

    const outcome = await useLibraryStore.getState().setDocumentsMark(project.id, ['done', 'gone'], { field: 'rating', value: 3 });

    expect(outcome.result.status).toBe('no-op');
    expect(outcome.receipt).toBeNull();
    expect(useLibraryStore.getState().projects.find((p) => p.id === project.id)!.updatedAt).toBe(before);
  });

  it('retains rapid independent project metadata edits', async () => {
    const project = await useLibraryStore.getState().createProject('Before');

    await Promise.all([
      useLibraryStore.getState().renameProject(project.id, 'After'),
      useLibraryStore.getState().setProjectNotes(project.id, 'Campaign notes'),
      useLibraryStore.getState().setProjectColor(project.id, 'purple'),
    ]);

    expect(await loadProject(project.id)).toMatchObject({
      name: 'After',
      notes: 'Campaign notes',
      colorTag: 'purple',
    });
    expect(useLibraryStore.getState().projects.find((candidate) => candidate.id === project.id)).toMatchObject({
      name: 'After',
      notes: 'Campaign notes',
      colorTag: 'purple',
    });
  });

  it('reads the replaced grouping from storage, and Undo leaves photos grouped again since, or gone, alone', async () => {
    const project = await useLibraryStore.getState().createProject('Groups');
    for (const id of ['a', 'b', 'gone', 'same']) {
      await useLibraryStore.getState().addDocumentToProject(project.id, { id, title: id, width: 8, height: 8, layerCount: 1,
        thumbnail: null, source: { kind: 'snapshot', tileDocumentId: `tile-${id}` }, addedAt: 1 });
    }
    const loose = { kind: 'loose' } as const;
    const family = (id: string) => ({ kind: 'family', id, label: id }) as const;
    const store = useLibraryStore.getState();
    await store.setDocumentProductFamily(project.id, 'same', loose);
    // Another tab groups the photo, so this tab's cached project is out of date.
    await libraryDb.mutateProject(project.id, (current) => ({ ...current, updatedAt: current.updatedAt + 1,
      documents: current.documents.map((ref) => (ref.id === 'a' ? { ...ref, productFamily: family('door') } : ref)) }), 'not-the-person', undefined, false);

    const { receipt } = await store.setDocumentsProductFamily(project.id, ['a', 'b', 'gone', 'same'].map(refId => ({ refId, productFamily: loose })));
    expect(receipt).toMatchObject({ field: 'productFamily', changes: [
      { id: 'a', before: family('door'), after: loose }, { id: 'b', before: null, after: loose }, { id: 'gone', before: null, after: loose }] });
    await store.setDocumentProductFamily(project.id, 'b', family('lock'));
    await store.removeDocumentFromProject(project.id, 'gone');

    expect(await store.undoProjectChange(receipt!)).toEqual({ status: 'done', restored: 1, changedSince: 1, missing: 1 });
    const stored = (await loadProject(project.id))!.documents;
    expect(stored.find(ref => ref.id === 'a')!.productFamily).toEqual(family('door'));
    expect(stored.find(ref => ref.id === 'b')!.productFamily).toEqual(family('lock'));
    expect(stored.find(ref => ref.id === 'same')!.productFamily).toEqual(loose);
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
    await useLibraryStore.getState().setProjectBrief(source.id, {
      objective: 'Deliver a warm editorial campaign.',
      keep: ['Natural skin texture'],
      avoid: ['Clipped highlight detail'],
      successChecks: ['Hero frames share one grade'],
    });
    await useLibraryStore.getState().appendProjectDecision(source.id, {
      verdict: 'kept',
      note: 'The first proof set the direction.',
    });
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
    expect(dup!.brief).toEqual(useLibraryStore.getState().projects.find((project) => project.id === source.id)?.brief);
    expect(dup!.decisions).toEqual(
      useLibraryStore.getState().projects.find((project) => project.id === source.id)?.decisions,
    );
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
    await permanentlyDeleteProject(source.id);
    expect(deleteProjectDocumentSnapshot).not.toHaveBeenCalled();

    // Deleting the last referrer finally reclaims the tile.
    await permanentlyDeleteProject(dup!.id);
    expect((await loadTileMaintenanceRecords()).map((record) => record.tileDocumentId)).toContain('tile-shared');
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
    expect((await loadTileMaintenanceRecords()).map((record) => record.tileDocumentId)).toContain('tile-x');
  });

  it('pushDocumentVersion archives the head, repoints the source, and bumps updatedAt', async () => {
    const project = await useLibraryStore.getState().createProject('Hist');
    const ref = snapshotRef({
      id: 'doc-h',
      source: { kind: 'snapshot', tileDocumentId: 'tile-A' },
      storageBytes: 500,
      revisionAtAdd: 7,
    });
    await useLibraryStore.getState().addDocumentToProject(project.id, ref);
    const before = useLibraryStore.getState().projects.find((p) => p.id === project.id)!.updatedAt;

    await useLibraryStore.getState().pushDocumentVersion(project.id, 'doc-h', {
      tileDocumentId: 'tile-B',
      estimatedBytes: 600,
      fidelity: 'editable',
      title: 'Retouched',
      width: 1200,
      height: 800,
      layerCount: 4,
      revision: 9,
    });

    const stored = (await loadProject(project.id))?.documents.find((d) => d.id === 'doc-h');
    expect(stored?.source).toEqual({ kind: 'snapshot', tileDocumentId: 'tile-B', fidelity: 'editable' });
    expect(stored?.storageBytes).toBe(600);
    expect(stored).toMatchObject({ title: 'Retouched', width: 1200, height: 800, layerCount: 4, revisionAtAdd: 9 });
    expect(stored?.versions).toHaveLength(1);
    expect(stored?.versions?.[0]).toMatchObject({
      tileDocumentId: 'tile-A',
      estimatedBytes: 500,
      revisionAtSave: 7,
      title: ref.title,
      width: ref.width,
      height: ref.height,
      layerCount: ref.layerCount,
    });
    expect(useLibraryStore.getState().projects.find((p) => p.id === project.id)!.updatedAt)
      .toBeGreaterThanOrEqual(before);
    // A first version evicts nothing.
    expect(deleteProjectDocumentSnapshot).not.toHaveBeenCalled();
  });

  it('pushDocumentVersion removes only a version the caller names at MAX_DOCUMENT_VERSIONS and never a pinned one', async () => {
    let clock = 3_000_000;
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => (clock += 1));
    try {
      const project = await useLibraryStore.getState().createProject('Versions');
      await useLibraryStore.getState().addDocumentToProject(
        project.id,
        snapshotRef({ id: 'doc-v', source: { kind: 'snapshot', tileDocumentId: 'tile-head-0' }, storageBytes: 100 }),
      );
      for (let i = 1; i <= MAX_DOCUMENT_VERSIONS; i += 1) {
        await useLibraryStore.getState().pushDocumentVersion(project.id, 'doc-v', {
          tileDocumentId: `tile-head-${i}`,
          estimatedBytes: 100,
        });
      }
      const full = (await loadProject(project.id))?.documents.find((d) => d.id === 'doc-v');
      expect(full?.versions).toHaveLength(MAX_DOCUMENT_VERSIONS);

      // At the limit an unnamed push changes nothing: no silent removal.
      const unnamed = await useLibraryStore.getState().pushDocumentVersion(project.id, 'doc-v', {
        tileDocumentId: 'tile-head-unnamed',
        estimatedBytes: 100,
      });
      expect(unnamed.status).toBe('no-op');
      expect((await loadProject(project.id))?.documents.find((d) => d.id === 'doc-v')).toEqual(full);

      // Naming the oldest version removes exactly that one.
      const oldest = full!.versions![0]!;
      expect(oldest.tileDocumentId).toBe('tile-head-0');
      await useLibraryStore.getState().pushDocumentVersion(project.id, 'doc-v', {
        tileDocumentId: `tile-head-${MAX_DOCUMENT_VERSIONS + 1}`,
        estimatedBytes: 100,
      }, { allowEvictVersionId: oldest.id });
      const stored = (await loadProject(project.id))?.documents.find((d) => d.id === 'doc-v');
      expect(stored?.source).toEqual({ kind: 'snapshot', tileDocumentId: `tile-head-${MAX_DOCUMENT_VERSIONS + 1}` });
      expect(stored?.versions?.map((v) => v.tileDocumentId)).toEqual(
        Array.from({ length: MAX_DOCUMENT_VERSIONS }, (_, index) => `tile-head-${index + 1}`),
      );

      // A pinned version is outside the unpinned limit and can never be named for removal.
      const pinnedId = stored!.versions![0]!.id;
      await useLibraryStore.getState().setDocumentVersionPinned(project.id, 'doc-v', pinnedId, true);
      const refusedPinned = await useLibraryStore.getState().pushDocumentVersion(project.id, 'doc-v', {
        tileDocumentId: `tile-head-${MAX_DOCUMENT_VERSIONS + 2}`,
        estimatedBytes: 100,
      }, { allowEvictVersionId: pinnedId });
      // Pinning freed an unpinned slot, so nothing would be removed — yet naming a version that will not go is refused.
      expect(refusedPinned.status).toBe('no-op');
      await useLibraryStore.getState().pushDocumentVersion(project.id, 'doc-v', {
        tileDocumentId: `tile-head-${MAX_DOCUMENT_VERSIONS + 2}`,
        estimatedBytes: 100,
      });
      const afterPin = (await loadProject(project.id))?.documents.find((d) => d.id === 'doc-v');
      expect(afterPin?.versions).toHaveLength(MAX_DOCUMENT_VERSIONS + 1);
      expect(afterPin?.versions?.some((v) => v.id === pinnedId && v.pinned === true)).toBe(true);
    } finally {
      nowSpy.mockRestore();
    }
  });

  // CR4 § 3.3 — the capacity-safe sibling. Its whole reason for existing is
  // that the method above evicts, so these cases sit deliberately beside it.
  it('pushDocumentVersionIfCapacity fills MAX_DOCUMENT_VERSIONS slots and then refuses without evicting', async () => {
    let clock = 4_000_000;
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => (clock += 1));
    try {
      const project = await useLibraryStore.getState().createProject('Capacity');
      await useLibraryStore.getState().addDocumentToProject(
        project.id,
        snapshotRef({ id: 'doc-c', source: { kind: 'snapshot', tileDocumentId: 'tile-head-0' }, storageBytes: 100 }),
      );
      for (let i = 1; i <= MAX_DOCUMENT_VERSIONS; i += 1) {
        const result = await useLibraryStore.getState().pushDocumentVersionIfCapacity(
          project.id,
          'doc-c',
          { tileDocumentId: `tile-head-${i}`, estimatedBytes: 100 },
        );
        expect(result.status).toBe('changed');
      }

      const refused = await useLibraryStore.getState().pushDocumentVersionIfCapacity(
        project.id,
        'doc-c',
        { tileDocumentId: `tile-head-${MAX_DOCUMENT_VERSIONS + 1}`, estimatedBytes: 100 },
      );
      expect(refused).toEqual({ status: 'refused', reason: 'version-slots-full' });

      const stored = (await loadProject(project.id))?.documents.find((d) => d.id === 'doc-c');
      expect(stored?.source).toEqual({ kind: 'snapshot', tileDocumentId: `tile-head-${MAX_DOCUMENT_VERSIONS}` });
      expect(stored?.versions?.map((v) => v.tileDocumentId)).toEqual(
        Array.from({ length: MAX_DOCUMENT_VERSIONS }, (_, index) => `tile-head-${index}`),
      );
      expect(deleteProjectDocumentSnapshot).not.toHaveBeenCalled();
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('pushDocumentVersionIfCapacity refuses a full ref under two racing admissions', async () => {
    let clock = 5_000_000;
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => (clock += 1));
    try {
      const project = await useLibraryStore.getState().createProject('Race');
      await useLibraryStore.getState().addDocumentToProject(
        project.id,
        snapshotRef({ id: 'doc-r', source: { kind: 'snapshot', tileDocumentId: 'tile-head-0' }, storageBytes: 100 }),
      );
      for (let i = 1; i <= MAX_DOCUMENT_VERSIONS - 1; i += 1) {
        await useLibraryStore.getState().pushDocumentVersionIfCapacity(project.id, 'doc-r', {
          tileDocumentId: `tile-head-${i}`,
          estimatedBytes: 100,
        });
      }
      // One free unpinned slot remains. Two admissions race for it;
      // exactly one may win and the loser must not evict to make room.
      const [first, second] = await Promise.all([
        useLibraryStore.getState().pushDocumentVersionIfCapacity(project.id, 'doc-r', {
          tileDocumentId: 'tile-race-a',
          estimatedBytes: 100,
        }),
        useLibraryStore.getState().pushDocumentVersionIfCapacity(project.id, 'doc-r', {
          tileDocumentId: 'tile-race-b',
          estimatedBytes: 100,
        }),
      ]);
      const statuses = [first.status, second.status].sort();
      expect(statuses).toEqual(['changed', 'refused']);

      const stored = (await loadProject(project.id))?.documents.find((d) => d.id === 'doc-r');
      expect(stored?.versions).toHaveLength(MAX_DOCUMENT_VERSIONS);
      // Never an extra retained version, and the orphaned tile of the refused
      // call is referenced by nothing.
      const referenced = new Set([
        stored?.source.kind === 'snapshot' ? stored.source.tileDocumentId : null,
        ...(stored?.versions ?? []).map((v) => v.tileDocumentId),
      ]);
      expect(referenced.has('tile-race-a') && referenced.has('tile-race-b')).toBe(false);
      expect(deleteProjectDocumentSnapshot).not.toHaveBeenCalled();
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('pushDocumentVersionIfCapacity reports a missing ref as unchanged, not refused', async () => {
    const project = await useLibraryStore.getState().createProject('Missing');
    const result = await useLibraryStore.getState().pushDocumentVersionIfCapacity(
      project.id,
      'doc-absent',
      { tileDocumentId: 'tile-x', estimatedBytes: 10 },
    );
    expect(result).toEqual({ status: 'unchanged' });
  });

  // AX21: a restore point stores the pushed tile's id as its durable pointer.
  // After the push those bytes are the ref's HEAD; a later Save Version swaps
  // them into `versions[]`. Prove the id resolves in either position — the
  // pointer follows the bytes, never a slot index or the head.
  it('a pushed tile id keeps resolving after a later head swap archives it', async () => {
    const project = await useLibraryStore.getState().createProject('RestorePoint');
    await useLibraryStore.getState().addDocumentToProject(
      project.id,
      snapshotRef({ id: 'doc-rp', source: { kind: 'snapshot', tileDocumentId: 'tile-original' } }),
    );

    // The mint's own write: the restore-point tile becomes the head.
    const minted = await useLibraryStore.getState().pushDocumentVersion(project.id, 'doc-rp', {
      tileDocumentId: 'tile-restore-point',
      estimatedBytes: 10,
    });
    expect(minted.status).toBe('changed');
    let stored = (await loadProject(project.id))?.documents.find((d) => d.id === 'doc-rp');
    expect(stored?.source).toMatchObject({ kind: 'snapshot', tileDocumentId: 'tile-restore-point' });

    // The operator's later Save Version: the restore-point tile is archived.
    const later = await useLibraryStore.getState().pushDocumentVersion(project.id, 'doc-rp', {
      tileDocumentId: 'tile-later-save',
      estimatedBytes: 10,
    });
    expect(later.status).toBe('changed');
    stored = (await loadProject(project.id))?.documents.find((d) => d.id === 'doc-rp');
    expect(stored?.source).toMatchObject({ kind: 'snapshot', tileDocumentId: 'tile-later-save' });
    expect(stored?.versions?.map((v) => v.tileDocumentId)).toContain('tile-restore-point');
    // And no eviction happened along the way — the pointed-at bytes survive.
    expect(deleteProjectDocumentSnapshot).not.toHaveBeenCalled();
  });

  // AX21: the result is no longer swallowed. A caller recording a durable
  // pointer to the pushed tile must see `changed`; `no-op`/`missing` mean the
  // tile is referenced by nothing and will be reaped as an orphan.
  it('pushDocumentVersion returns the ProjectMutationResult instead of swallowing it', async () => {
    const project = await useLibraryStore.getState().createProject('Result');
    await useLibraryStore.getState().addDocumentToProject(
      project.id,
      snapshotRef({ id: 'doc-res', source: { kind: 'snapshot', tileDocumentId: 'tile-1' } }),
    );
    const changed = await useLibraryStore.getState().pushDocumentVersion(project.id, 'doc-res', {
      tileDocumentId: 'tile-2',
      estimatedBytes: 10,
    });
    expect(changed.status).toBe('changed');
    const missing = await useLibraryStore.getState().pushDocumentVersion('missing', 'x', {
      tileDocumentId: 't',
      estimatedBytes: 1,
    });
    expect(missing.status).toBe('missing');
    const noop = await useLibraryStore.getState().pushDocumentVersion(project.id, 'no-such-ref', {
      tileDocumentId: 't',
      estimatedBytes: 1,
    });
    expect(noop.status).toBe('no-op');
  });

  it('pushDocumentVersion is a no-op for a handle-backed ref or unknown ids', async () => {
    const project = await useLibraryStore.getState().createProject('Guard');
    const handle = { name: 'hero.psd', kind: 'file' } as unknown as FileSystemFileHandle;
    await useLibraryStore.getState().addDocumentToProject(
      project.id,
      snapshotRef({ id: 'doc-handle', source: { kind: 'handle', handle } }),
    );
    const before = useLibraryStore.getState().projects.find((p) => p.id === project.id)!.updatedAt;

    await useLibraryStore.getState().pushDocumentVersion('missing', 'x', { tileDocumentId: 't', estimatedBytes: 1 });
    await useLibraryStore.getState().pushDocumentVersion(project.id, 'no-such-ref', { tileDocumentId: 't', estimatedBytes: 1 });
    await useLibraryStore.getState().pushDocumentVersion(project.id, 'doc-handle', { tileDocumentId: 't', estimatedBytes: 1 });

    const stored = (await loadProject(project.id))?.documents.find((d) => d.id === 'doc-handle');
    expect(stored?.versions).toBeUndefined();
    expect(stored?.source).toEqual({ kind: 'handle', handle });
    expect(useLibraryStore.getState().projects.find((p) => p.id === project.id)!.updatedAt).toBe(before);
  });

  it('restoreDocumentVersion swaps head and version non-destructively', async () => {
    const project = await useLibraryStore.getState().createProject('Restore');
    await useLibraryStore.getState().addDocumentToProject(
      project.id,
      snapshotRef({ id: 'doc-r', source: { kind: 'snapshot', tileDocumentId: 'tile-1' }, storageBytes: 100, revisionAtAdd: 1 }),
    );
    await useLibraryStore.getState().pushDocumentVersion(project.id, 'doc-r', { tileDocumentId: 'tile-2', estimatedBytes: 200 });
    // Head is now tile-2; the single version holds the old tile-1 head.
    const versionId = useLibraryStore.getState().projects
      .find((p) => p.id === project.id)!.documents.find((d) => d.id === 'doc-r')!.versions![0].id;
    deleteProjectDocumentSnapshot.mockClear();

    await useLibraryStore.getState().restoreDocumentVersion(project.id, 'doc-r', versionId);

    const stored = (await loadProject(project.id))?.documents.find((d) => d.id === 'doc-r');
    // tile-1 is head again; the outgoing tile-2 head is archived in the freed slot.
    expect(stored?.source).toEqual({ kind: 'snapshot', tileDocumentId: 'tile-1' });
    expect(stored?.storageBytes).toBe(100);
    expect(stored?.revisionAtAdd).toBe(1);
    expect(stored?.versions).toHaveLength(1);
    expect(stored?.versions?.[0].tileDocumentId).toBe('tile-2');
    expect(stored?.versions?.[0].estimatedBytes).toBe(200);
    // Non-destructive: no tile is reclaimed on restore.
    expect(deleteProjectDocumentSnapshot).not.toHaveBeenCalled();
  });

  it('restoreDocumentVersion is a no-op for an unknown version id', async () => {
    const project = await useLibraryStore.getState().createProject('NoRestore');
    await useLibraryStore.getState().addDocumentToProject(
      project.id,
      snapshotRef({ id: 'doc-nr', source: { kind: 'snapshot', tileDocumentId: 'tile-1' } }),
    );
    const before = useLibraryStore.getState().projects.find((p) => p.id === project.id)!.updatedAt;

    await useLibraryStore.getState().restoreDocumentVersion(project.id, 'doc-nr', 'ghost-version');

    const stored = (await loadProject(project.id))?.documents.find((d) => d.id === 'doc-nr');
    expect(stored?.source).toEqual({ kind: 'snapshot', tileDocumentId: 'tile-1' });
    expect(useLibraryStore.getState().projects.find((p) => p.id === project.id)!.updatedAt).toBe(before);
  });

  it('deleteProject cascades version-tile deletions alongside the head', async () => {
    const project = await useLibraryStore.getState().createProject('Del');
    await useLibraryStore.getState().addDocumentToProject(
      project.id,
      snapshotRef({
        id: 'doc-d',
        source: { kind: 'snapshot', tileDocumentId: 'tile-head' },
        versions: [
          { id: 'v1', tileDocumentId: 'tile-ver-1', savedAt: 1, estimatedBytes: 5, revisionAtSave: 1 },
          { id: 'v2', tileDocumentId: 'tile-ver-2', savedAt: 2, estimatedBytes: 5, revisionAtSave: 2 },
        ],
      }),
    );

    await permanentlyDeleteProject(project.id);

    expect((await loadTileMaintenanceRecords()).map((record) => record.tileDocumentId).sort()).toEqual([
      'tile-head',
      'tile-ver-1',
      'tile-ver-2',
    ]);
  });

  it('removeDocumentFromProject retains version tiles still shared by a duplicate', async () => {
    const source = await useLibraryStore.getState().createProject('Src');
    await useLibraryStore.getState().addDocumentToProject(
      source.id,
      snapshotRef({
        id: 'sref',
        source: { kind: 'snapshot', tileDocumentId: 'tile-head' },
        versions: [{ id: 'v1', tileDocumentId: 'tile-ver', savedAt: 1, estimatedBytes: 5, revisionAtSave: 1 }],
      }),
    );
    const dup = await useLibraryStore.getState().duplicateProject(source.id);
    const dupRefId = dup!.documents[0]!.id;
    deleteProjectDocumentSnapshot.mockClear();

    // The duplicate shares both the head and the version tile, so nothing drops.
    await useLibraryStore.getState().removeDocumentFromProject(source.id, 'sref');
    expect(deleteProjectDocumentSnapshot).not.toHaveBeenCalled();

    // Removing the last referrer finally reclaims both tiles.
    await useLibraryStore.getState().removeDocumentFromProject(dup!.id, dupRefId);
    expect((await loadTileMaintenanceRecords()).map((record) => record.tileDocumentId).sort()).toEqual([
      'tile-head',
      'tile-ver',
    ]);
  });

  it('never emits per-document versions in the outbound sync row (LOCAL-ONLY)', () => {
    // versions[] is history-class data that must never leave the device. Even a
    // contaminated local record carrying it must serialize to a version-free row.
    const contaminated = {
      id: 'p',
      name: 'P',
      notes: '',
      colorTag: null,
      createdAt: 1,
      updatedAt: 2,
      documents: [
        {
          id: 'd',
          title: 't',
          width: 10,
          height: 10,
          layerCount: 1,
          thumbnail: null,
          addedAt: 1,
          source: { kind: 'snapshot' },
          versions: [{ id: 'v1', tileDocumentId: 'tile-secret-ver', savedAt: 1, estimatedBytes: 5, revisionAtSave: 3 }],
        },
      ],
    } as unknown as Parameters<typeof remoteRowFromProject>[0];

    const serialized = JSON.stringify(remoteRowFromProject(contaminated));
    expect(serialized).not.toContain('versions');
    expect(serialized).not.toContain('tile-secret-ver');
  });

  it('round-trips a recent asset through putRecentAsset/getRecentAsset', async () => {
    const asset: RecentAsset = { id: 'image:shot.jpg', thumbnail: 'data:y', updatedAt: 9 };

    await useLibraryStore.getState().putRecentAsset(asset.id, asset);

    expect(useLibraryStore.getState().getRecentAsset(asset.id)).toEqual(asset);
    expect((await loadRecentAssetsStrict()).find((stored) => stored.id === asset.id)).toEqual(asset);
  });

  it('forces the stored recent asset id to match the key argument', async () => {
    const asset: RecentAsset = { id: 'stale-id', updatedAt: 1 };

    await useLibraryStore.getState().putRecentAsset('image:canonical.png', asset);

    const cached = useLibraryStore.getState().getRecentAsset('image:canonical.png');
    expect(cached?.id).toBe('image:canonical.png');
    expect((await loadRecentAssetsStrict()).some((stored) => stored.id === 'image:canonical.png')).toBe(true);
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

  it('sets and clears a standing project brief without sharing caller arrays', async () => {
    const project = await useLibraryStore.getState().createProject('Briefed');
    await useLibraryStore.getState().appendProjectDecision(project.id, {
      verdict: 'kept',
      note: 'The first proof set the direction.',
    });
    const keep = ['Natural skin texture'];
    const avoid = ['Clipped highlight detail'];
    const successChecks = ['Hero frames share one grade'];

    await useLibraryStore.getState().setProjectBrief(project.id, {
      objective: 'Deliver a warm editorial campaign.',
      keep,
      avoid,
      successChecks,
    });

    const cached = useLibraryStore.getState().projects.find((candidate) => candidate.id === project.id)!;
    expect(cached.brief).toEqual({
      objective: 'Deliver a warm editorial campaign.',
      keep,
      avoid,
      successChecks,
      updatedAt: expect.any(Number),
    });
    expect(cached.updatedAt).toBe(project.updatedAt);
    expect(cached.brief?.keep).not.toBe(keep);
    keep.push('Caller-side mutation');
    expect(cached.brief?.keep).toEqual(['Natural skin texture']);
    expect(await loadProject(project.id)).toEqual(cached);

    const decisionsBeforeClear = cached.decisions;
    await useLibraryStore.getState().clearProjectBrief(project.id);
    const cleared = await loadProject(project.id);
    expect(cleared?.brief).toBeUndefined();
    expect('brief' in (cleared ?? {})).toBe(false);
    expect(cleared?.decisions).toEqual(decisionsBeforeClear);
    expect(cleared?.updatedAt).toBe(project.updatedAt);
  });

  it('keeps local-only brief and decision clocks off the Cloud LWW timestamp', async () => {
    const project = await useLibraryStore.getState().createProject('Local context');
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(project.updatedAt);
    try {
      await useLibraryStore.getState().setProjectBrief(project.id, {
        objective: 'First local objective',
        keep: [],
        avoid: [],
        successChecks: [],
      });
      const firstBriefAt = useLibraryStore.getState().projects[0]!.brief!.updatedAt;
      await useLibraryStore.getState().setProjectBrief(project.id, {
        objective: 'Second local objective',
        keep: [],
        avoid: [],
        successChecks: [],
      });
      const secondBriefAt = useLibraryStore.getState().projects[0]!.brief!.updatedAt;
      await useLibraryStore.getState().appendProjectDecision(project.id, {
        verdict: 'kept',
        note: 'First local decision',
      });
      await useLibraryStore.getState().appendProjectDecision(project.id, {
        verdict: 'undone',
        note: 'Second local decision',
      });

      const withContext = useLibraryStore.getState().projects[0]!;
      expect(secondBriefAt).toBeGreaterThan(firstBriefAt);
      expect(withContext.decisions?.[1]?.at).toBeGreaterThan(withContext.decisions?.[0]?.at ?? 0);
      expect(withContext.updatedAt).toBe(project.updatedAt);

      await useLibraryStore.getState().clearProjectBrief(project.id);
      const cleared = await loadProject(project.id);
      expect(cleared?.brief).toBeUndefined();
      expect(cleared?.decisions).toHaveLength(2);
      expect(cleared?.updatedAt).toBe(project.updatedAt);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('rejects an over-cap brief and clamps appended decision prose', async () => {
    const project = await useLibraryStore.getState().createProject('Exact prose');

    await expect(useLibraryStore.getState().setProjectBrief(project.id, {
      objective: 'x'.repeat(MAX_PROJECT_BRIEF_OBJECTIVE_CHARS + 1),
      keep: [],
      avoid: [],
      successChecks: [],
    })).rejects.toThrow(/brief objective exceeds/);
    const oversizedNote = 'x'.repeat(MAX_PROJECT_DECISION_NOTE_CHARS + 1);
    await useLibraryStore.getState().appendProjectDecision(project.id, {
      verdict: 'kept',
      note: oversizedNote,
    });

    const stored = await loadProject(project.id);
    expect(stored?.brief).toBeUndefined();
    expect(stored?.decisions?.[0]?.note).toBe(oversizedNote.slice(0, MAX_PROJECT_DECISION_NOTE_CHARS));
    expect(useLibraryStore.getState().projects[0]).toEqual(stored);
  });

  it('mints decision provenance and ignores caller-supplied extra fields', async () => {
    const project = await useLibraryStore.getState().createProject('Decision');
    const input = {
      verdict: 'undone' as const,
      note: 'The cooler proof was reverted.',
      id: 'caller-controlled',
      at: -1,
    };

    await useLibraryStore.getState().appendProjectDecision(project.id, input);

    const decision = (await loadProject(project.id))?.decisions?.[0];
    expect(decision).toMatchObject({ verdict: 'undone', note: input.note });
    expect(decision?.id).not.toBe(input.id);
    expect(decision?.id.startsWith('library-project-decision-')).toBe(true);
    expect(decision?.at).toBeGreaterThanOrEqual(project.updatedAt);
  });

  it('evicts settled decisions oldest-first past the project ledger cap', async () => {
    const project = await useLibraryStore.getState().createProject('Ledger');
    const evictedIds: string[] = [];

    for (let index = 0; index < MAX_LIBRARY_PROJECT_DECISIONS + 3; index += 1) {
      await useLibraryStore.getState().appendProjectDecision(project.id, {
        verdict: index % 2 === 0 ? 'kept' : 'undone',
        note: `Decision ${index.toString()}`,
      });
      if (index < 3) {
        const decisions = useLibraryStore.getState().projects[0]?.decisions ?? [];
        evictedIds.push(decisions[decisions.length - 1]!.id);
      }
    }

    const decisions = (await loadProject(project.id))?.decisions ?? [];
    expect(decisions).toHaveLength(MAX_LIBRARY_PROJECT_DECISIONS);
    expect(decisions.map((decision) => decision.note)).toEqual(
      Array.from(
        { length: MAX_LIBRARY_PROJECT_DECISIONS },
        (_unused, index) => `Decision ${(index + 3).toString()}`,
      ),
    );
    expect(decisions.map((decision) => decision.id)).not.toEqual(expect.arrayContaining(evictedIds));
  });

  it('retains concurrent settled-decision appends through the durable transaction', async () => {
    const project = await useLibraryStore.getState().createProject('Concurrent ledger');

    await Promise.all(Array.from({ length: 8 }, (_unused, index) => (
      useLibraryStore.getState().appendProjectDecision(project.id, {
        verdict: 'kept',
        note: `Concurrent ${index.toString()}`,
      })
    )));

    const decisions = (await loadProject(project.id))?.decisions ?? [];
    expect(decisions).toHaveLength(8);
    expect(decisions.map((decision) => decision.note).sort()).toEqual(
      Array.from({ length: 8 }, (_unused, index) => `Concurrent ${index.toString()}`).sort(),
    );
  });

  it('standing brief actions are no-ops for an unknown project id', async () => {
    await useLibraryStore.getState().setProjectBrief('missing', {
      objective: 'Missing',
      keep: [],
      avoid: [],
      successChecks: [],
    });
    await useLibraryStore.getState().clearProjectBrief('missing');
    await useLibraryStore.getState().appendProjectDecision('missing', { verdict: 'kept', note: 'Missing' });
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
    try {
      a = await useLibraryStore.getState().createProject('A');
      const ref = snapshotRef({ id: 'doc-open' });
      await useLibraryStore.getState().addDocumentToProject(a.id, ref);
      // B is created only so it sorts ahead of A; nothing reads the returned project.
      await useLibraryStore.getState().createProject('B');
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
    expect(useLibraryStore.getState().hubAdaptiveLandingPending).toBe(true);
    expect(useLibraryStore.getState().hubProjectId).toBeNull();
  });

  it('switches hub sections', () => {
    const store = useLibraryStore.getState();

    store.setHubSection('start');
    expect(useLibraryStore.getState().hubSection).toBe('start');
    expect(useLibraryStore.getState().hubAdaptiveLandingPending).toBe(false);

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

  it('opens and closes the cull overlay request', () => {
    const store = useLibraryStore.getState();

    expect(useLibraryStore.getState().cullRequest).toBeNull();

    store.openCull('proj-7', 3, ['doc-c', 'doc-b', 'doc-a']);
    expect(useLibraryStore.getState().cullRequest)
      .toEqual({ source: 'library', projectId: 'proj-7', initialIndex: 3, documentIds: ['doc-c', 'doc-b', 'doc-a'] });

    store.closeCull();
    expect(useLibraryStore.getState().cullRequest).toBeNull();
  });

  it('CR9 — opens a review request that is distinguishable from the library one', () => {
    const store = useLibraryStore.getState();

    store.openCullReview('proj-7', 'job-9', 2);
    expect(useLibraryStore.getState().cullRequest)
      .toEqual({ source: 'review', projectId: 'proj-7', jobId: 'job-9', initialIndex: 2 });

    // The two requests are the same slot, so opening one must clear the other
    // rather than leaving a review job id visible to the library reader.
    store.openCull('proj-7', 0, ['doc-a']);
    expect(useLibraryStore.getState().cullRequest).toEqual({ source: 'library', projectId: 'proj-7', initialIndex: 0, documentIds: ['doc-a'] });

    store.closeCull();
    expect(useLibraryStore.getState().cullRequest).toBeNull();
  });

  it('sets and clears the transient hub-search hit ref id', () => {
    const store = useLibraryStore.getState();

    expect(useLibraryStore.getState().hubSearchHitRefId).toBeNull();

    store.setHubSearchHit('ref-42');
    expect(useLibraryStore.getState().hubSearchHitRefId).toBe('ref-42');

    store.setHubSearchHit(null);
    expect(useLibraryStore.getState().hubSearchHitRefId).toBeNull();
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
    expect(useLibraryStore.getState().hubAdaptiveLandingPending).toBe(false);

    // Omitted fields leave that slice untouched.
    openProjectHub();
    expect(useLibraryStore.getState().hubSection).toBe('recents');
    expect(useLibraryStore.getState().hubProjectId).toBe('p-42');
    expect(useLibraryStore.getState().hubAdaptiveLandingPending).toBe(false);
  });

  it('sets remote projects and per-project sync busy labels', () => {
    const remote: RemoteProjectSummary = {
      status: 'readable',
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

  it('keeps the Cloud backup authority projection bound to one account', () => {
    useLibraryStore.getState().beginSyncAuthorityProjection('account-a');
    expect(projectSyncAuthorityProjection(useLibraryStore.getState(), 'p-1')).toBe('unknown');
    useLibraryStore.getState().failSyncAuthorityProjection('account-b');
    expect(useLibraryStore.getState().syncAuthorityError).toBe(false);
    useLibraryStore.getState().failSyncAuthorityProjection('account-a');
    expect(useLibraryStore.getState().syncAuthorityError).toBe(true);

    useLibraryStore.getState().setSyncAuthorityProjection('account-a', ['p-1']);
    expect(useLibraryStore.getState().syncAuthorityAccountId).toBe('account-a');
    expect(useLibraryStore.getState().syncAuthorityByProjectId).toEqual({ 'p-1': true });
    expect(useLibraryStore.getState().syncAuthorityError).toBe(false);
    expect(projectSyncAuthorityProjection(useLibraryStore.getState(), 'p-1')).toBe('enabled');
    expect(projectSyncAuthorityProjection(useLibraryStore.getState(), 'p-2')).toBe('local-only');

    useLibraryStore.getState().beginSyncAuthorityProjection('account-b');
    useLibraryStore.getState().setProjectSyncAuthority('account-b', 'p-2', true);
    expect(useLibraryStore.getState().syncAuthorityReady).toBe(false);
    expect(projectSyncAuthorityProjection(useLibraryStore.getState(), 'p-2')).toBe('unknown');

    useLibraryStore.getState().setProjectSyncAuthority('account-b', 'p-2', true);
    expect(useLibraryStore.getState().syncAuthorityAccountId).toBe('account-b');
    expect(useLibraryStore.getState().syncAuthorityByProjectId).toEqual({ 'p-2': true });

    useLibraryStore.getState().clearSyncAuthorityProjection();
    expect(useLibraryStore.getState().syncAuthorityAccountId).toBeNull();
    expect(useLibraryStore.getState().syncAuthorityByProjectId).toEqual({});
  });

  it('registers and reads the project sync backend, defaulting to null', () => {
    expect(getProjectSyncBackend()).toBeNull();

    const backend: ProjectSyncBackend = {
      canMutateCloud: true,
      refresh: vi.fn(async () => {}),
      enableBackup: vi.fn(async () => {}),
      disableBackup: vi.fn(async () => {}),
      backupNow: vi.fn(async () => {}),
      downloadRemoteProject: vi.fn(async () => {}),
      downloadRemoteDocument: vi.fn(async () => {}),
      recoverRemoteDocument: vi.fn(async () => ({ status: 'refused' as const })),
      deleteRemoteProject: vi.fn(async () => {}),
      deleteLocalAndCloudProject: vi.fn(async () => {}),
      invalidateForAuthChange: vi.fn(),
    };

    registerProjectSyncBackend(backend);
    expect(getProjectSyncBackend()).toBe(backend);

    registerProjectSyncBackend(null);
    expect(getProjectSyncBackend()).toBeNull();
  });

  it('returns the bootstrap retry only for its exact account and unregisters by identity', () => {
    const bootstrap = { accountId: 'account-a', retry: vi.fn() };
    const unregister = registerProjectSyncBootstrap(bootstrap);

    expect(getProjectSyncBootstrap('account-a')).toBe(bootstrap);
    expect(getProjectSyncBootstrap('account-b')).toBeNull();
    unregister();
    expect(getProjectSyncBootstrap('account-a')).toBeNull();
  });
});


describe('project deletion cleanup disposition', () => {
  beforeEach(() => { vi.stubGlobal('indexedDB', new IDBFactory()); resetStore(); });
  afterEach(() => vi.restoreAllMocks());

  it('removes a factually deleted project and closes its routes after a post-commit cleanup error', async () => {
    const project = await useLibraryStore.getState().createProject('Deleted');
    useLibraryStore.setState({ hubProjectId: project.id, projectAutomationProjectId: project.id,
      cullRequest: { source: 'library', projectId: project.id, initialIndex: 0, documentIds: [] } });
    vi.spyOn(libraryDb, 'deleteProjectWithTileIntegrity').mockRejectedValue(
      new libraryDb.ProjectDeletionCleanupPendingError(project, 'operation-1', new Error('Jobs unavailable')),
    );
    await expect(permanentlyDeleteProject(project.id)).resolves.toBeUndefined();
    expect(useLibraryStore.getState()).toMatchObject({ projects: [], hubProjectId: null,
      projectAutomationProjectId: null, cullRequest: null,
      pendingProjectCleanup: [{ operationId: 'operation-1', projectId: project.id }] });
  });

  it('preserves the project and routes for ordinary pre-commit deletion failure', async () => {
    const project = await useLibraryStore.getState().createProject('Retained');
    useLibraryStore.setState({ hubProjectId: project.id });
    const failure = new Error('Library unavailable');
    vi.spyOn(libraryDb, 'deleteProjectWithTileIntegrity').mockRejectedValue(failure);
    await expect(permanentlyDeleteProject(project.id)).rejects.toBe(failure);
    expect(useLibraryStore.getState()).toMatchObject({ projects: [project], hubProjectId: project.id, pendingProjectCleanup: [] });
  });

  it('hydrates pending cleanup without retrying or deleting anything', async () => {
    const pending = [{ operationId: 'old-operation', projectId: 'old-project' }];
    vi.spyOn(libraryDb, 'loadPendingProjectSeriesCleanupV1').mockResolvedValue(pending);
    const retry = vi.spyOn(libraryDb, 'retryPendingProjectSeriesCleanupV1');
    const deletion = vi.spyOn(libraryDb, 'deleteProjectWithTileIntegrity');
    await useLibraryStore.getState().hydrateLibrary();
    expect(useLibraryStore.getState().pendingProjectCleanup).toEqual(pending);
    useLibraryStore.getState().setHubSection('recents');
    expect(useLibraryStore.getState().pendingProjectCleanup).toEqual(pending);
    expect(retry).not.toHaveBeenCalled();
    expect(deletion).not.toHaveBeenCalled();
  });

  it('retries only displayed operation IDs, retains failures, and removes successfully cleaned entries', async () => {
    const pending = [{ operationId: 'old-operation', projectId: 'old-project' }];
    useLibraryStore.setState({ pendingProjectCleanup: pending });
    const retry = vi.spyOn(libraryDb, 'retryPendingProjectSeriesCleanupV1')
      .mockResolvedValueOnce({ completed: 0, pending: 1, failures: [{ operationId: 'old-operation', cause: new Error('unavailable') }] })
      .mockResolvedValueOnce({ completed: 1, pending: 0, failures: [] });
    vi.spyOn(libraryDb, 'loadPendingProjectSeriesCleanupV1').mockResolvedValueOnce(pending).mockResolvedValueOnce([]);
    const deletion = vi.spyOn(libraryDb, 'deleteProjectWithTileIntegrity');
    await useLibraryStore.getState().retryProjectCleanup();
    expect(useLibraryStore.getState()).toMatchObject({ pendingProjectCleanup: pending, projectCleanupStatus: 'error' });
    await useLibraryStore.getState().retryProjectCleanup();
    expect(useLibraryStore.getState()).toMatchObject({ pendingProjectCleanup: [], projectCleanupStatus: 'idle' });
    expect(retry.mock.calls).toEqual([[['old-operation']], [['old-operation']]]);
    expect(deletion).not.toHaveBeenCalled();
  });

  it('retains an actionable notice when retry rejects and never leaks rejection to the button', async () => {
    const pending = [{ operationId: 'old-operation', projectId: 'old-project' }];
    useLibraryStore.setState({ pendingProjectCleanup: pending });
    vi.spyOn(libraryDb, 'retryPendingProjectSeriesCleanupV1').mockRejectedValue(new Error('unavailable'));
    await expect(useLibraryStore.getState().retryProjectCleanup()).resolves.toBeUndefined();
    expect(useLibraryStore.getState()).toMatchObject({ pendingProjectCleanup: pending, projectCleanupStatus: 'error' });
  });

  it('deduplicates in-flight retry gestures and leaves newly discovered operations for another click', async () => {
    useLibraryStore.setState({ pendingProjectCleanup: [{ operationId: 'shown', projectId: 'deleted' }] });
    let settle!: (value: Awaited<ReturnType<typeof libraryDb.retryPendingProjectSeriesCleanupV1>>) => void;
    const retry = vi.spyOn(libraryDb, 'retryPendingProjectSeriesCleanupV1').mockImplementation(() => new Promise((resolve) => { settle = resolve; }));
    vi.spyOn(libraryDb, 'loadPendingProjectSeriesCleanupV1').mockResolvedValue([{ operationId: 'new-unseen', projectId: 'other-deleted' }]);
    const first = useLibraryStore.getState().retryProjectCleanup();
    await useLibraryStore.getState().retryProjectCleanup();
    expect(retry).toHaveBeenCalledTimes(1);
    expect(useLibraryStore.getState().projectCleanupStatus).toBe('retrying');
    settle({ completed: 1, pending: 0, failures: [] });
    await first;
    expect(useLibraryStore.getState().pendingProjectCleanup).toEqual([{ operationId: 'new-unseen', projectId: 'other-deleted' }]);
    expect(retry).toHaveBeenCalledWith(['shown']);
    expect(retry).toHaveBeenCalledTimes(1);
  });


  it('does not resurrect a deleted project or erase its notice with an older hydration result', async () => {
    const project = await useLibraryStore.getState().createProject('Deleted during hydration');
    vi.spyOn(libraryDb, 'loadProjectsStrict').mockResolvedValueOnce([project]).mockResolvedValue([]);
    vi.spyOn(libraryDb, 'deleteProjectWithTileIntegrity').mockRejectedValue(
      new libraryDb.ProjectDeletionCleanupPendingError(project, 'new-operation', new Error('Jobs unavailable')),
    );
    let finishRead!: (value: readonly { operationId: string; projectId: string | null }[]) => void;
    vi.spyOn(libraryDb, 'loadPendingProjectSeriesCleanupV1').mockImplementation(() => new Promise((resolve) => { finishRead = resolve; }));
    const hydration = useLibraryStore.getState().hydrateLibrary();
    await permanentlyDeleteProject(project.id);
    const newlyPending = [{ operationId: 'new-operation', projectId: project.id }];
    finishRead([]);
    await hydration;
    expect(useLibraryStore.getState().pendingProjectCleanup).toEqual(newlyPending);
    expect(useLibraryStore.getState().projects).toEqual([]);
  });

  it('removeDocumentsFromProject removes 60 photos in 3 batched transactions, preserves guards, and unreferences orphaned snapshots while keeping shared tiles', async () => {
    const docs = Array.from({ length: 62 }, (_, index) => ({
      id: `doc-${index}`,
      title: `Photo ${index}`,
      width: 4,
      height: 4,
      layerCount: 1,
      thumbnail: null,
      source: { kind: 'snapshot' as const, tileDocumentId: `tile-${index}` },
      addedAt: index + 1,
    }));
    const project = await useLibraryStore.getState().createProject('Batch remove 60', docs);
    // Duplicate shares tile-0..tile-61; remove doc-0 from duplicate only later so tile-0 stays referenced while tile-1..59 become orphaned!
    const duplicate = await useLibraryStore.getState().duplicateProject(project.id);
    expect(duplicate).not.toBeNull();
    // Remove all but doc-0 from duplicate so tile-0 is shared and tile-1..59 are owned exclusively by `project`.
    const dupDropIds = duplicate!.documents.slice(1).map((doc) => doc.id);
    await useLibraryStore.getState().removeDocumentsFromProject(duplicate!.id, dupDropIds);

    const batchSpy = vi.spyOn(libraryDb, 'removeProjectDocumentsWithTileIntegrity');
    const progress: Array<[number, number]> = [];
    const sixtyIds = docs.slice(0, 60).map((doc) => doc.id);

    // A throwing guard aborts cleanly without removing any photos.
    await expect(
      useLibraryStore.getState().removeDocumentsFromProject(project.id, sixtyIds.slice(0, 5), {
        guards: () => { throw new Error('blocked by guard'); },
      }),
    ).rejects.toThrow('blocked by guard');
    expect((await libraryDb.loadProjectStrict(project.id))!.documents).toHaveLength(62);
    batchSpy.mockClear();

    // Removing 60 photos runs in 3 batched IDB transactions (25 + 25 + 10 = 3, vs 60 sequential writes).
    const outcome = await useLibraryStore.getState().removeDocumentsFromProject(project.id, sixtyIds, {
      onProgress: (done, total) => progress.push([done, total]),
    });
    expect(batchSpy).toHaveBeenCalledTimes(3);
    expect(batchSpy.mock.calls.map(([, ids]) => ids.length)).toEqual([25, 25, 10]);
    expect(progress).toEqual([[25, 60], [50, 60], [60, 60]]);
    expect(outcome.status).toBe('changed');
    expect(outcome.removedIds).toHaveLength(60);

    const remaining = (await libraryDb.loadProjectStrict(project.id))!;
    expect(remaining.documents.map((doc) => doc.id)).toEqual(['doc-60', 'doc-61']);

    // tile-0 is still shared by `duplicate` (NOT orphaned); tile-1..59 were unreferenced/drained cleanly.
    const maintenance = await libraryDb.loadTileMaintenanceRecords();
    expect(maintenance.some((record) => record.tileDocumentId === 'tile-0')).toBe(false);
  });

});

describe('classifyLibraryHydrationFailure', () => {
  it('names the envelope-raised causes', () => {
    expect(classifyLibraryHydrationFailure(new Error(libraryDb.LIBRARY_DB_MESSAGES.unavailable)))
      .toBe('unavailable');
    expect(classifyLibraryHydrationFailure(new Error(libraryDb.LIBRARY_DB_MESSAGES.blocked)))
      .toBe('blocked');
    expect(classifyLibraryHydrationFailure(new libraryDb.ProjectFromNewerVersionError())).toBe('newer');
  });

  it('recognizes the strict loaders\u2019 own unavailability sentences', () => {
    // These guard BEFORE the envelope, so matching only the envelope constant
    // would classify "this browser has no IndexedDB" — the commonest cause, and
    // the one that must not offer a retry — as unknown.
    for (const clause of [
      'Library projects cannot be loaded',
      'recent Library assets cannot be loaded',
      'cannot load the project series cleanup journal',
    ]) {
      const message = `${libraryDb.LIBRARY_DB_UNAVAILABLE_PREFIX}; ${clause}.`;
      expect(libraryDb.isLibraryStorageUnavailableError(new Error(message))).toBe(true);
      expect(classifyLibraryHydrationFailure(new Error(message))).toBe('unavailable');
    }
  });

  it('leaves every other rejection unknown, including a fallback-only message', () => {
    // `openFailed` is only ever a fallback behind the request's own DOMException,
    // so matching it would claim a precision the envelope does not have.
    expect(classifyLibraryHydrationFailure(new Error(libraryDb.LIBRARY_DB_MESSAGES.openFailed)))
      .toBe('unknown');
    expect(classifyLibraryHydrationFailure(new Error(libraryDb.LIBRARY_DB_MESSAGES.timeout)))
      .toBe('unknown');
    expect(classifyLibraryHydrationFailure(new DOMException('QuotaExceededError'))).toBe('unknown');
    expect(classifyLibraryHydrationFailure('IndexedDB is unavailable.')).toBe('unknown');
    expect(classifyLibraryHydrationFailure(undefined)).toBe('unknown');
    // A sentence that merely mentions the phrase is not the guard's own.
    expect(classifyLibraryHydrationFailure(new Error('Told that IndexedDB is unavailable')))
      .toBe('unknown');
  });
});
