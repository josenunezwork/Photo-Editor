import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { loadProject, saveProject } from '@/lib/library/libraryDb';
import { loadProjectDocumentSnapshot, saveProjectDocumentSnapshotAtIdV1 } from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { saveStorageFullPolicy, type NotificationAction, type NotificationPolicy } from '@/lib/platform/notifications';
import { OPEN_PROJECTS_FOR_STORAGE, STORAGE_FULL_OPERATION, StorageFullError } from '@/lib/platform/storageFullCopy';
import { useSizeNews } from '@/lib/shell/anotherSizeState';
import { beginCloseAll, endCloseAll } from '@/lib/shell/saveAllPort';
import { createBlankDocument, createDocument, type Document } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { projectOfSizes } from '@/ui/canvas/another-size-lazy/projectOfSizes';
import { capturePhotoAtSave } from '@/ui/canvas/hooks/photoAtSave';

import { clearProjectDocumentLinks, getProjectDocumentLink, projectDocumentLink, rememberProjectDocumentLink } from './projectDocumentLinkage';
import { documentTabHasUnsavedWork, recordDocumentWriting } from './projectCollectionSaveState';
import { resolveProjectCollectionSaveStatus } from './projectCollectionSaveStatus';
import { useProjectDocumentLinkStore } from './projectDocumentLinkState';
import { PROJECT_LINKED_COPY as COPY } from './projectLinkedCopy';
import { saveCurrentDocument as saveOpenDocument } from './saveLinkedProjectDocument';
import { photoWhileOpen } from './savePhotoWhileOpen';

const saveCurrentDocument = (ports: Omit<Parameters<typeof saveOpenDocument>[0], 'capturePhotoAtSave'>) =>
  saveOpenDocument({ ...ports, capturePhotoAtSave: taken => photoWhileOpen(taken, ports) });

function setupActiveStandaloneDocument(name: string) {
  const layer = createRasterLayer({ name: 'Background', width: 2, height: 2 });
  const doc = createDocument({ name, width: 2, height: 2, layers: [layer] });
  useEditorStore.setState({
    document: doc,
    dirty: true,
    hubOpen: false,
    effectDraft: null,
    opacityDraft: null,
  });
  useDocumentTabsStore.setState({
    tabs: [{
      id: 'tab-standalone',
      title: name.trim() || 'Untitled',
      kind: 'document',
      dirty: true,
      memoryBytes: 0,
      session: { ...useEditorStore.getState().captureDocumentSession()!, dirty: true },
    }],
    activeTabId: 'tab-standalone',
    transitioning: false,
    automationLease: null,
    automationIsolation: null,
  });
  return doc;
}

describe('saveLinkedProjectDocument storage failure and concurrency edge cases', () => {
  let initialEditor: ReturnType<typeof useEditorStore.getState>;
  let initialTabs: ReturnType<typeof useDocumentTabsStore.getState>;
  let initialLibrary: ReturnType<typeof useLibraryStore.getState>;

  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    initialEditor = useEditorStore.getState();
    initialTabs = useDocumentTabsStore.getState();
    initialLibrary = useLibraryStore.getState();
    clearProjectDocumentLinks();
  });

  afterEach(() => {
    clearProjectDocumentLinks();
    useEditorStore.setState(initialEditor, true);
    useDocumentTabsStore.setState(initialTabs, true);
    useLibraryStore.setState(initialLibrary, true);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  // DEFECT D8a: In saveStandaloneProjectDocument (saveLinkedProjectDocument.ts:90-107), when
  // createProject() -> saveProject() throws a raw IndexedDB DOMException('QuotaExceededError'),
  // unlike saveProjectEdit.ts:106 it is NOT converted via storageFullErrorFor(...). Because
  // projectLinkedFailureMessage only checks `error instanceof StorageFullError`, the user is
  // shown the generic "Could not confirm the save" toast instead of the actionable "Storage is
  // full" message guiding them to free space.
  it('surfaces an actionable Storage is full message when createProject hits QuotaExceededError', async () => {
    const doc = setupActiveStandaloneDocument('Hero Shot');
    const showToast = vi.fn();

    const createProject = vi.fn(async () => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    });
    useLibraryStore.setState({ projects: [], createProject });

    const actions = {
      snapshotComposite: vi.fn(async () => ({
        dataUrl: 'data:image/png;base64,AA==',
        blob: new Blob(),
        width: 2,
        height: 2,
        sourceWidth: 2,
        sourceHeight: 2,
      })),
      captureLibrarySnapshot: vi.fn(async () => saveProjectDocumentSnapshotAtIdV1({
        document: doc,
        fidelity: 'editable',
        composite: { width: 2, height: 2, data: new Uint8Array(16).fill(128) },
        readLayerPixels: () => ({ width: 2, height: 2, data: new Uint8Array(16).fill(128) }),
        readMaskPixels: () => null,
      }, 'library-doc-quota-test')),
      showToast,
      saveProject: vi.fn(async () => true),
    };

    const ok = await saveCurrentDocument(actions);
    expect(createProject).toHaveBeenCalledTimes(1);
    expect(ok).toBe(false);
    expect(showToast).toHaveBeenCalledTimes(1);
    const [message, tone] = showToast.mock.calls[0] as [string, string];
    expect(tone).toBe('error');
    expect(message).toContain('Storage is full, so this photo was not saved. Your photo is unchanged.');
    const [, , action, , policy] = showToast.mock.calls[0] as unknown as [string, string, NotificationAction, undefined, NotificationPolicy];
    expect(policy).toMatchObject(saveStorageFullPolicy(doc.id));
    expect([action.label, action.second?.label]).toEqual([OPEN_PROJECTS_FOR_STORAGE, COPY.saveProjectAs]);
    action.second?.run();
    expect(useProjectDocumentLinkStore.getState().fileCopyRequest).toBe(doc);
  });

  // DEFECT D8b: In saveStandaloneProjectDocument (saveLinkedProjectDocument.ts:103), the finally
  // block runs `if (!committed) await discardFreshProjectDocumentSnapshotV1(saved)` without
  // catching cleanup errors when the primary failure is already a StorageFullError / quota error
  // (unlike saveProjectEdit.ts:110). If storage is broken/unavailable during cleanup, the cleanup
  // error replaces the StorageFullError and hides the storage-full message from the user.
  it('preserves the original StorageFullError message even if discarding the fresh snapshot also fails', async () => {
    const doc = setupActiveStandaloneDocument('Hero Shot 2');
    const showToast = vi.fn();
    const quotaError = new StorageFullError(STORAGE_FULL_OPERATION.savePhoto, 65_536);

    const createProject = vi.fn(async () => {
      // Simulate IndexedDB becoming unavailable right as storage fills up so cleanup also throws.
      vi.stubGlobal('indexedDB', {
        open: () => {
          throw new Error('backing store unavailable');
        },
      });
      throw quotaError;
    });
    useLibraryStore.setState({ projects: [], createProject });

    const actions = {
      snapshotComposite: vi.fn(async () => ({
        dataUrl: 'data:image/png;base64,AA==',
        blob: new Blob(),
        width: 2,
        height: 2,
        sourceWidth: 2,
        sourceHeight: 2,
      })),
      captureLibrarySnapshot: vi.fn(async () => saveProjectDocumentSnapshotAtIdV1({
        document: doc,
        fidelity: 'editable',
        composite: { width: 2, height: 2, data: new Uint8Array(16).fill(128) },
        readLayerPixels: () => ({ width: 2, height: 2, data: new Uint8Array(16).fill(128) }),
        readMaskPixels: () => null,
      }, 'library-doc-quota-cleanup-test')),
      showToast,
      saveProject: vi.fn(async () => true),
    };

    const ok = await saveCurrentDocument(actions);
    expect(createProject).toHaveBeenCalledTimes(1);
    expect(ok).toBe(false);
    expect(showToast).toHaveBeenCalledWith(quotaError.message, 'error', expect.objectContaining({ label: OPEN_PROJECTS_FOR_STORAGE }), undefined, expect.objectContaining(saveStorageFullPolicy(doc.id)));
  });

  it('makes one project when Save is pressed again before the first save has ended', async () => {
    const doc = setupActiveStandaloneDocument('  "Odd / Name" 🎨  ');
    const showToast = vi.fn();
    let releaseSnapshot = null as (() => void) | null;
    const snapshotGate = new Promise<void>((resolve) => { releaseSnapshot = resolve; });
    let snapshotStarted = null as (() => void) | null;
    const started = new Promise<void>((resolve) => { snapshotStarted = resolve; });

    const actions = {
      snapshotComposite: vi.fn(async () => {
        snapshotStarted?.();
        await snapshotGate;
        return {
          dataUrl: 'data:image/png;base64,AA==',
          blob: new Blob(),
          width: 2,
          height: 2,
          sourceWidth: 2,
          sourceHeight: 2,
        };
      }),
      captureLibrarySnapshot: vi.fn(async () => {
        const document = useEditorStore.getState().document!;
        return saveProjectDocumentSnapshotAtIdV1({
          document,
          fidelity: 'editable',
          composite: { width: 2, height: 2, data: new Uint8Array(16).fill(99) },
          readLayerPixels: () => ({ width: 2, height: 2, data: new Uint8Array(16).fill(99) }),
          readMaskPixels: () => null,
        }, `library-doc-${document.id}`);
      }),
      showToast,
      saveProject: vi.fn(async () => true),
    };

    const first = saveCurrentDocument(actions);
    await started;
    // The status bar has something to say while the first save runs, though no project exists yet.
    expect(resolveProjectCollectionSaveStatus(doc, [])).toEqual({ state: 'saving', projectName: doc.name.trim() });

    const second = saveCurrentDocument(actions);
    releaseSnapshot?.();
    await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
    expect(useLibraryStore.getState().projects).toHaveLength(1);
    expect(getProjectDocumentLink(doc.id)).toBeDefined();
    expect(resolveProjectCollectionSaveStatus(doc, useLibraryStore.getState().projects)?.state).toBe('saved');

    // A square made from it joins it there; it used to open a project of its own.
    const [tab] = useDocumentTabsStore.getState().tabs, sizeOf = (size: string) => ({ family: 'poster', size, fit: 'whole' as const, keys: {}, layers: {} });
    const square = { ...doc, id: 'square', name: `${doc.name.trim()} Square`, sizeLink: sizeOf('square') };
    useDocumentTabsStore.setState({ activeTabId: 'tab-square', tabs: [
      { ...tab!, session: { ...tab!.session!, document: { ...doc, sizeLink: sizeOf('whole') } } }, { ...tab!, id: 'tab-square', title: square.name, session: null }] });
    useEditorStore.setState({ document: square });
    useSizeNews.setState({ projectFor: projectOfSizes });
    await expect(saveCurrentDocument(actions)).resolves.toBe(true);
    expect(useLibraryStore.getState().projects.map(({ documents }) => documents.map(({ title }) => title))).toEqual([[doc.name.trim(), square.name]]);
    useSizeNews.setState({ projectFor: null });
  });

  /** Two project photos in two tabs over a renderer that paints its layers in place, as the graphics card does. */
  async function openTwoProjectPhotos() {
    const layers = new Map<string, Uint8Array>();
    const read = (id: string) => ({ width: 2, height: 2, data: layers.get(id)!.slice() });
    const compositor = {
      maskIsGone: () => false, captureCompositeSample: (document: Document) => read(document.layers[0]!.id),
      readCompositePixelsSrgb: (document: Document) => read(document.layers[0]!.id),
      readLayerPixelsSrgb: (layer: Layer) => read(layer.id), readMaskPixelsSrgb: () => null,
    } as unknown as Compositor;
    const showToast = vi.fn();
    const photos = ['front', 'back'].map((name, index) => {
      const layer = createRasterLayer({ name, width: 2, height: 2 });
      layers.set(layer.id, new Uint8Array(16).fill(10 + index));
      return createDocument({ name, width: 2, height: 2, layers: [layer] });
    });
    const refs = photos.map((photo): LibraryDocumentRef => ({ id: `ref-${photo.name}`, title: photo.name, width: 2, height: 2, layerCount: 1,
      thumbnail: null, addedAt: 1, revisionAtAdd: photo.revision, source: { kind: 'snapshot', tileDocumentId: `opened-${photo.name}`, fidelity: 'editable' } }));
    const project: LibraryProject = { id: 'shop', name: 'Shop', createdAt: 1, updatedAt: 1, documents: refs };
    await saveProject(project);
    useLibraryStore.setState({ projects: [project], hydrated: true });
    const tabs = photos.map((photo, index) => {
      useEditorStore.setState({ document: photo, dirty: false, hubOpen: false, effectDraft: null, opacityDraft: null });
      rememberProjectDocumentLink(photo.id, projectDocumentLink(project.id, refs[index]!, photo.revision, project.createdAt));
      return { id: `tab-${photo.name}`, title: photo.name, kind: 'document' as const, dirty: false, memoryBytes: 0,
        session: useEditorStore.getState().captureDocumentSession() };
    });
    const show = (index: number, document: Document, dirty: boolean) => {
      useDocumentTabsStore.setState({ tabs, activeTabId: tabs[index]!.id, transitioning: false, automationLease: null, automationIsolation: null });
      useEditorStore.setState({ document, dirty });
    };
    /** One stroke on the photo on screen: the layer's own pixels change, and the document is a new value. */
    const paint = (index: number, value: number) => {
      const before = useEditorStore.getState().document!;
      layers.get(before.layers[0]!.id)!.fill(value);
      const after = { ...before, revision: before.revision + 1 };
      show(index, after, true);
      return after;
    };
    show(0, photos[0]!, false);
    const save = () => saveOpenDocument({
      captureLibrarySnapshot: vi.fn(), snapshotComposite: vi.fn(), saveProject: vi.fn(), showToast,
      capturePhotoAtSave: taken => ({
        ...capturePhotoAtSave(taken, { compositor, savedSelections: undefined, tabId: 'tab', holdsUnchanged: () => false, noteStoredVersion: vi.fn(), showToast }),
        thumbnail: async () => 'data:image/png;base64,YQ==',
      }),
    });
    const stored = async (index: number) => {
      const source = (await loadProject(project.id))!.documents[index]!.source;
      if (source.kind !== 'snapshot') return null;
      const snapshot = await loadProjectDocumentSnapshot(source.tileDocumentId);
      return snapshot && { value: snapshot.layerPixels.get(photos[index]!.layers[0]!.id)?.data[0], picture: snapshot.composite.data[0], revision: snapshot.document.revision };
    };
    return { photos, paint, save, show, showToast, stored };
  }

  it('stores the photo as it was at Save when a stroke follows at once, and a second Save stores the stroke', async () => {
    const { paint, save, showToast, stored } = await openTwoProjectPhotos();
    const atSave = paint(0, 40);
    const saving = save();
    const later = paint(0, 90);
    await expect(saving).resolves.toBe(true);

    expect(await stored(0)).toEqual({ value: 40, picture: 40, revision: atSave.revision });
    const { projects } = useLibraryStore.getState();
    expect(documentTabHasUnsavedWork({ dirty: true, session: { document: atSave } }, projects)).toBe(false);
    expect(documentTabHasUnsavedWork({ dirty: true, session: { document: later } }, projects)).toBe(true);

    const again = save();
    const newest = paint(0, 120);
    await expect(Promise.all([again, save()])).resolves.toEqual([true, true]);
    expect(await stored(0)).toEqual({ value: 120, picture: 120, revision: newest.revision });
    expect(showToast).not.toHaveBeenCalled();
  });

  it('stores each photo in its own place when the tab changes during its save', async () => {
    const { paint, photos, save, show, showToast, stored } = await openTwoProjectPhotos();
    const front = paint(0, 40);
    const savingFront = save();
    show(1, photos[1]!, false);
    const back = paint(1, 70);
    const savingBack = save();
    show(0, front, true);
    useEditorStore.setState({ hubOpen: true });
    await expect(Promise.all([savingFront, savingBack])).resolves.toEqual([true, true]);

    expect(await stored(0)).toEqual({ value: 40, picture: 40, revision: front.revision });
    expect(await stored(1)).toEqual({ value: 70, picture: 70, revision: back.revision });
    expect(showToast).not.toHaveBeenCalled();
  });
});

/** A and C have changes, B has none, and C is in front. */
async function threeTabsForSaveAll(saves: (tabId: string | null) => boolean) {
  const tabs = ['A', 'B', 'C'].map((title) => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, title), { dirty: title !== 'B' });
    return { id: title, kind: 'document' as const, title, dirty: title !== 'B', session: useEditorStore.getState().captureDocumentSession() };
  });
  useDocumentTabsStore.setState({ tabs: tabs as never, activeTabId: 'C', busy: false, transitioning: false });
  const visited: string[] = [];
  const showToast = vi.fn();
  const actions = {
    showToast, saveProject: vi.fn(),
    switchDocumentTab: vi.fn(async (id: string) => { visited.push(id); useDocumentTabsStore.setState({ activeTabId: id }); }),
    saveCurrentDocument: vi.fn(async () => saves(useDocumentTabsStore.getState().activeTabId)),
  };
  const { saveAllPhotos } = await import('./saveAllPhotos');
  return { actions, documentId: (title: string) => tabs.find(({ id }) => id === title)!.session!.document!.id, saveAllPhotos, showToast, visited };
}

// 2026-12-25: nine edited photos had to be saved tab by tab; one that fails must not be reported as saved.
it('Save All goes through every unsaved photo, names the one that failed, and comes back', async () => {
  const { actions, saveAllPhotos, showToast, visited } = await threeTabsForSaveAll((tabId) => tabId === 'C');
  const result = await saveAllPhotos(undefined, () => actions);
  expect(result.saved.map(({ title }) => title)).toEqual(['C']);
  expect(result.left.map(({ title }) => title)).toEqual(['A']);
  expect(visited).toEqual(['A', 'C']);
  expect(showToast.mock.lastCall?.slice(0, 2)).toEqual(['1 photo saved. Not saved, and still open: “A”.', 'error']);
});

// Save All and Export took the answer of a Save All that was already running, and sent out a photo without its edit.
it('a Save All asked for while another one runs saves its own photos after it', async () => {
  const { actions, documentId, saveAllPhotos } = await threeTabsForSaveAll(() => true);
  const first = saveAllPhotos(new Set([documentId('C')]), () => actions);
  const second = saveAllPhotos(new Set([documentId('A')]), () => actions);
  expect((await first).saved.map(({ title }) => title)).toEqual(['C']);
  expect((await second).saved.map(({ title }) => title)).toEqual(['A']);
});

describe('Save All grouping for new photos', () => {
  let initialEditor: ReturnType<typeof useEditorStore.getState>;
  let initialTabs: ReturnType<typeof useDocumentTabsStore.getState>;
  let initialLibrary: ReturnType<typeof useLibraryStore.getState>;

  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    initialEditor = useEditorStore.getState();
    initialTabs = useDocumentTabsStore.getState();
    initialLibrary = useLibraryStore.getState();
    clearProjectDocumentLinks();
    endCloseAll();
    useLibraryStore.setState({ projects: [], hydrated: true });
  });

  afterEach(() => {
    endCloseAll();
    clearProjectDocumentLinks();
    useEditorStore.setState(initialEditor, true);
    useDocumentTabsStore.setState(initialTabs, true);
    useLibraryStore.setState(initialLibrary, true);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  /** Opens unsaved photos wired to the real saveCurrentDocument and fake IndexedDB. */
  async function openNewPhotos(names: readonly string[], options?: {
    failName?: string;
    openedFileTabs?: ReadonlySet<string>;
    onBeforeSave?: (title: string) => Promise<void> | void;
    onAfterSave?: (title: string) => Promise<void> | void;
  }) {
    const docs = names.map((name) => {
      const layer = createRasterLayer({ name: 'Background', width: 2, height: 2 });
      return createDocument({ name, width: 2, height: 2, layers: [layer] });
    });
    const tabs = docs.map((doc) => {
      useEditorStore.setState({ document: doc, dirty: true, hubOpen: false, effectDraft: null, opacityDraft: null });
      return {
        id: `tab-${doc.name}`, title: doc.name, kind: 'document' as const, dirty: true, memoryBytes: 0,
        session: { ...useEditorStore.getState().captureDocumentSession()!, dirty: true },
      };
    });
    const switchTo = (tabId: string) => {
      const currentTabId = useDocumentTabsStore.getState().activeTabId;
      const currentSession = useEditorStore.getState().captureDocumentSession();
      const updated = useDocumentTabsStore.getState().tabs.map((tab) => (
        tab.id === currentTabId && currentSession ? { ...tab, dirty: useEditorStore.getState().dirty, session: currentSession } : tab
      ));
      const next = updated.find((tab) => tab.id === tabId)!;
      useDocumentTabsStore.setState({ tabs: updated, activeTabId: tabId, busy: false, transitioning: false });
      useEditorStore.setState({ document: next.session!.document, dirty: next.dirty, hubOpen: false, effectDraft: null, opacityDraft: null });
    };
    useDocumentTabsStore.setState({ tabs, activeTabId: tabs[0]!.id, busy: false, transitioning: false, automationLease: null, automationIsolation: null });
    useEditorStore.setState({ document: docs[0]!, dirty: true, hubOpen: false, effectDraft: null, opacityDraft: null });

    const showToast = vi.fn();
    const readProjectSaveDestination = vi.fn((requestedTabId?: string) => {
      const tabId = requestedTabId ?? useDocumentTabsStore.getState().activeTabId ?? '';
      const tab = useDocumentTabsStore.getState().tabs.find((candidate) => candidate.id === tabId);
      const doc = tabId === useDocumentTabsStore.getState().activeTabId
        ? useEditorStore.getState().document
        : (tab?.session?.document ?? null);
      const isFile = options?.openedFileTabs?.has(tabId) ?? false;
      return Object.freeze({
        tabId,
        documentId: doc?.id ?? null,
        documentEpoch: 0,
        kind: !doc ? 'no-document' as const : isFile ? 'opened-file' as const : 'download' as const,
        fileName: doc ? `${doc.name}.gates` : null,
        openedFileName: isFile && doc ? `${doc.name}.gates` : null,
      });
    });
    const savePorts = {
      snapshotComposite: vi.fn(async () => {
        const current = useEditorStore.getState().document!;
        if (options?.failName === current.name) throw new Error('boom');
        return { dataUrl: 'data:image/png;base64,AA==', blob: new Blob(), width: 2, height: 2, sourceWidth: 2, sourceHeight: 2 };
      }),
      captureLibrarySnapshot: vi.fn(async () => {
        const current = useEditorStore.getState().document!;
        return saveProjectDocumentSnapshotAtIdV1({
          document: current,
          fidelity: 'editable',
          composite: { width: 2, height: 2, data: new Uint8Array(16).fill(128) },
          readLayerPixels: () => ({ width: 2, height: 2, data: new Uint8Array(16).fill(128) }),
          readMaskPixels: () => null,
        }, `library-doc-${current.id}-${Date.now().toString()}`);
      }),
      showToast,
      saveProject: vi.fn(async () => true),
      readProjectSaveDestination,
    };
    const actions = {
      showToast,
      saveProject: savePorts.saveProject,
      readProjectSaveDestination,
      switchDocumentTab: vi.fn(async (id: string) => { switchTo(id); }),
      saveCurrentDocument: vi.fn(async () => {
        const currentName = useEditorStore.getState().document?.name ?? '';
        await options?.onBeforeSave?.(currentName);
        const ok = await saveCurrentDocument(savePorts);
        if (ok) await options?.onAfterSave?.(currentName);
        return ok;
      }),
    };
    const { saveAllPhotos } = await import('./saveAllPhotos');
    return { actions, docs, saveAllPhotos, savePorts, showToast, switchTo, tabs };
  }

  /** Flushes the async Save All triggered by pressing a question button. */
  async function waitForSaveAll(saveAllPhotos: typeof import('./saveAllPhotos').saveAllPhotos, actions: Parameters<typeof saveAllPhotos>[1]) {
    // Calling saveAllPhotos with an empty documentIds set chains after any running Save All without showing a toast.
    await saveAllPhotos(new Set(), actions);
  }

  it('asks for four new photos, groups them on One Project, and leaves the next Cmd+S in its own project', async () => {
    const { actions, saveAllPhotos, savePorts, showToast } = await openNewPhotos(['One', 'Two', 'Three', 'Four']);
    const pending = await saveAllPhotos(undefined, () => actions, 'ask');
    expect(pending).toEqual({ saved: [], left: [] });
    expect(useLibraryStore.getState().projects).toHaveLength(0);

    const [question, tone, action, , policy] = showToast.mock.lastCall as [string, string, NotificationAction, undefined, NotificationPolicy];
    expect(question).toBe('4 photos are not in a project yet.');
    expect(tone).toBe('info');
    expect([action.label, action.second?.label]).toEqual(['One Project', 'One Each']);
    expect(policy.ending).toEqual({ kind: 'condition', key: 'save-all' });

    action.run();
    await waitForSaveAll(saveAllPhotos, () => actions);

    const projects = useLibraryStore.getState().projects;
    expect(projects).toHaveLength(1);
    expect(projects[0]!.name).toMatch(/^Photos, /);
    expect(projects[0]!.documents.map(({ title }) => title)).toEqual(['One', 'Two', 'Three', 'Four']);
    expect(useDocumentTabsStore.getState().activeTabId).toBe('tab-One');

    const [doneMessage, doneTone, doneAction] = showToast.mock.lastCall as [string, string, NotificationAction];
    expect(doneTone).toBe('success');
    expect(doneMessage).toBe(`4 photos saved in “${projects[0]!.name}”.`);
    expect(doneAction.label).toBe(COPY.viewProject);

    // After the run ends, a single Cmd+S on another new photo makes its own project again.
    const fifth = setupActiveStandaloneDocument('Solo Shot');
    await expect(saveCurrentDocument(savePorts)).resolves.toBe(true);
    expect(useLibraryStore.getState().projects.map(({ name }) => name).sort()).toEqual([projects[0]!.name, fifth.name].sort());
  });

  it('saves one project per photo when One Each is chosen', async () => {
    const { actions, saveAllPhotos, showToast } = await openNewPhotos(['Alpha', 'Beta', 'Gamma', 'Delta']);
    await saveAllPhotos(undefined, () => actions, 'ask');
    const [, , action] = showToast.mock.lastCall as [string, string, NotificationAction];

    action.second!.run();
    await waitForSaveAll(saveAllPhotos, () => actions);

    expect(useLibraryStore.getState().projects.map(({ name }) => name).sort()).toEqual(['Alpha', 'Beta', 'Delta', 'Gamma']);
    expect(showToast.mock.lastCall?.slice(0, 2)).toEqual(['4 photos saved.', 'success']);
  });

  it('keeps the other three together when the second of four fails', async () => {
    const { actions, saveAllPhotos, showToast } = await openNewPhotos(['First', 'Broken', 'Third', 'Fourth'], { failName: 'Broken' });
    const result = await saveAllPhotos(undefined, () => actions, 'together');

    expect(result.saved.map(({ title }) => title)).toEqual(['First', 'Third', 'Fourth']);
    expect(result.left.map(({ title }) => title)).toEqual(['Broken']);
    const projects = useLibraryStore.getState().projects;
    expect(projects).toHaveLength(1);
    expect(projects[0]!.documents.map(({ title }) => title)).toEqual(['First', 'Third', 'Fourth']);
    expect(showToast.mock.lastCall?.slice(0, 2)).toEqual(['3 photos saved. Not saved, and still open: “Broken”.', 'error']);
  });

  it('creates a replacement project instead of failing if the grouped project is deleted mid-run', async () => {
    let deletedOnce = false;
    const { actions, saveAllPhotos, showToast } = await openNewPhotos(['P1', 'P2', 'P3'], {
      onAfterSave: async (title) => {
        if (title === 'P1' && !deletedOnce) {
          deletedOnce = true;
          const created = useLibraryStore.getState().projects[0]!;
          await useLibraryStore.getState().deleteProject(created.id);
        }
      },
    });
    const result = await saveAllPhotos(undefined, () => actions, 'together');

    expect(result.saved.map(({ title }) => title)).toEqual(['P1', 'P2', 'P3']);
    expect(result.left).toEqual([]);
    const activeProjects = useLibraryStore.getState().projects.filter((project) => project.deletedAt === undefined);
    expect(activeProjects).toHaveLength(1);
    expect(activeProjects[0]!.documents.map(({ title }) => title)).toEqual(['P2', 'P3']);
    expect(showToast.mock.lastCall?.slice(0, 2)).toEqual([`3 photos saved, 2 in “${activeProjects[0]!.name}”.`, 'success']);
  });

  it('asks nothing when only one new photo is open beside two project photos', async () => {
    const { actions, docs, saveAllPhotos, showToast } = await openNewPhotos(['Solo New', 'Linked A', 'Linked B']);
    const linkedRefs: LibraryDocumentRef[] = docs.slice(1).map((doc) => ({
      id: `ref-${doc.name}`, title: doc.name, width: 2, height: 2, layerCount: 1, thumbnail: null,
      addedAt: 1, revisionAtAdd: doc.revision - 1, source: { kind: 'snapshot', tileDocumentId: `tile-${doc.name}`, fidelity: 'editable' },
    }));
    const existing: LibraryProject = { id: 'existing', name: 'Existing', createdAt: 1, updatedAt: 1, documents: linkedRefs };
    await saveProject(existing);
    useLibraryStore.setState({ projects: [existing], hydrated: true });
    rememberProjectDocumentLink(docs[1]!.id, projectDocumentLink(existing.id, linkedRefs[0]!, docs[1]!.revision - 1, existing.createdAt));
    rememberProjectDocumentLink(docs[2]!.id, projectDocumentLink(existing.id, linkedRefs[1]!, docs[2]!.revision - 1, existing.createdAt));

    const saveCurrentDocumentStub = vi.fn(async () => true);
    const stubActions = { ...actions, saveCurrentDocument: saveCurrentDocumentStub };
    const result = await saveAllPhotos(undefined, () => stubActions, 'ask');

    expect(result.saved.map(({ title }) => title)).toEqual(['Solo New', 'Linked A', 'Linked B']);
    expect(saveCurrentDocumentStub).toHaveBeenCalledTimes(3);
    expect(showToast.mock.lastCall?.slice(0, 2)).toEqual(['3 photos saved.', 'success']);
  });

  it('asks nothing during Save All and Close', async () => {
    const { actions, saveAllPhotos, showToast } = await openNewPhotos(['Close 1', 'Close 2', 'Close 3']);
    beginCloseAll(3);
    const result = await saveAllPhotos(undefined, () => actions, 'ask');
    endCloseAll();

    expect(result.saved.map(({ title }) => title)).toEqual(['Close 1', 'Close 2', 'Close 3']);
    expect(useLibraryStore.getState().projects.map(({ name }) => name).sort()).toEqual(['Close 1', 'Close 2', 'Close 3']);
    expect(showToast.mock.lastCall?.slice(0, 2)).toEqual(['3 photos saved.', 'success']);
  });

  it('asks nothing when documentIds are passed (Save All and Export)', async () => {
    const { actions, docs, saveAllPhotos, showToast } = await openNewPhotos(['Exp 1', 'Exp 2', 'Exp 3']);
    const result = await saveAllPhotos(new Set([docs[0]!.id, docs[1]!.id]), () => actions, 'ask');

    expect(result.saved.map(({ title }) => title)).toEqual(['Exp 1', 'Exp 2']);
    expect(useLibraryStore.getState().projects.map(({ name }) => name).sort()).toEqual(['Exp 1', 'Exp 2']);
    expect(showToast.mock.lastCall?.slice(0, 2)).toEqual(['2 photos saved.', 'success']);
  });

  it('does not count opened project files on inactive tabs as projectless', async () => {
    const { actions, saveAllPhotos, showToast } = await openNewPhotos(['Solo New', 'File A', 'File B'], {
      openedFileTabs: new Set(['tab-File A', 'tab-File B']),
    });
    const result = await saveAllPhotos(undefined, () => actions, 'ask');

    expect(result.saved.map(({ title }) => title)).toEqual(['Solo New', 'File A', 'File B']);
    expect(actions.saveProject).toHaveBeenCalledTimes(2);
    expect(useLibraryStore.getState().projects.map(({ name }) => name)).toEqual(['Solo New']);
    expect(showToast.mock.lastCall?.slice(0, 2)).toEqual(['3 photos saved.', 'success']);
  });

  it('numbers a second One Project run on the same day via reserveProjectName', async () => {
    const firstBatch = await openNewPhotos(['Batch1 A', 'Batch1 B']);
    await firstBatch.saveAllPhotos(undefined, () => firstBatch.actions, 'together');
    const firstName = useLibraryStore.getState().projects[0]!.name;

    const secondBatch = await openNewPhotos(['Batch2 A', 'Batch2 B']);
    await secondBatch.saveAllPhotos(undefined, () => secondBatch.actions, 'together');

    const names = useLibraryStore.getState().projects.map(({ name }) => name).sort();
    expect(names).toEqual([firstName, `${firstName} (2)`].sort());
  });

  it('reports grouped count beside already-linked photos in a mixed One Project run', async () => {
    const { actions, docs, saveAllPhotos, showToast } = await openNewPhotos(['New A', 'New B', 'Linked C']);
    const linkedRef: LibraryDocumentRef = {
      id: 'ref-linked-c', title: 'Linked C', width: 2, height: 2, layerCount: 1, thumbnail: null,
      addedAt: 1, revisionAtAdd: docs[2]!.revision - 1, source: { kind: 'snapshot', tileDocumentId: 'tile-linked-c', fidelity: 'editable' },
    };
    const existing: LibraryProject = { id: 'existing-mix', name: 'Existing Mix', createdAt: 1, updatedAt: 1, documents: [linkedRef] };
    await saveProject(existing);
    useLibraryStore.setState({ projects: [existing], hydrated: true });
    rememberProjectDocumentLink(docs[2]!.id, projectDocumentLink(existing.id, linkedRef, docs[2]!.revision - 1, existing.createdAt));

    const realSave = actions.saveCurrentDocument;
    const mixedActions = {
      ...actions,
      saveCurrentDocument: vi.fn(async () => (
        useEditorStore.getState().document?.id === docs[2]!.id ? true : realSave()
      )),
    };
    const result = await saveAllPhotos(undefined, () => mixedActions, 'together');

    expect(result.saved.map(({ title }) => title)).toEqual(['New A', 'New B', 'Linked C']);
    const created = useLibraryStore.getState().projects.find(({ id }) => id !== existing.id)!;
    expect(created.documents.map(({ title }) => title)).toEqual(['New A', 'New B']);
    expect(showToast.mock.lastCall?.slice(0, 2)).toEqual([`3 photos saved, 2 in “${created.name}”.`, 'success']);
  });

  it('keeps sizeLink photos in their picture-named project during One Project and excludes them from the prompt count', async () => {
    const { actions, docs, saveAllPhotos, showToast } = await openNewPhotos(['New 1', 'New 2', 'Poster', 'Poster Square']);
    const sizeOf = (size: string) => ({ family: 'poster', size, fit: 'whole' as const, keys: {}, layers: {} });
    const posterSized = { ...docs[2]!, sizeLink: sizeOf('whole') };
    const squareSized = { ...docs[3]!, sizeLink: sizeOf('square') };
    useDocumentTabsStore.setState((state) => ({
      tabs: state.tabs.map((tab) => {
        if (tab.id === 'tab-Poster') return { ...tab, session: { ...tab.session!, document: posterSized } };
        if (tab.id === 'tab-Poster Square') return { ...tab, session: { ...tab.session!, document: squareSized } };
        return tab;
      }),
    }));
    useSizeNews.setState({ projectFor: projectOfSizes });
    try {
      await saveAllPhotos(undefined, () => actions, 'ask');
      const [question, , action] = showToast.mock.lastCall as [string, string, NotificationAction];
      expect(question).toBe('2 photos are not in a project yet.');

      action.run();
      await waitForSaveAll(saveAllPhotos, () => actions);

      const projects = useLibraryStore.getState().projects;
      const dated = projects.find(({ name }) => name.startsWith('Photos, '))!;
      const posterProject = projects.find(({ name }) => name === 'Poster')!;
      expect(dated.documents.map(({ title }) => title)).toEqual(['New 1', 'New 2']);
      expect(posterProject.documents.map(({ title }) => title)).toEqual(['Poster', 'Poster Square']);
      expect(showToast.mock.lastCall?.slice(0, 2)).toEqual([`4 photos saved, 2 in “${dated.name}”.`, 'success']);
    } finally {
      useSizeNews.setState({ projectFor: null });
    }
  });

  it('does not hijack an unrelated Cmd+S or count a photo already being written', async () => {
    const standaloneLayer = createRasterLayer({ name: 'Background', width: 2, height: 2 });
    const standalone = createDocument({ name: 'Unrelated Solo', width: 2, height: 2, layers: [standaloneLayer] });
    const inFlightLayer = createRasterLayer({ name: 'Background', width: 2, height: 2 });
    const inFlight = createDocument({ name: 'Already Saving', width: 2, height: 2, layers: [inFlightLayer] });
    let ranStandalone = false;
    const { actions, docs, saveAllPhotos, savePorts, showToast } = await openNewPhotos(['Group A', 'Group B'], {
      onAfterSave: async (title) => {
        if (title === 'Group A' && !ranStandalone) {
          ranStandalone = true;
          const prevDoc = useEditorStore.getState().document;
          useEditorStore.setState({ document: standalone, dirty: true });
          await saveCurrentDocument(savePorts);
          useEditorStore.setState({ document: prevDoc, dirty: false });
        }
      },
    });
    // Add an extra unsaved tab whose save is already in flight: it must not be counted in the prompt.
    useDocumentTabsStore.setState((state) => ({
      tabs: [...state.tabs, {
        id: 'tab-Already Saving', title: 'Already Saving', kind: 'document' as const, dirty: true, memoryBytes: 0,
        session: { ...state.tabs[0]!.session!, document: inFlight, dirty: true },
      }],
    }));
    recordDocumentWriting(inFlight, true);
    try {
      await saveAllPhotos(undefined, () => actions, 'ask');
      const [question] = showToast.mock.lastCall as [string];
      expect(question).toBe('2 photos are not in a project yet.');
    } finally {
      recordDocumentWriting(inFlight, false);
    }

    // Run One Project on Group A and Group B only while Unrelated Solo saves via Cmd+S mid-run.
    const result = await saveAllPhotos(new Set([docs[0]!.id, docs[1]!.id]), () => actions, 'together');
    expect(result.saved.map(({ title }) => title)).toEqual(['Group A', 'Group B']);
    const dated = useLibraryStore.getState().projects.find(({ name }) => name.startsWith('Photos, '))!;
    const solo = useLibraryStore.getState().projects.find(({ name }) => name === 'Unrelated Solo')!;
    expect(dated.documents.map(({ title }) => title)).toEqual(['Group A', 'Group B']);
    expect(solo.documents.map(({ title }) => title)).toEqual(['Unrelated Solo']);
    expect(showToast.mock.lastCall?.slice(0, 2)).toEqual([`2 photos saved in “${dated.name}”.`, 'success']);
  });

  it('makes question actions one-shot and avoids a 1-photo dated project if the tab set shrinks', async () => {
    const { actions, saveAllPhotos, showToast } = await openNewPhotos(['Keep Me', 'Closed Later']);
    await saveAllPhotos(undefined, () => actions, 'ask');
    const [, , action] = showToast.mock.lastCall as [string, string, NotificationAction];

    // Close the second tab before pressing One Project.
    useDocumentTabsStore.setState((state) => ({ tabs: state.tabs.filter(({ id }) => id === 'tab-Keep Me') }));
    action.run();
    await waitForSaveAll(saveAllPhotos, () => actions);

    // Lone photo gets its own project name, not "Photos, <date>".
    expect(useLibraryStore.getState().projects.map(({ name }) => name)).toEqual(['Keep Me']);

    // Re-firing either button from Notification History does nothing.
    const callsBefore = actions.saveCurrentDocument.mock.calls.length;
    setupActiveStandaloneDocument('Later Photo');
    action.run();
    action.second?.run();
    await waitForSaveAll(saveAllPhotos, () => actions);
    expect(actions.saveCurrentDocument).toHaveBeenCalledTimes(callsBefore);
    expect(useLibraryStore.getState().projects.map(({ name }) => name)).toEqual(['Keep Me']);
  });

  it('does not wipe out an in-flight run error notice when Save All is clicked again in ask mode', async () => {
    let followUpPromise: Promise<{ saved: readonly unknown[]; left: readonly unknown[] }> | null = null;
    const { actions, saveAllPhotos, showToast } = await openNewPhotos(['Fail A', 'Fail B'], {
      failName: 'Fail A',
      onBeforeSave: (title) => {
        if (title === 'Fail A' && !followUpPromise) {
          followUpPromise = saveAllPhotos(undefined, () => actions, 'ask');
        }
      },
    });
    const first = await saveAllPhotos(undefined, () => actions, 'together');
    expect(first.left.map(({ title }) => title)).toEqual(['Fail A']);
    expect(await followUpPromise).toEqual({ saved: [], left: [] });
    expect(showToast.mock.lastCall?.slice(0, 2)).toEqual(['1 photo saved. Not saved, and still open: “Fail A”.', 'error']);
  });
});
