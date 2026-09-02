import { useEffect, useRef, useState } from 'react';

import {
  agentRunAttentionReasonV1,
  nextAgentRunNarrationV1,
  type AgentRunNarrationBudgetPressureV1,
  type AgentRunNarrationContinuationV1,
  type AgentRunNarrationEventV1,
  type AgentRunNarrationVerdictV1,
} from '@/lib/automation/agent/run/agentRunNarration';
import type { AgentRunKeyStageV1 } from '@/lib/automation/agent/run/agentRunKeymap';
import type { AgentRunSourceV1 } from '@/lib/automation/agent/local/agentLocalPlanner';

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
  continuation = null,
  milestoneReviewPending = false,
  planReviewPending = false,
  proposalPending,
  repairOfferPending = false,
  runSource = 'gemini',
  stage,
  verdict = null,
}: {
  /** Optional: null whenever no budget-pressure HUD is mounted. */
  readonly budgetPressure?: AgentRunNarrationBudgetPressureV1 | null;
  /** Why a terminal run ended, when a continuation is offered. */
  readonly continuation?: AgentRunNarrationContinuationV1 | null;
  readonly milestoneReviewPending?: boolean;
  readonly planReviewPending?: boolean;
  readonly proposalPending: boolean;
  readonly repairOfferPending?: boolean;
  readonly runSource?: AgentRunSourceV1;
  readonly stage: AgentRunKeyStageV1;
  readonly verdict?: AgentRunNarrationVerdictV1 | null;
}) {
  const announcedRef = useRef<AgentRunNarrationEventV1 | null>(null);
  const announcedSourceRef = useRef<AgentRunSourceV1 | null>(null);
  const [narration, setNarration] = useState<{
    readonly event: AgentRunNarrationEventV1;
    readonly message: string;
  } | null>(null);

  useEffect(() => {
    // The same closed event can have materially different transfer copy for a
    // provider turn and an on-device turn. Source changes therefore start a
    // fresh deduplication lineage even when the visible stage is unchanged.
    const previousEvent =
      announcedSourceRef.current === runSource ? announcedRef.current : null;
    const next = nextAgentRunNarrationV1(previousEvent, {
      budgetPressure,
      continuation,
      milestoneReviewPending,
      planReviewPending,
      proposalPending,
      repairOfferPending,
      runSource,
      stage,
      verdict,
    });
    // `null` means "nothing new": either the snapshot narrates nothing or it
    // repeats what was already announced. Leaving the text node untouched is
    // what keeps a re-render from re-announcing.
    if (!next) return;
    announcedRef.current = next.event;
    announcedSourceRef.current = runSource;
    setNarration(next);
  }, [
    budgetPressure,
    continuation,
    milestoneReviewPending,
    planReviewPending,
    proposalPending,
    repairOfferPending,
    runSource,
    stage,
    verdict,
  ]);

  // AX12: the attention stamp tracks the *current* snapshot, so it is computed
  // in render rather than stored beside the deduplicated announcement — an
  // announcement is a transition, but "waiting on you" is a state. It reads
  // the identical `AgentRunNarrationInputV1` snapshot the effect narrates, and
  // derives through the same event derivation, so the stamp and the
  // announcement can never disagree about whether the run is waiting.
  const attention = agentRunAttentionReasonV1({
    budgetPressure,
    continuation,
    milestoneReviewPending,
    planReviewPending,
    proposalPending,
    repairOfferPending,
    runSource,
    stage,
    verdict,
  });

  return (
    <p
      aria-live="polite"
      className="sr-only"
      data-agent-run-attention={attention ?? undefined}
      data-agent-run-narration={narration?.event ?? undefined}
      role="status"
    >
      {narration?.message ?? ''}
    </p>
  );
}
