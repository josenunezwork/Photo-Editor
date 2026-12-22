import { useLayoutEffect, useRef, useState } from 'react';

import { EFFECT_DRAFT_COPY } from '@/lib/effect/effectDraftCopy';
import { HISTORY_BASELINE_LABEL } from '@/lib/history/historyBaselineCopy';
import {
  captureHistoryBookmarkTarget,
  resolveHistoryBookmark,
  resolveHistoryBookmarkTarget,
  type HistoryBookmark,
  type HistoryBookmarkCreationTarget,
} from '@/lib/history/historyBookmarks';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { currentHistoryIndex, type HistoryState } from '@/state/history';

import {
  HISTORY_JUMP_WOULD_CLEAR_REDO,
  HISTORY_SNAPSHOT_JUMP_REFUSED_NOTICE,
  HISTORY_SNAPSHOT_JUMP_UNCONFIRMED_NOTICE,
  historySnapshotStateChoice,
} from './historyPanelCopy';
import { draftHeldBackJump } from './useHistoryTimelineReturn';

interface HistorySnapshotStateOption {
  readonly value: string;
  readonly label: string;
}

export interface HistorySnapshotReview {
  readonly visit: object;
  readonly documentId: string;
  readonly replacementEpoch: number;
  readonly index: number;
  readonly label: string;
  readonly value: string;
  readonly options: HistorySnapshotStateOption[];
  readonly phase: 'reviewed' | 'stale' | 'missing' | 'retired';
}

interface CreationWitness {
  review: HistorySnapshotReview;
  document: WeakRef<Document>;
  history: WeakRef<HistoryState>;
  target: HistoryBookmarkCreationTarget | null;
}

type LiveState = ReturnType<typeof useEditorStore.getState>;

function reviewPhase(witness: CreationWitness, state: LiveState): HistorySnapshotReview['phase'] {
  const review = witness.review;
  if (review.phase === 'retired' || state.document?.id !== review.documentId
    || state.documentReplacementEpoch !== review.replacementEpoch) return 'retired';
  if (review.phase === 'stale' || state.document !== witness.document.deref()
    || state.history !== witness.history.deref()) return 'stale';
  return witness.target ? 'reviewed' : 'missing';
}

function stateLabel(history: HistoryState, index: number): string {
  const command = index < history.undoStack.length ? history.undoStack[index]
    : history.redoStack[history.redoStack.length - 1 - (index - history.undoStack.length)];
  return (command?.label ?? HISTORY_BASELINE_LABEL)
    .replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
}

function stateOptions(history: HistoryState): HistorySnapshotStateOption[] {
  const options: HistorySnapshotStateOption[] = [];
  const currentIndex = currentHistoryIndex(history);
  const count = history.undoStack.length + history.redoStack.length;
  for (let index = -1; index < count; index += 1) {
    options.push({ value: index.toString(), label: historySnapshotStateChoice(index, stateLabel(history, index), currentIndex) });
  }
  return options;
}

/** Weak witnesses keep an open name review from retaining retired History resources. */
export function useHistorySnapshotWorkflow() {
  const witnessRef = useRef<CreationWitness | null>(null);
  const mountedRef = useRef(false);
  const [review, setReview] = useState<HistorySnapshotReview | null>(null);

  useLayoutEffect(() => {
    mountedRef.current = true;
    const unsubscribe = useEditorStore.subscribe((state) => {
      const witness = witnessRef.current;
      if (!witness) return;
      const phase = reviewPhase(witness, state);
      // An initially empty baseline adopts its first command, as bookmark reconciliation does.
      // Keeping that weak guard while stale prevents a later clear/trim from aliasing the baseline.
      if (phase !== 'retired' && witness.target && !witness.target.command
        && !witness.target.baselineFirstCommand) {
        const first = state.history.undoStack[0] ?? state.history.redoStack[state.history.redoStack.length - 1];
        if (first) {
          witness.target = { ...witness.target, baselineFirstCommand: new WeakRef(first) };
        }
      }
      if (phase === witness.review.phase) return;
      witness.review = { ...witness.review, phase };
      setReview(witness.review);
    });
    const witnessRefForCleanup = witnessRef;
    return () => {
      mountedRef.current = false;
      witnessRefForCleanup.current = null;
      unsubscribe();
    };
  }, []);

  const capture = (visit: object, index: number | null): HistorySnapshotReview | null => {
    const state = useEditorStore.getState();
    if (!mountedRef.current || !state.document) return null;
    const target = index === null ? null : captureHistoryBookmarkTarget(state.history, index);
    if (index !== null && !target) return null;
    const next: HistorySnapshotReview = {
      visit, documentId: state.document.id, replacementEpoch: state.documentReplacementEpoch,
      index: index ?? -1, label: index === null ? '' : stateLabel(state.history, index),
      value: index === null ? '' : index.toString(), options: stateOptions(state.history),
      phase: target ? 'reviewed' : 'missing',
    };
    witnessRef.current = {
      review: next, document: new WeakRef(state.document), history: new WeakRef(state.history), target,
    };
    setReview(next);
    return next;
  };

  // The panel renders from document id, epoch and History only; a layer switch rewraps the
  // document without changing any of them, so it must not refuse New bookmark.
  const begin = (history: HistoryState, documentId: string | null, replacementEpoch: number) => {
    const state = useEditorStore.getState();
    if (state.history !== history || documentId === null || state.document?.id !== documentId
      || state.documentReplacementEpoch !== replacementEpoch) return null;
    return capture({}, currentHistoryIndex(history));
  };
  const refresh = (visit: object) => {
    const witness = witnessRef.current;
    if (!witness || witness.review.visit !== visit
      || reviewPhase(witness, useEditorStore.getState()) === 'retired') return null;
    const state = useEditorStore.getState();
    const index = witness.target ? resolveHistoryBookmarkTarget(witness.target, state.history) : null;
    return capture({}, index);
  };
  const choose = (visit: object, value: string): HistorySnapshotReview | null => {
    const witness = witnessRef.current;
    if (!mountedRef.current || !witness || witness.review.visit !== visit) return null;
    const state = useEditorStore.getState();
    const phase = reviewPhase(witness, state);
    if ((phase !== 'reviewed' && phase !== 'missing')
      || !witness.review.options.some((option) => option.value === value)) return null;
    const index = Number(value);
    const target = captureHistoryBookmarkTarget(state.history, index);
    if (!target) return null;
    witness.target = target;
    witness.review = { ...witness.review, index, label: stateLabel(state.history, index), value, phase: 'reviewed' };
    setReview(witness.review);
    return witness.review;
  };
  const read = (visit: object): { history: HistoryState; target: HistoryBookmarkCreationTarget } | null => {
    const witness = witnessRef.current;
    if (!mountedRef.current || !witness || witness.review.visit !== visit) return null;
    const state = useEditorStore.getState();
    const phase = reviewPhase(witness, state);
    if (phase !== 'reviewed') {
      if (phase !== witness.review.phase) {
        witness.review = { ...witness.review, phase };
        setReview(witness.review);
      }
      return null;
    }
    if (!witness.target || resolveHistoryBookmarkTarget(witness.target, state.history) !== witness.review.index) {
      witness.review = { ...witness.review, phase: 'stale' };
      setReview(witness.review);
      return null;
    }
    return { history: state.history, target: witness.target };
  };
  const close = (visit?: object) => {
    if (visit && witnessRef.current?.review.visit !== visit) return;
    witnessRef.current = null;
    setReview(null);
  };
  const consume = (visit: object): boolean => {
    if (!read(visit)) return false;
    close(visit);
    return true;
  };

  type JumpSettled =
    | { status: 'refused' | 'unconfirmed'; notice: string }
    | { status: 'confirmed'; name: string };
  /**
   * `whenLoaded` receives the outcome of a jump that had to read steps back from disk first; that
   * call returns 'loading' and has not moved History yet. Without it such a jump is judged at once.
   */
  type JumpNow = { status: 'missing'; history: HistoryState } | JumpSettled;
  function jump(bookmark: HistoryBookmark, documentId: string | null): JumpNow;
  function jump(bookmark: HistoryBookmark, documentId: string | null, whenLoaded: ((outcome: JumpSettled) => void) | undefined):
    JumpNow | { status: 'loading' };
  function jump(bookmark: HistoryBookmark, documentId: string | null, whenLoaded?: (outcome: JumpSettled) => void):
    JumpNow | { status: 'loading' } {
    const before = useEditorStore.getState();
    if (!mountedRef.current || !before.document || before.document.id !== documentId) {
      return { status: 'refused', notice: HISTORY_SNAPSHOT_JUMP_REFUSED_NOTICE };
    }
    const resolved = resolveHistoryBookmark(bookmark, before.history);
    if (!resolved) return { status: 'missing', history: before.history };
    if (before.effectDraft) return { status: 'refused', notice: EFFECT_DRAFT_COPY.blocked };
    const settle = (): JumpSettled => {
      const after = useEditorStore.getState();
      const final = resolveHistoryBookmark(resolved, after.history);
      if (!mountedRef.current || after.document?.id !== documentId
        || after.documentReplacementEpoch !== before.documentReplacementEpoch
        || !final || final.entryIndex !== currentHistoryIndex(after.history)) {
        return { status: 'refused', notice: final && draftHeldBackJump(after, final.entryIndex)
          ? HISTORY_JUMP_WOULD_CLEAR_REDO : HISTORY_SNAPSHOT_JUMP_REFUSED_NOTICE };
      }
      return { status: 'confirmed', name: final.name };
    };
    try {
      const outcome = whenLoaded
        ? before.jumpToHistory(resolved.entryIndex, () => whenLoaded(settle()))
        : before.jumpToHistory(resolved.entryIndex);
      if (outcome === 'loading' && whenLoaded) return { status: 'loading' };
    } catch {
      return { status: 'unconfirmed', notice: HISTORY_SNAPSHOT_JUMP_UNCONFIRMED_NOTICE };
    }
    return settle();
  }

  return { review, begin, refresh, choose, read, consume, close, jump };
}
