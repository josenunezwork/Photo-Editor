/**
 * Recovery copy names outcomes, not storage: what was restored or deleted and what stays. Reviewed
 * deletion uses exact offered identities; restoration and dismissal do not
 * promise checkpoint cleanup. See sessionRecovery's conditional deletion.
 */
import { countNoun } from '@/lib/shell/copyFormat';
import type { RecoveryRestoreStatus } from './recoveryRestoreBatch';

export const recoveryCheckpointUnavailableMessage = 'This recovery checkpoint is unavailable or incomplete.';

export const RECOVERY_RESTORE_BATCH_COPY = {
  title: 'Recovery Progress and Results',
  stop: 'Stop After Current',
  stopping: 'Stopping After Current…',
  finished: 'Batch Finished',
  stopHelp: 'The current restore finishes before the batch stops. Later checkpoints stay available to restore explicitly.',
  stoppingHelp: 'Stop requested. Waiting for the current restore to finish; no later checkpoint will start.',
  resultsHelp: 'Results stay here until this review is closed or refreshed. Remaining checkpoints can be selected for a fresh restore attempt.',
  waiting: 'Waiting',
  restoring: 'Restoring…',
  restored: 'Restored',
  skipped: 'Skipped — source tab is open',
  unconfirmed: 'Restoration not confirmed',
  unattempted: 'Not attempted',
  unconfirmedHelp: 'Inspect open tabs before trying again. This result does not confirm whether the document changed.',
  current: (summary: string) => 'Restoring “' + summary + '”.',
} as const;

export function recoveryRestoreBatchSummary(statuses: readonly RecoveryRestoreStatus[]): string {
  const counts = { waiting: 0, restoring: 0, restored: 0, skipped: 0, unconfirmed: 0, unattempted: 0 };
  for (const status of statuses) counts[status] += 1;
  const completed = 'This batch: ' + countNoun(counts.restored, 'checkpoint') + ' restored; '
    + countNoun(counts.skipped, 'checkpoint') + ' skipped; '
    + countNoun(counts.unconfirmed, 'checkpoint') + ' with restoration not confirmed';
  return completed + (counts.waiting + counts.restoring > 0
    ? '; ' + countNoun(counts.waiting, 'checkpoint') + ' waiting; ' + countNoun(counts.restoring, 'checkpoint') + ' restoring.'
    : '; ' + countNoun(counts.unattempted, 'checkpoint') + ' not attempted.');
}

export function recoveryRestoreOutcome(restored: number, total: number): { message: string; tone: 'error' | 'info' } {
  const failed = Math.max(0, total - restored);
  const kept = failed === 0
    ? ''
    : ` ${failed.toString()} ${failed === 1 ? 'checkpoint was' : 'checkpoints were'} kept. Review Recovery Checkpoints offers ${failed === 1 ? 'it' : 'them'} again, including while a document is open.`;

  if (restored === 0) {
    return { message: 'No recovery tabs could be restored.' + kept, tone: 'error' };
  }

  return {
    message:
      `Recovered ${restored.toString()} of ${total.toString()} dirty ${total === 1 ? 'tab' : 'tabs'} from 8-bit crash checkpoints. ` +
      'Undo history is unavailable and float precision may have been reduced.' +
      kept,
    tone: 'info',
  };
}

/** Not Now's accessible description and an About recovery line: closing is never a delete or a stop. */
export const recoveryDismissalNote =
  'Not Now and closing this review leave undecided checkpoints on this device. Neither stops a Restore or confirmed Delete that has already started.';

export function recoveryDiscardFailureMessage(count: number): string {
  return `Could not discard ${count.toString()} recovery ${count === 1 ? 'checkpoint' : 'checkpoints'}. Try again.`;
}

export const recoveryDiscardPendingLabel = 'Discarding…';
export const recoveryDiscardRetryLabel = 'Retry Discard';

export const RECOVERY_REVIEW_LABEL = 'Review Recovery Checkpoints';
export const RECOVERY_REVIEW_EMPTY = 'There are no recovery checkpoints to restore.';
/** Why File → Review Recovery Checkpoints… is unavailable: nothing waits outside the open tabs. */
export const RECOVERY_NONE_WAITING = 'No unsaved work from an earlier session is waiting';
export const RECOVERY_REVIEW_NONE_AVAILABLE = 'The checkpoints found belong to open tabs or were already restored in this session.';
export const RECOVERY_REVIEW_LOADING = 'Reading recovery checkpoints…';
export const RECOVERY_REVIEW_RESTORING = 'Restoring recovery checkpoints…';
export const RECOVERY_REVIEW_FAILURE = 'The recovery review could not complete. Close this review and try again.';
/** The post-restore toast's caveat; the review dialog splits the same facts into About recovery. */
export const RECOVERY_REVIEW_BOUNDARY =
  'Recovery checkpoints preserve visible 8-bit pixels, masks, and the active selection. New tiled checkpoints also preserve named selections; older checkpoints may omit them. Recovery starts with empty undo history and does not preserve full float precision.';
export const RECOVERY_REVIEW_EXCLUSION = 'Checkpoints belonging to currently open tabs are excluded.';

export function recoveryReviewCount(count: number): string {
  return countNoun(count, 'recovery checkpoint');
}

const olderRecoveryCopy = 'This copy may be missing your latest edits.';

/** A review row's note for a copy written after its document was last saved; the strip says the same. */
const newerRecoveryRowCopy = 'Newer than the saved photo.';

export function recoveryReviewAutosave(age: string, mayMissLatestEdits = false, newerThanSave = false): string {
  const notes = [newerThanSave ? newerRecoveryRowCopy : '', mayMissLatestEdits ? olderRecoveryCopy : ''].filter(Boolean);
  return 'Autosave ' + age + (notes.length > 0 ? '. ' + notes.join(' ') : '');
}

export function recoveryReviewSelectedCount(count: number): string {
  return countNoun(count, 'checkpoint') + ' selected';
}

/** The primary names its scope: the checked rows, else every offered row. */
export function recoveryReviewRestoreLabel(selected: number, offered: number): string {
  if (selected > 0) return 'Restore ' + countNoun(selected, 'Checkpoint');
  if (offered === 1) return 'Restore 1 Checkpoint';
  return offered > 1 ? 'Restore All ' + offered.toString() : 'Restore';
}

export function recoveryReviewSelectionLabel(summary: string, age: string, mayMissLatestEdits = false, newerThanSave = false): string {
  return 'Select recovery checkpoint: ' + summary + ' · ' + recoveryReviewAutosave(age, mayMissLatestEdits, newerThanSave);
}

export function recoveryReviewRestoreSummary(restored: number, attempted: number, retained: number): string {
  return 'Restored ' + restored.toString() + ' of ' + countNoun(attempted, 'recovery checkpoint') + '.'
    + (retained > 0 ? ' ' + countNoun(retained, 'checkpoint') + (retained === 1 ? ' remains' : ' remain') + ' available to retry.' : '');
}

export function recoveryReviewDiscardSummary(discarded: number, retained: number): string {
  return 'Discarded ' + countNoun(discarded, 'recovery checkpoint') + '.'
    + (retained > 0 ? ' ' + recoveryDiscardFailureMessage(retained) : '');
}

export const RECOVERY_REVIEW_COPY = {
  label: RECOVERY_REVIEW_LABEL,
  intro: 'Restore a recovery copy to continue a document from an earlier session. A restore brings back visible pixels, masks and the active selection.',
  subtitle: 'Bring back work from an earlier session.',
  about: 'How it works',
  aboutFacts: [
    'Checkpoints keep 8-bit pixels; full float precision is not preserved.',
    'New tiled checkpoints also keep named selections; older checkpoints may omit them.',
    'Recovery starts with empty undo history.',
    RECOVERY_REVIEW_EXCLUSION,
    'A listed checkpoint can still fail to restore if its saved data is damaged.',
  ],
  notNow: 'Not Now',
  loading: RECOVERY_REVIEW_LOADING,
  restoring: RECOVERY_REVIEW_RESTORING,
  empty: RECOVERY_REVIEW_EMPTY,
  restoreLabel: recoveryReviewRestoreLabel,
  count: recoveryReviewCount,
  autosave: recoveryReviewAutosave,
  identities: 'Recovery checkpoints',
  selectAll: 'Select All',
  clearSelection: 'Clear Selection',
  selectedCount: recoveryReviewSelectedCount,
  selectionLabel: recoveryReviewSelectionLabel,
  retryReading: 'Retry Reading',
  refresh: 'Refresh Checkpoints',
  inventoryRead: 'Checkpoint list loaded.',
  inventoryUnavailable: 'Recovery storage is unavailable, so the checkpoint list cannot be shown. Your checkpoints may still be there. Use Retry Reading later.',
  inventoryUnconfirmed: 'Could not read the checkpoint list. Your checkpoints may still be there. Use Retry Reading to try again.',
  previousResults: 'This list is from the last successful read and may be out of date. Restore and Delete are off until the checkpoint list loads again.',
} as const;

/**
 * A browser download request can leave a recovery copy available. Restore opens the review
 * or restores a single checkpoint directly. Dismiss hides the notice for this session.
 */
export const RECOVERY_STARTUP_NOTICE_COPY = {
  waiting: (count: number) => 'Recovery copies from an earlier session are available for ' + countNoun(count, 'document') + '.',
  single: (name: string, age: string, newerThanSave = false) => `Recovery copy of “${name.trim() || 'Untitled'}” from an earlier session (${age}).`
    + (newerThanSave ? ' It has edits newer than the saved photo.' : ''),
  /** Several copies, some written after their document was saved. */
  newerCopies: 'Some have edits newer than the saved photo.',
  olderCopy: olderRecoveryCopy,
  olderCopies: 'Some copies may be missing your latest edits.',
  missing: (count: number) => `No recovery copy was found for ${countNoun(count, 'document')} with unsaved work when you left.`,
  restoring: (name: string) => 'Restoring “' + (name.trim() || 'Untitled') + '”…',
  unconfirmed: 'Recovery checkpoints from an earlier session could not be read. Unsaved work may still be on this device.',
  unavailable: 'Recovery storage is unavailable, so unsaved work from an earlier session cannot be checked.',
  restore: 'Restore',
  review: 'Review Checkpoints',
  reviewCopy: 'Review…',
  dismiss: 'Dismiss',
  region: 'Recovery copies from an earlier session',
} as const;

export function recoveryCleanupFailureMessage(): string {
  return 'The document action completed, but its recovery checkpoint could not be deleted. The checkpoint remains on this device.';
}

export const recoveryCleanupRetryLabel = 'Retry Cleanup';

export const RECOVERY_SELECTED_DELETE_COPY = {
  /** The one opener: checked rows when any are checked, else every offered row. */
  openAll: 'Delete…',
  title: 'Delete Recovery Checkpoints',
  subtitle: 'This cannot be undone.',
  boundary: 'The checkpoints listed here are deleted from this device. This cannot be undone. Saved project files and Library snapshots are not affected. An older checkpoint saved separately for the same document may still appear in a later review.',
  unsupported: 'This older checkpoint will be kept. It can be restored but not deleted here.',
  unsupportedHelp: 'Older checkpoints cannot be deleted here, so they stay on this device and can still be restored. Restoring a checkpoint does not always delete it from this device.',
  ready: 'Ready for deletion after confirmation.',
  cleared: 'This reviewed checkpoint was deleted.',
  superseded: 'This checkpoint changed or is gone since you reviewed it, so nothing was deleted. Go back to Checkpoints and use Refresh Checkpoints to see the current list.',
  protected: 'Deletion was skipped because this checkpoint belongs to an open tab or another live window. Close that tab before retrying this same checkpoint.',
  failed: 'Could not confirm this checkpoint was deleted. Retry checks this same checkpoint and never deletes a newer one.',
  pending: 'Deleting reviewed checkpoints…',
  cancel: 'Cancel',
  back: 'Back to Checkpoints',
  retry: 'Retry Unconfirmed or Skipped',
  confirm: 'Delete Reviewed Checkpoints',
  inventoryNotice: 'Deletion finished. The checkpoints still listed are the ones you reviewed earlier. Use Refresh Checkpoints to see the current list.',
  /** Before confirming: how many go, and how many older ones stay. */
  scope: (reviewed: number, admitted: number) => {
    const kept = reviewed - admitted;
    const deleted = admitted === 0 ? 'No checkpoints will be deleted' : countNoun(admitted, 'checkpoint') + ' will be deleted';
    return deleted + (kept > 0 ? '; ' + countNoun(kept, 'older checkpoint') + ' will be kept.' : '.');
  },
  settled: (deleted: number, total: number) => 'Deleted ' + deleted.toString() + ' of ' + countNoun(total, 'checkpoint')
    + '. Each result is listed below.',
} as const;
