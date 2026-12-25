import { recentAssetHasHandle, recentLibraryHandle, recentLibraryLink } from '@/lib/library/recentAssetView';
import type { RecentAsset } from '@/lib/library/types';
import type { RecentFileEntry } from '@/lib/recent/recentFiles';
import { openProjectHub } from '@/lib/shell/projectHub';
import { useLibraryStore } from '@/state/libraryStore';
import { useOptionalCanvasActions, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import type { RecentUnder, RecentWork } from './recentWork';
import { RECENT_WORK_COPY as COPY } from './recentWorkCopy';
import { recentWorkHubParts, type RecentWorkOpener } from './recentWorkHubParts';

export interface OpenRecentWorkProps {
  /** Library side-table (thumbnails and handles that can be asked for again), keyed by entry id. */
  recentAssets: Record<string, RecentAsset>;
  /** Reopens a recent file from its handle when it has one, else from the picker. */
  onOpenRecent: (entry: RecentFileEntry) => void;
  /** Shows an open tab and leaves the hub. */
  onShowTab: (tabId: string) => void;
  /** The way to waiting copies where one cannot be restored by itself. */
  onRestoreUnsaved?: () => void;
}

/** The tab to go to for a file that could otherwise only be chosen again; a file with a handle finds its own tab exactly. */
export function recentFileTabId(work: RecentWork, recentAssets: Record<string, RecentAsset>): string | null {
  if (work.kind !== 'file' || !work.tab) return null;
  const { projects } = useLibraryStore.getState();
  const reopens = recentAssetHasHandle(recentAssets, work.entry) || recentLibraryHandle(work.entry, projects) || recentLibraryLink(work.entry, projects);
  return reopens ? null : work.tab.id;
}

/** One click opens exactly what the line stands for, with every edit. */
export function useOpenRecentWork({ recentAssets, onOpenRecent, onRestoreUnsaved, onShowTab }: OpenRecentWorkProps) {
  const actions = useOptionalCanvasActions();
  const run = (open: (opener: RecentWorkOpener, actions: CanvasActions) => Promise<void>) => {
    if (actions) recentWorkHubParts().loadOpener().then(opener => open(opener, actions)).catch(() => actions.showToast(COPY.openFailed, 'error'));
  };
  const openWork = (work: RecentWork) => {
    if (work.kind === 'file') {
      const tabId = recentFileTabId(work, recentAssets);
      if (tabId !== null) onShowTab(tabId);
      else onOpenRecent(work.entry);
    } else if (work.kind === 'photo') run((opener, canvas) => opener.openRecentPhoto(work, canvas));
    else if (work.kind === 'project') openProjectHub({ section: 'projects', projectId: work.project.id });
    else if (work.tab) onShowTab(work.tab.id);
    else if (work.copyKey !== undefined && actions?.restoreRecoveryCopy) actions.restoreRecoveryCopy(work.copyKey);
    else onRestoreUnsaved?.();
  };
  const openUnder = (under: RecentUnder) => {
    if (under.kind === 'photo') { openWork(under); return; }
    if (under.kind === 'file') {
      const handle = recentAssets[under.entry.id]?.handle;
      if (handle) {
        run((opener, canvas) => (under.entry.kind === 'image' ? opener.openRecentOriginal : opener.openRecentSavedFile)({ kind: 'handle', handle }, canvas));
      }
      else onOpenRecent(under.entry);
      return;
    }
    run(async (opener, canvas) => {
      const source = opener.originalSource(under.ref);
      if (source) await opener.openRecentOriginal(source, canvas);
    });
  };
  return { openWork, openUnder };
}
