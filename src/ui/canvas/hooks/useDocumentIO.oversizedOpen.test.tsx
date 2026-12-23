// @vitest-environment jsdom
import { Blob as NodeBlob, File as NodeFile } from 'node:buffer';
import { act, renderHook, waitFor } from '@testing-library/react';
import { unzipSync, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { createEmptyDocumentTab, type DocumentTabSession } from '@/lib/document/documentTabs';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { createGimpshopArchive } from '@/lib/project/gimpshop';
import type { OversizedBudget } from '@/lib/project/oversizedDocument';
import { createNewAdjustmentNode } from '@/engine/ops/registry';
import { addAdjustments } from '@/model/AdjustmentArea';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { rasterizeRectangle } from '@/model/Selection';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { createHistoryState } from '@/state/history';
import { useOversizedFileStore } from '@/ui/dialogs/oversizedFileStore';
import type { EditorNotification, ShowNotification } from '@/lib/platform/notifications';
import { useNoticesOnScreen } from '@/test/noticesOnScreen';

import { openOversizedCopy, type OversizedOpenPorts } from './oversizedOpen';
import { useDocumentLifecycle, type DocumentLifecyclePorts } from './useDocumentIO';

const LIMITS = vi.hoisted(() => ({ maxCompressedBytes: 512 * 1024 * 1024 }));
/** The normal open passes no limits of its own; the copy's reader does, and keeps them. */
vi.mock('@/lib/platform/archiveLimits', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/platform/archiveLimits')>();
  return {
    ...original,
    assertArchiveCompressedSize: (size: number, label: string, limits?: object) => original.assertArchiveCompressedSize(size, label, limits ?? LIMITS),
  };
});

const SIDE = 16;
/** Does not compress, so each layer's file is as large as its pixels. */
function noise(width: number, height: number) {
  let seed = 7;
  const data = Uint8Array.from({ length: width * height * 4 }, () => (seed = (seed * 48_271) % 2_147_483_647) & 255);
  return { width, height, data };
}

async function projectFile(): Promise<File> {
  const layers = ['a', 'b'].map((id) => createRasterLayer({ id, name: `Layer ${id}`, width: SIDE, height: SIDE }));
  const archive = await createGimpshopArchive({
    document: createDocument({ id: 'doc', name: 'Poster', width: SIDE, height: SIDE, layers }),
    viewport: { zoom: 1, panX: 0, panY: 0 },
    readLayerPixels: () => noise(SIDE, SIDE),
    readMaskPixels: () => null,
  });
  return new NodeFile([archive as Uint8Array<ArrayBuffer>], 'poster.gimpshop') as unknown as File;
}

function engine() {
  const calls = { bitmaps: vi.fn(), pixels: vi.fn(), cleared: vi.fn(), disposed: vi.fn(), succeeded: vi.fn(() => true) };
  const compositor = {
    caps: { maxTextureSize: 4096 },
    clearLayer: calls.cleared,
    uploadImageToLayer: calls.bitmaps,
    uploadPixelsToLayer: calls.pixels,
    disposeLayerResource: calls.disposed,
    uploadsSucceeded: calls.succeeded,
    resources: {
      createLayerSourceTexture: vi.fn(), uploadMaskDataTopDown: vi.fn(), disposeAll: vi.fn(),
      documentResourceIds: () => null, hydrateLayerResource: vi.fn(), isLayerResourcePaged: () => false,
      residentLayerResourceIds: () => [], rememberDocumentResourceIds: vi.fn(),
    },
  } as unknown as Compositor;
  return { calls, compositor };
}

function lifecycle(compositor: Compositor) {
  const showToast = vi.fn<ShowNotification>();
  const handles = new Map<string, FileSystemFileHandle>();
  const ports = {
    document: null,
    documentTabsRef: { get current() { return useDocumentTabsStore.getState().tabs; }, set current(next: DocumentTabSession[]) { useDocumentTabsStore.getState().publish(next); } },
    activeDocumentTabIdRef: {
      get current() { return useDocumentTabsStore.getState().activeTabId ?? 'source'; },
      set current(id: string) { const state = useDocumentTabsStore.getState(); state.publish(state.tabs, id); },
    },
    activeSpatialContentAwareFillLeaseRef: { current: null }, activeSpatialDocumentIsolationRef: { current: null },
    captureRecentAssetRef: { current: vi.fn() }, latestRecentCaptureTokensRef: { current: new Map() },
    activeRecentCaptureTokensRef: { current: new Set() }, recentCapturePredecessorsRef: { current: new WeakMap() },
    recentCaptureStatesRef: { current: new Map() }, cloneRef: { current: null }, closeLoadedProjectLayers: vi.fn(),
    compositorRef: { current: compositor }, confirmDiscardIfNeeded: vi.fn().mockResolvedValue(true),
    deferHeavyWorkRef: { current: new Set() }, dirtyRef: { current: false },
    documentFileHandlesRef: { current: handles }, documentFileHandleDocumentsRef: { current: new Map() },
    saveInFlightRef: { current: new Set() }, fileInputRef: { current: null }, filePickerModeRef: { current: 'open' },
    inlineTextEditRef: { current: null }, interactionRef: { current: null }, isPhotoshop: () => false,
    liquifyRef: { current: null }, moveRef: { current: null }, normalizeProjectFileName: (name: string) => name,
    remapImportedProjectIds: (next: unknown) => ({ document: next, sourceLayerIdByRuntimeId: new Map() }),
    setCloseDocumentRequest: vi.fn(), showToast, sourceDocumentDraftIsActive: () => false, sourceDocumentEditIsActive: () => false,
    strokeRef: { current: null }, tabOperationBusyRef: { current: false }, tabTransitionRef: { current: false },
  } as unknown as DocumentLifecyclePorts;
  let cards: EditorNotification[] = [];
  const mounted = renderHook(() => {
    const notices = useNoticesOnScreen();
    ({ cards } = notices);
    // As in the editor, an open under way keeps the notice function of the document it started from.
    return useDocumentLifecycle({ ...ports, showToast: (...notice) => { showToast(...notice); notices.showToast(...notice); } });
  });
  return { showToast, handles, cards: () => cards, ...mounted };
}

const review = () => useOversizedFileStore.getState().review;
/** The first offer waits for the lazy reader, which a busy machine loads slowly. */
const asked = () => waitFor(() => { expect(review()).toBeTruthy(); }, { timeout: 30_000 });
const answer = async (open: boolean) => {
  await asked();
  review()!.settle(open);
};

beforeEach(() => {
  vi.stubGlobal('Blob', NodeBlob);
  vi.stubGlobal('createImageBitmap', async (blob: Blob) => {
    const view = new DataView(await blob.arrayBuffer());
    return { width: view.getUint32(16), height: view.getUint32(20), close: vi.fn() };
  });
  LIMITS.maxCompressedBytes = 100;
  useOversizedFileStore.setState({ review: undefined });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null, busy: false, transitioning: false, automationLease: null, automationIsolation: null, savedDocumentByTabId: new Map() });
  useDocumentTabsStore.getState().publish([createEmptyDocumentTab('source')], 'source');
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ history: createHistoryState(), dirty: false, savedProjectName: null });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('opening a project file over the size limit', () => {
  it('offers a copy, and opens it unsaved, renamed and tied to no file', async () => {
    const { calls, compositor } = engine();
    const { result, showToast, handles } = lifecycle(compositor);
    const handle = { kind: 'file', name: 'poster.gimpshop' } as unknown as FileSystemFileHandle;
    const opening = result.current.openProjectInDocumentTab(await projectFile(), {}, handle);
    await answer(true);
    await expect(opening).resolves.toBe(true);

    const state = useEditorStore.getState();
    expect(state.document).toMatchObject({ name: 'poster copy' });
    expect(state.document!.layers.map((layer) => layer.name)).toEqual(['Layer a', 'Layer b']);
    expect(state).toMatchObject({ dirty: true, savedProjectName: null });
    expect(handles.size).toBe(0);
    expect(calls.bitmaps).toHaveBeenCalledTimes(2);
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast.mock.calls[0]![0]).toBe('Opened “poster copy”: 2 layers unchanged. It isn’t saved yet.');

    (showToast.mock.calls[0]![2] as { run: () => void }).run();
    expect(review()).toMatchObject({ mode: 'details' });
  });

  it('says so when an adjustment opens switched off for want of its area', async () => {
    const layers = [createRasterLayer({ id: 'a', name: 'Layer a', width: SIDE, height: SIDE })];
    const document = { ...createDocument({ id: 'doc', name: 'Poster', width: SIDE, height: SIDE, layers, activeLayerId: 'a' }),
      selection: rasterizeRectangle({ x: 1, y: 1, w: 4, h: 4 }, { width: SIDE, height: SIDE, antialias: false }) };
    const added = addAdjustments(document, 'a', [createNewAdjustmentNode('exposure')]);
    if (!added.ok) throw new Error(added.message);
    const files = unzipSync(await createGimpshopArchive({ document: { ...added.document, selection: null }, viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: () => noise(SIDE, SIDE), readMaskPixels: () => null }));
    for (const name of Object.keys(files)) if (name.startsWith('areas/')) files[name] = files[name]!.slice(1);
    useEditorStore.getState().setDocument(createDocument({ id: 'before', name: 'Before', width: SIDE, height: SIDE, layers: [] }));
    const { result, cards } = lifecycle(engine().compositor);
    const opening = result.current.openProjectInDocumentTab(new NodeFile([zipSync(files) as Uint8Array<ArrayBuffer>], 'poster.gimpshop') as unknown as File);
    await answer(true);
    await act(async () => { await opening; });
    expect(useEditorStore.getState().document!.layers[0]!.effects[0]).toMatchObject({ enabled: false, disabledReason: 'missing-area' });
    expect(cards().filter(({ tone }) => tone === 'error')).toHaveLength(1);
  });

  it('changes nothing when the person cancels', async () => {
    const { calls, compositor } = engine();
    const { result, showToast } = lifecycle(compositor);
    const opening = result.current.openProjectInDocumentTab(await projectFile());
    await answer(false);
    await expect(opening).resolves.toBe(false);
    expect(useEditorStore.getState().document).toBeNull();
    expect(calls.bitmaps).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalled();
  });

  it('gives a file that is large and damaged the ordinary refusal, with no offer', async () => {
    const { compositor } = engine();
    const { result, showToast } = lifecycle(compositor);
    const damaged = new NodeFile([zipSync({ 'other.txt': new Uint8Array(500) }, { level: 0 })], 'poster.gimpshop') as unknown as File;
    await expect(result.current.openProjectInDocumentTab(damaged)).resolves.toBe(false);
    expect(review()).toBeUndefined();
    expect(showToast).toHaveBeenCalledWith(expect.stringContaining('may be empty or damaged'), 'error');
  });

  it('asks nothing during a batch open or an automated one', async () => {
    const { compositor } = engine();
    const { result } = lifecycle(compositor);
    const onOpenFailure = vi.fn();
    await expect(result.current.openProjectInDocumentTab(await projectFile(), { onOpenFailure })).resolves.toBe(false);
    expect(onOpenFailure).toHaveBeenCalledWith(expect.objectContaining({ code: 'compressed-file-limit' }));
    await expect(result.current.openProjectInDocumentTab(await projectFile(), { executionGateAlreadyOwned: true })).resolves.toBe(false);
    expect(review()).toBeUndefined();
  });

  it('opens a file under the limit as before', async () => {
    LIMITS.maxCompressedBytes = 512 * 1024 * 1024;
    const { compositor } = engine();
    const { result } = lifecycle(compositor);
    await expect(result.current.openProjectInDocumentTab(await projectFile())).resolves.toBe(true);
    expect(review()).toBeUndefined();
    expect(useEditorStore.getState()).toMatchObject({ dirty: false, savedProjectName: 'poster.gimpshop' });
  });
});

describe('openOversizedCopy', () => {
  const refusal = { code: 'total-expanded-limit', actual: 2e9, limit: 1024 ** 3 } as const;
  const run = async (budget: Partial<OversizedBudget>, file?: File) => {
    const { calls, compositor } = engine();
    const setLoadedDocument = vi.fn();
    const ports = {
      compositorRef: { current: compositor }, setLoadedDocument, setViewport: vi.fn(), showToast: vi.fn(),
      runAsNewDocumentTab: async (_title: string, operation: (token: never) => Promise<unknown>) => { await operation({} as never); return true; },
    } satisfies OversizedOpenPorts;
    const opening = openOversizedCopy(file ?? await projectFile(), 'project', refusal, ports, { pictureBytes: 1e6, totalBytes: 1e6, fileBytes: 1e6, ...budget });
    return { calls, opening, setLoadedDocument, showToast: ports.showToast };
  };

  it('uploads a shrunk layer at its smaller size and says which one it was', async () => {
    const file = await projectFile();
    const manifestBytes = unzipSync(new Uint8Array(await file.arrayBuffer()))['manifest.json']!.byteLength;
    const { calls, opening, showToast } = await run({ totalBytes: manifestBytes + 1_600 }, file);
    await asked();
    expect(review()!.facts.facts).toEqual([
      { label: '1 layer unchanged', tone: 'success' },
      { label: 'Layer a', value: 'Reduced to 8 × 8 px', tone: 'warn' },
    ]);
    review()!.settle(true);
    await opening;
    expect(calls.pixels).toHaveBeenCalledExactlyOnceWith(expect.any(String), 8, 8, expect.any(Uint8Array));
    expect(calls.bitmaps).toHaveBeenCalledTimes(1);
    expect(showToast.mock.calls[0]![0]).toBe('Opened “poster copy”: 1 layer unchanged, 1 smaller. It isn’t saved yet.');
  });

  it('refuses in plain words when no layer fits', async () => {
    const { opening } = await run({ pictureBytes: 10 });
    await expect(opening).rejects.toThrow('“poster.gimpshop” is too large to open, even in part. The file is unchanged.');
  });

  it('stops when the graphics card refuses a layer, rather than leaving it blank', async () => {
    const { calls, opening, setLoadedDocument } = await run({});
    calls.succeeded.mockReturnValueOnce(true).mockReturnValueOnce(false);
    await Promise.all([answer(true), expect(opening).rejects.toThrow('needs more graphics memory')]);
    expect(calls.disposed).toHaveBeenCalledTimes(1);
    expect(setLoadedDocument).not.toHaveBeenCalled();
  });

  it('frees every layer already read when a later one is damaged', async () => {
    const good = new Uint8Array(await (await projectFile()).arrayBuffer());
    const png = encodeRgba8Png(noise(SIDE, SIDE));
    let second = good.lastIndexOf(0x49);
    while (second > 0 && String.fromCharCode(...good.subarray(second, second + 4)) !== 'IDAT') second = good.lastIndexOf(0x49, second - 1);
    expect(second).toBeGreaterThan(png.byteLength);
    good[second + 40]! ^= 1;
    const { calls, opening, setLoadedDocument } = await run({}, new NodeFile([good], 'poster.gimpshop') as unknown as File);
    await Promise.all([answer(true), expect(opening).rejects.toThrow('damaged')]);
    expect(setLoadedDocument).not.toHaveBeenCalled();
    expect(calls.disposed).toHaveBeenCalledTimes(2);
  });
});
