// @vitest-environment jsdom
import { cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { analysePhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { createEmptyDocumentTab, type DocumentTabSession } from '@/lib/document/documentTabs';
import type { DocumentTabTransitionObservation } from '@/lib/document/documentTabTransitionOutcome';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryProject } from '@/lib/library/types';
import { createBlankDocument, type Document } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore, type EditorDocumentSession } from '@/state/editorStore';
import { createHistoryState } from '@/state/history';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useDocumentLifecycle, type DocumentLifecyclePorts } from '@/ui/canvas/hooks/useDocumentIO';
import { TooltipProvider } from '@/ui/primitives';
import { chooseSelectOption } from '@/ui/automation/agentRun/chooseSelectOption';
import { AskSetSheet } from './AskSetSheet';
import { ASK_SET_COPY as COPY } from './askSetCopy';
import type { KeptAskLook } from './askSetLook';

function sessionTab(id: string, session: EditorDocumentSession): DocumentTabSession {
  return { ...createEmptyDocumentTab(id), kind: 'document', title: id, dirty: session.dirty, session };
}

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
      set current(value) { compositor = value; },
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
const initialLibrary = useLibraryStore.getState();

beforeEach(() => {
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
  useLibraryStore.setState(initialLibrary, true);
  rememberProjectPhotoSelection('project', []);
  useDocumentTabsStore.setState(initialTabs, true);
  useEditorStore.setState(initialEditor, true);
});

describe('AskSetSheet scope switch with temporary preview tabs', () => {
  // Defect: AskSetSheet.tsx:110-113 reads all tabs from useDocumentTabsStore without closing or excluding previewTabs's own temporary project preview tabs when switching scope to 'tabs'.
  it.fails('does not leak the sheet\'s own temporary project preview tabs into Open Photos when switching scope from Selected Photos to Open Photos', async () => {
    const project: LibraryProject = {
      id: 'project',
      name: 'Spring',
      createdAt: 1,
      updatedAt: 1,
      documents: ['One', 'Two'].map(title => ({
        id: title,
        title,
        addedAt: 1,
        width: 8,
        height: 8,
        layerCount: 1,
        thumbnail: null,
        source: { kind: 'snapshot', tileDocumentId: title },
      })),
    };
    useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
    rememberProjectPhotoSelection(project.id, ['One', 'Two']);

    // Only the source photo is open in the tab strip — no other open tabs exist.
    const source = createBlankDocument(8, 8, 'Source');
    useEditorStore.getState().setDocument(source, { dirty: false });
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    const look: KeptAskLook = {
      name: 'Warm look',
      sourceDocumentId: source.id,
      sourceLongEdge: 8,
      operations: [{ kind: 'exposure', exposureMilliEv: 200 }],
      target: analysePhotoStatistics(new Uint8Array(8 * 8 * 4).fill(128))!,
    };

    const ports = lifecyclePorts(source);
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    const actions = {
      openLibrarySnapshotInTab: async (_id: string, title: string) => {
        const tabs = useDocumentTabsStore.getState();
        const parked = useEditorStore.getState().captureDocumentSession();
        useEditorStore.getState().setDocument(createBlankDocument(8, 8, title), { dirty: false });
        tabs.publish([
          ...tabs.tabs.map(tab => tab.id === tabs.activeTabId ? sessionTab(tab.id, parked) : tab),
          sessionTab(title, useEditorStore.getState().captureDocumentSession()),
        ], title);
        return { opened: true };
      },
      previewAskSetLook: async (document: Document) => ({
        before: document,
        after: { ...document, layers: [...document.layers] },
        url: 'data:image/png;base64,',
        plainUrl: '',
        operations: look.operations,
      }),
      switchDocumentTab: (id: string) => result.current.switchDocumentTab(id),
      closeDocumentTab: (id: string, observer?: (observation: DocumentTabTransitionObservation) => void) => result.current.closeDocumentTab(id, observer),
    } as unknown as CanvasActions;

    const sheet = render(<TooltipProvider><AskSetSheet look={look} actions={actions} onClose={vi.fn()} /></TooltipProvider>);
    try {
      await waitFor(() => expect(screen.getByRole('button', { name: COPY.keepCount(2) }).hasAttribute('disabled')).toBe(false));
      expect(useDocumentTabsStore.getState().tabs.map(tab => tab.id)).toEqual(['source', 'One', 'Two']);

      // Switch target scope to Open Photos: the person only had Source open, so there are 0 other open photos.
      chooseSelectOption(screen.getByRole('combobox', { name: COPY.targets }), COPY.tabs);
      await waitFor(() => expect(screen.queryByText(COPY.preparing)).toBeNull());
      expect(screen.queryByRole('checkbox', { name: 'One' })).toBeNull();
      expect(screen.queryByRole('checkbox', { name: 'Two' })).toBeNull();
      expect(screen.getByText(COPY.empty)).toBeTruthy();
    } finally {
      sheet.unmount();
    }
  });
});
