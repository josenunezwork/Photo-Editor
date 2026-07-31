import { describe, expect, it } from 'vitest';
import { AGENT_RETRY_CODES, AGENT_RETRY_REGISTRY, isTerminalAgentFailure, retryMetadataForAgentFailure } from './agentRetryRegistry';

describe('retry registry', () => {
  it('contains exactly one Gaussian alias correction with its complete rule', () => {
    expect(AGENT_RETRY_CODES).toEqual(['gaussian-alias-mismatch']);
    expect(AGENT_RETRY_REGISTRY['gaussian-alias-mismatch']).toEqual({ code: 'gaussian-alias-mismatch', stage: 'provider-terminal-validation', stateless: true, maxAttempts: 1, correctionCode: 'use-gaussian-blur', allowedTool: 'gimpshop.manage_effect' });
  });

  it('classifies only the exact code as non-terminal', () => {
    expect(retryMetadataForAgentFailure('gaussian-alias-mismatch')).not.toBeNull();
    for (const failure of [undefined, null, 0, {}, 'unknown', 'invalid-arguments', 'stale', 'stale-after-mutation', 'consent', 'budget-exhausted', 'authority', 'commit-uncertain', 'spatial', 'regional-gaussian-blur']) expect(isTerminalAgentFailure(failure)).toBe(true);
  });
});
