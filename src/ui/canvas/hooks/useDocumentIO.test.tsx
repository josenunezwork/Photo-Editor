// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { createEmptyDocumentTab, type DocumentTabSession } from '@/lib/documentTabs';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { createHistoryState } from '@/state/history';
import { useEditorStore, type EditorDocumentSession } from '@/state/editorStore';

import { useDocumentIO, useDocumentLifecycle, type DocumentLifecyclePorts } from './useDocumentIO';

vi.mock('@/lib/project/gimpshop', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/project/gimpshop')>(),
  createGimpshopArchive: vi.fn(),
}));

vi.mock('@/lib/export/encode', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/export/encode')>(),
  downloadBlob: vi.fn(),
}));

import { createGimpshopArchive } from '@/lib/project/gimpshop';

function sessionTab(id: string, session: EditorDocumentSession): DocumentTabSession {
  return {
    ...createEmptyDocumentTab(id),
    kind: 'document',
    title: session.document?.name ?? id,
    dirty: session.dirty,
    session,
  };
}

function lifecyclePorts(document: NonNullable<ReturnType<typeof useEditorStore.getState>['document']>, showToast = vi.fn()): DocumentLifecyclePorts {
  return {
    document,
    activeDocumentTabIdRef: { current: 'source' },
    activeSpatialContentAwareFillLeaseRef: { current: null },
    activeSpatialDocumentIsolationRef: { current: null },
    captureRecentAssetRef: { current: vi.fn() },
    cloneRef: { current: null },
    closeLoadedProjectLayers: vi.fn(),
    compositorRef: { current: null },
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
    isPhotoshop: () => false,
    liquifyRef: { current: null },
    moveRef: { current: null },
    normalizeProjectFileName: (name) => name,
    remapImportedProjectIds: (nextDocument) => ({ document: nextDocument, sourceLayerIdByRuntimeId: new Map() }),
    setCloseDocumentRequest: vi.fn(),
    showToast,
    sourceDocumentDraftIsActive: () => false,
    sourceDocumentEditIsActive: () => false,
    strokeRef: { current: null },
    tabOperationBusyRef: { current: false },
    tabTransitionRef: { current: false },
  };
}

function resetTabAndEditorStores(): void {
  useDocumentTabsStore.setState({
    tabs: [], activeTabId: null, busy: false, transitioning: false,
    automationLease: null, automationIsolation: null, savedDocumentByTabId: new Map(),
  });
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ history: createHistoryState(), dirty: false, savedProjectName: null });
}

describe('useDocumentIO', () => {
  it('opens the first supported file in the requested mode and fans remaining files into tabs', async () => {
    const openImage = vi.fn().mockResolvedValue(undefined);
    const accepted = new File(['x'], 'accepted.png', { type: 'image/png' });
    const rejected = new File(['x'], 'notes.txt', { type: 'text/plain' });
    const second = new File(['x'], 'second.png', { type: 'image/png' });
    const { result } = renderHook(() => useDocumentIO({
      activeDocumentTabIdRef: { current: 'tab-1' },
      assertSnapshotResourcePixels: vi.fn(),
      compositorRef: { current: null },
      documentTabsRef: { current: [] },
      documentFileHandlesRef: { current: new Map() },
      fileInputRef: { current: null },
      filePickerModeRef: { current: 'open' },
      importProjectArchiveFile: vi.fn().mockResolvedValue(undefined),
      isOpenable: (file) => file.type === 'image/png',
      isOpenableName: (name) => name.endsWith('.png'),
      isPhotoshop: () => false,
      isProjectArchive: () => false,
      librarySnapshotIdentityMatches: () => true,
      openImage,
      openOpenRaster: vi.fn().mockResolvedValue(undefined),
      openPhotoshop: vi.fn().mockResolvedValue(undefined),
      openProject: vi.fn().mockResolvedValue(undefined),
      pendingHandlesRef: { current: new Map() },
      remapImportedProjectIds: (document) => ({ document, sourceLayerIdByRuntimeId: new Map() }),
      runAsNewDocumentTab: vi.fn().mockResolvedValue(true),
      setLoadedDocument: vi.fn(),
      showToast: vi.fn(),
      snapshotRgbaToMask: () => new Float32Array(),
    }));

    await result.current.openPickedFiles([rejected, accepted, second], 'place');

    expect(openImage).toHaveBeenNthCalledWith(1, accepted, 'place', {});
    expect(openImage).toHaveBeenNthCalledWith(2, second, 'open', {});
  });

  it('passes each same-basename project its exact handle instead of looking it up by name', async () => {
    const openProject = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useDocumentIO({
      activeDocumentTabIdRef: { current: 'tab-1' },
      assertSnapshotResourcePixels: vi.fn(), compositorRef: { current: null }, documentTabsRef: { current: [] },
      documentFileHandlesRef: { current: new Map() }, fileInputRef: { current: null }, filePickerModeRef: { current: 'open' },
      importProjectArchiveFile: vi.fn(), isOpenable: () => true, isOpenableName: () => true, isPhotoshop: () => false,
      isProjectArchive: () => false, librarySnapshotIdentityMatches: () => true, openImage: vi.fn(), openOpenRaster: vi.fn(),
      openPhotoshop: vi.fn(), openProject, pendingHandlesRef: { current: new Map() },
      remapImportedProjectIds: (document) => ({ document, sourceLayerIdByRuntimeId: new Map() }),
      runAsNewDocumentTab: vi.fn().mockResolvedValue(true), setLoadedDocument: vi.fn(), showToast: vi.fn(), snapshotRgbaToMask: () => new Float32Array(),
    }));
    const first = new File(['a'], 'poster.gimpshop', { type: 'application/x-gimpshop' });
    const second = new File(['b'], 'poster.gimpshop', { type: 'application/x-gimpshop' });
    const firstHandle = { kind: 'file', name: 'poster.gimpshop' } as FileSystemFileHandle;
    const secondHandle = { kind: 'file', name: 'poster.gimpshop' } as FileSystemFileHandle;

    await result.current.openFileByMode(first, 'open', {}, firstHandle);
    await result.current.openFileByMode(second, 'open', {}, secondHandle);

    expect(openProject).toHaveBeenNthCalledWith(1, first, {}, firstHandle);
    expect(openProject).toHaveBeenNthCalledWith(2, second, {}, secondHandle);
  });
});

describe('useDocumentLifecycle close ordering', () => {
  beforeEach(resetTabAndEditorStores);

  it('retires an old writable backing handle before replacing its tab document', () => {
    const source = createBlankDocument(8, 8, 'Source');
    useEditorStore.getState().setDocument(source, { dirty: false });
    const ports = lifecyclePorts(source);
    ports.documentFileHandlesRef.current.set('source', { kind: 'file', name: 'source.gimpshop' } as FileSystemFileHandle);
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    result.current.setLoadedDocument(createBlankDocument(8, 8, 'Replacement'), { dirty: false, savedProjectName: null });

    expect(ports.documentFileHandlesRef.current.has('source')).toBe(false);
  });

  it('keeps the active authority while an inactive tab disposal partially fails', async () => {
    const source = createBlankDocument(8, 8, 'Source');
    const target = createBlankDocument(8, 8, 'Inactive');
    useEditorStore.getState().setDocument(source, { dirty: false });
    const sourceSession = useEditorStore.getState().captureDocumentSession();
    useEditorStore.getState().setDocument(target, { dirty: false });
    const targetSession = useEditorStore.getState().captureDocumentSession();
    useEditorStore.getState().restoreDocumentSession(sourceSession);
    useDocumentTabsStore.getState().publish([sessionTab('source', sourceSession), sessionTab('target', targetSession)], 'source');
    const dispose = vi.spyOn(useEditorStore.getState(), 'disposeDocumentSession').mockImplementation(() => {
      throw new Error('partial inactive cleanup');
    });
    const showToast = vi.fn();
    const { result } = renderHook(() => useDocumentLifecycle(lifecyclePorts(source, showToast)));

    await result.current.closeDocumentTab('target');

    expect(useDocumentTabsStore.getState().activeTabId).toBe('source');
    expect(useDocumentTabsStore.getState().tabs.map((tab) => tab.id)).toEqual(['source']);
    expect(useEditorStore.getState().document).toBe(source);
    expect(dispose).toHaveBeenCalledWith(targetSession);
    expect(showToast).toHaveBeenCalledWith(expect.stringContaining('partial inactive cleanup'), 'error');
  });

  it('publishes the empty hub target before a last-tab disposal failure', async () => {
    const source = createBlankDocument(8, 8, 'Last');
    useEditorStore.getState().setDocument(source, { dirty: false });
    const sourceSession = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.getState().publish([sessionTab('source', sourceSession)], 'source');
    const dispose = vi.spyOn(useEditorStore.getState(), 'disposeDocumentSession').mockImplementation(() => {
      throw new Error('partial last cleanup');
    });
    const showToast = vi.fn();
    const { result } = renderHook(() => useDocumentLifecycle(lifecyclePorts(source, showToast)));

    await result.current.closeDocumentTab('source');

    expect(useDocumentTabsStore.getState().tabs).toHaveLength(1);
    expect(useDocumentTabsStore.getState().tabs[0]?.kind).toBe('empty');
    expect(useDocumentTabsStore.getState().activeTabId).toBe(useDocumentTabsStore.getState().tabs[0]?.id);
    expect(useEditorStore.getState().document).toBeNull();
    expect(dispose).toHaveBeenCalledWith(sourceSession);
    expect(showToast).toHaveBeenCalledWith(expect.stringContaining('partial last cleanup'), 'error');
  });

  it('keeps the restored target authoritative when active-tab disposal partially fails', async () => {
    const source = createBlankDocument(8, 8, 'Source');
    const target = createBlankDocument(8, 8, 'Target');
    useEditorStore.getState().setDocument(source, { dirty: false });
    const sourceSession = useEditorStore.getState().captureDocumentSession();
    useEditorStore.getState().setDocument(target, { dirty: false });
    const targetSession = useEditorStore.getState().captureDocumentSession();
    useEditorStore.getState().restoreDocumentSession(sourceSession);
    useDocumentTabsStore.getState().publish([sessionTab('source', sourceSession), sessionTab('target', targetSession)], 'source');
    const dispose = vi.spyOn(useEditorStore.getState(), 'disposeDocumentSession').mockImplementation(() => {
      throw new Error('partial active cleanup');
    });
    const showToast = vi.fn();
    const { result } = renderHook(() => useDocumentLifecycle(lifecyclePorts(source, showToast)));

    await result.current.closeDocumentTab('source');

    expect(useDocumentTabsStore.getState().activeTabId).toBe('target');
    expect(useDocumentTabsStore.getState().tabs.map((tab) => tab.id)).toEqual(['target']);
    expect(useEditorStore.getState().document).toBe(target);
    expect(dispose).toHaveBeenCalledWith(sourceSession);
    expect(showToast).toHaveBeenCalledWith(expect.stringContaining('partial active cleanup'), 'error');
  });
});

describe('useDocumentLifecycle save identity', () => {
  beforeEach(resetTabAndEditorStores);

  it('holds an inert document fence while archive encoding is in flight', async () => {
    const savedObject = { ...createBlankDocument(8, 8, 'Saved A'), revision: 9 };
    useEditorStore.getState().setDocument(savedObject, { dirty: true });
    const savingSession = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.getState().publish([sessionTab('source', savingSession)], 'source');
    let finishArchive!: (archive: Uint8Array) => void;
    vi.mocked(createGimpshopArchive).mockReturnValueOnce(new Promise((resolve) => { finishArchive = resolve; }));
    const compositor = {
      readLayerPixelsSrgb: vi.fn(),
      readMaskPixelsSrgb: vi.fn(),
    };
    const ports = lifecyclePorts(savedObject);
    ports.compositorRef.current = compositor as never;
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    const save = result.current.saveProject('saved-a.gimpshop');
    const divergent = { ...savedObject };
    expect(ports.tabOperationBusyRef.current).toBe(true);
    expect(() => useEditorStore.getState().setDocument(divergent, { dirty: true }))
      .toThrow('A document tab is still loading');
    finishArchive(new Uint8Array([1, 2, 3]));
    await save;

    expect(useEditorStore.getState().document).toBe(savedObject);
    expect(useEditorStore.getState().dirty).toBe(false);
  });

  it('keeps the editor dirty when exact live state no longer has the saving tab object', async () => {
    const savedObject = { ...createBlankDocument(8, 8, 'Saved A'), revision: 9 };
    useEditorStore.getState().setDocument(savedObject, { dirty: true });
    const savingSession = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.getState().publish([sessionTab('source', savingSession)], 'source');
    let finishArchive!: (archive: Uint8Array) => void;
    vi.mocked(createGimpshopArchive).mockReturnValueOnce(new Promise((resolve) => { finishArchive = resolve; }));
    const ports = lifecyclePorts(savedObject, vi.fn());
    ports.compositorRef.current = { readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() } as never;
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    const save = result.current.saveProject('saved-a.gimpshop');
    const staleTabObject = { ...savedObject };
    const staleTabSession = { ...savingSession, document: staleTabObject, dirty: true };
    useDocumentTabsStore.getState().publish([sessionTab('source', staleTabSession)], 'source');
    finishArchive(new Uint8Array([1, 2, 3]));
    await save;

    expect(useEditorStore.getState().document).toBe(savedObject);
    expect(useEditorStore.getState().dirty).toBe(true);
    expect(useDocumentTabsStore.getState().tabs[0]).toMatchObject({ dirty: true, session: { document: staleTabObject, dirty: true } });
    expect(ports.showToast).toHaveBeenCalledWith(expect.stringContaining('remains unsaved'), 'info');
  });

  it('clears both active authorities when the saving object still owns the tab', async () => {
    const savedObject = { ...createBlankDocument(8, 8, 'Saved A'), revision: 9 };
    useEditorStore.getState().setDocument(savedObject, { dirty: true });
    const savingSession = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.getState().publish([sessionTab('source', savingSession)], 'source');
    vi.mocked(createGimpshopArchive).mockResolvedValueOnce(new Uint8Array([1, 2, 3]));
    const ports = lifecyclePorts(savedObject, vi.fn());
    ports.compositorRef.current = { readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() } as never;
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    await result.current.saveProject('saved-a.gimpshop');

    expect(useEditorStore.getState().dirty).toBe(false);
    expect(useDocumentTabsStore.getState().tabs[0]).toMatchObject({
      dirty: false,
      session: { document: savedObject, dirty: false, savedProjectName: 'saved-a.gimpshop' },
    });
    expect(ports.showToast).toHaveBeenCalledWith('Downloaded saved-a.gimpshop — the browser owns the copy.', 'success');
  });

  it('writes an opened project handle before moving the on-disk savepoint', async () => {
    const savedObject = createBlankDocument(8, 8, 'Saved A');
    useEditorStore.getState().setDocument(savedObject, { dirty: true, savedProjectName: 'opened.gimpshop' });
    const savingSession = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.getState().publish([sessionTab('source', savingSession)], 'source');
    vi.mocked(createGimpshopArchive).mockResolvedValueOnce(new Uint8Array([1, 2, 3]));
    const write = vi.fn().mockResolvedValue(undefined);
    const close = vi.fn().mockResolvedValue(undefined);
    const handle = {
      kind: 'file' as const,
      name: 'opened.gimpshop',
      getFile: vi.fn(),
      queryPermission: vi.fn().mockResolvedValue('granted'),
      createWritable: vi.fn().mockResolvedValue({ write, close }),
    } as unknown as FileSystemFileHandle;
    const ports = lifecyclePorts(savedObject, vi.fn());
    ports.compositorRef.current = { readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() } as never;
    ports.documentFileHandlesRef.current.set('source', handle);
    ports.documentFileHandleDocumentsRef.current.set('source', savedObject);
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    await expect(result.current.saveProject()).resolves.toBe(true);

    expect(write).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
    expect(useDocumentTabsStore.getState().tabs[0]).toMatchObject({ dirty: false, saveDestination: 'on-disk' });
    expect(ports.showToast).toHaveBeenCalledWith('Saved to opened.gimpshop · on disk', 'success');
  });

  it('detaches the old backing handle after Save Project As so later Cmd+S cannot overwrite it', async () => {
    const document = createBlankDocument(8, 8, 'Saved A');
    useEditorStore.getState().setDocument(document, { dirty: true, savedProjectName: 'opened.gimpshop' });
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    vi.mocked(createGimpshopArchive).mockResolvedValue(new Uint8Array([1, 2, 3]));
    const write = vi.fn().mockResolvedValue(undefined);
    const handle = {
      kind: 'file' as const, name: 'opened.gimpshop', getFile: vi.fn(), queryPermission: vi.fn().mockResolvedValue('granted'),
      createWritable: vi.fn().mockResolvedValue({ write, close: vi.fn().mockResolvedValue(undefined) }),
    } as unknown as FileSystemFileHandle;
    const ports = lifecyclePorts(document, vi.fn());
    ports.compositorRef.current = { readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() } as never;
    ports.documentFileHandlesRef.current.set('source', handle);
    ports.documentFileHandleDocumentsRef.current.set('source', document);
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    await expect(result.current.saveProject('copy.gimpshop')).resolves.toBe(true);
    expect(ports.documentFileHandlesRef.current.has('source')).toBe(false);
    useEditorStore.getState().markDocumentDirty();
    await result.current.saveProject();
    expect(write).not.toHaveBeenCalled();
  });
});
