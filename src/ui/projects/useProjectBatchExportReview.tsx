import { Suspense, useEffect, useRef, useState } from 'react';

import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import type {
  BatchExportReviewRequest,
  ConfirmedBatchExportReview,
} from '@/ui/projects/batch-export-review-lazy/ProjectBatchExportReviewDialog';

// Export Selected's settings review loads when an export is requested, not with Projects (ADR 0148).
const ProjectBatchExportReviewDialog = retryableSurface(async () => {
  const module = await import('@/ui/projects/batch-export-review-lazy/ProjectBatchExportReviewDialog');
  return { default: module.ProjectBatchExportReviewDialog };
}, 'Export Selected Photos');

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
    dialog: pendingState ? (
      <Suspense fallback={null}>
        <ProjectBatchExportReviewDialog
          {...pendingState}
          onCancel={() => settle(null)}
          onConfirm={settle}
          onLoadClose={() => settle(null)}
          open={true}
          projectName={projectName}
        />
      </Suspense>
    ) : null,
  };
}
