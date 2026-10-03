import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import {
  clearRecoverySession,
  isTiledRecoverySession,
  readRecoveryInventory,
  MAX_RECOVERY_SESSION_RECORDS,
  recoveryCheckpointWitnessFromOffer,
  recoveryAgeLabel,
  recoverySummary,
  type RecoveryInventoryReadResult,
  type StoredSession,
} from '@/lib/platform/sessionRecovery';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { discardRecoverySessionCheckpoints } from '@/ui/canvas/recoverySessionDiscard';
import { RECOVERY_REVIEW_COPY as copy, RECOVERY_REVIEW_FAILURE, RECOVERY_REVIEW_NONE_AVAILABLE, RECOVERY_SELECTED_DELETE_COPY, recoveryReviewDiscardSummary } from '@/ui/canvas/recoverySessionCopy';
import {
  canRetryRecoveryDeletion,
  deleteSelectedRecoveryCheckpoints,
  selectedRecoveryDeletionRow,
  type SelectedRecoveryDeletionReview,
} from '@/ui/canvas/selectedRecoveryDeletion';

interface RecoveryIdentity {
  recordKey: string;
  checkpointId: string | null;
  savedAt: number;
}

export interface RecoveryReviewRow {
  key: string;
  summary: string;
  age: string;
  selected: boolean;
  refreshIdentity: string | null;
}

export interface RecoveryRestoreReviewResult {
  /** Failed admitted attempts only; untouched offers remain owned by the review controller. */
  retained: StoredSession[];
  notice: string | null;
}

type ReviewPhase = 'loading' | 'ready' | 'restoring' | 'discarding' | 'deleting';
export type RecoveryReviewInventory = RecoveryInventoryReadResult['status'] | 'unread' | 'reading';
type ReviewState = { open: boolean; phase: ReviewPhase; inventory: RecoveryReviewInventory; notice: string | null; rows: RecoveryReviewRow[]; visit: object | null; deletion?: SelectedRecoveryDeletionReview };
const CLOSED_REVIEW: ReviewState = { open: false, phase: 'ready', inventory: 'unread', notice: null, rows: [], visit: null };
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

function checkpointKey(session: StoredSession): string {
  const checkpoint = identity(session);
  return JSON.stringify([checkpoint.recordKey, checkpoint.checkpointId, checkpoint.checkpointId === null ? checkpoint.savedAt : null]);
}

function refreshIdentity(session: StoredSession): string | null {
  const witness = recoveryCheckpointWitnessFromOffer(session);
  return witness ? JSON.stringify([witness.tabId, witness.tileDocumentId, witness.checkpointId, session.savedAt]) : null;
}

function rowsFor(sessions: readonly StoredSession[], selected: ReadonlySet<string> = new Set<string>(), inventory: readonly StoredSession[] = sessions): RecoveryReviewRow[] {
  const now = Date.now();
  const identityCounts = new Map<string, number>();
  for (const session of inventory) {
    const key = refreshIdentity(session);
    if (key !== null) identityCounts.set(key, (identityCounts.get(key) ?? 0) + 1);
  }
  return sessions.map((session) => {
    const key = checkpointKey(session);
    const modernIdentity = refreshIdentity(session);
    return {
      key,
      summary: recoverySummary(session),
      age: recoveryAgeLabel(session.savedAt, now),
      selected: selected.has(key),
      refreshIdentity: modernIdentity !== null && identityCounts.get(modernIdentity) === 1 ? modernIdentity : null,
    };
  });
}

/** Owns recovery presentation; native restore retains its existing Canvas transaction order. */
export function useRecoveryReview(restoreSessions: (sessions: StoredSession[]) => Promise<RecoveryRestoreReviewResult>) {
  const [state, setState] = useState<ReviewState>(CLOSED_REVIEW);
  const controllerRef = useRef({
    // Pending unchosen payloads live only here so Close can release them before native work finishes.
    offered: [] as StoredSession[],
    selected: new Set<string>(),
    handled: new Map<string, RecoveryIdentity>(),
    lifetime: null as object | null,
    request: null as object | null,
    operation: null as object | null,
    deletion: null as SelectedRecoveryDeletionReview | null,
    inventory: 'unread' as RecoveryReviewInventory,
    restoreSessions,
  });
  controllerRef.current.restoreSessions = restoreSessions;

  useLayoutEffect(() => {
    const controller = controllerRef.current;
    controller.lifetime = {};
    return () => {
      controller.lifetime = null;
      controller.request = null;
      controller.operation = null;
      controller.deletion = null;
      controller.inventory = 'unread';
      controller.offered = [];
      controller.selected.clear();
      controller.handled.clear();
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

  const review = useCallback(async (startup = false, previous?: { visit: object | null; rows: RecoveryReviewRow[]; inventory: RecoveryReviewInventory }) => {
    if (controllerRef.current.operation || controllerRef.current.deletion || !controllerRef.current.lifetime
      || (previous && (!previous.visit || controllerRef.current.request !== previous.visit))) return;
    if (previous && controllerRef.current.inventory === 'read'
      && (previous.rows.length !== controllerRef.current.offered.length
        || previous.rows.some((row, index) => row.key !== checkpointKey(controllerRef.current.offered[index]!)
          || row.selected !== controllerRef.current.selected.has(row.key)))) return;
    const lifetime = controllerRef.current.lifetime;
    const request = {};
    controllerRef.current.operation = request;
    controllerRef.current.request = request;
    controllerRef.current.offered = [];
    controllerRef.current.selected.clear();
    controllerRef.current.deletion = null;
    controllerRef.current.inventory = 'reading';
    const previousRows = previous?.rows ?? [];
    if (!startup) setState({ open: true, phase: 'loading', inventory: previous?.inventory ?? 'reading', notice: null, rows: previousRows, visit: request });
    try {
      let result: RecoveryInventoryReadResult;
      try {
        result = await readRecoveryInventory();
      } catch {
        result = { status: 'unconfirmed' };
      }
      if (controllerRef.current.lifetime !== lifetime || controllerRef.current.request !== request) return;
      if (startup && useEditorStore.getState().document) return;
      controllerRef.current.inventory = result.status;
      if (result.status !== 'read') {
        setState({ open: true, phase: 'ready', inventory: result.status,
          notice: result.status === 'unavailable' ? copy.inventoryUnavailable : copy.inventoryUnconfirmed,
          rows: previousRows, visit: request });
        return;
      }
      const inventory = result.sessions;
      // Missing rows may be foreign-live, so absence cannot prove deletion. Successful
      // reads retire suppression only for a different checkpoint at the same record key.
      for (const session of inventory) {
        const checkpoint = identity(session);
        const handled = controllerRef.current.handled.get(checkpoint.recordKey);
        if (handled && !sameCheckpoint(handled, checkpoint)) controllerRef.current.handled.delete(checkpoint.recordKey);
      }
      const seen = new Set<string>();
      const eligible = inventory.filter((session) => {
        const checkpoint = identity(session);
        const handled = controllerRef.current.handled.get(checkpoint.recordKey);
        const key = checkpointKey(session);
        if (seen.has(key) || tabIsOpen(checkpoint.recordKey) || (handled && sameCheckpoint(handled, checkpoint))) return false;
        seen.add(key);
        return true;
      });
      if (startup && eligible.length === 0) return;
      controllerRef.current.offered = eligible;
      const chosenIdentities = new Set(previousRows.flatMap((row) => row.selected && row.refreshIdentity !== null ? [row.refreshIdentity] : []));
      const rows = rowsFor(eligible, new Set<string>(), inventory);
      for (const row of rows) {
        row.selected = row.refreshIdentity !== null && chosenIdentities.has(row.refreshIdentity);
        if (row.selected) controllerRef.current.selected.add(row.key);
      }
      setState({
        open: true,
        phase: 'ready',
        inventory: 'read',
        notice: inventory.length > 0 && eligible.length === 0 ? RECOVERY_REVIEW_NONE_AVAILABLE : copy.inventoryRead,
        rows,
        visit: request,
      });
    } catch {
      if (controllerRef.current.lifetime === lifetime && controllerRef.current.request === request
        && (!startup || !useEditorStore.getState().document)) {
        controllerRef.current.offered = [];
        controllerRef.current.selected.clear();
        controllerRef.current.inventory = 'unconfirmed';
        setState({ open: true, phase: 'ready', inventory: 'unconfirmed',
          notice: copy.inventoryUnconfirmed, rows: previousRows, visit: request });
      }
    } finally {
      if (controllerRef.current.operation === request) controllerRef.current.operation = null;
    }
  }, []);

  useEffect(() => {
    if (!useEditorStore.getState().document) void review(true);
  }, [review]);

  const close = useCallback(() => {
    // Inventory reads may settle after Close; native mutations keep their operation fence.
    if (controllerRef.current.operation === controllerRef.current.request) controllerRef.current.operation = null;
    controllerRef.current.request = null;
    controllerRef.current.offered = [];
    controllerRef.current.selected.clear();
    controllerRef.current.deletion = null;
    controllerRef.current.inventory = 'unread';
    setState(CLOSED_REVIEW);
  }, []);

  const select = useCallback((keys: readonly string[], visit: object | null) => {
    if (controllerRef.current.operation || controllerRef.current.deletion || controllerRef.current.inventory !== 'read' || !controllerRef.current.lifetime || !visit || controllerRef.current.request !== visit) return;
    const requested = new Set(keys);
    controllerRef.current.selected = new Set(controllerRef.current.offered.flatMap((session) => {
      const key = checkpointKey(session);
      return requested.has(key) ? [key] : [];
    }));
    setState((current) => current.visit === visit ? {
      ...current,
      rows: rowsFor(controllerRef.current.offered, controllerRef.current.selected),
    } : current);
  }, []);

  const eligible = useCallback((session: StoredSession) => {
    const checkpoint = identity(session);
    const handled = controllerRef.current.handled.get(checkpoint.recordKey);
    return !tabIsOpen(checkpoint.recordKey) && (!handled || !sameCheckpoint(handled, checkpoint));
  }, []);

  const reviewDeletion = useCallback((visit: object | null) => {
    const controller = controllerRef.current;
    if (controller.operation || controller.deletion || controller.inventory !== 'read' || !controller.lifetime || !visit || controller.request !== visit) return;
    const rows = rowsFor(controller.offered).flatMap((row, index) => controller.selected.has(row.key)
      ? [selectedRecoveryDeletionRow(controller.offered[index]!, row)] : []);
    if (rows.length === 0) return;
    const deletion = { identity: {}, rows };
    controller.deletion = deletion;
    setState((current) => current.visit === visit ? { ...current, deletion, notice: null } : current);
  }, []);

  const leaveDeletion = useCallback((visit: object | null, deletionId: object | undefined) => {
    const controller = controllerRef.current;
    if (controller.operation || !controller.lifetime || !visit || controller.request !== visit
      || !deletionId || controller.deletion?.identity !== deletionId) return;
    const attempted = controller.deletion.rows.some((row) => row.outcome !== 'ready' && row.outcome !== 'unsupported');
    controller.deletion = null;
    setState((current) => current.visit === visit ? {
      ...current, deletion: undefined, notice: attempted ? RECOVERY_SELECTED_DELETE_COPY.inventoryNotice : null,
    } : current);
  }, []);

  const confirmDeletion = useCallback(async (visit: object | null, deletionId: object | undefined) => {
    const controller = controllerRef.current;
    const deletion = controller.deletion;
    if (controller.operation || !controller.lifetime || !visit || controller.request !== visit
      || !deletionId || deletion?.identity !== deletionId || !deletion.rows.some(canRetryRecoveryDeletion)) return;
    const lifetime = controller.lifetime;
    const operation = {};
    controller.operation = operation;
    setState((current) => current.visit === visit ? { ...current, phase: 'deleting', notice: null } : current);
    try {
      const rows = await deleteSelectedRecoveryCheckpoints(deletion.rows);
      if (controller.lifetime !== lifetime || controller.request !== visit || controller.deletion?.identity !== deletionId) return;
      const cleared = new Set(rows.filter((row) => row.outcome === 'cleared').map((row) => row.key));
      controller.offered = controller.offered.filter((session) => !cleared.has(checkpointKey(session)));
      for (const key of cleared) controller.selected.delete(key);
      controller.deletion = { identity: deletionId, rows };
      setState({ open: true, phase: 'ready', inventory: 'read', visit, deletion: controller.deletion,
        rows: rowsFor(controller.offered, controller.selected),
        notice: RECOVERY_SELECTED_DELETE_COPY.settled(cleared.size, rows.length) });
    } finally {
      if (controller.operation === operation) controller.operation = null;
    }
  }, []);

  const run = useCallback(async (kind: 'restore' | 'restore-selected' | 'discard', visit: object | null) => {
    if (controllerRef.current.operation || controllerRef.current.deletion || controllerRef.current.inventory !== 'read' || !visit || controllerRef.current.request !== visit || !controllerRef.current.lifetime) return;
    const lifetime = controllerRef.current.lifetime;
    const request = controllerRef.current.request;
    const operation = {};
    controllerRef.current.operation = operation;
    const reviewOrder = controllerRef.current.offered.map(checkpointKey);
    const sessions = controllerRef.current.offered.filter((session) => eligible(session)
      && (kind !== 'restore-selected' || controllerRef.current.selected.has(checkpointKey(session))));
    const attempted = new Set(sessions.map(checkpointKey));
    const selected = kind === 'restore' ? new Set(attempted) : new Set(controllerRef.current.selected);
    const pendingRows = rowsFor(controllerRef.current.offered.filter(eligible), selected);
    controllerRef.current.offered = controllerRef.current.offered.filter((session) => eligible(session) && !attempted.has(checkpointKey(session)));
    if (sessions.length === 0) {
      controllerRef.current.operation = null;
      controllerRef.current.selected = new Set(pendingRows.filter((row) => row.selected).map((row) => row.key));
      setState({ open: true, phase: 'ready', inventory: 'read', rows: pendingRows, notice: null, visit: request });
      return;
    }
    setState({ open: true, phase: kind === 'discard' ? 'discarding' : 'restoring', inventory: 'read', rows: pendingRows, notice: null, visit: request });
    const publishRetained = (failures: readonly StoredSession[], notice: string | null) => {
      if (controllerRef.current.lifetime !== lifetime || controllerRef.current.request !== request) return;
      const remaining = new Map<string, StoredSession>();
      for (const session of controllerRef.current.offered) {
        if (eligible(session)) remaining.set(checkpointKey(session), session);
      }
      for (const session of failures) {
        const key = checkpointKey(session);
        if (attempted.has(key) && eligible(session) && !remaining.has(key)) remaining.set(key, session);
      }
      const retained = reviewOrder.flatMap((key) => {
        const session = remaining.get(key);
        remaining.delete(key);
        return session ? [session] : [];
      });
      controllerRef.current.offered = retained;
      controllerRef.current.selected = new Set(retained.map(checkpointKey).filter((key) => selected.has(key)));
      setState({ open: true, phase: 'ready', inventory: 'read', rows: rowsFor(retained, controllerRef.current.selected), notice, visit: request });
    };
    try {
      let retained: StoredSession[];
      let notice: string | null;
      if (kind !== 'discard') {
        const result = await controllerRef.current.restoreSessions(sessions);
        retained = result.retained;
        notice = result.notice;
      } else {
        const result = await discardRecoverySessionCheckpoints(sessions, (tabId) => (
          tabIsOpen(tabId) ? Promise.resolve(false) : clearRecoverySession(tabId)
        ));
        retained = result.retained.filter((session) => !tabIsOpen(session.tabId ?? 'current'));
        notice = recoveryReviewDiscardSummary(result.discarded.length, retained.length);
      }
      publishRetained(retained, notice);
    } catch {
      publishRetained(sessions, RECOVERY_REVIEW_FAILURE);
    } finally {
      if (controllerRef.current.operation === operation) controllerRef.current.operation = null;
    }
  }, [eligible]);

  return {
    ...state,
    review: () => { void review(); },
    refresh: () => { void review(false, { visit: state.visit, rows: state.rows, inventory: state.inventory }); },
    close,
    select: (keys: readonly string[]) => select(keys, state.visit),
    restoreSelected: () => { void run('restore-selected', state.visit); },
    restore: () => { void run('restore', state.visit); },
    discard: () => { void run('discard', state.visit); },
    reviewDeletion: () => reviewDeletion(state.visit),
    leaveDeletion: () => leaveDeletion(state.visit, state.deletion?.identity),
    confirmDeletion: () => { void confirmDeletion(state.visit, state.deletion?.identity); },
    observeHandled,
  };
}
