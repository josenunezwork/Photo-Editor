import type { ComponentType, ReactNode, SyntheticEvent } from 'react';

import type { AnyLinkedSource } from '@/lib/library/linkedSource';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import type { RecentPhotoWork } from './recentWork';

export type RecentWorkActions = Pick<CanvasActions, 'canAddDocumentTab' | 'closeDocumentTab' | 'openFileByMode' | 'openLibrarySnapshotInTab' | 'showToast' | 'switchDocumentTab'>;

export interface RecentWorkOpener {
  openRecentPhoto(work: Pick<RecentPhotoWork, 'project' | 'ref'>, actions: RecentWorkActions): Promise<void>;
  openRecentOriginal(source: AnyLinkedSource, actions: CanvasActions): Promise<void>;
  openRecentSavedFile(source: AnyLinkedSource, actions: CanvasActions): Promise<void>;
  originalSource(ref: LibraryDocumentRef): AnyLinkedSource | null;
}

export type StoredPictureComponent = ComponentType<{
  reference: string;
  className: string;
  onLoad?: (event: SyntheticEvent<HTMLImageElement>) => void;
  none: ReactNode;
}>;

/** What recent work needs from the project pages, which this folder may not import. Both load on first use. */
export interface RecentWorkHubParts {
  readonly loadOpener: () => Promise<RecentWorkOpener>;
  readonly loadStoredPicture: () => Promise<{ readonly StoredPicture: StoredPictureComponent }>;
}

let parts = null as RecentWorkHubParts | null;

/** Called once, as the hub's own file loads; the editor always loads that with itself. */
export function provideRecentWorkHubParts(hubParts: RecentWorkHubParts): void {
  parts = hubParts;
}

export function recentWorkHubParts(): RecentWorkHubParts {
  if (!parts) throw new Error('The hub has not provided its parts for recent work.');
  return parts;
}
