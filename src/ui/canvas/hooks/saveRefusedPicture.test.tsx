// @vitest-environment jsdom
import { Blob as NodeBlob } from 'node:buffer';
import { renderHook } from '@testing-library/react';
import { unzipSync } from 'fflate';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { AdjustmentAreaRefusedError } from '@/engine/ops/adjustmentAreaTextures';
import { createEmptyDocumentTab, type DocumentTabSession } from '@/lib/document/documentTabs';
import { downloadBlob } from '@/lib/export/exportFormats';
import { loadProjectsStrict } from '@/lib/library/libraryDb';
import { primeDeviceMemoryFromHost, resetDeviceMemoryForTests } from '@/lib/platform/deviceMemoryBudget';
import { installPlatformHost, webPlatformHost } from '@/lib/platform/host/platformHost';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { isLetGo } from '@/test/isLetGo';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { clearProjectDocumentLinks } from '@/ui/projects/projectDocumentLinkage';
import { PROJECT_LINKED_COPY as COPY } from '@/ui/projects/projectLinkedCopy';
import { saveCurrentDocument } from '@/ui/projects/saveLinkedProjectDocument';
import { photoWhileOpen } from '@/ui/projects/savePhotoWhileOpen';
import { capturePhotoAtSave } from './photoAtSave';
import { useDocumentIO, useDocumentLifecycle, type DocumentIOPorts, type DocumentLifecyclePorts } from './useDocumentIO';

vi.mock('@/lib/export/exportFormats', async (original) => ({ ...await original<typeof import('@/lib/export/exportFormats')>(), downloadBlob: vi.fn() }));

// This environment draws no canvas; what is drawn is not the matter here, only whether there was something to draw.
vi.mock('@/ui/canvas/snapshot/snapshotEncode', async (original) => ({ ...await original<typeof import('@/ui/canvas/snapshot/snapshotEncode')>(), prepareBoundedPngSource: ({ width, height }: { width: number; height: number }) => ({ canvas: null, width, height }) }));
vi.mock('@/ui/canvas/snapshot/photoThumbnailEncode', async (original) => ({ ...await original<typeof import('@/ui/canvas/snapshot/photoThumbnailEncode')>(), encodeStoredPicture: async () => 'data:image/png;base64,YQ==' }));

// The stand-in for IndexedDB hands bytes back as Node's Uint8Array, which jsdom's does not know; a browser has only one kind.
Object.defineProperty(Uint8Array, Symbol.hasInstance, { value: (value: unknown) => Object.prototype.toString.call(value) === '[object Uint8Array]' });

const editor = useEditorStore.getState(), library = useLibraryStore.getState();
const pixels = (value: number) => ({ width: 2, height: 2, data: new Uint8Array(16).fill(value) });
let document: Document;

/** The app's two saves over a card that refuses every area. `small`: the project's small picture is refused too. `ownPicture`: the save takes that one itself. */
function app(ownPicture = false) {
  const card = { refuses: true, small: true, refuses16Bits: false, edits: 0 };
  const compositorRef = { current: {
    readCompositePixelsSrgb: () => { if (card.refuses) throw new AdjustmentAreaRefusedError(); return pixels(149 + card.edits); },
    captureCompositeSample: () => pixels(149),
    readLayerPixelsSrgb: () => pixels(71 + card.edits),
    readMaskPixelsSrgb: () => null,
    readLayerHalfPixels: () => {
      if (card.refuses16Bits) throw new Error('No memory for half floats.');
      // Without a pattern, so that compressing them saves nothing.
      return { width: 2, height: 2, data: Uint16Array.from({ length: 16 }, (_, at) => Math.imul(1 + at + 16 * card.edits, 0x9e3779b1) >>> 18) };
    },
  } as unknown as Compositor };
  const showToast = vi.fn();
  const ref = <T,>(current: T) => ({ current });
  const tabs = { get current() { return useDocumentTabsStore.getState().tabs; }, set current(next: DocumentTabSession[]) { useDocumentTabsStore.getState().publish(next); } };
  const ports = {
    document, documentTabsRef: tabs, activeDocumentTabIdRef: ref('source'), compositorRef, showToast,
    documentFileHandlesRef: ref(new Map()), documentFileHandleDocumentsRef: ref(new Map()), pendingHandlesRef: ref(new Map()),
    captureRecentAssetRef: ref(vi.fn()), latestRecentCaptureTokensRef: ref(new Map()), activeRecentCaptureTokensRef: ref(new Set()),
    recentCapturePredecessorsRef: ref(new WeakMap()), recentCaptureStatesRef: ref(new Map()), deferHeavyWorkRef: ref(new Set()), dirtyRef: ref(false),
    activeSpatialContentAwareFillLeaseRef: ref(null), activeSpatialDocumentIsolationRef: ref(null), saveInFlightRef: ref(new Set()),
    inlineTextEditRef: ref(null), interactionRef: ref(null), liquifyRef: ref(null), moveRef: ref(null), strokeRef: ref(null), cloneRef: ref(null),
    tabOperationBusyRef: ref(false), tabTransitionRef: ref(false), fileInputRef: ref(null), filePickerModeRef: ref('open'),
    normalizeProjectFileName: (name: string) => name, isPhotoshop: () => false,
    sourceDocumentDraftIsActive: () => false, sourceDocumentEditIsActive: () => false,
    librarySnapshotIdentityMatches: (live: Document | null, expected: Document) => live === expected,
  };
  const io = renderHook(() => useDocumentIO(ports as unknown as DocumentIOPorts)).result;
  const lifecycle = renderHook(() => useDocumentLifecycle(ports as unknown as DocumentLifecyclePorts)).result;
  const save = () => {
    const actions = {
      captureLibrarySnapshot: io.current.captureLibrarySnapshot, showToast, saveProject: vi.fn(),
      snapshotComposite: async () => card.refuses && card.small ? null : { dataUrl: 'data:image/png;base64,YQ==' },
    } as unknown as CanvasActions;
    // This environment draws no canvas, so only the small picture is stood in for.
    return saveCurrentDocument({ ...actions, capturePhotoAtSave: taken => ({
      ...capturePhotoAtSave(taken, { compositor: compositorRef.current, savedSelections: undefined, tabId: 'source', holdsUnchanged: () => true, noteStoredVersion: vi.fn(), showToast }),
      ...(ownPicture ? {} : { thumbnail: photoWhileOpen(taken, actions).thumbnail }),
    }) });
  };
  return { card, save, saveFile: () => lifecycle.current.saveProject('photo.gimpshop'), showToast };
}
const photos = async () => (await loadProjectsStrict()).flatMap(project => project.documents);
/** Every stored pixel record and version, whether or not a project names it. */
const versions = async () => {
  const { listProjectSnapshotCasHashes } = await import('@/lib/library/projectDocuments');
  return [...await listProjectSnapshotCasHashes()].sort();
};

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  vi.stubGlobal('Blob', NodeBlob);
  clearProjectDocumentLinks();
  document = createDocument({ id: 'photo', name: 'Photo', width: 2, height: 2, layers: [createRasterLayer({ id: 'product', name: 'Product', width: 2, height: 2 })] });
  useLibraryStore.setState({ projects: [], hydrated: true });
  useEditorStore.getState().setDocument(document, { dirty: true });
  useEditorStore.setState({ hubOpen: false });
  useDocumentTabsStore.getState().publish([{ ...createEmptyDocumentTab('source'), kind: 'document', title: 'Photo', dirty: true,
    session: useEditorStore.getState().captureDocumentSession() }], 'source');
});
afterEach(() => {
  clearProjectDocumentLinks(); vi.mocked(downloadBlob).mockReset(); useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useEditorStore.setState(editor, true); useLibraryStore.setState(library, true); vi.unstubAllGlobals();
});

it.each([true, false])('stores nothing, says why, and saves normally once the card recovers (small picture refused: %s)', async (small) => {
  const { card, save, showToast } = app();
  card.small = small;
  for (let attempt = 0; attempt < 2; attempt += 1) expect(await save()).toBe(false);
  expect(showToast.mock.calls.map(([message, tone]) => [message, tone] as unknown)).toEqual([[COPY.pictureRefused, 'error'], [COPY.pictureRefused, 'error']]);
  expect(await photos()).toEqual([]);
  expect(await versions()).toEqual([]);

  card.refuses = false;
  expect(await save()).toBe(true);
  expect(await photos()).toHaveLength(1);
});

it.each([true, false])('leaves the earlier version as it was, and adds the new one once the card recovers (small picture refused: %s)', async (small) => {
  const { card, save, showToast } = app();
  card.small = small;
  card.refuses = false;
  expect(await save()).toBe(true);
  const before = await loadProjectsStrict(), stored = await versions();
  useEditorStore.setState({ document: { ...document, revision: document.revision + 1 } });

  card.refuses = true;
  expect(await save()).toBe(false);
  expect(showToast.mock.lastCall!.slice(0, 2)).toEqual([COPY.pictureRefused, 'error']);
  expect(await loadProjectsStrict()).toEqual(before);
  expect(await versions()).toEqual(stored);

  card.refuses = false;
  expect(await save()).toBe(true);
  expect((await photos())[0]!.versions).toHaveLength(1);
});

it.each(['card', 'device'])('keeps the 16 bits of a photo, and saves it in 8 with a word about it when the %s has no room for only those', async (which) => {
  const { estimateProjectSnapshotBytes, loadProjectDocumentSnapshotHeader, projectSnapshotStorageHeadroom } = await import('@/lib/library/projectDocuments');
  const stored = async () => {
    const { source } = (await photos())[0]!;
    const header = source.kind === 'snapshot' ? await loadProjectDocumentSnapshotHeader(source.tileDocumentId) : null;
    return { bitDepth: header?.document.bitDepth, layersIn16Bits: header?.layerDeepResourceIds?.size };
  };
  const { card, save, showToast } = app();
  card.refuses = false;
  const photo: Document = { ...document, id: which, bitDepth: 16 };
  useEditorStore.setState({ document: photo });
  expect(await save()).toBe(true);
  expect(await stored()).toEqual({ bitDepth: 16, layersIn16Bits: 1 });
  expect(showToast).not.toHaveBeenCalledWith(COPY.savedIn8Bit, 'info');

  card.edits += 1;
  const next = { ...photo, revision: photo.revision + 1 };
  if (which === 'card') card.refuses16Bits = true;
  else {
    const disk = { quota: 2 ** 30, usage: 0 };
    vi.stubGlobal('navigator', { userAgent: navigator.userAgent, storage: { estimate: async () => ({ ...disk }) } });
    // Room for the photo in 8 bits, and for no more.
    disk.usage = (await projectSnapshotStorageHeadroom())! - estimateProjectSnapshotBytes(next, 'editable');
  }
  useEditorStore.setState({ document: next });
  expect(await save()).toBe(true);
  expect(await stored()).toEqual({});
  expect(showToast).toHaveBeenCalledWith(COPY.savedIn8Bit, 'info');
});

it('still saves the whole photo to a project file while the card refuses', async () => {
  const { saveFile } = app();
  expect(await saveFile()).toBe(true);
  expect(downloadBlob).toHaveBeenCalledOnce();
  const file = unzipSync(new Uint8Array(await vi.mocked(downloadBlob).mock.calls[0]![0].arrayBuffer()));
  expect(Object.keys(file).filter(name => name.endsWith('.png'))).toHaveLength(1);
});

it('says that a photo is too large to save with its layers even while the graphics card refuses', async () => {
  document = createDocument({ id: 'photo', name: 'Photo', width: 6000, height: 4000,
    layers: Array.from({ length: 7 }, (_, at) => createRasterLayer({ id: `layer-${at}`, name: 'Layer', width: 6000, height: 4000 })) });
  useEditorStore.getState().setDocument(document, { dirty: true });
  useDocumentTabsStore.getState().publish([{ ...createEmptyDocumentTab('source'), kind: 'document', title: 'Photo', dirty: true,
    session: useEditorStore.getState().captureDocumentSession() }], 'source');
  const { save, showToast } = app(true);
  expect(await save()).toBe(false);
  expect(showToast.mock.lastCall!.slice(0, 2)).toEqual([COPY.tooLargeWithLayers, 'error']);
  expect(await versions()).toEqual([]);
});

it('says that a photo is too large for its layers, and does not blame the graphics card', async () => {
  const layers = ['a', 'b', 'c', 'd'].map(id => createRasterLayer({ id, name: id, width: 8660, height: 5773 }));
  document = createDocument({ id: 'photo', name: 'Photo', width: 8660, height: 5773, layers });
  useEditorStore.getState().setDocument(document, { dirty: true });
  const { card, save, showToast } = app();
  card.refuses = false;
  expect(await save()).toBe(false);
  expect(showToast.mock.lastCall!.slice(0, 2)).toEqual([COPY.tooLargeWithLayers, 'error']);
  expect(await photos()).toEqual([]);

  // Its small picture is still drawn: without one the save ends as a refusal of the graphics card.
  const captureCompositeSample = vi.fn(() => pixels(1));
  capturePhotoAtSave(document, { compositor: { captureCompositeSample } as unknown as Compositor, savedSelections: undefined, tabId: 'source',
    holdsUnchanged: () => true, noteStoredVersion: vi.fn(), showToast });
  expect(captureCompositeSample).toHaveBeenCalledOnce();
});

it('defers reading 50 MP layered photos on a >= 16 GB Mac instead of reading all layers at once, while refusing on web and 8 GB', async () => {
  const GIB = 1024 ** 3;
  const bigLayers = Array.from({ length: 5 }, (_, i) => createRasterLayer({ id: `l-${i}`, name: `Layer ${i}`, width: 8660, height: 5773 }));
  const bigDoc = createDocument({ id: 'big-50mp', name: 'Big 50MP', width: 8660, height: 5773, layers: bigLayers });
  const readLayer = vi.fn(() => pixels(1));
  const captureThumb = vi.fn(() => pixels(2));
  const fakeCompositor = {
    captureCompositeSample: captureThumb,
    readCompositePixelsSrgb: vi.fn(() => pixels(3)),
    readLayerPixelsSrgb: readLayer,
    readMaskPixelsSrgb: () => null,
    maskIsGone: () => false,
  } as unknown as Compositor;
  const ports = { compositor: fakeCompositor, savedSelections: undefined, tabId: 'source', holdsUnchanged: () => true, noteStoredVersion: vi.fn(), showToast: vi.fn() };

  try {
    // Browser: refuses without reading layers, still captures thumbnail so `store` reports capacity instead of graphics memory.
    const webCapture = capturePhotoAtSave(bigDoc, ports);
    expect(readLayer).not.toHaveBeenCalled();
    expect(captureThumb).toHaveBeenCalledTimes(1);
    await expect(webCapture.store()).rejects.toThrow(/too large/u);

    // 8 GB Mac: behaves identically to browser.
    resetDeviceMemoryForTests();
    installPlatformHost({ ...webPlatformHost, memory: { limits: async () => ({ ok: true, value: { deviceMemoryBytes: 8 * GIB, heapLimitBytes: 4 * GIB } }) } });
    await primeDeviceMemoryFromHost();
    const mac8Capture = capturePhotoAtSave(bigDoc, ports);
    expect(readLayer).not.toHaveBeenCalled();
    await expect(mac8Capture.store()).rejects.toThrow(/too large/u);

    // 32 GB Mac: defers reading layers to streaming `store` (never reads all 5 layers eagerly when capturePhotoAtSave returns).
    resetDeviceMemoryForTests();
    installPlatformHost({ ...webPlatformHost, memory: { limits: async () => ({ ok: true, value: { deviceMemoryBytes: 32 * GIB, heapLimitBytes: 4 * GIB } }) } });
    await primeDeviceMemoryFromHost();
    const mac32Capture = capturePhotoAtSave(bigDoc, { ...ports, holdsUnchanged: () => false });
    expect(readLayer).not.toHaveBeenCalled();
    // Streaming save checks `holdsUnchanged` before touching any layer texture and aborts cleanly if changed.
    await expect(mac32Capture.store()).rejects.toThrow(/changed/u);
    expect(readLayer).not.toHaveBeenCalled();
  } finally {
    installPlatformHost(webPlatformHost);
    resetDeviceMemoryForTests();
  }
});

it('keeps the pixels of a photo through a refused store, and lets them go once they are stored', async () => {
  const held: WeakRef<object>[] = [];
  const read = (value: number) => { const taken = pixels(value); held.push(new WeakRef(taken.data)); return taken; };
  const photo = capturePhotoAtSave(document, {
    compositor: { readCompositePixelsSrgb: () => read(149), readLayerPixelsSrgb: () => read(71) } as unknown as Compositor,
    savedSelections: undefined, tabId: 'source', holdsUnchanged: () => true, noteStoredVersion: vi.fn(), showToast: vi.fn(),
  });
  const library = await import('@/lib/library/projectDocuments');
  vi.stubGlobal('navigator', { userAgent: navigator.userAgent, storage: { estimate: async () => ({ quota: 1, usage: 1 }) } });
  await expect(photo.store()).rejects.toThrow();
  expect(await isLetGo(held[0]!)).toBe(false);

  vi.stubGlobal('navigator', { userAgent: navigator.userAgent, storage: { estimate: async () => ({ quota: 2 ** 30, usage: 0 }) } });
  const { tileDocumentId } = await photo.store();
  expect((await library.loadProjectDocumentSnapshotHeader(tileDocumentId))?.document.layers).toHaveLength(1);
  expect(held).toHaveLength(2);
  for (const buffer of held) expect(await isLetGo(buffer)).toBe(true);
  await expect(photo.store()).rejects.toThrow(/stored already/u);
});

it('keeps nothing of the saved project behind the button of its notice', async () => {
  const { card, save, showToast } = app();
  card.refuses = false;
  expect(await save()).toBe(true);
  expect(showToast.mock.lastCall![2]).toMatchObject({ label: COPY.viewProject });
  const project = new WeakRef(useLibraryStore.getState().projects[0]!);
  useLibraryStore.setState({ projects: [] });
  clearProjectDocumentLinks();
  expect(await isLetGo(project)).toBe(true);
});
