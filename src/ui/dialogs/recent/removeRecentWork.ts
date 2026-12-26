/**
 * Removes a single item from Recents without touching anything another part of the
 * app still needs: projects, project snapshots, versions, Cloud backup, open tabs,
 * and files on disk are never altered.
 *
 * Records deleted by kind:
 * - `file` (and any folded `file` under it): localStorage `gimpshop.recentFiles.v1`
 *   row + IndexedDB `gimpshop-library` / `recentAssets` record (via `removeRecentFile`).
 * - `unsaved` with an open `tab`: ONLY the folded `file` MRU row + `recentAssets`
 *   record; the open tab and its recovery checkpoint stay untouched.
 * - `unsaved` recovery copy (`copyKey` + `witness`, no open tab): IndexedDB
 *   `gimpshop-tile-checkpoints` document (`recovery-v2/<copyKey>`) via
 *   `clearReviewedRecoverySession` (refuses deletion if a tab opened for it, another
 *   window holds the lock, or a newer checkpoint superseded it; legacy unwitnessed
 *   records are never deleted), plus sessionStorage departure cleanup and best-effort
 *   cleanup of any folded `file` or `photo` entry.
 * - `photo` / `project`: localStorage `gimpshop.hiddenRecentWork.v1` dismissal
 *   marker (plus best-effort cleanup of any folded `file` MRU row + `recentAssets`
 *   record). The project, its photos, tile snapshots, versions, thumbnails and Cloud
 *   backup stay untouched.
 */
import { clearReviewedRecoverySession } from '@/lib/platform/lazySessionRecovery';
import { forgetRecoveryDeparture } from '@/lib/platform/recoveryDeparture';
import { hideRecentWork } from '@/lib/recent/hiddenRecentWork';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { removeRecentFile } from '@/state/removeRecentFile';
import { noteRecoveryCopyRemoved } from '@/ui/canvas/hooks/useRecoveryCheckpointsWaiting';

import type { RecentUnder, RecentWork } from './recentWork';

async function removeFileWorkBestEffort(id: string, under: RecentUnder | undefined): Promise<void> {
  try {
    await removeRecentFile(id);
  } catch {
    // Best-effort cleanup after primary removal already succeeded.
  }
  if (under?.kind === 'file') {
    await removeFileWorkBestEffort(under.entry.id, under.under);
  }
}

async function removeFileWorkWithUnder(id: string, under: RecentUnder | undefined): Promise<boolean> {
  let removed = false;
  try {
    removed = await removeRecentFile(id);
  } catch {
    return false;
  }
  if (!removed) return false;
  if (under?.kind === 'file') {
    await removeFileWorkBestEffort(under.entry.id, under.under);
  }
  return true;
}

function isTabOpen(tabId: string): boolean {
  return useDocumentTabsStore.getState().tabs.some((tab) => tab.id === tabId);
}

/**
 * Removes one `RecentWork` item. Returns `true` when the primary removal is committed,
 * or `false` if storage refused, the record lacks a verified witness, or a tab opened for it.
 */
export async function removeRecentWork(work: RecentWork): Promise<boolean> {
  switch (work.kind) {
    case 'file':
      return removeFileWorkWithUnder(work.entry.id, work.under);

    case 'unsaved': {
      // An open tab stays open with all its unsaved edits; only the MRU row goes.
      if (work.tab) {
        if (work.under?.kind === 'file') {
          return removeFileWorkWithUnder(work.under.entry.id, work.under.under);
        }
        return false;
      }
      // Never fall back to unguarded clearRecoverySession: unwitnessed records cannot prove identity or lock ownership.
      if (work.copyKey === undefined || !work.witness) return false;
      if (isTabOpen(work.copyKey)) return false;

      let outcome: string;
      try {
        outcome = await clearReviewedRecoverySession(work.witness, () => !isTabOpen(work.witness!.tabId));
      } catch {
        return false;
      }
      if (outcome !== 'cleared') return false;

      forgetRecoveryDeparture([work.witness.tabId]);
      noteRecoveryCopyRemoved(work.witness.tabId);

      // The recovery checkpoint is permanently gone; folded Recents cleanup is best-effort.
      if (work.under?.kind === 'file') {
        await removeFileWorkBestEffort(work.under.entry.id, work.under.under);
      } else if (work.under?.kind === 'photo') {
        hideRecentWork(work.under.id, work.under.at);
        if (work.under.under?.kind === 'file') {
          await removeFileWorkBestEffort(work.under.under.entry.id, work.under.under.under);
        }
      }
      return true;
    }

    case 'photo': {
      // Never touch the project, its tile snapshot, versions, thumbnails or Cloud backup.
      if (!hideRecentWork(work.id, work.at)) return false;
      if (work.under?.kind === 'file') {
        await removeFileWorkBestEffort(work.under.entry.id, work.under.under);
      }
      return true;
    }

    case 'project':
      return hideRecentWork(work.id, work.at);
  }
}
