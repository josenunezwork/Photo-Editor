import { useEffect, useRef, useState } from "react";

import {
  nextAgentRunNarrationV1,
  type AgentRunNarrationBudgetPressureV1,
  type AgentRunNarrationEventV1,
  type AgentRunNarrationVerdictV1,
} from "@/lib/automation/agent/agentRunNarration";
import type { AgentRunKeyStageV1 } from "@/lib/automation/agent/agentRunKeymap";

/**
 * The Agent Run surface's single polite narration channel.
 *
 * It is mounted for the whole life of the workspace and only its text changes,
 * which is the live-region shape assistive technology actually announces; the
 * panel's other `role="status"` elements arrive together with their content and
 * are therefore visible status rather than reliable narration.
 *
 * A thin renderer over `agentRunNarration`: the module decides what (and
 * whether) to announce, including deduplicating identical consecutive
 * messages, so this component holds no copy and no policy. It never announces
 * provider narration — there is no prop through which model text could reach
 * it.
 */
export function RunNarrationLiveRegion({
  budgetPressure = null,
  proposalPending,
  stage,
  verdict = null,
}: {
  /** Optional: null whenever no budget-pressure HUD is mounted. */
  readonly budgetPressure?: AgentRunNarrationBudgetPressureV1 | null;
  readonly proposalPending: boolean;
  readonly stage: AgentRunKeyStageV1;
  readonly verdict?: AgentRunNarrationVerdictV1 | null;
}) {
  const announcedRef = useRef<AgentRunNarrationEventV1 | null>(null);
  const [narration, setNarration] = useState<{
    readonly event: AgentRunNarrationEventV1;
    readonly message: string;
  } | null>(null);

  useEffect(() => {
    const next = nextAgentRunNarrationV1(announcedRef.current, {
      budgetPressure,
      proposalPending,
      stage,
      verdict,
    });
    // `null` means "nothing new": either the snapshot narrates nothing or it
    // repeats what was already announced. Leaving the text node untouched is
    // what keeps a re-render from re-announcing.
    if (!next) return;
    announcedRef.current = next.event;
    setNarration(next);
  }, [budgetPressure, proposalPending, stage, verdict]);

  return (
    <p
      aria-live="polite"
      className="sr-only"
      data-agent-run-narration={narration?.event ?? undefined}
      role="status"
    >
      {narration?.message ?? ""}
    </p>
  );
}
