import type { CreativeAssignmentClauseV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentInputV1 } from '@/lib/automation/agent/creativePartner/assignmentEvents';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import type { AskMessage } from './askPresentationTypes';
import { useId, useState, type ReactNode, type Ref } from 'react';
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

/**
 * MAGIC1 A1 — Ask's one line after the person's words. ONE prop, deliberately: the language lane's reply line (a plain
 * description of what the draft does, carried on the assignment view) replaces what `line` is built from, not this
 * component. Until then the host builds it from facts it has (`askReplyLineV1`).
 */
export function AskReply({ line }: Readonly<{ line: string | null }>) {
  return line ? <p data-ask-reply="true" className="px-1 text-[13px] leading-5 text-primary">{line}</p> : null;
}

/** What Ask says after the latest request, from facts only: a draft on screen. Kept and refused have their own lines. */
export function askReplyLineV1(view: CreativeAssignmentViewV1, progressiveShown: boolean): string | null {
  if (view.publication === 'committing' || view.publication === 'committed' || view.publication === 'uncertain') return null;
  if (view.refusal || view.sourceStatus !== 'current') return null;
  const decision = view.decision;
  if (decision && decision.kind !== 'keep-review' && decision.kind !== 'partial') return null;
  return progressiveShown || view.presentation === 'exact-draft' || view.presentation === 'progressive-draft' ? ASK_COPY.replyDraft : null;
}

export interface AskConversationProps {
  readonly view: CreativeAssignmentViewV1;
  readonly messages?: readonly AskMessage[];
  /** Absent where no runtime is bound; the control is then not rendered rather than inert. */
  readonly onWithdrawClause?: (input: Extract<CreativeAssignmentInputV1, { type: 'withdraw-clause' }>) => void;
  readonly latestRequestRef?: Ref<HTMLLIElement>;
  /** Ask's line after the latest request; see `AskReply`. */
  readonly reply?: string | null;
  /**
   * MAGIC1 seat for lane A2: the chips for the likely next words (A bit more, A bit less, Undo that). They send through
   * the box's own path; this component only places them, directly after Ask's line.
   */
  readonly followUps?: ReactNode;
}

export function AskConversation({ view, messages = [], onWithdrawClause, latestRequestRef, reply = null, followUps = null }: AskConversationProps) {
  const unmet = askUnmetClauses(view);
  const context = view.inputContext;
  const withdrawable = onWithdrawClause !== undefined && context !== null;
  let latestRequestId: string | null = null;
  for (const message of messages) if (message.role === 'user') latestRequestId = message.id;
  let requestOrdinal = 0;
  return <div className="grid gap-3 text-[12px] leading-5 text-primary">
    {/* Before a first request this renders nothing: the first screen is the box, and the primer
        (including that nothing changes until Keep) lives in Ask's More Options disclosure.
        MAGIC1 A1: a conversation — the person's words, then Ask's one line. The request's number stays the item's name
        for assistive technology and Latest Request; reusing it and the interpretation live in More Options. */}
    {messages.length ? <ol className="grid gap-3">{messages.map(message => {
      const ordinal = message.role === 'user' ? message.requestOrdinal ?? ++requestOrdinal : null;
      if (ordinal !== null) requestOrdinal = ordinal;
      return <li key={message.id} tabIndex={ordinal !== null ? -1 : undefined}
      ref={message.id === latestRequestId ? latestRequestRef : undefined}
      aria-label={ordinal !== null ? askRequestLabel(ordinal) : undefined}
      className={message.role === 'user' ? 'focus-ring ml-6 rounded border border-border bg-input p-3' : 'px-1 py-2'}>
      {ordinal === null ? <p className="mb-1 text-[11px] font-medium text-secondary">{ASK_COPY.assistant}</p> : null}
      <p className="whitespace-pre-wrap break-words">{message.text}</p>
    </li>; })}</ol> : view.brief ? <p className="ml-6 whitespace-pre-wrap break-words rounded border border-border bg-input p-3">{view.brief.originalText}</p> : null}
    {messages.length || view.brief ? <AskReply line={reply} /> : null}
    {followUps}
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

export interface AskRequestOptionsProps {
  readonly view: CreativeAssignmentViewV1;
  readonly messages?: readonly AskMessage[];
  readonly onUseRequestAsDraft?: (messageId: string, owner: HTMLButtonElement) => void;
  readonly onReviewRequestReplacement?: (messageId: string, owner: HTMLButtonElement) => void;
  readonly requestDraftDisabledReason?: string | null;
  readonly requestDraftReasonId?: string;
}

/**
 * MAGIC1 A1 — the per-request tools, inside More Options: reuse an earlier request as a draft (or review replacing
 * unsent words with it), and What I Understood. The same controls, names and guards the conversation carried before.
 */
export function AskRequestOptions({ view, messages = [], onUseRequestAsDraft, onReviewRequestReplacement,
  requestDraftDisabledReason = null, requestDraftReasonId }: AskRequestOptionsProps) {
  const understoodId = useId();
  const [understoodOpen, setUnderstoodOpen] = useState(false);
  let requestOrdinal = 0;
  const requests = messages.flatMap(message => {
    if (message.role !== 'user') return [];
    const ordinal = message.requestOrdinal ?? ++requestOrdinal;
    requestOrdinal = ordinal;
    return [{ message, ordinal }];
  });
  const reuse = requests.length > 0 && (onReviewRequestReplacement || onUseRequestAsDraft);
  if (!reuse && !view.brief?.clauses.length) return null;
  return <div data-ask-request-options="true" className="grid gap-2 text-[12px] leading-5 text-primary">
    {reuse && (onReviewRequestReplacement || requestDraftDisabledReason) ? <p id={requestDraftReasonId} className="text-[12px] text-secondary">
      {requestDraftDisabledReason ?? ASK_COPY.reviewReplacementMeaning}</p> : null}
    {reuse ? <ul className="grid gap-2">{requests.map(({ message, ordinal }) => <li key={message.id} className="flex items-center gap-2">
      <p className="min-w-0 flex-1 truncate text-secondary">{`“${message.text}”`}</p>
      {onReviewRequestReplacement
      ? <button type="button" className={ASK_CONTROL_CLASS}
        aria-label={askReviewRequestReplacementLabel(ordinal)} disabled={requestDraftDisabledReason !== null}
        aria-describedby={requestDraftReasonId}
        onClick={event => onReviewRequestReplacement(message.id, event.currentTarget)}>{ASK_COPY.reviewReplacement}</button>
      : onUseRequestAsDraft ? <button type="button" className={ASK_CONTROL_CLASS}
        aria-label={askUseRequestLabel(ordinal)} disabled={requestDraftDisabledReason !== null}
        aria-describedby={requestDraftDisabledReason !== null ? requestDraftReasonId : undefined}
        onClick={event => onUseRequestAsDraft(message.id, event.currentTarget)}>{ASK_COPY.useAsDraft}</button> : null}</li>)}</ul> : null}
    {/* A disclosure button, not a nested <details>: More Options is itself the one <details> Ask has. */}
    {view.brief?.clauses.length ? <div className="rounded border border-border bg-panel">
      <button type="button" aria-expanded={understoodOpen} aria-controls={understoodId} onClick={() => setUnderstoodOpen(open => !open)}
        className="focus-ring flex min-h-11 w-full items-center px-3 py-3 text-left text-[12px] font-medium">{ASK_COPY.interpretation}</button>
      <ul id={understoodId} hidden={!understoodOpen} className="grid gap-2 border-t border-border p-3">{view.brief.clauses.map(clause => <li key={clause.clauseId}>
        <p className="break-words">{clause.wording}</p><p className="text-[11px] text-secondary">{ASK_SUPPORT_COPY[clause.support]} · {ASK_ASSESSMENT_COPY[clause.assessment]}</p>
      </li>)}</ul>
    </div> : null}
  </div>;
}
