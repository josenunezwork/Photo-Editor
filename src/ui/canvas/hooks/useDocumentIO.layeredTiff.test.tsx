// @vitest-environment jsdom
import { File as NodeFile } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { renderHook } from '@testing-library/react';
import { initializeCanvas, writePsd } from 'ag-psd';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { photoshopImageSourceData, psdLayerInfo, writeTiff } from '@/../scripts/bench/compat/writers';
import { readTiffPhotoshopLayersFromFile } from '@/lib/image/tiffLayers';
import type { ParsedPhotoshopDocument } from '@/lib/project/photoshop';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentIO, useDocumentLifecycle, type DocumentIOPorts, type DocumentLifecyclePorts } from './useDocumentIO';

// The compatibility corpus is procedural (scripts/bench/compat/makeCorpus.ts), not photo data.
const fixture = (name: string) => new Uint8Array(readFileSync(join(import.meta.dirname, '../../../../tests/fixtures/compat', name)));
const layeredBytes = fixture('tiff-photoshop-layers.tif');
const flatBytes = fixture('tiff-rgba8-lzw.tif');
// Node's File: jsdom's Blob has no `arrayBuffer`, which every real browser has.
const tiff = (bytes: Uint8Array, name: string) => new NodeFile([new Uint8Array(bytes)], name, { type: 'image/tiff' }) as unknown as File;

beforeAll(() => {
  initializeCanvas(
    () => {
      throw new Error('Unexpected canvas request.');
    },
    (width, height) => ({ colorSpace: 'srgb', data: new Uint8ClampedArray(width * height * 4), height, width } as ImageData),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  useEditorStore.getState().setDocument(null);
});

function ioPorts(maxTextureSize: number) {
  const openImage = vi.fn().mockResolvedValue(true);
  const openPhotoshop = vi.fn().mockResolvedValue(true);
  const ports: DocumentIOPorts = {
    activeDocumentTabIdRef: { current: 'tab-1' }, assertSnapshotResourcePixels: vi.fn(),
    compositorRef: { current: { caps: { maxTextureSize } } } as unknown as DocumentIOPorts['compositorRef'],
    documentTabsRef: { current: [] }, documentFileHandlesRef: { current: new Map() }, fileInputRef: { current: null },
    filePickerModeRef: { current: 'open' }, importProjectArchiveFile: vi.fn(),
    isOpenable: () => true, isOpenableName: () => true, isPhotoshop: (file) => /\.ps[db]$/i.test(file.name), isProjectArchive: () => false,
    librarySnapshotIdentityMatches: () => true, openImage, openOpenRaster: vi.fn(), openPhotoshop, openProject: vi.fn(),
    pendingHandlesRef: { current: new Map() }, latestRecentCaptureTokensRef: { current: new Map() },
    activeRecentCaptureTokensRef: { current: new Set() }, recentCapturePredecessorsRef: { current: new WeakMap() },
    recentCaptureStatesRef: { current: new Map() },
    remapImportedProjectIds: (document) => ({ document, sourceLayerIdByRuntimeId: new Map() }),
    runAsNewDocumentTab: vi.fn().mockResolvedValue(true), setLoadedDocument: vi.fn(), showToast: vi.fn(),
    snapshotRgbaToMask: () => new Float32Array(), withTransientDocumentLease: vi.fn(),
  };
  return { ports, openImage, openPhotoshop };
}

describe('editor File > Open / drop of a TIFF with Photoshop layers', () => {
  it('routes a layered TIFF to the layered open with the reader\'s layers', async () => {
    const { ports, openImage, openPhotoshop } = ioPorts(4096);
    const { result } = renderHook(() => useDocumentIO(ports));
    const file = tiff(layeredBytes, 'poster.tif');
    await expect(result.current.openFileByMode(file, 'open')).resolves.toEqual({ opened: true });
    expect(openImage).not.toHaveBeenCalled();
    expect(openPhotoshop).toHaveBeenCalledOnce();
    const [openedFile, options, layered] = openPhotoshop.mock.calls[0]! as [File, object, ParsedPhotoshopDocument];
    expect(openedFile).toBe(file);
    expect(options).toMatchObject({ recentCaptureToken: expect.any(Object) });
    // The same layers project ingest stores (bulkIngest.layeredTiff.test.ts), titled as the flat open titles it.
    expect(layered.document.layers.map((layer) => layer.name)).toEqual(['Chart', 'Hidden red']);
    expect(layered.document.name).toBe('poster');
  });

  it('opens flat exactly as before: a flat TIFF, a damaged layer block, a place, and a too-large document', async () => {
    const damaged = layeredBytes.slice();
    damaged.set([0x4d, 0x49, 0x42, 0x38], Buffer.from(damaged).indexOf('8BIMLayr', 0, 'latin1'));
    const cases: { file: File; mode: 'open' | 'place'; maxTextureSize: number }[] = [
      { file: tiff(flatBytes, 'scan.tif'), mode: 'open', maxTextureSize: 4096 },
      { file: tiff(damaged, 'poster.tif'), mode: 'open', maxTextureSize: 4096 },
      { file: tiff(layeredBytes, 'poster.tif'), mode: 'place', maxTextureSize: 4096 },
      // 240x160: the flat path can resize to a 128 texture limit; the layered open would refuse.
      { file: tiff(layeredBytes, 'poster.tif'), mode: 'open', maxTextureSize: 128 },
    ];
    for (const { file, mode, maxTextureSize } of cases) {
      const { ports, openImage, openPhotoshop } = ioPorts(maxTextureSize);
      const { result } = renderHook(() => useDocumentIO(ports));
      await result.current.openFileByMode(file, mode);
      expect(openPhotoshop).not.toHaveBeenCalled();
      expect(openImage).toHaveBeenCalledExactlyOnceWith(file, mode, expect.objectContaining({ recentCaptureToken: expect.any(Object) }));
    }
  });

  it('opens flat when any layer, visible or hidden, exceeds the texture limit though the document fits', async () => {
    const solid = (width: number, height: number) => {
      const data = new Uint8ClampedArray(width * height * 4);
      for (let index = 0; index < width * height; index += 1) data.set([10, 120, 200, 255], index * 4);
      return { width, height, data, colorSpace: 'srgb' } as ImageData;
    };
    for (const hidden of [false, true]) {
      const W = 240;
      const H = 160;
      const base = solid(W, H);
      const psd = writePsd({ width: W, height: H, imageData: base, children: [
        { name: 'Base', top: 0, left: 0, imageData: base },
        { name: 'Wide', top: 0, left: -80, hidden, imageData: solid(400, H) },
      ] } as never, { generateThumbnail: false });
      const bytes = writeTiff({ width: W, height: H, bitsPerSample: 8, photometric: 2, samplesPerPixel: 4, extraAlpha: 1,
        samples: new Uint8Array(base.data), compression: 8, bigEndian: true,
        imageSourceData: photoshopImageSourceData(psdLayerInfo(new Uint8Array(psd))) } as never);
      const file = tiff(bytes, 'pano.tif');
      const { ports, openImage, openPhotoshop } = ioPorts(256);
      const { result } = renderHook(() => useDocumentIO(ports));
      await result.current.openFileByMode(file, 'open');
      expect(openPhotoshop).not.toHaveBeenCalled();
      expect(openImage).toHaveBeenCalledOnce();
    }
  });

  it('installs the TIFF layers in the editor and records the file as a recent image', async () => {
    const file = tiff(layeredBytes, 'poster.tif');
    const layered = await readTiffPhotoshopLayersFromFile(file, 'poster');
    expect(layered).not.toBeNull();
    const photoshop = await import('@/lib/project/photoshop');
    const parse = vi.spyOn(photoshop, 'parsePhotoshopBuffer');
    const uploadPixelsToLayer = vi.fn();
    const compositor = {
      caps: { maxTextureSize: 4096 },
      resources: { disposeAll: vi.fn(), uploadMaskDataTopDown: vi.fn() },
      uploadPixelsToLayer, disposeLayerResource: vi.fn(),
    };
    const captureRecentAsset = vi.fn();
    const rememberRecentFile = vi.spyOn(useEditorStore.getState(), 'rememberRecentFile');
    const deferred: (() => void)[] = [];
    const ports = {
      activeDocumentTabIdRef: { current: 'tab' }, activeSpatialContentAwareFillLeaseRef: { current: null },
      activeSpatialDocumentIsolationRef: { current: null }, captureRecentAssetRef: { current: captureRecentAsset },
      latestRecentCaptureTokensRef: { current: new Map() }, activeRecentCaptureTokensRef: { current: new Set() },
      recentCapturePredecessorsRef: { current: new WeakMap() }, recentCaptureStatesRef: { current: new Map() },
      closeLoadedProjectLayers: vi.fn(), compositorRef: { current: compositor },
      confirmDiscardIfNeeded: vi.fn().mockResolvedValue(true), deferHeavyWorkRef: { current: new Set() }, dirtyRef: { current: false },
      documentTabsRef: { current: [] }, documentFileHandlesRef: { current: new Map() },
      documentFileHandleDocumentsRef: { current: new Map() }, saveInFlightRef: { current: new Set() },
      fileInputRef: { current: null }, filePickerModeRef: { current: 'open' }, inlineTextEditRef: { current: null },
      interactionRef: { current: null }, liquifyRef: { current: null }, moveRef: { current: null },
      cloneRef: { current: null }, strokeRef: { current: null },
      // A .tif is never a Photoshop name: only the reader's layers may take this path.
      isPhotoshop: () => false,
      normalizeProjectFileName: (name: string) => name,
      remapImportedProjectIds: (document: ParsedPhotoshopDocument['document']) => ({
        document, sourceLayerIdByRuntimeId: new Map(document.layers.map((layer) => [layer.id, layer.id])),
      }),
      setCloseDocumentRequest: vi.fn(), showToast: vi.fn(), sourceDocumentDraftIsActive: () => false,
      sourceDocumentEditIsActive: () => false, tabOperationBusyRef: { current: false }, tabTransitionRef: { current: false },
    } as unknown as DocumentLifecyclePorts;
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    // Without the reader's layers a .tif never reaches the layered open.
    await result.current.openPhotoshop(file, { recordRecent: true, deferPublication: (effect) => deferred.push(effect) });
    expect(useEditorStore.getState().document).toBeNull();

    await result.current.openPhotoshop(file, { recordRecent: true, deferPublication: (effect) => deferred.push(effect) }, undefined, layered!.parsed);
    expect(parse).not.toHaveBeenCalled();
    expect(uploadPixelsToLayer).toHaveBeenCalledTimes(2);
    const installed = useEditorStore.getState().document!;
    expect(installed.layers.map((layer) => layer.name)).toEqual(['Chart', 'Hidden red']);
    expect(installed).toMatchObject({ name: 'poster', width: 240, height: 160 });
    for (const effect of deferred) effect();
    // The flat open records a TIFF as an image; the layered open keeps that kind, so recents match.
    expect(rememberRecentFile).toHaveBeenCalledWith('poster.tif', 'image');
    expect(captureRecentAsset).toHaveBeenCalledWith('poster.tif', 'image', undefined);
  });
});
