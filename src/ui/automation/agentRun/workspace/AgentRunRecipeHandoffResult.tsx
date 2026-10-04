import { AGENT_RUN_RECIPE_HANDOFF_COPY as COPY, AGENT_RUN_RECIPE_STORAGE_COPY, agentRunRecipeIdentitySentence, agentRunRecipeProjectIdentitySentence } from './agentRunRecipeHandoffCopy';
import type { AgentRunRecipeHandoffView } from './agentRunRecipeHandoffTypes';

const BUTTON_CLASS = 'focus-ring min-h-11 rounded border border-border bg-input px-2 text-[12px] text-primary hover:bg-hover disabled:opacity-45 aria-disabled:opacity-45';

export function AgentRunRecipeHandoffResult({ view, disabled, onCheck, onRetry, onOpen }: {
  readonly view: AgentRunRecipeHandoffView;
  readonly disabled: boolean;
  readonly onCheck: () => void;
  readonly onRetry: () => void;
  readonly onOpen: () => void;
}) {
  const attempt = view.attempt;
  const confirmed = attempt?.storage === 'saved' || attempt?.storage === 'already-readable';
  const projectId = attempt?.project?.projectId ?? attempt?.selectedProjectId;
  if (!attempt && !view.pending && !view.issue) return null;
  return (
    <div className="mt-2 space-y-2 text-[11px] leading-5 text-secondary" data-testid="agent-run-recipe-handoff-result">
      <div role="status" aria-live="polite" aria-atomic="true">
        {view.pending ? <p>{COPY.working}</p> : view.issue ? <p>{view.issue === 'too-large' ? COPY.tooLarge : view.issue === 'unreadable' ? COPY.unreadable : COPY.unavailable}</p> : attempt ? (
          <>
            <p>{AGENT_RUN_RECIPE_STORAGE_COPY[attempt.storage]}</p>
            {attempt.project ? (
              <>
                <p>{attempt.project.photo === 'returned-unconfirmed' ? COPY.photoReturned : attempt.project.photo === 'unconfirmed' ? COPY.photoUnconfirmed : COPY.photoNotIssued}</p>
                <p>{attempt.project.navigation === 'opened' ? COPY.opened : attempt.project.projectId ? attempt.project.navigation === 'unavailable' ? COPY.projectUnavailable : COPY.navigationUnconfirmed : COPY.noProject}</p>
              </>
            ) : null}
          </>
        ) : null}
      </div>
      {attempt ? (
        <>
          <p className="break-words text-primary">{agentRunRecipeIdentitySentence(attempt.recipe.name, attempt.recipe.id)}</p>
          {projectId ? <p className="break-words">{agentRunRecipeProjectIdentitySentence(projectId)}</p> : null}
          <p>{COPY.projectLocked}</p>
          <div className="flex flex-wrap gap-2">
            <button className={BUTTON_CLASS} disabled={disabled || view.pending} onClick={onCheck} type="button">{COPY.check}</button>
            <button
              aria-disabled={view.pending || undefined}
              className={BUTTON_CLASS}
              disabled={disabled || (confirmed && attempt.handoffIssued && !attempt.project?.projectId)}
              onClick={view.pending ? undefined : confirmed ? onOpen : onRetry}
              type="button"
            >{!confirmed ? COPY.retry : attempt.handoffIssued ? COPY.open : COPY.continue}</button>
          </div>
          <details>
            <summary className="focus-ring cursor-pointer text-primary">{COPY.details}</summary>
            <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded border border-border bg-input p-2 text-[10px]">{attempt.comparisonText}</pre>
          </details>
        </>
      ) : null}
    </div>
  );
}
