import { useEffect, useMemo } from 'react';

import {
  clearAgentBriefScopeDraftV1,
  consumeAgentBriefScopeDraftV1,
  parseAgentBriefScopeDraftRefV1,
  peekAgentBriefScopeDraftV1,
  readActiveAgentBriefScopeDraftV1,
  useAgentBriefScopeDraftStore,
  type AgentBriefScopeDraftRefV1,
} from '@/lib/automation/agent/brief/agentBriefScopeDraft';

export interface AgentBriefScopePillProps {
  /** Optional until a later, hub-owned lane supplies a correlated scope. */
  readonly scopeRef?: AgentBriefScopeDraftRefV1 | null;
  /** A late scope stays pending while an existing run owns the goal. */
  readonly goalLocked?: boolean;
  /** Lets the future workspace owner clear its optional ref after dismissal. */
  readonly onDismiss?: (scopeRef: AgentBriefScopeDraftRefV1) => void;
  /** Restores the ordinary composer focus path after the pill disappears. */
  readonly onDismissedFocus?: () => void;
}

/**
 * Dormant Agent-side presentation for pilot-then-fleet intent.
 *
 * The component peeks during render and consumes only in a committed effect.
 * It never writes the goal, starts a run, queues a batch, or turns selected
 * refs into execution targets. With no scope ref it renders nothing.
 */
export function AgentBriefScopePill({
  goalLocked = false,
  onDismiss,
  onDismissedFocus,
  scopeRef = null,
}: AgentBriefScopePillProps) {
  const parsedRef = useMemo(
    () => parseAgentBriefScopeDraftRefV1(scopeRef),
    [scopeRef],
  );
  useAgentBriefScopeDraftStore((state) => state.pending);
  useAgentBriefScopeDraftStore((state) => state.active);
  const pendingScope = peekAgentBriefScopeDraftV1(parsedRef);
  const activeScope = readActiveAgentBriefScopeDraftV1(parsedRef);

  useEffect(() => {
    if (goalLocked || !parsedRef || !pendingScope || activeScope) return;
    consumeAgentBriefScopeDraftV1(parsedRef);
  }, [activeScope, goalLocked, parsedRef, pendingScope]);

  const scope = activeScope ?? (goalLocked ? null : pendingScope);
  if (!parsedRef || !scope) return null;
  const followerCount = scope.documentRefIds.length - 1;

  return (
    <section
      aria-label="Project run scope"
      className="mt-2 rounded border border-accent bg-accent-surface p-2"
      data-testid="agent-brief-scope-pill"
      role="group"
    >
      <div className="flex items-start justify-between gap-2">
        <p
          className="break-words text-[12px] font-medium leading-5 text-primary"
          data-testid="agent-brief-scope-summary"
        >
          {followerCount === 0
            ? `Pilot only: this image in “${scope.projectName}”. No other images are in scope.`
            : `Pilot first: this image. Later, you can review a batch recipe against ${String(followerCount)} other ${followerCount === 1 ? 'image' : 'images'} in “${scope.projectName}”. Nothing is queued.`}
        </p>
        <button
          aria-label="Remove project run scope"
          className="focus-ring min-h-11 shrink-0 rounded border border-border bg-panel px-2 text-[11px] text-secondary hover:bg-hover hover:text-primary"
          onClick={() => {
            clearAgentBriefScopeDraftV1(parsedRef);
            onDismiss?.(parsedRef);
            onDismissedFocus?.();
          }}
          type="button"
        >
          Remove
        </button>
      </div>
    </section>
  );
}
