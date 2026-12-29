import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import type { LibraryProject } from '@/lib/library/types';
import { createBlankDocument, createDocument } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { documentShowsUnsaved } from '@/ui/projects/projectCollectionSaveState';
import { detachedProjectPhotos, getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkState';
import { clearProjectDocumentLinks, projectDocumentLink, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { projectSessionHasUnsavedEdit } from '@/ui/projects/projectEditorSession';

import { revertToSaved } from './revertToSaved';
import { pruneSavedRevertFiles, readRevertToSavedRefusal, recordSavedRevertFile, REVERT_COPY, savedRevertFileFor } from './savedRevertSource';

const io = vi.hoisted(() => ({
  whileDecoding: () => {},
  whileLoadingVersion: () => {},
  fail: false,
  loadedVersion: null as string | null,
  header: null as unknown,
}));

vi.mock('@/lib/image/open', () => ({
  decodeToDocument: async (file: File, resources: { createLayerSourceTexture: (layer: Layer) => void }, upload: (id: string, source: unknown) => void) => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (io.fail) throw new Error('unreadable');
    const layer = createRasterLayer({ name: 'Background', width: 2, height: 1 });
    resources.createLayerSourceTexture(layer);
    upload(layer.id, bytes);
    io.whileDecoding();
    return { document: createDocument({ name: 'photo', width: 2, height: 1, layers: [layer], activeLayerId: layer.id }) };
  },
}));
vi.mock('@/lib/library/projectDocuments', () => ({
  loadProjectDocumentSnapshotHeader: async (id: string) => { io.loadedVersion = id; return io.header; },
  loadProjectDocumentSnapshotResource: async () => { io.whileLoadingVersion(); return { width: 2, height: 1, data: new Uint8Array(8).fill(7) }; },
}));

const pixels = new Map<string, Uint8Array>();
const compositor = {
  caps: { maxTextureSize: 4096 },
  resources: { createLayerSourceTexture: (layer: Layer) => { pixels.set(layer.id, new Uint8Array()); } },
  uploadImageToLayer: (id: string, source: Uint8Array) => { pixels.set(id, source); },
  uploadPixelsToLayer: (id: string, _w: number, _h: number, data: Uint8Array) => { pixels.set(id, data); },
  disposeLayerResource: (id: string) => { pixels.delete(id); },
  isContextLost: () => false,
  invalidate: () => {},
} as unknown as Compositor;
const showToast = vi.fn();
const run = (editorReady = true) => revertToSaved({ compositorRef: { current: compositor }, showToast, editorReady: () => editorReady, editIsActive: () => false,
  deferHeavyWork: async (_label, work) => { await work(); } });
const store = () => useEditorStore.getState();
const photo = () => new File([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])], 'photo.png', { type: 'image/png' });

function open(saved: File | null = photo()) {
  store().setDocument(createBlankDocument(2, 1), { dirty: false });
  const document = store().document!;
  pixels.set(document.layers[0]!.id, new Uint8Array(8).fill(9));
  recordSavedRevertFile(document.id, saved && { kind: 'image', file: saved });
  return document;
}
const edit = () => store().setLayerName(store().activeLayerId!, 'Edited');

function openProjectPhoto() {
  const document = open(null);
  const ref = { id: 'ref', title: 'Shop photo', source: { kind: 'snapshot', tileDocumentId: 'head-1', fidelity: 'editable' }, revisionAtAdd: document.revision };
  const project = { id: 'project', name: 'Shop', createdAt: 1, documents: [ref] } as unknown as LibraryProject;
  useLibraryStore.setState({ projects: [project] });
  rememberProjectDocumentLink(document.id, projectDocumentLink('project', project.documents[0]!, document.revision, 1));
  const layer = createRasterLayer({ name: 'Saved layer', width: 2, height: 1 });
  io.header = { document: createDocument({ name: 'x', width: 2, height: 1, layers: [layer], activeLayerId: layer.id }),
    layerSourceResourceIds: new Map([[layer.id, 'source']]), layerMaskResourceIds: new Map() };
  return { document, project };
}

beforeEach(() => {
  io.whileDecoding = () => {}; io.whileLoadingVersion = () => {}; io.fail = false; io.loadedVersion = null; io.header = null;
  pixels.clear(); showToast.mockReset();
  useEditorStore.setState({ hubOpen: false });
});
afterEach(() => {
  clearProjectDocumentLinks();
  pruneSavedRevertFiles(new Set());
  useLibraryStore.setState({ projects: [] });
  useDocumentTabsStore.setState({ busy: false });
  store().setDocument(null);
});

describe('why Revert to Saved is unavailable', () => {
  it('names nothing open, nothing saved, and nothing changed, and is ready only after an edit', () => {
    expect(readRevertToSavedRefusal()).toBe(REVERT_COPY.noDocument);
    open(null); edit();
    expect(readRevertToSavedRefusal()).toBe(REVERT_COPY.nothingSaved);
    open();
    expect(readRevertToSavedRefusal()).toBe(REVERT_COPY.nothingChangedSinceOpen);
    edit();
    expect(readRevertToSavedRefusal()).toBeNull();
    store().undo();
    expect(readRevertToSavedRefusal()).toBe(REVERT_COPY.nothingChangedSinceOpen);
    const savedDoc = open();
    recordSavedRevertFile(savedDoc.id, { kind: 'project', file: photo() });
    expect(readRevertToSavedRefusal()).toBe(REVERT_COPY.nothingChanged);
  });

  it('never offers an older version of a project photo that changed elsewhere, or the first original of a removed one', () => {
    const { document, project } = openProjectPhoto();
    edit();
    expect(readRevertToSavedRefusal()).toBeNull();
    const ref = project.documents[0]!;
    useLibraryStore.setState({ projects: [{ ...project, documents: [{ ...ref, source: { kind: 'snapshot', tileDocumentId: 'head-2' } }] }] });
    expect(readRevertToSavedRefusal()).toBe(REVERT_COPY.changedInProject);

    clearProjectDocumentLinks();
    recordSavedRevertFile(document.id, { kind: 'image', file: photo() });
    detachedProjectPhotos.set(document.id, { projectId: 'project', refId: 'ref', projectName: 'Shop' });
    expect(readRevertToSavedRefusal()).toBe(REVERT_COPY.nothingSaved);
  });

  it('forgets the files of closed documents only', () => {
    const document = open();
    pruneSavedRevertFiles(new Set([document.id]));
    expect(savedRevertFileFor(document.id)).not.toBeNull();
    pruneSavedRevertFiles(new Set());
    expect(savedRevertFileFor(document.id)).toBeNull();
  });
});

describe('reverting', () => {
  it('puts an opened file back in one step, and Undo returns the edited pixels and History', async () => {
    open(); edit();
    const { document, history } = store();
    const editedPixels = [...pixels.get(document!.layers[0]!.id)!];
    await run();
    expect(store().document!.id).toBe(document!.id);
    expect([...pixels.get(store().activeLayerId!)!]).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(store().history.undoStack).toHaveLength(history.undoStack.length + 1);
    expect(store().dirty).toBe(false);
    expect(readRevertToSavedRefusal()).toBe(REVERT_COPY.nothingChangedSinceOpen);
    expect(showToast).toHaveBeenCalledWith(REVERT_COPY.done, 'success', expect.objectContaining({ label: 'Undo' }), undefined, expect.anything());

    store().undo();
    expect(store().document).toBe(document);
    expect(store().history.undoStack).toEqual(history.undoStack);
    expect([...pixels.get(document!.layers[0]!.id)!]).toEqual(editedPixels);
    expect(readRevertToSavedRefusal()).toBeNull();
  });

  it('puts a project photo back to the version its project holds, and the project calls it saved', async () => {
    const { document, project } = openProjectPhoto();
    edit();
    await run();
    expect(io.loadedVersion).toBe('head-1');
    expect(store().document).toMatchObject({ id: document.id, name: 'Shop photo', layers: [{ name: 'Saved layer' }] });
    const reverted = store().document!;
    const session = () => ({ tabId: 't', document: store().document!, preview: undefined, revisionAtOpen: document.revision });
    expect(documentShowsUnsaved(store().dirty, reverted, true, [project])).toBe(false);
    expect(projectSessionHasUnsavedEdit(project.documents[0]!, session())).toBe(false);
    store().undo();
    expect(documentShowsUnsaved(store().dirty, store().document, true, [project])).toBe(true);
    expect(projectSessionHasUnsavedEdit(project.documents[0]!, session())).toBe(true);
    store().redo();
    expect(documentShowsUnsaved(store().dirty, store().document, true, [project])).toBe(false);
  });

  it('follows the project to another version behind the project page, and Undo returns the photo that was there', async () => {
    const { document, project } = openProjectPhoto();
    const ref = { ...project.documents[0]!, source: { kind: 'snapshot', tileDocumentId: 'head-0', fidelity: 'editable' }, revisionAtAdd: 0 };
    useLibraryStore.setState({ projects: [{ ...project, documents: [ref] } as LibraryProject] });
    useEditorStore.setState({ hubOpen: true });
    await run();
    expect(store().document).toBe(document);
    showToast.mockReset();
    let ownWork = false;
    const follow = (startsWhileWaiting: boolean) => revertToSaved({ compositorRef: { current: compositor }, showToast, editorReady: () => true, editIsActive: () => false,
      deferHeavyWork: async (_label, work) => { ownWork = startsWhileWaiting; await work(); }, follow: { projectId: 'project', photoId: 'ref', quiet: true, holdsOwnWork: () => ownWork,
        link: (now, { id, createdAt }, photo) => { rememberProjectDocumentLink(now.id, projectDocumentLink(id, photo, now.revision, createdAt), false); } } });
    await follow(true);
    expect(store().document).toBe(document);
    ownWork = false;
    await follow(false);
    expect(io.loadedVersion).toBe('head-0');
    expect(store().document!.layers[0]!.name).toBe('Saved layer');
    expect(getProjectDocumentLink(document.id)?.head?.tileDocumentId).toBe('head-0');
    expect(documentShowsUnsaved(store().dirty, store().document, false, useLibraryStore.getState().projects)).toBe(false);
    expect(showToast).not.toHaveBeenCalled();
    store().undo();
    expect(store().document!.layers.map(({ id }) => id)).toEqual(document.layers.map(({ id }) => id));
  });

  it('says so when the saved version holds an adjustment that lost its area', async () => {
    openProjectPhoto();
    const header = io.header as { document: { layers: Layer[] } };
    header.document.layers[0]!.effects = [{ id: 'node', type: 'exposure', params: {}, enabled: false, disabledReason: 'missing-area', area: { id: '', map: [0, 0, 0, 0, 0, 0, 0, 0, 0] } }];
    edit();
    await run();
    expect(showToast.mock.calls.filter(([, tone]) => tone === 'error')).toHaveLength(1);
  });

  it('goes back to the version just saved to the project from the state the photo was opened in', () => {
    const { document, project } = openProjectPhoto();
    edit(); store().undo();
    expect(readRevertToSavedRefusal()).toBe(REVERT_COPY.nothingChanged);
    // The edit was saved to the project, then undone: the opened state is clean, but the project holds the edit.
    const ref = { ...project.documents[0]!, source: { kind: 'snapshot', tileDocumentId: 'head-2', fidelity: 'editable' } } as (typeof project.documents)[number];
    useLibraryStore.setState({ projects: [{ ...project, documents: [ref] }] });
    rememberProjectDocumentLink(document.id, projectDocumentLink('project', ref, document.revision + 1, 1), false);
    expect(store().dirty).toBe(false);
    expect(readRevertToSavedRefusal()).toBeNull();
  });

  it('refuses the version it read when another window saved the project photo meanwhile', async () => {
    const { project } = openProjectPhoto();
    edit();
    const { document } = store();
    io.whileLoadingVersion = () => {
      const ref = project.documents[0]!;
      useLibraryStore.setState({ projects: [{ ...project, documents: [{ ...ref, source: { kind: 'snapshot', tileDocumentId: 'head-2' } }] }] });
    };
    await run();
    expect(showToast).toHaveBeenCalledExactlyOnceWith(REVERT_COPY.changedMeanwhile, 'info');
    expect(store().document).toBe(document);
  });

  it('says so when the file was rewritten, moved or deleted outside the editor', async () => {
    const file = photo();
    // How a browser answers for a File whose bytes on disk are no longer the ones it was picked with.
    file.slice = () => ({ arrayBuffer: () => Promise.reject(new DOMException('changed', 'NotReadableError')) }) as unknown as Blob;
    open(file); edit();
    const { document } = store();
    await run();
    expect(showToast).toHaveBeenCalledExactlyOnceWith(REVERT_COPY.fileChanged, 'info');
    expect(store().document).toBe(document);
  });

  it('never pushes the earlier steps out of a full History', async () => {
    open(); edit();
    useEditorStore.setState({ history: { ...store().history, maxMemoryBytes: 1 } });
    const steps = store().history.undoStack;
    await run();
    expect(store().history.undoStack.slice(0, -1)).toEqual(steps);
  });

  it.each([
    ['the saved copy cannot be read', () => { io.fail = true; }, REVERT_COPY.failed, 'error'],
    ['the photo changes meanwhile', () => { io.whileDecoding = () => { store().setLayerName(store().activeLayerId!, 'Later'); }; }, REVERT_COPY.changedMeanwhile, 'info'],
    ['a tab action starts meanwhile', () => { io.whileDecoding = () => { useDocumentTabsStore.setState({ busy: true }); }; }, REVERT_COPY.changedMeanwhile, 'info'],
  ] as const)('changes nothing and frees what it loaded when %s', async (_case, arrange, message, tone) => {
    open(); edit();
    arrange();
    const steps = store().history.undoStack.length;
    const { layers } = store().document!;
    await run();
    expect(showToast).toHaveBeenCalledExactlyOnceWith(message, tone);
    expect(store().history.undoStack.some((command) => command.label === REVERT_COPY.menu)).toBe(false);
    expect(store().history.undoStack.length).toBeGreaterThanOrEqual(steps);
    expect([...pixels.keys()]).toEqual(layers.map((layer) => layer.id));
  });

  it('waits for the edit on the canvas', async () => {
    open(); edit();
    const { document } = store();
    await run(false);
    expect(showToast).toHaveBeenCalledExactlyOnceWith(REVERT_COPY.finishEditing, 'info');
    expect(store().document).toBe(document);
  });

  it('reverts saved selections from a project snapshot and warns when 16-bit falls back to 8-bit', async () => {
    const { createSavedSelection } = await import('@/model/SavedSelection');
    const { createSelectionFromMask } = await import('@/model/Selection');
    const { DOCUMENT_DEPTH_COPY } = await import('./projectSaveCopy');
    const { document } = openProjectPhoto();
    const saved = createSavedSelection({
      id: 'sel-orig', name: 'Original', selection: createSelectionFromMask(2, 1, new Float32Array([1, 0]), 0),
    })!;
    const extra = createSavedSelection({
      id: 'sel-new', name: 'Added', selection: createSelectionFromMask(2, 1, new Float32Array([0, 1]), 0),
    })!;
    useEditorStore.setState({ savedSelections: { [document.id]: [extra] } });
    const header = io.header as {
      document: typeof document;
      layerSourceResourceIds: Map<string, string>;
      layerMaskResourceIds: Map<string, string>;
      layerDeepResourceIds?: Map<string, string>;
      savedSelections?: readonly (typeof saved)[];
    };
    const savedLayerId = header.document.layers[0]!.id;
    header.document = { ...header.document, bitDepth: 16 };
    header.layerDeepResourceIds = new Map([[savedLayerId, 'deep']]);
    header.savedSelections = [saved];
    edit();

    await run();

    expect(store().savedSelectionsForDocument(document.id).map((entry) => entry.name)).toEqual(['Original']);
    // Mock compositor lacks colorBufferFloat, so bitDepth is cleared and the 8-bit device notice is shown.
    expect(store().document?.bitDepth).toBeUndefined();
    expect(showToast).toHaveBeenCalledWith(DOCUMENT_DEPTH_COPY.deviceEditsIn8Bit, 'info');
  });
});
