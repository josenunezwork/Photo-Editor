import { describe, expect, it } from 'vitest';

import { assertProviderModelMatch, providerModelMismatch } from './providerModelSelection';
import { resolveGeminiPlanningProfile } from './providerDefaults';

describe('provider model selection', () => {
  it('identifies known provider/model mismatches', () => {
    expect(providerModelMismatch('gemini', 'gpt-5-mini')).toContain('use --provider openai');
    expect(providerModelMismatch('openai', 'gemini-3.5-flash-lite')).toContain('use --provider gemini');
  });

  it('allows provider-compatible and unclassified models', () => {
    expect(providerModelMismatch('gemini', 'gemini-3.5-flash-lite')).toBeNull();
    expect(providerModelMismatch('openai', 'gpt-5-mini')).toBeNull();
    expect(providerModelMismatch('openai', 'hosted-custom-model')).toBeNull();
    expect(() => assertProviderModelMatch('gemini', 'gemini-3.5-flash-lite')).not.toThrow();
  });

  it('throws an actionable error for known mismatches', () => {
    expect(() => assertProviderModelMatch('gemini', 'o3-mini')).toThrow('use --provider openai');
  });

  it('keeps explicit fast and reasoning planning budgets with no automatic escalation route', () => {
    expect(resolveGeminiPlanningProfile('fast')).toMatchObject({
      maxOutputTokens: 2048,
      maxRounds: 3,
      model: 'gemini-3.5-flash-lite',
      thinkingLevel: 'minimal',
    });
    expect(resolveGeminiPlanningProfile('reasoning')).toMatchObject({
      maxOutputTokens: 8192,
      maxRounds: 6,
      model: 'gemini-3.6-flash',
      thinkingLevel: 'medium',
    });
  });
});
