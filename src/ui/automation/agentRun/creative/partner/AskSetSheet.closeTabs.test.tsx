// @vitest-environment jsdom
import { passSwapHold } from '@/test/passSwapHold';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { analysePhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { createEmptyDocumentTab, type DocumentTabSession } from '@/lib/document/documentTabs';
import type { DocumentTabTransitionObservation } from '@/lib/document/documentTabTransitionOutcome';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryProject } from '@/lib/library/types';
import { createBlankDocument, type Document } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore, type EditorDocumentSession } from '@/state/editorStore';
import { createHistoryState, type Command } from '@/state/history';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useDocumentLifecycle, type DocumentLifecyclePorts } from '@/ui/canvas/hooks/useDocumentIO';
import { TooltipProvider } from '@/ui/primitives';
import { saveProjectEdit } from '@/ui/projects/saveProjectEdit';
import { AskSetSheet } from './AskSetSheet';
import { ASK_SET_CLOSE_RETRY_WINDOW_MS, ASK_SET_PREPARATION_GRACE_MS, closeAskSetPreviewTabs, type AskSetOpenedTab } from './askSetPreviewTabs';
import { ASK_SET_COPY as COPY } from './askSetCopy';
import type { KeptAskLook } from './askSetLook';

vi.mock('@/ui/projects/saveProjectEdit', () => ({ saveProjectEdit: vi.fn() }));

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
const initialLibrary = useLibraryStore.getState();
beforeEach(() => {
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null, busy: false, transitioning: false,
    automationLease: null, automationIsolation: null, savedDocumentByTabId: new Map() });
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ history: createHistoryState(), dirty: false, savedProjectName: null });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useLibraryStore.setState(initialLibrary, true);
  rememberProjectPhotoSelection('project', []);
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

const look: KeptAskLook = { name: 'Warm look', sourceDocumentId: 'kept', sourceLongEdge: 8,
  operations: [{ kind: 'exposure', exposureMilliEv: 200 }], target: analysePhotoStatistics(new Uint8Array(8 * 8 * 4).fill(128))! };

/** The sheet over the real tab lifecycle; only reading a photo from storage and drawing its preview are stand-ins. */
function setupSheet(previewAskSetLook?: (document: Document) => Promise<unknown>, beforeOpen: (title: string) => Promise<void> = async () => {}) {
  const project: LibraryProject = { id: 'project', name: 'Spring', createdAt: 1, updatedAt: 1,
    documents: ['One', 'Two'].map(title => ({ id: title, title, addedAt: 1, width: 8, height: 8, layerCount: 1, thumbnail: null,
      source: { kind: 'snapshot', tileDocumentId: title } })) };
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
  rememberProjectPhotoSelection(project.id, ['One', 'Two']);
  const source = createBlankDocument(8, 8, 'Source');
  useEditorStore.getState().setDocument(source, { dirty: false });
  useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
  const ports = lifecyclePorts(source);
  const { result } = renderHook(() => useDocumentLifecycle(ports));
  const actions = {
    openLibrarySnapshotInTab: async (_id: string, title: string) => {
      await beforeOpen(title);
      const tabs = useDocumentTabsStore.getState();
      const parked = useEditorStore.getState().captureDocumentSession();
      useEditorStore.getState().setDocument(createBlankDocument(8, 8, title), { dirty: false });
      const id = tabs.tabs.some(tab => tab.id === title) ? `${title} again` : title;
      tabs.publish([...tabs.tabs.map(tab => tab.id === tabs.activeTabId ? sessionTab(tab.id, parked) : tab),
        sessionTab(id, useEditorStore.getState().captureDocumentSession())], id);
      return { opened: true };
    },
    previewAskSetLook: previewAskSetLook ?? (async (document: Document) => ({ before: document, after: { ...document, layers: [...document.layers] },
      url: 'data:image/png;base64,', plainUrl: '', operations: look.operations })),
    switchDocumentTab: (id: string) => result.current.switchDocumentTab(id),
    closeDocumentTab: (id: string, observer?: (observation: DocumentTabTransitionObservation) => void) => result.current.closeDocumentTab(id, observer),
  } as unknown as CanvasActions;
  const onClose = vi.fn();
  const open = () => render(<TooltipProvider><AskSetSheet look={look} actions={actions} onClose={onClose} /></TooltipProvider>);
  const sheet = open();
  const tabIds = () => useDocumentTabsStore.getState().tabs.map(tab => tab.id);
  const ready = () => waitFor(() => expect(screen.getByRole('button', { name: COPY.keepCount(2) }).hasAttribute('disabled')).toBe(false));
  return { sheet, open, onClose, actions, ports, result, tabIds, ready };
}
const pause = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });

it('closes every preview when the sheet goes away while a photo is still being saved, without an error', async () => {
  let refuseSave = () => {};
  vi.mocked(saveProjectEdit).mockImplementation(() => new Promise((_resolve, reject) => { refuseSave = () => reject(new Error('stopped')); }));
  const t = setupSheet();
  await t.ready();
  expect(t.tabIds()).toEqual(['source', 'One', 'Two']);
  fireEvent.click(screen.getByRole('button', { name: COPY.keepCount(2) }));
  await waitFor(() => expect(saveProjectEdit).toHaveBeenCalled());
  t.sheet.unmount();
  await pause();
  // The save in hand still holds its photo, so nothing may be closed under it.
  expect(t.tabIds()).toEqual(['source', 'One', 'Two']);
  await act(async () => { refuseSave(); });
  await waitFor(() => expect(t.tabIds()).toEqual(['source']));
  expect(useEditorStore.getState().document?.name).toBe('Source');
  expect(vi.mocked(t.ports.showToast).mock.calls.filter(call => call[1] === 'error')).toEqual([]);
});

it('closes a preview still being prepared when the sheet goes away, and returns to the photo it started from', async () => {
  let finish = () => {};
  const t = setupSheet(() => new Promise(resolve => { finish = () => resolve(null); }));
  await waitFor(() => expect(t.tabIds()).toEqual(['source', 'One']));
  t.sheet.unmount();
  await act(async () => { finish(); });
  await waitFor(() => expect(t.tabIds()).toEqual(['source']));
  expect(useEditorStore.getState().document?.name).toBe('Source');
});

it('keeps a preview that was really edited and undone, with its redo step', async () => {
  const t = setupSheet();
  await t.ready();
  await act(() => t.result.current.switchDocumentTab('One'));
  const before = useEditorStore.getState().document!;
  act(() => {
    useEditorStore.getState().commitDocumentChange('Brush', before, { ...before, layers: [...before.layers] });
    useEditorStore.getState().undo();
  });
  await act(() => t.result.current.switchDocumentTab('source'));
  t.sheet.unmount();
  await waitFor(() => expect(t.tabIds()).toEqual(['source', 'One']));
  expect(useDocumentTabsStore.getState().tabs.find(tab => tab.id === 'One')?.session?.history.redoStack).toHaveLength(1);
});

it('closes a tab that only finishes opening after the sheet is gone', async () => {
  let open = () => {};
  const t = setupSheet(undefined, () => new Promise(resolve => { open = resolve; }));
  await pause();
  t.sheet.unmount();
  await pause();
  expect(t.tabIds()).toEqual(['source']);
  await act(async () => { open(); });
  await pause();
  await waitFor(() => expect(t.tabIds()).toEqual(['source']));
  expect(useEditorStore.getState().document?.name).toBe('Source');
});

const drawn = (document: Document) => ({ before: document, after: { ...document, layers: [...document.layers] }, url: 'data:image/png;base64,', plainUrl: '', operations: look.operations });
async function keepBoth(t: ReturnType<typeof setupSheet>) {
  vi.mocked(saveProjectEdit).mockResolvedValue(undefined as never);
  await t.ready();
  fireEvent.click(screen.getByRole('button', { name: COPY.keepCount(2) }));
  await screen.findByRole('button', { name: COPY.close });
  expect(screen.getByText(COPY.savedSummary(2, 2, 0))).toBeTruthy();
}

it('lets a second sheet keep every photo when the first was still preparing one', async () => {
  let finish = () => {};
  let first = true;
  const t = setupSheet(document => first ? new Promise(resolve => { first = false; finish = () => resolve(null); }) : Promise.resolve(drawn(document)));
  await waitFor(() => expect(t.tabIds()).toEqual(['source', 'One']));
  t.sheet.unmount();
  await pause();
  t.open();
  await pause();
  await act(async () => { finish(); });
  await keepBoth(t);
  expect(useEditorStore.getState().document?.name).toBe('Source');
});

it('lets a second sheet keep every photo when the first was still saving one', async () => {
  let refuseSave = () => {};
  vi.mocked(saveProjectEdit).mockImplementation(() => new Promise((_resolve, reject) => { refuseSave = () => reject(new Error('stopped')); }));
  const t = setupSheet();
  await t.ready();
  fireEvent.click(screen.getByRole('button', { name: COPY.keepCount(2) }));
  await waitFor(() => expect(t.ports.tabOperationBusyRef.current).toBe(false));
  await pause();
  t.sheet.unmount();
  t.open();
  await pause();
  await act(async () => { refuseSave(); });
  await keepBoth(t);
});

it('hands a tab that opens very late to the sheet that is open by then', async () => {
  let open = () => {};
  let first = true;
  const t = setupSheet(undefined, () => first ? new Promise(resolve => { first = false; open = resolve; }) : Promise.resolve());
  await pause();
  t.sheet.unmount();
  const second = t.open();
  await waitFor(() => expect(screen.getByRole('button', { name: COPY.keepCount(2) }).hasAttribute('disabled')).toBe(false), { timeout: ASK_SET_PREPARATION_GRACE_MS + 2_000 });
  await act(async () => { open(); });
  await pause();
  expect(t.tabIds()).toEqual(['source', 'One', 'Two', 'One again']);
  expect(useDocumentTabsStore.getState().activeTabId).toBe('source');
  second.unmount();
  await waitFor(() => expect(t.tabIds()).toEqual(['source']));
});

it('closes previews after a bounded wait when a preparation never ends, and leaves a person who moved on alone', async () => {
  let finish = () => {};
  const t = setupSheet(document => document.name === 'One' ? Promise.resolve(drawn(document)) : new Promise(resolve => { finish = () => resolve(null); }));
  await waitFor(() => expect(t.tabIds()).toEqual(['source', 'One', 'Two']));
  const mine = createBlankDocument(8, 8, 'Mine');
  const state = useDocumentTabsStore.getState();
  state.publish([...state.tabs, sessionTab('mine', { ...state.tabs[0]!.session!, document: mine })], state.activeTabId!);
  t.sheet.unmount();
  await act(() => t.result.current.switchDocumentTab('mine'));
  await waitFor(() => expect(t.tabIds()).toEqual(['source', 'mine']), { timeout: ASK_SET_PREPARATION_GRACE_MS + 2_000 });
  expect(useDocumentTabsStore.getState().activeTabId).toBe('mine');
  await act(async () => { finish(); });
  await pause();
  expect(useDocumentTabsStore.getState().activeTabId).toBe('mine');
  expect(useEditorStore.getState().document).toBe(mine);
});

it('leaves open a preview the person went to after the sheet was gone', async () => {
  let finish = () => {};
  const t = setupSheet(document => document.name === 'One' ? Promise.resolve(drawn(document)) : new Promise(resolve => { finish = () => resolve(null); }));
  await waitFor(() => expect(t.tabIds()).toEqual(['source', 'One', 'Two']));
  t.sheet.unmount();
  await act(() => t.result.current.switchDocumentTab('One'));
  await act(async () => { finish(); });
  await waitFor(() => expect(t.tabIds()).toEqual(['source', 'One']));
  expect(useDocumentTabsStore.getState().activeTabId).toBe('One');
});

it('a double click on Keep keeps the photos: its second click reaches neither Stop nor Done', async () => {
  vi.mocked(saveProjectEdit).mockResolvedValue(undefined as never);
  const t = setupSheet();
  await t.ready();
  const button = screen.getByRole('button', { name: COPY.keepCount(2) });
  button.focus();
  fireEvent.click(button, { detail: 1 });
  expect(button.textContent).toBe(COPY.stop);
  fireEvent.click(button, { detail: 2 });
  expect(button.textContent).toBe(COPY.stop);
  await waitFor(() => expect(button.textContent).toBe(COPY.close));
  expect(screen.getByText(COPY.savedSummary(2, 2, 0))).toBeTruthy();
  expect(window.document.activeElement).toBe(button);
  fireEvent.click(button, { detail: 2 });
  expect(t.onClose).not.toHaveBeenCalled();
  await passSwapHold();
  fireEvent.click(button, { detail: 1 });
  expect(t.onClose).toHaveBeenCalledTimes(1);
});

it.each([['a click', 1], ['the keyboard', 0]])('a deliberate Stop by %s after the hold stops at once; one aimed at Keep, or a held Enter, does not press it', async (_label, detail) => {
  vi.mocked(saveProjectEdit).mockImplementation(() => new Promise(resolve => { setTimeout(resolve, 1_500, undefined as never); }));
  const t = setupSheet();
  await t.ready();
  const button = screen.getByRole('button', { name: COPY.keepCount(2) });
  fireEvent.click(button, { detail });
  expect(button.textContent).toBe(COPY.stop);
  expect(fireEvent.keyDown(button, { key: 'Enter', repeat: true })).toBe(false);
  expect(fireEvent.keyDown(button, { key: 'Enter' })).toBe(true);
  fireEvent.click(button, { detail });
  expect(button.textContent).toBe(COPY.stop);
  await passSwapHold();
  fireEvent.click(button, { detail });
  expect(button.textContent).toBe(COPY.stopping);
  await waitFor(() => expect(button.textContent).toBe(COPY.close), { timeout: 5_000 });
});
