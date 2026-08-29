import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { PROJECT_BRIEF_NEGATIVE_CONSTRUCTION } from '@/lib/automation/agent/agentBriefProjectCompiler';

const EXECUTION_POLICY_SOURCE = readFileSync(
  fileURLToPath(
    new URL(
      '../../../lib/automation/agent/agentExecutionPolicy.ts',
      import.meta.url,
    ),
  ),
  'utf8',
);

describe('standing project brief goal grammar pin', () => {
  it('pins the local negative-construction screen byte-identically to execution policy', () => {
    // ADR 0024 / chunk isolation: importing execution policy here would link
    // the agent-brief compiler to the larger Agent Run execution graph.
    const functionStart = EXECUTION_POLICY_SOURCE.indexOf(
      'function goalHasDisallowedNegativeConstruction(',
    );
    const functionSource = EXECUTION_POLICY_SOURCE.slice(
      functionStart,
      EXECUTION_POLICY_SOURCE.indexOf('\n}', functionStart) + 2,
    );
    const policyLiteral = functionSource.match(/return (\/.*\/u)\.test\(/u)?.[1];

    expect(functionStart).toBeGreaterThanOrEqual(0);
    expect(policyLiteral).toBe(PROJECT_BRIEF_NEGATIVE_CONSTRUCTION.toString());
  });
});
