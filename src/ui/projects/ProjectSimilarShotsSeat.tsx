import { Suspense, type ComponentProps } from 'react';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import type { ProjectSimilarShotsGrid as SimilarGridType } from '@/ui/projects/similar-shots-lazy/ProjectSimilarShotsGrid';
import { PROJECT_GRID_COPY } from './projectGridCopy';
import { ProjectGridWait } from './ProjectWait';

const ProjectSimilarShotsGrid = retryableSurface(
  async () => ({ default: (await import('@/ui/projects/similar-shots-lazy/ProjectSimilarShotsGrid')).ProjectSimilarShotsGrid }),
  PROJECT_GRID_COPY.groupSimilarShots,
  'inline',
);

export type ProjectSimilarShotsSeatProps = Omit<ComponentProps<typeof SimilarGridType>, 'onCancelGrouping'> & {
  readonly onLoadClose: () => void;
};

export function ProjectSimilarShotsSeat(props: ProjectSimilarShotsSeatProps) {
  return <Suspense fallback={<ProjectGridWait size={props.tileSize} />}><ProjectSimilarShotsGrid {...props} onCancelGrouping={props.onLoadClose} /></Suspense>;
}
