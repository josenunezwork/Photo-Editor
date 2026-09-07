import type { CreativeAssignmentClauseV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import type { AskMessage } from './askPresentationTypes';
import { ASK_ASSESSMENT_COPY, ASK_COPY, ASK_SUPPORT_COPY, askKeptPartial } from './askCopy';

/**
 * The clauses this assignment has not served. They are listed, never counted into a disposition:
 * only the runtime decides whether a result is Partial (CP1 §8), so this stays module-local.
 */
function askUnmetClauses(view: CreativeAssignmentViewV1): readonly CreativeAssignmentClauseV1[] {
  return view.brief?.clauses.filter(clause => clause.support === 'unsupported' || clause.support === 'guided'
    || clause.support === 'needs-target' || clause.support === 'needs-clarification'
    || clause.assessment === 'contradicted' || clause.assessment === 'unserved') ?? [];
}

export interface AskConversationProps {
  readonly view: CreativeAssignmentViewV1;
  readonly messages?: readonly AskMessage[];
}

export function AskConversation({ view, messages = [] }: AskConversationProps) {
  const unmet = askUnmetClauses(view);
  return <div className="grid gap-3 text-[12px] leading-5 text-primary">
    {messages.length ? <ol className="grid gap-3">{messages.map(message => <li key={message.id}
      className={message.role === 'user' ? 'rounded border border-border bg-input p-3' : 'px-1 py-2'}>
      <p className="mb-1 text-[11px] font-medium text-secondary">{message.role === 'user' ? ASK_COPY.user : ASK_COPY.assistant}</p>
      <p className="whitespace-pre-wrap break-words">{message.text}</p>
    </li>)}</ol> : view.brief ? <p className="whitespace-pre-wrap break-words rounded border border-border bg-input p-3">{view.brief.originalText}</p> : null}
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
      <ul className="mt-2 grid gap-2">{unmet.map(clause => <li key={clause.clauseId}><p className="break-words">{clause.wording}</p>
        <p className="text-[11px] text-secondary">{ASK_SUPPORT_COPY[clause.support]}</p></li>)}</ul>
    </section> : null}
  </div>;
}
