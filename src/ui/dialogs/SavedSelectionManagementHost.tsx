import { useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';

import { EMPTY_SAVED_SELECTIONS } from '@/model/SavedSelection';
import { SAVED_SELECTION_MANAGEMENT_HOST_COPY as COPY } from '@/lib/selection/savedSelectionCopy';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useCreativeStudioLayoutStore } from '@/lib/automation/studio/creativeStudioLayout';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { savedSelectionRequestIsCurrent, type SavedSelectionDialogRequest } from '@/state/slices/selectionSlices';
import { SquareDashed } from 'lucide-react';
import { Dialog } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';
import type { ManagementClaim, ManagementState } from './saved-selection-management-lazy/savedSelectionManagementModel';
import type { SavedSelectionManagementReviewProps } from './saved-selection-management-lazy/SavedSelectionManagementReview';

interface Session {
  request: SavedSelectionDialogRequest;
  body: ComponentType<SavedSelectionManagementReviewProps> | null;
  /** 'retired': something moved on while the body loads. It still opens, and reads the list again itself. */
  phase: 'loading' | 'failed' | 'ready' | 'retired';
  stop: () => void;
  drain: () => boolean;
}

/** Loading owns its source witness; the optional body takes over observation without remounting the dialog. */
export function SavedSelectionManagementHost({ fallback }: { fallback: ReactNode }) {
  const request = useEditorStore((state) => state.savedSelectionDialogRequest);
  const [session, setSession] = useState<Pick<Session, 'request' | 'body' | 'phase'> | null>(null);
  const lifetimeRef = useRef<{ session: Session | null; dismissed: WeakRef<SavedSelectionDialogRequest> | null }>({ session: null, dismissed: null });
  const surfaceRef = useRef<HTMLDivElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);
  const hasSession = session !== null;

  useLayoutEffect(() => {
    const lifetime = lifetimeRef.current;
    if (lifetime.session || !request || request.mode !== 'manage' || lifetime.dismissed?.deref() === request) return;
    const state = useEditorStore.getState(), document = state.document, ask = useAgentWorkspaceStore.getState();
    if (!document || !savedSelectionRequestIsCurrent(request, state)) return;
    const claim: ManagementClaim = {
      request, document: new WeakRef(document), history: new WeakRef(state.history), entries: request.entries,
      bridge: state.resourceBridge ? new WeakRef(state.resourceBridge) : null,
      selectedLayers: new WeakRef(state.selectedLayerIds), editTarget: state.activeEditTarget ? new WeakRef(state.activeEditTarget) : null,
      rename: new WeakRef(state.renameSavedSelection), remove: new WeakRef(state.deleteSavedSelection), open: new WeakRef(state.openSavedSelectionDialog),
      epoch: state.documentReplacementEpoch, revision: document.revision, undoCount: state.history.undoStack.length,
      redoCount: state.history.redoStack.length, zen: state.zenMode, tool: state.activeTool,
      tabId: useDocumentTabsStore.getState().activeTabId, askOpen: ask.open, askSurface: ask.surface, askPanels: ask.editorPanelsVisible,
    };
    const next: Session = { request, body: null, phase: 'loading', stop: () => undefined, drain: () => true };
    lifetime.session = next; setSession({ request: next.request, body: next.body, phase: next.phase });
    const current = (sample: ManagementState) => {
      const tabs = useDocumentTabsStore.getState(), agent = useAgentWorkspaceStore.getState();
      return savedSelectionRequestIsCurrent(request, sample) && !!claim.document.deref() && sample.document === claim.document.deref()
        && sample.document?.revision === claim.revision && sample.document.revision >= 0
        && sample.history === claim.history.deref() && sample.history.undoStack.length === claim.undoCount && sample.history.redoStack.length === claim.redoCount
        && (sample.savedSelections[request.documentId] ?? EMPTY_SAVED_SELECTIONS) === claim.entries.deref()
        && (claim.bridge ? !!claim.bridge.deref() && sample.resourceBridge === claim.bridge.deref() : sample.resourceBridge === null)
        && sample.selectedLayerIds === claim.selectedLayers.deref()
        && (claim.editTarget ? !!claim.editTarget.deref() && sample.activeEditTarget === claim.editTarget.deref() : sample.activeEditTarget === null)
        && sample.renameSavedSelection === claim.rename.deref() && sample.deleteSavedSelection === claim.remove.deref()
        && sample.openSavedSelectionDialog === claim.open.deref() && sample.documentReplacementEpoch === claim.epoch
        && sample.zenMode === claim.zen && sample.activeTool === claim.tool && !sample.hubOpen && !sample.effectDraft && !sample.opacityDraft
        && !sample.automationDocumentIsolationActive && !sample.automationIsolationQuarantine && !sample.studioPublicationTransitionQuarantine
        && tabs.activeTabId === claim.tabId && !tabs.busy && !tabs.transitioning && !tabs.automationLease && !tabs.automationIsolation
        && agent.open === claim.askOpen && agent.surface === claim.askSurface && agent.editorPanelsVisible === claim.askPanels
        && !useCreativeStudioLayoutStore.getState().open;
    };
    const canvas = globalThis.document.getElementById('canvas-workspace'), canvasWitness = canvas ? new WeakRef(canvas) : null;
    const presented = (records: MutationRecord[] = []) => {
      const surface = surfaceRef.current, target = canvasWitness?.deref();
      if (!surface?.isConnected || !target?.isConnected || !globalThis.document.hasFocus() || globalThis.document.visibilityState !== 'visible'
        || !surface.getClientRects().length || !target.getClientRects().length || surface.closest('[hidden], [inert], [aria-hidden="true"]')
        || target.closest('[hidden], [inert], [data-transient-document-preview-active="true"], [data-history-scrub-active="true"]')) return false;
      return records.every((record) => record.type === 'childList'
        ? [...record.removedNodes].every((removed) => !removed.contains(surface) && !removed.contains(target))
        : !(record.target instanceof Element) || (!record.target.contains(surface) && !(record.target.contains(target) && record.attributeName !== 'aria-hidden')));
    };
    const retire = () => {
      if (lifetime.session !== next || next.phase === 'retired') return;
      next.phase = 'retired'; next.stop(); next.drain = () => false;
      setSession({ request: next.request, body: next.body, phase: next.phase });
    };
    const observer = new MutationObserver((records) => { if (!presented(records)) retire(); });
    observer.observe(globalThis.document.body, { subtree: true, childList: true, attributes: true, attributeOldValue: true,
      attributeFilter: ['hidden', 'inert', 'aria-hidden', 'data-transient-document-preview-active', 'data-history-scrub-active'] });
    const stopEditor = useEditorStore.subscribe((notified, previous) => { if (![previous, notified, useEditorStore.getState()].every(current)) retire(); });
    const stopTabs = useDocumentTabsStore.subscribe((notified, previous) => {
      if ([previous, notified, useDocumentTabsStore.getState()].some((sample) => sample.activeTabId !== claim.tabId
        || sample.busy || sample.transitioning || sample.automationLease || sample.automationIsolation)) retire();
    });
    const stopAsk = useAgentWorkspaceStore.subscribe((notified, previous) => {
      if ([previous, notified, useAgentWorkspaceStore.getState()].some((sample) => sample.open !== claim.askOpen
        || sample.surface !== claim.askSurface || sample.editorPanelsVisible !== claim.askPanels)) retire();
    });
    const stopStudio = useCreativeStudioLayoutStore.subscribe((notified, previous) => {
      if (previous.open || notified.open || useCreativeStudioLayoutStore.getState().open) retire();
    });
    const visibility = () => { if (globalThis.document.visibilityState !== 'visible') retire(); };
    const focus = (event: FocusEvent) => {
      const target = event.target;
      if (!surfaceRef.current) return;
      if (target instanceof Element && target !== globalThis.document.body && target !== globalThis.document.documentElement
        && !surfaceRef.current.closest('[role="dialog"]')?.contains(target) && !target.matches('[data-radix-focus-guard]')) retire();
    };
    window.addEventListener('blur', retire); window.addEventListener('pagehide', retire);
    globalThis.document.addEventListener('visibilitychange', visibility); globalThis.document.addEventListener('focusin', focus, true);
    next.stop = () => {
      stopEditor(); stopTabs(); stopAsk(); stopStudio(); observer.disconnect();
      window.removeEventListener('blur', retire); window.removeEventListener('pagehide', retire);
      globalThis.document.removeEventListener('visibilitychange', visibility); globalThis.document.removeEventListener('focusin', focus, true);
      next.stop = () => undefined;
    };
    next.drain = () => {
      if (lifetime.session !== next || next.phase === 'retired' || !current(useEditorStore.getState()) || !presented(observer.takeRecords())) {
        retire(); return false;
      }
      return true;
    };
    void import('./saved-selection-management-lazy/SavedSelectionManagementReview').then((module) => {
      if (lifetime.session !== next) return;
      const current = next.drain();
      next.stop(); next.drain = () => current && lifetime.session === next;
      next.body = module.SavedSelectionManagementReview; next.phase = 'ready';
      setSession({ request: next.request, body: next.body, phase: next.phase });
    }, () => {
      if (lifetime.session !== next) return;
      next.stop(); next.phase = 'failed'; setSession({ request: next.request, body: next.body, phase: next.phase });
    });
  }, [request, hasSession]);

  useLayoutEffect(() => () => { lifetimeRef.current.session?.stop(); lifetimeRef.current.session = null; }, []);
  const close = () => {
    const lifetime = lifetimeRef.current, owned = lifetime.session;
    if (!owned) return;
    lifetime.dismissed = new WeakRef(owned.request); owned.stop(); owned.drain = () => false; lifetime.session = null; setSession(null);
    try { useEditorStore.getState().openSavedSelectionDialog(null, owned.request); }
    catch { /* Local dismissal already released this visit; a newer request is never closed or retried. */ }
  };
  if (!session) return request?.mode === 'manage' ? null : fallback;
  const Body = session.body;
  return <Dialog open title={COPY.title} subtitle={COPY.subtitle} icon={SquareDashed} initialFocusRef={doneRef}
    onOpenChange={(open) => { if (!open) close(); }}>
    <div className="space-y-4" ref={surfaceRef} data-saved-selection-management="true">
      {Body && session.phase === 'ready' ? <Body request={lifetimeRef.current.session?.request ?? session.request}
        surfaceRef={surfaceRef} admit={() => {
          const owned = lifetimeRef.current.session, current = !!owned?.drain();
          owned?.stop();
          if (owned) owned.drain = () => lifetimeRef.current.session === owned && owned.phase === 'ready';
          return current;
        }} renewed={(fresh) => { const owned = lifetimeRef.current.session; if (owned) owned.request = fresh; }} />
        : <p className="text-[12px] leading-5 text-secondary" role="status" aria-atomic="true">
          {session.phase === 'failed' ? COPY.failed : COPY.loading}
        </p>}
      <div className={DIALOG_FOOTER_CLASS}>
        <button className={DIALOG_CANCEL_BUTTON_CLASS} type="button" onClick={close} ref={doneRef} data-management-done>
          {session.phase === 'ready' ? COPY.done : COPY.close}
        </button>
      </div>
    </div>
  </Dialog>;
}
