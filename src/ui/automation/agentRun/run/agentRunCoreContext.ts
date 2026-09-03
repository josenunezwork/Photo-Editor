import { createContext, useContext, type MutableRefObject } from 'react';

import type { AgentRunSourceV1 } from '@/lib/automation/agent/local/agentLocalPlanner';

import type {
  AgentRunFocusTarget,
  PendingPlanReview,
} from '@/ui/automation/agentRun/AgentRunWorkspace';
import type { FocusHandoffs } from '@/ui/automation/agentRun/workspace/focusHandoff';
import type { AgentRunStage, PendingProposalReview } from '@/ui/automation/agentRun/workspace/types';

/**
 * AX2 — the run core: the facts every Agent Run region already reads.
 *
 * The invariant this module owns: a region reads live run state without the
 * workspace naming that region. Membership of this interface is not taste —
 * a field belongs here only if all three of intake/stream/decision already
 * receive it, identically typed, from the same identifier at the call site.
 * An eleventh field is a workspace-lane change and needs that same evidence.
 *
 * Two rules the provider side must keep (see the assembly in
 * `AgentRunWorkspace.tsx`):
 *
 * - The published value object is created fresh on every workspace render and
 *   is never memoised or otherwise stabilised. No region below the workspace
 *   is memo-wrapped, so a fresh object per render is render-for-render
 *   identical to the prop drilling it replaces — while a value registered
 *   once would freeze every consumer, the catalogued failure in
 *   `docs/agents/e2e-discipline.md` §3 entry 6.
 * - The two ref fields keep their existing semantics: stable identities whose
 *   `.current` is read the same way the drilled props were read. Anything a
 *   region must react to as it changes is a value field, never a ref.
 */
export interface AgentRunCoreV1 {
  readonly activeRunSource: AgentRunSourceV1;
  readonly controllerRef: MutableRefObject<AbortController | null>;
  readonly focus: FocusHandoffs<AgentRunFocusTarget>;
  readonly pendingPlanReview: PendingPlanReview | null;
  readonly pendingProposalReview: PendingProposalReview | null;
  readonly rendererRecoveryRequired: boolean;
  readonly runIdRef: MutableRefObject<string | null>;
  readonly spatialGoal: boolean;
  readonly stage: AgentRunStage;
  readonly statusCode: string;
}

export const AgentRunCoreContext = createContext<AgentRunCoreV1 | null>(null);

export function useAgentRunCore(): AgentRunCoreV1 {
  const value = useContext(AgentRunCoreContext);
  if (!value)
    throw new Error(
      'useAgentRunCore must be used inside the Agent Run workspace.',
    );
  return value;
}
