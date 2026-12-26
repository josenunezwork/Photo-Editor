/**
 * Plain, truthful words for removing a single item from Recents. Every prompt is
 * one sentence stating exactly what goes and what stays for that specific item.
 */
import { isPhotoSavedAlone } from '@/lib/library/photoSavedAlone';
import { recentAssetHasHandle, recentLibraryPhoto } from '@/lib/library/recentAssetView';
import type { LibraryProject, RecentAsset } from '@/lib/library/types';
import { savesGoStraightToDownloads } from '@/ui/canvas/hooks/projectSaveCopy';

import type { RecentWork } from './recentWork';

export const REMOVE_RECENT_COPY = {
  action: 'Remove from Recents',
  buttonLabel: (name: string) => `Remove ${name} from Recents`,
  confirmLabel: (name: string) => `Confirm removing ${name} from Recents`,
  remove: 'Remove',
  cancel: 'Cancel',
  failed: 'Could not remove this from Recents. Try again.',
} as const;

export interface RemoveRecentPrompt {
  readonly sentence: string;
  /** True only when confirming permanently deletes unsaved work stored in this browser/app. */
  readonly losesUnsavedWork: boolean;
}

function browserStorageNoun(): string {
  return savesGoStraightToDownloads() ? 'this app' : 'this browser';
}

export function describeRecentWorkRemoval(
  work: RecentWork,
  recentAssets: Record<string, RecentAsset>,
  projects: readonly LibraryProject[],
): RemoveRecentPrompt {
  const place = browserStorageNoun();

  switch (work.kind) {
    case 'file': {
      if (work.tab) {
        return {
          sentence: 'Only the Recents entry goes — your open tab and the file on your computer are not touched.',
          losesUnsavedWork: false,
        };
      }
      const ownHandle = recentAssetHasHandle(recentAssets, work.entry);
      const linkedPhoto = ownHandle ? undefined : recentLibraryPhoto(work.entry, projects);
      if (linkedPhoto?.projectName) {
        const named = projects.filter((project) => project.deletedAt === undefined && project.name === linkedPhoto.projectName);
        const where = named.length > 0 && named.every(isPhotoSavedAlone) ? 'Projects' : `“${linkedPhoto.projectName}”`;
        return {
          sentence: `Only the Recents entry goes — the photo in ${where} and the file on your computer are never touched.`,
          losesUnsavedWork: false,
        };
      }
      return {
        sentence: 'Only the Recents entry goes — the file on your computer is never touched.',
        losesUnsavedWork: false,
      };
    }

    case 'unsaved': {
      // Open in a tab: only the Recents entry is removed; the live tab and its edits stay intact.
      if (work.tab) {
        return {
          sentence: 'Only the Recents entry goes — your open tab, its unsaved work, and the file on your computer stay untouched.',
          losesUnsavedWork: false,
        };
      }
      if (work.projectName) {
        const linkedProject = work.photo ? projects.find((project) => project.id === work.photo!.projectId) : undefined;
        const where = linkedProject && isPhotoSavedAlone(linkedProject) ? 'Projects' : `“${work.projectName}”`;
        return {
          sentence: `The unsaved copy kept in ${place} is removed and its edits are lost for good; the saved photo stays in ${where}.`,
          losesUnsavedWork: true,
        };
      }
      if (work.under?.kind === 'file') {
        return {
          sentence: `The unsaved copy kept in ${place} is removed and its edits are lost for good; the file on your computer is never touched.`,
          losesUnsavedWork: true,
        };
      }
      return {
        sentence: `The copy kept in ${place} and its unsaved work are removed and lost for good.`,
        losesUnsavedWork: true,
      };
    }

    case 'photo': {
      const hasDiskFile = work.ref.source.kind === 'handle'
        || work.ref.source.kind === 'folder'
        || Boolean(work.ref.originalHandle || work.ref.originalFolder)
        || work.under?.kind === 'file';
      if (isPhotoSavedAlone(work.project)) {
        return {
          sentence: hasDiskFile
            ? 'Only the Recents entry goes — your saved photo in Projects and the file on your computer are never touched.'
            : 'Only the Recents entry goes — your saved photo stays in Projects.',
          losesUnsavedWork: false,
        };
      }
      return {
        sentence: hasDiskFile
          ? `Only the Recents entry goes — the photo stays in “${work.project.name}” and the file on your computer is never touched.`
          : `Only the Recents entry goes — the photo stays in “${work.project.name}”.`,
        losesUnsavedWork: false,
      };
    }

    case 'project':
      return {
        sentence: `Only the Recents entry goes — “${work.name}” stays in Projects.`,
        losesUnsavedWork: false,
      };
  }
}
