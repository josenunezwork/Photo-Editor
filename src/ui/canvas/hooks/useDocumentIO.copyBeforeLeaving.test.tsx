// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createEmptyDocumentTab, type DocumentTabSession } from '@/lib/document/documentTabs';
import { createBlankDocument } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore, type EditorDocumentSession } from '@/state/editorStore';
import * as documentPaging from './documentTabPaging';
import { useDocumentLifecycle, type DocumentLifecyclePorts } from './useDocumentIO';

vi.mock('./copyBeforeLeaving', () => {
  throw new Error('Failed to fetch dynamically imported module: copyBeforeLeaving.js');
});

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
  document: NonNullable<ReturnType<typeof useEditorStore.getState>['document']>,
  showToast = vi.fn(),
): DocumentLifecyclePorts {
  return {
    document,
    activeDocumentTabIdRef: {
      get current() { return useDocumentTabsStore.getState().activeTabId ?? 'source'; },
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
    closeLoadedProjectLayers: vi.fn(),
    compositorRef: { current: null },
    confirmDiscardIfNeeded: vi.fn().mockResolvedValue(true),
    deferHeavyWorkRef: { current: new Set() },
    dirtyRef: { current: false },
    documentTabsRef: {
      get current() { return useDocumentTabsStore.getState().tabs; },
      set current(tabs: DocumentTabSession[]) {
        const state = useDocumentTabsStore.getState();
        state.publish(tabs, state.activeTabId);
      },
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
    remapImportedProjectIds: (value) => ({
      document: value,
      sourceLayerIdByRuntimeId: new Map(value.layers.map((layer) => [layer.id, layer.id])),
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

afterEach(() => {
  vi.restoreAllMocks();
  useEditorStore.getState().setDocument(null);
  useDocumentTabsStore.getState().publish([], null);
});

describe('switchDocumentTab without copyBeforeLeaving', () => {
  it('switches away from a changed photo that leaves memory and keeps its work intact', async () => {
    const source = createBlankDocument(8, 8, 'Source');
    const target = createBlankDocument(8, 8, 'Target');
    useEditorStore.getState().setDocument(target, { dirty: false });
    const targetSession = useEditorStore.getState().captureDocumentSession();
    useEditorStore.getState().setDocument(source, { dirty: true });
    const editedSource = useEditorStore.getState().document!;
    const sourceSession = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.getState().publish(
      [sessionTab('source', sourceSession), sessionTab('target', targetSession)],
      'source',
    );
    vi.spyOn(documentPaging, 'photosLeftLoaded').mockReturnValue(new Set());

    const leavingId = editedSource.layers[0]!.id;
    const arrivingId = target.layers[0]!.id;
    const stored = new Set([arrivingId]);
    const pageLayerResource = vi.fn(async (id: string) => { stored.add(id); return true; });
    const hydrateLayerResource = vi.fn(async (id: string) => { stored.delete(id); });
    const showToast = vi.fn();
    const ports = lifecyclePorts(editedSource, showToast);
    ports.compositorRef.current = {
      invalidate: vi.fn(),
      getSourceRevision: () => 0,
      invalidateLayerCache: vi.fn(),
      resources: {
        documentResourceIds: () => undefined,
        rememberDocumentResourceIds: vi.fn(),
        residentLayerResourceIds: () => [],
        pageLayerResource,
        hydrateLayerResource,
        isLayerResourcePaged: (id: string) => stored.has(id),
      },
    } as never;

    const { result } = renderHook(() => useDocumentLifecycle(ports));
    await result.current.switchDocumentTab('target');

    expect(useEditorStore.getState().document?.id).toBe(target.id);
    expect(useDocumentTabsStore.getState().activeTabId).toBe('target');
    expect(showToast).not.toHaveBeenCalled();
    expect(pageLayerResource).toHaveBeenCalledWith(leavingId, expect.any(Function), 0);
    expect([stored.has(leavingId), stored.has(arrivingId)]).toEqual([true, false]);
    const parkedSource = useDocumentTabsStore.getState().tabs.find((tab) => tab.id === 'source');
    expect(parkedSource).toMatchObject({ dirty: true });
    expect(parkedSource?.session?.document).toBe(editedSource);
    expect(parkedSource?.session?.dirty).toBe(true);

    await result.current.switchDocumentTab('source');
    expect(useEditorStore.getState().document).toBe(editedSource);
    expect(useEditorStore.getState().dirty).toBe(true);
    expect(hydrateLayerResource).toHaveBeenCalledWith(leavingId);
    expect(stored.has(leavingId)).toBe(false);
  });
});
