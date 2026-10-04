import type { CreativeAssignmentClauseV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentInputV1 } from '@/lib/automation/agent/creativePartner/assignmentEvents';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import type { AskMessage } from './askPresentationTypes';
import type { Ref } from 'react';
import { ASK_CONTROL_CLASS, ASK_ASSESSMENT_COPY, ASK_COPY, ASK_SUPPORT_COPY, askKeptPartial, askWithdrawLabel, askRequestLabel, askUseRequestLabel, askReviewRequestReplacementLabel } from './askCopy';

/**
 * The clauses this assignment has not served. They are listed, never counted into a disposition:
 * only the runtime decides whether a result is Partial (CP1 §8), so this stays module-local.
 */
function askUnmetClauses(view: CreativeAssignmentViewV1): readonly CreativeAssignmentClauseV1[] {
  return view.brief?.clauses.filter(clause => clause.support === 'unsupported' || clause.support === 'guided'
    || clause.support === 'needs-target' || clause.support === 'needs-clarification'
    || clause.assessment === 'contradicted' || clause.assessment === 'unserved') ?? [];
}

/**
 * CP1 §5: only a clause this workflow never made can be withdrawn. A clause whose support is
 * executable owns an operation in the graph and may already be kept — removing that from the brief
 * would strand the node and rewrite work a person has. History undoes work; withdrawal does not.
 */
function askWithdrawableClause(clause: CreativeAssignmentClauseV1): boolean {
  return clause.support === 'unsupported' || clause.support === 'guided'
    || clause.support === 'needs-target' || clause.support === 'needs-clarification';
}

export interface AskConversationProps {
  readonly view: CreativeAssignmentViewV1;
  readonly messages?: readonly AskMessage[];
  /** Absent where no runtime is bound; the control is then not rendered rather than inert. */
  readonly onWithdrawClause?: (input: Extract<CreativeAssignmentInputV1, { type: 'withdraw-clause' }>) => void;
  readonly onUseRequestAsDraft?: (messageId: string, owner: HTMLButtonElement) => void;
  readonly onReviewRequestReplacement?: (messageId: string, owner: HTMLButtonElement) => void;
  readonly requestDraftDisabledReason?: string | null;
  readonly requestDraftReasonId?: string;
  readonly latestRequestRef?: Ref<HTMLLIElement>;
}

export function AskConversation({ view, messages = [], onWithdrawClause, onUseRequestAsDraft,
  onReviewRequestReplacement, requestDraftDisabledReason = null, requestDraftReasonId, latestRequestRef }: AskConversationProps) {
  const unmet = askUnmetClauses(view);
  const context = view.inputContext;
  const withdrawable = onWithdrawClause !== undefined && context !== null;
  let latestRequestId: string | null = null;
  for (const message of messages) if (message.role === 'user') latestRequestId = message.id;
  let requestOrdinal = 0;
  return <div className="grid gap-3 text-[12px] leading-5 text-primary">
    {/* Conversation is the default body and the largest band, and before the first request it
        rendered nothing at all: the panel explained itself only in the manual. */}
    {messages.length === 0 && view.brief === null ? <div className="grid gap-2 rounded border border-border p-3">
      <p className="text-[12px] font-medium text-primary">{ASK_COPY.conversationEmptyTitle}</p>
      <p className="text-[12px] leading-5 text-secondary">{ASK_COPY.conversationEmptyPrimer}</p>
      <p className="text-[12px] leading-5 text-secondary">{ASK_COPY.conversationEmptyExample}</p>
    </div> : null}
    {onReviewRequestReplacement || onUseRequestAsDraft && requestDraftDisabledReason ? <p id={requestDraftReasonId} className="text-[12px] text-secondary">
      {requestDraftDisabledReason ?? ASK_COPY.reviewReplacementMeaning}</p> : null}
    {messages.length ? <ol className="grid gap-3">{messages.map(message => {
      const ordinal = message.role === 'user' ? message.requestOrdinal ?? ++requestOrdinal : null;
      if (ordinal !== null) requestOrdinal = ordinal;
      return <li key={message.id} tabIndex={ordinal !== null ? -1 : undefined}
      ref={message.id === latestRequestId ? latestRequestRef : undefined}
      aria-label={ordinal !== null ? askRequestLabel(ordinal) : undefined}
      className={message.role === 'user' ? 'focus-ring rounded border border-border bg-input p-3' : 'px-1 py-2'}>
      <p className="mb-1 text-[11px] font-medium text-secondary">{ordinal !== null ? askRequestLabel(ordinal) : ASK_COPY.assistant}</p>
      <p className="whitespace-pre-wrap break-words">{message.text}</p>
      {ordinal !== null && onReviewRequestReplacement ? <button type="button" className={`${ASK_CONTROL_CLASS} mt-2`}
        aria-label={askReviewRequestReplacementLabel(ordinal)} disabled={requestDraftDisabledReason !== null}
        aria-describedby={requestDraftReasonId}
        onClick={event => onReviewRequestReplacement(message.id, event.currentTarget)}>{ASK_COPY.reviewReplacement}</button>
        : ordinal !== null && onUseRequestAsDraft ? <button type="button" className={`${ASK_CONTROL_CLASS} mt-2`}
        aria-label={askUseRequestLabel(ordinal)} disabled={requestDraftDisabledReason !== null}
        aria-describedby={requestDraftDisabledReason !== null ? requestDraftReasonId : undefined}
        onClick={event => onUseRequestAsDraft(message.id, event.currentTarget)}>{ASK_COPY.useAsDraft}</button> : null}
    </li>; })}</ol> : view.brief ? <p className="whitespace-pre-wrap break-words rounded border border-border bg-input p-3">{view.brief.originalText}</p> : null}
    {view.brief?.clauses.length ? <details className="rounded border border-border bg-panel">
      <summary className="focus-ring min-h-11 cursor-pointer px-3 py-3 text-[12px] font-medium">{ASK_COPY.interpretation}</summary>
      <ul className="grid gap-2 border-t border-border p-3">{view.brief.clauses.map(clause => <li key={clause.clauseId}>
        <p className="break-words">{clause.wording}</p><p className="text-[11px] text-secondary">{ASK_SUPPORT_COPY[clause.support]} · {ASK_ASSESSMENT_COPY[clause.assessment]}</p>
      </li>)}</ul>
    </details> : null}
    {unmet.length > 0 ? <section className="rounded border border-warn-border bg-warn-surface p-3" aria-label={ASK_COPY.remaining}>
      {/* CP1 §8 / R70: "Partial Draft" is the disposition of this result, not a count of the
          clauses listed below. A clause carried in from an earlier submission that the current
          request never claimed leaves the result complete, so the card goes back to naming what
          is still to address — which is also what its own accessible name says. */}
      <h3 className="font-medium">{view.decision?.kind === 'partial' || askKeptPartial(view) ? ASK_COPY.partial : ASK_COPY.remaining}</h3>
      <ul className="mt-2 grid gap-2">{unmet.map(clause => <li key={clause.clauseId} className="grid gap-1">
        <p className="break-words">{clause.wording}</p>
        <p className="text-[11px] text-secondary">{ASK_SUPPORT_COPY[clause.support]}</p>
        {/* CP1 §5: "ignore the dress constraint" removes only that clause. The same correction as
            a control, so an unmet clause a person has stopped wanting has one honest way out. */}
        {withdrawable && askWithdrawableClause(clause) ? <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`}
          aria-label={askWithdrawLabel(clause.wording)} disabled={!view.actions['withdraw-clause'].enabled}
          onClick={() => { onWithdrawClause({ type: 'withdraw-clause', clauseId: clause.clauseId, context }); }}>{ASK_COPY.withdraw}</button> : null}
      </li>)}</ul>
    </section> : null}
  </div>;
}
