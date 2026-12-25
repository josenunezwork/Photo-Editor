import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';

import { EMPTY_SAVED_SELECTIONS, normalizeSavedSelectionName, type SavedSelection } from '@/model/SavedSelection';
import type { Document } from '@/model/Document';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useCreativeStudioLayoutStore } from '@/lib/automation/studio/creativeStudioLayout';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';
import type { HistoryState } from '@/state/history';
import type { SavedSelectionDialogRequest } from '@/state/slices/selectionSlices';
import { SAVED_SELECTION_RETURN_COPY as RETURN, watchForReturn, windowIsHere, type SavedSelectionHold } from '@/ui/dialogs/savedSelectionReturn';
import { captureManagementClaim, exactManagementClaim, managementDocumentSuccessor, managementEntriesSuccessor,
  managementEnvironment, managementHistorySuccessor, managementPresentationCurrent, managementRows,
  type ManagementClaim, type ManagementState, type ManagementView } from './savedSelectionManagementModel';
import { SAVED_SELECTION_MANAGEMENT_COPY as COPY, managementApplied, managementRefusal } from './savedSelectionManagementCopy';

interface Visit {
  request: SavedSelectionDialogRequest;
  view: ManagementView;
  claim: ManagementClaim | null;
  /** Set while the list waits to be read again. */
  stopReturn: (() => void) | null;
  canvas: WeakRef<HTMLElement> | null;
  retired: boolean;
  stop: () => void;
  drain: () => boolean;
  dispatch: ((state: ManagementState, previous?: ManagementState) => boolean) | null;
}
export interface ManagementWorkflowProps {
  request: SavedSelectionDialogRequest;
  surfaceRef: RefObject<HTMLElement>;
  admit: () => boolean;
  renewed: (request: SavedSelectionDialogRequest) => void;
}

/** Exact metadata publication consumes one decision; only its confirmed native successor admits continuation. */
export function useSavedSelectionManagementWorkflow({ request, surfaceRef, admit, renewed }: ManagementWorkflowProps) {
  const [view, setView] = useState<ManagementView>(() => {
    const rows = managementRows(request);
    return { decision: {}, rows, selectedId: rows[0]?.id ?? '', name: rows[0]?.name ?? '', composing: false, deleting: false,
      ready: false, hold: 'away', message: null, outcome: null, documentName: request.document.deref()?.name ?? '' };
  });
  const visitRef = useRef<Visit | null>(null);
  const publish = useCallback((visit: Visit, next: ManagementView) => {
    visit.view = next;
    if (visitRef.current === visit) setView(next);
  }, []);
  const reviewRef = useRef<(byPerson?: boolean) => boolean>(() => true);
  /** The claim is over at once. Reading the list again, which makes a new one, waits for the window and the editor. */
  const retire = useCallback((visit: Visit, hold: SavedSelectionHold = 'away') => {
    visit.retired = true; visit.claim = null; visit.stop();
    if (hold === 'person') { visit.stopReturn?.(); visit.stopReturn = null; }
    else visit.stopReturn ??= watchForReturn(() => {
      const settled = visitRef.current !== visit || reviewRef.current();
      if (settled) visit.stopReturn = null;
      return settled;
    });
    publish(visit, { ...visit.view, decision: {}, ready: false, hold, message: null });
  }, [publish]);
  const watch = useCallback((visit: Visit) => {
    const claim = visit.claim;
    if (!claim) return;
    const stopEditor = useEditorStore.subscribe((notified, previous) => {
      if (visitRef.current !== visit || visit.retired) return;
      const live = useEditorStore.getState();
      if (visit.dispatch) {
        if (!visit.dispatch(previous) || !visit.dispatch(notified, previous) || !visit.dispatch(live)) retire(visit);
      } else if (![previous, notified, live].every((sample) => exactManagementClaim(claim, sample))) retire(visit);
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
      if (!managementPresentationCurrent(surfaceRef.current, visit.canvas?.deref() ?? null, records)) retire(visit);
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
    globalThis.document.addEventListener('visibilitychange', visibility); globalThis.document.addEventListener('focusin', focus, true);
    visit.stop = () => {
      stopEditor(); stopTabs(); stopAsk(); stopStudio(); observer.disconnect();
      window.removeEventListener('blur', departed); window.removeEventListener('pagehide', departed);
      globalThis.document.removeEventListener('visibilitychange', visibility); globalThis.document.removeEventListener('focusin', focus, true);
      visit.stop = () => undefined; visit.drain = () => !visit.retired;
    };
    visit.drain = () => {
      if (!managementPresentationCurrent(surfaceRef.current, visit.canvas?.deref() ?? null, observer.takeRecords())) retire(visit);
      return !visit.retired;
    };
  }, [retire, surfaceRef]);

  const renew = useCallback((visit: Visit, source: ManagementState, claim: ManagementClaim): SavedSelectionDialogRequest | null => {
    let fresh: SavedSelectionDialogRequest | null = null, called = false;
    const stable = (sample: ManagementState) => managementEnvironment(claim, sample, source.selectedLayerIds)
      && sample.document === source.document && sample.document?.revision === source.document?.revision
      && sample.history === source.history && sample.history.undoStack.length === source.history.undoStack.length
      && sample.history.redoStack.length === source.history.redoStack.length
      && (sample.savedSelections[source.document?.id ?? ''] ?? EMPTY_SAVED_SELECTIONS)
        === (source.savedSelections[source.document?.id ?? ''] ?? EMPTY_SAVED_SELECTIONS);
    visit.dispatch = (sample, previous) => {
      if (visit.retired || !stable(sample)) return false;
      const candidate = sample.savedSelectionDialogRequest;
      if (candidate === source.savedSelectionDialogRequest) return sample.savedSelectionDialog === source.savedSelectionDialog
        && (!previous || previous.savedSelectionDialogRequest === source.savedSelectionDialogRequest);
      if (!called || !candidate || candidate.mode !== 'manage' || sample.savedSelectionDialog !== 'manage') return false;
      if (!fresh) fresh = candidate;
      return candidate === fresh;
    };
    try {
      if (visit.drain() && stable(useEditorStore.getState())
        && useEditorStore.getState().savedSelectionDialogRequest === source.savedSelectionDialogRequest) {
        called = true; source.openSavedSelectionDialog('manage');
      } else visit.retired = true;
    } catch { /* A request published before notification failure still needs its exact observed witness. */ }
    const after = useEditorStore.getState();
    const confirmed = !visit.retired && called && !!fresh && visit.drain() && stable(after)
      && after.savedSelectionDialogRequest === fresh;
    visit.dispatch = null;
    return confirmed ? fresh : null;
  }, []);

  useLayoutEffect(() => {
    const state = useEditorStore.getState(), canvas = globalThis.document.getElementById('canvas-workspace');
    const claim = admit() && managementPresentationCurrent(surfaceRef.current, canvas)
      ? captureManagementClaim(state, request) : null;
    const visit: Visit = { request, view: { ...view, ready: !!claim, hold: claim ? null : 'away' }, claim, stopReturn: null,
      canvas: canvas ? new WeakRef(canvas) : null, retired: !claim, stop: () => undefined, drain: () => true, dispatch: null };
    visitRef.current = visit; watch(visit);
    if (claim) publish(visit, visit.view); else retire(visit);
    return () => { visit.stopReturn?.(); visit.stopReturn = null; visit.retired = true; visit.claim = null; visit.dispatch = null; visit.stop(); visitRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the body admits one cold-load visit; native request renewal preserves its drafts
  }, []);

  const change = useCallback((patch: { selectedId?: string; name?: string; composing?: boolean; deleting?: boolean }) => {
    const visit = visitRef.current;
    if (!visit || visit.dispatch) return;
    const selected = patch.selectedId === undefined ? null : visit.view.rows.find((row) => row.id === patch.selectedId);
    publish(visit, { ...visit.view, ...patch, ...(selected ? { name: selected.name, composing: false, deleting: false } : {}), decision: {}, ...(visit.view.ready ? { message: null } : {}) });
  }, [publish]);

  /** Reads the list again. False while it cannot yet; `byPerson` answers for another photo or an unconfirmed change. */
  const review = useCallback((byPerson = false): boolean => {
    const visit = visitRef.current;
    if (!visit || !visit.retired) return true;
    if (visit.dispatch || !windowIsHere()) return false;
    const wait = (message: string): false => {
      if (visit.view.hold !== 'busy' || visit.view.message !== message) publish(visit, { ...visit.view, decision: {}, ready: false, hold: 'busy', message });
      return false;
    };
    const state = useEditorStore.getState();
    if (!state.document) return wait(RETURN.noPhoto);
    if (!byPerson && state.document.id !== visit.request.documentId) {
      publish(visit, { ...visit.view, decision: {}, ready: false, hold: 'person', message: RETURN.otherPhoto(state.document.name, visit.view.documentName) });
      return true;
    }
    if (!managementPresentationCurrent(surfaceRef.current, visit.canvas?.deref() ?? null)
      || (state.savedSelectionDialogRequest && state.savedSelectionDialogRequest !== visit.request)) return wait(RETURN.busy);
    const provisional = captureManagementClaim(state, visit.request, true);
    if (!provisional) return wait(RETURN.busy);
    visit.claim = provisional; visit.retired = false; visit.dispatch = () => false; watch(visit);
    const fresh = renew(visit, state, provisional);
    visit.stop();
    const after = useEditorStore.getState(), claim = fresh ? captureManagementClaim(after, fresh) : null;
    if (!fresh || !claim) {
      if (fresh) visit.request = fresh;
      visit.retired = true; visit.claim = null;
      return wait(RETURN.busy);
    }
    const samePhoto = fresh.documentId === visit.request.documentId;
    visit.request = fresh; visit.claim = claim; visit.retired = false; renewed(fresh); watch(visit);
    const rows = managementRows(fresh), shown = visit.view.rows;
    const before = shown.find((row) => row.id === visit.view.selectedId), kept = rows.find((row) => row.id === before?.id);
    const selected = kept ?? rows[0];
    const changed = samePhoto && (rows.length !== shown.length || rows.some((row, index) => row.id !== shown[index].id || row.label !== shown[index].label));
    // A name being typed stays; a Delete being confirmed stays only when the entry it names is still the same one.
    const typed = kept !== undefined && visit.view.name !== before?.name;
    publish(visit, { ...visit.view, decision: {}, rows, selectedId: selected?.id ?? '',
      name: typed ? visit.view.name : selected?.name ?? '', deleting: visit.view.deleting && samePhoto && !changed,
      documentName: after.document?.name ?? '', composing: false, ready: true, hold: null, message: changed ? RETURN.changed : null });
    return true;
  }, [publish, renew, renewed, surfaceRef, watch]);
  useLayoutEffect(() => { reviewRef.current = review; }, [review]);
  const showCurrent = useCallback(() => {
    const visit = visitRef.current;
    if (visit && !review(true)) visit.stopReturn ??= watchForReturn(() => {
      const settled = visitRef.current !== visit || reviewRef.current(true);
      if (settled) visit.stopReturn = null;
      return settled;
    });
  }, [review]);

  const apply = useCallback((kind: 'rename' | 'delete', decision: object) => {
    const visit = visitRef.current;
    if (!visit || visit.retired || visit.dispatch || !visit.view.ready || visit.view.composing || visit.view.decision !== decision
      || (kind === 'delete' && !visit.view.deleting) || !visit.drain()) return;
    const claim = visit.claim, before = useEditorStore.getState(), document = before.document;
    const row = visit.view.rows.find((entry) => entry.id === visit.view.selectedId);
    if (!claim || !document || !row || !exactManagementClaim(claim, before)) { retire(visit); return; }
    const entries = before.savedSelections[document.id] ?? EMPTY_SAVED_SELECTIONS;
    const name = normalizeSavedSelectionName(visit.view.name);
    let resultDocument: Document | null = null, resultHistory: HistoryState | null = null;
    let resultEntries: SavedSelection[] | null = null, resultSelected: string[] | null = null;
    visit.dispatch = (sample, previous) => {
      if (visit.retired) return false;
      if (sample.document === document) return !resultDocument && exactManagementClaim(claim, sample);
      const nextEntries = sample.savedSelections[document.id] ?? EMPTY_SAVED_SELECTIONS;
      if (!sample.document || !managementDocumentSuccessor(document, sample.document)
        || !managementEntriesSuccessor(entries, nextEntries, kind, row.id, name)
        || !managementHistorySuccessor(before.history, sample.history, kind)
        || sample.savedSelectionDialogRequest !== null || sample.savedSelectionDialog !== null) return false;
      if (!resultDocument) {
        if (!previous || !exactManagementClaim(claim, previous)
          || sample.selectedLayerIds.length !== before.selectedLayerIds.length
          || !sample.selectedLayerIds.every((id, index) => id === before.selectedLayerIds[index])) return false;
        resultDocument = sample.document; resultHistory = sample.history; resultEntries = nextEntries; resultSelected = sample.selectedLayerIds;
      }
      return sample.document === resultDocument && sample.history === resultHistory && nextEntries === resultEntries
        && managementEnvironment(claim, sample, resultSelected ?? undefined);
    };
    publish(visit, { ...visit.view, decision: {}, ready: false, message: COPY.applying });
    let dispatched = false, result: string | null = null;
    try {
      if (!visit.retired && visitRef.current === visit && visit.drain() && exactManagementClaim(claim, useEditorStore.getState())) {
        dispatched = true;
        result = kind === 'rename' ? before.renameSavedSelection(row.id, visit.view.name, claim.request)
          : before.deleteSavedSelection(row.id, claim.request);
      }
    } catch { /* An uncertain publication is reported once; the workflow never compensates or retries it. */ }
    const after = useEditorStore.getState(), command = after.history.undoStack.at(-1);
    const confirmed = dispatched && result === (kind === 'rename' ? 'renamed' : 'deleted') && !visit.retired
      && resultDocument === after.document && resultHistory === after.history && !!visit.dispatch?.(after) && visit.drain()
      && !!after.document && !!command && commandPublishedForDocument(after.document) === command;
    visit.dispatch = null;
    if (visitRef.current !== visit) return;
    if (!confirmed) {
      if (!dispatched) { retire(visit); return; }
      const unchanged = !visit.retired && exactManagementClaim(claim, after) && visit.drain();
      const refused = result !== null && result !== 'renamed' && result !== 'deleted' && result !== 'unconfirmed';
      const safeRefusal = unchanged && refused;
      publish(visit, { ...visit.view, decision: {}, ready: safeRefusal,
        message: null, outcome: refused ? (result === 'unchanged' ? COPY.unchanged : managementRefusal(result ?? 'unconfirmed')) : COPY.unconfirmed });
      if (!safeRefusal) retire(visit, 'person');
      return;
    }
    publish(visit, { ...visit.view, ready: false, message: null, deleting: false, outcome: managementApplied(kind, row.slot, row.name, name, document.name) });
    const fresh = renew(visit, after, claim);
    visit.stop();
    const nextState = useEditorStore.getState(), nextClaim = fresh ? captureManagementClaim(nextState, fresh) : null;
    if (!fresh || !nextClaim) { if (fresh) visit.request = fresh; retire(visit); return; }
    visit.request = fresh; visit.claim = nextClaim; visit.retired = false; renewed(fresh); watch(visit);
    const rows = managementRows(fresh), selected = rows.find((entry) => entry.id === row.id) ?? rows[Math.min(row.slot - 1, rows.length - 1)];
    publish(visit, { ...visit.view, decision: {}, rows, selectedId: selected?.id ?? '', name: selected?.name ?? '', ready: true, hold: null });
  }, [publish, renew, renewed, retire, watch]);
  return { view, change, showCurrent, apply };
}
