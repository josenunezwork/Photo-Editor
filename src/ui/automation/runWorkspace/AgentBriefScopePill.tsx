import {
  parseAgentBriefScopeV1,
  type AgentBriefScopeV1,
} from '@/lib/agentBriefScopeDraft';

export interface AgentBriefScopeBindingV1 {
  /** The brief currently promoted into the composer. */
  readonly activeBriefId: string;
  /** Parsed fail-closed by the pill; no caller assertion is trusted. */
  readonly scope: AgentBriefScopeV1 | unknown;
  /** Clears only this ephemeral presentation binding. */
  readonly onDismiss: (briefId: string) => void;
}

export interface AgentBriefScopePillProps {
  /** Optional until a later, hub-owned lane supplies a correlated scope. */
  readonly binding?: AgentBriefScopeBindingV1 | null;
  /** A late scope must not appear inside a live, locked run. */
  readonly goalLocked?: boolean;
}

/**
 * Dormant Agent-side presentation for pilot-then-fleet intent.
 *
 * It renders only a valid scope correlated to the active brief. It never
 * writes the goal, starts a run, queues a batch, or turns selected refs into
 * execution targets. The future mount owner also owns dismissal and focus.
 */
export function AgentBriefScopePill({
  binding = null,
  goalLocked = false,
}: AgentBriefScopePillProps) {
  const scope = parseAgentBriefScopeV1(binding?.scope);
  if (
    goalLocked ||
    !binding ||
    typeof binding.onDismiss !== 'function' ||
    !scope ||
    scope.briefId !== binding.activeBriefId
  )
    return null;
  const followerCount = scope.documentRefIds.length - 1;
  return (
    <section
      aria-label="Project brief scope"
      className="mt-2 rounded border border-accent bg-accent-surface p-2"
      data-testid="agent-brief-scope-pill"
    >
      <div className="flex items-start justify-between gap-2">
        <p
          className="break-words text-[12px] font-medium leading-5 text-primary"
          data-testid="agent-brief-scope-summary"
        >
          {followerCount === 0 ? (
            <>This image is the pilot in “{scope.projectName}”.</>
          ) : (
            <>
              This image (pilot) → then {followerCount} more in “
              {scope.projectName}”.
            </>
          )}
        </p>
        <button
          aria-label="Dismiss project brief scope"
          className="focus-ring min-h-11 shrink-0 rounded border border-border bg-panel px-2 text-[11px] text-secondary hover:bg-hover hover:text-primary"
          onClick={() => binding.onDismiss(scope.briefId)}
          type="button"
        >
          Dismiss
        </button>
      </div>
      <p className="mt-1 text-[11px] leading-4 text-secondary">
        Only the pilot is in this run. Afterwards, you can save what it did as
        a batch recipe and choose the batch targets in Automate Project.
        Nothing is queued here.
      </p>
    </section>
  );
}
