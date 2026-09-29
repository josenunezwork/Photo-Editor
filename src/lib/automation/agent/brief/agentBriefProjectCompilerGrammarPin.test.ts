import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { PROJECT_BRIEF_NEGATIVE_CONSTRUCTION } from './agentBriefProjectCompiler';

const SHARED_GRAMMAR_SOURCE = readFileSync(
  fileURLToPath(new URL('../../core/agentPositiveGoalGrammar.ts', import.meta.url)),
  'utf8',
);

describe('standing project brief goal grammar pin', () => {
  it('pins the local negative-construction screen byte-identically to shared grammar', () => {
    // ADR 0024 / chunk isolation: importing shared grammar here would link
    // the agent-brief compiler to the larger Agent Run execution graph.
    const functionStart = SHARED_GRAMMAR_SOURCE.indexOf(
      'function goalHasDisallowedNegativeConstruction(',
    );
    const functionSource = SHARED_GRAMMAR_SOURCE.slice(
      functionStart,
      SHARED_GRAMMAR_SOURCE.indexOf('\n}', functionStart) + 2,
    );
    const policyLiteral = functionSource.match(/return (\/.*\/u)\.test\(/u)?.[1];

    expect(functionStart).toBeGreaterThanOrEqual(0);
    expect(policyLiteral).toBe(PROJECT_BRIEF_NEGATIVE_CONSTRUCTION.toString());
  });
});
