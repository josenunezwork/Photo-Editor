// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument, type Document } from '@/model/Document';
import { createEmptyDocumentTab, type DocumentTabSession } from '@/lib/document/documentTabs';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import {
  editorDocumentSessionsEqual,
  useEditorStore,
  type DocumentTransitionToken,
  type EditorDocumentSession,
} from '@/state/editorStore';
import { createHistoryState } from '@/state/history';
import type { Compositor } from '@/engine/Compositor';
import { useDocumentLifecycle, type DocumentLifecyclePorts } from './useDocumentIO';
import { DOCUMENT_IO_ERROR_COPY } from './documentIoErrorCopy';

type NewTabSource = Readonly<{ document: Document | null; tabId: string }>;
type NewTabOptions = {
  readonly retainBusyOnSuccess?: boolean;
  readonly executionGateAlreadyOwned?: boolean;
  readonly transitionToken?: DocumentTransitionToken;
  readonly beforePending?: (token: DocumentTransitionToken, source: NewTabSource) => Promise<void> | void;
};
type NewTabRunner = (
  title: string,
  operation: (token: DocumentTransitionToken) => Promise<unknown>,
  options?: NewTabOptions,
) => Promise<boolean>;

function sessionTab(id: string, session: EditorDocumentSession): DocumentTabSession {
  return {
    ...createEmptyDocumentTab(id),
    kind: 'document',
    title: session.document?.name ?? id,
    dirty: session.dirty,
    session,
  };
}

function emptyTab(id: string): DocumentTabSession {
  return { ...createEmptyDocumentTab(id), title: 'Untitled' };
}

function lifecyclePorts(
  document: Document | null,
  showToast = vi.fn(),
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
    sourceDocumentEditIsActive: () => false,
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
  useEditorStore.setState({
    history: createHistoryState(), dirty: false, savedProjectName: null,
    savedProjectDestination: null, studioPublicationTransitionQuarantine: null,
  });
  useEditorStore.getState().setDocument(null);
}

function documentWithHistory(name: string): { document: Document; session: EditorDocumentSession } {
  const initial = createBlankDocument(8, 8, name);
  useEditorStore.getState().setDocument(initial, { dirty: false });
  useEditorStore.getState().commitDocumentChange('Autopilot source edit', initial, {
    ...initial,
    name: `${name} edited`,
  });
  const document = useEditorStore.getState().document;
  if (!document) throw new Error('fixture failed to publish document');
  return { document, session: useEditorStore.getState().captureDocumentSession() };
}

function setupSourceAndInactive(): {
  source: Document;
  sourceSession: EditorDocumentSession;
  inactive: Document;
  inactiveSession: EditorDocumentSession;
} {
  const source = documentWithHistory('Source');
  const inactive = documentWithHistory('Inactive');
  useEditorStore.getState().restoreDocumentSession(source.session);
  useDocumentTabsStore.getState().publish([
    sessionTab('source', source.session),
    sessionTab('inactive', inactive.session),
  ], 'source');
  return { source: source.document, sourceSession: source.session, inactive: inactive.document, inactiveSession: inactive.session };
}

function runner(result: { current: ReturnType<typeof useDocumentLifecycle> }): NewTabRunner {
  return result.current.runAsNewDocumentTab as unknown as NewTabRunner;
}

beforeEach(resetStores);
afterEach(() => {
  const state = useEditorStore.getState();
  if (state.studioPublicationTransitionQuarantine !== null) {
    useEditorStore.setState({ studioPublicationTransitionQuarantine: null });
  }
  resetStores();
});

describe('Autopilot document output tab transactions', () => {
  it('publishes an independent editable output while retaining every source tab and its history', async () => {
    const { source, sourceSession, inactiveSession } = setupSourceAndInactive();
    expect(sourceSession.history.undoStack).toHaveLength(1);
    expect(inactiveSession.history.undoStack).toHaveLength(1);
    const { result } = renderHook(() => useDocumentLifecycle(lifecyclePorts(source)));
    const output = createBlankDocument(8, 8, 'Autopilot output');

    await expect(runner(result)('Autopilot output', async (token) => {
      useEditorStore.getState().setDocument(output, { dirty: true, transitionToken: token });
    })).resolves.toBe(true);

    const tabs = useDocumentTabsStore.getState();
    expect(tabs.tabs.map((tab) => tab.id)).toEqual(['source', 'inactive', expect.any(String)]);
    expect(tabs.activeTabId).not.toBe('source');
    expect(tabs.tabs.find((tab) => tab.id === 'source')?.session).toEqual(sourceSession);
    expect(tabs.tabs.find((tab) => tab.id === 'source')?.session?.history).toBe(sourceSession.history);
    expect(tabs.tabs.find((tab) => tab.id === 'inactive')?.session).toEqual(inactiveSession);
    expect(tabs.tabs.find((tab) => tab.id === 'inactive')?.session?.history).toBe(inactiveSession.history);
    expect(useEditorStore.getState().document).toBe(output);
    expect(output).not.toBe(source);
    expect(output.id).not.toBe(source.id);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
  });

  it('keeps inactive documents when an empty active canvas fails before publication', async () => {
    const inactive = documentWithHistory('Inactive');
    const inactiveSession = inactive.session;
    useEditorStore.getState().setDocument(null);
    useDocumentTabsStore.getState().publish([emptyTab('source'), sessionTab('inactive', inactiveSession)], 'source');
    const resources = { disposeAll: vi.fn() };
    const ports = lifecyclePorts(null);
    ports.compositorRef.current = { resources } as unknown as Compositor;
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    await expect(runner(result)('Autopilot output', async () => {
      throw new Error('model output could not be installed');
    })).resolves.toBe(false);

    expect(resources.disposeAll).not.toHaveBeenCalled();
    expect(useDocumentTabsStore.getState().tabs.map((tab) => tab.id)).toEqual(['source', 'inactive']);
    expect(useDocumentTabsStore.getState().tabs[0]?.kind).toBe('empty');
    expect(useDocumentTabsStore.getState().tabs[1]?.session).toEqual(inactiveSession);
    expect(useEditorStore.getState().document).toBeNull();
    expect(useDocumentTabsStore.getState().busy).toBe(false);
    expect(useDocumentTabsStore.getState().transitioning).toBe(false);
    expect(ports.showToast).toHaveBeenCalledExactlyOnceWith(DOCUMENT_IO_ERROR_COPY.openTab, 'error');
  });

  it('rolls back a publication when a tab subscriber throws, preserving source identity and history', async () => {
    const { source, sourceSession, inactiveSession } = setupSourceAndInactive();
    const showToast = vi.fn();
    const ports = lifecyclePorts(source, showToast);
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    const output = createBlankDocument(8, 8, 'Autopilot output');
    let unsubscribe: () => void = () => undefined;
    unsubscribe = useDocumentTabsStore.subscribe((state) => {
      if (state.tabs.some((tab) => tab.id !== 'source' && tab.id !== 'inactive')) {
        unsubscribe();
        throw new Error('tab subscriber publication failed');
      }
    });

    await expect(runner(result)('Autopilot output', async (token) => {
      useEditorStore.getState().setDocument(output, { dirty: true, transitionToken: token });
    })).resolves.toBe(false);

    expect(editorDocumentSessionsEqual(useEditorStore.getState().captureDocumentSession(), sourceSession)).toBe(true);
    expect(useDocumentTabsStore.getState().tabs.map((tab) => tab.id)).toEqual(['source', 'inactive']);
    expect(useDocumentTabsStore.getState().tabs.find((tab) => tab.id === 'inactive')?.session).toEqual(inactiveSession);
    expect(useDocumentTabsStore.getState().activeTabId).toBe('source');
    expect(useDocumentTabsStore.getState().busy).toBe(false);
    expect(useDocumentTabsStore.getState().transitioning).toBe(false);
    expect(showToast).toHaveBeenCalledExactlyOnceWith(DOCUMENT_IO_ERROR_COPY.openTab, 'error');
  });

  it('holds a failed cleanup transition for caller quarantine and recovery', async () => {
    const { source, sourceSession } = setupSourceAndInactive();
    const ports = lifecyclePorts(source);
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    const token = useEditorStore.getState().acquireDocumentTransition();
    const dispose = vi.spyOn(useEditorStore.getState(), 'disposeDocumentSession').mockImplementation(() => {
      throw new Error('native output cleanup is uncertain');
    });
    const output = createBlankDocument(8, 8, 'Autopilot output');

    await expect(runner(result)('Autopilot output', async (transitionToken) => {
      useEditorStore.getState().setDocument(output, { dirty: true, transitionToken });
      throw new Error('publication failed after output installation');
    }, { transitionToken: token })).rejects.toThrow('native output cleanup is uncertain');

    expect(dispose).toHaveBeenCalled();
    useEditorStore.getState().quarantineStudioPublicationTransition(token, 'restoring', 'restore-integrity-failed');
    expect(useEditorStore.getState().studioPublicationTransitionQuarantine).toMatchObject({
      kind: 'studio-publication', phase: 'restoring', reason: 'restore-integrity-failed', documentId: output.id,
    });
    useEditorStore.getState().recoverStudioPublicationTransition(token);
    expect(useEditorStore.getState().document).toBe(source);
    expect(editorDocumentSessionsEqual(useEditorStore.getState().captureDocumentSession(), sourceSession)).toBe(true);
    expect(useEditorStore.getState().studioPublicationTransitionQuarantine).toBeNull();
    dispose.mockRestore();
  });

  it('does not publish a pending tab when Stop arrives before admission', async () => {
    const { source, sourceSession, inactiveSession } = setupSourceAndInactive();
    const ports = lifecyclePorts(source);
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    const stop = new AbortController();
    let operationCalled = false;

    await expect(runner(result)('Autopilot output', async () => {
      operationCalled = true;
    }, {
      beforePending: () => {
        stop.abort();
        throw new Error('autopilot-output-cancelled');
      },
    })).resolves.toBe(false);

    expect(operationCalled).toBe(false);
    expect(useDocumentTabsStore.getState().tabs.map((tab) => tab.id)).toEqual(['source', 'inactive']);
    expect(editorDocumentSessionsEqual(useEditorStore.getState().captureDocumentSession(), sourceSession)).toBe(true);
    expect(useDocumentTabsStore.getState().tabs.find((tab) => tab.id === 'inactive')?.session).toEqual(inactiveSession);
    expect(useDocumentTabsStore.getState().busy).toBe(false);
    expect(useDocumentTabsStore.getState().transitioning).toBe(false);
  });

  it('rolls back the output when Stop arrives after publication', async () => {
    const { source, sourceSession, inactiveSession } = setupSourceAndInactive();
    const { result } = renderHook(() => useDocumentLifecycle(lifecyclePorts(source)));
    const stop = new AbortController();
    const output = createBlankDocument(8, 8, 'Autopilot output');

    await expect(runner(result)('Autopilot output', async (token) => {
      useEditorStore.getState().setDocument(output, { dirty: true, transitionToken: token });
      stop.abort();
      if (stop.signal.aborted) throw new Error('autopilot-output-cancelled');
    })).resolves.toBe(false);

    expect(editorDocumentSessionsEqual(useEditorStore.getState().captureDocumentSession(), sourceSession)).toBe(true);
    expect(useDocumentTabsStore.getState().tabs.map((tab) => tab.id)).toEqual(['source', 'inactive']);
    expect(useDocumentTabsStore.getState().tabs.find((tab) => tab.id === 'inactive')?.session).toEqual(inactiveSession);
    expect(useDocumentTabsStore.getState().activeTabId).toBe('source');
    expect(useDocumentTabsStore.getState().busy).toBe(false);
    expect(useDocumentTabsStore.getState().transitioning).toBe(false);
  });
});

