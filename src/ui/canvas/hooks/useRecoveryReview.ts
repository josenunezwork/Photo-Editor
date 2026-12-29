import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { MAX_DOCUMENT_TABS } from '@/lib/document/documentTabs';
import {
  isTiledRecoverySession,
  onRecoveryInventoryChange,
  readRecoveryInventory,
  recoveryCheckpointWitnessFromOffer,
  recoveryAgeLabel,
  recoverySummary,
  type RecoveryInventoryReadResult,
  type StoredSession,
} from '@/lib/platform/lazySessionRecovery';
import { forgetRecoveryDeparture, readRecoveryDeparture } from '@/lib/platform/recoveryDeparture';
import type { UnreadableRecoveryCopy } from '@/lib/platform/recoveryUnknownContent';
import { countNoun } from '@/lib/shell/copyFormat';
import { recoveryCopyNewerThanSave, resolveRecoveryCopiesNewerThanSave, watchRecoveryCopiesNewerThanSave } from '@/ui/canvas/recoverySessionNewer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { RECOVERY_REVIEW_COPY as copy, RECOVERY_REVIEW_FAILURE, RECOVERY_REVIEW_NONE_AVAILABLE, RECOVERY_SELECTED_DELETE_COPY, RECOVERY_RESTORE_BATCH_COPY, RECOVERY_STARTUP_NOTICE_COPY as noticeCopy, recoveryRestoreBatchSummary } from '@/ui/canvas/recoverySessionCopy';
import type { ToastAction, ToastTone } from '@/ui/canvas/CanvasActionsContext';
import type { RecoveryRestoreBatchControls, RecoveryRestoreBatchReview, RecoveryRestoreStatus } from '@/ui/canvas/recoveryRestoreBatch';
import {
  canRetryRecoveryDeletion,
  deleteSelectedRecoveryCheckpoints,
  selectedRecoveryDeletionRow,
  type SelectedRecoveryDeletionReview,
} from '@/ui/canvas/selectedRecoveryDeletion';
import { exactTimeTitle } from '@/lib/shell/timeFormat';

interface RecoveryIdentity {
  recordKey: string;
  checkpointId: string | null;
  savedAt: number;
}

export interface RecoveryReviewRow {
  key: string;
  summary: string;
  age: string;
  /** The exact save time, for the tooltip behind `age`. */
  savedAt?: string;
  mayMissLatestEdits: boolean;
  /** Written after its document was last saved, so it holds unsaved work. */
  newerThanSave: boolean;
  /** The work as it looked, when the copy kept a picture. */
  picture?: string;
  /** What of this copy cannot be brought back here, and what to do about it. */
  limit?: string;
  /** Nothing of it can be brought back here: it waits for a newer version or for the person's Delete. */
  cannotRestore?: true;
  selected: boolean;
  refreshIdentity: string | null;
}

export interface RecoveryRestoreReviewResult {
  /** Failed admitted attempts only; untouched offers remain owned by the review controller. */
  retained: StoredSession[];
  /** Admitted choices whose native transaction never started. */
  unattempted: StoredSession[];
  notice: string | null;
}

type ReviewPhase = 'loading' | 'ready' | 'restoring' | 'deleting';
export type RecoveryReviewInventory = RecoveryInventoryReadResult['status'] | 'unread' | 'reading';
type ReviewState = { open: boolean; phase: ReviewPhase; inventory: RecoveryReviewInventory; notice: string | null; rows: RecoveryReviewRow[]; visit: object | null; deletion?: SelectedRecoveryDeletionReview; restoreBatch?: RecoveryRestoreBatchReview };
const CLOSED_REVIEW: ReviewState = { open: false, phase: 'ready', inventory: 'unread', notice: null, rows: [], visit: null };
/**
 * What the startup read found, told without blocking. `read` holds the visit whose offered payloads
 * back a direct restore; `single` names the one checkpoint when exactly one was offered.
 */
type StartupNotice =
  /** `count` is how many copies were offered. `lost` is said beside what can be restored, never in its place; with nothing to restore it is the `message`. */
  | { kind: 'read'; visit: object; count: number; single: { name: string } | null; message: string; lost: string | null; missing: string[] }
  | { kind: 'unavailable' | 'unconfirmed'; visit: object };

function startupMessage(notice: StartupNotice): string {
  return notice.kind === 'read' ? notice.message : noticeCopy[notice.kind];
}

function startupActionLabel(notice: StartupNotice): string {
  if (notice.kind !== 'read' || notice.count === 0) return noticeCopy.review;
  return notice.count === 1 ? noticeCopy.restore : noticeCopy.restoreAll;
}

/** The presented startup notice offers Restore (All) with Review beside it, or Review alone when nothing can be restored, and Dismiss. */
export interface RecoveryStartupNoticeView {
  kind: StartupNotice['kind'];
  message: string;
  /** What no copy was found for, when `message` offers other work. */
  lost?: string;
  actionLabel: string;
  busy: boolean;
  onRestore: () => void;
  onReview?: () => void;
  onDismiss: () => void;
}

/** Tells the editor (no Hub on screen) through its existing toast and notification history. */
export type RecoveryStartupAnnounce = (message: string, tone: ToastTone, action: ToastAction) => void;

// Eviction bounds session metadata and can make an older undeleted checkpoint eligible again.
const MAX_HANDLED_RECOVERY_CHECKPOINTS = MAX_DOCUMENT_TABS;

/** A copy the review lists. One that cannot be read is listed too: it takes room, and only the person may delete it. */
type ListedCopy = StoredSession | UnreadableRecoveryCopy;

const isUnreadable = (copy: ListedCopy): copy is UnreadableRecoveryCopy => 'reason' in copy;

function canRestore(copy: ListedCopy): copy is StoredSession {
  return !isUnreadable(copy) && !(isTiledRecoverySession(copy) && copy.needsNewerVersion);
}

const NEEDS_NEWER_VERSION = 'A newer version of the app saved it. Update or reload the app, then restore it.';
const UNREADABLE_COPY = {
  newer: NEEDS_NEWER_VERSION,
  empty: 'It is empty, so there is nothing to bring back. You can delete it.',
  unknown: 'It cannot be read. A newer version of the app may still open it.',
} as const satisfies Record<UnreadableRecoveryCopy['reason'], string>;

function limitOf(copy: ListedCopy): string | null {
  if (isUnreadable(copy)) return UNREADABLE_COPY[copy.reason];
  if (!isTiledRecoverySession(copy)) return null;
  if (copy.needsNewerVersion) return NEEDS_NEWER_VERSION;
  return copy.layersLeftOut ? `${countNoun(copy.layersLeftOut, 'layer')} cannot be shown in this version. Restore brings back the rest and keeps this copy for a newer version.` : null;
}

/** Said at the start about the copies that Restore leaves out. */
function heldNote(held: readonly ListedCopy[]): string | null {
  if (held.length === 0) return null;
  return held.length === 1 ? `${held[0]!.name.trim() ? `The recovery copy of “${held[0]!.name.trim()}”` : 'One recovery copy'} cannot be restored here. ${limitOf(held[0]!)!}`
    : `${countNoun(held.length, 'recovery copy', 'recovery copies')} cannot be restored here. The review says why.`;
}

function identity(session: ListedCopy): RecoveryIdentity {
  if (isUnreadable(session)) return { recordKey: session.witness.tabId, checkpointId: session.witness.checkpointId, savedAt: session.savedAt };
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

function checkpointKey(session: ListedCopy): string {
  const checkpoint = identity(session);
  return JSON.stringify([checkpoint.recordKey, checkpoint.checkpointId, checkpoint.checkpointId === null ? checkpoint.savedAt : null]);
}

function refreshIdentity(session: ListedCopy): string | null {
  const witness = isUnreadable(session) ? session.witness : recoveryCheckpointWitnessFromOffer(session);
  return witness ? JSON.stringify([witness.tabId, witness.tileDocumentId, witness.checkpointId, session.savedAt]) : null;
}

function rowsFor(
  sessions: readonly ListedCopy[],
  selected: ReadonlySet<string> = new Set<string>(),
  inventory: readonly ListedCopy[] = sessions,
  departure = readRecoveryDeparture(),
): RecoveryReviewRow[] {
  const now = Date.now();
  const identityCounts = new Map<string, number>();
  for (const session of inventory) {
    const key = refreshIdentity(session);
    if (key !== null) identityCounts.set(key, (identityCounts.get(key) ?? 0) + 1);
  }
  return sessions.map((session) => {
    const key = checkpointKey(session);
    const modernIdentity = refreshIdentity(session);
    const checkpoint = identity(session);
    const expectedCheckpoints = departure.get(checkpoint.recordKey);
    const limit = limitOf(session);
    return {
      key,
      summary: isUnreadable(session) ? session.name.trim() || 'Copy without a name' : recoverySummary(session),
      age: recoveryAgeLabel(session.savedAt, now),
      savedAt: exactTimeTitle(session.savedAt),
      mayMissLatestEdits: canRestore(session) && expectedCheckpoints !== undefined
        && (checkpoint.checkpointId === null || !expectedCheckpoints.includes(checkpoint.checkpointId)),
      newerThanSave: !isUnreadable(session) && recoveryCopyNewerThanSave(session),
      ...(!isUnreadable(session) && isTiledRecoverySession(session) && session.picture ? { picture: session.picture } : {}),
      ...(limit ? { limit } : {}),
      ...(canRestore(session) ? {} : { cannotRestore: true as const }),
      selected: selected.has(key),
      refreshIdentity: modernIdentity !== null && identityCounts.get(modernIdentity) === 1 ? modernIdentity : null,
    };
  });
}

/**
 * Copies are listed newest first and opened oldest first: the last one opened is the photo in front, which is then the one
 * last worked on. When they may not all find a tab, the newest go first instead, because the ones left over keep waiting.
 */
function restoreOrder(sessions: readonly StoredSession[]): StoredSession[] {
  const allFit = useDocumentTabsStore.getState().tabs.length + sessions.length <= MAX_DOCUMENT_TABS;
  return allFit ? [...sessions].sort((a, b) => a.savedAt - b.savedAt) : [...sessions];
}

/** Owns recovery presentation; native restore retains its existing Canvas transaction order. */
export function useRecoveryReview(restoreSessions: (sessions: StoredSession[], controls: RecoveryRestoreBatchControls) => Promise<RecoveryRestoreReviewResult>, announce?: RecoveryStartupAnnounce, onDeleted?: () => void) {
  const [state, setState] = useState<ReviewState>(CLOSED_REVIEW);
  const [startupNotice, setStartupNoticeState] = useState<StartupNotice | null>(null);
  const controllerRef = useRef({
    // Pending unchosen payloads live only here so Close can release them before native work finishes.
    offered: [] as ListedCopy[],
    selected: new Set<string>(),
    handled: new Map<string, RecoveryIdentity>(),
    // Copies this window has seen stored. One that is gone later was opened or deleted elsewhere: it is not lost work.
    seen: new Set<string>(),
    lifetime: null as object | null,
    request: null as object | null,
    operation: null as object | null,
    restoreBatch: null as { identity: object; stopRequested: boolean } | null,
    deletion: null as SelectedRecoveryDeletionReview | null,
    inventory: 'unread' as RecoveryReviewInventory,
    startupNotice: null as StartupNotice | null,
    // Follows the Library for the newer-than-saved line while this visit's startup notice shows.
    newerWatch: null as { visit: object; stop: () => void } | null,
    // Starts that watch for this visit's notice; a declined direct restore re-arms it with the same fences.
    followNewer: null as { visit: object; start: () => void } | null,
    noticeRestore: () => {},
    restoreSessions,
    announce,
    onDeleted,
  });
  controllerRef.current.restoreSessions = restoreSessions;
  controllerRef.current.announce = announce;
  controllerRef.current.onDeleted = onDeleted;
  // The one way the Library watch ends: replaced, notice cleared or changed visit, close(), any restore, unmount.
  // Only a direct restore that keeps the copy (and the notice) restarts it.
  const stopNewerWatch = useCallback(() => {
    controllerRef.current.newerWatch?.stop();
    controllerRef.current.newerWatch = null;
  }, []);
  const setStartupNotice = useCallback((notice: StartupNotice | null) => {
    if (notice?.visit !== controllerRef.current.newerWatch?.visit) stopNewerWatch();
    controllerRef.current.startupNotice = notice;
    setStartupNoticeState(notice);
  }, [stopNewerWatch]);
  // Startup never opens the review: it tells. With the editor on screen (no Hub), the existing
  // toast carries the same line and action into the notification history.
  const presentStartup = useCallback((notice: StartupNotice, silent = false) => {
    setStartupNotice(notice);
    const announceStartup = controllerRef.current.announce;
    if (!announceStartup || silent || useEditorStore.getState().hubOpen) return;
    announceStartup(startupMessage(notice) + (notice.kind === 'read' && notice.lost ? ' ' + notice.lost : ''), notice.kind === 'unconfirmed' ? 'error' : 'info',
      { label: startupActionLabel(notice), run: () => controllerRef.current.noticeRestore() });
  }, [setStartupNotice]);

  useLayoutEffect(() => {
    const controller = controllerRef.current;
    controller.lifetime = {};
    return () => {
      controller.lifetime = null;
      controller.request = null;
      controller.operation = null;
      controller.restoreBatch = null;
      controller.deletion = null;
      controller.inventory = 'unread';
      controller.startupNotice = null;
      controller.followNewer = null;
      stopNewerWatch();
      controller.offered = [];
      controller.selected.clear();
      controller.handled.clear();
    };
  }, [stopNewerWatch]);

  const observeHandled = useCallback((session: StoredSession) => {
    if (!controllerRef.current.lifetime) return;
    const checkpoint = identity(session);
    forgetRecoveryDeparture([checkpoint.recordKey]);
    const handled = controllerRef.current.handled;
    handled.delete(checkpoint.recordKey);
    handled.set(checkpoint.recordKey, checkpoint);
    while (handled.size > MAX_HANDLED_RECOVERY_CHECKPOINTS) {
      const oldest = handled.keys().next().value;
      if (oldest === undefined) break;
      handled.delete(oldest);
    }
  }, []);

  const review = useCallback(async (startup = false, previous?: { visit: object | null; rows: RecoveryReviewRow[]; inventory: RecoveryReviewInventory }, silent = false) => {
    if (controllerRef.current.operation || controllerRef.current.deletion || !controllerRef.current.lifetime
      || (previous && (!previous.visit || controllerRef.current.request !== previous.visit))) return;
    if (previous && controllerRef.current.inventory === 'read'
      && (previous.rows.length !== controllerRef.current.offered.length
        || previous.rows.some((row, index) => row.key !== checkpointKey(controllerRef.current.offered[index]!)
          || row.selected !== controllerRef.current.selected.has(row.key)))) return;
    const lifetime = controllerRef.current.lifetime;
    const request = {};
    // An explicit review is the person engaging: the startup notice has done its job.
    if (!startup) setStartupNotice(null);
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
        // The newer-than-saved line follows each project photo as the Library holds it now. Only a
        // live request reads (and may hydrate) the Library.
        const isCurrent = () => controllerRef.current.lifetime === lifetime && controllerRef.current.request === request;
        if (!isCurrent()) return;
        if (result.status === 'read') await resolveRecoveryCopiesNewerThanSave(result.sessions, undefined, isCurrent);
      } catch {
        result = { status: 'unconfirmed' };
      }
      if (controllerRef.current.lifetime !== lifetime || controllerRef.current.request !== request) return;
      controllerRef.current.inventory = result.status;
      if (startup && result.status !== 'read') {
        presentStartup({ kind: result.status, visit: request }, silent);
        return;
      }
      if (result.status !== 'read') {
        setState({ open: true, phase: 'ready', inventory: result.status,
          notice: result.status === 'unavailable' ? copy.inventoryUnavailable : copy.inventoryUnconfirmed,
          rows: previousRows, visit: request });
        return;
      }
      const inventory: ListedCopy[] = [...result.sessions, ...(result.unreadable ?? [])];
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
      const departure = readRecoveryDeparture();
      const inventoryTabIds = new Set(inventory.map((session) => identity(session).recordKey));
      const everStored = controllerRef.current.seen;
      for (const tabId of inventoryTabIds) everStored.add(tabId);
      forgetRecoveryDeparture([...departure.keys()].filter((tabId) => !inventoryTabIds.has(tabId) && everStored.has(tabId)));
      const missing = [...departure.keys()].filter((tabId) => !inventoryTabIds.has(tabId) && !tabIsOpen(tabId) && !everStored.has(tabId));
      if (startup && eligible.length === 0 && missing.length === 0) {
        if (silent) {
          controllerRef.current.offered = [];
          controllerRef.current.selected.clear();
          controllerRef.current.inventory = 'unread';
          setStartupNotice(null);
          setState(CLOSED_REVIEW);
        }
        return;
      }
      controllerRef.current.offered = eligible;
      const chosenIdentities = new Set(previousRows.flatMap((row) => row.selected && row.refreshIdentity !== null ? [row.refreshIdentity] : []));
      const rows = rowsFor(eligible, new Set<string>(), inventory, departure);
      for (const row of rows) {
        row.selected = row.refreshIdentity !== null && chosenIdentities.has(row.refreshIdentity);
        if (row.selected) controllerRef.current.selected.add(row.key);
      }
      if (startup) {
        // Offers are held for a direct restore; the review itself stays closed until asked for.
        setState({ open: false, phase: 'ready', inventory: 'read', notice: copy.inventoryRead, rows, visit: request });
        const restorable = eligible.filter(canRestore);
        const only = restorable.length === 1 ? restorable[0]! : null;
        const single = only && { name: only.name };
        const onlyRow = rows[eligible.findIndex((copy) => copy === only)];
        const held = heldNote(eligible.filter((copy) => !canRestore(copy)));
        const lost = missing.length > 0 ? noticeCopy.missing(missing.length) : null;
        // The lead sentence plus at most one follow-up, most urgent first; the review shows every fact per row.
        const message = () => restorable.length === 0 ? held ?? lost ?? '' : [
          only && onlyRow ? noticeCopy.single(only.name, onlyRow.age, recoveryCopyNewerThanSave(only)) : noticeCopy.waiting(restorable.length),
          restorable.some(limitOf) ? (only ? limitOf(only) : 'Some copies have layers that cannot be shown in this version. Those copies are kept.')
            : rows.some((row) => row.mayMissLatestEdits) ? (single ? noticeCopy.olderCopy : noticeCopy.olderCopies)
              : !single && restorable.some(recoveryCopyNewerThanSave) ? noticeCopy.newerCopies : '',
        ].filter(Boolean).join(' ');
        const beside = restorable.length > 0 ? [held, lost].filter(Boolean).join(' ') : held ? lost : null;
        presentStartup({ kind: 'read', visit: request, count: restorable.length, single, message: message(), lost: beside || null, missing }, silent);
        // The Hub keeps the notice up while the person edits the Library: deleting or re-saving the
        // project photo updates the line without a reload.
        const follow = () => {
          if (controllerRef.current.lifetime !== lifetime || controllerRef.current.request !== request
            || controllerRef.current.startupNotice?.visit !== request) return;
          stopNewerWatch();
          const watch = { visit: request, stop: () => {} };
          // Every write and notice update checks this watch, request and notice are all still current.
          const noticeIsCurrent = () => controllerRef.current.lifetime === lifetime && controllerRef.current.request === request
            && controllerRef.current.startupNotice?.visit === request && controllerRef.current.newerWatch === watch;
          controllerRef.current.newerWatch = watch;
          watch.stop = watchRecoveryCopiesNewerThanSave(restorable, () => {
            const notice = controllerRef.current.startupNotice;
            if (!noticeIsCurrent() || notice?.kind !== 'read') return;
            setStartupNotice({ ...notice, message: message() });
          }, noticeIsCurrent);
        };
        controllerRef.current.followNewer = { visit: request, start: follow };
        follow();
        return;
      }
      setState({
        open: true,
        phase: 'ready',
        inventory: 'read',
        notice: missing.length > 0 ? noticeCopy.missing(missing.length)
          : inventory.length > 0 && eligible.length === 0 ? RECOVERY_REVIEW_NONE_AVAILABLE : copy.inventoryRead,
        rows,
        visit: request,
      });
    } catch {
      if (controllerRef.current.lifetime === lifetime && controllerRef.current.request === request) {
        controllerRef.current.offered = [];
        controllerRef.current.selected.clear();
        controllerRef.current.inventory = 'unconfirmed';
        if (startup) {
          setState(CLOSED_REVIEW);
          presentStartup({ kind: 'unconfirmed', visit: request }, silent);
          return;
        }
        setState({ open: true, phase: 'ready', inventory: 'unconfirmed',
          notice: copy.inventoryUnconfirmed, rows: previousRows, visit: request });
      }
    } finally {
      if (controllerRef.current.operation === request) controllerRef.current.operation = null;
    }
  }, [presentStartup, setStartupNotice, stopNewerWatch]);

  // With or without a document open, the startup read only ever tells; it never opens the review.
  useEffect(() => {
    void review(true);
  }, [review]);

  // Keep an open startup notice current when a waiting copy is deleted elsewhere (e.g. from Recents).
  useEffect(() => onRecoveryInventoryChange(() => {
    const controller = controllerRef.current;
    if (!controller.lifetime || !controller.startupNotice || controller.operation || controller.deletion) return;
    void review(true, undefined, true);
  }), [review]);

  // Another window's changes are not reported, so the offer is compared with the store when the person comes back to this
  // window. The full read starts only when an offered copy is gone: while it runs, the notice's buttons do not answer.
  useEffect(() => {
    const check = async (): Promise<void> => {
      const controller = controllerRef.current;
      const notice = controller.startupNotice;
      if (window.document.visibilityState === 'hidden' || notice?.kind !== 'read' || controller.operation || controller.deletion) return;
      const inventory = await readRecoveryInventory().catch(() => null);
      if (inventory?.status !== 'read' || controller.startupNotice !== notice) return;
      const stored = new Set(inventory.sessions.map((session) => identity(session).recordKey));
      if (controller.offered.some((session) => !stored.has(identity(session).recordKey))) void review(true, undefined, true);
    };
    const onReturn = () => { void check(); };
    window.addEventListener('focus', onReturn);
    window.document.addEventListener('visibilitychange', onReturn);
    return () => {
      window.removeEventListener('focus', onReturn);
      window.document.removeEventListener('visibilitychange', onReturn);
    };
  }, [review]);

  const close = useCallback(() => {
    stopNewerWatch();
    // Inventory reads may settle after Close; native mutations keep their operation fence.
    if (controllerRef.current.operation === controllerRef.current.request) controllerRef.current.operation = null;
    controllerRef.current.request = null;
    controllerRef.current.offered = [];
    controllerRef.current.selected.clear();
    controllerRef.current.deletion = null;
    controllerRef.current.inventory = 'unread';
    setState(CLOSED_REVIEW);
  }, [stopNewerWatch]);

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

  const eligible = useCallback((session: ListedCopy) => {
    const checkpoint = identity(session);
    const handled = controllerRef.current.handled.get(checkpoint.recordKey);
    return !tabIsOpen(checkpoint.recordKey) && (!handled || !sameCheckpoint(handled, checkpoint));
  }, []);

  const reviewDeletion = useCallback((visit: object | null, presentedRows: readonly RecoveryReviewRow[], scope: 'selected' | 'all-offered') => {
    const controller = controllerRef.current;
    if (controller.operation || controller.deletion || controller.inventory !== 'read' || !controller.lifetime || !visit || controller.request !== visit) return;
    if (presentedRows.length !== controller.offered.length
      || presentedRows.some((row, index) => row.key !== checkpointKey(controller.offered[index]!)
        || row.selected !== controller.selected.has(row.key))) return;
    const rows = presentedRows.flatMap((row, index) => {
      if (scope !== 'all-offered' && !row.selected) return [];
      if (isUnreadable(controller.offered[index]!)) return [{ key: row.key, summary: row.summary, age: row.age, witness: controller.offered[index].witness, outcome: 'ready' as const }];
      return [selectedRecoveryDeletionRow(controller.offered[index]!, row)];
    });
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
      // Before the visit check: the copies are gone, and their room is free, even if the review was closed meanwhile.
      // A retry's rows carry earlier `cleared` outcomes, which made their room last time.
      if (rows.some((row, index) => row.outcome === 'cleared' && deletion.rows[index]!.outcome !== 'cleared')) controller.onDeleted?.();
      if (controller.lifetime !== lifetime || controller.request !== visit || controller.deletion?.identity !== deletionId) return;
      const cleared = new Set(rows.filter((row) => row.outcome === 'cleared').map((row) => row.key));
      forgetRecoveryDeparture(controller.offered.filter((session) => cleared.has(checkpointKey(session))).map((session) => identity(session).recordKey));
      controller.offered = controller.offered.filter((session) => !cleared.has(checkpointKey(session)));
      for (const key of cleared) controller.selected.delete(key);
      controller.deletion = { identity: deletionId, rows };
      const deletionResult = controller.deletion;
      const remainingRows = rowsFor(controller.offered, controller.selected);
      setState((current) => current.visit === visit ? { ...current, open: true, phase: 'ready', inventory: 'read', visit, deletion: deletionResult,
        rows: remainingRows, notice: RECOVERY_SELECTED_DELETE_COPY.settled(cleared.size, rows.length) } : current);
    } finally {
      if (controller.operation === operation) controller.operation = null;
    }
  }, []);

  const stopRestore = useCallback((visit: object | null, batchId: object | undefined) => {
    const controller = controllerRef.current;
    const batch = controller.restoreBatch;
    if (!controller.lifetime || !visit || controller.request !== visit || !batchId
      || batch?.identity !== batchId || controller.operation !== batchId || batch.stopRequested) return;
    batch.stopRequested = true;
    setState((current) => current.visit === visit && current.restoreBatch?.identity === batchId
      ? { ...current, restoreBatch: { ...current.restoreBatch, stopRequested: true } } : current);
  }, []);

  /** `quiet` keeps the review closed: the restore of one copy, from the startup notice or chosen by its picture. */
  const run = useCallback(async (kind: 'restore' | 'restore-selected', visit: object | null, quiet = false) => {
    if (controllerRef.current.operation || controllerRef.current.deletion || controllerRef.current.inventory !== 'read' || !visit || controllerRef.current.request !== visit || !controllerRef.current.lifetime) return;
    const lifetime = controllerRef.current.lifetime;
    const request = controllerRef.current.request;
    const operation = {};
    controllerRef.current.operation = operation;
    // A restore consumes the offered copies (the notice's direct restore included): the line stops following the Library.
    stopNewerWatch();
    const reviewOrder = controllerRef.current.offered.map(checkpointKey);
    const sessions = restoreOrder(controllerRef.current.offered.filter(canRestore).filter((session) => eligible(session)
      && (kind !== 'restore-selected' || controllerRef.current.selected.has(checkpointKey(session)))));
    const attempted = new Set(sessions.map(checkpointKey));
    const selected = kind === 'restore' ? new Set(attempted) : new Set(controllerRef.current.selected);
    const pendingRows = rowsFor(controllerRef.current.offered.filter(eligible), selected);
    controllerRef.current.offered = controllerRef.current.offered.filter((session) => eligible(session) && !attempted.has(checkpointKey(session)));
    if (sessions.length === 0) {
      controllerRef.current.operation = null;
      controllerRef.current.selected = new Set(pendingRows.filter((row) => row.selected).map((row) => row.key));
      setState((current) => ({ ...current, open: quiet ? current.open : true, phase: 'ready', inventory: 'read', rows: pendingRows, notice: null, visit: request }));
      return;
    }
    const batch = { identity: operation, stopRequested: false };
    controllerRef.current.restoreBatch = batch;
    const batchRows = rowsFor(sessions).map(({ key, summary, age, picture }) => ({ key, summary, age, picture }));
    const canPresent = () => controllerRef.current.lifetime === lifetime
      && controllerRef.current.request === request && controllerRef.current.operation === operation;
    let lastProgress: readonly RecoveryRestoreStatus[] = [];
    const onProgress = (statuses: readonly RecoveryRestoreStatus[]) => {
      lastProgress = statuses;
      if (!canPresent() || controllerRef.current.restoreBatch !== batch) return;
      const updates = new Map(batchRows.map((row, index) => [row.key, statuses[index] ?? 'unattempted']));
      const restoring = batchRows[statuses.indexOf('restoring')];
      const summary = (restoring ? RECOVERY_RESTORE_BATCH_COPY.current(restoring.summary) + ' ' : '') + recoveryRestoreBatchSummary(statuses);
      setState((current) => current.visit === request && current.restoreBatch?.identity === operation ? {
        ...current,
        restoreBatch: { ...current.restoreBatch, summary,
          rows: current.restoreBatch.rows.map((row) => ({ ...row, status: updates.get(row.key) ?? row.status })) },
      } : current);
    };
    setState((current) => {
      const priorRows = current.restoreBatch?.rows ?? [];
      const nextRows = batchRows.map((row) => ({ ...row, status: 'waiting' as const }));
      const nextByKey = new Map(nextRows.map((row) => [row.key, row]));
      const combined = priorRows.map((row) => {
        const next = nextByKey.get(row.key);
        nextByKey.delete(row.key);
        return next ?? row;
      });
      return { ...current, open: quiet ? current.open : true, phase: 'restoring', inventory: 'read', rows: pendingRows, notice: null, visit: request,
        restoreBatch: { identity: operation, rows: [...combined, ...nextByKey.values()], stopRequested: false,
          settled: false, summary: recoveryRestoreBatchSummary(nextRows.map((row) => row.status)) } };
    });
    const publishRetained = (failures: readonly StoredSession[], notice: string | null) => {
      if (controllerRef.current.lifetime !== lifetime || controllerRef.current.request !== request) return;
      const remaining = new Map<string, ListedCopy>();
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
      const canStillRestore = retained.some(canRestore);
      controllerRef.current.selected = new Set(retained.map(checkpointKey).filter((key) => selected.has(key)));
      const rows = rowsFor(retained, controllerRef.current.selected);
      setState((current) => current.visit === request ? { ...current, open: quiet ? current.open : true, phase: 'ready', inventory: 'read', rows, notice, visit: request,
        restoreBatch: current.restoreBatch?.identity === operation ? { ...current.restoreBatch, settled: true } : current.restoreBatch } : current);
      // A declined or failed direct restore keeps the copy and the notice: the line follows the Library again.
      const follow = controllerRef.current.followNewer;
      if (quiet && canStillRestore && follow?.visit === request) follow.start();
      // The work is back and the line about what was lost has been read beside it: the notice has nothing left to say.
      const told = controllerRef.current.startupNotice;
      if (quiet && !canStillRestore && told?.kind === 'read' && told.visit === request) {
        forgetRecoveryDeparture(told.missing);
        setStartupNotice(null);
      }
      // Everything the review listed is open behind it.
      if (!quiet && retained.length === 0 && lastProgress.length > 0 && lastProgress.every((status) => status === 'restored')) close();
    };
    try {
      const result = await controllerRef.current.restoreSessions(sessions, {
        shouldContinue: () => controllerRef.current.lifetime === lifetime && controllerRef.current.operation === operation
          && controllerRef.current.restoreBatch === batch && !batch.stopRequested,
        canPresent,
        onProgress,
      });
      publishRetained([...result.retained, ...result.unattempted], result.notice);
    } catch {
      if (canPresent()) setState((current) => current.visit === request && current.restoreBatch?.identity === operation ? {
        ...current,
        restoreBatch: { ...current.restoreBatch,
          rows: current.restoreBatch.rows.map((row) => ({ ...row,
            status: row.status === 'restoring' ? 'unconfirmed' : row.status === 'waiting' ? 'unattempted' : row.status })) },
      } : current);
      publishRetained(sessions.filter((_, index) => lastProgress[index] !== 'restored' && lastProgress[index] !== 'skipped' && lastProgress[index] !== 'elsewhere'), RECOVERY_REVIEW_FAILURE);
    } finally {
      if (controllerRef.current.operation === operation) controllerRef.current.operation = null;
      if (controllerRef.current.restoreBatch === batch) controllerRef.current.restoreBatch = null;
    }
  }, [close, eligible, setStartupNotice, stopNewerWatch]);

  // Restore from the notice: what it offered restores through the review's own restore (same confirmations, toast and
  // cleanup). Several show the review's progress over the editor, because each one takes the front as it opens and would
  // pull the photo from under a hand; it closes by itself. With nothing to restore the review opens.
  controllerRef.current.noticeRestore = () => {
    const controller = controllerRef.current;
    const notice = controller.startupNotice;
    if (controller.operation) return;
    if (notice?.kind === 'read' && notice.count > 0 && controller.request === notice.visit && controller.offered.filter(canRestore).length === notice.count) {
      if (notice.count > 1) {
        forgetRecoveryDeparture(notice.missing);
        setStartupNotice(null);
      }
      void run('restore', notice.visit, notice.count === 1);
      return;
    }
    void review();
  };

  /** One waiting copy, chosen by its picture: it opens and the others keep waiting. The review opens only when that copy is not there to restore. */
  const restoreCopy = useCallback(async (recordKey: string) => {
    const controller = controllerRef.current;
    // A read may be overtaken, as Close does; native work on a copy may not.
    if (controller.operation && controller.operation !== controller.request) return;
    if (controller.deletion || !controller.lifetime) return;
    const { lifetime } = controller;
    const request = {};
    setStartupNotice(null);
    controller.operation = request;
    controller.request = request;
    controller.offered = [];
    controller.selected.clear();
    controller.inventory = 'reading';
    setState({ ...CLOSED_REVIEW, visit: request });
    const result = await readRecoveryInventory().catch((): RecoveryInventoryReadResult => ({ status: 'unconfirmed' }));
    if (controller.lifetime !== lifetime || controller.request !== request) return;
    controller.operation = null;
    const chosen = result.status === 'read' ? result.sessions.find((session) => identity(session).recordKey === recordKey && eligible(session)) : undefined;
    // A copy that comes back in part, or not at all, says so in the review before anything opens.
    if (!chosen || limitOf(chosen)) {
      void review();
      return;
    }
    controller.offered = [chosen];
    controller.inventory = 'read';
    await run('restore', request, true);
    if (controller.request === request) close();
  }, [close, eligible, review, run, setStartupNotice]);

  const dismissNotice = useCallback(() => {
    const controller = controllerRef.current;
    const notice = controller.startupNotice;
    if (!notice || controller.operation) return;
    if (notice.kind === 'read') forgetRecoveryDeparture(notice.missing);
    setStartupNotice(null);
    // Like Not Now, Dismiss releases held offers without touching checkpoint storage.
    if (controller.request === notice.visit) {
      controller.request = null;
      controller.offered = [];
      controller.selected.clear();
      controller.inventory = 'unread';
      setState(CLOSED_REVIEW);
    }
  }, [setStartupNotice]);

  const noticeVisible = startupNotice !== null && !state.open
    && (startupNotice.kind !== 'read'
      || (state.visit === startupNotice.visit && (state.rows.length > 0 || startupNotice.missing.length > 0)));
  const single = startupNotice?.kind === 'read' ? startupNotice.single : null;
  const startupNoticeView: RecoveryStartupNoticeView | null = noticeVisible ? {
    kind: startupNotice.kind,
    message: single && state.phase === 'restoring' ? noticeCopy.restoring(single.name) : startupMessage(startupNotice),
    ...(startupNotice.kind === 'read' && startupNotice.lost ? { lost: startupNotice.lost } : {}),
    actionLabel: startupActionLabel(startupNotice),
    busy: state.phase !== 'ready',
    onRestore: () => controllerRef.current.noticeRestore(),
    ...(startupNotice.kind === 'read' && startupNotice.count > 0 ? { onReview: () => { void review(); } } : {}),
    onDismiss: dismissNotice,
  } : null;

  return {
    ...state,
    startupNotice: startupNoticeView,
    review: () => { void review(); },
    restoreCopy: (recordKey: string) => { void restoreCopy(recordKey); },
    refresh: () => { void review(false, { visit: state.visit, rows: state.rows, inventory: state.inventory }); },
    close,
    select: (keys: readonly string[]) => select(keys, state.visit),
    restoreSelected: () => { void run('restore-selected', state.visit); },
    restore: () => { void run('restore', state.visit); },
    stopRestore: () => stopRestore(state.visit, state.restoreBatch?.identity),
    reviewAllDeletion: () => reviewDeletion(state.visit, state.rows, 'all-offered'),
    reviewDeletion: () => reviewDeletion(state.visit, state.rows, 'selected'),
    leaveDeletion: () => leaveDeletion(state.visit, state.deletion?.identity),
    confirmDeletion: () => { void confirmDeletion(state.visit, state.deletion?.identity); },
    observeHandled,
  };
}
