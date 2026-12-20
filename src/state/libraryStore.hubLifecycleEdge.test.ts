import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  LIBRARY_PROJECT_BYTES_MESSAGE,
  LIBRARY_PROJECT_DOCUMENT_LIMIT_MESSAGE,
  MAX_LIBRARY_PROJECT_BYTES,
  MAX_LIBRARY_PROJECT_DOCUMENTS,
  loadProject,
  mutateProject,
} from '@/lib/library/libraryDb';
import {
  MAX_PROJECT_SNAPSHOT_AGGREGATE_BYTES,
  MAX_PROJECT_SNAPSHOT_RECORD_BYTES,
  projectSnapshotBudgetError,
} from '@/lib/library/projectDocuments';
import { readSavedHotFolder, saveHotFolder } from '@/lib/automation/project/hotFolder/hotFolder';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useLibraryStore } from './libraryStore';

const initialLibrary = useLibraryStore.getState();

function makeRef(id: string, overrides: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef {
  return {
    id,
    title: `Photo ${id}`,
    width: 1200,
    height: 800,
    layerCount: 1,
    thumbnail: null,
    addedAt: 1_000,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
    storageBytes: 1024,
    ...overrides,
  };
}

function createMemoryStorage(): Storage {
  const entries = new Map<string, string>();
  return {
    get length() { return entries.size; },
    clear: () => { entries.clear(); },
    getItem: (key: string) => entries.get(key) ?? null,
    key: (index: number) => [...entries.keys()][index] ?? null,
    removeItem: (key: string) => { entries.delete(key); },
    setItem: (key: string, value: string) => { entries.set(key, value); },
  };
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('localStorage', createMemoryStorage());
  useLibraryStore.setState({
    hydrated: true,
    hydrationStatus: 'ready',
    hydrationFailure: null,
    projects: [],
    lastDeletedProjectId: null,
    lastArchivedProjectId: null,
    hubProjectId: null,
    cullRequest: null,
    projectAutomationProjectId: null,
  });
});

afterEach(() => {
  useLibraryStore.setState(initialLibrary);
  vi.unstubAllGlobals();
});

describe('project lifecycle races and leftovers', () => {
  // Defect: src/state/libraryStore.ts:1091-1103 does not return null when project.archivedAt is already set,
  // so re-archiving overwrites archivedAt, sets lastArchivedProjectId, and wipes lastDeletedProjectId.
  it.fails('archiving a project already archived in another tab preserves archivedAt and keeps the active Delete Undo offer', async () => {
    const store = useLibraryStore.getState();
    const alreadyArchived = await store.createProject('Already archived');
    const deleted = await store.createProject('Deleted project');

    // Another tab archives the first project at timestamp 5; this tab's cache still sees it active.
    await mutateProject(alreadyArchived.id, (current) => ({ ...current, archivedAt: 5 }));
    await store.deleteProject(deleted.id);
    expect(useLibraryStore.getState().lastDeletedProjectId).toBe(deleted.id);

    // This tab attempts to archive the already-archived project from its stale view.
    await store.archiveProject(alreadyArchived.id, true);

    expect((await loadProject(alreadyArchived.id))?.archivedAt).toBe(5);
    expect(useLibraryStore.getState().lastArchivedProjectId).toBeNull();
    expect(useLibraryStore.getState().lastDeletedProjectId).toBe(deleted.id);
  });

  // Defect: src/state/libraryStore.ts:1091-1100 does not short-circuit when archiving=false on an already-active
  // project and unconditionally clears hubProjectId when state.hubProjectId === id.
  it.fails('unarchiving an already-active project is a no-op and leaves hubProjectId intact', async () => {
    const store = useLibraryStore.getState();
    const project = await store.createProject('Already active');
    useLibraryStore.setState({ hubProjectId: project.id });

    await store.archiveProject(project.id, false);
    expect(useLibraryStore.getState().hubProjectId).toBe(project.id);
  });

  // Defect: src/state/libraryStore.ts:1099-1103 clears hubProjectId when archiving but leaves cullRequest and
  // projectAutomationProjectId pointing at the archived project (unlike deleteProject at lines 1079-1081).
  it.fails('archiving a project closes Cull and Project Automation on that project', async () => {
    const store = useLibraryStore.getState();
    const project = await store.createProject('Open in cull');
    useLibraryStore.setState({
      hubProjectId: project.id,
      cullRequest: { source: 'library', projectId: project.id, initialIndex: 0, documentIds: [] },
      projectAutomationProjectId: project.id,
    });

    await store.archiveProject(project.id, true);
    expect(useLibraryStore.getState().hubProjectId).toBeNull();
    expect(useLibraryStore.getState().cullRequest).toBeNull();
    expect(useLibraryStore.getState().projectAutomationProjectId).toBeNull();
  });

  // Defect: src/lib/library/libraryDb.ts:1782-1793 never checks source.deletedAt !== undefined, so duplicating
  // a project that raced into Recently deleted resurrects a brand-new active copy.
  it.fails('duplicateProject refuses a project already moved to Recently deleted instead of resurrecting an active copy', async () => {
    const store = useLibraryStore.getState();
    const project = await store.createProject('Trashed right before duplicate');
    await store.addDocumentToProject(project.id, makeRef('doc-1'));
    await store.deleteProject(project.id);

    const copy = await store.duplicateProject(project.id);

    expect(copy).toBeNull();
    expect(useLibraryStore.getState().projects.filter((p) => p.deletedAt === undefined)).toHaveLength(0);
  });

  // Defect: src/state/libraryStore.ts:1122-1132 omits lastDeletedProjectId when permanently deleting id.
  it.fails('permanentlyDeleteProject clears lastDeletedProjectId for the destroyed project', async () => {
    const store = useLibraryStore.getState();
    const project = await store.createProject('Delete for good');
    await store.deleteProject(project.id);
    expect(useLibraryStore.getState().lastDeletedProjectId).toBe(project.id);

    const deletedAt = (await loadProject(project.id))!.deletedAt!;
    await store.permanentlyDeleteProject(project.id, deletedAt);

    expect(await loadProject(project.id)).toBeNull();
    expect(useLibraryStore.getState().lastDeletedProjectId).toBeNull();
  });

  // Defect: src/state/libraryStore.ts:682-691 (removeProjectDeviceLeftovers) omits gimpshop.hotFolder.v1:<id>.
  it.fails('permanentlyDeleteProject removes the saved watched-folder config key from localStorage', async () => {
    const store = useLibraryStore.getState();
    const project = await store.createProject('Watched project');
    saveHotFolder(localStorage, {
      grantId: '0123456789abcdef0123456789abcdef',
      grantName: 'Studio Drop',
      projectId: project.id,
      methodId: 'look-1',
      outputSubfolder: 'GIMPshop output',
    });
    expect(readSavedHotFolder(localStorage, project.id)).not.toBeNull();

    await store.deleteProject(project.id);
    const deletedAt = (await loadProject(project.id))!.deletedAt!;
    await store.permanentlyDeleteProject(project.id, deletedAt);

    expect(readSavedHotFolder(localStorage, project.id)).toBeNull();
  });
});

describe('project lifecycle edge cases (odd names, recently deleted expiry, storage limits)', () => {
  it('round-trips odd unicode, punctuation, combining marks and duplicate names across create, rename, duplicate, archive, delete and restore', async () => {
    const store = useLibraryStore.getState();
    const oddName = 'Café “2026” / [A+B] (v1) — 📸 e\u0301';
    const first = await store.createProject(oddName);
    const sameName = await store.createProject(oddName);
    expect(first.id).not.toBe(sameName.id);
    expect(first.name).toBe(oddName);
    expect(sameName.name).toBe(oddName);

    const renamed = await store.renameProject(first.id, '  [Renamed] $100 ^*?\\  ');
    expect(renamed.status).toBe('changed');
    expect((await loadProject(first.id))?.name).toBe('  [Renamed] $100 ^*?\\  ');

    const copy = await store.duplicateProject(first.id);
    expect(copy?.name).toBe('  [Renamed] $100 ^*?\\   copy');

    await store.archiveProject(first.id, true);
    await store.deleteProject(first.id);
    expect((await loadProject(first.id))?.archivedAt).toEqual(expect.any(Number));
    expect((await loadProject(first.id))?.deletedAt).toEqual(expect.any(Number));

    // Restoring a project that was archived before deletion returns it to Archived (keeps archivedAt).
    await store.restoreDeletedProject(first.id);
    const restored = await loadProject(first.id);
    expect(restored?.deletedAt).toBeUndefined();
    expect(restored?.archivedAt).toEqual(expect.any(Number));
  });

  it('keeps very old recently deleted projects across repeated hydrations and rejects stale delete confirmation after restore + second delete', async () => {
    const store = useLibraryStore.getState();
    const project = await store.createProject('Year-old trash');
    await store.addDocumentToProject(project.id, makeRef('p1'));
    await store.setProjectNotes(project.id, 'Important shoot notes');
    await store.setProjectColor(project.id, 'blue');

    const oneYearAgo = Date.now() - 365 * 86_400_000;
    await mutateProject(project.id, (current) => ({ ...current, deletedAt: oneYearAgo }));
    await store.hydrateLibrary();
    await store.hydrateLibrary();

    const stillInTrash = await loadProject(project.id);
    expect(stillInTrash?.deletedAt).toBe(oneYearAgo);
    expect(stillInTrash?.notes).toBe('Important shoot notes');
    expect(stillInTrash?.colorTag).toBe('blue');
    expect(stillInTrash?.documents).toHaveLength(1);

    // Restore then delete a second time -> older deletedAt must be rejected by permanentlyDeleteProject.
    await store.restoreDeletedProject(project.id);
    await store.deleteProject(project.id);
    const secondDeletedAt = (await loadProject(project.id))!.deletedAt!;
    expect(secondDeletedAt).toBeGreaterThan(oneYearAgo);
    await expect(store.permanentlyDeleteProject(project.id, oneYearAgo)).rejects.toThrow('Recently deleted');
    expect(await loadProject(project.id)).not.toBeNull();
  });

  it('enforces the exact 5,000-photo limit all-or-nothing while still allowing rename, archive, delete and photo removal at the cap', async () => {
    const store = useLibraryStore.getState();
    const initialRefs = Array.from({ length: MAX_LIBRARY_PROJECT_DOCUMENTS - 1 }, (_, i) => makeRef(`d-${i}`));
    const project = await store.createProject('At cap', initialRefs);
    expect((await loadProject(project.id))?.documents).toHaveLength(MAX_LIBRARY_PROJECT_DOCUMENTS - 1);

    // Adding 2 photos when only 1 slot remains fails all-or-nothing.
    await expect(store.addDocumentsToProject(project.id, [makeRef('overflow-a'), makeRef('overflow-b')]))
      .rejects.toThrow(LIBRARY_PROJECT_DOCUMENT_LIMIT_MESSAGE);
    expect((await loadProject(project.id))?.documents).toHaveLength(MAX_LIBRARY_PROJECT_DOCUMENTS - 1);

    // Adding the exact 5,000th photo succeeds.
    await store.addDocumentToProject(project.id, makeRef('exact-5000'));
    expect((await loadProject(project.id))?.documents).toHaveLength(MAX_LIBRARY_PROJECT_DOCUMENTS);

    // The 5,001st photo is refused.
    await expect(store.addDocumentToProject(project.id, makeRef('over-5001')))
      .rejects.toThrow(LIBRARY_PROJECT_DOCUMENT_LIMIT_MESSAGE);

    // Rename, archive, and removing a photo all still work at the exact 5,000 cap.
    const renamed = await store.renameProject(project.id, 'At cap renamed');
    expect(renamed.status).toBe('changed');
    await store.archiveProject(project.id, true);
    await store.archiveProject(project.id, false);
    const removed = await store.removeDocumentFromProject(project.id, 'exact-5000');
    expect(removed.status).toBe('changed');
    expect((await loadProject(project.id))?.documents).toHaveLength(MAX_LIBRARY_PROJECT_DOCUMENTS - 1);
  });

  it('rejects oversized project metadata beyond MAX_LIBRARY_PROJECT_BYTES without corrupting the stored row', async () => {
    const store = useLibraryStore.getState();
    const project = await store.createProject('Normal name');
    const hugeName = 'x'.repeat(MAX_LIBRARY_PROJECT_BYTES + 1024);

    await expect(store.renameProject(project.id, hugeName)).rejects.toThrow(LIBRARY_PROJECT_BYTES_MESSAGE);
    expect((await loadProject(project.id))?.name).toBe('Normal name');
  });

  it('checks snapshot budget boundaries for zero, exact record/aggregate caps, and invalid sizes', () => {
    expect(projectSnapshotBudgetError(0, 0)).toBeNull();
    expect(projectSnapshotBudgetError(MAX_PROJECT_SNAPSHOT_RECORD_BYTES, 0)).toBeNull();
    expect(projectSnapshotBudgetError(MAX_PROJECT_SNAPSHOT_RECORD_BYTES + 1, 0)).toContain('per-record');
    expect(projectSnapshotBudgetError(-1, 0)).toContain('per-record');
    expect(projectSnapshotBudgetError(Number.NaN, 0)).toContain('per-record');
    expect(projectSnapshotBudgetError(1, MAX_PROJECT_SNAPSHOT_AGGREGATE_BYTES)).toContain('aggregate');
    expect(projectSnapshotBudgetError(1, MAX_PROJECT_SNAPSHOT_AGGREGATE_BYTES - 1)).toBeNull();
  });
});
