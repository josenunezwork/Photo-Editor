import { Suspense, useEffect, useRef, useState } from 'react';

import type { BatchExportDestination, BatchExportSettings } from '@/lib/library/batchExportSettings';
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
  readonly initialSettings?: BatchExportSettings;
  readonly lookName?: string;
}

interface ConfirmedReview {
  readonly settings: BatchExportSettings;
  readonly destination: BatchExportDestination;
}

export function useProjectBatchExportReview(projectId: string, projectName: string) {
  const [pendingState, setPendingState] = useState<PendingReviewState | null>(null);
  const resolverRef = useRef<((review: ConfirmedReview | null) => void) | null>(null);

  useEffect(
    () => () => {
      resolverRef.current?.(null);
      resolverRef.current = null;
    },
    [projectId],
  );

  const settle = (review: ConfirmedReview | null) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setPendingState(null);
    resolve?.(review);
  };

  return {
    showing: pendingState !== null,
    review: (
      documents: readonly LibraryDocumentRef[],
      hasEdits: boolean,
      initialSettings?: BatchExportSettings,
      lookName?: string,
    ) =>
      new Promise<ConfirmedReview | null>((resolve) => {
        resolverRef.current?.(null);
        resolverRef.current = resolve;
        setPendingState({ documents, hasEdits, initialSettings, lookName });
      }),
    dialog: pendingState ? (
      <Suspense fallback={null}>
        <ProjectBatchExportReviewDialog
          documents={pendingState.documents}
          hasEdits={pendingState.hasEdits}
          onCancel={() => settle(null)}
          initialSettings={pendingState.initialSettings}
          lookName={pendingState.lookName}
          onConfirm={(settings, destination = { kind: 'downloads' }) => settle({ settings, destination })}
          onLoadClose={() => settle(null)}
          open={true}
          projectName={projectName}
        />
      </Suspense>
    ) : null,
  };
}
