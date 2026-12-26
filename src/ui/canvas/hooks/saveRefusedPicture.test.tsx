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
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { clearProjectDocumentLinks } from '@/ui/projects/projectDocumentLinkage';
import { PROJECT_LINKED_COPY as COPY } from '@/ui/projects/projectLinkedCopy';
import { saveCurrentDocument } from '@/ui/projects/saveLinkedProjectDocument';
import { photoWhileOpen } from '@/ui/projects/savePhotoWhileOpen';
import { capturePhotoAtSave, warmPhotoReads } from './photoAtSave';
import { preloadProjectArchivePixels } from './preloadProjectArchivePixels';
import { useDocumentIO, useDocumentLifecycle, type DocumentIOPorts, type DocumentLifecyclePorts } from './useDocumentIO';

vi.mock('@/lib/export/exportFormats', async (original) => ({ ...await original<typeof import('@/lib/export/exportFormats')>(), downloadBlob: vi.fn() }));

const JsdomBlob = globalThis.Blob;
const editor = useEditorStore.getState(), library = useLibraryStore.getState();
const pixels = (value: number) => ({ width: 2, height: 2, data: new Uint8Array(16).fill(value) });
let document: Document;

/** The app's two saves over a card that refuses every area. `small`: the project's small picture is refused too. */
function app() {
  const card = { refuses: true, small: true };
  const compositorRef = { current: {
    readCompositePixelsSrgb: () => { if (card.refuses) throw new AdjustmentAreaRefusedError(); return pixels(149); },
    readLayerPixelsSrgb: () => pixels(71),
    readMaskPixelsSrgb: () => null,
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
      ...capturePhotoAtSave(taken, { compositor: compositorRef.current, tabId: 'source', holdsUnchanged: () => true, noteMaskLeftOut: vi.fn(), showToast }),
      thumbnail: photoWhileOpen(taken, actions).thumbnail,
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

it('still saves the whole photo to a project file while the card refuses', async () => {
  const { saveFile } = app();
  expect(await saveFile()).toBe(true);
  expect(downloadBlob).toHaveBeenCalledOnce();
  const file = unzipSync(new Uint8Array(await vi.mocked(downloadBlob).mock.calls[0]![0].arrayBuffer()));
  expect(Object.keys(file).filter(name => name.endsWith('.png'))).toHaveLength(1);
});

it('captures the save thumbnail synchronously before returning so immediate post-save strokes or tab disposal cannot alter it', async () => {
  let pixelValue = 42;
  let disposed = false;
  const captureCompositeSample = vi.fn(() => (disposed ? null : pixels(pixelValue)));
  const captureCompositeSampleAsync = vi.fn(async () => {
    await Promise.resolve();
    return disposed ? null : pixels(pixelValue);
  });
  const compositor = {
    loadAsyncReadback: vi.fn(async () => true),
    captureCompositeSample,
    captureCompositeSampleAsync,
    readCompositePixelsSrgbAsync: vi.fn(() => Promise.resolve(pixels(pixelValue))),
    readLayerPixelsSrgbAsync: vi.fn(() => Promise.resolve(pixels(pixelValue))),
    readMaskPixelsSrgbAsync: vi.fn(() => Promise.resolve(null)),
    maskIsGone: () => false,
  } as unknown as Compositor;

  const encodedPixels: Uint8ClampedArray[] = [];
  vi.stubGlobal('ImageData', class {
    constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {}
  });
  const getContextSpy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    putImageData: (imageData: { data: Uint8ClampedArray }) => { encodedPixels.push(imageData.data); },
    getImageData: () => ({ data: new Uint8ClampedArray(16).fill(255) }),
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  const toBlobSpy = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb, type) => {
    cb(new JsdomBlob(['webp'], { type: type ?? 'image/webp' }));
  });
  try {
    await warmPhotoReads(compositor);
    const photo = capturePhotoAtSave(document, {
      compositor,
      tabId: 'source',
      holdsUnchanged: () => true,
      noteMaskLeftOut: vi.fn(),
      showToast: vi.fn(),
    });
    // Mutate and dispose synchronously right after Cmd+S returns.
    pixelValue = 250;
    disposed = true;

    expect(captureCompositeSample).toHaveBeenCalledOnce();
    expect(captureCompositeSampleAsync).not.toHaveBeenCalled();
    expect(await photo.thumbnail()).toMatch(/^data:image\/webp;base64,/);
    expect(encodedPixels[0]?.[0]).toBe(42);
  } finally {
    getContextSpy.mockRestore();
    toBlobSpy.mockRestore();
  }
});

it('preloads multi-layer 24 MP project archive pixels sequentially with at most one PBO readback in flight', async () => {
  const layers = [
    { ...createRasterLayer({ id: 'l1', name: 'One', width: 2000, height: 1500 }), hasMask: true },
    { ...createRasterLayer({ id: 'l2', name: 'Two', width: 2000, height: 1500 }), hasMask: true },
    createRasterLayer({ id: 'l3', name: 'Three', width: 2000, height: 1500 }),
  ];
  const big = createDocument({ id: 'big', name: 'Big', width: 2000, height: 1500, layers });
  let inFlight = 0;
  let maxInFlight = 0;
  const nextRead = async () => {
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await Promise.resolve();
    inFlight -= 1;
    return pixels(99);
  };
  const compositor = {
    readLayerPixelsSrgbAsync: vi.fn(nextRead),
    readMaskPixelsSrgbAsync: vi.fn(nextRead),
  } as unknown as Compositor;

  const preloaded = await preloadProjectArchivePixels(compositor, big);
  expect(maxInFlight).toBe(1);
  expect(preloaded?.layers.size).toBe(3);
  expect(preloaded?.masks.size).toBe(2);

  // Stops early if the save source becomes stale mid-preload.
  let reads = 0;
  const stale = await preloadProjectArchivePixels(compositor, big, () => {
    reads += 1;
    return reads <= 1;
  });
  expect(stale).toBeNull();
});
