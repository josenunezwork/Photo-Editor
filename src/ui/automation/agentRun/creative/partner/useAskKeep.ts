import { useRef, useState } from 'react';
import type { CreativeAssignmentPublicationReviewV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { ASK_COPY, ASK_REFUSAL_COPY } from './askCopy';

/** Presentation guard only; every Keep is revalidated at the host's private boundary. */
export function askCanReviewKeep(view: CreativeAssignmentViewV1): boolean {
  const review = view.publicationReview;
  const frame = view.displayedFrame;
  const decisionAllowsKeep = !view.decision || view.decision.kind === 'keep-review' || view.decision.kind === 'partial';
  return decisionAllowsKeep && view.actions.keep.enabled && view.sourceStatus === 'current'
    && view.publication !== 'committing' && view.publication !== 'uncertain'
    && view.presentation === 'exact-draft' && frame?.quality === 'exact'
    && review !== null && frame.frameId === review.finalFrameId && frame.branchId === review.branchId
    && frame.graphDigest === review.graphDigest;
}

/** One Keep, read by every control that offers it: the panel's slot and the bar over the photo. */
export interface AskKeepControl {
  readonly canKeep: boolean;
  /** A Keep this control asked for is still settling. */
  readonly pending: boolean;
  /** The displayed draft's exact check is still running: the quiet "checking" state. */
  readonly checking: boolean;
  /**
   * MAGIC1 A2: the draft on screen is the kept photo again ("undo that" back to it, or strength 0 %), so the view
   * refuses Keep (`invalid-input`, checked last in the actions map). Said, never a dead button with no reason.
   */
  readonly samePhoto: boolean;
  /** Why Keep is unavailable, or null while it is available. */
  readonly reason: string | null;
  readonly failure: string | null;
  readonly keep: () => void;
}

export interface AskKeepOptions {
  readonly view: CreativeAssignmentViewV1;
  readonly onKeep: (review: CreativeAssignmentPublicationReviewV1) => void | Promise<void>;
  /** A displayed draft whose exact proof is still running. Adds a reason, never authority. */
  readonly progressing: boolean;
  /**
   * CP1 §11: during Original or another view-only comparison Keep is not actionable; "never commit a frame the user is
   * not reviewing". True while the person holds Before, or while an audition stands on the photo.
   */
  readonly comparing?: boolean;
}

/**
 * The one Keep gesture's state and action, lifted out of the decision slot so that a second control (MAGIC1's bar over
 * the photo) is the same action with the same enablement rather than a copy that can drift.
 */
export function useAskKeep({ view, onKeep, progressing, comparing = false }: AskKeepOptions): AskKeepControl {
  const pendingRef = useRef<string | null>(null);
  const [pendingReview, setPendingReview] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const pending = pendingReview !== null && pendingReview === view.publicationReview?.reviewId;
  const canKeep = askCanReviewKeep(view) && !pending && !progressing && !comparing;
  const checking = !canKeep && !pending && !comparing && view.publication !== 'committing'
    && (progressing || view.currentDraft !== null) && (progressing || view.execution === 'evaluating' || view.execution === 'rendering'
      || view.actions.keep.enabled === false && view.actions.keep.reason === 'proof-unavailable');
  const samePhoto = !progressing && view.execution === 'idle' && view.presentation === 'exact-draft' && view.currentDraft !== null
    && !view.actions.keep.enabled && view.actions.keep.reason === 'invalid-input';
  const reason = canKeep ? null : comparing ? ASK_COPY.beforeHeld : progressing ? ASK_REFUSAL_COPY['proof-unavailable']
    : samePhoto ? ASK_COPY.samePhoto
    : !view.actions.keep.enabled ? ASK_REFUSAL_COPY[view.actions.keep.reason] : pending ? ASK_COPY.keeping : ASK_REFUSAL_COPY['proof-unavailable'];
  const keep = () => {
    const review = view.publicationReview;
    if (!canKeep || !review || pendingRef.current === review.reviewId) return;
    pendingRef.current = review.reviewId; setPendingReview(review.reviewId); setFailure(null);
    const finish = () => {
      if (pendingRef.current !== review.reviewId) return;
      pendingRef.current = null; setPendingReview(null);
    };
    try {
      const result = onKeep(review);
      if (result) void result.then(finish, () => {
        if (pendingRef.current === review.reviewId) setFailure(ASK_COPY.failedAction);
        finish();
      });
      // A synchronous host acknowledges by replacing the current view/review.
    } catch {
      setFailure(ASK_COPY.failedAction); finish();
    }
  };
  return { canKeep, pending, checking, samePhoto, reason, failure, keep };
}
