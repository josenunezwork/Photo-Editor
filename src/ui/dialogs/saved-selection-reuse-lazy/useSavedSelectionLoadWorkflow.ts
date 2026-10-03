import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';

import type { Document } from '@/model/Document';
import type { SelectionCombineMode } from '@/model/Selection';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useCreativeStudioLayoutStore } from '@/lib/automation/studio/creativeStudioLayout';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';
import type { HistoryState } from '@/state/history';
import type { SavedSelectionDialogRequest } from '@/state/slices/selectionSlices';
import { LOAD_MESSAGES } from '@/ui/dialogs/savedSelectionDialogCopy';
import { captureLoadClaim, exactLoadClaim, loadEnvironment, loadFacts, loadHistorySuccessor, loadPresentationCurrent,
  loadRows, loadSelectionSuccessor, type LoadClaim, type LoadState, type LoadView } from './savedSelectionLoadReviewModel';
import { SAVED_SELECTION_LOAD_REVIEW_COPY as COPY, savedSelectionLoadOutcome } from './savedSelectionLoadReviewCopy';

interface Visit {
  view: LoadView;
  claim: LoadClaim | null;
  canvas: WeakRef<HTMLElement> | null;
  retired: boolean;
  sequence: number;
  stop: () => void;
  drain: () => boolean;
  dispatch: ((state: LoadState, previous?: LoadState) => boolean) | null;
}
interface WorkflowProps {
  request: SavedSelectionDialogRequest;
  surfaceRef: RefObject<HTMLElement>;
  admit: () => boolean;
  renewed: (request: SavedSelectionDialogRequest) => void;
}

/** One consumed UI decision calls native Load once; only exact native publication permits renewal. */
export function useSavedSelectionLoadWorkflow({ request, surfaceRef, admit, renewed }: WorkflowProps) {
  const [view, setView] = useState<LoadView>(() => {
    const rows = loadRows(request);
    return { decision: {}, rows, sourceId: rows[0]?.id ?? '', mode: 'replace', invert: false,
      ready: false, message: null, applyOutcome: null, ...loadFacts(useEditorStore.getState()) };
  });
  const visitRef = useRef<Visit | null>(null);
  const mountedRef = useRef(false);
  const publish = useCallback((visit: Visit, next: LoadView) => {
    visit.view = next;
    if (mountedRef.current && visitRef.current === visit) setView(next);
  }, []);
  const retire = useCallback((visit: Visit, message = COPY.retired) => {
    visit.retired = true; visit.claim = null; visit.stop();
    publish(visit, { ...visit.view, decision: {}, ready: false, message });
  }, [publish]);

  const watch = useCallback((visit: Visit) => {
    const claim = visit.claim;
    if (!claim) return;
    const stopEditor = useEditorStore.subscribe((notified, previous) => {
      if (visitRef.current !== visit || visit.retired) return;
      const live = useEditorStore.getState();
      if (visit.dispatch) {
        if (!visit.dispatch(previous) || !visit.dispatch(notified, previous) || !visit.dispatch(live)) retire(visit);
      } else if (![previous, notified, live].every((sample) => exactLoadClaim(claim, sample))) retire(visit);
    });
    const stopTabs = useDocumentTabsStore.subscribe((notified, previous) => {
      if ([previous, notified, useDocumentTabsStore.getState()].some((sample) => sample.activeTabId !== claim.tabId
        || sample.busy || sample.transitioning || sample.automationLease || sample.automationIsolation)) retire(visit);
    });
    const stopAsk = useAgentWorkspaceStore.subscribe((notified, previous) => {
      if ([previous, notified, useAgentWorkspaceStore.getState()].some((sample) => sample.open !== claim.askOpen
        || sample.surface !== claim.askSurface || sample.editorPanelsVisible !== claim.askPanels)) retire(visit);
    });
    const stopStudio = useCreativeStudioLayoutStore.subscribe((notified, previous) => {
      if (previous.open || notified.open || useCreativeStudioLayoutStore.getState().open) retire(visit);
    });
    const observer = new MutationObserver((records) => {
      if (!loadPresentationCurrent(surfaceRef.current, visit.canvas?.deref() ?? null, records)) retire(visit);
    });
    observer.observe(globalThis.document.body, { subtree: true, childList: true, attributes: true, attributeOldValue: true,
      attributeFilter: ['hidden', 'inert', 'aria-hidden', 'data-transient-document-preview-active', 'data-history-scrub-active'] });
    const departed = () => retire(visit);
    const visibility = () => { if (globalThis.document.visibilityState !== 'visible') retire(visit); };
    const focus = (event: FocusEvent) => {
      const target = event.target;
      if (target instanceof Element && target !== globalThis.document.body && target !== globalThis.document.documentElement
        && !surfaceRef.current?.closest('[role="dialog"]')?.contains(target) && !target.matches('[data-radix-focus-guard]')) retire(visit);
    };
    window.addEventListener('blur', departed); window.addEventListener('pagehide', departed);
    globalThis.document.addEventListener('visibilitychange', visibility);
    globalThis.document.addEventListener('focusin', focus, true);
    visit.stop = () => {
      stopEditor(); stopTabs(); stopAsk(); stopStudio(); observer.disconnect();
      window.removeEventListener('blur', departed); window.removeEventListener('pagehide', departed);
      globalThis.document.removeEventListener('visibilitychange', visibility); globalThis.document.removeEventListener('focusin', focus, true);
      visit.stop = () => undefined; visit.drain = () => !visit.retired;
    };
    visit.drain = () => {
      if (!loadPresentationCurrent(surfaceRef.current, visit.canvas?.deref() ?? null, observer.takeRecords())) retire(visit);
      return !visit.retired;
    };
  }, [retire, surfaceRef]);

  const renew = useCallback((visit: Visit, source: LoadState, claim: LoadClaim): SavedSelectionDialogRequest | null => {
    let fresh: SavedSelectionDialogRequest | null = null;
    let called = false;
    const stable = (sample: LoadState) => loadEnvironment(claim, sample, source.selectedLayerIds) && sample.document === source.document
      && sample.document?.revision === source.document?.revision && sample.document?.selection === source.document?.selection
      && sample.history === source.history && sample.history.undoStack.length === source.history.undoStack.length
      && sample.history.redoStack.length === source.history.redoStack.length
      && sample.selectedLayerIds === source.selectedLayerIds && sample.activeEditTarget === source.activeEditTarget;
    visit.dispatch = (sample, previous) => {
      if (!stable(sample) || visit.retired) return false;
      const candidate = sample.savedSelectionDialogRequest;
      if (candidate === source.savedSelectionDialogRequest) {
        return sample.savedSelectionDialog === source.savedSelectionDialog
          && (!previous || previous.savedSelectionDialogRequest === source.savedSelectionDialogRequest);
      }
      if (!called || !candidate || candidate.mode !== 'load' || sample.savedSelectionDialog !== 'load') return false;
      if (!fresh) fresh = candidate;
      return candidate === fresh;
    };
    try {
      if (visit.drain() && stable(useEditorStore.getState())
        && useEditorStore.getState().savedSelectionDialogRequest === source.savedSelectionDialogRequest) {
        called = true;
        source.openSavedSelectionDialog('load');
      } else visit.retired = true;
    } catch { /* Publication may precede a thrown notification; a witnessed request is still required. */ }
    const after = useEditorStore.getState();
    const confirmed = !visit.retired && called && !!fresh && visit.drain() && stable(after)
      && after.savedSelectionDialogRequest === fresh;
    visit.dispatch = null;
    return confirmed ? fresh : null;
  }, []);

  useLayoutEffect(() => {
    mountedRef.current = true;
    const state = useEditorStore.getState(), canvas = globalThis.document.getElementById('canvas-workspace');
    const claim = admit() ? captureLoadClaim(state, request) : null;
    const visit: Visit = { view: { ...view, ready: !!claim, message: claim ? null : COPY.retired }, claim,
      canvas: canvas ? new WeakRef(canvas) : null, retired: !claim, sequence: 0,
      stop: () => undefined, drain: () => true, dispatch: null };
    visitRef.current = visit; watch(visit); publish(visit, visit.view);
    return () => { mountedRef.current = false; visit.retired = true; visit.claim = null; visit.dispatch = null; visit.stop(); visitRef.current = null; };
    // The modal visit survives its own request renewal; controls are seeded once, never by successor requests.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a body mount admits its original cold-load witness
  }, []);

  const change = useCallback((patch: { sourceId?: string; mode?: SelectionCombineMode; invert?: boolean }) => {
    const visit = visitRef.current;
    if (!visit || visit.dispatch) return;
    publish(visit, { ...visit.view, ...patch, decision: {} });
  }, [publish]);

  const review = useCallback(() => {
    const visit = visitRef.current;
    if (!visit || visit.dispatch) return;
    visit.stop();
    const state = useEditorStore.getState();
    if (!loadPresentationCurrent(surfaceRef.current, visit.canvas?.deref() ?? null) || !state.document
      || (state.savedSelectionDialogRequest && state.savedSelectionDialogRequest.mode !== 'load')) { retire(visit, COPY.refused); return; }
    // The user explicitly asks for current-source review; this is a new native request, never revived authority.
    const reviewClaim = captureLoadClaim(state, request, true);
    if (!reviewClaim) { retire(visit, COPY.refused); return; }
    visit.claim = reviewClaim; visit.retired = false;
    // Observation starts before minting; no Apply is enabled for this provisional source witness.
    visit.dispatch = () => false;
    watch(visit);
    const fresh = renew(visit, state, reviewClaim), after = useEditorStore.getState();
    visit.stop();
    const claim = fresh ? captureLoadClaim(after, fresh) : null;
    if (!claim || !fresh) { retire(visit, COPY.refused); return; }
    visit.claim = claim; visit.retired = false; renewed(fresh); watch(visit);
    const rows = loadRows(fresh);
    publish(visit, { ...visit.view, rows, sourceId: rows.some((row) => row.id === visit.view.sourceId) ? visit.view.sourceId : rows[0]?.id ?? '',
      decision: {}, ...loadFacts(after), ready: true, message: null });
  }, [publish, renew, renewed, request, retire, surfaceRef, watch]);

  const apply = useCallback((decision: object) => {
    const visit = visitRef.current;
    if (!visit || visit.retired || visit.dispatch || !visit.view.ready || visit.view.decision !== decision) return;
    if (!visit.drain()) return;
    const claim = visit.claim, before = useEditorStore.getState(), source = before.document;
    const row = visit.view.rows.find((candidate) => candidate.id === visit.view.sourceId);
    if (!claim || !source || !row || !exactLoadClaim(claim, before)) { retire(visit); return; }
    const mode = visit.view.mode, invert = visit.view.invert, sequence = ++visit.sequence;
    let resultDocument: Document | null = null, resultHistory: HistoryState | null = null;
    let resultSelectedLayers: string[] | null = null;
    visit.dispatch = (sample, previous) => {
      if (visit.retired) return false;
      if (previous && ((previous.document !== source && sample.document === source)
        || (previous.history !== before.history && sample.history === before.history))) return false;
      if (sample.document === source) return exactLoadClaim(claim, sample);
      if (!sample.document || !loadSelectionSuccessor(source, sample.document)
        || (resultDocument && resultDocument !== sample.document) || sample.savedSelectionDialogRequest !== null
        || sample.savedSelectionDialog !== null) return false;
      if (!resultDocument) {
        // Only the Document notification may recreate this array; History and renewal keep its identity.
        if (!previous || !exactLoadClaim(claim, previous) || sample.history !== before.history
          || sample.selectedLayerIds.length !== before.selectedLayerIds.length
          || !sample.selectedLayerIds.every((id, index) => id === before.selectedLayerIds[index])
          || !loadEnvironment(claim, sample, sample.selectedLayerIds)) return false;
        resultDocument = sample.document;
        resultSelectedLayers = sample.selectedLayerIds;
      }
      if (!resultSelectedLayers || !loadEnvironment(claim, sample, resultSelectedLayers)) return false;
      if (sample.history === before.history) return true;
      if (!loadHistorySuccessor(before.history, sample.history, mode, invert)
        || (resultHistory && resultHistory !== sample.history)) return false;
      resultHistory = sample.history;
      return true;
    };
    publish(visit, { ...visit.view, decision: {}, ready: false, message: COPY.applying });
    let dispatched = false, threw = false, result: string | null = null;
    try {
      if (!visit.retired && visitRef.current === visit && visit.drain() && exactLoadClaim(claim, useEditorStore.getState())) {
        dispatched = true;
        result = before.loadSavedSelection(row.id, { mode, invert, reviewRequest: claim.request });
      }
    } catch { threw = true; }
    const after = useEditorStore.getState();
    const observed = resultDocument === after.document && resultHistory === after.history;
    const corresponds = !visit.retired && !!visit.dispatch?.(after);
    const command = after.history.undoStack.at(-1);
    const confirmed = dispatched && observed && corresponds && visit.drain() && !!after.document && loadSelectionSuccessor(source, after.document)
      && loadHistorySuccessor(before.history, after.history, mode, invert) && !!command
      && commandPublishedForDocument(after.document) === command;
    visit.dispatch = null;
    if (visitRef.current !== visit) return;
    if (!confirmed) {
      if (dispatched) publish(visit, { ...visit.view, applyOutcome: exactLoadClaim(claim, after)
        ? (result && result !== 'loaded' ? LOAD_MESSAGES[result] ?? COPY.unchanged : COPY.unchanged) : COPY.unconfirmed });
      retire(visit);
      return;
    }
    publish(visit, { ...visit.view, ...loadFacts(after), ready: false, message: null,
      applyOutcome: savedSelectionLoadOutcome(sequence, row.name, threw) });
    // Keep all four departure observers through the separate request-minting edge.
    const fresh = renew(visit, after, claim);
    visit.stop();
    const renewedState = useEditorStore.getState();
    const nextClaim = fresh ? captureLoadClaim(renewedState, fresh) : null;
    if (!nextClaim || !fresh) { retire(visit, COPY.renewedFailed); return; }
    visit.claim = nextClaim; visit.retired = false; renewed(fresh); watch(visit);
    publish(visit, { ...visit.view, decision: {}, ready: true });
  }, [publish, renew, renewed, retire, surfaceRef, watch]);
  return { view, change, review, apply };
}
