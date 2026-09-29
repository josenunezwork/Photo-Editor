import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const POLICY = readFileSync(fileURLToPath(new URL('../agentExecutionPolicy.ts', import.meta.url)), 'utf8');
const LEXICON = readFileSync(fileURLToPath(new URL('./agentLocalPlannerLexicon.ts', import.meta.url)), 'utf8');

function sourceAfter(source: string, declaration: string): string {
  const start = source.indexOf(declaration);
  expect(start, declaration).toBeGreaterThanOrEqual(0);
  return source.slice(start, source.indexOf('\n}', start) + 2);
}

describe('local compound positive grammar pin', () => {
  it('mirrors execution policy normalization and every positive-screen guard without importing policy at runtime', () => {
    const policyPositive = sourceAfter(POLICY, 'function normalizedPositiveGoal(');
    const localClassifier = sourceAfter(LEXICON, 'export function classifyAgentLocalPlannerMatchedCompoundV1(');
    expect(localClassifier).toContain('normalizeAgentLocalPlannerGoalTextV1(goal)');
    const policyNormalizer = sourceAfter(POLICY, 'function normalizedPositiveGoal(');
    const localNormalizer = sourceAfter(LEXICON, 'export function normalizeAgentLocalPlannerGoalTextV1(');
    for (const step of [
      ".normalize('NFKC')",
      ".toLocaleLowerCase('en-US')",
      ".replace(/_/gu, ' ')",
      ".replace(/([\\p{L}])-([\\p{L}])/gu, '$1 $2')",
      '.trim()',
    ]) {
      expect(policyNormalizer).toContain(step);
      expect(localNormalizer).toContain(step);
    }
    expect(localClassifier).toContain("normalized.includes('?')");
    expect(policyPositive).toContain('goalHasInterrogativeModal');
    expect(policyPositive).toContain('goalHasMetaInstruction');
    expect(policyPositive).toContain('goalHasDisallowedNegativeConstruction');
    for (const [policyName, localName] of [
      ['function goalHasInterrogativeModal(', 'function compoundGoalHasInterrogativeModalV1('],
      ['function goalHasMetaInstruction(', 'function compoundGoalHasMetaInstructionV1('],
      ['function goalHasDisallowedNegativeConstruction(', 'function compoundGoalHasDisallowedNegativeV1('],
    ]) {
      const policyGuard = sourceAfter(POLICY, policyName);
      const localGuard = sourceAfter(LEXICON, localName);
      expect(localGuard.replace(localName, policyName)).toBe(policyGuard);
    }
    expect(LEXICON).not.toContain("from '@/lib/automation/agent/agentExecutionPolicy'");
  });
});
