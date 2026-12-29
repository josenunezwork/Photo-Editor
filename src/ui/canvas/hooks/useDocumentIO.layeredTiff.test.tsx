// @vitest-environment jsdom
import { File as NodeFile } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { renderHook } from '@testing-library/react';
import { initializeCanvas, writePsd, type Layer as PsdLayer } from 'ag-psd';
import { strToU8, zipSync } from 'fflate';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { photoshopImageSourceData, psdLayerInfo, writePng, writeTiff } from '@/../scripts/bench/compat/writers';
import type { Compositor } from '@/engine/Compositor';
import { runAutomationProjectBatchWhileExclusive, type AutomationRuntime } from '@/lib/automation/recipe/runtime';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { readTiffPhotoshopLayersFromFile } from '@/lib/image/tiffLayers';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { LAYERS_LEFT_OUT_MESSAGE } from '@/lib/project/layersLeftOut';
import type { ParsedPhotoshopDocument } from '@/lib/project/photoshop';
import type { Document as EditorDocument } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { makeSingleLayerDocument } from '@/test/factories';
import { openAskSetProjectPhoto } from '@/ui/automation/agentRun/creative/partner/askSetProject';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { createOffscreenPhotos } from '@/ui/projects/give-edit-lazy/offscreenGiveEdit';
import { unseenLossNotes } from '@/ui/projects/projectDocumentLinkState';
import { PROJECT_LINKED_COPY } from '@/ui/projects/projectLinkedCopy';
import { saveProjectEdit } from '@/ui/projects/saveProjectEdit';
import { createOffscreenShopReady } from '@/ui/projects/shop-ready-lazy/offscreenShopReady';
import { PROJECT_SHOP_READY_COPY } from '@/ui/projects/shop-ready-lazy/projectShopReadyCopy';
import { useDocumentIO, useDocumentLifecycle, type DocumentIOPorts, type DocumentLifecyclePorts } from './useDocumentIO';

const standIn = vi.hoisted(() => ({ renderer: {}, file: null as File | null }));
vi.mock('@/engine/Compositor', () => ({ Compositor: vi.fn(function Compositor() { return standIn.renderer; }) }));
vi.mock('@/lib/library/linkedSource', async (importOriginal) => ({ ...await importOriginal<typeof import('@/lib/library/linkedSource')>(),
  readLinkedFile: async () => ({ ok: true, file: standIn.file }) }));
// A layered file decoded like a photo comes out as one flat picture.
vi.mock('@/lib/image/open', async (importOriginal) => ({ ...await importOriginal<typeof import('@/lib/image/open')>(),
  decodeToDocument: async () => ({ document: makeSingleLayerDocument(), warning: null }),
  decodeBlobToSrgbBitmap: async () => ({ width: 2, height: 2, close: () => undefined }) }));
vi.mock('@/lib/selection/subjectSelection', async () => {
  const { SUBJECT_SELECTION_COPY } = await import('@/lib/selection/subjectSelectionCopy');
  return { createSubjectSelection: ({ notify }: { notify: (message: string) => void }) => ({
    select: async () => { notify(SUBJECT_SELECTION_COPY.noSubject); }, isUnsure: () => false, dispose: () => undefined }) };
});

// The compatibility corpus is procedural (scripts/bench/compat/makeCorpus.ts), not photo data.
const fixture = (name: string) => new Uint8Array(readFileSync(join(import.meta.dirname, '../../../../tests/fixtures/compat', name)));
const layeredBytes = fixture('tiff-photoshop-layers.tif');
const flatBytes = fixture('tiff-rgba8-lzw.tif');
/** Its layers are there, but the reader refuses them. */
const damagedBytes = layeredBytes.slice();
damagedBytes.set([0x4d, 0x49, 0x42, 0x38], Buffer.from(damagedBytes).indexOf('8BIMLayr', 0, 'latin1'));
// Node's File: jsdom's Blob has no `arrayBuffer`, which every real browser has.
const tiff = (bytes: Uint8Array, name: string) => new NodeFile([new Uint8Array(bytes)], name, { type: 'image/tiff' }) as unknown as File;
const layeredFile = (bytes: ArrayLike<number> | ArrayBuffer, name: string) => new NodeFile([new Uint8Array(bytes)], name) as unknown as File;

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

function ioPorts(maxTextureSize: number, hasCanvas = true) {
  const openImage = vi.fn().mockResolvedValue(true);
  const openPhotoshop = vi.fn().mockResolvedValue(true);
  const compositor = { caps: { maxTextureSize } } as unknown as Compositor;
  const compositorRef = { current: hasCanvas ? compositor : null };
  const ports: DocumentIOPorts = {
    ensureRendererReady: async () => { compositorRef.current = compositor; },
    activeDocumentTabIdRef: { current: 'tab-1' }, assertSnapshotResourcePixels: vi.fn(),
    compositorRef,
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

const createRenderer = () => ({
  caps: { maxTextureSize: 4096 },
  resources: {
    disposeAll: vi.fn(), uploadMaskDataTopDown: vi.fn(), documentResourceIds: vi.fn(), hydrateLayerResource: vi.fn(), isLayerResourcePaged: () => false,
    pageLayerResource: vi.fn().mockResolvedValue(true), rememberDocumentResourceIds: vi.fn(), residentLayerResourceIds: () => [],
  },
  uploadPixelsToLayer: vi.fn(), disposeLayerResource: vi.fn(), invalidate: vi.fn(), invalidateLayerCache: vi.fn(), isContextLost: () => false,
});

function lifecyclePorts(compositor: object, captureRecentAsset = vi.fn()): DocumentLifecyclePorts {
  return {
    activeDocumentTabIdRef: { current: 'tab' }, activeSpatialContentAwareFillLeaseRef: { current: null },
    activeSpatialDocumentIsolationRef: { current: null }, captureRecentAssetRef: { current: captureRecentAsset },
    latestRecentCaptureTokensRef: { current: new Map() }, activeRecentCaptureTokensRef: { current: new Set() },
    recentCapturePredecessorsRef: { current: new WeakMap() }, recentCaptureStatesRef: { current: new Map() },
    closeLoadedProjectLayers: vi.fn(), compositorRef: { current: compositor },
    confirmDiscardIfNeeded: vi.fn().mockResolvedValue(true), deferHeavyWorkRef: { current: new Set() }, dirtyRef: { current: false },
    documentTabsRef: { current: [createEmptyDocumentTab('tab')] }, documentFileHandlesRef: { current: new Map() },
    documentFileHandleDocumentsRef: { current: new Map() }, saveInFlightRef: { current: new Set() },
    fileInputRef: { current: null }, filePickerModeRef: { current: 'open' }, inlineTextEditRef: { current: null },
    interactionRef: { current: null }, liquifyRef: { current: null }, moveRef: { current: null },
    cloneRef: { current: null }, strokeRef: { current: null },
    // A .tif is never a Photoshop name: only the reader's layers may take this path.
    isPhotoshop: (file: File) => /\.psd$/i.test(file.name),
    normalizeProjectFileName: (name: string) => name,
    remapImportedProjectIds: (document: ParsedPhotoshopDocument['document']) => ({
      document, sourceLayerIdByRuntimeId: new Map(document.layers.map((layer) => [layer.id, layer.id])),
    }),
    setCloseDocumentRequest: vi.fn(), showToast: vi.fn(), sourceDocumentDraftIsActive: () => false,
    sourceDocumentEditIsActive: () => false, tabOperationBusyRef: { current: false }, tabTransitionRef: { current: false },
  } as unknown as DocumentLifecyclePorts;
}

describe('editor File > Open / drop of a TIFF with Photoshop layers', () => {
  it.each([['', true], [' as the first photo, while there is no canvas yet', false]])('routes a layered TIFF to the layered open with the reader\'s layers%s', async (_when, hasCanvas) => {
    const { ports, openImage, openPhotoshop } = ioPorts(4096, hasCanvas);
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
    const cases: { file: File; mode: 'open' | 'place'; maxTextureSize: number }[] = [
      { file: tiff(flatBytes, 'scan.tif'), mode: 'open', maxTextureSize: 4096 },
      { file: tiff(damagedBytes, 'poster.tif'), mode: 'open', maxTextureSize: 4096 },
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
    const compositor = createRenderer();
    const captureRecentAsset = vi.fn();
    const rememberRecentFile = vi.spyOn(useEditorStore.getState(), 'rememberRecentFile');
    const deferred: (() => void)[] = [];
    const ports = lifecyclePorts(compositor, captureRecentAsset);
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    // Without the reader's layers a .tif never reaches the layered open.
    await result.current.openPhotoshop(file, { recordRecent: true, deferPublication: (effect) => deferred.push(effect) });
    expect(useEditorStore.getState().document).toBeNull();

    await result.current.openPhotoshop(file, { recordRecent: true, deferPublication: (effect) => deferred.push(effect) }, undefined, layered!.parsed);
    expect(parse).not.toHaveBeenCalled();
    expect(compositor.uploadPixelsToLayer).toHaveBeenCalledTimes(2);
    const installed = useEditorStore.getState().document!;
    expect(installed.layers.map((layer) => layer.name)).toEqual(['Chart', 'Hidden red']);
    expect(installed).toMatchObject({ name: 'poster', width: 240, height: 160 });
    for (const effect of deferred) effect();
    // The flat open records a TIFF as an image; the layered open keeps that kind, so recents match.
    expect(rememberRecentFile).toHaveBeenCalledWith('poster.tif', 'image');
    expect(captureRecentAsset).toHaveBeenCalledWith('poster.tif', 'image', undefined);
  });
});

const linkedPhoto = { id: 'c', title: 'poster', layerCount: 2, source: { kind: 'folder', grantId: 'f'.repeat(32), path: 'poster.tif' } } as LibraryDocumentRef;
/** Every way a project's photo is changed and saved without a person opening its file: why it refuses one, and the photo it reads to be saved. */
const ways: [string, string, (file: File) => Promise<EditorDocument>][] = [
  ['Give This Edit and In All Photos', LAYERS_LEFT_OUT_MESSAGE, async (file) => (await (await createOffscreenPhotos()).open(linkedPhoto, file)).document],
  ['Make Shop-Ready', PROJECT_SHOP_READY_COPY.reasons.layered, async (file) => {
    standIn.file = file;
    return (await createOffscreenShopReady().find(linkedPhoto, new AbortController().signal)).document;
  }],
  ['The tab that recorded steps and Keep in Ask borrow', LAYERS_LEFT_OUT_MESSAGE, (file) => renderHook(() => useDocumentLifecycle(lifecyclePorts(standIn.renderer)))
    .result.current.withTransientImageDocument(file, async () => useEditorStore.getState().document!)],
  ['Apply to Other Photos in Ask', LAYERS_LEFT_OUT_MESSAGE, async (file) => {
    standIn.file = file;
    useEditorStore.getState().setDocument(null);
    useDocumentTabsStore.setState({ activeTabId: null, tabs: [] });
    const { result } = renderHook(() => {
      const { openImageInDocumentTab, openPhotoshopInDocumentTab } = useDocumentLifecycle(lifecyclePorts(standIn.renderer));
      return useDocumentIO({ ...ioPorts(4096).ports, openImage: openImageInDocumentTab, openPhotoshop: openPhotoshopInDocumentTab });
    });
    const openFileByMode: CanvasActions['openFileByMode'] = async (...of) => {
      const outcome = await result.current.openFileByMode(...of);
      useDocumentTabsStore.setState({ activeTabId: 'tab', tabs: [{ id: 'tab', session: { document: useEditorStore.getState().document } }] as never });
      return outcome;
    };
    return (await openAskSetProjectPhoto({ id: 'project', documents: [linkedPhoto] } as unknown as LibraryProject, linkedPhoto.id, { openFileByMode, closeDocumentTab } as unknown as CanvasActions)).document;
  }],
];
const closeDocumentTab = vi.fn();

it.each(ways)('%s keeps the layers of a linked file, or saves no copy of it', async (_way, refusal, read) => {
  standIn.renderer = createRenderer();
  useEditorStore.setState({ resourceBridge: { maxTextureSize: 4096, disposeLayer: () => undefined } as never });
  expect((await read(tiff(layeredBytes, 'poster.tif'))).layers.map((layer) => layer.name)).toEqual(['Chart', 'Hidden red']);
  const imageData = { width: 2, height: 2, data: new Uint8ClampedArray(16).fill(255), colorSpace: 'srgb' } as ImageData;
  const photo: PsdLayer = { name: 'Photo', top: 0, left: 0, imageData };
  const psd = (...children: PsdLayer[]) => layeredFile(writePsd({ width: 2, height: 2, imageData, children }, { generateThumbnail: false }), 'poster.psd');
  const png = writePng({ width: 2, height: 2, bitDepth: 8, colorType: 6, samples: new Uint8Array(16).fill(255) });
  const lossy: Readonly<Record<string, File>> = {
    'layers the reader refuses': tiff(damagedBytes, 'poster.tif'),
    'a file broken off before its layers': tiff(layeredBytes.slice(0, Buffer.from(layeredBytes).indexOf('Adobe Photoshop Document Data Block')), 'poster.tif'),
    'an adjustment layer the editor has not': psd(photo, { name: 'Warmer', adjustment: { type: 'hue/saturation', master: { a: 0, b: 0, c: 0, d: 0, hue: 8, saturation: 20, lightness: 0 } } }),
    'a layer that Photoshop mixes otherwise': psd({ ...photo, blendMode: 'hue' }),
    'a mask made of a path': psd({ ...photo, vectorMask: { paths: [{ open: false, fillRule: 'non-zero', operation: 'combine', knots: [[0, 0], [2, 0], [2, 2]].map(([x, y]) => ({ linked: true, points: [x!, y!, x!, y!, x!, y!] })) }] } }),
    'a blend mode the editor has not': layeredFile(zipSync({
      mimetype: [strToU8('image/openraster'), { level: 0 }], 'mergedimage.png': png, 'Thumbnails/thumbnail.png': png, 'data/photo.png': png,
      'stack.xml': strToU8('<image version="0.0.3" w="2" h="2"><stack><layer name="Photo" src="data/photo.png" composite-op="krita:behind" /></stack></image>'),
    }), 'poster.ora'),
  };
  for (const [what, file] of Object.entries(lossy)) {
    await expect(read(file).then((document) => saveProjectEdit('project', linkedPhoto, document, {} as never)), what).rejects.toThrow(refusal);
  }
  // In 8 bits it looks the same, so it is saved, and its save says it.
  expect(unseenLossNotes(await read(layeredFile(fixture('psd-rgb16.psd'), 'poster.psd')))).toEqual([PROJECT_LINKED_COPY.runSavedIn8Bit(16)]);
});

it.each(ways)('%s leaves a Photoshop file alone whose layers look different here than its finished picture', async (_way, refusal, read) => {
  const picture = (shift: number) => ({ width: 32, height: 32, data: Uint8ClampedArray.from({ length: 32 * 32 * 4 }, (_, at) => (at % 4 === 3 ? 255 : 40 + (at >> 7) * 3 + shift)) });
  const imageData = { ...picture(0), colorSpace: 'srgb' } as ImageData;
  const file = () => layeredFile(writePsd({ width: 32, height: 32, imageData, children: [{ name: 'Photo', top: 0, left: 0, imageData }] }, { generateThumbnail: false }), 'poster.psd');
  const drawn = vi.fn();
  standIn.renderer = { ...createRenderer(), captureCompositeSampleAsync: drawn };
  useEditorStore.setState({ resourceBridge: { maxTextureSize: 4096, disposeLayer: () => undefined } as never });
  closeDocumentTab.mockClear();
  drawn.mockResolvedValue(picture(0));
  expect((await read(file())).layers.map(({ name }) => name)).toEqual(['Photo']);
  expect(closeDocumentTab).not.toHaveBeenCalled();
  drawn.mockResolvedValue(picture(60));
  await expect(read(file())).rejects.toThrow(refusal);
});

it('recorded steps leave out a photo whose file is broken, with the reason, and go on with the next', async () => {
  standIn.renderer = createRenderer();
  const { withTransientImageDocument } = renderHook(() => useDocumentLifecycle(lifecyclePorts(standIn.renderer))).result.current;
  const exportComposite = vi.fn();
  const runtime = { actions: { exportComposite, withTransientImageDocument }, editor: { hasDocument: () => true, getDocumentName: () => 'poster' } } as unknown as AutomationRuntime;
  const photos = [layeredFile(strToU8('8BPS, and then nothing'), 'broken.psd'), tiff(layeredBytes, 'poster.tif')];
  const { result } = await runAutomationProjectBatchWhileExclusive(
    { id: 'steps', name: 'Steps', description: 'Exports.', loop: 'product-cleanup', tags: [], steps: [{ type: 'export', export: { format: 'png', fileSuffix: 'web' } }] },
    photos.map(({ name }) => ({ ...linkedPhoto, id: name, source: { kind: 'snapshot', tileDocumentId: name, fidelity: 'editable' } })), runtime, {},
    { loadSnapshotFile: async ({ id }) => photos.find(({ name }) => name === id)! });
  expect(result.files.map(({ name, result: { needsCheck } }) => [name, needsCheck])).toEqual([['broken.psd', 'Could not open "broken.psd".'], ['poster.tif', undefined]]);
  expect(exportComposite).toHaveBeenCalledOnce();
});
