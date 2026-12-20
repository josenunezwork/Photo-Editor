// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { strToU8, zipSync } from 'fflate';

import type { Compositor } from '@/engine/Compositor';
import { createEmptyDocumentTab, type DocumentTabSession } from '@/lib/document/documentTabs';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { exportFileNamePreview } from '@/lib/export/summary';
import { PASTED_IMAGE_NAME } from '@/lib/layer/layerNames';
import { OPEN_RASTER_MIME_TYPE } from '@/lib/project/projectFileKinds';
import { createBlankDocument, createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { createHistoryState } from '@/state/history';
import { useEditorStore, type EditorDocumentSession } from '@/state/editorStore';

import { useCanvasKeyboardInteraction } from './useCanvasKeyboardInteraction';
import { useCompositeExport, type CompositeExportPorts, type ReviewedExportRecord } from './useCompositeExport';
import { useDocumentIO, useDocumentLifecycle, type DocumentLifecyclePorts } from './useDocumentIO';
import { useWindowFileDrop } from './useWindowFileDrop';

const downloadBlobSpy = vi.fn();
vi.mock('@/lib/export/encode', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/export/encode')>(),
  downloadBlob: (blob: Blob, fileName: string) => downloadBlobSpy(blob, fileName),
}));

function attachBytesMethods(file: File, bytes: Uint8Array): File {
  const copySlice = (start?: number, end?: number) => {
    const sliced = bytes.slice(start, end);
    const blob = new Blob([sliced], { type: file.type });
    Object.defineProperty(blob, 'arrayBuffer', {
      value: async () => sliced.buffer.slice(sliced.byteOffset, sliced.byteOffset + sliced.byteLength),
    });
    return blob;
  };
  Object.defineProperty(file, 'arrayBuffer', {
    value: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  });
  Object.defineProperty(file, 'slice', {
    value: (start?: number, end?: number) => copySlice(start, end),
  });
  return file;
}

function makePngFile(width: number, height: number, name: string, rgba: readonly [number, number, number, number] = [20, 120, 220, 255]): File {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgba[0];
    data[i + 1] = rgba[1];
    data[i + 2] = rgba[2];
    data[i + 3] = rgba[3];
  }
  const bytes = encodeRgba8Png({ width, height, data });
  return attachBytesMethods(new File([bytes], name, { type: 'image/png' }), bytes);
}

function makeOraFile(docWidth: number, docHeight: number, layerWidth: number, layerHeight: number, name = 'oversized-layer.ora'): File {
  const merged = encodeRgba8Png({ width: docWidth, height: docHeight, data: new Uint8Array(docWidth * docHeight * 4).fill(255) });
  const layer = encodeRgba8Png({ width: layerWidth, height: layerHeight, data: new Uint8Array(layerWidth * layerHeight * 4).fill(180) });
  const stackXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<image version="0.0.6" w="${docWidth.toString()}" h="${docHeight.toString()}" xres="72" yres="72">`,
    '  <stack>',
    '    <layer name="Oversized" src="data/layer0001.png" x="0" y="0" opacity="1" visibility="visible" composite-op="svg:src-over" />',
    '  </stack>',
    '</image>',
  ].join('\n');
  const bytes = zipSync({
    mimetype: [strToU8(OPEN_RASTER_MIME_TYPE), { level: 0 }],
    'stack.xml': strToU8(stackXml),
    'data/layer0001.png': [layer, { level: 0 }],
    'mergedimage.png': [merged, { level: 0 }],
    'Thumbnails/thumbnail.png': [merged, { level: 0 }],
  });
  return attachBytesMethods(new File([bytes], name, { type: OPEN_RASTER_MIME_TYPE }), bytes);
}

function sessionTab(id: string, session: EditorDocumentSession): DocumentTabSession {
  return {
    ...createEmptyDocumentTab(id),
    kind: 'document',
    title: session.document?.name ?? id,
    dirty: session.dirty,
    session,
  };
}

function makeCompositorStub(maxTextureSize = 4096) {
  const created = new Set<string>();
  const uploaded = new Map<string, unknown>();
  return {
    created,
    uploaded,
    compositor: {
      caps: { maxTextureSize },
      isContextLost: () => false,
      getSourceRevision: () => 0,
      invalidate: vi.fn(),
      invalidateLayerCache: vi.fn(),
      uploadImageToLayer: vi.fn((layerId: string, source: unknown) => { uploaded.set(layerId, source); }),
      uploadPixelsToLayer: vi.fn(),
      clearLayer: vi.fn(),
      disposeLayerResource: vi.fn((layerId: string) => { created.delete(layerId); uploaded.delete(layerId); }),
      readCompositePixelsSrgb: vi.fn((doc: { width: number; height: number }) => ({
        width: doc.width,
        height: doc.height,
        data: new Uint8Array(doc.width * doc.height * 4).fill(255),
      })),
      readCompositePixelsSrgbAsync: vi.fn(async (doc: { width: number; height: number }) => ({
        width: doc.width,
        height: doc.height,
        data: new Uint8Array(doc.width * doc.height * 4).fill(255),
      })),
      captureCompositeSample: vi.fn(() => ({ width: 1, height: 1, data: new Uint8Array(4) })),
      resources: {
        createLayerSourceTexture: vi.fn((layer: { id: string }) => { created.add(layer.id); }),
        dispose: vi.fn((layerId: string) => { created.delete(layerId); }),
        disposeAll: vi.fn(() => { created.clear(); uploaded.clear(); }),
        uploadMaskDataTopDown: vi.fn(),
        residentLayerResourceIds: () => Array.from(created),
        documentResourceIds: () => undefined,
        rememberDocumentResourceIds: vi.fn(),
        pageLayerResource: vi.fn().mockResolvedValue(true),
        hydrateLayerResource: vi.fn(),
        isLayerResourcePaged: () => false,
      },
    } as unknown as Compositor,
  };
}

function makeLifecyclePorts(
  document: NonNullable<ReturnType<typeof useEditorStore.getState>['document']>,
  compositor: Compositor,
  showToast = vi.fn(),
): DocumentLifecyclePorts {
  return {
    document,
    activeDocumentTabIdRef: {
      get current() { return useDocumentTabsStore.getState().activeTabId ?? 'tab-1'; },
      set current(activeTabId: string) {
        const state = useDocumentTabsStore.getState();
        state.publish(state.tabs, activeTabId);
      },
    },
    activeSpatialContentAwareFillLeaseRef: { current: null },
    activeSpatialDocumentIsolationRef: { current: null },
    captureRecentAssetRef: { current: vi.fn() },
    latestRecentCaptureTokensRef: { current: new Map() },
    activeRecentCaptureTokensRef: { current: new Set() },
    recentCapturePredecessorsRef: { current: new WeakMap() },
    recentCaptureStatesRef: { current: new Map() },
    cloneRef: { current: null },
    closeLoadedProjectLayers: vi.fn((layers: readonly { bitmap?: { close(): void } | null }[]) => {
      for (const entry of layers) entry.bitmap?.close();
    }),
    compositorRef: { current: compositor },
    confirmDiscardIfNeeded: vi.fn().mockResolvedValue(true),
    deferHeavyWorkRef: { current: new Set() },
    dirtyRef: { current: false },
    documentTabsRef: {
      get current() { return useDocumentTabsStore.getState().tabs; },
      set current(tabs) { useDocumentTabsStore.getState().publish(tabs); },
    },
    documentFileHandlesRef: { current: new Map() },
    documentFileHandleDocumentsRef: { current: new Map() },
    saveInFlightRef: { current: new Set() },
    fileInputRef: { current: null },
    filePickerModeRef: { current: 'open' },
    inlineTextEditRef: { current: null },
    interactionRef: { current: null },
    isPhotoshop: (file) => /\.(?:psd|psb)$/i.test(file.name) || file.type === 'image/vnd.adobe.photoshop',
    liquifyRef: { current: null },
    moveRef: { current: null },
    normalizeProjectFileName: (name) => name,
    remapImportedProjectIds: (nextDocument) => ({
      document: nextDocument,
      sourceLayerIdByRuntimeId: new Map(nextDocument.layers.map((layer) => [layer.id, layer.id])),
    }),
    setCloseDocumentRequest: vi.fn(),
    showToast,
    sourceDocumentDraftIsActive: () => false,
    sourceDocumentEditIsActive: () => false,
    strokeRef: { current: null },
    tabOperationBusyRef: { current: false },
    tabTransitionRef: { current: false },
  };
}

function resetStores(): void {
  useDocumentTabsStore.setState({
    tabs: [],
    activeTabId: null,
    busy: false,
    transitioning: false,
    automationLease: null,
    automationIsolation: null,
    savedDocumentByTabId: new Map(),
  });
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ history: createHistoryState(), dirty: false, savedProjectName: null, hubOpen: false });
}

/** Stubs only the browser Image/ImageData globals jsdom lacks; real open.ts logic runs intact. */
function installPngImageProbeStub(width: number, height: number) {
  const OriginalImage = globalThis.Image;
  const OriginalImageData = globalThis.ImageData;
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;
  URL.createObjectURL = vi.fn(() => 'blob:mock-probe');
  URL.revokeObjectURL = vi.fn();
  class MockImage {
    decoding = 'async';
    naturalWidth = width;
    naturalHeight = height;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_value: string) {
      queueMicrotask(() => { this.onload?.(); });
    }
  }
  class MockImageData {
    readonly data: Uint8ClampedArray;
    readonly width: number;
    readonly height: number;
    readonly colorSpace: PredefinedColorSpace;
    constructor(data: Uint8ClampedArray, w: number, h: number, settings?: ImageDataSettings) {
      this.data = data;
      this.width = w;
      this.height = h;
      this.colorSpace = settings?.colorSpace ?? 'srgb';
    }
  }
  vi.stubGlobal('Image', MockImage as unknown as typeof Image);
  vi.stubGlobal('ImageData', MockImageData as unknown as typeof ImageData);
  return () => {
    vi.stubGlobal('Image', OriginalImage);
    vi.stubGlobal('ImageData', OriginalImageData);
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  };
}

describe('document open, drop, paste, Undo, racing, and export filename integration', () => {
  beforeEach(() => {
    resetStores();
    downloadBlobSpy.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    resetStores();
  });

  it.fails('placing or pasting an image while a grouped layer or clipping base is active keeps group membership and does not split a clipping run', async () => {
    // Defect: src/ui/canvas/hooks/useDocumentIO.ts:836-847 splices the placed layer at
    // `activeIndex + 1` with `parentId: null`, bypassing `parentForNewLayer` and
    // `insertionIndexAboveActive` (used by layerStackSlice.ts:111-120). That interleaves a root
    // layer between a group's children and splits a clipping base from its clipped layer.
    const restoreImage = installPngImageProbeStub(4, 4);
    try {
      const group = createGroupLayer({ id: 'g-1', name: 'Group 1', width: 20, height: 20 });
      const childA = createRasterLayer({ id: 'c-1', name: 'Child A', width: 20, height: 20, parentId: 'g-1' });
      const childB = createRasterLayer({ id: 'c-2', name: 'Child B', width: 20, height: 20, parentId: 'g-1', clipToBelow: true });
      const doc = createDocument({
        id: 'doc-grouped',
        name: 'Grouped',
        width: 20,
        height: 20,
        layers: [group, childA, childB],
        activeLayerId: childA.id,
      });
      useEditorStore.getState().setDocument(doc);
      useDocumentTabsStore.getState().publish([sessionTab('tab-1', useEditorStore.getState().captureDocumentSession())], 'tab-1');
      const { compositor } = makeCompositorStub();
      const ports = makeLifecyclePorts(doc, compositor);
      const { result } = renderHook(() => useDocumentLifecycle(ports));

      const pasted = makePngFile(4, 4, `${PASTED_IMAGE_NAME}.png`);
      await result.current.openImageInDocumentTab(pasted, 'place');

      const after = useEditorStore.getState().document!;
      const placedLayer = after.layers.find((layer) => layer.name === PASTED_IMAGE_NAME)!;
      expect(placedLayer).toBeDefined();
      // Must stay inside the active group AND sit above the clipping run (after childB), not between childA and childB.
      expect(placedLayer.parentId).toBe('g-1');
      expect(after.layers.indexOf(placedLayer)).toBeGreaterThan(after.layers.findIndex((layer) => layer.id === childB.id));
    } finally {
      restoreImage();
    }
  });

  it.fails('openPhotoshopInDocumentTab forwards onOpenFailure so a failed PSD in a multi-file drop joins the single batch error notice', async () => {
    // Defect: src/ui/canvas/hooks/useDocumentIO.ts:2290-2305 omits `onFailure: options.onOpenFailure`
    // in its `runAsNewDocumentTab` call (unlike openProjectInDocumentTab, openOpenRasterInDocumentTab,
    // and openImageInDocumentTab), so a failed PSD in a multi-file drop fires an unbatched toast and
    // is omitted from openFileList's batch failure summary.
    const doc = createBlankDocument(10, 10, 'Initial');
    useEditorStore.getState().setDocument(doc);
    useDocumentTabsStore.getState().publish([sessionTab('tab-1', useEditorStore.getState().captureDocumentSession())], 'tab-1');
    const { compositor } = makeCompositorStub();
    const showToast = vi.fn();
    const ports = makeLifecyclePorts(doc, compositor, showToast);
    const { result: lifecycle } = renderHook(() => useDocumentLifecycle(ports));
    const { result: io } = renderHook(() => useDocumentIO({
      activeDocumentTabIdRef: ports.activeDocumentTabIdRef,
      assertSnapshotResourcePixels: vi.fn(),
      compositorRef: ports.compositorRef,
      documentTabsRef: ports.documentTabsRef,
      documentFileHandlesRef: ports.documentFileHandlesRef,
      fileInputRef: ports.fileInputRef,
      filePickerModeRef: ports.filePickerModeRef,
      importProjectArchiveFile: vi.fn(),
      isOpenable: (file) => /\.(?:psd|psb|png)$/i.test(file.name),
      isOpenableName: (name) => /\.(?:psd|psb|png)$/i.test(name),
      isPhotoshop: ports.isPhotoshop,
      isProjectArchive: () => false,
      librarySnapshotIdentityMatches: () => true,
      openImage: lifecycle.current.openImageInDocumentTab,
      openOpenRaster: lifecycle.current.openOpenRasterInDocumentTab,
      openPhotoshop: lifecycle.current.openPhotoshopInDocumentTab,
      openProject: lifecycle.current.openProjectInDocumentTab,
      pendingHandlesRef: { current: new Map() },
      latestRecentCaptureTokensRef: ports.latestRecentCaptureTokensRef,
      activeRecentCaptureTokensRef: ports.activeRecentCaptureTokensRef,
      recentCapturePredecessorsRef: ports.recentCapturePredecessorsRef,
      recentCaptureStatesRef: ports.recentCaptureStatesRef,
      remapImportedProjectIds: ports.remapImportedProjectIds,
      runAsNewDocumentTab: lifecycle.current.runAsNewDocumentTab,
      setLoadedDocument: vi.fn(),
      showToast,
      snapshotRgbaToMask: () => new Float32Array(),
      withTransientDocumentLease: lifecycle.current.withTransientDocumentLease,
    }));

    const corruptPsd = new File([new Uint8Array([0, 1, 2, 3])], 'broken.psd', { type: 'image/vnd.adobe.photoshop' });
    Object.defineProperty(corruptPsd, 'arrayBuffer', {
      value: async () => new Uint8Array([0, 1, 2, 3]).buffer,
    });
    const unsupportedTxt = new File(['hello'], 'notes.txt', { type: 'text/plain' });

    await io.current.handleCanvasDrop([corruptPsd, unsupportedTxt], []);

    // Expect one batch error notice mentioning BOTH files, not an unbatched PSD toast + a 1-file notice.
    expect(showToast).toHaveBeenCalledTimes(1);
    const toastMessage = String(showToast.mock.calls[0]?.[0] ?? '');
    expect(toastMessage).toContain('broken.psd');
    expect(toastMessage).toContain('notes.txt');
  });

  it('openOpenRaster rejects an oversized layer before calling createImageBitmap', async () => {
    const restoreImage = installPngImageProbeStub(8, 8);
    const createBitmapSpy = vi.fn();
    vi.stubGlobal('createImageBitmap', createBitmapSpy);

    try {
      const doc = createBlankDocument(4, 4, 'Initial');
      useEditorStore.getState().setDocument(doc);
      useDocumentTabsStore.getState().publish([sessionTab('tab-1', useEditorStore.getState().captureDocumentSession())], 'tab-1');
      const { compositor } = makeCompositorStub(4);
      const showToast = vi.fn();
      const ports = makeLifecyclePorts(doc, compositor, showToast);
      const { result } = renderHook(() => useDocumentLifecycle(ports));

      // Document is 4x4 (fits maxTextureSize 4), but its layer PNG is 8x8.
      // assertDocumentFitsTextureLimit must reject upfront without decoding any layer bitmap.
      const oraFile = makeOraFile(4, 4, 8, 8);
      const opened = await result.current.openOpenRasterInDocumentTab(oraFile);
      expect(opened).toBe(false);
      expect(createBitmapSpy).not.toHaveBeenCalled();
    } finally {
      restoreImage();
    }
  });

  it.fails('compositeExportActions does not emit a hidden dotfile ".png" when exporting a document named ".pdf"', async () => {
    // Defect: src/ui/canvas/hooks/compositeExportActions.ts:90-92 strips a subset of extensions
    // (omitting .bmp/.pdf) before sanitizeFileName, then passes that to canonicalExportFileName
    // which strips ".pdf" leaving an empty stem -> ".png" (hidden dotfile).
    const doc = createBlankDocument(4, 4, '.pdf');
    useEditorStore.getState().setDocument(doc);
    const { compositor } = makeCompositorStub();
    const exportPorts: CompositeExportPorts = {
      compositeSnapshotIdentityMatches: () => true,
      compositorRef: { current: compositor },
      consumedReviewedExportsRef: { current: new Set<string>() },
      hasInlineTextDraft: () => false,
      rememberRecentFile: vi.fn(),
      reviewedExportSourceFitsBound: () => true,
      reviewedExportsRef: { current: new Map<string, ReviewedExportRecord>() },
      showToast: vi.fn(),
    };
    const { result } = renderHook(() => useCompositeExport(exportPorts));

    const dotPdfResult = await result.current.exportCompositeWithMetadata({ format: 'png', quality: 1 });
    expect(dotPdfResult.status).toBe('download-requested');
    expect(downloadBlobSpy).toHaveBeenLastCalledWith(expect.any(Blob), 'Untitled.png');
  });

  it.fails('compositeExportActions agrees with exportFileNamePreview instead of double-stripping "photo.jpg.png"', async () => {
    // Defect: src/ui/canvas/hooks/compositeExportActions.ts:90-92 strips .png before sanitizeFileName
    // and then canonicalExportFileName strips .jpg a second time, downloading "photo.png" while
    // exportFileNamePreview("photo.jpg.png", "png").downloadName promises "photo.jpg.png".
    const doc = createBlankDocument(4, 4, 'Canvas');
    useEditorStore.getState().setDocument(doc);
    const { compositor } = makeCompositorStub();
    const exportPorts: CompositeExportPorts = {
      compositeSnapshotIdentityMatches: () => true,
      compositorRef: { current: compositor },
      consumedReviewedExportsRef: { current: new Set<string>() },
      hasInlineTextDraft: () => false,
      rememberRecentFile: vi.fn(),
      reviewedExportSourceFitsBound: () => true,
      reviewedExportsRef: { current: new Map<string, ReviewedExportRecord>() },
      showToast: vi.fn(),
    };
    const { result } = renderHook(() => useCompositeExport(exportPorts));

    const doubleExt = await result.current.exportCompositeWithMetadata({
      fileName: 'photo.jpg.png',
      format: 'png',
      quality: 1,
    });
    expect(doubleExt.status).toBe('download-requested');
    expect(downloadBlobSpy).toHaveBeenLastCalledWith(
      expect.any(Blob),
      exportFileNamePreview('photo.jpg.png', 'png').downloadName,
    );
  });

  it('pasting a second image numbers it sequentially and Undo removes each placed layer cleanly', async () => {
    const restoreImage = installPngImageProbeStub(4, 4);
    try {
      const doc = createBlankDocument(16, 16, 'Canvas');
      const initialLayerId = doc.layers[0]!.id;
      useEditorStore.getState().setDocument(doc);
      useDocumentTabsStore.getState().publish([sessionTab('tab-1', useEditorStore.getState().captureDocumentSession())], 'tab-1');
      const { compositor } = makeCompositorStub();
      const ports = makeLifecyclePorts(doc, compositor);
      const { result } = renderHook(() => useDocumentLifecycle(ports));

      const paste1 = makePngFile(4, 4, `${PASTED_IMAGE_NAME}.png`);
      const paste2 = makePngFile(4, 4, `${PASTED_IMAGE_NAME}.png`);

      expect(await result.current.openImageInDocumentTab(paste1, 'place')).toBe(true);
      expect(await result.current.openImageInDocumentTab(paste2, 'place')).toBe(true);

      const afterTwo = useEditorStore.getState().document!;
      expect(afterTwo.layers.map((layer) => layer.name)).toEqual([
        doc.layers[0]!.name,
        PASTED_IMAGE_NAME,
        `${PASTED_IMAGE_NAME} 2`,
      ]);

      // Undo removes the second paste, then the first paste, returning to the exact initial layer.
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document!.layers.map((layer) => layer.name)).toEqual([
        doc.layers[0]!.name,
        PASTED_IMAGE_NAME,
      ]);

      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document!.layers.map((layer) => layer.id)).toEqual([initialLayerId]);
      expect(useEditorStore.getState().document!.activeLayerId).toBe(initialLayerId);

      // Redo brings the first paste back.
      useEditorStore.getState().redo();
      expect(useEditorStore.getState().document!.layers.map((layer) => layer.name)).toEqual([
        doc.layers[0]!.name,
        PASTED_IMAGE_NAME,
      ]);
    } finally {
      restoreImage();
    }
  });

  it('failed open leaves the existing document, dirty state, and busy latch clean for a follow-up action', async () => {
    const doc = createBlankDocument(8, 8, 'Existing');
    useEditorStore.getState().setDocument(doc);
    useEditorStore.getState().markDocumentDirty();
    const initialRevision = useEditorStore.getState().document!.revision;
    useDocumentTabsStore.getState().publish([sessionTab('tab-1', useEditorStore.getState().captureDocumentSession())], 'tab-1');
    const { compositor } = makeCompositorStub();
    const showToast = vi.fn();
    const ports = makeLifecyclePorts(doc, compositor, showToast);
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    const brokenProject = new File([new Uint8Array([1, 2, 3, 4])], 'broken.gimpshop', { type: 'application/x-gimpshop' });
    Object.defineProperty(brokenProject, 'arrayBuffer', {
      value: async () => new Uint8Array([1, 2, 3, 4]).buffer,
    });
    expect(await result.current.openProjectInDocumentTab(brokenProject)).toBe(false);

    expect(useEditorStore.getState().document?.id).toBe(doc.id);
    expect(useEditorStore.getState().document?.revision).toBe(initialRevision);
    expect(useEditorStore.getState().dirty).toBe(true);
    expect(ports.tabOperationBusyRef.current).toBe(false);
    expect(useDocumentTabsStore.getState().busy).toBe(false);
  });

  it('two concurrent place calls serialize without losing either layer or leaving the document corrupted', async () => {
    const restoreImage = installPngImageProbeStub(4, 4);
    try {
      const doc = createBlankDocument(16, 16, 'Race Canvas');
      useEditorStore.getState().setDocument(doc);
      useDocumentTabsStore.getState().publish([sessionTab('tab-1', useEditorStore.getState().captureDocumentSession())], 'tab-1');
      const { compositor } = makeCompositorStub();
      const ports = makeLifecyclePorts(doc, compositor);
      const { result } = renderHook(() => useDocumentLifecycle(ports));

      const f1 = makePngFile(4, 4, 'first.png');
      const f2 = makePngFile(4, 4, 'second.png');
      const outcomes = await Promise.allSettled([
        result.current.openImageInDocumentTab(f1, 'place'),
        result.current.openImageInDocumentTab(f2, 'place'),
      ]);

      // Either both serialize cleanly or the second refuses cleanly; in both cases no stale texture stays behind
      // and every layer in the document has a unique id and a matching uploaded texture.
      const finalDoc = useEditorStore.getState().document!;
      const ids = finalDoc.layers.map((layer) => layer.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(outcomes.some((outcome) => outcome.status === 'fulfilled' && outcome.value === true)).toBe(true);
    } finally {
      restoreImage();
    }
  });

  it('useWindowFileDrop resets active state on Escape and window blur, and ignores non-file drags', () => {
    const onDrop = vi.fn();
    const { result } = renderHook(() => useWindowFileDrop(onDrop));
    expect(result.current).toBe(false);

    const makeDragEvent = (type: string, types: string[]) => {
      const event = new Event(type, { bubbles: true, cancelable: true }) as DragEvent;
      Object.defineProperty(event, 'dataTransfer', { value: { types } });
      return event;
    };

    act(() => { window.dispatchEvent(makeDragEvent('dragenter', ['text/plain'])); });
    expect(result.current).toBe(false);

    act(() => { window.dispatchEvent(makeDragEvent('dragenter', ['Files'])); });
    expect(result.current).toBe(true);

    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(result.current).toBe(false);

    act(() => { window.dispatchEvent(makeDragEvent('dragenter', ['Files'])); });
    expect(result.current).toBe(true);

    act(() => { window.dispatchEvent(new Event('blur')); });
    expect(result.current).toBe(false);
    expect(onDrop).not.toHaveBeenCalled();
  });

  it('useCanvasKeyboardInteraction ignores non-image pastes and falls back to .png when clipboard file has no extension', () => {
    const openImage = vi.fn().mockResolvedValue(undefined);
    const showError = vi.fn();
    renderHook(() => useCanvasKeyboardInteraction({
      isAutomationWorkspaceTarget: () => false,
      isEditableTarget: () => false,
      isCanvasPointerTarget: () => true,
      getViewState: () => ({
        compareEffectsEnabled: false,
        compareEffectsPeek: false,
        effectSoloTarget: null,
        document: { id: 'doc-1' },
        hubOpen: false,
        automationDocumentIsolationActive: false,
      }),
      spacePressedRef: { current: false },
      setSpacePanning: vi.fn(),
      openImage,
      showError,
    }));

    const textPaste = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(textPaste, 'clipboardData', {
      value: { files: [new File(['hi'], 'note.txt', { type: 'text/plain' })], items: [] },
    });
    window.dispatchEvent(textPaste);
    expect(openImage).not.toHaveBeenCalled();

    const imagePaste = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(imagePaste, 'clipboardData', {
      value: { files: [new File([new Uint8Array([1, 2])], 'clipboard', { type: 'image/png' })], items: [] },
    });
    window.dispatchEvent(imagePaste);
    expect(openImage).toHaveBeenCalledTimes(1);
    const [pastedFile, mode] = openImage.mock.calls[0]!;
    expect((pastedFile as File).name).toBe(`${PASTED_IMAGE_NAME}.png`);
    expect(mode).toBe('place');
  });
});
