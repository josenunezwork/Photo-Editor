import { IDBDatabase, IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { beforeEach, expect, it, vi, afterEach, describe } from 'vitest';
import {
  deleteProjectWithTileIntegrity,
  loadProject,
  loadTileMaintenanceRecords,
  mutateProject,
  readProjectIncarnationV1,
  LIBRARY_PROJECT_BYTES_MESSAGE,
  MAX_LIBRARY_PROJECT_BYTES,
} from '@/lib/library/libraryDb';
import { useLibraryStore } from './libraryStore';
import { readSavedHotFolder, saveHotFolder } from '@/lib/automation/project/hotFolder/hotFolderRun';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { resetKeepProjectsAskForTests } from '@/lib/library/storagePersistence';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import {
  inProjectTurn,
  newestProjectChange,
  projectChangeUndone,
  newestLibraryChange,
  recordedWrite,
  retireProjectChange,
  takeUndoLimitNotice,
} from './projectUndoStack';

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  useLibraryStore.setState({ projects: [], hubProjectId: null });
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
  await mutateProject(project.id, current => ({ ...current, deletedAt: Date.now() - 31 * 86400000 }), 'not-the-person');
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
  await mutateProject(project.id, current => ({ ...current, deletedAt: first + 1 }), 'not-the-person');
  await expect(store.permanentlyDeleteProject(project.id, first)).rejects.toThrow('Recently deleted');
  expect(await loadProject(project.id)).not.toBeNull();
});

it('drops a cached project that another tab already deleted for good', async () => {
  const store = useLibraryStore.getState();
  const project = await store.createProject('Gone elsewhere');
  // Another tab moves it to Recently deleted and then deletes it for good; this tab's cache never hears.
  await mutateProject(project.id, current => ({ ...current, deletedAt: 5 }), 'not-the-person');
  await deleteProjectWithTileIntegrity(project.id, Date.now(), undefined, true, 5);
  expect(useLibraryStore.getState().projects.map(item => item.id)).toContain(project.id);
  await store.deleteProject(project.id);
  expect(useLibraryStore.getState().projects.map(item => item.id)).not.toContain(project.id);
});
/** The project whose archive or delete the Library's Undo would take back now. */
const offered = (field: 'archivedAt' | 'deletedAt') => {
  const newest = newestLibraryChange();
  return newest?.field === field && newest.changes[0]?.after !== null ? newest.projectId : null;
};
it('shows a project another tab already moved to Recently deleted as deleted', async () => {
  const store = useLibraryStore.getState();
  const project = await store.createProject('Trashed elsewhere');
  await mutateProject(project.id, current => ({ ...current, deletedAt: 5 }), 'not-the-person');
  expect(useLibraryStore.getState().projects.find(item => item.id === project.id)?.deletedAt).toBeUndefined();
  await store.deleteProject(project.id);
  expect(useLibraryStore.getState().projects.find(item => item.id === project.id)?.deletedAt).toBe(5);
  // Nothing was deleted by this call, so it offers no Undo.
  expect(offered('deletedAt')).toBeNull();
});
it('records the archive for its Undo bar and clears it on Unarchive, delete and restore', async () => {
  const store = useLibraryStore.getState();
  const a = await store.createProject('A');
  const b = await store.createProject('B');
  await store.archiveProject(a.id, true);
  expect(offered('archivedAt')).toBe(a.id);
  await store.archiveProject(a.id, false);
  expect(offered('archivedAt')).toBeNull();

  // Only the most recent action offers Undo: delete replaces archive, archive replaces delete.
  await store.archiveProject(a.id, true);
  await store.deleteProject(b.id);
  expect(offered('archivedAt')).toBeNull();
  expect(offered('deletedAt')).toBe(b.id);
  await store.restoreDeletedProject(b.id);
  await store.archiveProject(b.id, true);
  expect(offered('archivedAt')).toBe(b.id);
  expect(offered('deletedAt')).toBeNull();

  // Deleting the archived project, or restoring it, puts another Undo first.
  await store.deleteProject(b.id);
  expect(offered('archivedAt')).toBeNull();
  // Restored, it is still archived: that archive is the next thing Undo takes back.
  await store.restoreDeletedProject(b.id);
  expect(offered('archivedAt')).toBe(b.id);

  // An archive that changed nothing (the project is in Recently deleted) offers no Undo.
  await store.deleteProject(b.id);
  await store.archiveProject(b.id, true);
  expect(offered('archivedAt')).toBeNull();
  expect(offered('deletedAt')).toBe(b.id);
  // Unarchiving a different project leaves this one's Undo alone.
  await store.restoreDeletedProject(b.id);
  await store.archiveProject(b.id, false);
  await store.archiveProject(b.id, true);
  await store.archiveProject(a.id, false);
  expect(offered('archivedAt')).toBe(b.id);
});

describe('libraryStore.hubLifecycleEdge', () => {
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
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  vi.stubGlobal('localStorage', createMemoryStorage());
  useLibraryStore.setState({
    hydrated: true,
    hydrationStatus: 'ready',
    hydrationFailure: null,
    projects: [],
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
  // Defect: src/state/libraryStore.ts:1124-1129 does not return null when project.archivedAt is already set,
  // so re-archiving overwrites archivedAt, and takes the place of the delete Undo.
  it('archiving a project already archived in another tab preserves archivedAt and keeps the active Delete Undo offer', async () => {
    const store = useLibraryStore.getState();
    const alreadyArchived = await store.createProject('Already archived');
    const deleted = await store.createProject('Deleted project');

    // Another tab archives the first project at timestamp 5; this tab's cache still sees it active.
    await mutateProject(alreadyArchived.id, (current) => ({ ...current, archivedAt: 5 }), 'not-the-person');
    await store.deleteProject(deleted.id);
    expect(offered('deletedAt')).toBe(deleted.id);

    // This tab attempts to archive the already-archived project from its stale view.
    await store.archiveProject(alreadyArchived.id, true);

    expect((await loadProject(alreadyArchived.id))?.archivedAt).toBe(5);
    expect(offered('archivedAt')).toBeNull();
    expect(offered('deletedAt')).toBe(deleted.id);
  });

  // Defect: src/state/libraryStore.ts:1124-1134 does not short-circuit when archiving=false on an already-active
  // project and unconditionally clears hubProjectId when state.hubProjectId === id.
  it('unarchiving an already-active project is a no-op and leaves hubProjectId intact', async () => {
    const store = useLibraryStore.getState();
    const project = await store.createProject('Already active');
    useLibraryStore.setState({ hubProjectId: project.id });

    await store.archiveProject(project.id, false);
    expect(useLibraryStore.getState().hubProjectId).toBe(project.id);
  });

  it('archiving a project another tab moved to Recently deleted still closes it when open here', async () => {
    const store = useLibraryStore.getState();
    const project = await store.createProject('Trashed elsewhere');
    useLibraryStore.setState({ hubProjectId: project.id });
    await mutateProject(project.id, (current) => ({ ...current, deletedAt: Date.now() }), 'not-the-person');

    await store.archiveProject(project.id, true);
    expect(useLibraryStore.getState().hubProjectId).toBeNull();
    expect((await loadProject(project.id))?.archivedAt).toBeUndefined();
  });

  // Defect: src/state/libraryStore.ts:1133-1137 clears hubProjectId when archiving but leaves cullRequest and
  // projectAutomationProjectId pointing at the archived project (unlike deleteProject at lines 1099-1101).
  it('archiving a project closes Cull and Project Automation on that project', async () => {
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

  // Defect: src/lib/library/libraryDb.ts:1782 never checks source.deletedAt !== undefined, so duplicating
  // a project that raced into Recently deleted resurrects a brand-new active copy.
  it('duplicateProject refuses a project already moved to Recently deleted instead of resurrecting an active copy', async () => {
    const store = useLibraryStore.getState();
    const project = await store.createProject('Trashed right before duplicate');
    await store.addDocumentToProject(project.id, makeRef('doc-1'));
    await store.deleteProject(project.id);

    const copy = await store.duplicateProject(project.id);

    expect(copy).toBeNull();
    expect(useLibraryStore.getState().projects.filter((p) => p.deletedAt === undefined)).toHaveLength(0);
  });

  it('permanentlyDeleteProject removes the saved watched-folder config key from localStorage', async () => {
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

describe('project lifecycle edge cases (odd names and metadata byte cap)', () => {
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

  it('rejects oversized project metadata beyond MAX_LIBRARY_PROJECT_BYTES without corrupting the stored row', async () => {
    const store = useLibraryStore.getState();
    const project = await store.createProject('Normal name');
    const hugeName = 'x'.repeat(MAX_LIBRARY_PROJECT_BYTES + 1024);

    await expect(store.renameProject(project.id, hugeName)).rejects.toThrow(LIBRARY_PROJECT_BYTES_MESSAGE);
    expect((await loadProject(project.id))?.name).toBe('Normal name');
  });
});
});

describe('libraryStore.keepProjects', () => {
const persist = vi.fn<() => Promise<boolean>>();
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const photo = (id: string): LibraryDocumentRef => ({ id, title: id, thumbnail: null, width: 1, height: 1, layerCount: 1,
  revisionAtAdd: 0, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `tile-${id}` } });

beforeEach(() => {
  resetKeepProjectsAskForTests();
  persist.mockReset().mockResolvedValue(true);
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('navigator', { userAgent: 'AppleWebKit/537.36', userActivation: { hasBeenActive: true },
    storage: { persisted: async () => false, persist } });
  useLibraryStore.setState({ projects: [], hydrated: false, hydrationStatus: 'loading' });
});

afterEach(() => { vi.unstubAllGlobals(); });

it('asks once, after the first project is stored', async () => {
  await useLibraryStore.getState().createProject('First');
  await useLibraryStore.getState().createProject('Second');
  await settle();
  expect(persist).toHaveBeenCalledTimes(1);
});

it('asks when a photo is added to a project made on an earlier visit, not when the Library is read', async () => {
  const project = await useLibraryStore.getState().createProject('Earlier');
  await settle();
  resetKeepProjectsAskForTests();
  persist.mockClear();
  await useLibraryStore.getState().hydrateLibrary();
  await settle();
  expect(persist).not.toHaveBeenCalled();

  await useLibraryStore.getState().addDocumentToProject(project.id, photo('one'));
  await useLibraryStore.getState().addDocumentsToProject(project.id, [photo('two')]);
  await settle();
  expect(persist).toHaveBeenCalledTimes(1);
  expect(useLibraryStore.getState().projects[0]?.documents.map((item) => item.id)).toEqual(['one', 'two']);
});

it('stores the project whether the browser never answers, refuses or fails', async () => {
  const answers = [() => new Promise<boolean>(() => undefined), async () => false, async () => { throw new Error('broken'); }];
  for (const [index, answer] of answers.entries()) {
    resetKeepProjectsAskForTests();
    persist.mockImplementation(answer);
    await expect(useLibraryStore.getState().createProject(`Project ${index.toString()}`)).resolves.toMatchObject({ documents: [] });
    await settle();
  }
  expect(persist).toHaveBeenCalledTimes(3);
  expect(useLibraryStore.getState().projects).toHaveLength(3);
});
});

describe('projectUndoStack', () => {
  afterEach(() => { vi.useRealTimers(); });

  const change = (projectId: string, photos = 1, createdAt = 1): ProjectChange => ({ projectId, createdAt, field: 'rating',
    changes: Array.from({ length: photos }, (_, index) => ({ id: `p${index}`, before: null, after: 1 })) });
  const record = async (...args: Parameters<typeof change>) =>
    (await recordedWrite(args[0], async () => null, () => change(...args))).change!;
  const recordMany = async (count: number, ...args: Parameters<typeof change>) => {
    const made: ProjectChange[] = [];
    for (let index = 0; index < count; index += 1) made.push(await record(...args));
    return made;
  };
  /** What Undo can still take back, newest first; it empties the project's order. */
  const takeAll = (projectId: string, createdAt = 1) => {
    const taken: ProjectChange[] = [];
    for (let next = newestProjectChange(projectId, createdAt); next; next = newestProjectChange(projectId, createdAt)) {
      taken.push(next);
      retireProjectChange(next);
    }
    return taken;
  };

  it('keeps the newest 100 changes of a project, whatever other projects hold, and says once that older ones are gone', async () => {
    const other = await record('cap-other');
    const all = await recordMany(101, 'cap');
    expect(takeAll('cap')).toEqual(all.slice(1).reverse());
    expect(projectChangeUndone(all[0]!)).toBe(false);
    expect(projectChangeUndone(all[1]!)).toBe(true);
    expect(takeUndoLimitNotice('cap', 2)).toBe(false);
    expect(takeUndoLimitNotice('cap', 1)).toBe(true);
    expect(takeUndoLimitNotice('cap', 1)).toBe(false);
    expect(takeAll('cap-other')).toEqual([other]);
    expect(takeUndoLimitNotice('cap-other', 1)).toBe(false);
  });

  it('makes the changed project give up its own oldest changes first once 100,000 photo values are held', async () => {
    const other = await record('memory-other', 5_000);
    const large = await recordMany(20, 'memory', 5_000);
    expect(newestProjectChange('memory-other', 1)).toBe(other);
    const huge = await record('memory', 99_000);
    expect(newestProjectChange('memory-other', 1)).toBeNull();
    expect(takeUndoLimitNotice('memory-other', 1)).toBe(true);
    expect(takeAll('memory')).toEqual([huge]);
    expect(large.some(projectChangeUndone)).toBe(false);
  });

  it('never drops the change just made, however large', async () => {
    await record('huge');
    const huge = await record('huge', 150_000);
    expect(takeAll('huge')).toEqual([huge]);
  });

  it('never offers a change to a project that replaced another under the same id, and drops the old ones on the next write', async () => {
    await record('replaced');
    expect(newestProjectChange('replaced', 2)).toBeNull();
    const second = await record('replaced', 1, 2);
    expect(newestProjectChange('replaced', 2)).toBe(second);
    expect(newestProjectChange('replaced', 1)).toBeNull();
    expect(takeUndoLimitNotice('replaced', 1)).toBe(false);
    takeAll('replaced', 2);
  });

  it('starts an undo only after every write asked for before it is in the order, and before every write asked for after it', async () => {
    let land!: () => void;
    const first = recordedWrite('turns', () => new Promise<void>(resolve => { land = resolve; }), () => change('turns'));
    const second = record('turns');
    let seen: ProjectChange | null = null;
    const undo = inProjectTurn('turns', async () => { seen = newestProjectChange('turns', 1); });
    const later = record('turns');
    const elsewhere = await record('turns-other');
    expect(seen).toBeNull();
    land();
    await undo;
    expect(seen).toBe(await second);
    expect(takeAll('turns')).toEqual([await later, await second, (await first).change]);
    expect(takeAll('turns-other')).toEqual([elsewhere]);
  });

  it('keeps a write asked for late behind the ones still waiting', async () => {
    let landFirst!: () => void, landThird!: () => void;
    const started: string[] = [];
    const turn = (name: string, done?: Promise<void>) => inProjectTurn('queue', async () => { started.push(name); await done; });
    const first = turn('first', new Promise(resolve => { landFirst = resolve; }));
    const second = turn('second');
    const third = turn('third', new Promise(resolve => { landThird = resolve; }));
    landFirst();
    await first;
    await second;
    const fourth = turn('fourth');
    await Promise.resolve();
    expect(started).toEqual(['first', 'second', 'third']);
    landThird();
    await third;
    await fourth;
    expect(started).toEqual(['first', 'second', 'third', 'fourth']);
  });

  it('goes on at once after a write that failed, and after five seconds past one that never settles', async () => {
    vi.useFakeTimers();
    const failed = recordedWrite('stuck', async () => { throw new Error('storage unavailable'); }, () => change('stuck'));
    await expect(failed).rejects.toThrow('storage unavailable');
    expect(newestProjectChange('stuck', 1)).toBeNull();
    let land!: () => void;
    const stuck = recordedWrite('stuck', () => new Promise<void>(resolve => { land = resolve; }), () => change('stuck'));
    const undo = vi.fn(async () => undefined);
    const waiting = inProjectTurn('stuck', undo);
    await vi.advanceTimersByTimeAsync(4_900);
    expect(undo).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    await waiting;
    expect(undo).toHaveBeenCalledOnce();
    await inProjectTurn('stuck', undo);
    expect(undo).toHaveBeenCalledTimes(2);
    land();
    const late = (await stuck).change!;
    expect(newestProjectChange('stuck', 1)).toBe(late);
    takeAll('stuck');
  });
});

it('a full store gives up the grid previews before it refuses a delete', async () => {
  const project = await useLibraryStore.getState().createProject('No room');
  const previews = await import('@/lib/library/projectGridDerivativeStore');
  const transaction = IDBDatabase.prototype.transaction;
  // The browser refuses every project write until the previews are gone.
  let held = 1;
  const clear = vi.spyOn(previews, 'clearGridDerivatives').mockImplementation(async () => { const freed = held; held = 0; return freed; });
  const full = vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (this: IDBDatabase, ...args) {
    if (held > 0 && args[1] === 'readwrite') throw new DOMException('', 'QuotaExceededError');
    return transaction.apply(this, args);
  });
  try {
    await useLibraryStore.getState().deleteProject(project.id);
    const { deletedAt } = (await loadProject(project.id))!;
    expect(deletedAt).toEqual(expect.any(Number));
    held = 1;
    await useLibraryStore.getState().permanentlyDeleteProject(project.id, deletedAt);
    expect(await loadProject(project.id)).toBeNull();
    expect(clear).toHaveBeenCalledTimes(2);
  } finally { full.mockRestore(); clear.mockRestore(); }
});
