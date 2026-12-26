/**
 * Pure derivation / formatting helpers for the IMP7 Cloud-backup UI (see
 * `SyncControls.tsx`). Factored out of the React components — exactly like
 * `browserModel.ts` and `detailModel.ts` — so the sync-state machine and its
 * badge labels are unit-testable in the Node vitest env with no DOM and no
 * Supabase SDK. None of these read anything but the device-local
 * {@link LibraryProjectSyncMeta} bookkeeping and the ephemeral busy label; the
 * transport engine (wave-2) owns the network.
 */

import { CLOUD_BACKUP_REMOVED_ELSEWHERE, isNoConnectionSyncError, SYNC_OFFLINE_MESSAGE } from '@/lib/library/cloudBackupFailure';
import { formatRecentRelativeTime } from '@/lib/library/recentAssetView';
import { calendarDaysBetween, clockTimeText, exactTimeText, exactTimeTitle } from '@/lib/shell/timeFormat';
import type { LibraryProject, LibraryProjectSyncMeta } from '@/lib/library/types';

/**
 * The five mutually-exclusive states a backup-enabled project's badge can show.
 * Precedence (highest first): busy → error → conflict → synced → local.
 */
export type SyncState = 'local' | 'syncing' | 'synced' | 'error' | 'conflict';

export type RetainedCloudCopyState = LibraryProjectSyncMeta['remoteCopyState'];

const LEGACY_DELETE_FAILURE_PREFIX = 'Cloud copy deletion failed:';

/**
 * Projects written before `remoteCopyState` can still carry the exact deletion
 * failure prefix. Interpret that row only after authority has joined it to the
 * current account's disabled consent. A typed state always wins, including
 * `absent`, so stale error text cannot revive a completed deletion.
 */
export function retainedCloudCopyState(
  project: Pick<LibraryProject, 'sync'>,
  accountBoundDisabled: boolean,
): RetainedCloudCopyState {
  if (!accountBoundDisabled) {
    return undefined;
  }
  const typedState = project.sync?.remoteCopyState;
  if (typedState !== undefined) {
    return typedState;
  }
  return project.sync?.lastError?.startsWith(LEGACY_DELETE_FAILURE_PREFIX)
    ? 'delete-pending'
    : undefined;
}

/**
 * True once a project has been opted into Cloud backup (or has ever been pushed).
 * Drives whether the card / detail view surface any cloud UI at all — plain
 * "Local only" projects that were never backed up stay visually clean.
 */
export function isBackupEnabled(
  _project: Pick<LibraryProject, 'sync'>,
  accountBoundConsent: boolean,
): boolean {
  return accountBoundConsent;
}

/**
 * Resolves the badge state from a project's persisted sync meta and its ephemeral
 * busy label. Pure; precedence matches the brief: an in-flight push (busyLabel)
 * outranks a stale error, which outranks a pending "replaced" conflict notice,
 * which outranks a healthy synced state; anything else reads "Local only".
 */
export function syncStateForProject(
  project: Pick<LibraryProject, 'sync'>,
  busyLabel: string | null | undefined,
  accountBoundConsent: boolean,
): SyncState {
  if (!accountBoundConsent) {
    return 'local';
  }
  if (busyLabel) {
    return 'syncing';
  }
  const sync = project.sync;
  if (sync?.lastError) {
    return 'error';
  }
  if (sync?.replacedRemoteAt) {
    return 'conflict';
  }
  if (sync?.enabled && typeof sync.syncedAt === 'number') {
    return 'synced';
  }
  return 'local';
}

/**
 * The human-readable badge label for a resolved {@link SyncState}. The `syncing`
 * label is the caller's live busy string ("Backing up 2 of 5…"); `synced`
 * appends a relative timestamp. `now` is injectable for deterministic tests.
 */
export function syncBadgeLabel(
  state: SyncState,
  project: Pick<LibraryProject, 'sync'>,
  busyLabel: string | null | undefined,
  now: number = Date.now(),
): string {
  switch (state) {
    case 'syncing':
      return busyLabel && busyLabel.length > 0 ? busyLabel : 'Backing up…';
    case 'error':
      return 'Not backed up';
    case 'conflict':
      return 'Cloud copy replaced';
    case 'synced': {
      const syncedAt = project.sync?.syncedAt;
      return typeof syncedAt === 'number'
        ? 'Backed up · ' + formatRecentRelativeTime(syncedAt, now)
        : 'Backed up';
    }
    case 'local':
      return 'Local only';
  }
}

/**
 * The badge's `title`/tooltip text. In the `error` state this mirrors the visible
 * persisted detail rendered by `CloudBackupSection`, and in `synced` it gives the
 * exact time; other states fall back to the label itself. Pure.
 */
export function syncBadgeTitle(
  state: SyncState,
  project: Pick<LibraryProject, 'sync'>,
  label: string,
): string {
  if (state === 'error') {
    const lastError = project.sync?.lastError;
    if (lastError && lastError.length > 0) {
      return backupStoppedText(project.sync);
    }
  }
  const exact = state === 'synced' ? exactTimeTitle(project.sync?.syncedAt) : undefined;
  return exact ? 'Backed up · ' + exact : label;
}

/**
 * What is not safe and since when, for a project whose backup is on but failing: "Not backed up since 2:20 PM: no
 * connection." The time is the last backup that worked, so it stays true however many tries failed after it.
 */
export function backupStoppedText(
  sync: Pick<LibraryProjectSyncMeta, 'syncedAt' | 'lastError'> | null | undefined,
  now: number = Date.now(),
): string {
  const syncedAt = sync?.syncedAt;
  const since = typeof syncedAt === 'number'
    ? 'Not backed up since ' + (calendarDaysBetween(syncedAt, now) === 0 ? clockTimeText(syncedAt) : exactTimeText(syncedAt))
    : 'Not backed up yet';
  const reason = sync?.lastError?.trim() ?? '';
  // A browser that is online cannot tell a dead line from a service that is down, so only the sure case is named.
  if (reason === SYNC_OFFLINE_MESSAGE) return since + ': no connection.';
  if (isNoConnectionSyncError(reason)) return since + ': the backup service could not be reached.';
  if (reason.length === 0) return since + '.';
  return since + '. ' + reason + (/[.!?]$/.test(reason) ? '' : '.');
}

/**
 * Why backup is off when it was not the person here who turned it off; null when they did or when the disabled row
 * belongs to another account.
 */
export function backupTurnedOffText(
  sync: Pick<LibraryProjectSyncMeta, 'lastError'> | null | undefined,
  accountBoundDisabled: boolean,
): string | null {
  if (!accountBoundDisabled) return null;
  return sync?.lastError === CLOUD_BACKUP_REMOVED_ELSEWHERE
    ? 'Backup was turned off because the cloud copy was deleted on another device. Turn it on to back up again.'
    : null;
}

/**
 * Count of a project's documents whose bytes are the user's own on-disk file
 * (`handle` source, or a `folder` source on the desktop). These are never uploaded,
 * so the detail view warns the user that they must be snapshotted to be included in the backup.
 */
export function handleSourceDocCount(project: Pick<LibraryProject, 'documents'>): number {
  return project.documents.reduce(
    (count, ref) => (ref.source.kind === 'handle' || ref.source.kind === 'folder' ? count + 1 : count),
    0,
  );
}
