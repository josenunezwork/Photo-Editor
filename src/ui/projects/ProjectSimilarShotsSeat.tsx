import { Suspense, type MouseEvent } from 'react';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { PROJECT_GRID_COPY } from './projectGridCopy';
import { ProjectGridWait } from './ProjectWait';

const ProjectSimilarShotsGrid = retryableSurface(
  async () => ({ default: (await import('@/ui/projects/similar-shots-lazy/ProjectSimilarShotsGrid')).ProjectSimilarShotsGrid }),
  PROJECT_GRID_COPY.groupSimilarShots,
  'inline',
);

export interface ProjectSimilarShotsSeatProps {
  readonly projectId: string;
  readonly projectCreatedAt: number;
  readonly photos: readonly LibraryDocumentRef[];
  readonly projectPhotos: readonly LibraryDocumentRef[];
  readonly selectedIds: ReadonlySet<string>;
  readonly selectionMode: boolean;
  readonly searchHitRefId: string | null;
  readonly tileSize: { readonly width: number; readonly height: number };
  readonly square: boolean;
  readonly working: boolean;
  readonly reserveTurn: () => { readonly current: () => boolean; readonly finish: () => void } | null;
  readonly onLoadClose: () => void;
  readonly onActivatePhoto: (photo: LibraryDocumentRef, event: MouseEvent<HTMLButtonElement>, orderedPhotos: readonly LibraryDocumentRef[]) => void;
  readonly onToggleCheckPhoto: (photo: LibraryDocumentRef, extendRange: boolean, orderedPhotos: readonly LibraryDocumentRef[]) => void;
  readonly onSelectGroup: (photos: readonly LibraryDocumentRef[], selected: boolean) => void;
  readonly onOpenPhoto: (photo: LibraryDocumentRef, opener: HTMLButtonElement) => void;
  readonly onQuickLookPhoto: (photo: LibraryDocumentRef) => void;
  readonly onFlagPhoto: (photo: LibraryDocumentRef, flag: 'pick' | 'reject' | null) => void;
  readonly onSingleFlagPhoto: (photo: LibraryDocumentRef, flag: 'pick' | 'reject' | null) => void;
  readonly onUndo: (change?: ProjectChange) => Promise<boolean> | boolean | void;
  readonly onRedo: () => Promise<boolean> | boolean | void;
  readonly onUndoFocusLost: () => void;
  readonly onOrderChange?: (photos: readonly LibraryDocumentRef[] | null) => void;
  readonly onLayoutReady?: () => void;
}

/** Lazy mount for View -> Group similar shots; keeps ProjectDetail free of similar-shot modules. */
export function ProjectSimilarShotsSeat(props: ProjectSimilarShotsSeatProps) {
  return (
    <Suspense fallback={<ProjectGridWait size={props.tileSize} />}>
      <ProjectSimilarShotsGrid {...props} />
    </Suspense>
  );
}
