/**
 * The operational limits for Agent Run.  The protocol remains the single
 * source of the numeric limits; this module owns how the client applies them.
 */
import {
  AGENT_RUN_DEFAULT_BUDGET_V1,
  type AgentRunBudgetV1,
} from './agentRunProtocol';

// 30 ms admits 2,000 RPM: half of the 4,000 RPM provider capacity, retaining
// headroom for future concurrent batch work.
export const AGENT_RUN_DISPATCH_MIN_INTERVAL_MS = 30;

export const AGENT_RUN_COST_BUDGET: Readonly<
  Pick<AgentRunBudgetV1, 'maxTurns' | 'maxVisualObservations'>
> = Object.freeze({
  maxTurns: AGENT_RUN_DEFAULT_BUDGET_V1.maxTurns,
  maxVisualObservations: AGENT_RUN_DEFAULT_BUDGET_V1.maxVisualObservations,
});

export const AGENT_RUN_AUTHORITY_BUDGET: Readonly<
  Pick<AgentRunBudgetV1, 'maxMutations'>
> = Object.freeze({
  maxMutations: AGENT_RUN_DEFAULT_BUDGET_V1.maxMutations,
});

export const AGENT_RUN_OPERATIONAL_BUDGET: Readonly<AgentRunBudgetV1> = Object.freeze({
  ...AGENT_RUN_COST_BUDGET,
  ...AGENT_RUN_AUTHORITY_BUDGET,
});

/**
 * An approved plan may replace the ordinary allowance only for the exact next
 * step that matched that plan. Callers derive that match independently from
 * the closed plan grammar; false always fails back to Interactive S.
 */
export function agentRunBudgetForProposalV1(
  activeBudget: Readonly<AgentRunBudgetV1>,
  usesApprovedPlanAllowance: boolean,
): Readonly<AgentRunBudgetV1> {
  return usesApprovedPlanAllowance
    ? activeBudget
    : AGENT_RUN_OPERATIONAL_BUDGET;
}

export const AGENT_RUN_DISPATCH_CANCELLED = 'agent-run-dispatch-cancelled';

/** Waits for the local companion admission interval without retaining a timer after abort. */
export async function waitForAgentRunDispatchSlot(
  lastStartedAt: number | null,
  signal: AbortSignal,
  now: () => number = Date.now,
): Promise<void> {
  if (signal.aborted) throw new Error(AGENT_RUN_DISPATCH_CANCELLED);
  const remaining = Math.max(0, AGENT_RUN_DISPATCH_MIN_INTERVAL_MS - (now() - (lastStartedAt ?? 0)));
  if (remaining === 0) return;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(done, remaining);
    const abort = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      reject(new Error(AGENT_RUN_DISPATCH_CANCELLED));
    };
    function done() {
      signal.removeEventListener('abort', abort);
      resolve();
    }
    signal.addEventListener('abort', abort, { once: true });
  });
}
