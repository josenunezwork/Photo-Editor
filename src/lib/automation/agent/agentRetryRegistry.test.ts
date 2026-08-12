import { describe, expect, it } from 'vitest';
import { AGENT_RETRY_CODES, AGENT_RETRY_REGISTRY, isTerminalAgentFailure, retryMetadataForAgentFailure } from './agentRetryRegistry';
import { AGENT_PROVIDER_REJECTION_CODES_V1, classifyAgentProviderRejectionV1 } from './agentProviderTurn';

describe('retry registry', () => {
  it('contains exactly one Gaussian alias correction with its complete rule', () => {
    expect(AGENT_RETRY_CODES).toEqual(['gaussian-alias-mismatch']);
    expect(AGENT_RETRY_REGISTRY['gaussian-alias-mismatch']).toEqual({ code: 'gaussian-alias-mismatch', stage: 'provider-terminal-validation', stateless: true, maxAttempts: 1, correctionCode: 'use-gaussian-blur', allowedTool: 'gimpshop.manage_effect' });
  });

  it('classifies only the exact code as non-terminal', () => {
    expect(retryMetadataForAgentFailure('gaussian-alias-mismatch')).not.toBeNull();
    for (const failure of [undefined, null, 0, {}, 'unknown', 'invalid-arguments', 'stale', 'stale-after-mutation', 'consent', 'budget-exhausted', 'authority', 'commit-uncertain', 'spatial', 'regional-gaussian-blur']) expect(isTerminalAgentFailure(failure)).toBe(true);
  });

  // The registry used to have zero importers while `agentProviderTurn.ts`
  // restated the same policy as a literal. This is the seam that keeps the two
  // from being two sources of truth again: the provider classifier's verdict is
  // the registry's verdict, for every code in the provider's closed taxonomy.
  it('is what the provider rejection classifier actually consults', () => {
    for (const code of AGENT_PROVIDER_REJECTION_CODES_V1) {
      const rejection = classifyAgentProviderRejectionV1(code);
      expect(rejection.retryable).toBe(!isTerminalAgentFailure(code));
      expect(rejection.correctionInstruction === null).toBe(isTerminalAgentFailure(code));
    }
    expect(classifyAgentProviderRejectionV1('gaussian-alias-mismatch').retryable).toBe(true);
    expect(classifyAgentProviderRejectionV1('invalid-arguments').retryable).toBe(false);
  });
});
