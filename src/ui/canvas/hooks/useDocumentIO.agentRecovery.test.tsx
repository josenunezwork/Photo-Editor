// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createEmptyDocumentTab, type DocumentTabSession } from '@/lib/document/documentTabs';
import { createBlankDocument } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore, type EditorDocumentSession } from '@/state/editorStore';
import { createHistoryState } from '@/state/history';

import { useDocumentLifecycle, type DocumentLifecyclePorts } from './useDocumentIO';

vi.mock('@/lib/project/gimpshop', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/project/gimpshop')>(),
  createGimpshopArchive: vi.fn(),
}));

vi.mock('@/lib/image/open', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/image/open')>(),
  decodeToDocument: vi.fn(),
}));

vi.mock('@/lib/export/exportFormats', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/export/exportFormats')>(),
  downloadBlob: vi.fn(),
}));

function sessionTab(id: string, session: EditorDocumentSession): DocumentTabSession {
  return {
    ...createEmptyDocumentTab(id),
    kind: 'document',
    title: session.document?.name ?? id,
    dirty: session.dirty,
    session,
  };
}

function lifecyclePorts(
  document: NonNullable<ReturnType<typeof useEditorStore.getState>['document']> | null,
  showToast = vi.fn(),
  sourceDocumentEditIsActive: () => boolean = () => false,
): DocumentLifecyclePorts {
  return {
    document,
    activeDocumentTabIdRef: { current: 'source' },
    activeSpatialContentAwareFillLeaseRef: { current: null },
    activeSpatialDocumentIsolationRef: { current: null },
    captureRecentAssetRef: { current: vi.fn() },
    latestRecentCaptureTokensRef: { current: new Map() },
    activeRecentCaptureTokensRef: { current: new Set() },
    recentCapturePredecessorsRef: { current: new WeakMap() },
    recentCaptureStatesRef: { current: new Map() },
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
    sourceDocumentEditIsActive,
    strokeRef: { current: null },
    tabOperationBusyRef: { current: false },
    tabTransitionRef: { current: false },
  };
}

function resetStores(): void {
  useDocumentTabsStore.setState({
    tabs: [], activeTabId: null, busy: false, transitioning: false,
    automationLease: null, automationIsolation: null, savedDocumentByTabId: new Map(),
  });
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ history: createHistoryState(), dirty: false, savedProjectName: null });
}


describe('document save and close recovery', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetStores();
  });

  it('keeps the edited document and its undo history when Save and Close fails, then permits a retry', async () => {
    const original = createBlankDocument(8, 8, 'Original');
    useEditorStore.getState().setDocument(original, { dirty: true, savedProjectName: 'opened.gimpshop' });
    const opened = useEditorStore.getState().document!;
    useEditorStore.getState().commitDocumentChange('Rename', opened, { ...opened, name: 'Edited' });
    const edited = useEditorStore.getState().document!;
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    const write = vi.fn().mockRejectedValueOnce(new Error('Disk full')).mockResolvedValueOnce(undefined);
    const close = vi.fn().mockResolvedValue(undefined);
    const handle = { kind: 'file', name: 'opened.gimpshop', queryPermission: vi.fn().mockResolvedValue('granted'), createWritable: vi.fn().mockResolvedValue({ write, close }) } as unknown as FileSystemFileHandle;
    let request: import('@/ui/dialogs/CloseDocumentDialog').CloseDocumentRequest | null = null;
    const ports = { ...lifecyclePorts(edited), setCloseDocumentRequest: (next: import('@/ui/dialogs/CloseDocumentDialog').CloseDocumentRequest | null) => { request = next; } };
    ports.compositorRef.current = { readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() } as never;
    ports.documentFileHandlesRef.current.set('source', handle);
    ports.documentFileHandleDocumentsRef.current.set('source', edited);
    const { createGimpshopArchive } = await import('@/lib/project/gimpshop');
    vi.mocked(createGimpshopArchive).mockResolvedValue(new Uint8Array([1, 2, 3]));
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    const firstClose = result.current.closeDocumentTab('source');
    (request as import('@/ui/dialogs/CloseDocumentDialog').CloseDocumentRequest | null)?.resolve('save');
    await firstClose;
    expect(useEditorStore.getState().document).toBe(edited);
    expect(useEditorStore.getState().dirty).toBe(true);
    expect(useDocumentTabsStore.getState().tabs[0]?.kind).toBe('document');
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.name).toBe('Original');
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document?.name).toBe('Edited');

    await expect(result.current.saveProject()).resolves.toBe(true);
    expect(write).toHaveBeenCalledTimes(2);
    expect(close).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().dirty).toBe(false);
    expect(useDocumentTabsStore.getState().tabs[0]?.kind).toBe('document');
  });

  it('does not discard an edit made after the close confirmation opened', async () => {
    const document = createBlankDocument(8, 8, 'Original');
    useEditorStore.getState().setDocument(document, { dirty: true });
    const live = useEditorStore.getState().document!;
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    let request: import('@/ui/dialogs/CloseDocumentDialog').CloseDocumentRequest | null = null;
    const ports = { ...lifecyclePorts(live), setCloseDocumentRequest: (next: import('@/ui/dialogs/CloseDocumentDialog').CloseDocumentRequest | null) => { request = next; } };
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    const closing = result.current.closeDocumentTab('source');
    useEditorStore.getState().commitDocumentChange('Rename', live, { ...live, name: 'Newer edit' });
    (request as import('@/ui/dialogs/CloseDocumentDialog').CloseDocumentRequest | null)?.resolve('discard');
    await closing;
    expect(useEditorStore.getState().document?.name).toBe('Newer edit');
    expect(useEditorStore.getState().dirty).toBe(true);
    expect(useDocumentTabsStore.getState().tabs[0]?.kind).toBe('document');
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.name).toBe('Original');
  });
});


describe('opening images safely', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetStores();
  });

  it('leaves a dirty document, its history and its file handle intact when replacement is declined', async () => {
    const original = createBlankDocument(8, 8, 'Original');
    useEditorStore.getState().setDocument(original, { dirty: true });
    const live = useEditorStore.getState().document!;
    useEditorStore.getState().commitDocumentChange('Rename', live, { ...live, name: 'Edited' });
    const edited = useEditorStore.getState().document!;
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    const handle = { kind: 'file', name: 'source.gimpshop' } as FileSystemFileHandle;
    const ports = lifecyclePorts(edited);
    ports.compositorRef.current = { caps: { maxTextureSize: 4096 }, resources: {} } as never;
    vi.mocked(ports.confirmDiscardIfNeeded).mockResolvedValue(false);
    ports.documentFileHandlesRef.current.set('source', handle);
    ports.documentFileHandleDocumentsRef.current.set('source', edited);
    const { decodeToDocument } = await import('@/lib/image/open');
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    await result.current.openImage(new File(['image'], 'replacement.png', { type: 'image/png' }), 'open');

    expect(decodeToDocument).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(edited);
    expect(useEditorStore.getState().dirty).toBe(true);
    expect(useDocumentTabsStore.getState().tabs.map((tab) => tab.id)).toEqual(['source']);
    expect(ports.documentFileHandlesRef.current.get('source')).toBe(handle);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.name).toBe('Original');
  });

  it('opens an image in a new tab while preserving the dirty source and its disk handle', async () => {
    const source = createBlankDocument(8, 8, 'Source');
    const opened = createBlankDocument(8, 8, 'Opened');
    useEditorStore.getState().setDocument(source, { dirty: true });
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    const handle = { kind: 'file', name: 'source.gimpshop' } as FileSystemFileHandle;
    const ports = { ...lifecyclePorts(source), activeDocumentTabIdRef: {
      get current() { return useDocumentTabsStore.getState().activeTabId ?? 'source'; },
      set current(id: string) { const state = useDocumentTabsStore.getState(); state.publish(state.tabs, id); },
    } };
    ports.compositorRef.current = {
      caps: { maxTextureSize: 4096 },
      captureCompositeSample: () => ({ width: 1, height: 1, data: new Uint8Array(4) }),
      getSourceRevision: () => 0, invalidateLayerCache: vi.fn(),
      resources: { disposeAll: vi.fn(), pageLayerResource: vi.fn().mockResolvedValue(true), hydrateLayerResource: vi.fn(),
        isLayerResourcePaged: () => false, residentLayerResourceIds: () => [], documentResourceIds: () => undefined,
        rememberDocumentResourceIds: vi.fn() },
    } as never;
    ports.documentFileHandlesRef.current.set('source', handle);
    ports.documentFileHandleDocumentsRef.current.set('source', source);
    const { decodeToDocument } = await import('@/lib/image/open');
    vi.mocked(decodeToDocument).mockResolvedValueOnce({ document: opened } as never);
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    await expect(result.current.openImageInDocumentTab(new File(['image'], 'opened.png', { type: 'image/png' }), 'open')).resolves.toBe(true);

    const state = useDocumentTabsStore.getState();
    expect(state.activeTabId).not.toBe('source');
    expect(useEditorStore.getState().document).toBe(opened);
    expect(state.tabs.find((tab) => tab.id === 'source')?.session).toMatchObject({ document: source, dirty: true });
    expect(ports.documentFileHandlesRef.current.get('source')).toBe(handle);
    expect(ports.documentFileHandleDocumentsRef.current.get('source')).toBe(source);
    expect(ports.documentFileHandlesRef.current.has(state.activeTabId!)).toBe(false);
  });
});
