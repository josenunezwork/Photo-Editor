// @vitest-environment jsdom
import { Blob as NodeBlob } from 'node:buffer';
import { renderHook } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Compositor } from '@/engine/Compositor';
import { createEmptyDocumentTab, type DocumentTabSession } from '@/lib/document/documentTabs';
import * as sessionRecovery from '@/lib/platform/sessionRecovery';
import { createGimpshopArchive } from '@/lib/project/gimpshop';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { EMPTY_SAVED_SELECTIONS } from '@/model/SavedSelection';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { createHistoryState } from '@/state/history';
import { useDocumentLifecycle, type DocumentLifecyclePorts } from './useDocumentIO';

vi.mock('@/lib/project/gimpshop', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/project/gimpshop')>(),
  createGimpshopArchive: vi.fn(),
}));

vi.mock('@/lib/export/encode', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/export/encode')>(),
  downloadBlob: vi.fn(),
}));

const SIZE = 8;
const rgba = (value: number): Uint8Array =>
  Uint8Array.from({ length: SIZE * SIZE * 4 }, (_, i) => (i % 4 === 3 ? 255 : value));

function createMockCompositor(): Compositor {
  return Object.assign(Object.create(Compositor.prototype) as object, {
    disposed: false,
    isContextLost: () => false,
    invalidate: vi.fn(),
    gl: { NO_ERROR: 0, getError: () => 0, isContextLost: () => false },
    materializeLazyBackupsForSource: vi.fn(),
    bumpLayerSourceRevision: vi.fn(),
    readCompositePixelsSrgb: () => ({ width: SIZE, height: SIZE, data: rgba(149) }),
    readLayerPixelsSrgb: () => ({ width: SIZE, height: SIZE, data: rgba(71) }),
    readMaskPixelsSrgb: () => null,
    resources: {
      getMask: () => null,
      isLayerResourcePaged: () => false,
      ensureLayerSourceTexture: vi.fn(),
    },
  }) as unknown as Compositor;
}

function makeDocument(name = 'Poster'): Document {
  const layer = createRasterLayer({ id: 'layer-1', name: 'Background', width: SIZE, height: SIZE });
  return createDocument({ id: 'doc-1', name, width: SIZE, height: SIZE, layers: [layer] });
}

function openDirtyTab(tabId: string, document: Document): void {
  useEditorStore.getState().setDocument(document, { dirty: true });
  const session = useEditorStore.getState().captureDocumentSession();
  const tab: DocumentTabSession = {
    ...createEmptyDocumentTab(tabId),
    kind: 'document',
    title: document.name,
    dirty: true,
    session,
  };
  useDocumentTabsStore.getState().publish([tab], tabId);
}

function writeCheckpoint(tabId: string, document: Document) {
  return sessionRecovery.saveTiledRecoverySession({
    document,
    savedSelections: EMPTY_SAVED_SELECTIONS,
    readLayerPixels: () => ({ width: SIZE, height: SIZE, data: rgba(71) }),
    readMaskPixels: () => null,
    tabId,
    viewport: { zoom: 1, panX: 0, panY: 0 },
  });
}

function mountLifecycle(
  tabId: string,
  compositor: Compositor,
  handles: [string, FileSystemFileHandle][] = [],
) {
  const showToast = vi.fn();
  const document = useEditorStore.getState().document;
  const ports = {
    document,
    documentTabsRef: {
      get current() { return useDocumentTabsStore.getState().tabs; },
      set current(next: DocumentTabSession[]) { useDocumentTabsStore.getState().publish(next); },
    },
    activeDocumentTabIdRef: {
      get current() { return useDocumentTabsStore.getState().activeTabId ?? tabId; },
      set current(id: string) {
        const state = useDocumentTabsStore.getState();
        state.publish(state.tabs, id);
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
    closeLoadedProjectLayers: vi.fn(),
    compositorRef: { current: compositor },
    confirmDiscardIfNeeded: vi.fn().mockResolvedValue(true),
    deferHeavyWorkRef: { current: new Set() },
    dirtyRef: { current: false },
    documentFileHandlesRef: { current: new Map(handles) },
    documentFileHandleDocumentsRef: { current: new Map(handles.map(([id]) => [id, document])) },
    saveInFlightRef: { current: new Set() },
    fileInputRef: { current: null },
    filePickerModeRef: { current: 'open' },
    inlineTextEditRef: { current: null },
    interactionRef: { current: null },
    isPhotoshop: () => false,
    liquifyRef: { current: null },
    moveRef: { current: null },
    normalizeProjectFileName: (name: string) => name,
    remapImportedProjectIds: (next: Document) => ({ document: next, sourceLayerIdByRuntimeId: new Map() }),
    setCloseDocumentRequest: vi.fn(),
    showToast,
    sourceDocumentDraftIsActive: () => false,
    sourceDocumentEditIsActive: () => false,
    strokeRef: { current: null },
    tabOperationBusyRef: { current: false },
    tabTransitionRef: { current: false },
  } as unknown as DocumentLifecyclePorts;
  return { showToast, ...renderHook(() => useDocumentLifecycle(ports)) };
}

describe('crash recovery savepoint after downloaded vs on-disk project save', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    vi.stubGlobal('Blob', NodeBlob);
    vi.mocked(createGimpshopArchive).mockResolvedValue(new Uint8Array([1, 2, 3]));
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
    useEditorStore.setState({ history: createHistoryState(), dirty: false, savedProjectName: null });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('keeps the recovery checkpoint intact after a downloaded save (Save Project As…)', async () => {
    const tabId = 'tab-download-recovery';
    const document = makeDocument('Poster');
    openDirtyTab(tabId, document);
    await expect(writeCheckpoint(tabId, document)).resolves.toMatchObject({ status: 'saved' });

    const { result } = mountLifecycle(tabId, createMockCompositor());
    await expect(result.current.saveProject('poster-copy.gimpshop')).resolves.toBe(true);

    // Unconfirmed downloads must not register a recovery savepoint or clear dirty.
    expect(useEditorStore.getState().dirty).toBe(true);
    expect(sessionRecovery.recoverySavepointCovers(tabId, document, EMPTY_SAVED_SELECTIONS)).toBe(false);

    // Subsequent autosave / departure flush must keep the recovery checkpoint intact.
    await writeCheckpoint(tabId, document);
    const stored = await sessionRecovery.loadRecoverySession(tabId);
    expect(stored && sessionRecovery.isTiledRecoverySession(stored) ? stored.document.name : null).toBe('Poster');
  });

  it('records the savepoint and clears the old checkpoint after a confirmed on-disk save', async () => {
    const tabId = 'tab-ondisk-recovery';
    const document = makeDocument('Poster');
    openDirtyTab(tabId, document);
    await expect(writeCheckpoint(tabId, document)).resolves.toMatchObject({ status: 'saved' });

    const fileHandle = {
      kind: 'file' as const,
      name: 'poster.gimpshop',
      queryPermission: async () => 'granted',
      createWritable: async () => ({ write: vi.fn(), close: vi.fn() }),
    } as unknown as FileSystemFileHandle;

    const { result } = mountLifecycle(tabId, createMockCompositor(), [[tabId, fileHandle]]);
    await expect(result.current.saveProject()).resolves.toBe(true);

    expect(useEditorStore.getState().dirty).toBe(false);
    expect(sessionRecovery.recoverySavepointCovers(tabId, document, EMPTY_SAVED_SELECTIONS)).toBe(true);

    // Wait for save-time cleanup or departure write to settle: checkpoint is cleared.
    await expect(writeCheckpoint(tabId, document)).resolves.toMatchObject({ status: 'unchanged', writtenTiles: 0 });
    await expect(sessionRecovery.loadRecoverySession(tabId)).resolves.toBeNull();
  });
});
