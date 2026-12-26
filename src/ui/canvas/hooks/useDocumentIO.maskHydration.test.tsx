// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentIO, useDocumentLifecycle, type DocumentIOPorts, type DocumentLifecyclePorts } from './useDocumentIO';

const mocks = vi.hoisted(() => ({
  parsePhotoshop: vi.fn(),
  parseNative: vi.fn(),
  decodeMask: vi.fn(),
  loadProjectDocuments: vi.fn(),
}));

vi.mock('@/lib/project/photoshop', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/project/photoshop')>(),
  parsePhotoshopBuffer: mocks.parsePhotoshop,
}));
vi.mock('@/lib/project/gimpshop', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/project/gimpshop')>(),
  parseGimpshopProject: mocks.parseNative,
  projectAssetBlob: () => new Blob(),
}));
vi.mock('@/lib/export/exportFormats', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/export/exportFormats')>(),
  decodeBlobToImageData: mocks.decodeMask,
}));
vi.mock('@/lib/library/projectDocumentAccess', () => ({ loadProjectDocuments: mocks.loadProjectDocuments }));

const width = 3;
const height = 2;
const coverage = Float32Array.from([0, 64 / 255, 1, 192 / 255, 32 / 255, 128 / 255]);
const rgba = Uint8Array.from([0, 64, 255, 192, 32, 128].flatMap(value => [value, value, value, 255]));

function fixture() {
  const layer = createRasterLayer({ id: 'layer', name: 'Asymmetric mask', width, height, hasMask: true });
  const document = createDocument({ id: 'document', name: 'Masked', width, height, layers: [layer], activeLayerId: layer.id });
  const uploadMaskDataTopDown = vi.fn();
  const uploadMaskData = vi.fn();
  const compositor = {
    caps: { maxTextureSize: 4096 },
    resources: {
      disposeAll: vi.fn(), createLayerSourceTexture: vi.fn(), ensureLayerSourceTexture: vi.fn(), updateSelectionTexture: vi.fn(),
      uploadMaskDataTopDown, uploadMaskData,
    },
    uploadPixelsToLayer: vi.fn(), uploadImageToLayer: vi.fn(), clearLayer: vi.fn(),
    invalidate: vi.fn(), disposeLayerResource: vi.fn(),
  };
  const remapImportedProjectIds = (value: typeof document) => ({
    document: value,
    sourceLayerIdByRuntimeId: new Map(value.layers.map(entry => [entry.id, entry.id])),
  });
  return { layer, document, compositor, remapImportedProjectIds, uploadMaskDataTopDown, uploadMaskData };
}

function lifecyclePorts(f: ReturnType<typeof fixture>): DocumentLifecyclePorts {
  return {
    document: f.document,
    activeDocumentTabIdRef: { current: 'source' },
    activeSpatialContentAwareFillLeaseRef: { current: null }, activeSpatialDocumentIsolationRef: { current: null },
    captureRecentAssetRef: { current: vi.fn() }, latestRecentCaptureTokensRef: { current: new Map() },
    activeRecentCaptureTokensRef: { current: new Set() }, recentCapturePredecessorsRef: { current: new WeakMap() },
    recentCaptureStatesRef: { current: new Map() }, closeLoadedProjectLayers: vi.fn(),
    compositorRef: { current: f.compositor } as unknown as DocumentLifecyclePorts['compositorRef'],
    confirmDiscardIfNeeded: vi.fn().mockResolvedValue(true), deferHeavyWorkRef: { current: new Set() }, dirtyRef: { current: false },
    documentTabsRef: { current: [] }, documentFileHandlesRef: { current: new Map() },
    documentFileHandleDocumentsRef: { current: new Map() }, saveInFlightRef: { current: new Set() },
    fileInputRef: { current: null }, filePickerModeRef: { current: 'open' }, inlineTextEditRef: { current: null },
    interactionRef: { current: null }, liquifyRef: { current: null }, moveRef: { current: null },
    cloneRef: { current: null }, strokeRef: { current: null }, isPhotoshop: () => true,
    normalizeProjectFileName: name => name, remapImportedProjectIds: f.remapImportedProjectIds,
    setCloseDocumentRequest: vi.fn(), showToast: vi.fn(), sourceDocumentDraftIsActive: () => false,
    sourceDocumentEditIsActive: () => false, tabOperationBusyRef: { current: false }, tabTransitionRef: { current: false },
  };
}

function inputFile(name: string): File {
  const file = new File(['source'], name, { type: 'application/octet-stream' });
  Object.defineProperty(file, 'arrayBuffer', { value: async () => Uint8Array.of(1, 2, 3).buffer });
  return file;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  useEditorStore.getState().setDocument(null);
});

describe('persisted mask hydration entry points', () => {
  it('passes decoded Photoshop coverage through the canonical upload', async () => {
    const f = fixture();
    mocks.parsePhotoshop.mockReturnValueOnce({
      document: f.document,
      layerAssets: { layer: { width, height, data: new Uint8Array(width * height * 4) } },
      maskAssets: { layer: { width, height, data: coverage } }, warnings: [],
    });
    const { result } = renderHook(() => useDocumentLifecycle(lifecyclePorts(f)));

    await result.current.openPhotoshop(inputFile('masked.psd'), { recordRecent: false });

    expect(f.uploadMaskDataTopDown).toHaveBeenCalledExactlyOnceWith('layer', width, height, coverage);
    expect(f.uploadMaskData).not.toHaveBeenCalled();
  });

  function openMaskedGroup(f: ReturnType<typeof fixture>, mask: { width: number; height: number; data: Float32Array }) {
    const group = createGroupLayer({ id: 'group', name: 'Masked group', width, height, hasMask: true });
    const child = createRasterLayer({ id: 'layer', name: 'Child', width, height, parentId: group.id });
    mocks.parsePhotoshop.mockReturnValueOnce({
      document: createDocument({ id: 'document', name: 'Masked', width, height, layers: [group, child], activeLayerId: child.id }),
      layerAssets: { layer: { width, height, data: new Uint8Array(width * height * 4) } },
      maskAssets: { group: mask }, warnings: [],
    });
    const { result } = renderHook(() => useDocumentLifecycle(lifecyclePorts(f)));
    return result.current.openPhotoshop(inputFile('masked-group.psd'), { recordRecent: false });
  }

  it('gives a masked Photoshop group a texture, then uploads its mask', async () => {
    const f = fixture();
    await openMaskedGroup(f, { width, height, data: coverage });

    expect(f.compositor.resources.ensureLayerSourceTexture).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'group' }));
    expect(f.uploadMaskDataTopDown).toHaveBeenCalledExactlyOnceWith('group', width, height, coverage);
    expect(f.compositor.resources.ensureLayerSourceTexture.mock.invocationCallOrder[0])
      .toBeLessThan(f.uploadMaskDataTopDown.mock.invocationCallOrder[0]!);
    expect(f.compositor.uploadPixelsToLayer).toHaveBeenCalledTimes(1);
  });

  it('refuses a group mask of the wrong size and releases a group whose mask upload fails', async () => {
    const f = fixture();
    await expect(openMaskedGroup(f, { width: 1, height: 1, data: new Float32Array(1) })).rejects.toThrow('do not match its layer');
    expect(f.compositor.resources.ensureLayerSourceTexture).not.toHaveBeenCalled();

    f.uploadMaskDataTopDown.mockImplementationOnce(() => { throw new Error('GPU is full'); });
    await expect(openMaskedGroup(f, { width, height, data: coverage })).rejects.toThrow('GPU is full');
    expect(f.compositor.disposeLayerResource).toHaveBeenCalledWith('group');
  });

  it('passes the decoded native archive mask through the canonical upload', async () => {
    const f = fixture();
    mocks.parseNative.mockResolvedValueOnce({
      document: f.document,
      manifest: { layers: [{ id: 'layer', rasterAsset: 'image', maskAsset: 'mask' }], document: { selection: null } },
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
    mocks.decodeMask.mockResolvedValueOnce({ width, height, data: new Uint8ClampedArray(rgba) });
    const bitmap = { width, height, close: vi.fn() };
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap));
    const { result } = renderHook(() => useDocumentLifecycle(lifecyclePorts(f)));

    await result.current.openProject(inputFile('masked.gimpshop'), { announce: false, rememberRecent: false });

    expect(f.uploadMaskDataTopDown).toHaveBeenCalledExactlyOnceWith('layer', width, height, coverage);
    expect(f.uploadMaskData).not.toHaveBeenCalled();
  });

  it('opens a project whose group mask kept the size its canvas had before Make Shop-Ready cut it', async () => {
    const f = fixture();
    const photo = { ...createRasterLayer({ id: 'photo', name: 'Photo', width: 5, height: 4 }), offset: { x: -1, y: -1 } };
    const group = createGroupLayer({ id: 'group', name: 'Look', width, height, hasMask: true });
    mocks.parseNative.mockResolvedValueOnce({
      document: createDocument({ id: 'document', name: 'Cut', width, height, layers: [photo, group], activeLayerId: photo.id }),
      manifest: { layers: [{ id: 'photo', rasterAsset: 'image' }, { id: 'group', maskAsset: 'mask' }], document: { selection: null } },
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
    // Each pixel holds its own number, so the cut shows which ones were kept.
    mocks.decodeMask.mockResolvedValueOnce({ width: 5, height: 4, data: Uint8ClampedArray.from({ length: 80 }, (_, index) => Math.floor(index / 4)) });
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 5, height: 4, close: vi.fn() }));
    const ports = lifecyclePorts(f);
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    await result.current.openProject(inputFile('cut.gimpshop'), { announce: false, rememberRecent: false });

    expect(f.uploadMaskDataTopDown).toHaveBeenCalledExactlyOnceWith('group', width, height, Float32Array.from([6, 7, 8, 11, 12, 13], (value) => value / 255));
    expect(vi.mocked(ports.showToast).mock.calls.map(([text]) => text)).toEqual(['The mask on “Look” didn’t fit the canvas. It was put back in place, so check it.']);
  });

  it('passes the Library snapshot mask through the canonical upload', async () => {
    const f = fixture();
    mocks.loadProjectDocuments.mockResolvedValue({
      loadProjectDocumentSnapshotHeader: async () => ({
        document: f.document, fidelity: 'editable',
        layerSourceResourceIds: new Map([['layer', 'source']]), layerMaskResourceIds: new Map([['layer', 'mask']]),
      }),
      loadProjectDocumentSnapshotResource: async (_tile: string, id: string) => ({
        width, height, data: id === 'mask' ? rgba : new Uint8Array(width * height * 4),
      }),
    });
    const ports: DocumentIOPorts = {
      activeDocumentTabIdRef: { current: 'source' }, assertSnapshotResourcePixels: vi.fn(),
      compositorRef: { current: f.compositor } as unknown as DocumentIOPorts['compositorRef'],
      documentTabsRef: { current: [] }, documentFileHandlesRef: { current: new Map() },
      fileInputRef: { current: null }, filePickerModeRef: { current: 'open' }, importProjectArchiveFile: vi.fn(),
      isOpenable: () => true, isOpenableName: () => true, isPhotoshop: () => false, isProjectArchive: () => false,
      librarySnapshotIdentityMatches: () => true, openImage: vi.fn(), openOpenRaster: vi.fn(), openPhotoshop: vi.fn(),
      openProject: vi.fn(), pendingHandlesRef: { current: new Map() }, latestRecentCaptureTokensRef: { current: new Map() },
      activeRecentCaptureTokensRef: { current: new Set() }, recentCapturePredecessorsRef: { current: new WeakMap() },
      recentCaptureStatesRef: { current: new Map() }, remapImportedProjectIds: f.remapImportedProjectIds,
      runAsNewDocumentTab: async (_title, open) => {
        try { await open(undefined as never); return true; } catch { return false; }
      },
      setLoadedDocument: vi.fn(), showToast: vi.fn(),
      snapshotRgbaToMask: data => Float32Array.from({ length: width * height }, (_, index) => data[index * 4]! / 255),
      withTransientDocumentLease: vi.fn(),
    };
    const { result } = renderHook(() => useDocumentIO(ports));

    await expect(result.current.openLibrarySnapshotInTab('library/snapshot', 'Project photo name')).resolves.toMatchObject({ opened: true });

    expect(f.uploadMaskDataTopDown).toHaveBeenCalledExactlyOnceWith('layer', width, height, coverage);
    expect(f.uploadMaskData).not.toHaveBeenCalled();
    expect(ports.setLoadedDocument).toHaveBeenCalledWith(expect.objectContaining({ name: 'Project photo name' }), expect.anything());
    expect(f.document.name).toBe('Masked');

    f.compositor.caps.maxTextureSize = 2;
    await expect(result.current.openLibrarySnapshotInTab('library/snapshot', 'Project photo name')).resolves.toMatchObject({
      opened: false, reason: expect.stringContaining('3 × 2 px. This device supports up to 2 px per side.'),
    });
    expect(f.compositor.uploadPixelsToLayer).toHaveBeenCalledTimes(1);
    expect(ports.setLoadedDocument).toHaveBeenCalledTimes(1);
  });
});
