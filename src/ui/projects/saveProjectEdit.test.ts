import { IDBFactory, IDBKeyRange, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_DOCUMENT_VERSIONS, saveProject, loadProject, loadProjectsStrict, loadTileMaintenanceRecords, mutateProject, refsWithLibraryThumbnailDataUrls, removeProjectDocumentWithTileIntegrity } from '@/lib/library/libraryDb';
import { askPhotoConversationKey } from '@/lib/library/askPhotoConversations';
import { askLiveBakeScope, clearAskPhotoEditMemory, recordAskPhotoKeep, unmarkAskPhotoKeepsBaked } from '@/lib/library/askPhotoEditMemory';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { loadProjectDocumentSnapshot, loadProjectDocumentSnapshotHeader, saveProjectDocumentSnapshotAtIdV1 } from '@/lib/library/projectDocuments';
import { projectPhotoHead } from '@/lib/library/projectPhotoHead';
import { savedCopyNotes, unseenLosses } from '@/lib/project/layersLeftOut';
import { STORAGE_FULL_OPERATION, StorageFullError } from '@/lib/platform/storageFullCopy';
import { makeAdjustmentLayer, makeRasterLayer, makeSingleLayerDocument } from '@/test/factories';
import { createDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { resetKeepProjectsAskForTests } from '@/lib/library/storagePersistence';
import { useLibraryStore } from '@/state/libraryStore';
import { readAskEarlierKeep } from '@/ui/automation/agentRun/creative/partner/host/askDocumentConversations';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { retainProjectBatchResult } from './retainProjectBatchResult';
import { saveProjectEdit } from './saveProjectEdit';
import { addCurrentDocument } from './addCurrentDocument';
import { rememberProjectDocumentLink, projectDocumentLink, clearProjectDocumentLinks, getProjectDocumentLink, projectPhotoIsStale } from './projectDocumentLinkage';
import { PROJECT_LINKED_COPY as COPY } from './projectLinkedCopy';
import { documentTabHasUnsavedWork, readProjectCollectionSaveReceipt } from './projectCollectionSaveState';
import { saveCurrentDocument as saveOpenDocument } from './saveLinkedProjectDocument';
import { photoWhileOpen } from './savePhotoWhileOpen';
import { useProjectDocumentLinkStore } from './projectDocumentLinkState';
import { resolveProjectCollectionSaveStatus } from './projectCollectionSaveStatus';

const editor = useEditorStore.getState(), library = useLibraryStore.getState();
/** Save with a renderer that reads the open photo when the write asks for it. */
const saveCurrentDocument = (ports: Omit<Parameters<typeof saveOpenDocument>[0], 'capturePhotoAtSave'>) =>
  saveOpenDocument({ ...ports, capturePhotoAtSave: taken => photoWhileOpen(taken, ports) });
const thumbnail = 'data:image/png;base64,YQ==';
const handle = { kind: 'file', name: 'photo.jpg' } as FileSystemFileHandle;
let ref: LibraryDocumentRef, project: LibraryProject;
let document: ReturnType<typeof makeSingleLayerDocument>;
let actions: CanvasActions;
/** Stored thumbnails come back as references; compare the bytes a reader would get. */
const withThumbnail = async (value: LibraryDocumentRef | undefined) => value && (await refsWithLibraryThumbnailDataUrls([value]))[0];
beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory()); clearProjectDocumentLinks();
  document = makeSingleLayerDocument({}, { name: 'photo.jpg' });
  ref = { id: 'photo', title: 'photo.jpg', width: 2, height: 2, layerCount: 1, addedAt: 1, thumbnail, source: { kind: 'handle', handle } };
  project = { id: 'project', name: 'Photos', createdAt: 1, updatedAt: 1, documents: [ref] };
  await saveProject(project);
  useLibraryStore.setState({ projects: [project] }); useEditorStore.setState({ document });
  actions = { snapshotComposite: vi.fn(async () => ({ dataUrl: thumbnail })), captureLibrarySnapshot: vi.fn(async () => ({ tileDocumentId: 'saved-edit', fidelity: 'editable' as const, estimatedBytes: 16 })) } as unknown as CanvasActions;
});
afterEach(() => { useEditorStore.setState(editor, true); useLibraryStore.setState(library, true); clearProjectDocumentLinks(); vi.unstubAllGlobals(); });

describe('save a project photo edit', () => {
  it('routes editor Save to a new project version without requesting a file', async () => {
    ref.source = { kind: 'snapshot', tileDocumentId: 'old-head', fidelity: 'editable' };
    await saveProject(project);
    rememberProjectDocumentLink(document.id, projectDocumentLink(project.id, ref, document.revision, project.createdAt));
    const edited = { ...document, revision: document.revision + 1 };
    useEditorStore.setState({ document: edited, hubOpen: false });
    const ports = { ...actions, saveProject: vi.fn(), showToast: vi.fn() };
    const save = saveCurrentDocument(ports);
    expect(resolveProjectCollectionSaveStatus(edited, [project])).toMatchObject({ state: 'saving' });
    await expect(save).resolves.toBe(true);
    const stored = await loadProject(project.id);
    expect(stored?.documents).toEqual([expect.objectContaining({
      id: ref.id, source: { kind: 'snapshot', tileDocumentId: 'saved-edit', fidelity: 'editable' },
      versions: [expect.objectContaining({ tileDocumentId: 'old-head' })],
    })]);
    expect(ports.saveProject).not.toHaveBeenCalled();
    expect(resolveProjectCollectionSaveStatus(edited, useLibraryStore.getState().projects)).toMatchObject({ state: 'saved' });
    await expect(saveCurrentDocument(ports)).resolves.toBe(true);
    expect(ports.captureLibrarySnapshot).toHaveBeenCalledOnce();
  });

  it('says once per open 16-bit photo that the project copy holds 8 bits, and nothing for an 8-bit one or a copy in 16', async () => {
    rememberProjectDocumentLink(document.id, projectDocumentLink(project.id, ref, document.revision, project.createdAt));
    const showToast = vi.fn();
    const save = async (edited: typeof document) => {
      useEditorStore.setState({ document: edited, hubOpen: false });
      await expect(saveCurrentDocument({ ...actions, saveProject: vi.fn(), showToast })).resolves.toBe(true);
    };
    await save({ ...document, revision: document.revision + 1 });
    expect(showToast).not.toHaveBeenCalledWith(COPY.savedIn8Bit, 'info');
    vi.mocked(actions.captureLibrarySnapshot).mockResolvedValueOnce({
      tileDocumentId: 'saved-deep', estimatedBytes: 256, fidelity: 'editable', storedDepth: 16,
    });
    await save({ ...document, revision: document.revision + 2, bitDepth: 16 });
    expect(showToast).not.toHaveBeenCalledWith(COPY.savedIn8Bit, 'info');
    await save({ ...document, revision: document.revision + 3, bitDepth: 16 });
    await save({ ...document, revision: document.revision + 4, bitDepth: 16 });
    expect(showToast.mock.calls.filter(([message]) => message === COPY.savedIn8Bit)).toHaveLength(1);
  });

  it('reports the storage needed for an edited photo and leaves it open for retry', async () => {
    rememberProjectDocumentLink(document.id, projectDocumentLink(project.id, ref, document.revision, project.createdAt));
    const edited = { ...document, revision: document.revision + 1 };
    useEditorStore.setState({ document: edited, hubOpen: false });
    const before = await loadProject(project.id);
    const quota = new StorageFullError(STORAGE_FULL_OPERATION.savePhoto, 4096);
    vi.mocked(actions.captureLibrarySnapshot).mockRejectedValueOnce(quota);
    const ports = { ...actions, saveProject: vi.fn(), showToast: vi.fn() };

    await expect(saveCurrentDocument(ports)).resolves.toBe(false);

    expect(ports.showToast).toHaveBeenCalledExactlyOnceWith(quota.message, 'error',
      expect.objectContaining({ label: 'Open Projects', second: expect.objectContaining({ label: COPY.saveCopy }) }), undefined, expect.objectContaining({ leads: true }));
    expect(ports.saveProject).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(edited);
    expect(await loadProject(project.id)).toEqual(before);
  });

  it.each(['snapshot', 'handle'] as const)('does not write or run capture for an untouched %s photo', async source => {
    if (source === 'snapshot') ref.source = { kind: 'snapshot', tileDocumentId: 'imported', fidelity: 'editable' };
    await saveProject(project);
    rememberProjectDocumentLink(document.id, projectDocumentLink(project.id, ref, document.revision, project.createdAt));
    useEditorStore.setState({ hubOpen: false });
    const before = await loadProject(project.id);
    const ports = { ...actions, saveProject: vi.fn(), showToast: vi.fn() };

    await expect(saveCurrentDocument(ports)).resolves.toBe(true);

    expect(ports.showToast).toHaveBeenCalledExactlyOnceWith(COPY.alreadySavedIn('Photos'), 'info');
    expect(ports.snapshotComposite).not.toHaveBeenCalled();
    expect(ports.captureLibrarySnapshot).not.toHaveBeenCalled();
    expect(ports.saveProject).not.toHaveBeenCalled();
    expect(await loadProject(project.id)).toEqual(before);
  });

  it('can save the original editor value after Undo when its project head has advanced', async () => {
    ref.source = { kind: 'snapshot', tileDocumentId: 'open-tile', fidelity: 'editable' };
    await saveProject(project);
    rememberProjectDocumentLink(document.id, projectDocumentLink(project.id, ref, document.revision, project.createdAt));
    const edited = { ...document, revision: document.revision + 1 };
    useEditorStore.setState({ document: edited, hubOpen: false });
    const ports = { ...actions, saveProject: vi.fn(), showToast: vi.fn() };
    await expect(saveCurrentDocument(ports)).resolves.toBe(true);
    useEditorStore.setState({ document });
    const projects = useLibraryStore.getState().projects;
    expect(resolveProjectCollectionSaveStatus(document, projects)).toMatchObject({ state: 'unsaved' });
    expect(documentTabHasUnsavedWork({ dirty: false, session: { document } }, projects)).toBe(true);
    vi.mocked(ports.captureLibrarySnapshot).mockResolvedValueOnce({ tileDocumentId: 'saved-undo', fidelity: 'editable', estimatedBytes: 16 });

    await expect(saveCurrentDocument(ports)).resolves.toBe(true);

    expect((await loadProject(project.id))?.documents[0].source).toMatchObject({ tileDocumentId: 'saved-undo' });
    expect(ports.captureLibrarySnapshot).toHaveBeenCalledTimes(2);
  });

  it.each(['photo removed', 'project deleted'])('clears the link and offers a copy when the %s in storage', async removal => {
    ref.source = { kind: 'snapshot', tileDocumentId: 'imported', fidelity: 'editable' };
    await saveProject(project);
    rememberProjectDocumentLink(document.id, projectDocumentLink(project.id, ref, document.revision, project.createdAt));
    const edited = { ...document, revision: document.revision + 1 };
    useEditorStore.setState({ document: edited, hubOpen: true });
    if (removal === 'photo removed') {
      await removeProjectDocumentWithTileIntegrity(project.id, ref.id, 2);
    } else {
      await mutateProject(project.id, current => ({ ...current, deletedAt: 2 }), 'not-the-person');
    }
    const ports = { ...actions, saveProject: vi.fn(), showToast: vi.fn() };
    const before = await loadProject(project.id);

    await expect(saveCurrentDocument(ports)).resolves.toBe(false);

    expect(getProjectDocumentLink(document.id)).toBeUndefined();
    expect(useProjectDocumentLinkStore.getState().fileCopyRequest).toBe(edited);
    expect(resolveProjectCollectionSaveStatus(edited, [])).toMatchObject({ state: 'detached', reason: COPY.photoRemoved('Photos') });
    expect(documentTabHasUnsavedWork({ dirty: true, session: { document: edited } }, [])).toBe(true);
    expect(useEditorStore.getState().document).toBe(edited);
    expect(ports.captureLibrarySnapshot).not.toHaveBeenCalled();
    expect(ports.saveProject).not.toHaveBeenCalled();
    expect(await loadProject(project.id)).toEqual(before);
  });

  it('tells the person where to save when the hub covers an available photo', async () => {
    rememberProjectDocumentLink(document.id, projectDocumentLink(project.id, ref, document.revision, project.createdAt));
    useEditorStore.setState({ hubOpen: true });
    const ports = { ...actions, saveProject: vi.fn(), showToast: vi.fn() };
    await expect(saveCurrentDocument(ports)).resolves.toBe(false);
    expect(ports.showToast).toHaveBeenCalledExactlyOnceWith(COPY.saveFromEditor('Photos'), 'info');
    expect(ports.captureLibrarySnapshot).not.toHaveBeenCalled();
    expect(ports.saveProject).not.toHaveBeenCalled();
  });

  it('keeps native Save for a document with an opened project file', async () => {
    const ports = { ...actions, saveProject: vi.fn().mockResolvedValue(true) };
    ports.readProjectSaveDestination = () => ({ tabId: 'tab', documentId: document.id, documentEpoch: 0,
      kind: 'opened-file', fileName: 'photo.gimpshop', openedFileName: 'photo.gimpshop' });
    const before = await loadProject(project.id);
    await expect(saveCurrentDocument(ports)).resolves.toBe(true);
    expect(ports.saveProject).toHaveBeenCalledExactlyOnceWith();
    expect(ports.captureLibrarySnapshot).not.toHaveBeenCalled();
    expect(await loadProject(project.id)).toEqual(before);
  });

  it('creates one editable project, then saves the next revision to the same photo and reopens it exactly', async () => {
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    const base = makeRasterLayer({ name: 'Original', width: 2, height: 2 });
    const overlay = makeRasterLayer({ name: 'Overlay', width: 2, height: 2, hasMask: true, opacity: 0.75 });
    const adjustment = makeAdjustmentLayer({ name: 'Exposure', width: 2, height: 2,
      effects: [{ id: 'exposure', type: 'exposure', params: { exposure: 0.5 }, enabled: true }] });
    const first = createDocument({ name: 'Photos', width: 2, height: 2, layers: [base, overlay, adjustment], activeLayerId: overlay.id });
    useEditorStore.setState({ document: first, hubOpen: false });
    const pixels = (seed: number) => ({ width: 2, height: 2, data: Uint8Array.from({ length: 16 }, (_, index) => seed + index) });
    const basePixels = pixels(20);
    const overlayPixels = pixels(40);
    const maskData = new Uint8Array([0, 0, 0, 255, 64, 64, 64, 255, 128, 128, 128, 255, 255, 255, 255, 255]);
    const mask = { width: 2, height: 2, data: maskData };
    const capture = vi.fn<CanvasActions['captureLibrarySnapshot']>(async (fidelity, request) => {
      const source = useEditorStore.getState().document!;
      expect(fidelity).toBe('editable');
      expect(request).toEqual({ documentId: source.id, expectedDocument: source, expectedRevision: source.revision, ownedFresh: true });
      return saveProjectDocumentSnapshotAtIdV1({ document: source, fidelity, composite: pixels(60),
        readLayerPixels: layer => layer.id === base.id ? basePixels : overlayPixels,
        readMaskPixels: () => mask }, `standalone-${source.revision.toString()}`);
    });
    const ports = { ...actions, saveProject: vi.fn().mockResolvedValue(true), showToast: vi.fn(), captureLibrarySnapshot: capture };

    const saving = saveCurrentDocument(ports);
    await expect(Promise.all([saving, saveCurrentDocument(ports)])).resolves.toEqual([true, true]);
    const created = (await loadProjectsStrict()).find(item => item.id !== project.id)!;
    expect(created.name).toBe('Photos (2)');
    expect(created.documents).toHaveLength(1);
    expect(getProjectDocumentLink(first.id)).toMatchObject({ projectId: created.id, refId: created.documents[0].id });
    expect(resolveProjectCollectionSaveStatus(first, useLibraryStore.getState().projects)).toMatchObject({ state: 'saved' });
    expect(documentTabHasUnsavedWork({ dirty: true, session: { document: first } }, useLibraryStore.getState().projects)).toBe(false);

    const edited = { ...first, revision: first.revision + 1, layers: [base, { ...overlay, opacity: 0.5 }, adjustment] };
    useEditorStore.setState({ document: edited });
    await expect(saveCurrentDocument(ports)).resolves.toBe(true);
    await expect(saveCurrentDocument(ports)).resolves.toBe(true);
    expect(capture).toHaveBeenCalledTimes(2);
    expect(ports.saveProject).not.toHaveBeenCalled();
    expect(await loadProjectsStrict()).toHaveLength(2);

    clearProjectDocumentLinks();
    useLibraryStore.setState({ projects: [], hydrated: false });
    const persisted = (await loadProject(created.id))!;
    expect(persisted.documents).toEqual([expect.objectContaining({ id: created.documents[0].id,
      source: { kind: 'snapshot', tileDocumentId: `standalone-${edited.revision.toString()}`, fidelity: 'editable' },
      versions: [expect.objectContaining({ tileDocumentId: `standalone-${first.revision.toString()}` })],
    })]);
    const reopened = await loadProjectDocumentSnapshot(`standalone-${edited.revision.toString()}`);
    expect(reopened?.document.layers).toEqual(edited.layers);
    expect(reopened?.document.activeLayerId).toBe(overlay.id);
    expect(reopened?.layerPixels).toEqual(new Map([[base.id, basePixels], [overlay.id, overlayPixels]]));
    expect(reopened?.maskPixels).toEqual(new Map([[overlay.id, mask]]));
  });

  it('leaves Projects and the tab unlinked when the first save cannot be written', async () => {
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    useEditorStore.setState({ document, hubOpen: false });
    const before = await loadProjectsStrict();
    const put = IDBObjectStore.prototype.put;
    let aborted = false;
    const write = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value, key) {
      const request = put.call(this, value, key);
      if (typeof value === 'object' && value?.id?.startsWith('library-project-')) {
        request.addEventListener('success', () => {
          aborted = true;
          this.transaction.abort();
        }, { once: true });
      }
      return request;
    });
    const capture = vi.fn(async () => {
      const pixels = { width: document.width, height: document.height, data: new Uint8Array(document.width * document.height * 4) };
      return saveProjectDocumentSnapshotAtIdV1({ document, fidelity: 'editable', composite: pixels,
        readLayerPixels: () => pixels }, 'refused-first-save');
    });
    const ports = { ...actions, saveProject: vi.fn().mockResolvedValue(true), showToast: vi.fn(), captureLibrarySnapshot: capture };
    try {
      await expect(saveCurrentDocument(ports)).resolves.toBe(false);
      expect(capture).toHaveBeenCalledOnce();
      expect(aborted).toBe(true);
      expect(ports.saveProject).not.toHaveBeenCalled();
      expect(ports.showToast.mock.lastCall?.slice(0, 2)).toEqual([COPY.firstSaveFailed, 'error']);
      expect(getProjectDocumentLink(document.id)).toBeUndefined();
      expect(await loadProjectsStrict()).toEqual(before);
      expect(await loadProjectDocumentSnapshotHeader('refused-first-save')).toBeNull();
    } finally {
      write.mockRestore();
    }
  });

  it('reports a peer head conflict, preserves the winner and removes the refused staged snapshot', async () => {
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    ref.source = { kind: 'snapshot', tileDocumentId: 'old-head', fidelity: 'editable' };
    await saveProject(project);
    rememberProjectDocumentLink(document.id, projectDocumentLink(project.id, ref, document.revision, project.createdAt));
    document = { ...document, revision: document.revision + 1 };
    useEditorStore.setState({ document, hubOpen: false });
    const winner = { ...ref, revisionAtAdd: 2 };
    const fresh = { ...project, updatedAt: 2, documents: [winner] };
    let committedWinner: LibraryProject | undefined;
    const ports = { ...actions, saveProject: vi.fn(), showToast: vi.fn(), captureLibrarySnapshot: vi.fn(async () => {
      // A peer wins after the capture starts, so only the transactional head check protects this write.
      const peer = await mutateProject(project.id, () => fresh, 'not-the-person', undefined, false);
      if (peer.status !== 'changed') throw new Error('Peer write did not commit');
      committedWinner = peer.project;
      const pixels = { width: document.width, height: document.height,
        data: new Uint8Array(document.width * document.height * 4).fill(255) };
      return saveProjectDocumentSnapshotAtIdV1({ document, composite: pixels, readLayerPixels: () => pixels, fidelity: 'editable' }, 'refused-edit');
    }) };
    await expect(saveCurrentDocument(ports)).resolves.toBe(false);
    expect(ports.captureLibrarySnapshot).toHaveBeenCalledOnce();
    expect(ports.saveProject).not.toHaveBeenCalled();
    expect(committedWinner).toBeDefined();
    expect(await loadProject(project.id)).toEqual(committedWinner);
    expect(await loadProjectDocumentSnapshotHeader('refused-edit')).toBeNull();
    expect(resolveProjectCollectionSaveStatus(document, useLibraryStore.getState().projects))
      .toMatchObject({ state: 'failed', reason: COPY.stalePhoto });
    expect(projectPhotoIsStale(document, fresh, winner)).toBe(true);
  });
  it('keeps the old head and publishes no receipt if IndexedDB aborts after putting the new project row', async () => {
    const before = await loadProject(project.id);
    const put = IDBObjectStore.prototype.put;
    let aborted = false;
    const write = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value, key) {
      const request = put.call(this, value, key);
      if (typeof value === 'object' && value?.id === project.id && !aborted) {
        request.addEventListener('success', () => {
          aborted = true;
          this.transaction.abort();
        }, { once: true });
      }
      return request;
    });
    try {
      await expect(saveProjectEdit(project.id, ref, document, actions)).rejects.toThrow();
      expect(aborted).toBe(true);
      expect(readProjectCollectionSaveReceipt(document, project.id, ref.id)).toBeNull();
      expect(await loadProject(project.id)).toEqual(before);
    } finally {
      write.mockRestore();
    }
  });

  it('installs a linked edit on the same item and retains the original file, rating and flags', async () => {
    ref.rating = 4; ref.flag = 'pick'; await saveProject(project);
    const saved = await saveProjectEdit(project.id, ref, document, actions);
    expect(await withThumbnail(saved)).toMatchObject({ id: ref.id, originalHandle: handle, rating: 4, flag: 'pick', thumbnail, source: { kind: 'snapshot', tileDocumentId: 'saved-edit' } });
    expect((await loadProject(project.id))?.documents).toEqual([saved]);
    expect(saved.versions).toBeUndefined();
    expect(actions.captureLibrarySnapshot).toHaveBeenCalledOnce();
    expect(useLibraryStore.getState().projects[0].documents).toEqual([saved]);
    expect(await loadTileMaintenanceRecords()).not.toContainEqual(expect.objectContaining({ state: 'delete-pending' }));
  });
  it('does not capture or archive an unchanged edit twice and says Already saved', async () => {
    actions.showToast = vi.fn();
    const saved = await saveProjectEdit(project.id, ref, document, actions);
    const before = await loadProject(project.id);
    expect(await saveProjectEdit(project.id, saved, document, actions)).toBe(saved);
    expect(actions.captureLibrarySnapshot).toHaveBeenCalledTimes(1);
    expect(actions.showToast).toHaveBeenCalledWith(COPY.alreadySaved, 'info');
    expect(await loadProject(project.id)).toEqual(before);
  });
  it('remembers a baked look at exactly the saved snapshot even after Undo clears the live mark', async () => {
    const storage = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    });
    const key = askPhotoConversationKey(project.id, project.createdAt, ref.id);
    const live = askLiveBakeScope(document.id);
    expect(recordAskPhotoKeep(key, { visit: 'warm', wordings: ['warmer'], bakedIn: [live],
      effects: [{ id: 'retired', type: 'color-temperature', print: 'warmth' }],
      operations: [{ kind: 'temperature', values: { temperaturePermille: 480, tintPermille: 0 } }] })).toBe(true);
    try {
      await saveProjectEdit(project.id, ref, document, actions);
      unmarkAskPhotoKeepsBaked(key, live, ['warm']);
      expect(readAskEarlierKeep(key, document)).toMatchObject({ onPhoto: false });
      const reopened = { ...document, id: 'reopened' };
      rememberProjectDocumentLink(reopened.id, { projectId: project.id, refId: ref.id, tileDocumentIdAtOpen: 'saved-edit' });
      expect(readAskEarlierKeep(key, reopened)).toMatchObject({ onPhoto: true, baked: true });
      rememberProjectDocumentLink(reopened.id, { projectId: project.id, refId: ref.id, tileDocumentIdAtOpen: 'another-version' });
      expect(readAskEarlierKeep(key, reopened)).toMatchObject({ onPhoto: false });
    } finally { clearAskPhotoEditMemory(key); }
  });
  it('saves a new immutable edit even when it has the same revision number', async () => {
    const saved = await saveProjectEdit(project.id, ref, document, actions);
    document = { ...document, name: 'Changed' };
    useEditorStore.setState({ document });
    actions.captureLibrarySnapshot = vi.fn(async () => ({ tileDocumentId: 'second-edit', fidelity: 'editable' as const, estimatedBytes: 16 }));
    expect((await saveProjectEdit(project.id, saved, document, actions)).versions).toHaveLength(1);
  });
  it('retains a batch result through the save path with editable capture and every prior version', async () => {
    ref.source = { kind: 'snapshot', tileDocumentId: 'old-head', fidelity: 'editable' };
    ref.versions = [{ id: 'earlier', tileDocumentId: 'earlier-tile', savedAt: 1, estimatedBytes: 16, revisionAtSave: 0 }];
    await saveProject(project);
    const link = projectDocumentLink(project.id, ref, document.revision, project.createdAt);
    rememberProjectDocumentLink(document.id, link);
    const other = makeSingleLayerDocument();
    rememberProjectDocumentLink(other.id, link);
    const assertActive = vi.fn();
    unseenLosses.set(document.id, { bits: 16, editing: false });
    const receipt = await retainProjectBatchResult(actions, project.id, ref, {
      documentId: document.id, leaseId: 'batch', tabId: 'batch-tab', sourceDocumentId: null, sourceTabId: 'source-tab',
      assertActive, mutationAuthority: { assertActive, isolationToken: {} as never },
    });
    const stored = (await loadProject(project.id))!;
    expect(receipt).toEqual({ tileDocumentId: 'saved-edit', projectUpdatedAt: stored.updatedAt });
    expect(savedCopyNotes.get('saved-edit')).toBe(COPY.runSavedIn8Bit(16));
    expect(stored.documents[0].versions?.map(version => version.tileDocumentId)).toEqual(['earlier-tile', 'old-head']);
    expect(actions.captureLibrarySnapshot).toHaveBeenCalledWith('editable', expect.objectContaining({ expectedDocument: document }));
    expect(projectPhotoIsStale(document, stored, stored.documents[0])).toBe(false);
    expect(projectPhotoIsStale(other, stored, stored.documents[0])).toBe(true);
    expect(await loadTileMaintenanceRecords()).not.toContainEqual(expect.objectContaining({ state: 'delete-pending' }));
  });
  it('Add Current saves a linked photo into its item instead of appending a duplicate', async () => {
    rememberProjectDocumentLink(document.id, { projectId: project.id, refId: ref.id });
    const append = vi.fn();
    const saved = await addCurrentDocument({ projectId: project.id, document, actions, addDocumentToProject: append });
    expect(saved.id).toBe(ref.id); expect(append).not.toHaveBeenCalled();
    expect((await loadProject(project.id))?.documents).toHaveLength(1);
  });
  it('refuses a moved document between capture and publication', async () => {
    actions.captureLibrarySnapshot = vi.fn(async () => { useEditorStore.setState({ document: { ...document } }); return { tileDocumentId: 'stale-edit', fidelity: 'editable' as const, estimatedBytes: 16 }; });
    await expect(saveProjectEdit(project.id, ref, document, actions)).rejects.toThrow(COPY.changed);
    expect((await loadProject(project.id))?.documents[0].source.kind).toBe('handle');
  });
  it('refuses a removed item and never recreates it', async () => {
    actions.captureLibrarySnapshot = vi.fn(async () => { await saveProject({ ...project, updatedAt: 2, documents: [] }); return { tileDocumentId: 'stale-edit', fidelity: 'editable' as const, estimatedBytes: 16 }; });
    await expect(saveProjectEdit(project.id, ref, document, actions)).rejects.toThrow(COPY.changed);
    expect((await loadProject(project.id))?.documents).toEqual([]);
  });
  it('merges a rating on another photo into the same transaction', async () => {
    const other = { ...ref, id: 'other-photo', rating: 5 };
    await saveProject({ ...project, updatedAt: 2, documents: [ref, other] });
    await expect(saveProjectEdit(project.id, ref, document, actions)).resolves.toMatchObject({ id: ref.id, originalHandle: handle });
    expect((await loadProject(project.id))?.documents[1]).toMatchObject({ id: other.id, rating: 5 });
  });

  it('refuses a moved head even with a refreshed ref and discards only its own staged snapshot', async () => {
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    const capture = (tileDocumentId: string) => {
      const pixels = { width: document.width, height: document.height,
        data: new Uint8Array(document.width * document.height * 4).fill(255) };
      return saveProjectDocumentSnapshotAtIdV1({ document, composite: pixels, readLayerPixels: () => pixels, fidelity: 'editable' }, tileDocumentId);
    };
    const winner = await capture('tab-b');
    ref = { ...ref, source: { kind: 'snapshot', tileDocumentId: 'base' }, revisionAtAdd: 1 };
    const moved: LibraryDocumentRef = { ...ref, source: { kind: 'snapshot', tileDocumentId: winner.tileDocumentId } };
    const fresh = { ...project, updatedAt: 2, documents: [moved] };
    await saveProject(fresh);
    rememberProjectDocumentLink(document.id, projectDocumentLink(project.id, ref, document.revision, project.createdAt));
    useLibraryStore.setState({ projects: [fresh] });
    actions.captureLibrarySnapshot = vi.fn(async () => capture('refused-tab-a'));
    await expect(saveProjectEdit(project.id, moved, document, actions)).rejects.toThrow(COPY.stalePhoto);
    expect(actions.captureLibrarySnapshot).toHaveBeenCalledWith('editable', expect.objectContaining({ ownedFresh: true }));
    expect(await loadProjectDocumentSnapshotHeader('refused-tab-a')).toBeNull();
    expect(await loadProjectDocumentSnapshotHeader(winner.tileDocumentId)).not.toBeNull();
    expect((await loadProject(project.id))?.documents[0].source).toEqual(moved.source);

    actions.captureLibrarySnapshot = vi.fn(async () => capture('accepted-tab-a'));
    const saved = await saveProjectEdit(project.id, moved, document, actions, 'editable', { expectedHead: projectPhotoHead(moved) });
    expect(saved.versions?.map(version => version.tileDocumentId)).toEqual([winner.tileDocumentId]);
    expect(await loadProjectDocumentSnapshotHeader('accepted-tab-a')).not.toBeNull();
  });

  it('reports a same-tab restore without advancing an editor that still shows the old head', async () => {
    const pixel = { width: document.width, height: document.height, data: new Uint8Array(document.width * document.height * 4).fill(9) };
    const earlier = await saveProjectDocumentSnapshotAtIdV1(
      { document, composite: pixel, readLayerPixels: () => pixel, fidelity: 'editable' },
      'earlier-tile',
    );
    ref.source = { kind: 'snapshot', tileDocumentId: 'base' };
    ref.versions = [{ id: 'earlier', tileDocumentId: earlier.tileDocumentId, savedAt: 1, estimatedBytes: 16, revisionAtSave: 0 }];
    await saveProject(project);
    rememberProjectDocumentLink(document.id, projectDocumentLink(project.id, ref, document.revision, project.createdAt));

    expect((await useLibraryStore.getState().restoreDocumentVersion(project.id, ref.id, 'earlier')).status).toBe('changed');
    const [restored] = useLibraryStore.getState().projects;
    // A later peer edit to project metadata does not change the restored photo head.
    const renamed = await mutateProject(project.id, current => ({ ...current, name: 'Renamed from a peer', updatedAt: current.updatedAt + 1 }), 'not-the-person');
    if (renamed.status !== 'changed') throw new Error('Expected a newer project row');
    useLibraryStore.setState({ projects: [renamed.project] });
    expect(projectPhotoIsStale(document, restored, restored.documents[0])).toBe(true);
    await expect(saveProjectEdit(project.id, renamed.project.documents[0], document, actions)).rejects.toThrow(COPY.stalePhotoLocal);
    expect((await loadProject(project.id))?.documents[0].source).toEqual(restored.documents[0].source);
  });

  it('keeps every existing version when capacity is full', async () => {
    ref.source = { kind: 'snapshot', tileDocumentId: 'old-head', fidelity: 'editable' };
    ref.versions = Array.from({ length: MAX_DOCUMENT_VERSIONS }, (_, index) => ({ id: `v${index}`, tileDocumentId: `old-${index}`, savedAt: index, estimatedBytes: 16, revisionAtSave: 0 }));
    await saveProject(project);
    await expect(saveProjectEdit(project.id, ref, document, actions)).rejects.toThrow(COPY.full);
    expect(await withThumbnail((await loadProject(project.id))?.documents[0])).toEqual(ref);
  });
  it('archives an old snapshot head without evicting older versions and updates the thumbnail', async () => {
    ref.source = { kind: 'snapshot', tileDocumentId: 'old-head', fidelity: 'editable' }; await saveProject(project);
    const saved = await saveProjectEdit(project.id, ref, document, actions);
    expect(saved.versions).toHaveLength(1); expect(saved.versions?.[0].tileDocumentId).toBe('old-head');
    expect((await withThumbnail(saved))?.thumbnail).toBe(thumbnail);
  });
  it('keeps the project display name when a renamed photo saves a version', async () => {
    ref.title = 'Hero shot'; ref.source = { kind: 'snapshot', tileDocumentId: 'old-head', fidelity: 'editable' }; await saveProject(project);
    const saved = await saveProjectEdit(project.id, ref, document, actions);
    expect(saved.title).toBe('Hero shot');
  });
  it('asks the browser to keep projects after a photo is saved, not after a refused save', async () => {
    resetKeepProjectsAskForTests();
    const persist = vi.fn(async () => false);
    vi.stubGlobal('navigator', { userAgent: 'AppleWebKit/537.36', storage: { persisted: async () => false, persist } });
    await expect(saveProjectEdit(project.id, ref, document, actions, 'editable', { assertMaySave: () => false })).rejects.toThrow(COPY.changed);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(persist).not.toHaveBeenCalled();
    await saveProjectEdit(project.id, ref, document, actions);
    await vi.waitFor(() => { expect(persist).toHaveBeenCalledTimes(1); });
  });
  it('refuses publication when the caller fence closes during capture', async () => {
    let open = true;
    actions.captureLibrarySnapshot = vi.fn(async () => { open = false; return { tileDocumentId: 'stale-edit', fidelity: 'editable' as const, estimatedBytes: 16 }; });
    await expect(saveProjectEdit(project.id, ref, document, actions, 'editable', { assertMaySave: () => open })).rejects.toThrow(COPY.changed);
    expect((await loadProject(project.id))?.documents[0].source.kind).toBe('handle');
  });
  it('clears close confirmation only for an editable save that published the head', async () => {
    const tab = { dirty: true, session: { document } };
    expect(documentTabHasUnsavedWork(tab, useLibraryStore.getState().projects)).toBe(true);
    await saveProjectEdit(project.id, ref, document, actions);
    expect(documentTabHasUnsavedWork(tab, useLibraryStore.getState().projects)).toBe(false);
    expect(documentTabHasUnsavedWork({ dirty: true, session: { document: { ...document } } }, useLibraryStore.getState().projects)).toBe(true);
  });
  it('keeps close confirmation after a flattened save or a refused save', async () => {
    actions.captureLibrarySnapshot = vi.fn(async () => ({ tileDocumentId: 'flat-edit', fidelity: 'flattened' as const, estimatedBytes: 16 }));
    await saveProjectEdit(project.id, ref, document, actions, 'flattened');
    expect(documentTabHasUnsavedWork({ dirty: true, session: { document } }, useLibraryStore.getState().projects)).toBe(true);
    const next = { ...document, revision: document.revision + 1 };
    useEditorStore.setState({ document: next });
    const head = useLibraryStore.getState().projects[0].documents[0];
    head.versions = Array.from({ length: MAX_DOCUMENT_VERSIONS }, (_, index) => ({ id: `v${index}`, tileDocumentId: `old-${index}`, savedAt: index, estimatedBytes: 16, revisionAtSave: 0 }));
    await saveProject({ ...project, documents: [head] });
    await expect(saveProjectEdit(project.id, head, next, actions)).rejects.toThrow(COPY.full);
    expect(documentTabHasUnsavedWork({ dirty: true, session: { document: next } }, useLibraryStore.getState().projects)).toBe(true);
  });
});
