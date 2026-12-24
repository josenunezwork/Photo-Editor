// @vitest-environment jsdom
import { Blob as NodeBlob } from 'node:buffer';
import { useEffect, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Compositor } from '@/engine/Compositor';
import { createEmptyDocumentTab, type DocumentTabSession } from '@/lib/document/documentTabs';
import { downloadBlob } from '@/lib/export/exportFormats';
import { resetAutosaveProtection } from '@/lib/platform/autosaveStatus';
import * as sessionRecovery from '@/lib/platform/sessionRecovery';
import { createGimpshopArchive } from '@/lib/project/gimpshop';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { EMPTY_SAVED_SELECTIONS } from '@/model/SavedSelection';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { createHistoryState } from '@/state/history';
import { CanvasActionsProvider, useCanvasActionsRegistry, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { AutosaveProtectionIndicator } from '@/ui/layout/AutosaveProtectionIndicator';
import { useDocumentLifecycle, type DocumentLifecyclePorts } from './useDocumentIO';

vi.mock('@/lib/project/gimpshop', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/project/gimpshop')>(),
  createGimpshopArchive: vi.fn(),
}));

vi.mock('@/lib/export/exportFormats', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/export/exportFormats')>(),
  downloadBlob: vi.fn(),
}));

vi.mock('@/ui/primitives', () => ({
  Tooltip: ({ children, content }: { children: ReactNode; content: ReactNode }) => (
    <span data-tooltip={String(content)}>{children}</span>
  ),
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

function makeDocument(name = 'Private Session Photo'): Document {
  const layer = createRasterLayer({ id: 'layer-1', name: 'Background', width: SIZE, height: SIZE });
  return createDocument({ id: 'doc-rescue-1', name, width: SIZE, height: SIZE, layers: [layer] });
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

function InstallActions({ actions }: { actions: CanvasActions }) {
  const { setActions } = useCanvasActionsRegistry();
  useEffect(() => { setActions(actions); }, [actions, setActions]);
  return null;
}

describe('autosave failure rescue end-to-end (no IndexedDB)', () => {
  beforeEach(() => {
    resetAutosaveProtection();
    vi.stubGlobal('Blob', NodeBlob);
    vi.mocked(createGimpshopArchive).mockResolvedValue(new Uint8Array([9, 8, 7]));
    vi.mocked(downloadBlob).mockClear();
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
    cleanup();
    resetAutosaveProtection();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('surfaces Not protected when IndexedDB is unavailable, rescues work straight to a .gimpshop download, and clears once recovery works again', async () => {
    const tabId = 'tab-no-idb';
    const document = makeDocument('Private Session Photo');
    openDirtyTab(tabId, document);

    // Private browsing / disabled IndexedDB: checkpoint fails with 'unavailable'.
    vi.stubGlobal('indexedDB', undefined);
    const unavailableResult = await sessionRecovery.saveTiledRecoverySession({
      document,
      savedSelections: EMPTY_SAVED_SELECTIONS,
      readLayerPixels: () => ({ width: SIZE, height: SIZE, data: rgba(71) }),
      readMaskPixels: () => null,
      tabId,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
    expect(unavailableResult.status).toBe('unavailable');

    const showToast = vi.fn();
    const compositor = createMockCompositor();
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
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    const actions = {
      saveProject: result.current.saveProject,
    } as unknown as CanvasActions;

    render(
      <CanvasActionsProvider>
        <InstallActions actions={actions} />
        <AutosaveProtectionIndicator />
      </CanvasActionsProvider>,
    );

    const pill = await screen.findByRole('button', { name: /Crash recovery is unavailable/i });
    expect(pill.textContent).toContain('Not protected');

    // Clicking the status-bar rescue pill downloads a .gimpshop file without touching IndexedDB.
    fireEvent.click(pill);
    await waitFor(() => expect(downloadBlob).toHaveBeenCalledTimes(1));
    expect(vi.mocked(downloadBlob).mock.calls[0]?.[1]).toBe('Private Session Photo.gimpshop');
    expect(showToast).toHaveBeenCalledWith(expect.stringContaining('Private Session Photo.gimpshop'), 'success');

    // Once IndexedDB becomes available again and a checkpoint lands, the pill disappears.
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    await act(async () => {
      const recovered = await sessionRecovery.saveTiledRecoverySession({
        document,
        savedSelections: EMPTY_SAVED_SELECTIONS,
        readLayerPixels: () => ({ width: SIZE, height: SIZE, data: rgba(71) }),
        readMaskPixels: () => null,
        tabId,
        viewport: { zoom: 1, panX: 0, panY: 0 },
      });
      expect(recovered.status).toBe('saved');
    });

    await waitFor(() => expect(screen.queryByRole('button')).toBeNull());
  });
});
