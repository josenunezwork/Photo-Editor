import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react';

import { HISTORY_CLEAR_COPY } from '@/lib/history/historyClearCopy';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { historyTimelineStats, type HistoryState } from '@/state/history';

type LiveState = ReturnType<typeof useEditorStore.getState>;
type ReviewPhase = 'reviewed' | 'stale' | 'retired';
type ClearOutcome = 'cleared' | 'emptyUnconfirmed' | 'unchanged' | 'uncertain';

export interface HistoryClearReview {
  readonly visit: object;
  readonly documentId: string;
  readonly replacementEpoch: number;
  readonly name: string;
  readonly undoCount: number;
  readonly redoCount: number;
  readonly retainedBytes: number;
  readonly phase: ReviewPhase;
  readonly outcome: ClearOutcome | null;
}

interface ClearOwner {
  review: HistoryClearReview;
  document: WeakRef<Document>;
  history: WeakRef<HistoryState>;
  opener: WeakRef<HTMLElement> | null;
  consumed: boolean;
  closing: boolean;
  departed: boolean;
  focusRetired: boolean;
  presented: boolean;
  clearedHistory: WeakRef<HistoryState> | null;
  unexpectedPublication: boolean;
  unsubscribe: () => void;
}

interface ClearLoadFailure {
  readonly visit: object;
  readonly documentId: string;
  readonly replacementEpoch: number;
  readonly document: WeakRef<Document>;
  readonly opener: WeakRef<HTMLElement> | null;
  readonly focusRetired: boolean;
}

function departed(owner: ClearOwner, state: LiveState): boolean {
  return owner.departed || state.hubOpen || state.document?.id !== owner.review.documentId
    || state.documentReplacementEpoch !== owner.review.replacementEpoch;
}

function phaseFor(owner: ClearOwner, state: LiveState): ReviewPhase {
  if (departed(owner, state)) return 'retired';
  if (owner.review.phase === 'stale' || state.document !== owner.document.deref()
    || state.history !== owner.history.deref()
    || state.history.undoStack.length !== owner.review.undoCount
    || state.history.redoStack.length !== owner.review.redoCount) return 'stale';
  return 'reviewed';
}

function stopObserving(owner: ClearOwner): void {
  owner.unsubscribe();
  owner.unsubscribe = () => undefined;
}

/** Exact weak witnesses keep a clear review from retaining commands or targeting a later visit. */
export function useHistoryClearWorkflow() {
  const focusId = useId();
  const ownerRef = useRef<ClearOwner | null>(null);
  const mountedRef = useRef(false);
  const [review, setReview] = useState<HistoryClearReview | null>(null);
  const [loadFailure, setLoadFailure] = useState<ClearLoadFailure | null>(null);
  const loadFailureRef = useRef<ClearLoadFailure | null>(null);
  const failureFocusFrameRef = useRef<number | null>(null);

  const retireLoadFailure = useCallback(() => {
    loadFailureRef.current = null;
    if (failureFocusFrameRef.current !== null) window.cancelAnimationFrame(failureFocusFrameRef.current);
    failureFocusFrameRef.current = null;
  }, []);

  const retire = useCallback(() => {
    const owner = ownerRef.current;
    ownerRef.current = null;
    if (owner) stopObserving(owner);
    retireLoadFailure();
    if (mountedRef.current) setLoadFailure(null);
  }, [retireLoadFailure]);

  const dismissPending = useCallback((owner: ClearOwner) => {
    if (ownerRef.current !== owner || owner.presented) return;
    owner.focusRetired = true;
    ownerRef.current = null;
    stopObserving(owner);
    setReview(null);
  }, []);

  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      retire();
    };
  }, [retire]);

  const restoreLoadFailureFocus = useCallback((failure: ClearLoadFailure, release = false) => {
    if (failureFocusFrameRef.current !== null) window.cancelAnimationFrame(failureFocusFrameRef.current);
    failureFocusFrameRef.current = window.requestAnimationFrame(() => {
      failureFocusFrameRef.current = null;
      try {
        if (!mountedRef.current || loadFailureRef.current !== failure || ownerRef.current || failure.focusRetired) return;
        const state = useEditorStore.getState();
        if (state.hubOpen || state.document?.id !== failure.documentId
          || state.documentReplacementEpoch !== failure.replacementEpoch || state.document !== failure.document.deref()) return;
        const active = globalThis.document.activeElement;
        const claimed = active instanceof HTMLElement && active.isConnected
          && active !== globalThis.document.body && active !== globalThis.document.documentElement
          && active.getClientRects().length > 0
          && !active.closest('[hidden], [inert], [aria-hidden="true"], [data-gimpshop-focus-layer="true"][data-state="closed"]')
          && active.closest('[data-history-clear-visit]')?.getAttribute('data-history-clear-visit') !== focusId;
        const opener = failure.opener?.deref();
        if (claimed || !opener?.isConnected || opener.getClientRects().length === 0 || opener.matches(':disabled')
          || opener.closest('[hidden], [inert], [aria-hidden="true"]')) return;
        try {
          opener.focus({ preventScroll: true });
        } catch {
          // Focus restoration cannot reopen a failed review or affect native History.
        }
      } finally {
        if (release && loadFailureRef.current === failure) loadFailureRef.current = null;
      }
    });
  }, [focusId]);

  const failLoad = useCallback((visit: object) => {
    const owner = ownerRef.current;
    if (!mountedRef.current || !owner || owner.review.visit !== visit || owner.consumed || owner.closing) return;
    const failure: ClearLoadFailure = {
      visit, documentId: owner.review.documentId, replacementEpoch: owner.review.replacementEpoch,
      document: owner.document, opener: owner.opener, focusRetired: owner.focusRetired || departed(owner, useEditorStore.getState()),
    };
    owner.consumed = true;
    owner.closing = true;
    ownerRef.current = null;
    stopObserving(owner);
    setReview(null);
    loadFailureRef.current = failure;
    setLoadFailure(failure);
    restoreLoadFailureFocus(failure);
  }, [restoreLoadFailureFocus]);

  const dismissLoadFailure = useCallback((visit: object) => {
    const failure = loadFailureRef.current;
    if (!mountedRef.current || !failure || failure.visit !== visit) return;
    setLoadFailure(null);
    restoreLoadFailureFocus(failure, true);
  }, [restoreLoadFailureFocus]);

  const restoreFocus = useCallback((owner: ClearOwner) => {
    window.requestAnimationFrame(() => {
      try {
        if (!mountedRef.current || ownerRef.current !== owner || owner.focusRetired
          || departed(owner, useEditorStore.getState())) return;
        const active = globalThis.document.activeElement;
        const claimed = active instanceof HTMLElement && active.isConnected
          && active !== globalThis.document.body && active !== globalThis.document.documentElement
          && active.closest('[data-history-clear-visit]')?.getAttribute('data-history-clear-visit') !== focusId;
        const opener = owner.opener?.deref();
        const target = opener?.isConnected ? opener : globalThis.document.getElementById('canvas-workspace');
        if (!claimed && target?.isConnected) target.focus({ preventScroll: true });
      } finally {
        stopObserving(owner);
        if (ownerRef.current === owner) ownerRef.current = null;
      }
    });
  }, [focusId]);

  const capture = useCallback((opener: HTMLElement | null): void => {
    const state = useEditorStore.getState();
    if (!mountedRef.current || !state.document || state.hubOpen) return;
    retire();
    const stats = historyTimelineStats(state.history);
    const next: HistoryClearReview = {
      visit: {}, documentId: state.document.id, replacementEpoch: state.documentReplacementEpoch,
      name: state.document.name.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160) || HISTORY_CLEAR_COPY.unnamed,
      undoCount: stats.undoCount, redoCount: stats.redoCount, retainedBytes: stats.retainedMemoryBytes,
      phase: 'reviewed', outcome: null,
    };
    const owner: ClearOwner = {
      review: next, document: new WeakRef(state.document), history: new WeakRef(state.history),
      opener: opener ? new WeakRef(opener) : null, consumed: false, closing: false, departed: false,
      focusRetired: false, presented: false, clearedHistory: null, unexpectedPublication: false,
      unsubscribe: () => undefined,
    };
    ownerRef.current = owner;
    const observe = (live: LiveState, previous: LiveState) => {
      if (ownerRef.current !== owner) return;
      // Reentry can replace live state before this listener sees the outer publication.
      owner.departed = departed(owner, previous) || departed(owner, live);
      if (owner.departed && !owner.presented) {
        dismissPending(owner);
        return;
      }
      if (owner.consumed) {
        if (previous.document !== owner.document.deref() || live.document !== owner.document.deref()) {
          owner.unexpectedPublication = true;
        }
        const observePublication = (history: HistoryState) => {
          if (history === owner.history.deref()) return;
          if (!owner.clearedHistory) {
            owner.clearedHistory = new WeakRef(history);
            owner.unexpectedPublication = owner.unexpectedPublication || history.undoStack.length !== 0
              || history.redoStack.length !== 0 || history.estimatedMemoryBytes !== 0;
          } else if (history !== owner.clearedHistory.deref()) {
            owner.unexpectedPublication = true;
          }
        };
        // The original previous History repeats in outer notifications; it is not a restoration.
        observePublication(previous.history);
        observePublication(live.history);
        if (live.history === owner.history.deref() && owner.clearedHistory) {
          owner.unexpectedPublication = true;
        }
        return;
      }
      const previousPhase = phaseFor(owner, previous);
      const livePhase = phaseFor(owner, live);
      const phase = owner.departed ? 'retired'
        : previousPhase === 'stale' || livePhase === 'stale' ? 'stale' : 'reviewed';
      if (phase !== owner.review.phase) {
        owner.review = { ...owner.review, phase };
        setReview(owner.review);
        if (phase === 'retired') stopObserving(owner);
      }
    };
    const unsubscribeStore = useEditorStore.subscribe(observe);
    const observeGesture = (event: Event) => {
      if (event.target instanceof Element
        && event.target.closest('[data-history-clear-visit]')?.getAttribute('data-history-clear-visit') === focusId) return;
      owner.focusRetired = true;
      dismissPending(owner);
    };
    globalThis.document.addEventListener('pointerdown', observeGesture, true);
    globalThis.document.addEventListener('keydown', observeGesture, true);
    owner.unsubscribe = () => {
      unsubscribeStore();
      globalThis.document.removeEventListener('pointerdown', observeGesture, true);
      globalThis.document.removeEventListener('keydown', observeGesture, true);
    };
    setReview(next);
  }, [dismissPending, focusId, retire]);

  const begin = useCallback((origin?: HTMLElement | null) => {
    const menuTrigger = globalThis.document.querySelector('[aria-expanded="true"][aria-haspopup]');
    const active = globalThis.document.activeElement;
    const opener = origin ?? (menuTrigger instanceof HTMLElement ? menuTrigger
      : active instanceof HTMLElement && active !== globalThis.document.body
        && !active.closest('[role="menu"], [role="dialog"]') ? active : null);
    capture(opener);
  }, [capture]);

  const refresh = useCallback((visit: object) => {
    const owner = ownerRef.current;
    if (!owner || owner.review.visit !== visit || owner.consumed) return;
    if (phaseFor(owner, useEditorStore.getState()) === 'retired') {
      owner.departed = true;
      owner.review = { ...owner.review, phase: 'retired' };
      setReview(owner.review);
      stopObserving(owner);
      return;
    }
    capture(owner.opener?.deref() ?? null);
  }, [capture]);

  const close = useCallback((visit: object) => {
    const owner = ownerRef.current;
    if (!owner || owner.review.visit !== visit || owner.closing) return;
    owner.consumed = true;
    owner.closing = true;
    setReview(null);
    restoreFocus(owner);
  }, [restoreFocus]);

  const confirm = useCallback((visit: object) => {
    const owner = ownerRef.current;
    if (!mountedRef.current || !owner || owner.review.visit !== visit || !owner.presented || owner.consumed) return;
    const before = useEditorStore.getState();
    const phase = phaseFor(owner, before);
    if (phase !== 'reviewed') {
      owner.departed = phase === 'retired';
      owner.review = { ...owner.review, phase };
      setReview(owner.review);
      if (phase === 'retired') stopObserving(owner);
      return;
    }
    if (owner.review.undoCount + owner.review.redoCount === 0) return;
    // Consume before native dispatch: a notification can synchronously reenter the host.
    owner.consumed = true;
    let threw = false;
    try {
      before.clearHistory();
    } catch {
      threw = true;
    }
    const after = useEditorStore.getState();
    owner.departed = departed(owner, after);
    const sameDocument = !owner.departed && after.document === owner.document.deref();
    const empty = after.history.undoStack.length === 0 && after.history.redoStack.length === 0;
    const expectedEmpty = after.history !== owner.history.deref()
      && empty && after.history.estimatedMemoryBytes === 0
      && after.history.maxDepth === before.history.maxDepth
      && after.history.maxMemoryBytes === before.history.maxMemoryBytes;
    const outcome: ClearOutcome = !sameDocument || owner.unexpectedPublication ? 'uncertain'
      : expectedEmpty ? (threw ? 'emptyUnconfirmed' : 'cleared')
        : after.history === owner.history.deref()
          && after.history.undoStack.length === owner.review.undoCount
          && after.history.redoStack.length === owner.review.redoCount ? 'unchanged' : 'uncertain';
    if (!mountedRef.current || ownerRef.current !== owner || owner.closing) return;
    owner.review = { ...owner.review, outcome };
    setReview(owner.review);
    if (outcome === 'cleared') {
      owner.closing = true;
      restoreFocus(owner);
    }
  }, [restoreFocus]);

  const admitPresentation = useCallback((visit: object) => {
    const owner = ownerRef.current;
    if (!mountedRef.current || !owner || owner.review.visit !== visit || owner.closing) return false;
    if (owner.presented) return true;
    if (owner.focusRetired || owner.consumed || departed(owner, useEditorStore.getState())) {
      dismissPending(owner);
      return false;
    }
    owner.presented = true;
    return true;
  }, [dismissPending]);

  const mayFocus = useCallback((visit: object) => {
    const owner = ownerRef.current;
    return mountedRef.current && owner?.review.visit === visit && owner.presented && !owner.focusRetired
      && !departed(owner, useEditorStore.getState());
  }, []);

  return { review, begin, refresh, close, confirm, admitPresentation, mayFocus, focusId,
    loadFailure, failLoad, dismissLoadFailure };
}
