// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createEmptyDocumentTab, type DocumentTabSession } from '@/lib/document/documentTabs';
import type { DocumentTabTransitionObservation } from '@/lib/document/documentTabTransitionOutcome';
import { createBlankDocument } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore, type EditorDocumentSession } from '@/state/editorStore';
import { createHistoryState, type Command } from '@/state/history';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useDocumentLifecycle, type DocumentLifecyclePorts } from '@/ui/canvas/hooks/useDocumentIO';
import { ASK_SET_CLOSE_RETRY_WINDOW_MS, closeAskSetPreviewTabs, type AskSetOpenedTab } from './AskSetSheet';

function sessionTab(id: string, session: EditorDocumentSession): DocumentTabSession {
  return { ...createEmptyDocumentTab(id), kind: 'document', title: id, dirty: session.dirty, session };
}

// The real tab lifecycle (the close path the sheet uses in the app), with only renderer and file ports faked.
function lifecyclePorts(document: NonNullable<ReturnType<typeof useEditorStore.getState>['document']>): DocumentLifecyclePorts {
  let compositor: DocumentLifecyclePorts['compositorRef']['current'] = null;
  return {
    document,
    activeDocumentTabIdRef: {
      get current() { return useDocumentTabsStore.getState().activeTabId ?? 'source'; },
      set current(activeTabId: string) { const state = useDocumentTabsStore.getState(); state.publish(state.tabs, activeTabId); },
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
    compositorRef: {
      get current() { return compositor; },
      set current(value) {
        if (value) {
          Object.assign(value, Object.assign({ getSourceRevision: () => 0, invalidateLayerCache: vi.fn(), captureCompositeSample: vi.fn(() => ({ width: 1, height: 1, data: new Uint8Array(4) })) }, value));
          Object.assign(value, { resources: Object.assign({ residentLayerResourceIds: () => [], documentResourceIds: () => undefined, rememberDocumentResourceIds: vi.fn(), pageLayerResource: vi.fn().mockResolvedValue(true), hydrateLayerResource: vi.fn(), isLayerResourcePaged: () => false }, value.resources) });
        }
        compositor = value;
      },
    },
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
    normalizeProjectFileName: name => name,
    remapImportedProjectIds: nextDocument => ({ document: nextDocument, sourceLayerIdByRuntimeId: new Map() }),
    setCloseDocumentRequest: vi.fn(),
    showToast: vi.fn(),
    sourceDocumentDraftIsActive: () => false,
    sourceDocumentEditIsActive: () => false,
    strokeRef: { current: null },
    tabOperationBusyRef: { current: false },
    tabTransitionRef: { current: false },
  };
}

const initialTabs = useDocumentTabsStore.getState();
const initialEditor = useEditorStore.getState();
beforeEach(() => {
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null, busy: false, transitioning: false,
    automationLease: null, automationIsolation: null, savedDocumentByTabId: new Map() });
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ history: createHistoryState(), dirty: false, savedProjectName: null });
});
afterEach(() => {
  vi.useRealTimers();
  useDocumentTabsStore.setState(initialTabs, true);
  useEditorStore.setState(initialEditor, true);
});

/** A user tab 'source' (active) and a preview tab 'preview' the sheet opened, closed through the real lifecycle. */
function setup() {
  const source = createBlankDocument(8, 8, 'Source');
  const preview = createBlankDocument(8, 8, 'Preview');
  useEditorStore.getState().setDocument(source, { dirty: false });
  const sourceSession = useEditorStore.getState().captureDocumentSession();
  useEditorStore.getState().setDocument(preview, { dirty: false });
  const previewSession = useEditorStore.getState().captureDocumentSession();
  useEditorStore.getState().restoreDocumentSession(sourceSession);
  useDocumentTabsStore.getState().publish([sessionTab('source', sourceSession), sessionTab('preview', previewSession)], 'source');
  const ports = lifecyclePorts(source);
  const { result } = renderHook(() => useDocumentLifecycle(ports));
  const outcomes: string[] = [];
  const closeDocumentTab = vi.fn((tabId: string, observer?: (observation: DocumentTabTransitionObservation) => void) =>
    result.current.closeDocumentTab(tabId, observation => {
      if (observation.phase === 'settled') outcomes.push(`${observation.outcome.disposition}:${observation.outcome.code}`);
      observer?.(observation);
    }));
  const actions = { closeDocumentTab } as unknown as CanvasActions;
  const opened = new Map<string, AskSetOpenedTab>([['preview', { document: preview, history: previewSession.history }]]);
  const tabIds = () => useDocumentTabsStore.getState().tabs.map(tab => tab.id);
  /** Another tab operation (a switch during an apply or prepare) holds the tab system. */
  const hold = (busy: boolean) => { ports.tabOperationBusyRef.current = busy; useDocumentTabsStore.getState().setBusy(busy); };
  return { previewSession, ports, actions, closeDocumentTab, outcomes, opened, tabIds, hold };
}

it('retries a close the real tab lifecycle refused as busy, once the other tab operation settles', async () => {
  const t = setup();
  t.hold(true);
  const closing = closeAskSetPreviewTabs(t.opened, t.actions);
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(t.outcomes).toEqual(['refused:busy']);
  expect(t.tabIds()).toEqual(['source', 'preview']);
  t.hold(false);
  await closing;
  expect(t.outcomes).toEqual(['refused:busy', 'completed:none']);
  expect(t.tabIds()).toEqual(['source']);
  expect(useEditorStore.getState().document?.name).toBe('Source');
});

it('re-checks the tab before the retry: a preview changed while the close waited stays open', async () => {
  const t = setup();
  t.hold(true);
  const closing = closeAskSetPreviewTabs(t.opened, t.actions);
  await new Promise(resolve => setTimeout(resolve, 0));
  const state = useDocumentTabsStore.getState();
  state.publish(state.tabs.map(tab => tab.id === 'preview' ? sessionTab('preview', { ...t.previewSession, document: createBlankDocument(8, 8, 'Kept') }) : tab), 'source');
  t.hold(false);
  await closing;
  expect(t.closeDocumentTab).toHaveBeenCalledTimes(1);
  expect(t.tabIds()).toEqual(['source', 'preview']);
});

it('keeps a preview edited and undone back to its opening document (its redo entry would be lost)', async () => {
  const t = setup();
  const redo = [{ label: 'Brush' } as unknown as Command];
  const state = useDocumentTabsStore.getState();
  state.publish(state.tabs.map(tab => tab.id === 'preview' ? sessionTab('preview', { ...t.previewSession, history: { ...t.previewSession.history, redoStack: redo } }) : tab), 'source');
  await closeAskSetPreviewTabs(t.opened, t.actions);
  expect(t.closeDocumentTab).not.toHaveBeenCalled();
  expect(t.tabIds()).toEqual(['source', 'preview']);
});

it('closes a preview whose History was copied but holds no entry made after opening', async () => {
  const t = setup();
  const state = useDocumentTabsStore.getState();
  state.publish(state.tabs.map(tab => tab.id === 'preview' ? sessionTab('preview', { ...t.previewSession, history: { ...t.previewSession.history, undoStack: [...t.previewSession.history.undoStack] } }) : tab), 'source');
  await closeAskSetPreviewTabs(t.opened, t.actions);
  expect(t.tabIds()).toEqual(['source']);
});

it('gives up after a bounded time when the tab system never settles, leaving the preview open', async () => {
  vi.useFakeTimers();
  const t = setup();
  t.hold(true);
  let settled = false;
  const closing = closeAskSetPreviewTabs(t.opened, t.actions).then(() => { settled = true; });
  await vi.advanceTimersByTimeAsync(ASK_SET_CLOSE_RETRY_WINDOW_MS + 1_000);
  await closing;
  expect(settled).toBe(true);
  expect(t.outcomes.every(outcome => outcome === 'refused:busy')).toBe(true);
  expect(t.tabIds()).toEqual(['source', 'preview']);
});
