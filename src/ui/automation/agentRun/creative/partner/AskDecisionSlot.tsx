import { useId, type ReactNode, type Ref } from 'react';
import { ASK_SHORT_CHROME } from './AskWorkspaceFrame';
import type { CreativeAssignmentPublicationReviewV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import type { CreativeAssignmentInputV1 } from '@/lib/automation/agent/creativePartner/assignmentEvents';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import type { AskProgressiveDisplay, AskSlots } from './askPresentationTypes';
import { ASK_CONTROL_CLASS, ASK_COPY, ASK_DECISION_COPY, ASK_PRIMARY_CLASS, askKeptPartial } from './askCopy';
import { useAskKeep, type AskKeepControl } from './useAskKeep';
import { ASK_CHIP_CLASS } from './askConversationStyle';

export { askCanReviewKeep } from './useAskKeep';

export interface AskDecisionSlotProps {
  readonly view: CreativeAssignmentViewV1;
  readonly onKeep: (review: CreativeAssignmentPublicationReviewV1) => void | Promise<void>;
  readonly external?: AskSlots['decision'];
  readonly onUseCurrentPhoto: () => void;
  readonly onReply: () => void;
  readonly clarification?: ReactNode;
  readonly headingRef?: Ref<HTMLHeadingElement>;
  readonly onChooseDirection?: (input: Extract<CreativeAssignmentInputV1, { type: 'choose-direction' }>) => void;
  /** A displayed draft whose exact proof is still running. Adds a reason, never authority. */
  readonly progressive?: AskProgressiveDisplay | null;
  /**
   * The Keep this slot offers, when another control (the bar over the photo) offers the same one. Absent, the slot
   * keeps its own; either way it is `useAskKeep`, so the two can never differ in action or enablement.
   */
  readonly keepControl?: AskKeepControl;
  /**
   * MAGIC1 A2 item 4: the bar over the photo shows this same Keep as the primary control, and the panel's Keep is a
   * compact one on Ask's reply row (AskExperience). The slot then offers no Keep of its own; a partial result still
   * says what Keep would keep.
   */
  readonly keepOnPhoto?: boolean;
}

export function AskDecisionSlot({ view, onKeep, external, onUseCurrentPhoto, onReply, clarification, headingRef, onChooseDirection, progressive = null, keepControl, keepOnPhoto = false }: AskDecisionSlotProps) {
  const id = useId();
  const recovery = view.publication === 'uncertain' || view.decision?.kind === 'recovery';
  const decision = view.decision;
  // CP1 §8 / R70: Partial is the disposition the runtime reported for THIS request. A clause
  // carried in from an earlier submission stays listed in the unmet card without making this
  // result partial, so the listed clauses may not be re-derived into a disposition here — that
  // would relabel a complete draft's control `Keep Supported Changes` and give it a reason
  // sentence about "your request" that belongs to an earlier one. The kept receipt reads the
  // runtime's own settled disposition, because a partial decision can remain after Keep.
  const partial = decision?.kind === 'partial';
  const keptPartial = askKeptPartial(view);
  // CP1 §7 "Progressive render": the real pixels are displayed and exact proof has not
  // finished. Presentation states the reason and refuses Keep independently of whatever
  // the runtime's own availability happens to say.
  const progressing = progressive !== null;
  const ownKeep = useAskKeep({ view, onKeep, progressing });
  const { canKeep, pending, checking, samePhoto, unchecked, reason, failure, keep } = keepControl ?? ownKeep;
  // CP1 §11: a committed Keep leaves a receipt, not a Keep control that can only refuse.
  // It clears the moment the next draft starts (publication leaves `committed`) or the
  // person changes the photo themselves (`sourceStatus` stops being `current`).
  const receipt = !recovery && !progressing && (!decision || decision.kind === 'partial') && view.publication === 'committed' && view.sourceStatus === 'current';
  // After a Keep the model goes on holding the kept draft until another replaces it. A follow-up that drafts nothing
  // (a question about which product, a refusal) then leaves a current draft with the plain photo showing and nothing
  // running: there is nothing on the photo to keep, and a Keep offered there can only sit disabled.
  const draftHeldOffPhoto = view.currentDraft !== null && view.publicationReview === null && !progressing
    && view.presentation === 'live-document' && view.execution === 'idle';
  const keepOffered = !recovery && !receipt && (!decision || decision.kind === 'keep-review' || decision.kind === 'partial')
    && (view.currentDraft !== null && !draftHeldOffPhoto || view.publicationReview !== null || progressing);
  const hasContent = recovery || receipt || decision !== null || keepOffered || view.publication === 'committing';
  if (!hasContent) return null;

  // MAGIC1 A1: a draft on screen is named by the bar over the photo, so the slot's heading and sentence leave the view
  // and stay for assistive technology. A decision, a refusal and a partial result still say what they are.
  const quietKeep = keepOffered && !decision && !partial;
  // MAGIC1 A2 item 6: "Kept." and its Undo are Ask's line in the conversation; the slot keeps only its heading for focus
  // and assistive technology, and the Partial disposition, which still says what it is.
  const quietReceipt = receipt && !keptPartial;
  const keepElsewhere = keepOffered && keepOnPhoto;
  // E1-3: a question from Ask is its next line in the conversation, directly above the composer: Body text with its
  // answers as chips, not a bordered band under a title. The heading stays for focus and assistive technology.
  const question = !recovery && !receipt && view.publication !== 'committing' && !keepOffered
    && (decision?.kind === 'clarification' || decision?.kind === 'constraint') && !(external && external.decisionId === decision.decisionId);
  const frame = quietReceipt || keepElsewhere && !partial ? 'sr-only'
    : question ? `grid shrink-0 gap-2 px-4 pb-3 ${ASK_SHORT_CHROME.stackGap}`
    : `grid shrink-0 gap-2 border-t border-border px-4 py-3 ${ASK_SHORT_CHROME.stackGap} ${ASK_SHORT_CHROME.padY}`;
  return <section aria-labelledby={`${id}-title`} data-ask-decision={recovery ? 'recovery' : receipt ? 'kept' : decision?.kind ?? 'keep-review'}
    className={`${frame} ${recovery ? 'bg-warn-surface' : 'bg-panel'}`}>
    <h3 id={`${id}-title`} ref={headingRef} tabIndex={-1} data-agent-run-sheet-focus-target="true" className={quietKeep && view.publication !== 'committing' || question || receipt && !keptPartial ? 'sr-only' : 'text-[13px] font-medium leading-5 text-primary outline-none'}>
      {recovery ? ASK_DECISION_COPY.recovery : view.publication === 'committing' ? ASK_COPY.keeping
        : receipt ? keptPartial ? ASK_COPY.keptPartial : ASK_COPY.kept
        : decision?.kind === 'keep-review' ? ASK_DECISION_COPY['keep-review'] : decision ? ASK_DECISION_COPY[decision.kind] : partial ? ASK_COPY.partial : ASK_DECISION_COPY['keep-review']}
    </h3>
    {recovery ? <><p className="text-[12px] leading-5 text-primary">{ASK_COPY.recovery}</p>
      {decision?.kind === 'recovery' && external?.decisionId === decision.decisionId ? external.content : null}</>
      : view.publication === 'committing' ? (view.successor ? <p className="text-[12px] leading-5 text-secondary">{ASK_COPY.keepQueued}</p> : null)
      : receipt ? null /* CP1 §8: the disposition stays Partial after Keep (the heading); the unmet clauses keep their one
        home in the partial-result card rather than being restacked here. */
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
      </> : keepElsewhere ? partial ? <p className="text-[11px] leading-4 text-secondary">{samePhoto || unchecked ? reason : ASK_COPY.keepPartialDetail}</p> : null
      : keepOffered ? <>
        <button type="button" className={ASK_PRIMARY_CLASS} onClick={keep} disabled={!canKeep} aria-describedby={`${id}-keep-reason`}
          data-ask-keep="panel" data-ask-keep-checking={checking ? 'true' : undefined}>
          <SteadyLabel busy={pending} rest={partial ? ASK_COPY.keepPartial : ASK_COPY.keep} working={ASK_COPY.keeping} />
        </button>
        {/* Only a partial result or a refusal is said in view; the reason for a check still running is the bar's quiet
            "checking" state, and stays here for assistive technology. */}
        <p id={`${id}-keep-reason`} className={partial || reason !== null && !checking && !pending ? 'text-[11px] leading-4 text-secondary' : 'sr-only'}>
          {partial && canKeep ? ASK_COPY.keepPartialDetail : reason}</p>
      </> : decision?.kind === 'clarification' || decision?.kind === 'constraint' ? clarification ?? <>
        <p className="break-words text-[13px] leading-5 text-primary">{ASK_COPY.clarification(view.brief?.originalText ?? '', view.currentDraft !== null)}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={ASK_CHIP_CLASS} onClick={onReply}>{ASK_COPY.writeReply}</button>
          <button type="button" className={ASK_CHIP_CLASS} onClick={onUseCurrentPhoto} disabled={!view.actions['dismiss-preview'].enabled}>{ASK_COPY.discardQuestionedDraft}</button>
        </div>
      </> : <p className="text-[12px] leading-5 text-secondary">{ASK_COPY.decisionUnavailable}</p>}
    {failure ? <p className="text-[12px] leading-5 text-primary">{failure}</p> : null}
  </section>;
}
