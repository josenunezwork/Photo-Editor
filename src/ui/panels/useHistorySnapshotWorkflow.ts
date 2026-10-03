import { useLayoutEffect, useRef, useState } from 'react';

import { EFFECT_DRAFT_COPY } from '@/lib/effect/effectDraftCopy';
import { HISTORY_BASELINE_LABEL } from '@/lib/history/historyBaselineCopy';
import { resolveHistoryBookmark, type HistoryBookmark } from '@/lib/history/historyBookmarks';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { currentHistoryIndex, type HistoryState } from '@/state/history';

import { HISTORY_SNAPSHOT_JUMP_REFUSED_NOTICE, HISTORY_SNAPSHOT_JUMP_UNCONFIRMED_NOTICE } from './historyPanelCopy';

export interface HistorySnapshotReview {
  readonly visit: object;
  readonly documentId: string;
  readonly replacementEpoch: number;
  readonly index: number;
  readonly label: string;
  readonly phase: 'reviewed' | 'stale' | 'retired';
}

interface CreationWitness {
  review: HistorySnapshotReview;
  document: WeakRef<Document>;
  history: WeakRef<HistoryState>;
}

type LiveState = ReturnType<typeof useEditorStore.getState>;

function reviewPhase(witness: CreationWitness, state: LiveState): HistorySnapshotReview['phase'] {
  const review = witness.review;
  if (review.phase === 'retired' || state.document?.id !== review.documentId
    || state.documentReplacementEpoch !== review.replacementEpoch) return 'retired';
  if (review.phase === 'stale' || state.document !== witness.document.deref()
    || state.history !== witness.history.deref()
    || currentHistoryIndex(state.history) !== review.index) return 'stale';
  return 'reviewed';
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

  const capture = (visit: object): HistorySnapshotReview | null => {
    const state = useEditorStore.getState();
    if (!mountedRef.current || !state.document) return null;
    const index = currentHistoryIndex(state.history);
    const label = (state.history.undoStack[index]?.label ?? HISTORY_BASELINE_LABEL)
      .replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
    const next: HistorySnapshotReview = {
      visit, documentId: state.document.id, replacementEpoch: state.documentReplacementEpoch,
      index, label, phase: 'reviewed',
    };
    witnessRef.current = { review: next, document: new WeakRef(state.document), history: new WeakRef(state.history) };
    setReview(next);
    return next;
  };

  const begin = () => capture({});
  const refresh = (visit: object) => {
    const witness = witnessRef.current;
    if (!witness || witness.review.visit !== visit
      || reviewPhase(witness, useEditorStore.getState()) === 'retired') return null;
    return capture({});
  };
  const read = (visit: object): HistoryState | null => {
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
    return state.history;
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

  const jump = (bookmark: HistoryBookmark, documentId: string | null):
    | { status: 'missing'; history: HistoryState }
    | { status: 'refused' | 'unconfirmed'; notice: string }
    | { status: 'confirmed'; name: string } => {
    const before = useEditorStore.getState();
    if (!mountedRef.current || !before.document || before.document.id !== documentId) {
      return { status: 'refused', notice: HISTORY_SNAPSHOT_JUMP_REFUSED_NOTICE };
    }
    const resolved = resolveHistoryBookmark(bookmark, before.history);
    if (!resolved) return { status: 'missing', history: before.history };
    if (before.effectDraft) return { status: 'refused', notice: EFFECT_DRAFT_COPY.blocked };
    try {
      before.jumpToHistory(resolved.entryIndex);
    } catch {
      return { status: 'unconfirmed', notice: HISTORY_SNAPSHOT_JUMP_UNCONFIRMED_NOTICE };
    }
    const after = useEditorStore.getState();
    const final = resolveHistoryBookmark(resolved, after.history);
    if (!mountedRef.current || after.document?.id !== documentId
      || after.documentReplacementEpoch !== before.documentReplacementEpoch
      || !final || final.entryIndex !== currentHistoryIndex(after.history)) {
      return { status: 'refused', notice: HISTORY_SNAPSHOT_JUMP_REFUSED_NOTICE };
    }
    return { status: 'confirmed', name: final.name };
  };

  return { review, begin, refresh, read, consume, close, jump };
}
