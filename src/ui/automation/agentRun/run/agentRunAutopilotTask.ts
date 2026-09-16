import type { AgentRunBudgetV1 } from '@/lib/automation/agent/agentRunProtocol';
import type { createAgentAutopilotSettlementLatchV1 } from '@/lib/automation/agent/run/agentAutopilotSettlementPublication';
import {
  AGENT_AUTOPILOT_MAX_MUTATION_ATTEMPTS_V1,
  AGENT_AUTOPILOT_MAX_TURNS_V1,
  AGENT_AUTOPILOT_MAX_VISUAL_OBSERVATIONS_V1,
} from '@/lib/automation/agent/run/agentAutopilotLimits';
import type { AgentAutopilotResolvedRouteV1 } from '@/lib/automation/agent/trust/agentAutopilotTaskGrant';

/*
 * SHAPE2 lane C (2026-09-16) — one autopilot task's in-memory facts and the
 * operational budget every one of them runs under, moved out of
 * `AgentRunWorkspace.tsx` module scope under ADR 0068 §4.4. The grant, the
 * settlement and the limits stay where they are; this module only names the
 * shape the workspace keeps in its ref belt and the frozen budget it arms.
 */

export type AutopilotTaskMetrics = { turns: number; providerObserved: number | null; providerUpper: number; pendingProvider: boolean; visuals: number; successes: number; effectiveMutations: number };
export type AutopilotTaskFacts = { readonly epoch: number; readonly startedAt: number; readonly runId: string; readonly route: AgentAutopilotResolvedRouteV1; readonly metrics: AutopilotTaskMetrics; readonly settlement: ReturnType<typeof createAgentAutopilotSettlementLatchV1> };

export const AGENT_AUTOPILOT_OPERATIONAL_BUDGET: AgentRunBudgetV1 = Object.freeze({
  maxMutations: AGENT_AUTOPILOT_MAX_MUTATION_ATTEMPTS_V1,
  maxTurns: AGENT_AUTOPILOT_MAX_TURNS_V1,
  maxVisualObservations: AGENT_AUTOPILOT_MAX_VISUAL_OBSERVATIONS_V1,
});
