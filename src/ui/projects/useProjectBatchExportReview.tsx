import { Suspense, useEffect, useMemo, useRef, useState } from 'react';

import type { PhotoDecisions } from '@/lib/library/deliverables/photoStanding';
import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import type {
  BatchExportReviewRequest,
  ConfirmedBatchExportReview,
} from '@/ui/projects/batch-export-review-lazy/ProjectBatchExportReviewDialog';
import { finishedPhotos, withoutLeftOut } from './projectExportPlan';
import { useProjectPhotoLookSnapshot } from './useProjectPhotoLookStates';

// Export Selected's settings review loads when an export is requested, not with Projects (ADR 0148).
const ProjectBatchExportReviewDialog = retryableSurface(async () => {
  const module = await import('@/ui/projects/batch-export-review-lazy/ProjectBatchExportReviewDialog');
  return { default: module.ProjectBatchExportReviewDialog };
}, 'Export Photos', 'dialog', { widthClass: 'w-[min(640px,calc(100vw-2rem))]', rows: 6, title: null });

function refreshedScopeOptions(
  options: BatchExportReviewRequest['scopeOptions'],
  decisions: PhotoDecisions,
): BatchExportReviewRequest['scopeOptions'] {
  const all = options?.find(option => option.id === 'all');
  if (!all || !options) return options;
  // The menu and appearance must use the same ledger while retaining the export's captured photos and order.
  return options.map(option => option.id === 'edited-kept' ? {
    ...option,
    documents: finishedPhotos(all.documents, decisions),
  } : option);
}

interface ReviewProps {
  readonly request: BatchExportReviewRequest;
  readonly projectId: string;
  readonly projectName: string;
  readonly onSettle: (review: ConfirmedBatchExportReview | null) => void;
}

function Review({ request, projectId, projectName, onSettle }: ReviewProps) {
  return (
    <Suspense fallback={null}>
      <ProjectBatchExportReviewDialog
        {...request}
        onCancel={() => onSettle(null)}
        onConfirm={onSettle}
        onLoadClose={() => onSettle(null)}
        open
        projectId={projectId}
        projectName={projectName}
      />
    </Suspense>
  );
}

function LiveProjectReview({ project, request, ...props }: ReviewProps & { project: LibraryProject }) {
  const snapshot = useProjectPhotoLookSnapshot(project);
  const { status } = snapshot;
  // Until this reader has its own look records, both come from the page: which answers still settle a photo depends on them.
  const loading = status === 'loading' && snapshot.states.size === 0;
  const lookStates = loading ? request.lookStates : snapshot.states;
  const fixKinds = loading && request.fixKinds ? request.fixKinds : snapshot.fixKinds;
  const current = useMemo(() => {
    const live = withoutLeftOut({ ...request, lookStates, fixKinds });
    return { ...live, scopeOptions: refreshedScopeOptions(live.scopeOptions, { lookStates, fixKinds }) };
  }, [fixKinds, lookStates, request]);
  return <Review {...props} request={{ ...current, lookStatus: status }} />;
}

function ProjectReview(props: ReviewProps) {
  const project = useLibraryStore(state => state.projects.find(entry => entry.id === props.projectId));
  return project ? <LiveProjectReview {...props} project={project} /> : <Review {...props} />;
}

export function useProjectBatchExportReview(projectId: string, projectName: string) {
  const [pendingState, setPendingState] = useState<BatchExportReviewRequest | null>(null);
  const resolverRef = useRef<((review: ConfirmedBatchExportReview | null) => void) | null>(null);

  useEffect(
    () => () => {
      resolverRef.current?.(null);
      resolverRef.current = null;
    },
    [projectId],
  );

  const settle = (review: ConfirmedBatchExportReview | null) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setPendingState(null);
    resolve?.(review);
  };

  return {
    showing: pendingState !== null,
    review: (request: BatchExportReviewRequest) =>
      new Promise<ConfirmedBatchExportReview | null>((resolve) => {
        resolverRef.current?.(null);
        resolverRef.current = resolve;
        setPendingState(request);
      }),
    dialog: pendingState
      ? <ProjectReview onSettle={settle} projectId={projectId} projectName={projectName} request={pendingState} />
      : null,
  };
}
