import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const GRAMMAR = readFileSync(fileURLToPath(new URL('../../core/agentPositiveGoalGrammar.ts', import.meta.url)), 'utf8');
const POLICY = readFileSync(fileURLToPath(new URL('../agentExecutionPolicy.ts', import.meta.url)), 'utf8');
const LEXICON = readFileSync(fileURLToPath(new URL('./agentLocalPlannerLexicon.ts', import.meta.url)), 'utf8');

function sourceAfter(source: string, declaration: string): string {
  const start = source.indexOf(declaration);
  expect(start, declaration).toBeGreaterThanOrEqual(0);
  return source.slice(start, source.indexOf('\n}', start) + 2);
}

function sourceHash(source: string, declaration: string): string {
  return createHash('sha256').update(sourceAfter(source, declaration)).digest('hex');
}

describe('local compound positive grammar pin', () => {
  it('uses the exact shared positive grammar without importing execution policy', () => {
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
    expect(GRAMMAR).not.toContain('import ');
    const policyImports = POLICY.match(/import\s*\{([^}]*)\}\s*from '@\/lib\/automation\/core\/agentPositiveGoalGrammar';/u)?.[1];
    for (const [name, hash] of [
      ['goalHasInterrogativeModal', '09d2d8a2e978762a434109e17addb51ae77afcb2531864d73f6798061d7de533'],
      ['goalHasMetaInstruction', 'eeb40556ac3ec1bc54ebb1b3c3152afe2400ff3df11809eac3c332de362ff8f7'],
      ['goalHasDisallowedNegativeConstruction', 'd7b1b21c52600ee6d61c65539ca5771999dd793d7583af164dfa0c5f9ae8575a'],
      ['phrasePattern', 'ab0f7428867cfe81d75184825f8150ccd1226fed5503466c6068deb5cdaeaa40'],
      ['hasDirectCommandClause', 'dac300a34da23e144f47f028b6e7a4a4cccf935f65773926e6856a693d8c1849'],
    ] as const) {
      expect(sourceHash(GRAMMAR, `export function ${name}(`)).toBe(hash);
      expect(policyImports).toContain(`  ${name},`);
      expect(POLICY).not.toContain(`function ${name}(`);
    }
    expect(LEXICON).toContain('from \'@/lib/automation/core/agentPositiveGoalGrammar\'');
    expect(LEXICON).toContain('goalHasInterrogativeModal as compoundGoalHasInterrogativeModalV1');
    expect(LEXICON).toContain('goalHasMetaInstruction as compoundGoalHasMetaInstructionV1');
    expect(LEXICON).toContain('goalHasDisallowedNegativeConstruction as compoundGoalHasDisallowedNegativeV1');
    const lexiconImports = LEXICON.match(/import\s*\{([^}]*)\}\s*from '@\/lib\/automation\/core\/agentPositiveGoalGrammar';/u)?.[1];
    expect(lexiconImports).toContain('  hasDirectCommandClause,');
    expect(LEXICON).not.toContain('function hasDirectCommandClause(');
    for (const name of ['compoundGoalHasInterrogativeModalV1', 'compoundGoalHasMetaInstructionV1', 'compoundGoalHasDisallowedNegativeV1']) {
      expect(localClassifier).toContain(`${name}(normalized)`);
      expect(LEXICON).not.toContain(`function ${name}(`);
    }
    expect(LEXICON).toContain('hasDirectCommandClause(\n          normalizeAgentLocalPlannerGoalTextV1(text),');
    expect(LEXICON).not.toContain("from '@/lib/automation/agent/agentExecutionPolicy'");
  });
});
