import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';

import { HISTORY_BASELINE_LABEL } from '@/lib/history/historyBaselineCopy';
import { historyThumbnailKey } from '@/lib/history/historyVisuals';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { currentHistoryIndex, type Command, type HistoryState } from '@/state/history';
import {
  HISTORY_JUMP_WOULD_CLEAR_REDO,
  HISTORY_TIMELINE_RETURN_CONFIRMED,
  HISTORY_TIMELINE_RETURN_DRAFT_REFUSED,
  HISTORY_TIMELINE_RETURN_REFUSED,
  HISTORY_TIMELINE_RETURN_STALE,
  HISTORY_TIMELINE_RETURN_UNCERTAIN,
} from './historyPanelCopy';

type LiveState = ReturnType<typeof useEditorStore.getState>;
export interface HistoryTimelineReturnOutcome {
  readonly visit: object;
  readonly index: number;
  readonly label: string;
  readonly status: 'confirmed' | 'refused' | 'stale' | 'uncertain';
  readonly message: string;
  readonly revealFailed: boolean;
  readonly repeatAnnouncement: boolean;
}

interface RevealRequest {
  readonly origin: WeakRef<HTMLButtonElement>;
  readonly focusSeat: WeakRef<Element> | null;
  focusing: HTMLButtonElement | null;
  ready: boolean;
  readonly awaitingFilters: boolean;
  stop: () => void;
}

interface ReturnOwner {
  outcome: HistoryTimelineReturnOutcome;
  document: WeakRef<Document>;
  history: WeakRef<HistoryState>;
  readonly documentId: string;
  readonly epoch: number;
  readonly experienceMode: LiveState['experienceMode'];
  readonly showPanels: boolean;
  readonly timeline: WeakRef<HTMLDivElement>;
  dispatching: boolean;
  divergent: boolean;
  pending: RevealRequest | null;
  drain: () => void;
  stop: () => void;
}

function commandAt(history: HistoryState, index: number): Command | undefined {
  return index < history.undoStack.length ? history.undoStack[index]
    : history.redoStack[history.undoStack.length + history.redoStack.length - index - 1];
}

/** Exact order also identifies the retained baseline; a front trim must not alias state zero. */
function sameTimeline(before: HistoryState, after: HistoryState): boolean {
  const length = before.undoStack.length + before.redoStack.length;
  if (length !== after.undoStack.length + after.redoStack.length) return false;
  if (length === 0) return before === after;
  for (let index = 0; index < length; index += 1) {
    if (commandAt(before, index) !== commandAt(after, index)) return false;
  }
  return true;
}

/** For a jump that did not arrive: whether an open draft held it back to keep the Redo steps. */
export function draftHeldBackJump(state: LiveState, index: number): boolean {
  return index < currentHistoryIndex(state.history) && state.history.redoStack.length > 0
    && (state.opacityDraft?.phase === 'active' || state.effectDraft?.phase === 'active');
}

function visible(element: HTMLElement | null | undefined): element is HTMLElement {
  const view = element?.ownerDocument.defaultView;
  if (!element?.isConnected || !view || element.getClientRects().length === 0) return false;
  for (let ancestor: HTMLElement | null = element; ancestor; ancestor = ancestor.parentElement) {
    if (ancestor.hidden || ancestor.hasAttribute('inert') || ancestor.getAttribute('aria-hidden') === 'true') return false;
    const style = view.getComputedStyle(ancestor);
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || style.opacity === '0') return false;
  }
  return true;
}

function currentRow(timeline: HTMLDivElement, documentId: string, history: HistoryState): HTMLButtonElement | null {
  if (timeline.closest<HTMLElement>('[data-history-document-id]')?.dataset.historyDocumentId !== documentId) return null;
  const index = currentHistoryIndex(history);
  const key = historyThumbnailKey(documentId, history.undoStack[index] ?? null, index);
  const rows = timeline.querySelectorAll<HTMLButtonElement>('[data-history-key][aria-current="step"]');
  const row = rows[0];
  return rows.length === 1 && row && !row.disabled && row.getAttribute('role') === 'option'
    && row.dataset.historyKey === key && row.dataset.historyIndex === index.toString() && visible(row) ? row : null;
}

function presented(owner: ReturnOwner, state: LiveState): boolean {
  return state.document?.id === owner.documentId && state.documentReplacementEpoch === owner.epoch
    && !state.hubOpen && !state.zenMode && state.showPanels === owner.showPanels && state.experienceMode === owner.experienceMode
    && (state.experienceMode === 'essentials' ? state.activeEssentialPanel === 'history' : !state.collapsedPanels.history);
}

function exact(owner: ReturnOwner, state: LiveState): boolean {
  return presented(owner, state) && state.document === owner.document.deref() && state.history === owner.history.deref();
}

/**
 * Retiring the notice unmounts its buttons. When one of them holds focus, seat it on the
 * current-state readout (where Dismiss already sends it) rather than letting it fall to
 * <body>; focus that moved anywhere else is left alone.
 */
function handOffNoticeFocus(owner: ReturnOwner): void {
  const page = owner.timeline.deref()?.ownerDocument;
  const active = page?.activeElement;
  const notice = active?.closest<HTMLElement>('[data-history-timeline-return-notice]');
  const readout = notice?.closest<HTMLElement>('[data-history-current-state]');
  const panel = owner.timeline.deref()?.closest('[data-history-document-id]');
  if (!notice || !panel?.contains(notice) || !visible(readout)) return;
  try { readout.focus({ preventScroll: true }); } catch { /* Retirement proceeds if focus is refused. */ }
}

function cancelReveal(owner: ReturnOwner): void {
  const pending = owner.pending;
  owner.pending = null;
  pending?.stop();
}

/** Observe only an owned attempt/result; previous notifications catch synchronous away/back reentry. */
function observe(owner: ReturnOwner, retire: () => void): void {
  const timeline = owner.timeline.deref();
  if (!timeline) { retire(); return; }
  const page = timeline.ownerDocument;
  const view = page.defaultView;
  const drawer = timeline.closest('[data-narrow-panel-sheet]');
  const inspectDrawer = (records: MutationRecord[] = []) => {
    if (drawer && (drawer.getAttribute('data-narrow-panel-sheet') !== 'open'
      || drawer.getAttribute('aria-hidden') === 'true'
      || records.some(record => record.oldValue === 'closed' || record.oldValue === 'true'))) retire();
  };
  const observer = drawer ? new MutationObserver(inspectDrawer) : null;
  if (drawer) observer?.observe(drawer, {
    attributes: true, attributeOldValue: true, attributeFilter: ['data-narrow-panel-sheet', 'aria-hidden'],
  });
  const unsubscribe = useEditorStore.subscribe((next, previous) => {
    const live = useEditorStore.getState();
    for (const state of [previous, next, live]) {
      if (!presented(owner, state) || (!owner.dispatching && !exact(owner, state))) { retire(); return; }
      if (owner.dispatching) {
        const before = owner.history.deref();
        if (!before || (before !== state.history && !sameTimeline(before, state.history))) owner.divergent = true;
      }
    }
    if (owner.dispatching) {
      const from = currentHistoryIndex(previous.history);
      for (const state of [next, live]) {
        const to = currentHistoryIndex(state.history);
        if (to !== from && (Math.abs(to - from) !== 1
          || Math.abs(owner.outcome.index - to) >= Math.abs(owner.outcome.index - from))) owner.divergent = true;
      }
    }
  });
  const onVisibility = () => { if (page.visibilityState === 'hidden') retire(); };
  page.addEventListener('visibilitychange', onVisibility);
  view?.addEventListener('blur', retire);
  view?.addEventListener('pagehide', retire);
  owner.drain = () => inspectDrawer(observer?.takeRecords());
  owner.stop = () => {
    unsubscribe(); observer?.disconnect(); cancelReveal(owner);
    page.removeEventListener('visibilitychange', onVisibility);
    view?.removeEventListener('blur', retire);
    view?.removeEventListener('pagehide', retire);
  };
}

/** Native replay owns pixels and draft settlement. This hook retains only a bounded outcome and weak witnesses. */
export function useHistoryTimelineReturn(
  history: HistoryState,
  timelineRef: RefObject<HTMLDivElement | null>,
  clearPreview: () => void,
  clearFilters: () => void,
  filtering: boolean,
) {
  const ownerRef = useRef<ReturnOwner | null>(null);
  const mountedRef = useRef(false);
  const repeatAnnouncementRef = useRef(false);
  const renderedRef = useRef<{
    documentId: string | null; history: WeakRef<HistoryState>; epoch: number;
  } | null>(null);
  const [outcome, setOutcome] = useState<HistoryTimelineReturnOutcome | null>(null);
  const state = useEditorStore.getState();
  // Render evidence is what the timeline renders from: document id, epoch and History. A layer
  // switch rewraps the document object without changing them and must not refuse a jump.
  const renderedDocumentId = state.document?.id ?? null;
  if (!renderedRef.current || renderedRef.current.documentId !== renderedDocumentId
    || renderedRef.current.history.deref() !== history || renderedRef.current.epoch !== state.documentReplacementEpoch) {
    renderedRef.current = {
      documentId: renderedDocumentId,
      history: new WeakRef(history), epoch: state.documentReplacementEpoch,
    };
  }
  const rendered = renderedRef.current;

  const retire = useCallback(() => {
    const owner = ownerRef.current;
    ownerRef.current = null;
    owner?.stop();
    if (owner && mountedRef.current) handOffNoticeFocus(owner);
    if (mountedRef.current) setOutcome(null);
  }, []);
  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; retire(); };
  }, [retire]);

  const jump = useCallback((index: number) => {
    retire();
    const before = useEditorStore.getState();
    const timeline = timelineRef.current;
    const renderedHistory = rendered.history.deref();
    if (!mountedRef.current || !before.document || !renderedHistory || rendered.documentId === null
      || before.document.id !== rendered.documentId || before.documentReplacementEpoch !== rendered.epoch
      || !Number.isInteger(index) || index < -1 || !visible(timeline)
      || timeline.ownerDocument.visibilityState === 'hidden' || !timeline.ownerDocument.hasFocus()) return;
    const command = index === -1 ? null : commandAt(renderedHistory, index);
    if (command === undefined) return;
    const label = (command?.label ?? HISTORY_BASELINE_LABEL)
      .replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
    const owner: ReturnOwner = {
      outcome: { visit: {}, index, label, status: 'stale', message: HISTORY_TIMELINE_RETURN_STALE, revealFailed: false, repeatAnnouncement: false },
      document: new WeakRef(before.document), history: new WeakRef(before.history),
      documentId: before.document.id, epoch: before.documentReplacementEpoch, experienceMode: before.experienceMode,
      showPanels: before.showPanels,
      timeline: new WeakRef(timeline), dispatching: true, divergent: false, pending: null,
      drain: () => undefined, stop: () => undefined,
    };
    if (!presented(owner, before)) return;
    ownerRef.current = owner;
    observe(owner, () => { if (ownerRef.current === owner) retire(); });
    owner.drain();
    if (ownerRef.current !== owner) return;
    let admitted = before.history === renderedHistory;
    if (command) {
      let matches = 0;
      for (const candidate of before.history.undoStack) if (candidate === command) matches += 1;
      for (const candidate of before.history.redoStack) if (candidate === command) matches += 1;
      admitted = admitted && matches === 1 && commandAt(before.history, index) === command;
    }
    let threw = false;
    // Judged once the jump has run. A jump whose steps are still loading from disk has not moved the
    // cursor yet; judging it at the click called a jump that then arrived "not reached".
    const settle = (deferred: boolean) => {
      owner.drain();
      const after = useEditorStore.getState();
      if (ownerRef.current !== owner) return;
      if (!after.document || !presented(owner, after)) { retire(); return; }
      // A newer edit made during the load dropped the jump; the person has moved on, so say nothing.
      if (deferred && !sameTimeline(before.history, after.history)) { retire(); return; }
      const intact = !owner.divergent && sameTimeline(before.history, after.history);
      const arrived = intact && currentHistoryIndex(after.history) === index
        && (command === null || commandAt(after.history, index) === command);
      const status = !admitted ? 'stale' : threw || !intact ? 'uncertain' : arrived ? 'confirmed' : 'refused';
      const message = status === 'stale' ? HISTORY_TIMELINE_RETURN_STALE
        : status === 'uncertain' ? HISTORY_TIMELINE_RETURN_UNCERTAIN
          : status === 'confirmed' ? HISTORY_TIMELINE_RETURN_CONFIRMED
            : after.effectDraft && index > currentHistoryIndex(after.history)
              ? HISTORY_TIMELINE_RETURN_DRAFT_REFUSED
              : draftHeldBackJump(after, index) ? HISTORY_JUMP_WOULD_CLEAR_REDO : HISTORY_TIMELINE_RETURN_REFUSED;
      owner.document = new WeakRef(after.document);
      owner.history = new WeakRef(after.history);
      owner.dispatching = false;
      repeatAnnouncementRef.current = !repeatAnnouncementRef.current;
      owner.outcome = { ...owner.outcome, status, message, repeatAnnouncement: repeatAnnouncementRef.current };
      setOutcome(owner.outcome);
    };
    let loading = false;
    if (admitted) {
      try { loading = before.jumpToHistory(index, () => settle(true)) === 'loading'; } catch { threw = true; }
    }
    if (!loading) settle(false);
  }, [rendered, retire, timelineRef]);

  const revealFailed = useCallback((owner: ReturnOwner) => {
    cancelReveal(owner);
    if (ownerRef.current !== owner) return;
    repeatAnnouncementRef.current = !repeatAnnouncementRef.current;
    owner.outcome = { ...owner.outcome, revealFailed: true, repeatAnnouncement: repeatAnnouncementRef.current };
    setOutcome(owner.outcome);
  }, []);

  const finishReveal = useCallback((owner: ReturnOwner) => {
    owner.drain();
    const request = owner.pending;
    const timeline = owner.timeline.deref();
    const origin = request?.origin.deref();
    const live = useEditorStore.getState();
    if (ownerRef.current !== owner || !request) return;
    if (!exact(owner, live) || timelineRef.current !== timeline || !visible(timeline) || !visible(origin)
      || !timeline.ownerDocument.hasFocus() || timeline.ownerDocument.visibilityState === 'hidden'
      || timeline.ownerDocument.activeElement !== (request.focusSeat?.deref() ?? null)) { revealFailed(owner); return; }
    const row = currentRow(timeline, owner.documentId, live.history);
    if (!row) { revealFailed(owner); return; }
    request.focusing = row;
    try { row.focus({ preventScroll: true }); } catch { revealFailed(owner); return; }
    owner.drain();
    if (ownerRef.current !== owner || owner.pending !== request) return;
    const afterFocus = useEditorStore.getState();
    if (!exact(owner, afterFocus) || timelineRef.current !== timeline
      || timeline.ownerDocument.activeElement !== row || currentRow(timeline, owner.documentId, afterFocus.history) !== row) {
      revealFailed(owner); return;
    }
    cancelReveal(owner);
    try { row.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch { revealFailed(owner); return; }
    if (ownerRef.current === owner && owner.outcome.revealFailed) {
      owner.outcome = { ...owner.outcome, revealFailed: false };
      setOutcome(owner.outcome);
    }
  }, [revealFailed, timelineRef]);

  // A filter-clearing render consumes only the outstanding explicit gesture, never settlement itself.
  useLayoutEffect(() => {
    const owner = ownerRef.current;
    if (owner && !owner.dispatching && !exact(owner, useEditorStore.getState())) { retire(); return; }
    if (owner?.pending?.ready && (!owner.pending.awaitingFilters || !filtering)) finishReveal(owner);
  });

  const show = useCallback((result: HistoryTimelineReturnOutcome, origin: HTMLButtonElement, clearsFilters: boolean) => {
    const owner = ownerRef.current;
    owner?.drain();
    if (!owner || ownerRef.current !== owner || owner.outcome.visit !== result.visit) return;
    if (!exact(owner, useEditorStore.getState())) { retire(); return; }
    if (!visible(origin) || origin.disabled) return;
    const timeline = owner.timeline.deref();
    const panel = timeline?.closest('[data-history-document-id]');
    if (!timeline || timelineRef.current !== timeline || !panel?.contains(origin)
      || !origin.ownerDocument.hasFocus() || origin.ownerDocument.visibilityState === 'hidden') return;
    cancelReveal(owner);
    const page = origin.ownerDocument;
    const request: RevealRequest = {
      origin: new WeakRef(origin), focusSeat: page.activeElement ? new WeakRef(page.activeElement) : null,
      focusing: null, ready: false, awaitingFilters: clearsFilters, stop: () => undefined,
    };
    const cancel = () => cancelReveal(owner);
    const onFocus = (event: FocusEvent) => { if (event.target !== request.focusing) cancel(); };
    page.addEventListener('pointerdown', cancel, true);
    page.addEventListener('keydown', cancel, true);
    page.addEventListener('click', cancel, true);
    page.addEventListener('focusin', onFocus, true);
    request.stop = () => {
      page.removeEventListener('pointerdown', cancel, true);
      page.removeEventListener('keydown', cancel, true);
      page.removeEventListener('click', cancel, true);
      page.removeEventListener('focusin', onFocus, true);
    };
    owner.pending = request;
    try { clearPreview(); } catch { revealFailed(owner); return; }
    owner.drain();
    if (ownerRef.current !== owner || owner.pending !== request) return;
    if (!exact(owner, useEditorStore.getState())) { retire(); return; }
    request.ready = true;
    if (clearsFilters) clearFilters();
    else finishReveal(owner);
  }, [clearFilters, clearPreview, finishReveal, retire, revealFailed, timelineRef]);

  const dismiss = useCallback((result: HistoryTimelineReturnOutcome, origin: HTMLButtonElement) => {
    const owner = ownerRef.current;
    owner?.drain();
    if (!owner || ownerRef.current !== owner || owner.outcome.visit !== result.visit) return;
    cancelReveal(owner);
    const readout = origin.closest<HTMLElement>('[data-history-current-state]');
    if (origin.ownerDocument.activeElement === origin && exact(owner, useEditorStore.getState()) && visible(readout)) {
      try { readout.focus({ preventScroll: true }); } catch { /* Dismissal remains available if focus is refused. */ }
    }
    if (ownerRef.current === owner) retire();
  }, [retire]);

  return { outcome, jump, show, dismiss };
}
