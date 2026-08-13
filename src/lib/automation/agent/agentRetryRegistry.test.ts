import { describe, expect, it } from 'vitest';
import { AGENT_RETRY_CODES, AGENT_RETRY_REGISTRY, isTerminalAgentFailure, retryMetadataForAgentFailure } from './agentRetryRegistry';
import { AGENT_PROVIDER_REJECTION_CODES_V1, AGENT_RETRY_CORRECTIONS_V1, classifyAgentProviderRejectionV1 } from './agentProviderTurn';

describe('retry registry', () => {
  it('declares the closed retryable families with complete rules (D2)', () => {
    expect(AGENT_RETRY_CODES).toEqual(['gaussian-alias-mismatch', 'invalid-tool', 'invalid-arguments', 'authority', 'spatial-authority']);
    expect(AGENT_RETRY_REGISTRY['gaussian-alias-mismatch']).toEqual({ code: 'gaussian-alias-mismatch', stage: 'provider-terminal-validation', stateless: true, maxAttempts: 1, correctionCode: 'use-gaussian-blur', allowedTool: 'gimpshop.manage_effect' });
    expect(AGENT_RETRY_REGISTRY['invalid-arguments'].allowedTool).toBe('same-tool');
    expect(AGENT_RETRY_REGISTRY.authority.allowedTool).toBe('same-tool');
    expect(AGENT_RETRY_REGISTRY['invalid-tool'].allowedTool).toBe('any-declared');
    expect(AGENT_RETRY_REGISTRY['spatial-authority'].allowedTool).toBe('any-declared');
    for (const code of AGENT_RETRY_CODES) {
      expect(AGENT_RETRY_REGISTRY[code]).toMatchObject({ code, maxAttempts: 1, stage: 'provider-terminal-validation', stateless: true });
    }
  });

  it('keeps harness/state failures terminal: no same-turn retry can change them', () => {
    for (const failure of [undefined, null, 0, {}, 'unknown', 'stale', 'stale-after-mutation', 'consent', 'policy', 'budget', 'budget-exhausted', 'commit-uncertain', 'provider-output-invalid', 'spatial', 'regional-gaussian-blur']) {
      expect(isTerminalAgentFailure(failure)).toBe(true);
    }
    for (const code of AGENT_RETRY_CODES) expect(retryMetadataForAgentFailure(code)).not.toBeNull();
  });

  // The registry used to have zero importers while `agentProviderTurn.ts`
  // restated the same policy as a literal. This is the seam that keeps the two
  // from being two sources of truth again: the provider classifier's verdict is
  // the registry's verdict, for every code in the provider's closed taxonomy.
  it('is what the provider rejection classifier actually consults', () => {
    for (const code of AGENT_PROVIDER_REJECTION_CODES_V1) {
      const rejection = classifyAgentProviderRejectionV1(code);
      expect(rejection.retryable).toBe(!isTerminalAgentFailure(code));
      // D2: EVERY family teaches — terminal families included; their teaching
      // reaches the model on the following turn instead of an in-turn retry.
      expect(rejection.correctionInstruction).toBe(AGENT_RETRY_CORRECTIONS_V1[code]);
      expect(rejection.correctionInstruction.length).toBeGreaterThan(40);
    }
    expect(classifyAgentProviderRejectionV1('gaussian-alias-mismatch').retryable).toBe(true);
    expect(classifyAgentProviderRejectionV1('invalid-arguments').retryable).toBe(true);
    expect(classifyAgentProviderRejectionV1('consent').retryable).toBe(false);
  });

  it('teaches the audit-named specifics: stale re-observes, authority explains the constraint', () => {
    expect(AGENT_RETRY_CORRECTIONS_V1['stale-after-mutation']).toContain('Re-observe first');
    expect(AGENT_RETRY_CORRECTIONS_V1.authority).toContain('authority always comes from the local operator');
    expect(AGENT_RETRY_CORRECTIONS_V1['spatial-authority']).toContain('request_agent_review');
  });
});
