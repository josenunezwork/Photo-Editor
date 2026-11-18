import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { codeOnly } from '@/test/sourceText';
import { AGENT_AUTOPILOT_PROOF_RULE_CEILINGS_V1 } from '@/lib/automation/agent/run/agentAutopilotProofRuleCeilings';

import { LOCAL_REGION_CLEANUP_MAX_REGIONS } from './localRegionCountBound';

describe('marked-region rectangle bound', () => {
  it('pins the reviewed eight-rectangle envelope', () => {
    expect(LOCAL_REGION_CLEANUP_MAX_REGIONS).toBe(8);
  });

  it('uses the shared bound for the marked-region authority ceiling', () => {
    expect(AGENT_AUTOPILOT_PROOF_RULE_CEILINGS_V1['marked-region'])
      .toMatchObject({ maxRegions: LOCAL_REGION_CLEANUP_MAX_REGIONS });
    const ceilings = codeOnly(readFileSync(
      join(process.cwd(), 'src', 'lib', 'automation', 'agent', 'run', 'agentAutopilotProofRuleCeilings.ts'),
      'utf8',
    ));
    expect(ceilings).toContain("from '@/lib/automation/spatial/localRegionCountBound'");
    expect(ceilings).toContain('maxRegions: LOCAL_REGION_CLEANUP_MAX_REGIONS,');
  });
});
