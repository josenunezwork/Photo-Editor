/** The only retryable provider-terminal validation error in V1. */
export const AGENT_RETRY_CODES = ['gaussian-alias-mismatch'] as const;
export type AgentRetryCode = typeof AGENT_RETRY_CODES[number];

export interface AgentRetryRule {
  readonly code: 'gaussian-alias-mismatch';
  readonly stage: 'provider-terminal-validation';
  readonly stateless: true;
  readonly maxAttempts: 1;
  readonly correctionCode: 'use-gaussian-blur';
  readonly allowedTool: 'gimpshop.manage_effect';
}

export const AGENT_RETRY_REGISTRY: Readonly<Record<AgentRetryCode, AgentRetryRule>> = Object.freeze({
  'gaussian-alias-mismatch': Object.freeze({
    code: 'gaussian-alias-mismatch',
    stage: 'provider-terminal-validation',
    stateless: true,
    maxAttempts: 1,
    correctionCode: 'use-gaussian-blur',
    allowedTool: 'gimpshop.manage_effect',
  }),
});

const own = Object.prototype.hasOwnProperty;

export function retryMetadataForAgentFailure(value: unknown): AgentRetryRule | null {
  return typeof value === 'string' && own.call(AGENT_RETRY_REGISTRY, value)
    ? AGENT_RETRY_REGISTRY[value as AgentRetryCode]
    : null;
}

/** Closed-world by design: unknown, invalid-argument, stale, consent, budget, authority,
 * commit-uncertain, and spatial failures are all terminal. */
export function isTerminalAgentFailure(value: unknown): boolean {
  return retryMetadataForAgentFailure(value) === null;
}
