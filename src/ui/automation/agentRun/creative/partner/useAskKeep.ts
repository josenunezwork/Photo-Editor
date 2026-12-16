import { useRef, useState } from 'react';
import type { CreativeAssignmentPublicationReviewV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { CREATIVE_ASSIGNMENT_AMOUNT_FIELDS_V1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { holdCanvasPresentation } from '@/lib/shell/canvasPresentationHold';
import { ASK_COPY, ASK_REFUSAL_COPY, askRefusalLine } from './askCopy';
import { ASK_DRAFT_BAR_COPY } from './askDraftBarCopy';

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
  /** The draft's check could not read the photo, so it is no longer "checking". */
  readonly unchecked?: boolean;
  /** Why Keep is unavailable, or null while it is available. */
  readonly reason: string | null;
  /** A Keep the host refused, said only while the review it was pressed on is still the one on the photo. */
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
 * "Undo that" on a draft keeps the draft's operations and sets each amount to zero, so the photo shows as it was while
 * the runtime still offers its Keep. Such a draft has nothing to keep. A kind with no amount field never counts as zero.
 */
function draftChangesNothing(view: CreativeAssignmentViewV1): boolean {
  const operations = view.currentDraft?.graph.operations ?? [];
  return operations.length > 0 && operations.every(askOperationChangesNothing);
}

/** One draft operation that "Undo that" (or strength at 0 %) left at zero, so it is not on the photo. */
export function askOperationChangesNothing(operation: CreativeAssignmentDraftOperation): boolean {
  if (operation.kind === 'invert') return operation.enabled === false;
  const fields = CREATIVE_ASSIGNMENT_AMOUNT_FIELDS_V1[operation.kind] ?? [];
  const values = operation as unknown as Readonly<Record<string, unknown>>;
  return fields.length > 0 && fields.every(field => (values[field] ?? 0) === 0);
}

type CreativeAssignmentDraftOperation = NonNullable<CreativeAssignmentViewV1['currentDraft']>['graph']['operations'][number];

/**
 * The one Keep gesture's state and action, lifted out of the decision slot so that a second control (MAGIC1's bar over
 * the photo) is the same action with the same enablement rather than a copy that can drift.
 */
export function useAskKeep({ view, onKeep, progressing, comparing = false }: AskKeepOptions): AskKeepControl {
  const pendingRef = useRef<string | null>(null);
  const [pendingReview, setPendingReview] = useState<string | null>(null);
  // Keyed to its review: a new request, a Discard and a new draft, or a strength change is a new review and reads clean.
  const [failed, setFailure] = useState<Readonly<{ reviewId: string; message: string }> | null>(null);
  const failure = failed !== null && failed.reviewId === view.publicationReview?.reviewId ? failed.message : null;
  const pending = pendingReview !== null && pendingReview === view.publicationReview?.reviewId;
  const unchanged = !progressing && view.execution === 'idle' && view.presentation === 'exact-draft' && draftChangesNothing(view);
  const canKeep = askCanReviewKeep(view) && !unchanged && !pending && !progressing && !comparing;
  const checking = !canKeep && !pending && !comparing && view.publication !== 'committing'
    && (progressing || view.currentDraft !== null) && (progressing || view.execution === 'evaluating' || view.execution === 'rendering'
      || view.actions.keep.enabled === false && view.actions.keep.reason === 'proof-unavailable');
  const unchecked = !canKeep && !pending && !comparing && !progressing && view.execution === 'idle' && view.presentation === 'exact-draft'
    && view.publication !== 'committing' && !view.actions.keep.enabled && view.actions.keep.reason === 'busy';
  const samePhoto = !progressing && view.execution === 'idle' && view.presentation === 'exact-draft' && view.currentDraft !== null
    && (unchanged || !view.actions.keep.enabled && view.actions.keep.reason === 'invalid-input');
  const reason = canKeep ? null : comparing ? ASK_COPY.beforeHeld : progressing ? ASK_REFUSAL_COPY['proof-unavailable']
    : samePhoto ? ASK_COPY.samePhoto : unchecked ? ASK_DRAFT_BAR_COPY.uncheckedReason
    : !view.actions.keep.enabled ? askRefusalLine(view, view.actions.keep.reason) : pending ? ASK_COPY.keeping : ASK_REFUSAL_COPY['proof-unavailable'];
  const keep = () => {
    const review = view.publicationReview;
    if (!canKeep || !review || pendingRef.current === review.reviewId) return;
    pendingRef.current = review.reviewId; setPendingReview(review.reviewId); setFailure(null);
    // The Keep releases the draft's preview before it renders and proves the full-size result; the hold keeps the
    // draft's frame on screen until the Keep settles, so the photo never flashes back to how it was.
    const releaseHold = holdCanvasPresentation();
    const finish = () => {
      releaseHold();
      if (pendingRef.current !== review.reviewId) return;
      pendingRef.current = null; setPendingReview(null);
    };
    try {
      const result = onKeep(review);
      if (result) void result.then(finish, () => {
        if (pendingRef.current === review.reviewId) setFailure({ reviewId: review.reviewId, message: ASK_DRAFT_BAR_COPY.keepFailed });
        finish();
      });
      // A synchronous host acknowledges by replacing the current view/review.
      else releaseHold();
    } catch {
      setFailure({ reviewId: review.reviewId, message: ASK_DRAFT_BAR_COPY.keepFailed }); finish();
    }
  };
  return { canKeep, pending, checking, samePhoto, unchecked, reason, failure, keep };
}
