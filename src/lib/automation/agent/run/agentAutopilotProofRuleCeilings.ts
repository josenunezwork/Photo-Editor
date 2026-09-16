/**
 * ADR 0088's per-rung ceilings for the Autopilot task grant's declared proof rule.
 *
 * Every number here is the *same object or value* as the constant that already
 * governs the rung — nothing is re-typed, so a ceiling cannot drift from the
 * fence that enforces it. This table declares; enforcement stays where it
 * already lives (`agentAutopilotTaskGrant.ts` for `task`, the authority profiles
 * for `each-mutation` and `checked-local`, the spatial mask store and the blur
 * source bound for `marked-region`). `agentAutopilotProofRuleCeilings.test.ts`
 * pins the identity; adding a number here instead of importing one breaks it.
 */
import {
  AGENT_AUTOPILOT_MAX_ACTIVE_MS_V1,
  AGENT_AUTOPILOT_MAX_MUTATION_ATTEMPTS_V1,
  AGENT_AUTOPILOT_MAX_PROVIDER_REQUESTS_PER_TURN_V1,
  AGENT_AUTOPILOT_MAX_TURNS_V1,
  AGENT_AUTOPILOT_MAX_VISUAL_OBSERVATIONS_V1,
} from './agentAutopilotLimits';
import { AGENT_AUTHORITY_PROFILES, type AgentAuthorityProfile } from '@/lib/automation/agent/trust/agentAuthorityProfile';
import type { AgentAutopilotProofRuleV1 } from '@/lib/automation/agent/trust/agentAutopilotTaskGrant';
import { LOCAL_SPATIAL_TREATMENTS, type LocalSpatialTreatment } from '@/lib/automation/spatial/localSpatialGoalPreflight';
import { SPATIAL_MASK_MAX_COVERAGE } from '@/lib/automation/spatial/spatialMaskStore';
import { SPATIAL_REGIONAL_GAUSSIAN_BLUR_MAX_SOURCE_PIXELS } from '@/lib/automation/spatial/regionalBlurSourceBound';

export type AgentAutopilotProofRuleCeilingV1 =
  | Readonly<{
    rule: 'task';
    maxTurns: typeof AGENT_AUTOPILOT_MAX_TURNS_V1;
    maxProviderRequestsPerTurn: typeof AGENT_AUTOPILOT_MAX_PROVIDER_REQUESTS_PER_TURN_V1;
    maxMutationAttempts: typeof AGENT_AUTOPILOT_MAX_MUTATION_ATTEMPTS_V1;
    maxVisualObservations: typeof AGENT_AUTOPILOT_MAX_VISUAL_OBSERVATIONS_V1;
    maxActiveMs: typeof AGENT_AUTOPILOT_MAX_ACTIVE_MS_V1;
  }>
  | Readonly<{ rule: 'each-mutation' | 'checked-local'; profile: AgentAuthorityProfile }>
  | Readonly<{
    rule: 'marked-region';
    treatments: readonly LocalSpatialTreatment[];
    maxCoverage: typeof SPATIAL_MASK_MAX_COVERAGE;
    maxRegionalBlurSourcePixels: typeof SPATIAL_REGIONAL_GAUSSIAN_BLUR_MAX_SOURCE_PIXELS;
  }>;

export const AGENT_AUTOPILOT_PROOF_RULE_CEILINGS_V1: Readonly<Record<AgentAutopilotProofRuleV1, AgentAutopilotProofRuleCeilingV1>> = Object.freeze({
  'task': Object.freeze({
    rule: 'task',
    maxTurns: AGENT_AUTOPILOT_MAX_TURNS_V1,
    maxProviderRequestsPerTurn: AGENT_AUTOPILOT_MAX_PROVIDER_REQUESTS_PER_TURN_V1,
    maxMutationAttempts: AGENT_AUTOPILOT_MAX_MUTATION_ATTEMPTS_V1,
    maxVisualObservations: AGENT_AUTOPILOT_MAX_VISUAL_OBSERVATIONS_V1,
    maxActiveMs: AGENT_AUTOPILOT_MAX_ACTIVE_MS_V1,
  }),
  'each-mutation': Object.freeze({ rule: 'each-mutation', profile: AGENT_AUTHORITY_PROFILES['interactive-s'] }),
  // The rectangle count bound (≤ 8) has no module under `lib/`: it is
  // `LOCAL_REGION_CLEANUP_MAX_REGIONS` in the region UI model, which milestone
  // M2 re-hosts. Re-typing 8 here would be the drift this table exists to
  // prevent, so the count is declared where it is enforced until then.
  'marked-region': Object.freeze({
    rule: 'marked-region',
    treatments: LOCAL_SPATIAL_TREATMENTS,
    maxCoverage: SPATIAL_MASK_MAX_COVERAGE,
    maxRegionalBlurSourcePixels: SPATIAL_REGIONAL_GAUSSIAN_BLUR_MAX_SOURCE_PIXELS,
  }),
  'checked-local': Object.freeze({ rule: 'checked-local', profile: AGENT_AUTHORITY_PROFILES['procedure-m'] }),
});
