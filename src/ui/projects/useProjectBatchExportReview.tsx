import { Suspense, useEffect, useRef, useState } from 'react';

import type { BatchExportSettings } from '@/lib/library/batchExportSettings';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';

// Export Selected's settings review loads when an export is requested, not with Projects (ADR 0148).
const ProjectBatchExportReviewDialog = retryableSurface(async () => {
  const module = await import('@/ui/projects/batch-export-review-lazy/ProjectBatchExportReviewDialog');
  return { default: module.ProjectBatchExportReviewDialog };
}, 'Export Selected Photos');

interface PendingReviewState {
  readonly documents: readonly LibraryDocumentRef[];
  readonly hasEdits: boolean;
}

export function useProjectBatchExportReview(projectId: string, projectName: string) {
  const [pendingState, setPendingState] = useState<PendingReviewState | null>(null);
  const resolverRef = useRef<((settings: BatchExportSettings | null) => void) | null>(null);

  useEffect(
    () => () => {
      resolverRef.current?.(null);
      resolverRef.current = null;
    },
    [projectId],
  );

  const settle = (settings: BatchExportSettings | null) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setPendingState(null);
    resolve?.(settings);
  };

  return {
    showing: pendingState !== null,
    review: (documents: readonly LibraryDocumentRef[], hasEdits: boolean) =>
      new Promise<BatchExportSettings | null>((resolve) => {
        resolverRef.current?.(null);
        resolverRef.current = resolve;
        setPendingState({ documents, hasEdits });
      }),
    dialog: pendingState ? (
      <Suspense fallback={null}>
        <ProjectBatchExportReviewDialog
          documents={pendingState.documents}
          hasEdits={pendingState.hasEdits}
          onCancel={() => settle(null)}
          onConfirm={(settings) => settle(settings)}
          onLoadClose={() => settle(null)}
          open={true}
          projectName={projectName}
        />
      </Suspense>
    ) : null,
  };
}
