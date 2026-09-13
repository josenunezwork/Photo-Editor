import { MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1 } from '@/lib/automation/agent/agentProviderDeclarationBudget';
import type { AgentRunBudgetV1 } from '@/lib/automation/agent/agentRunProtocol';

/**
 * AX8 — the pre-run spend disclosure, in counts the harness already computes.
 *
 * The operator arming a BYO-key run is spending their own provider quota, and
 * the one number the arming card stated was `maxTurns` — a unit of this
 * harness's protocol, not a unit of anything a provider meters. This module
 * states the run's ceiling in the provider's own unit: settled requests.
 *
 * Counts only, deliberately. The app cannot observe what a provider charges —
 * cancellation settles the local turn without knowing whether generation
 * stopped, and image inputs are metered vendor-side — so this shape carries
 * request ceilings and nothing else. Every number is derived from the module
 * that already owns it, never restated as a literal, so a protocol change
 * cannot leave the consent copy quietly wrong.
 */
export interface AgentRunSpendDisclosureV1 {
  /** The outbound-turn ceiling the arming gesture buys. */
  readonly maxTurns: number;
  /**
   * Requests one turn may settle: the initial proposal plus at most one taught
   * corrective, per `MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1`.
   */
  readonly maxProviderRequestsPerTurn: number;
  /** The whole run's request ceiling: turns times the per-turn request cap. */
  readonly maxProviderRequests: number;
}

/**
 * Projects the request ceiling for one run's granted turn budget. Pure, no
 * I/O, no constants of its own; safe for any consent or review surface.
 */
export function projectAgentRunSpendDisclosureV1(
  budget: Readonly<Pick<AgentRunBudgetV1, 'maxTurns'>>,
): AgentRunSpendDisclosureV1 {
  return Object.freeze({
    maxTurns: budget.maxTurns,
    maxProviderRequestsPerTurn: MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1,
    maxProviderRequests:
      budget.maxTurns * MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1,
  });
}
