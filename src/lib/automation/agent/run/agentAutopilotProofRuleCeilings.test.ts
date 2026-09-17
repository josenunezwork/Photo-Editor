import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { codeOnly } from '@/test/sourceText';

import { AGENT_AUTOPILOT_PROOF_RULE_CEILINGS_V1 } from './agentAutopilotProofRuleCeilings';
import {
  AGENT_AUTOPILOT_MAX_ACTIVE_MS_V1,
  AGENT_AUTOPILOT_MAX_MUTATION_ATTEMPTS_V1,
  AGENT_AUTOPILOT_MAX_PROVIDER_REQUESTS_PER_TURN_V1,
  AGENT_AUTOPILOT_MAX_TURNS_V1,
  AGENT_AUTOPILOT_MAX_VISUAL_OBSERVATIONS_V1,
} from './agentAutopilotLimits';
import { AGENT_AUTHORITY_PROFILES } from '@/lib/automation/agent/trust/agentAuthorityProfile';
import { LOCAL_SPATIAL_TREATMENTS } from '@/lib/automation/spatial/localSpatialGoalPreflight';
import { LOCAL_REGION_CLEANUP_MAX_REGIONS } from '@/lib/automation/spatial/localRegionCountBound';
import { SPATIAL_MASK_MAX_COVERAGE } from '@/lib/automation/spatial/spatialMaskStore';
import { SPATIAL_REGIONAL_GAUSSIAN_BLUR_MAX_SOURCE_PIXELS } from '@/lib/automation/spatial/regionalBlurSourceBound';

describe('ADR 0088 per-rung ceilings', () => {
  it('declares every rung exactly once and freezes the table', () => {
    expect(Object.keys(AGENT_AUTOPILOT_PROOF_RULE_CEILINGS_V1)).toEqual(['task', 'each-mutation', 'marked-region', 'checked-local']);
    for (const [rule, ceiling] of Object.entries(AGENT_AUTOPILOT_PROOF_RULE_CEILINGS_V1)) {
      expect(ceiling.rule).toBe(rule);
      expect(Object.isFrozen(ceiling)).toBe(true);
    }
    expect(Object.isFrozen(AGENT_AUTOPILOT_PROOF_RULE_CEILINGS_V1)).toBe(true);
  });

  it('carries each ceiling by identity, never a re-typed copy', () => {
    const task = AGENT_AUTOPILOT_PROOF_RULE_CEILINGS_V1.task;
    expect(task.rule).toBe('task');
    if (task.rule !== 'task') throw new Error('unreachable');
    expect(task.maxTurns).toBe(AGENT_AUTOPILOT_MAX_TURNS_V1);
    expect(task.maxProviderRequestsPerTurn).toBe(AGENT_AUTOPILOT_MAX_PROVIDER_REQUESTS_PER_TURN_V1);
    expect(task.maxMutationAttempts).toBe(AGENT_AUTOPILOT_MAX_MUTATION_ATTEMPTS_V1);
    expect(task.maxVisualObservations).toBe(AGENT_AUTOPILOT_MAX_VISUAL_OBSERVATIONS_V1);
    expect(task.maxActiveMs).toBe(AGENT_AUTOPILOT_MAX_ACTIVE_MS_V1);

    const watch = AGENT_AUTOPILOT_PROOF_RULE_CEILINGS_V1['each-mutation'];
    const steps = AGENT_AUTOPILOT_PROOF_RULE_CEILINGS_V1['checked-local'];
    if (watch.rule === 'task' || watch.rule === 'marked-region' || steps.rule === 'task' || steps.rule === 'marked-region') throw new Error('unreachable');
    expect(watch.profile).toBe(AGENT_AUTHORITY_PROFILES['interactive-s']);
    expect(steps.profile).toBe(AGENT_AUTHORITY_PROFILES['procedure-m']);

    const region = AGENT_AUTOPILOT_PROOF_RULE_CEILINGS_V1['marked-region'];
    if (region.rule !== 'marked-region') throw new Error('unreachable');
    expect(region.treatments).toBe(LOCAL_SPATIAL_TREATMENTS);
    expect(region.maxRegions).toBe(LOCAL_REGION_CLEANUP_MAX_REGIONS);
    expect(region.maxCoverage).toBe(SPATIAL_MASK_MAX_COVERAGE);
    expect(region.maxRegionalBlurSourcePixels).toBe(SPATIAL_REGIONAL_GAUSSIAN_BLUR_MAX_SOURCE_PIXELS);
  });

  it('keeps the ADR 0008 profile budgets verbatim under the rungs that borrow them', () => {
    expect(AGENT_AUTHORITY_PROFILES['interactive-s']).toMatchObject({ maxMutations: 4, maxTurns: 20, proofRule: 'each-mutation' });
    expect(AGENT_AUTHORITY_PROFILES['procedure-m']).toMatchObject({ maxMilestoneSpan: 4, maxMutations: 16, proofRule: 'checked-local' });
  });

  it('states no ceiling as a literal of its own, in code but not in prose', () => {
    const source = readFileSync(join(process.cwd(), 'src', 'lib', 'automation', 'agent', 'run', 'agentAutopilotProofRuleCeilings.ts'), 'utf8');
    // A digit that does not continue an identifier (`…_V1`) is a literal. The
    // code half must carry every ceiling by import — the rectangle count
    // included, now that it has a `lib/` home — so it holds no literal at all.
    expect(codeOnly(source)).not.toMatch(/(?<![A-Za-z0-9_$])\d/u);
    expect(source).not.toMatch(/LOCAL_REGION_CLEANUP_MAX_REGIONS` in the region UI model/u);
  });
});
