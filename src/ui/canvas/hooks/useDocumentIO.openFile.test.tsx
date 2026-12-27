// @vitest-environment jsdom
// Opening a real .gimpshop archive through the lifecycle and IO hooks: which view it shows, and which tab it lands in.
import { Blob as NodeBlob, File as NodeFile } from 'node:buffer';
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { createEmptyDocumentTab, type DocumentTabSession } from '@/lib/document/documentTabs';
import { createGimpshopArchive, parseGimpshopProject } from '@/lib/project/gimpshop';
import { recentAssetId } from '@/lib/library/libraryDb';
import { createDocument } from '@/model/Document';
import type { SavedViewport } from '@/model/EditorValueTypes';
import { createRasterLayer } from '@/model/Layer';
import { getOpeningWait, OPENING_SHOWN_AFTER_MS } from '@/lib/platform/openingWait';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { createHistoryState } from '@/state/history';
import { useLibraryStore } from '@/state/libraryStore';
import { fitViewport } from '@/state/slices/viewportSlice';

import { captureDocumentCopy } from './duplicateDocument';
import { PhotoDisplayRefusal } from './fileOpenRefusal';
import { findTabShowingFile, rememberOpenedFileHandle } from './openFileTab';
import { OPEN_BATCH_NOTICE_POLICY } from './openImportCopy';
import { recordSavedRevertFile } from './savedRevertSource';
import { useDocumentIO, useDocumentLifecycle, type DocumentLifecyclePorts } from './useDocumentIO';

const PHOTO = { width: 100, height: 70 };
const PROJECTS_BOX = { width: 1440, height: 860, dpr: 1 };
const EDITOR_BOX = { width: 1096, height: 762, dpr: 1 };

async function archive(viewport: SavedViewport, name = 'Poster'): Promise<Uint8Array> {
  const layer = createRasterLayer({ id: 'a', name: 'Layer', ...PHOTO });
  return createGimpshopArchive({
    document: createDocument({ id: 'doc', name, ...PHOTO, layers: [layer] }),
    viewport,
    readLayerPixels: () => ({ ...PHOTO, data: new Uint8Array(PHOTO.width * PHOTO.height * 4).fill(200) }),
    readMaskPixels: () => null,
  });
}

interface Disk { bytes: Uint8Array; lastModified: number }
const read = (disk: Disk, name: string) => new NodeFile([disk.bytes as Uint8Array<ArrayBuffer>], name, { lastModified: disk.lastModified }) as unknown as File;
/** Each pick, drop and recent hands out its own handle object, as browsers do. */
const handleOn = (disk: Disk, name = 'poster.gimpshop') => ({
  kind: 'file', name, disk, queryPermission: async () => 'granted', getFile: async () => read(disk, name),
  isSameEntry: async (other: { disk?: Disk }) => other.disk === disk,
}) as unknown as FileSystemFileHandle;

function editor(ensureRendererReady?: DocumentLifecyclePorts['ensureRendererReady']) {
  const compositor = {
    caps: { maxTextureSize: 4096 }, clearLayer: vi.fn(), uploadImageToLayer: vi.fn(), disposeLayerResource: vi.fn(), invalidate: vi.fn(),
    getSourceRevision: () => 0, maskIsGone: () => false, readMaskPixelsSrgb: () => null,
    readLayerPixelsSrgb: () => ({ ...PHOTO, data: new Uint8Array(PHOTO.width * PHOTO.height * 4) }), invalidateLayerCache: vi.fn(),
    captureCompositeSample: () => ({ width: 1, height: 1, data: new Uint8Array(4) }),
    resources: {
      createLayerSourceTexture: vi.fn(), disposeAll: vi.fn(), residentLayerResourceIds: () => [], documentResourceIds: () => undefined,
      rememberDocumentResourceIds: vi.fn(), pageLayerResource: async () => true, hydrateLayerResource: vi.fn(), isLayerResourcePaged: () => false,
      updateSelectionTexture: vi.fn(),
    },
  } as unknown as Compositor;
  const showToast = vi.fn();
  const ports = {
    document: null, ensureRendererReady,
    documentTabsRef: { get current() { return useDocumentTabsStore.getState().tabs; }, set current(next: DocumentTabSession[]) { useDocumentTabsStore.getState().publish(next); } },
    activeDocumentTabIdRef: {
      get current() { return useDocumentTabsStore.getState().activeTabId ?? 'source'; },
      set current(id: string) { const state = useDocumentTabsStore.getState(); state.publish(state.tabs, id); },
    },
    activeSpatialContentAwareFillLeaseRef: { current: null }, activeSpatialDocumentIsolationRef: { current: null },
    captureRecentAssetRef: { current: captured }, latestRecentCaptureTokensRef: { current: new Map() },
    activeRecentCaptureTokensRef: { current: new Set() }, recentCapturePredecessorsRef: { current: new WeakMap() },
    recentCaptureStatesRef: { current: new Map() }, cloneRef: { current: null }, closeLoadedProjectLayers: vi.fn(),
    compositorRef: { current: compositor }, confirmDiscardIfNeeded: vi.fn().mockResolvedValue(true),
    deferHeavyWorkRef: { current: new Set() }, dirtyRef: { current: false },
    documentFileHandlesRef: { current: new Map() }, documentFileHandleDocumentsRef: { current: new Map() },
    saveInFlightRef: { current: new Set() }, fileInputRef: { current: null }, filePickerModeRef: { current: 'open' },
    inlineTextEditRef: { current: null }, interactionRef: { current: null }, isPhotoshop: () => false,
    liquifyRef: { current: null }, moveRef: { current: null }, normalizeProjectFileName: (name: string) => name,
    remapImportedProjectIds: (next: object) => ({ document: { ...next, id: crypto.randomUUID() }, sourceLayerIdByRuntimeId: new Map([['a', 'a']]) }),
    setCloseDocumentRequest: vi.fn(), showToast, sourceDocumentDraftIsActive: () => false, sourceDocumentEditIsActive: () => false,
    strokeRef: { current: null }, tabOperationBusyRef: { current: false }, tabTransitionRef: { current: false },
  } as unknown as DocumentLifecyclePorts;
  const pendingHandlesRef = { current: new Map() };
  const { result } = renderHook(() => {
    const lifecycle = useDocumentLifecycle(ports);
    const isOpenable = (file: Pick<File, 'name'>) => file.name.endsWith('.gimpshop');
    const io = useDocumentIO({
      ...ports, pendingHandlesRef,
      assertSnapshotResourcePixels: vi.fn(), importProjectArchiveFile: vi.fn(), isOpenable, isOpenableName: (name) => isOpenable({ name }),
      isProjectArchive: () => false, librarySnapshotIdentityMatches: () => true,
      openImage: lifecycle.openImageInDocumentTab, openOpenRaster: lifecycle.openOpenRasterInDocumentTab,
      openPhotoshop: lifecycle.openPhotoshopInDocumentTab, openProject: lifecycle.openProjectInDocumentTab,
      runAsNewDocumentTab: lifecycle.runAsNewDocumentTab, switchDocumentTab: lifecycle.switchDocumentTab, setLoadedDocument: vi.fn(),
      snapshotRgbaToMask: () => new Float32Array(), withTransientDocumentLease: lifecycle.withTransientDocumentLease,
    });
    return { ...io, closeDocumentTab: lifecycle.closeDocumentTab, saveProject: lifecycle.saveProject, switchDocumentTab: lifecycle.switchDocumentTab };
  });
  return { compositor, result, showToast, askToClose: ports.setCloseDocumentRequest, latest: ports.latestRecentCaptureTokensRef.current, tabOperationBusyRef: ports.tabOperationBusyRef };
}

const tabs = () => useDocumentTabsStore.getState().tabs;
const captured = vi.fn();
const pick = vi.fn<() => Promise<FileSystemFileHandle[]>>();

beforeEach(() => {
  vi.stubGlobal('Blob', NodeBlob);
  vi.stubGlobal('File', NodeFile);
  vi.stubGlobal('createImageBitmap', async (blob: Blob) => {
    const view = new DataView(await blob.arrayBuffer());
    return { width: view.getUint32(16), height: view.getUint32(20), close: vi.fn() };
  });
  vi.stubGlobal('showOpenFilePicker', pick);
  pick.mockReset();
  captured.mockReset();
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null, busy: false, transitioning: false, automationLease: null, automationIsolation: null, savedDocumentByTabId: new Map() });
  useDocumentTabsStore.getState().publish([createEmptyDocumentTab('source')], 'source');
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ history: createHistoryState(), dirty: false, savedProjectName: null, hubOpen: true });
  useEditorStore.getState().setCanvasSize(PROJECTS_BOX);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the view of a project file opened from the Start screen', () => {
  const openFrom = async (viewport: SavedViewport) => {
    const { result } = editor();
    const disk = { bytes: await archive(viewport), lastModified: 1 };
    await result.current.openFileByMode(read(disk, 'poster.gimpshop'), 'open', {}, handleOn(disk));
    expect(useEditorStore.getState()).toMatchObject({ hubOpen: false, document: { name: 'Poster' } });
    // The closed Projects screen reports its own box once more before the stage takes its place.
    useEditorStore.getState().setCanvasSize({ ...PROJECTS_BOX });
    useEditorStore.getState().setCanvasSize(EDITOR_BOX);
    return useEditorStore.getState();
  };

  it('fits a photo saved fitted, whatever size its window had', async () => {
    const saved = fitViewport({ ...PHOTO } as never, { width: 972, height: 762, dpr: 1 });
    const state = await openFrom({ ...saved, fit: true });
    expect(state.viewport).toEqual(fitViewport(state.document, EDITOR_BOX));
    expect(state.viewportFollowsCanvas).toBe(true);
  });

  it.each([undefined, 'yes', 1])('restores the numbers as saved when the file does not say it was at Fit: %s', async (fit) => {
    // Dragged straight down from Fit: one side still sits on the fit margin.
    const chosen = { zoom: 8, panX: 56, panY: 150 };
    const state = await openFrom({ ...chosen, ...(fit === undefined ? {} : { fit }) } as SavedViewport);
    expect(state.viewport).toEqual(chosen);
    expect(state.viewportFollowsCanvas).toBe(false);
  });

  it('restores a view the person chose exactly, then keeps it centred through later size changes', async () => {
    const chosen = { zoom: 20, panX: -310, panY: -95 };
    expect((await openFrom(chosen)).viewport).toEqual(chosen);
    useEditorStore.getState().setCanvasSize({ ...EDITOR_BOX, width: EDITOR_BOX.width - 200 });
    expect(useEditorStore.getState().viewport).toEqual({ ...chosen, panX: chosen.panX - 100 });
  });
});

it.each([true, false])('blames no file when the photo display does not start, and asks it once for several files (the canvas said why: %s)', async (told) => {
  const start = vi.fn().mockRejectedValue(new PhotoDisplayRefusal('why', told));
  const { result, showToast } = editor(start);
  const disk = { bytes: await archive({ zoom: 1, panX: 0, panY: 0 }), lastModified: 1 };
  await result.current.openFileByMode(read(disk, 'a.gimpshop'), 'open');
  await result.current.openFileList([read(disk, 'a.gimpshop'), read(disk, 'b.gimpshop'), read(disk, 'c.gimpshop')]);
  expect(start).toHaveBeenCalledTimes(2);
  const reload = { label: 'Reload', run: expect.any(Function) };
  expect(showToast.mock.calls).toEqual(told ? [] : [
    ['why', 'error', reload, undefined, OPEN_BATCH_NOTICE_POLICY],
    ['why', 'error', reload, undefined, OPEN_BATCH_NOTICE_POLICY],
  ]);
  expect(tabs().map((tab) => tab.kind)).toEqual(['empty']);
});

describe('the view a project file is saved with', () => {
  it('says the photo was at Fit in a file saved under a new name, saved again and duplicated, and not once it was moved', async () => {
    const { compositor, result } = editor();
    const disk = { bytes: await archive({ zoom: 1, panX: 0, panY: 0, fit: true }), lastModified: 1 };
    await result.current.openFileByMode(read(disk, 'poster.gimpshop'), 'open');
    useEditorStore.getState().setCanvasSize(EDITOR_BOX);
    let written: Uint8Array | undefined;
    const chosen = { kind: 'file', name: 'chosen.gimpshop', queryPermission: async () => 'granted', createWritable: async () => ({
      write: async (data: ArrayBuffer) => { written = new Uint8Array(data); },
      close: async () => {}, abort: async () => {},
    }) };
    vi.stubGlobal('showSaveFilePicker', async () => chosen);
    const savedView = async () => (await parseGimpshopProject(read({ bytes: written!, lastModified: 1 }, 'chosen.gimpshop'))).viewport;
    const copiedView = async () => (await parseGimpshopProject(await captureDocumentCopy(compositor, 'source', 'Copy'))).viewport;

    const fitted = { ...fitViewport(useEditorStore.getState().document, EDITOR_BOX), fit: true };
    await expect(result.current.saveProject('chosen.gimpshop')).resolves.toBe(true);
    expect(await savedView()).toEqual(fitted);
    written = undefined;
    await expect(result.current.saveProject()).resolves.toBe(true);
    expect(await savedView()).toEqual(fitted);
    expect(await copiedView()).toEqual(fitted);

    const moved = { zoom: 2, panX: 56, panY: 90 };
    useEditorStore.getState().setViewport(moved);
    await expect(result.current.saveProject()).resolves.toBe(true);
    expect(await savedView()).toEqual(moved);
    expect(await copiedView()).toEqual(moved);
  });
});

describe('opening a file that is already open', () => {
  it('shows its tab centred when Projects covered the editor in between', async () => {
    const { disk, result } = await opened();
    useEditorStore.getState().setCanvasSize(EDITOR_BOX);
    const view = useEditorStore.getState().viewport;
    await other(result);
    useEditorStore.setState({ hubOpen: true });
    useEditorStore.getState().setCanvasSize(PROJECTS_BOX);
    pick.mockResolvedValueOnce([handleOn(disk)]);
    await result.current.openFilePicker();
    useEditorStore.getState().setCanvasSize(EDITOR_BOX);
    expect(useEditorStore.getState()).toMatchObject({ document: { name: 'Edited' }, viewport: view });
  });

  async function opened() {
    const { askToClose, compositor, latest, result, showToast } = editor();
    const disk: Disk = { bytes: await archive({ zoom: 1, panX: 0, panY: 0, fit: true }), lastModified: 1 };
    pick.mockResolvedValueOnce([handleOn(disk)]);
    await result.current.openFilePicker();
    const first = useDocumentTabsStore.getState().activeTabId!;
    const document = useEditorStore.getState().document!;
    useEditorStore.getState().commitDocumentChange('Rename', document, { ...document, name: 'Edited' });
    return { askToClose, compositor, disk, first, latest, result, showToast };
  }
  const other = async (result: ReturnType<typeof editor>['result'], name = 'other.gimpshop') => {
    const disk = { bytes: await archive({ zoom: 1, panX: 0, panY: 0, fit: true }), lastModified: 1 };
    pick.mockResolvedValueOnce([handleOn(disk, name)]);
    await result.current.openFilePicker();
  };

  it('keeps a fitted photo fitted, and a chosen zoom chosen, when Start opened another file in between', async () => {
    const { disk, first, result } = await opened();
    const toStart = () => { useEditorStore.setState({ hubOpen: true }); useEditorStore.getState().setCanvasSize(PROJECTS_BOX); };
    const back = async () => {
      toStart();
      pick.mockResolvedValueOnce([handleOn(disk)]);
      await result.current.openFilePicker();
      useEditorStore.getState().setCanvasSize(EDITOR_BOX);
      expect(useDocumentTabsStore.getState().activeTabId).toBe(first);
      return useEditorStore.getState();
    };
    useEditorStore.getState().setCanvasSize(EDITOR_BOX);
    const fit = fitViewport(useEditorStore.getState().document, EDITOR_BOX);
    toStart();
    await other(result);
    useEditorStore.getState().setCanvasSize(EDITOR_BOX);
    // Straight from the other tab, as a click in the tab strip does: no size change follows to correct the view.
    pick.mockResolvedValueOnce([handleOn(disk)]);
    await result.current.openFilePicker();
    expect(useEditorStore.getState()).toMatchObject({ viewport: fit, viewportFollowsCanvas: true });
    expect(await back()).toMatchObject({ viewport: fit, viewportFollowsCanvas: true });

    const chosen = { zoom: 20, panX: -310, panY: -95 };
    useEditorStore.getState().setViewport(chosen);
    toStart();
    await other(result, 'third.gimpshop');
    useEditorStore.getState().setCanvasSize(EDITOR_BOX);
    expect(await back()).toMatchObject({ viewport: chosen, viewportFollowsCanvas: false });
  });

  it('moves to the top of Recents and saves its handle there', async () => {
    const { disk, result } = await opened();
    const time = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 1000);
    await other(result);
    const names = () => useEditorStore.getState().recentFiles.map((entry) => entry.name);
    expect(names()[0]).toBe('other.gimpshop');
    time.mockReturnValue(Date.now() + 1000);
    captured.mockClear();
    pick.mockResolvedValueOnce([handleOn(disk)]);
    await result.current.openFilePicker();
    time.mockRestore();
    expect(names()[0]).toBe('poster.gimpshop');
    expect(captured).toHaveBeenCalledWith('poster.gimpshop', 'project', expect.anything());
  });

  it('is not replaced in Recents by an older capture still waiting for its thumbnail', async () => {
    const { disk, latest, result } = await opened();
    await other(result);
    const id = recentAssetId('poster.gimpshop', 'project');
    const older = {};
    latest.set(id, older);
    const asset = vi.spyOn(useLibraryStore.getState(), 'getRecentAsset').mockReturnValue({ handle: handleOn(disk) } as never);
    captured.mockClear();
    pick.mockResolvedValueOnce([handleOn(disk)]);
    await result.current.openFilePicker();
    asset.mockRestore();
    expect(captured).not.toHaveBeenCalled();
    expect(latest.has(id)).toBe(false);
  });

  it.each(['Open', 'drop', 'Open Recent', 'several files'])('goes to its tab with the unsaved change kept: %s', async (way) => {
    const { disk, first, result } = await opened();
    await other(result);
    expect(tabs()).toHaveLength(2);
    useEditorStore.setState({ hubOpen: true });

    if (way === 'Open') { pick.mockResolvedValueOnce([handleOn(disk)]); await result.current.openFilePicker(); }
    else if (way === 'drop') await result.current.handleCanvasDrop([read(disk, 'poster.gimpshop')], [Promise.resolve(handleOn(disk))]);
    else if (way === 'several files') await result.current.openFileList([read(disk, 'poster.gimpshop')], {}, [handleOn(disk)]);
    else {
      const asset = vi.spyOn(useLibraryStore.getState(), 'getRecentAsset').mockReturnValue({ handle: handleOn(disk) } as never);
      await result.current.openRecentEntry({ id: 'r', name: 'poster.gimpshop', kind: 'project', timestamp: 1 } as never);
      asset.mockRestore();
    }

    expect(tabs()).toHaveLength(2);
    expect(useDocumentTabsStore.getState().activeTabId).toBe(first);
    expect(useEditorStore.getState()).toMatchObject({ hubOpen: false, dirty: true, document: { name: 'Edited' } });
  });

  it('keeps the open photo and its pixels when a slow opening is cancelled, also when the file answers later', async () => {
    const { compositor, disk, first, result, showToast } = await opened();
    let answer!: () => void;
    const late = read(disk, 'late.gimpshop');
    const bytes = await late.arrayBuffer();
    vi.useFakeTimers();
    try {
      vi.spyOn(late, 'arrayBuffer').mockImplementation(() => new Promise((resolve) => { answer = () => { resolve(bytes); }; }));
      const document = useEditorStore.getState().document;
      const disposeAll = vi.spyOn(compositor.resources, 'disposeAll');
      showToast.mockClear();
      const opening = result.current.openFileByMode(late, 'open');
      await vi.waitFor(() => { expect(answer).toBeTypeOf('function'); });
      await vi.advanceTimersByTimeAsync(OPENING_SHOWN_AFTER_MS);
      getOpeningWait()!.answer('cancel');
      await expect(opening).resolves.toEqual({ opened: false });
      answer();
      await vi.advanceTimersByTimeAsync(1000);
      expect(useDocumentTabsStore.getState()).toMatchObject({ activeTabId: first, busy: false });
      expect(tabs()).toHaveLength(1);
      expect(useEditorStore.getState().document).toBe(document);
      expect(disposeAll).not.toHaveBeenCalled();
      expect(showToast).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('stays on the tab in front when that is the file', async () => {
    const { disk, first, result, showToast } = await opened();
    pick.mockResolvedValueOnce([handleOn(disk)]);
    await result.current.openFilePicker();
    expect(tabs().map((tab) => tab.id)).toEqual([first]);
    expect(useEditorStore.getState().document!.name).toBe('Edited');
    expect(showToast).toHaveBeenLastCalledWith(expect.stringContaining('poster.gimpshop'), 'info');
  });

  it('opens separately a file of the same name, and one changed on disk since', async () => {
    const { disk, first, result } = await opened();
    await other(result, 'poster.gimpshop');
    expect(tabs()).toHaveLength(2);
    disk.lastModified = 2;
    pick.mockResolvedValueOnce([handleOn(disk)]);
    await result.current.openFilePicker();
    expect(tabs()).toHaveLength(3);
    expect(tabs().find((tab) => tab.id === first)).toMatchObject({ dirty: true, session: { document: { name: 'Edited' } } });
  });

  it('keeps the first copy’s unsaved change apart through switch, close and reopen, and asks before closing it', async () => {
    const { askToClose, disk, first, result } = await opened();
    const reopen = async () => {
      disk.lastModified += 1;
      pick.mockResolvedValueOnce([handleOn(disk)]);
      await result.current.openFilePicker();
      const id = useDocumentTabsStore.getState().activeTabId!;
      expect(id).not.toBe(first);
      expect(useEditorStore.getState()).toMatchObject({ dirty: false, document: { name: 'Poster' } });
      return id;
    };
    const firstIsKept = () => {
      expect(useDocumentTabsStore.getState().activeTabId).toBe(first);
      expect(useEditorStore.getState()).toMatchObject({ dirty: true, document: { name: 'Edited' } });
    };
    const second = await reopen();
    await result.current.switchDocumentTab(first);
    firstIsKept();
    await result.current.switchDocumentTab(second);
    expect(useEditorStore.getState()).toMatchObject({ dirty: false, document: { name: 'Poster' } });
    await result.current.closeDocumentTab(second);
    firstIsKept();
    expect(askToClose).not.toHaveBeenCalled();
    await reopen();
    await result.current.switchDocumentTab(first);
    firstIsKept();
    void result.current.closeDocumentTab(first);
    await vi.waitFor(() => expect(askToClose).toHaveBeenCalled());
    firstIsKept();
    expect(tabs()).toHaveLength(2);
  });

  it('knows an image by the file it was opened from, until the tab is saved to a project file', async () => {
    const disk = { bytes: new Uint8Array([1]), lastModified: 1 };
    const document = createDocument({ id: 'image', name: 'photo', ...PHOTO, layers: [] });
    const file = read(disk, 'photo.png');
    useEditorStore.getState().setDocument(document);
    recordSavedRevertFile(document.id, { kind: 'image', file });
    rememberOpenedFileHandle(file, handleOn(disk, 'photo.png'));
    const find = (handles = new Map<string, FileSystemFileHandle>(), handle = handleOn(disk, 'photo.png'), isProjectPhoto = false) =>
      findTabShowingFile(read(disk, 'photo.png'), handle, tabs(), 'source', handles, () => isProjectPhoto);
    await expect(find()).resolves.toBe('source');
    await expect(find(new Map([['source', handleOn({ ...disk }, 'photo.gimpshop')]]))).resolves.toBeNull();
    // A project's photo keeps its edits in the project, so the file itself opens on its own.
    await expect(find(undefined, undefined, true)).resolves.toBeNull();
    const broken = Object.assign(handleOn(disk, 'photo.png'), { isSameEntry: async () => { throw new Error('unavailable'); } });
    await expect(find(undefined, broken)).resolves.toBeNull();
  });
});

describe('opening several photos quickly', () => {
  const slowFile = async (name: string, delayMs: number, corrupt = false) => {
    const bytes = corrupt
      ? new Uint8Array([1, 2, 3, 4])
      : await archive({ zoom: 1, panX: 0, panY: 0, fit: true }, name);
    const file = read({ bytes, lastModified: 1 }, `${name.toLowerCase()}.gimpshop`);
    const raw = await file.arrayBuffer();
    vi.spyOn(file, 'arrayBuffer').mockImplementation(() => new Promise((resolve) => {
      setTimeout(() => { resolve(raw); }, delayMs);
    }));
    return file;
  };

  it('opens four slow photos asked 50 ms apart into four tabs in order, with the last one in front', async () => {
    await import('./documentTabPaging');
    const { result, showToast } = editor();
    const files = await Promise.all(['First', 'Second', 'Third', 'Fourth'].map((name) => slowFile(name, 250)));
    vi.useFakeTimers();
    try {
      const openings: Array<ReturnType<typeof result.current.openFileByMode>> = [];
      for (const file of files) {
        openings.push(result.current.openFileByMode(file, 'open'));
        await vi.advanceTimersByTimeAsync(50);
      }
      await vi.advanceTimersByTimeAsync(2000);
      const outcomes = await Promise.all(openings);
      expect(outcomes.map((outcome) => outcome.opened)).toEqual([true, true, true, true]);
      expect(tabs().map((tab) => tab.title)).toEqual(['First', 'Second', 'Third', 'Fourth']);
      expect(useDocumentTabsStore.getState().activeTabId).toBe(tabs()[3]!.id);
      expect(useEditorStore.getState().document?.name).toBe('Fourth');
      expect(showToast).not.toHaveBeenCalledWith(expect.anything(), 'error');
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a fast photo behind a slow one in asked order and names a damaged file without stopping later opens', async () => {
    await import('./documentTabPaging');
    const { result, showToast } = editor();
    const [large, damaged, small] = await Promise.all([
      slowFile('Large', 300),
      slowFile('Damaged', 100, true),
      slowFile('Small', 10),
    ]);
    vi.useFakeTimers();
    try {
      const first = result.current.openFileByMode(large, 'open');
      await vi.advanceTimersByTimeAsync(50);
      const second = result.current.openFileByMode(damaged, 'open');
      await vi.advanceTimersByTimeAsync(50);
      const third = result.current.openFileByMode(small, 'open');
      await vi.advanceTimersByTimeAsync(2000);
      const outcomes = await Promise.all([first, second, third]);
      expect(outcomes.map((outcome) => outcome.opened)).toEqual([true, false, true]);
      expect(tabs().map((tab) => tab.title)).toEqual(['Large', 'Small']);
      expect(useEditorStore.getState().document?.name).toBe('Small');
      expect(showToast).toHaveBeenCalledWith(expect.stringContaining('damaged.gimpshop'), 'error', undefined, undefined, OPEN_BATCH_NOTICE_POLICY);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps non-Alt multi-file drops and subsequent opens in drop order on an open canvas', async () => {
    await import('./documentTabPaging');
    const { result } = editor();
    const [first, second, third, fourth] = await Promise.all(['First', 'Second', 'Third', 'Fourth'].map((name) => slowFile(name, 120)));
    vi.useFakeTimers();
    try {
      await vi.runAllTimersAsync();
      const openFirst = result.current.openFileByMode(first, 'open');
      await vi.advanceTimersByTimeAsync(200);
      await openFirst;
      // Now a photo is open and hub is closed. Start loading a slow photo, then drop 2 files without Alt and open a 4th.
      const openSecond = result.current.openFileByMode(second, 'open');
      await vi.advanceTimersByTimeAsync(20);
      const dropThirdAndFourth = result.current.handleCanvasDrop([third, fourth], [Promise.resolve(null), Promise.resolve(null)], false);
      const openFifth = result.current.openFileByMode(await slowFile('Fifth', 20), 'open');
      await vi.advanceTimersByTimeAsync(1000);
      await Promise.all([openSecond, dropThirdAndFourth, openFifth]);
      expect(tabs().map((tab) => tab.title)).toEqual(['First', 'Second', 'Third', 'Fourth', 'Fifth']);
      expect(useEditorStore.getState().document?.name).toBe('Fifth');
    } finally {
      vi.useRealTimers();
    }
  });

  it('waits if another tab action grabs busy during async pre-work before runAsNewDocumentTab', async () => {
    await import('./documentTabPaging');
    const { result, showToast, tabOperationBusyRef } = editor();
    const file = await slowFile('AfterBusy', 20);
    vi.useFakeTimers();
    try {
      // Simulate a concurrent tab switch/close holding busy while handleCanvasDrop awaits its handle promise.
      const deferredHandle = new Promise<FileSystemFileHandle | null>((resolve) => {
        setTimeout(() => {
          tabOperationBusyRef.current = true;
          useDocumentTabsStore.setState({ busy: true });
          setTimeout(() => {
            tabOperationBusyRef.current = false;
            useDocumentTabsStore.setState({ busy: false });
          }, 80);
          resolve(null);
        }, 20);
      });
      const opening = result.current.handleCanvasDrop([file], [deferredHandle], true);
      await vi.advanceTimersByTimeAsync(300);
      await opening;
      expect(tabs().map((tab) => tab.title)).toEqual(['AfterBusy']);
      expect(showToast).not.toHaveBeenCalledWith('Another photo is still opening.', 'info');
    } finally {
      vi.useRealTimers();
    }
  });

  it('files a damaged-file error as an application notice even when the next open arrives later', async () => {
    await import('./documentTabPaging');
    const { result, showToast } = editor();
    const damaged = await slowFile('SoloDamaged', 5, true);
    const next = await slowFile('NextGood', 5);
    await expect(result.current.openFileByMode(damaged, 'open')).resolves.toEqual({ opened: false });
    await expect(result.current.openFileByMode(next, 'open')).resolves.toEqual({ opened: true });
    expect(showToast).toHaveBeenCalledWith(expect.stringContaining('solodamaged.gimpshop'), 'error', undefined, undefined, OPEN_BATCH_NOTICE_POLICY);
    expect(tabs().map((tab) => tab.title)).toEqual(['NextGood']);
  });
});
