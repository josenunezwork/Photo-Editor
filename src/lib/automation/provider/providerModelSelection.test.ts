import { describe, expect, it } from 'vitest';

import {
  AUTOMATION_PROVIDERS,
  assertProviderModelMatch,
  providerModelMismatch,
  type AutomationProvider,
} from './providerModelSelection';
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

  it('rejects Anthropic model ids under the other two vendors, and vice versa', () => {
    expect(providerModelMismatch('gemini', 'claude-opus-5')).toContain('use --provider anthropic');
    expect(providerModelMismatch('openai', 'claude-sonnet-5')).toContain('use --provider anthropic');
    expect(providerModelMismatch('anthropic', 'gpt-5-mini')).toContain('use --provider openai');
    expect(providerModelMismatch('anthropic', 'o3-mini')).toContain('use --provider openai');
    expect(providerModelMismatch('anthropic', 'gemini-3.6-flash')).toContain('use --provider gemini');
  });

  it('allows Anthropic models and unbranded hosted names under the Anthropic arm', () => {
    expect(providerModelMismatch('anthropic', 'claude-opus-5')).toBeNull();
    expect(providerModelMismatch('anthropic', 'claude-haiku-4-5')).toBeNull();
    // An unbranded name is a hosted alias, not a vendor mistake — the guard is
    // vendor-shaped, never an allowlist of known model ids.
    expect(providerModelMismatch('anthropic', 'hosted-custom-model')).toBeNull();
    expect(providerModelMismatch('anthropic', undefined)).toBeNull();
    expect(providerModelMismatch('anthropic', '   ')).toBeNull();
  });

  /**
   * A vendor prefix must never be readable as belonging to two vendors at once.
   * If a future arm's regex overlapped an existing one, both directions would
   * report a mismatch and the guard would refuse a legitimate pairing.
   */
  it('classifies each vendor prefix under exactly one provider', () => {
    const models: Readonly<Record<AutomationProvider, string>> = {
      anthropic: 'claude-opus-5',
      gemini: 'gemini-3.6-flash',
      openai: 'gpt-5-mini',
    };
    expect([...AUTOMATION_PROVIDERS].sort()).toEqual(Object.keys(models).sort());
    for (const owner of AUTOMATION_PROVIDERS) {
      for (const provider of AUTOMATION_PROVIDERS) {
        const mismatch = providerModelMismatch(provider, models[owner]);
        if (provider === owner) expect(mismatch).toBeNull();
        else expect(mismatch).toContain('use --provider ' + owner);
      }
    }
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
