import { useId, useRef, useState, type Ref } from 'react';
import type { CreativeAssignmentPublicationReviewV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import type { CreativeAssignmentInputV1 } from '@/lib/automation/agent/creativePartner/assignmentEvents';
import type { AskSlots } from './askPresentationTypes';
import { askUnmetClauses } from './AskConversation';
import { ASK_CONTROL_CLASS, ASK_COPY, ASK_DECISION_COPY, ASK_PRIMARY_CLASS, ASK_REFUSAL_COPY } from './askCopy';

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

export interface AskDecisionSlotProps {
  readonly view: CreativeAssignmentViewV1;
  readonly onKeep: (review: CreativeAssignmentPublicationReviewV1) => void | Promise<void>;
  readonly external?: AskSlots['decision'];
  readonly onUseCurrentPhoto: () => void;
  readonly onReply: () => void;
  readonly headingRef?: Ref<HTMLHeadingElement>;
  readonly onChooseDirection?: (input: Extract<CreativeAssignmentInputV1, { type: 'choose-direction' }>) => void;
}

export function AskDecisionSlot({ view, onKeep, external, onUseCurrentPhoto, onReply, headingRef, onChooseDirection }: AskDecisionSlotProps) {
  const id = useId();
  const pendingRef = useRef<string | null>(null);
  const [pendingReview, setPendingReview] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const recovery = view.publication === 'uncertain' || view.decision?.kind === 'recovery';
  const decision = view.decision;
  const partial = decision?.kind === 'partial' || askUnmetClauses(view).length > 0;
  const pending = pendingReview !== null && pendingReview === view.publicationReview?.reviewId;
  const canKeep = askCanReviewKeep(view) && !pending;
  const keepOffered = !recovery && (!decision || decision.kind === 'keep-review' || decision.kind === 'partial')
    && (view.currentDraft !== null || view.publicationReview !== null);
  const hasContent = recovery || decision !== null || keepOffered || view.publication === 'committing';
  if (!hasContent) return null;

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

  return <section aria-labelledby={`${id}-title`} data-ask-decision={recovery ? 'recovery' : decision?.kind ?? 'keep-review'}
    className={`grid shrink-0 gap-2 border-t border-border px-3 py-3 ${recovery ? 'bg-warn-surface' : 'bg-panel'}`}>
    <h3 id={`${id}-title`} ref={headingRef} tabIndex={-1} data-agent-run-sheet-focus-target="true" className="text-[12px] font-medium text-primary outline-none">
      {recovery ? ASK_DECISION_COPY.recovery : view.publication === 'committing' ? ASK_COPY.keeping
        : decision ? ASK_DECISION_COPY[decision.kind] : partial ? ASK_COPY.partial : ASK_DECISION_COPY['keep-review']}
    </h3>
    {recovery ? <><p className="text-[12px] leading-5 text-primary">{ASK_COPY.recovery}</p>
      {decision?.kind === 'recovery' && external?.decisionId === decision.decisionId ? external.content : null}</>
      : view.publication === 'committing' ? <p className="text-[12px] leading-5 text-secondary">{view.successor ? ASK_COPY.keepQueued : ASK_COPY.keeping}</p>
      : external && external.decisionId === decision?.decisionId ? external.content
      : decision?.kind === 'revision-choice' ? <>
        <p className="text-[12px] leading-5 text-secondary">{ASK_COPY.revisionDetail}</p>
        <button type="button" className={ASK_PRIMARY_CLASS}
          disabled={!onChooseDirection || !view.actions['choose-direction'].enabled || !view.inputContext || decision.branchIds.length !== 1 || decision.clauseIds.length !== 1}
          onClick={() => {
            if (onChooseDirection && view.actions['choose-direction'].enabled && view.inputContext && decision.branchIds.length === 1 && decision.clauseIds.length === 1) {
              onChooseDirection({ type: 'choose-direction', decisionId: decision.decisionId, branchId: decision.branchIds[0], context: view.inputContext });
            }
          }}>{ASK_COPY.tryRevision}</button>
      </>
      : decision?.kind === 'no-change' ? <>
        <p className="text-[12px] leading-5 text-secondary">{ASK_COPY.noChange}</p>
        <button type="button" className={ASK_CONTROL_CLASS} onClick={onUseCurrentPhoto} disabled={!view.actions['dismiss-preview'].enabled}>{ASK_COPY.noChangeAction}</button>
      </> : keepOffered ? <>
        <button type="button" className={ASK_PRIMARY_CLASS} onClick={keep} disabled={!canKeep} aria-describedby={`${id}-keep-reason`}>
          {pending ? ASK_COPY.keeping : partial ? ASK_COPY.keepPartial : ASK_COPY.keep}
        </button>
        <p id={`${id}-keep-reason`} className="text-[11px] leading-4 text-secondary">{canKeep ? partial ? ASK_COPY.keepPartialDetail : ASK_COPY.keepDetail
          : !view.actions.keep.enabled ? ASK_REFUSAL_COPY[view.actions.keep.reason] : pending ? ASK_COPY.keeping : ASK_REFUSAL_COPY['proof-unavailable']}</p>
      </> : decision?.kind === 'clarification' || decision?.kind === 'constraint' ? <>
        <p className="text-[12px] leading-5 text-secondary">{ASK_COPY.clarification}</p>
        <button type="button" className={ASK_CONTROL_CLASS} onClick={onReply}>{ASK_COPY.writeReply}</button>
      </> : <p className="text-[12px] leading-5 text-secondary">{ASK_COPY.decisionUnavailable}</p>}
    {failure ? <p className="text-[12px] leading-5 text-primary">{failure}</p> : null}
  </section>;
}
