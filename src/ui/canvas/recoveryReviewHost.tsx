import { createContext, Suspense, useContext, useLayoutEffect, useState, type ReactNode } from 'react';

import type { StoredSession } from '@/lib/platform/lazySessionRecovery';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';

import { useOptionalCanvasActions } from './CanvasActionsContext';
import { whenCanvasIsHere } from './earlyCanvasActions';
import { useRecoveryReview, type RecoveryRestoreReviewResult } from './hooks/useRecoveryReview';
import type { RecoveryRestoreBatchControls } from './recoveryRestoreBatch';
import { RECOVERY_REVIEW_COPY } from './recoverySessionCopy';

const RecoveryReviewDialog = retryableSurface(async () => ({ default: (await import('./overlay/RecoveryReviewDialog')).RecoveryReviewDialog }), 'Recovery Review', 'dialog', { title: RECOVERY_REVIEW_COPY.label, rows: 4 });

/** What only the canvas can do for a recovery: open the copies, and write again once there is room. */
export interface RecoveryCanvasPort {
  readonly restoreSessions: (sessions: StoredSession[], controls: RecoveryRestoreBatchControls) => Promise<RecoveryRestoreReviewResult>;
  readonly onDeleted: () => void;
}

let canvasPort: RecoveryCanvasPort | null = null;

const RecoveryReviewContext = createContext<ReturnType<typeof useRecoveryReview> | null>(null);

/** Restore pressed while the canvas is still loading waits for it. */
const restoreOnCanvas: RecoveryCanvasPort['restoreSessions'] = async (sessions, controls) => {
  if (!canvasPort) await whenCanvasIsHere();
  if (!canvasPort) throw new Error('The canvas left before the copies could open.');
  return canvasPort.restoreSessions(sessions, controls);
};

/**
 * Unsaved work of an earlier session is found and told here, beside the start page and before the canvas has loaded:
 * after a crash that notice must not wait for the editor's code.
 */
export function RecoveryReviewHost({ children }: { children: ReactNode }) {
  const actions = useOptionalCanvasActions();
  const [writeAgain] = useState(() => () => { canvasPort?.onDeleted(); });
  const review = useRecoveryReview(restoreOnCanvas, actions?.showToast, writeAgain);
  return (
    <RecoveryReviewContext.Provider value={review}>
      {children}
      {review.open ? <Suspense fallback={null}><RecoveryReviewDialog open phase={review.phase} rows={review.rows}
        restoreBatch={review.restoreBatch} onStopRestore={review.stopRestore}
        inventory={review.inventory} onRefresh={review.refresh}
        notice={review.notice} onClose={review.close} onRestore={review.restore}
        onSelectionChange={review.select} onRestoreSelected={review.restoreSelected}
        deletion={review.deletion} onReviewDeletion={review.reviewDeletion}
        onLeaveDeletion={review.leaveDeletion} onConfirmDeletion={review.confirmDeletion}
        onReviewAllDeletion={review.reviewAllDeletion} /></Suspense> : null}
    </RecoveryReviewContext.Provider>
  );
}

export function useHostedRecoveryReview(): ReturnType<typeof useRecoveryReview> {
  const review = useContext(RecoveryReviewContext);
  if (!review) throw new Error('RecoveryReviewHost is missing.');
  return review;
}

/** The canvas's end of the review. */
export function useRecoveryOnCanvas(restoreSessions: RecoveryCanvasPort['restoreSessions'], onDeleted: () => void): ReturnType<typeof useRecoveryReview> {
  useLayoutEffect(() => {
    const port = { restoreSessions, onDeleted };
    canvasPort = port;
    return () => { if (canvasPort === port) canvasPort = null; };
  }, [onDeleted, restoreSessions]);
  return useHostedRecoveryReview();
}
