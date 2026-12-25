import { useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { MousePointerSquareDashed } from 'lucide-react';

import { EMPTY_SAVED_SELECTIONS } from '@/model/SavedSelection';
import { dimensionText } from '@/lib/shell/copyFormat';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useCreativeStudioLayoutStore } from '@/lib/automation/studio/creativeStudioLayout';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { savedSelectionRequestIsCurrent, type SavedSelectionDialogRequest } from '@/state/slices/selectionSlices';
import { Dialog } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { SAVED_SELECTION_DIALOG_COPY } from './savedSelectionDialogCopy';
import { SAVED_SELECTION_LOAD_WORKFLOW_COPY as COPY } from './savedSelectionLoadWorkflowCopy';
import type { SavedSelectionLoadReviewProps } from './saved-selection-reuse-lazy/SavedSelectionLoadReview';

type Body = ComponentType<SavedSelectionLoadReviewProps>;
interface Session {
  request: SavedSelectionDialogRequest;
  body: Body | null;
  /** 'retired': something moved on while the body loads. It still opens, and reads the list again itself. */
  phase: 'loading' | 'failed' | 'ready' | 'retired' | 'compact';
  subtitle?: string;
  stop: () => void;
  drain: () => boolean;
}

function loadDialogSubtitle(request: SavedSelectionDialogRequest): string | undefined {
  const doc = request.document.deref();
  if (!doc) return undefined;
  const dims = dimensionText(doc.width, doc.height, '');
  return doc.name ? `${doc.name} · ${dims}` : dims;
}

/** Keeps the modal mounted through its own native request retirement; the body loads on demand. */
export function SavedSelectionLoadWorkflowHost({ compact }: { compact: ReactNode }) {
  const request = useEditorStore((state) => state.savedSelectionDialogRequest);
  const [session, setSession] = useState<Session | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const dismissedRequestRef = useRef<WeakRef<SavedSelectionDialogRequest> | null>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [actionsNode, setActionsNode] = useState<HTMLDivElement | null>(null);
  // Dismissal re-admits a competing request even when the store's request identity stays unchanged.
  const hasSession = session !== null;

  useLayoutEffect(() => {
    if (request === sessionRef.current?.request) return;
    if (!request || request.mode !== 'load') {
      if (!request && sessionRef.current?.phase === 'ready') return;
      const previous = sessionRef.current;
      if (previous && !request && previous.phase !== 'compact') return;
      previous?.stop();
      sessionRef.current = null;
      setSession(null);
      return;
    }
    // The body decides correspondence synchronously. A replacement Load request never remounts an existing review.
    if (sessionRef.current && sessionRef.current.phase !== 'compact') return;
    if (request === dismissedRequestRef.current?.deref()) return;
    sessionRef.current?.stop();
    const state = useEditorStore.getState(), tabs = useDocumentTabsStore.getState(), ask = useAgentWorkspaceStore.getState();
    if (!state.document || !savedSelectionRequestIsCurrent(request, state)) return;
    const witness = {
      document: new WeakRef(state.document), history: new WeakRef(state.history),
      selection: state.document.selection ? new WeakRef(state.document.selection) : null,
      entries: request.entries, bridge: state.resourceBridge ? new WeakRef(state.resourceBridge) : null,
      load: new WeakRef(state.loadSavedSelection), open: new WeakRef(state.openSavedSelectionDialog),
      apply: new WeakRef(state.applySelection), selectedLayers: new WeakRef(state.selectedLayerIds),
      editTarget: state.activeEditTarget ? new WeakRef(state.activeEditTarget) : null,
      undoCount: state.history.undoStack.length, redoCount: state.history.redoStack.length,
      epoch: state.documentReplacementEpoch, revision: state.document.revision, zen: state.zenMode,
      tab: tabs.activeTabId, askOpen: ask.open, askSurface: ask.surface, askPanels: ask.editorPanelsVisible,
    };
    const next: Session = {
      request, body: null, phase: 'loading', subtitle: loadDialogSubtitle(request),
      stop: () => undefined, drain: () => true,
    };
    sessionRef.current = next;
    setSession(next);
    const current = (sample: typeof state) => {
      const tab = useDocumentTabsStore.getState(), agent = useAgentWorkspaceStore.getState();
      return savedSelectionRequestIsCurrent(request, sample) && !!witness.document.deref()
        && sample.document === witness.document.deref() && sample.document?.revision === witness.revision
        && (witness.selection ? !!witness.selection.deref() && sample.document.selection === witness.selection.deref() : sample.document.selection === null)
        && sample.history === witness.history.deref() && sample.history.undoStack.length === witness.undoCount
        && sample.history.redoStack.length === witness.redoCount
        && (sample.savedSelections[request.documentId] ?? EMPTY_SAVED_SELECTIONS) === witness.entries.deref()
        && (witness.bridge ? !!witness.bridge.deref() && sample.resourceBridge === witness.bridge.deref() : sample.resourceBridge === null)
        && sample.loadSavedSelection === witness.load.deref() && sample.openSavedSelectionDialog === witness.open.deref()
        && sample.applySelection === witness.apply.deref() && sample.selectedLayerIds === witness.selectedLayers.deref()
        && (witness.editTarget ? !!witness.editTarget.deref() && sample.activeEditTarget === witness.editTarget.deref() : sample.activeEditTarget === null)
        && sample.documentReplacementEpoch === witness.epoch && sample.zenMode === witness.zen
        && !sample.hubOpen && !sample.effectDraft && !sample.opacityDraft && !sample.automationDocumentIsolationActive
        && !sample.automationIsolationQuarantine && !sample.studioPublicationTransitionQuarantine
        && tab.activeTabId === witness.tab && !tab.busy && !tab.transitioning && !tab.automationLease && !tab.automationIsolation
        && agent.open === witness.askOpen && agent.surface === witness.askSurface && agent.editorPanelsVisible === witness.askPanels
        && !useCreativeStudioLayoutStore.getState().open;
    };
    const retire = () => {
      if (sessionRef.current !== next || next.phase === 'retired') return;
      next.phase = 'retired'; next.stop(); setSession({ ...next });
    };
    const canvas = globalThis.document.getElementById('canvas-workspace');
    const canvasWitness = canvas ? new WeakRef(canvas) : null;
    const presented = (records: MutationRecord[]) => {
      const node = surfaceRef.current, canvas = canvasWitness?.deref();
      if (!node?.isConnected || !canvas?.isConnected || canvas.getClientRects().length === 0 || !globalThis.document.hasFocus()
        || globalThis.document.visibilityState !== 'visible'
        || node.closest('[hidden], [inert], [aria-hidden="true"]') || node.getClientRects().length === 0
        || canvas.closest('[hidden], [inert], [data-transient-document-preview-active="true"], [data-history-scrub-active="true"]')) return false;
      return records.every((record) => record.type === 'childList'
        ? [...record.removedNodes].every((removed) => !removed.contains(node) && !removed.contains(canvas))
        : !(record.target instanceof Element)
          || (!record.target.contains(node) && !(record.target.contains(canvas) && record.attributeName !== 'aria-hidden')));
    };
    const observer = new MutationObserver((records) => { if (!presented(records)) retire(); });
    observer.observe(globalThis.document.body, { subtree: true, childList: true, attributes: true, attributeOldValue: true,
      attributeFilter: ['hidden', 'inert', 'aria-hidden', 'data-transient-document-preview-active', 'data-history-scrub-active'] });
    const stopEditor = useEditorStore.subscribe((notified, previous) => {
      if (![previous, notified, useEditorStore.getState()].every(current)) retire();
    });
    const stopTabs = useDocumentTabsStore.subscribe((notified, previous) => {
      if ([previous, notified, useDocumentTabsStore.getState()].some((sample) => sample.activeTabId !== witness.tab
        || sample.busy || sample.transitioning || sample.automationLease || sample.automationIsolation)) retire();
    });
    const stopAsk = useAgentWorkspaceStore.subscribe((notified, previous) => {
      if ([previous, notified, useAgentWorkspaceStore.getState()].some((sample) => sample.open !== witness.askOpen
        || sample.surface !== witness.askSurface || sample.editorPanelsVisible !== witness.askPanels)) retire();
    });
    const stopStudio = useCreativeStudioLayoutStore.subscribe((notified, previous) => {
      if (previous.open || notified.open || useCreativeStudioLayoutStore.getState().open) retire();
    });
    const visibility = () => { if (globalThis.document.visibilityState !== 'visible') retire(); };
    const focus = (event: FocusEvent) => {
      const target = event.target;
      if (!surfaceRef.current) return;
      if (target instanceof Element && target !== globalThis.document.body && target !== globalThis.document.documentElement
        && !surfaceRef.current?.closest('[role="dialog"]')?.contains(target)
        && !target.matches('[data-radix-focus-guard]')) retire();
    };
    window.addEventListener('blur', retire);
    window.addEventListener('pagehide', retire);
    globalThis.document.addEventListener('visibilitychange', visibility);
    globalThis.document.addEventListener('focusin', focus, true);
    next.stop = () => {
      stopEditor(); stopTabs(); stopAsk(); stopStudio(); observer.disconnect();
      window.removeEventListener('blur', retire); window.removeEventListener('pagehide', retire);
      globalThis.document.removeEventListener('visibilitychange', visibility);
      globalThis.document.removeEventListener('focusin', focus, true);
      next.stop = () => undefined;
    };
    next.drain = () => {
      if (sessionRef.current !== next || next.phase === 'retired' || !current(useEditorStore.getState())
        || !presented(observer.takeRecords())) { retire(); return false; }
      return true;
    };
    void import('./saved-selection-reuse-lazy/SavedSelectionLoadReview').then((module) => {
      if (sessionRef.current !== next) return;
      const current = next.drain();
      next.stop(); next.drain = () => current && sessionRef.current === next;
      next.body = module.SavedSelectionLoadReview;
      next.phase = 'ready';
      setSession({ ...next });
    }, () => {
      if (sessionRef.current !== next) return;
      next.stop(); next.phase = 'failed'; setSession({ ...next });
    });
  }, [request, hasSession]);

  useLayoutEffect(() => () => { sessionRef.current?.stop(); sessionRef.current = null; }, []);
  const close = () => {
    const owned = sessionRef.current;
    if (!owned) return;
    // A close that throws before publication must not reopen the dismissed request.
    dismissedRequestRef.current = new WeakRef(owned.request);
    owned.stop(); sessionRef.current = null; setSession(null);
    try { useEditorStore.getState().openSavedSelectionDialog(null, owned.request); }
    catch { /* Local presentation is already released; never retry a native close. */ }
  };
  if (request?.mode !== 'load' && request) return compact;
  if (!session) return request?.mode === 'load' ? null : compact;
  if (session.phase === 'compact') return compact;
  const Body = session.body;
  const nothingStored = session.phase === 'ready' && (session.request.entries.deref()?.length ?? 0) === 0;
  const subtitle = loadDialogSubtitle(session.request) ?? session.subtitle;
  const footer = (
    <div className="contents" data-saved-selection-load-review="true">
      {/* The primary sits last: Cancel (or Close) first, then the body's Load Selection.
          With nothing stored the body offers no Load, and Close is the primary. */}
      <button
        className={nothingStored ? DIALOG_SUBMIT_BUTTON_CLASS : DIALOG_CANCEL_BUTTON_CLASS}
        onClick={close}
        ref={closeRef}
        type="button"
      >
        {session.phase === 'ready' && !nothingStored ? COPY.cancel : COPY.close}
      </button>
      <div className="contents" ref={setActionsNode} />
      {session.phase === 'failed' ? (
        <button
          className={DIALOG_SUBMIT_BUTTON_CLASS}
          type="button"
          onClick={() => {
            const owned = sessionRef.current;
            if (!owned) return;
            owned.phase = 'compact';
            setSession({ ...owned });
            // The simple form holds on to the request it is given; one from before a change is asked for again.
            const state = useEditorStore.getState();
            if (!savedSelectionRequestIsCurrent(owned.request, state)) state.openSavedSelectionDialog('load');
          }}
        >
          {COPY.compact}
        </button>
      ) : null}
    </div>
  );
  return <Dialog
    open
    icon={MousePointerSquareDashed}
    tone="tool"
    title={SAVED_SELECTION_DIALOG_COPY.titles.load}
    subtitle={subtitle}
    footer={footer}
    initialFocusRef={closeRef}
    onOpenChange={(open) => { if (!open) close(); }}
  >
    <div className="space-y-4" data-saved-selection-load-review="true" ref={surfaceRef}>
      {Body && session.phase === 'ready' ? <Body request={sessionRef.current?.request ?? session.request}
        surfaceRef={surfaceRef} actions={actionsNode}
        admit={() => { const owned = sessionRef.current; const valid = !!owned?.drain(); owned?.stop(); return valid; }}
        renewed={(fresh) => {
          if (!sessionRef.current) return;
          sessionRef.current.request = fresh;
          sessionRef.current.subtitle = loadDialogSubtitle(fresh) ?? sessionRef.current.subtitle;
          setSession({ ...sessionRef.current });
        }}
        loaded={close} /> : (
        <div
          className={
            session.phase !== 'failed'
              ? 'rounded-floating bg-control-fill px-3 py-2.5 text-[12px] leading-5 text-secondary'
              : 'rounded-floating bg-warn-surface px-3 py-2.5 text-[12px] leading-5 text-primary'
          }
          role="status"
          aria-atomic="true"
        >
          {session.phase === 'failed' ? COPY.failed : COPY.loading}
        </div>
      )}
    </div>
  </Dialog>;
}
