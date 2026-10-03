import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import {
  clearRecoverySession,
  isTiledRecoverySession,
  loadRecoverySessions,
  MAX_RECOVERY_SESSION_RECORDS,
  recoveryAgeLabel,
  recoverySummary,
  type StoredSession,
} from '@/lib/platform/sessionRecovery';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { discardRecoverySessionCheckpoints } from '@/ui/canvas/recoverySessionDiscard';
import { RECOVERY_REVIEW_FAILURE, RECOVERY_REVIEW_NONE_AVAILABLE, recoveryReviewDiscardSummary } from '@/ui/canvas/recoverySessionCopy';

interface RecoveryIdentity {
  recordKey: string;
  checkpointId: string | null;
  savedAt: number;
}

export interface RecoveryReviewRow {
  key: string;
  summary: string;
  age: string;
}

export interface RecoveryRestoreReviewResult {
  retained: StoredSession[];
  notice: string | null;
}

type ReviewPhase = 'loading' | 'ready' | 'restoring' | 'discarding';
type ReviewState = { open: boolean; phase: ReviewPhase; notice: string | null; rows: RecoveryReviewRow[] };
const CLOSED_REVIEW: ReviewState = { open: false, phase: 'ready', notice: null, rows: [] };
// Eviction bounds session metadata and can make an older undeleted checkpoint eligible again.
const MAX_HANDLED_RECOVERY_CHECKPOINTS = MAX_RECOVERY_SESSION_RECORDS;

function identity(session: StoredSession): RecoveryIdentity {
  return {
    recordKey: session.tabId ?? 'current',
    checkpointId: isTiledRecoverySession(session) ? session.checkpointId ?? null : null,
    savedAt: session.savedAt,
  };
}

function sameCheckpoint(left: RecoveryIdentity, right: RecoveryIdentity): boolean {
  return left.recordKey === right.recordKey && (left.checkpointId !== null || right.checkpointId !== null
    ? left.checkpointId === right.checkpointId
    : left.savedAt === right.savedAt);
}

function tabIsOpen(recordKey: string): boolean {
  return useDocumentTabsStore.getState().tabs.some((tab) => tab.id === recordKey);
}

function rowsFor(sessions: readonly StoredSession[]): RecoveryReviewRow[] {
  const now = Date.now();
  return sessions.map((session) => {
    const checkpoint = identity(session);
    return {
      key: checkpoint.recordKey + ':' + (checkpoint.checkpointId ?? checkpoint.savedAt.toString()),
      summary: recoverySummary(session),
      age: recoveryAgeLabel(session.savedAt, now),
    };
  });
}

/** Owns recovery presentation; native restore retains its existing Canvas transaction order. */
export function useRecoveryReview(restoreSessions: (sessions: StoredSession[]) => Promise<RecoveryRestoreReviewResult>) {
  const [state, setState] = useState<ReviewState>(CLOSED_REVIEW);
  const controllerRef = useRef({
    offered: [] as StoredSession[],
    handled: new Map<string, RecoveryIdentity>(),
    lifetime: null as object | null,
    request: null as object | null,
    operation: null as object | null,
    restoreSessions,
  });
  controllerRef.current.restoreSessions = restoreSessions;

  useLayoutEffect(() => {
    controllerRef.current.lifetime = {};
    return () => {
      controllerRef.current.lifetime = null;
      controllerRef.current.request = null;
      controllerRef.current.operation = null;
      controllerRef.current.offered = [];
      controllerRef.current.handled.clear();
    };
  }, []);

  const observeHandled = useCallback((session: StoredSession) => {
    if (!controllerRef.current.lifetime) return;
    const checkpoint = identity(session);
    const handled = controllerRef.current.handled;
    handled.delete(checkpoint.recordKey);
    handled.set(checkpoint.recordKey, checkpoint);
    while (handled.size > MAX_HANDLED_RECOVERY_CHECKPOINTS) {
      const oldest = handled.keys().next().value;
      if (oldest === undefined) break;
      handled.delete(oldest);
    }
  }, []);

  const review = useCallback(async (startup = false) => {
    if (controllerRef.current.operation || !controllerRef.current.lifetime) return;
    const lifetime = controllerRef.current.lifetime;
    const request = {};
    controllerRef.current.operation = request;
    controllerRef.current.request = request;
    controllerRef.current.offered = [];
    if (!startup) setState({ open: true, phase: 'loading', notice: null, rows: [] });
    try {
      const inventory = await loadRecoverySessions();
      if (controllerRef.current.lifetime !== lifetime || controllerRef.current.request !== request) return;
      // Loader absence cannot prove deletion: failed reads and foreign-live rows both disappear.
      // Inventory reads retire suppression only for a different checkpoint at the same record key.
      for (const session of inventory) {
        const checkpoint = identity(session);
        const handled = controllerRef.current.handled.get(checkpoint.recordKey);
        if (handled && !sameCheckpoint(handled, checkpoint)) controllerRef.current.handled.delete(checkpoint.recordKey);
      }
      const eligible = inventory.filter((session) => {
        const checkpoint = identity(session);
        const handled = controllerRef.current.handled.get(checkpoint.recordKey);
        return !tabIsOpen(checkpoint.recordKey) && (!handled || !sameCheckpoint(handled, checkpoint));
      });
      if (startup && (useEditorStore.getState().document || eligible.length === 0)) return;
      controllerRef.current.offered = eligible;
      setState({
        open: true,
        phase: 'ready',
        notice: inventory.length > 0 && eligible.length === 0 ? RECOVERY_REVIEW_NONE_AVAILABLE : null,
        rows: rowsFor(eligible),
      });
    } catch {
      if (controllerRef.current.lifetime === lifetime && controllerRef.current.request === request && !startup) {
        setState({ open: true, phase: 'ready', notice: RECOVERY_REVIEW_FAILURE, rows: [] });
      }
    } finally {
      if (controllerRef.current.operation === request) controllerRef.current.operation = null;
    }
  }, []);

  useEffect(() => {
    if (!useEditorStore.getState().document) void review(true);
  }, [review]);

  const close = useCallback(() => {
    controllerRef.current.request = null;
    controllerRef.current.offered = [];
    setState(CLOSED_REVIEW);
  }, []);

  const run = useCallback(async (kind: 'restore' | 'discard') => {
    if (controllerRef.current.operation || !controllerRef.current.request || !controllerRef.current.lifetime) return;
    const lifetime = controllerRef.current.lifetime;
    const request = controllerRef.current.request;
    const operation = {};
    controllerRef.current.operation = operation;
    const sessions = controllerRef.current.offered.filter((session) => !tabIsOpen(session.tabId ?? 'current'));
    controllerRef.current.offered = [];
    setState({ open: true, phase: kind === 'restore' ? 'restoring' : 'discarding', rows: rowsFor(sessions), notice: null });
    try {
      let retained: StoredSession[];
      let notice: string | null;
      if (kind === 'restore') {
        const result = await controllerRef.current.restoreSessions(sessions);
        retained = result.retained.filter((session) => !tabIsOpen(session.tabId ?? 'current'));
        notice = result.notice;
      } else {
        const result = await discardRecoverySessionCheckpoints(sessions, (tabId) => (
          tabIsOpen(tabId) ? Promise.resolve(false) : clearRecoverySession(tabId)
        ));
        retained = result.retained.filter((session) => !tabIsOpen(session.tabId ?? 'current'));
        notice = recoveryReviewDiscardSummary(result.discarded.length, retained.length);
      }
      if (controllerRef.current.lifetime !== lifetime || controllerRef.current.request !== request) return;
      controllerRef.current.offered = retained;
      setState({ open: true, phase: 'ready', rows: rowsFor(retained), notice });
    } catch {
      if (controllerRef.current.lifetime === lifetime && controllerRef.current.request === request) {
        const retained = sessions.filter((session) => {
          const checkpoint = identity(session);
          const handled = controllerRef.current.handled.get(checkpoint.recordKey);
          return !tabIsOpen(checkpoint.recordKey) && (!handled || !sameCheckpoint(handled, checkpoint));
        });
        controllerRef.current.offered = retained;
        setState({ open: true, phase: 'ready', rows: rowsFor(retained), notice: RECOVERY_REVIEW_FAILURE });
      }
    } finally {
      if (controllerRef.current.operation === operation) controllerRef.current.operation = null;
    }
  }, []);

  return { ...state, review: () => { void review(); }, close, restore: () => { void run('restore'); }, discard: () => { void run('discard'); }, observeHandled };
}
