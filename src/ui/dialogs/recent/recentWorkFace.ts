/** The words and picture of one piece of recent work, the same on Start, in Recents, in the hub's search and in Open Recent. */
import { FolderOpen, type LucideIcon } from 'lucide-react';

import {
  formatRecentWhen, recentAssetHasHandle, recentAssetThumbnail, recentLibraryHandle, recentLibraryLink, recentLibraryPhoto,
} from '@/lib/library/recentAssetView';
import { isPhotoSavedAlone } from '@/lib/library/photoSavedAlone';
import type { LibraryProject, RecentAsset } from '@/lib/library/types';
import { canOpenFileAgain } from '@/lib/platform/openedFilesAgain';
import { recentFileKindLabel } from '@/lib/recent/recentFiles';
import { countNoun } from '@/lib/shell/copyFormat';

import { RECENT_FILE_KIND_ICON } from './recentFileKindIcon';
import type { RecentWork } from './recentWork';
import { RECENT_WORK_COPY as COPY } from './recentWorkCopy';

export interface RecentWorkFace {
  readonly meta: string;
  /** A stored thumbnail, inline or by reference. */
  readonly thumbnail?: string | null;
  /** An open tab's own picture, which an `<img>` shows as it is. */
  readonly live?: string;
  readonly label: string;
  /** The word on a row's own button; `label` says it with the name. */
  readonly action: string;
  readonly icon: LucideIcon;
}

export function recentWorkFace(work: RecentWork, recentAssets: Record<string, RecentAsset>, projects: readonly LibraryProject[]): RecentWorkFace {
  const when = formatRecentWhen(work.at);
  switch (work.kind) {
    case 'photo':
      return { meta: `${when} · ${isPhotoSavedAlone(work.project) ? COPY.inProjects : COPY.inProject(work.project.name)}`, thumbnail: work.ref.thumbnail, label: COPY.openLabel(work.name), action: COPY.open, icon: RECENT_FILE_KIND_ICON.image };
    case 'project':
      return { meta: `${when} · ${recentFileKindLabel('project')}, ${countNoun(work.project.documents.length, 'photo')}`,
        thumbnail: work.project.documents.find(ref => ref.thumbnail)?.thumbnail, label: COPY.openProjectLabel(work.name), action: COPY.open, icon: FolderOpen };
    case 'unsaved': {
      // A copy without a picture (an older one, or no room for it) shows the last one of the same photo.
      const under = !work.picture && work.under && 'id' in work.under ? recentWorkFace(work.under, recentAssets, projects).thumbnail : undefined;
      return {
        meta: work.tab ? `${COPY.unsaved} · ${COPY.openNow}` : `${COPY.unsaved} · ${when} · ${work.projectName ? COPY.inProject(work.projectName) : COPY.inBrowser}`,
        thumbnail: work.picture ?? under,
        live: work.tab?.preview,
        label: work.tab ? COPY.openLabel(work.name) : COPY.restoreLabel(work.name),
        action: work.tab ? COPY.open : COPY.restore,
        icon: RECENT_FILE_KIND_ICON.image,
      };
    }
    case 'file': {
      const { entry } = work;
      const ownHandle = recentAssetHasHandle(recentAssets, entry);
      const photo = ownHandle ? undefined : recentLibraryPhoto(entry, projects);
      const reopens = ownHandle || !!recentLibraryHandle(entry, projects) || !!recentLibraryLink(entry, projects)
        || (!work.tab && canOpenFileAgain(entry.name));
      const openNow = !reopens && work.tab !== undefined;
      const where = openNow ? COPY.openNow : !reopens ? COPY.pickAgainNote : photo?.projectName ? COPY.inProject(photo.projectName) : COPY.onComputer;
      return {
        // Most cards are photos and show it; only a project file or an export needs its kind named.
        meta: entry.kind === 'export' ? `${recentFileKindLabel(entry.kind)} · ${when} · ${where}` : `${when} · ${where}`,
        thumbnail: recentAssetThumbnail(recentAssets, entry) ?? photo?.thumbnail,
        label: openNow ? COPY.openLabel(entry.name) : reopens ? COPY.reopenLabel(entry.name) : COPY.pickAgainLabel(entry.name),
        action: openNow ? COPY.open : reopens ? COPY.reopen : COPY.pickAgain,
        icon: RECENT_FILE_KIND_ICON[entry.kind],
      };
    }
  }
}
