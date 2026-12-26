import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { loadProject, saveProject } from '@/lib/library/libraryDb';
import { loadProjectDocumentSnapshot, saveProjectDocumentSnapshotAtIdV1 } from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { saveStorageFullPolicy, type NotificationAction, type NotificationPolicy } from '@/lib/platform/notifications';
import { OPEN_PROJECTS_FOR_STORAGE, STORAGE_FULL_OPERATION, StorageFullError } from '@/lib/platform/storageFullCopy';
import { useSizeNews } from '@/lib/shell/anotherSizeState';
import { createBlankDocument, createDocument, type Document } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { projectOfSizes } from '@/ui/canvas/another-size-lazy/projectOfSizes';
import { capturePhotoAtSave } from '@/ui/canvas/hooks/photoAtSave';

import { clearProjectDocumentLinks, getProjectDocumentLink, projectDocumentLink, rememberProjectDocumentLink } from './projectDocumentLinkage';
import { documentTabHasUnsavedWork } from './projectCollectionSaveState';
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
