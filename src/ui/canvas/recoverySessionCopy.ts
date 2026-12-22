/**
 * Recovery copy names outcomes, not storage: what was restored or deleted and what stays. Reviewed
 * deletion uses exact offered identities; restoration and dismissal do not
 * promise recovery copy cleanup. See sessionRecovery's conditional deletion.
 */
import { MAX_DOCUMENT_TABS } from '@/lib/document/documentTabs';
import { arrowText, countNoun } from '@/lib/shell/copyFormat';
import { NO_TIME } from '@/lib/shell/timeFormat';
import type { RecoveryRestoreStatus } from './recoveryRestoreBatch';

/** `1 recovery copy` / `2 recovery copies`: the one noun a person reads for this thing. */
function recoveryCopies(count: number): string {
  return countNoun(count, 'recovery copy', 'recovery copies');
}

export const recoveryCheckpointUnavailableMessage = 'This recovery copy is unavailable or incomplete.';

export const RECOVERY_RESTORE_BATCH_COPY = {
  title: 'Restore Progress',
  stop: 'Stop After This One',
  stopping: 'Stopping…',
  finished: 'Finished',
  stopHelp: 'If you stop, the current restore finishes first. The rest stay here to restore later.',
  stoppingHelp: 'Waiting for the current restore to finish. No other recovery copy will start.',
  resultsHelp: 'Results stay here until you close or refresh this review. You can restore any copy still listed below.',
  waiting: 'Waiting',
  restoring: 'Restoring…',
  restored: 'Restored',
  skipped: 'Skipped: already open in a tab',
  kept: 'Kept: no free tab to open it in',
  unconfirmed: 'Could not confirm it was restored',
  unattempted: 'Not started',
  unconfirmedHelp: 'Check your open tabs before trying again. The document may or may not have changed.',
  current: (summary: string) => 'Restoring “' + summary + '”.',
} as const;

export function recoveryRestoreBatchSummary(statuses: readonly RecoveryRestoreStatus[]): string {
  const counts = { waiting: 0, restoring: 0, restored: 0, skipped: 0, kept: 0, unconfirmed: 0, unattempted: 0 };
  for (const status of statuses) counts[status] += 1;
  // Only what happened is said; the first part names the noun and the rest lean on it.
  const parts = ([
    [counts.restored, 'restored'], [counts.skipped, 'skipped'], [counts.kept, 'kept'], [counts.unconfirmed, 'not confirmed'],
    [counts.restoring, 'restoring'], [counts.waiting, 'waiting'], [counts.unattempted, 'not started'],
  ] as const).filter(([count]) => count > 0);
  return parts.map(([count, label], index) => (index === 0 ? recoveryCopies(count) : count.toString()) + ' ' + label).join(', ') + (parts.length > 0 ? '.' : '')
    + (counts.kept > 0 ? ` Up to ${countNoun(MAX_DOCUMENT_TABS, 'document')} can stay open at once. Save and close a tab, then restore the rest from File → Review Recovery Copies…` : '');
}

export function recoveryRestoreOutcome(restored: number, total: number): { message: string; tone: 'error' | 'info' } {
  const failed = Math.max(0, total - restored);

  if (restored === 0) {
    return { message: 'Nothing could be restored. Your recovery copies are still on this device.', tone: 'error' };
  }

  const waiting = failed === 0
    ? ''
    : ` ${recoveryCopies(failed)} ${failed === 1 ? 'is' : 'are'} still waiting in File → Review Recovery Copies…`;
  return {
    message: `Restored ${restored.toString()} of ${countNoun(total, 'document')}. Undo history starts empty.` + waiting,
    tone: 'info',
  };
}

/** Not Now's accessible description and an About recovery line: closing is never a delete or a stop. */
export const recoveryDismissalNote =
  'Not Now and closing this review leave undecided recovery copies on this device. Neither stops a Restore or confirmed Delete that has already started.';

export function recoveryDiscardFailureMessage(count: number): string {
  return `Could not delete ${recoveryCopies(count)}. Try again.`;
}

export const recoveryDiscardPendingLabel = 'Deleting…';
export const recoveryDiscardRetryLabel = 'Retry Delete';

export const RECOVERY_REVIEW_LABEL = 'Review Recovery Copies';
/** The Hub rail's entry, short enough for the 168 px rail (the File menu and dialogs keep the longer label). */
export const RECOVERY_RAIL_LABEL = 'Recovery Copies…';
export const RECOVERY_REVIEW_EMPTY = 'No recovery copies are waiting.';
/** Why File → Review Recovery Copies… is unavailable: nothing waits outside the open tabs. */
export const RECOVERY_NONE_WAITING = 'No unsaved work from an earlier session is waiting';
export const RECOVERY_REVIEW_NONE_AVAILABLE = 'The recovery copies found belong to open tabs or were already restored in this session.';
export const RECOVERY_REVIEW_LOADING = 'Reading recovery copies…';
export const RECOVERY_REVIEW_RESTORING = 'Restoring recovery copies…';
export const RECOVERY_REVIEW_FAILURE = 'The recovery review could not complete. Close this review and try again.';
/** The post-restore toast's caveat; the 8-bit and float-precision facts live only under How it works. */
export const RECOVERY_REVIEW_BOUNDARY = 'Undo history starts empty.';
export const RECOVERY_REVIEW_EXCLUSION = 'Documents already open in a tab are not listed.';

export function recoveryReviewCount(count: number): string {
  return recoveryCopies(count);
}

/** The stored one-line summary as a name and its size, so a row can lead with the name. A name may itself hold ` · `. */
export function recoverySummaryParts(summary: string): { name: string; size: string } {
  const match = /^(.*) · (\d+ × \d+(?: · \d+ layers?)?)$/su.exec(summary);
  return match ? { name: match[1]!, size: match[2]! } : { name: summary, size: '' };
}

const olderRecoveryCopy = 'This copy may be missing your latest edits.';

/** A review row's note for a copy written after its document was last saved; the strip says the same. */
const newerRecoveryRowCopy = 'Has edits made after your last save.';

/** What sets a copy apart: a reason to restore it first, then a warning about what it may lack. */
export function recoveryReviewNotes(mayMissLatestEdits = false, newerThanSave = false): { text: string; warn: boolean }[] {
  return [
    ...(newerThanSave ? [{ text: newerRecoveryRowCopy, warn: false }] : []),
    ...(mayMissLatestEdits ? [{ text: olderRecoveryCopy, warn: true }] : []),
  ];
}

export function recoveryReviewAutosave(age: string, mayMissLatestEdits = false, newerThanSave = false): string {
  const notes = recoveryReviewNotes(mayMissLatestEdits, newerThanSave).map((note) => note.text);
  return 'Autosaved ' + age + (notes.length > 0 ? '. ' + notes.join(' ') : '');
}

export function recoveryReviewSelectedCount(count: number): string {
  return count.toString() + ' selected';
}

/** The primary names its scope: the checked rows, else every offered row. */
export function recoveryReviewRestoreLabel(selected: number, offered: number): string {
  if (selected > 0) return 'Restore ' + countNoun(selected, 'Recovery Copy', 'Recovery Copies');
  if (offered === 1) return 'Restore 1 Recovery Copy';
  return offered > 1 ? 'Restore All ' + offered.toString() : 'Restore';
}

export function recoveryReviewSelectionLabel(summary: string, age: string, mayMissLatestEdits = false, newerThanSave = false): string {
  return 'Select recovery copy: ' + summary + ' · ' + recoveryReviewAutosave(age, mayMissLatestEdits, newerThanSave);
}

export function recoveryReviewRestoreSummary(restored: number, attempted: number, retained: number): string {
  return 'Restored ' + restored.toString() + ' of ' + recoveryCopies(attempted) + '.'
    + (retained > 0 ? ' ' + recoveryCopies(retained) + (retained === 1 ? ' remains' : ' remain') + ' available to retry.' : '');
}

export function recoveryReviewDiscardSummary(discarded: number, retained: number): string {
  return 'Deleted ' + recoveryCopies(discarded) + '.'
    + (retained > 0 ? ' ' + recoveryDiscardFailureMessage(retained) : '');
}

export const RECOVERY_REVIEW_COPY = {
  label: RECOVERY_REVIEW_LABEL,
  intro: 'Restore a recovery copy to continue a document from an earlier session. A restore brings back visible pixels, masks and the active selection.',
  subtitle: 'Bring back work from an earlier session.',
  about: 'How it works',
  aboutFacts: [
    'Pixels come back at 8 bits per channel; full float precision is not kept.',
    'Named selections come back too, though older recovery copies may lack them.',
    'Undo history starts empty.',
    RECOVERY_REVIEW_EXCLUSION,
    'A recovery copy can still fail to restore if its data is damaged.',
  ],
  notNow: 'Not Now',
  done: 'Done',
  loading: RECOVERY_REVIEW_LOADING,
  restoring: RECOVERY_REVIEW_RESTORING,
  empty: RECOVERY_REVIEW_EMPTY,
  restoreLabel: recoveryReviewRestoreLabel,
  count: recoveryReviewCount,
  autosave: recoveryReviewAutosave,
  identities: 'Recovery copies',
  selectAll: 'Select All',
  clearSelection: 'Clear Selection',
  selectedCount: recoveryReviewSelectedCount,
  selectionLabel: recoveryReviewSelectionLabel,
  retryReading: 'Try Again',
  refresh: 'Refresh List',
  inventoryRead: 'Recovery copy list loaded.',
  inventoryUnavailable: 'Recovery storage is unavailable, so the recovery copy list cannot be shown. Your recovery copies may still be there. Choose Try Again later.',
  inventoryUnconfirmed: 'Could not read the recovery copy list. Your recovery copies may still be there. Choose Try Again to read it again.',
  previousResults: 'This list may be out of date. Restore and Delete are off until it loads again.',
} as const;

/**
 * A browser download request can leave a recovery copy available. Restore opens the review
 * or restores a single recovery copy directly. Not Now hides the notice for this session.
 */
const RESTORE_NOTE = 'Restore opens it in the editor; undo history starts empty.';

export const RECOVERY_STARTUP_NOTICE_COPY = {
  waiting: (count: number) => 'Unsaved work on ' + countNoun(count, 'document') + ' from an earlier session.',
  single: (name: string, age: string, newerThanSave = false) => `Unsaved work on “${name.trim() || 'Untitled'}” from ${age === 'just now' ? 'a moment ago' : age === NO_TIME ? 'an earlier session' : age}. ${RESTORE_NOTE}`
    + (newerThanSave ? ' ' + newerRecoveryRowCopy : ''),
  /**
   * The sentence the single-copy message ends with. The Hub's banner shows the message without it
   * and moves the same statement onto Restore as `restoreHint`; the editor toast, which has no
   * tooltip, keeps the sentence in the message.
   */
  restoreNote: RESTORE_NOTE,
  restoreHint: 'Opens it in the editor. Undo history starts empty.',
  /** Several copies, some written after their document was saved. */
  newerCopies: 'Some have edits made after your last save.',
  olderCopy: olderRecoveryCopy,
  olderCopies: 'Some copies may be missing your latest edits.',
  missing: (count: number) => `${countNoun(count, 'document')} had unsaved work when you left, but no recovery copy was found.`,
  restoring: (name: string) => 'Restoring “' + (name.trim() || 'Untitled') + '”…',
  unconfirmed: 'Recovery copies from an earlier session could not be read. Unsaved work may still be on this device.',
  unavailable: 'Recovery storage is unavailable, so unsaved work from an earlier session cannot be checked.',
  restore: 'Restore',
  review: 'Review…',
  reviewCopy: 'Review…',
  /** The banner's icon-only close: the same words as the dialog's button. Hides the notice for this session; deletes nothing. */
  dismiss: 'Not Now',
  /** The close button's tooltip: says Not Now deletes nothing and where the copies stay reachable. */
  dismissHint: 'Not now. Nothing is deleted: recovery copies stay on this device under ' + arrowText('File', 'Review Recovery Copies…'),
  region: 'Recovery copies from an earlier session',
} as const;

export function recoveryCleanupFailureMessage(): string {
  return 'The document action completed, but its recovery copy could not be deleted. The recovery copy remains on this device.';
}

export const recoveryCleanupRetryLabel = 'Retry Cleanup';

export const RECOVERY_SELECTED_DELETE_COPY = {
  /** The one opener: checked rows when any are checked, else every offered row. */
  openAll: 'Delete…',
  title: 'Delete Recovery Copies',
  subtitle: 'This cannot be undone.',
  boundary: 'The recovery copies listed here are deleted from this device. This cannot be undone. Saved project files and Library snapshots are not affected. An older recovery copy saved separately for the same document may still appear in a later review.',
  unsupported: 'This older recovery copy will be kept. It can be restored but not deleted here.',
  unsupportedHelp: 'Older recovery copies cannot be deleted here, so they stay on this device and can still be restored. Restoring a recovery copy does not always delete it from this device.',
  ready: 'Will be deleted.',
  cleared: 'This reviewed recovery copy was deleted.',
  superseded: 'This recovery copy changed or is gone since you reviewed it, so nothing was deleted. Go back to Recovery Copies and choose Refresh List to see the current list.',
  protected: 'Deletion was skipped because this recovery copy belongs to an open tab or another live window. Close that tab before retrying this same recovery copy.',
  failed: 'Could not confirm this recovery copy was deleted. Retry checks this same recovery copy and never deletes a newer one.',
  pending: 'Deleting recovery copies…',
  cancel: 'Cancel',
  back: 'Back to Recovery Copies',
  retry: 'Retry Unconfirmed or Skipped',
  /** Names how many go: older copies in the list are kept, so they are not counted. */
  confirm: (count: number) => count > 0 ? 'Delete ' + countNoun(count, 'Recovery Copy', 'Recovery Copies') : 'Delete',
  inventoryNotice: 'Deletion finished. The recovery copies still listed are the ones you reviewed earlier. Choose Refresh List to see the current list.',
  /** Before confirming: how many go, and how many older ones stay. */
  scope: (reviewed: number, admitted: number) => {
    const kept = reviewed - admitted;
    const deleted = admitted === 0 ? 'No recovery copies will be deleted' : countNoun(admitted, 'recovery copy', 'recovery copies') + ' will be deleted';
    return deleted + (kept > 0 ? '; ' + countNoun(kept, 'older recovery copy', 'older recovery copies') + ' will be kept.' : '.');
  },
  settled: (deleted: number, total: number) => 'Deleted ' + deleted.toString() + ' of ' + countNoun(total, 'recovery copy', 'recovery copies')
    + '. Each result is listed below.',
} as const;
