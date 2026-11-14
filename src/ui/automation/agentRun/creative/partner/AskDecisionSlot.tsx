import { useId, type Ref } from 'react';
import { ASK_SHORT_CHROME } from './AskWorkspaceFrame';
import type { CreativeAssignmentPublicationReviewV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import type { CreativeAssignmentInputV1 } from '@/lib/automation/agent/creativePartner/assignmentEvents';
import type { AskProgressiveDisplay, AskSlots } from './askPresentationTypes';
import { ASK_CONTROL_CLASS, ASK_COPY, ASK_DECISION_COPY, ASK_PRIMARY_CLASS, askKeptChanges, askKeptPartial } from './askCopy';
import { useAskKeep, type AskKeepControl } from './useAskKeep';

export { askCanReviewKeep } from './useAskKeep';

/** MAGIC1 A1: the editor's own Undo of the one History command a Keep added, offered only while it is the newest. */
export interface AskKeptUndo {
  readonly available: boolean;
  readonly onUndo: () => void;
}

export interface AskDecisionSlotProps {
  readonly view: CreativeAssignmentViewV1;
  readonly onKeep: (review: CreativeAssignmentPublicationReviewV1) => void | Promise<void>;
  readonly external?: AskSlots['decision'];
  readonly onUseCurrentPhoto: () => void;
  readonly onReply: () => void;
  readonly headingRef?: Ref<HTMLHeadingElement>;
  readonly onChooseDirection?: (input: Extract<CreativeAssignmentInputV1, { type: 'choose-direction' }>) => void;
  /** A displayed draft whose exact proof is still running. Adds a reason, never authority. */
  readonly progressive?: AskProgressiveDisplay | null;
  /**
   * The Keep this slot offers, when another control (the bar over the photo) offers the same one. Absent, the slot
   * keeps its own; either way it is `useAskKeep`, so the two can never differ in action or enablement.
   */
  readonly keepControl?: AskKeepControl;
  readonly keptUndo?: AskKeptUndo | null;
}

export function AskDecisionSlot({ view, onKeep, external, onUseCurrentPhoto, onReply, headingRef, onChooseDirection, progressive = null, keepControl, keptUndo = null }: AskDecisionSlotProps) {
  const id = useId();
  const recovery = view.publication === 'uncertain' || view.decision?.kind === 'recovery';
  const decision = view.decision;
  // CP1 §8 / R70: Partial is the disposition the runtime reported for THIS request. A clause
  // carried in from an earlier submission stays listed in the unmet card without making this
  // result partial, so the listed clauses may not be re-derived into a disposition here — that
  // would relabel a complete draft's control `Keep Supported Changes` and give it a reason
  // sentence about "your request" that belongs to an earlier one. The kept receipt reads the
  // runtime's own settled disposition, because Keep clears the decision.
  const partial = decision?.kind === 'partial';
  const keptPartial = askKeptPartial(view);
  // CP1 §7 "Progressive render": the real pixels are displayed and exact proof has not
  // finished. Presentation states the reason and refuses Keep independently of whatever
  // the runtime's own availability happens to say.
  const progressing = progressive !== null;
  const ownKeep = useAskKeep({ view, onKeep, progressing });
  const { canKeep, pending, checking, reason, failure, keep } = keepControl ?? ownKeep;
  // CP1 §11: a committed Keep leaves a receipt, not a Keep control that can only refuse.
  // It clears the moment the next draft starts (publication leaves `committed`) or the
  // person changes the photo themselves (`sourceStatus` stops being `current`).
  const receipt = !recovery && !progressing && !decision && view.publication === 'committed' && view.sourceStatus === 'current';
  const changes = receipt ? askKeptChanges(view) : [];
  const keepOffered = !recovery && !receipt && (!decision || decision.kind === 'keep-review' || decision.kind === 'partial')
    && (view.currentDraft !== null || view.publicationReview !== null || progressing);
  const hasContent = recovery || receipt || decision !== null || keepOffered || view.publication === 'committing';
  if (!hasContent) return null;

  // MAGIC1 A1: a draft on screen is named by the bar over the photo, so the slot's heading and sentence leave the view
  // and stay for assistive technology. A decision, a refusal and a partial result still say what they are.
  const quietKeep = keepOffered && !decision && !partial;
  return <section aria-labelledby={`${id}-title`} data-ask-decision={recovery ? 'recovery' : receipt ? 'kept' : decision?.kind ?? 'keep-review'}
    className={`grid shrink-0 gap-2 border-t border-border px-3 py-3 ${ASK_SHORT_CHROME.stackGap} ${ASK_SHORT_CHROME.padY} ${recovery ? 'bg-warn-surface' : 'bg-panel'}`}>
    <h3 id={`${id}-title`} ref={headingRef} tabIndex={-1} data-agent-run-sheet-focus-target="true" className={quietKeep || receipt && !keptPartial ? 'sr-only' : 'text-[12px] font-medium text-primary outline-none'}>
      {recovery ? ASK_DECISION_COPY.recovery : view.publication === 'committing' ? ASK_COPY.keeping
        : receipt ? keptPartial ? ASK_COPY.partial : ASK_COPY.kept
        : decision?.kind === 'keep-review' ? ASK_DECISION_COPY['keep-review'] : decision ? ASK_DECISION_COPY[decision.kind] : partial ? ASK_COPY.partial : ASK_DECISION_COPY['keep-review']}
    </h3>
    {recovery ? <><p className="text-[12px] leading-5 text-primary">{ASK_COPY.recovery}</p>
      {decision?.kind === 'recovery' && external?.decisionId === decision.decisionId ? external.content : null}</>
      : view.publication === 'committing' ? <p className="text-[12px] leading-5 text-secondary">{view.successor ? ASK_COPY.keepQueued : ASK_COPY.keeping}</p>
      : receipt ? <>
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-[12px] leading-5 text-primary" data-ask-kept-receipt="true">{ASK_COPY.keptReceipt}</p>
          {keptUndo?.available ? <button type="button" data-ask-kept-undo="true" className={ASK_CONTROL_CLASS} onClick={keptUndo.onUndo}>{ASK_COPY.undoKeep}</button> : null}
        </div>
        {changes.length > 0 ? <div className="grid gap-1">
          <h4 className="text-[11px] font-medium text-secondary">{ASK_COPY.keptChanges}</h4>
          <ul className="grid gap-1">{changes.map(clause => <li key={clause.clauseId} className="break-words text-[12px] leading-5 text-secondary">{clause.wording}</li>)}</ul>
        </div> : null}
        {/* CP1 §8: the disposition stays Partial after Keep. The unmet clauses keep their
            one home in the partial-result card rather than being restacked here. */}
      </>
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
        <button type="button" className={ASK_PRIMARY_CLASS} onClick={keep} disabled={!canKeep} aria-describedby={`${id}-keep-reason`}
          data-ask-keep="panel" data-ask-keep-checking={checking ? 'true' : undefined}>
          {pending ? ASK_COPY.keeping : partial ? ASK_COPY.keepPartial : ASK_COPY.keep}
        </button>
        {/* Only a partial result or a refusal is said in view; the reason for a check still running is the bar's quiet
            "checking" state, and stays here for assistive technology. */}
        <p id={`${id}-keep-reason`} className={partial || reason !== null && !checking && !pending ? 'text-[11px] leading-4 text-secondary' : 'sr-only'}>
          {partial && canKeep ? ASK_COPY.keepPartialDetail : reason}</p>
      </> : decision?.kind === 'clarification' || decision?.kind === 'constraint' ? <>
        <p className="text-[12px] leading-5 text-secondary">{ASK_COPY.clarification}</p>
        <button type="button" className={ASK_CONTROL_CLASS} onClick={onReply}>{ASK_COPY.writeReply}</button>
      </> : <p className="text-[12px] leading-5 text-secondary">{ASK_COPY.decisionUnavailable}</p>}
    {failure ? <p className="text-[12px] leading-5 text-primary">{failure}</p> : null}
  </section>;
}
