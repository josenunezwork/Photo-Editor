/**
 * The closed world of retryable provider-terminal validation failures (D2 /
 * research principle 3: an error must teach the retry).
 *
 * A rule here means `runAgentProviderTurnV1` may spend exactly one stateless
 * corrective dispatch (within the shared two-requests-per-turn cap) re-asking
 * the provider with a fixed corrective instruction instead of failing the
 * turn. Retrying re-runs the SAME closed validation — a rule grants no
 * authority and relaxes no parser; it only decides that a second, corrected
 * provider answer may be *asked for*.
 *
 * Codes absent from this registry stay terminal: consent, policy, budget,
 * stale-after-mutation, commit-uncertain, and provider-output-invalid name
 * harness/state facts a same-turn retry cannot change (their corrective texts
 * still exist in `AGENT_RETRY_CORRECTIONS_V1` for completeness and for the
 * turn that follows).
 */
export const AGENT_RETRY_CODES = [
  'gaussian-alias-mismatch',
  'invalid-tool',
  'invalid-arguments',
  'authority',
  'spatial-authority',
] as const;
export type AgentRetryCode = typeof AGENT_RETRY_CODES[number];

/**
 * What the corrected call may name:
 * - a canonical tool name: only that tool (the Gaussian alias repair);
 * - 'same-tool': the same function the rejected call named — the mistake was
 *   in the arguments, not the choice of tool;
 * - 'any-declared': any declared function — the tool choice itself was wrong.
 */
export type AgentRetryAllowedToolV1 = 'gimpshop.manage_effect' | 'same-tool' | 'any-declared';

export interface AgentRetryRule {
  readonly code: AgentRetryCode;
  readonly stage: 'provider-terminal-validation';
  readonly stateless: true;
  readonly maxAttempts: 1;
  readonly correctionCode: 'use-gaussian-blur' | 'use-declared-tool' | 'fix-argument-shape' | 'remove-authority-claims' | 'route-region-to-review';
  readonly allowedTool: AgentRetryAllowedToolV1;
}

export const AGENT_RETRY_REGISTRY: Readonly<Record<AgentRetryCode, AgentRetryRule>> = Object.freeze({
  'gaussian-alias-mismatch': Object.freeze({
    code: 'gaussian-alias-mismatch',
    stage: 'provider-terminal-validation',
    stateless: true,
    maxAttempts: 1,
    correctionCode: 'use-gaussian-blur',
    allowedTool: 'gimpshop.manage_effect',
  } as const),
  'invalid-tool': Object.freeze({
    code: 'invalid-tool',
    stage: 'provider-terminal-validation',
    stateless: true,
    maxAttempts: 1,
    correctionCode: 'use-declared-tool',
    allowedTool: 'any-declared',
  } as const),
  'invalid-arguments': Object.freeze({
    code: 'invalid-arguments',
    stage: 'provider-terminal-validation',
    stateless: true,
    maxAttempts: 1,
    correctionCode: 'fix-argument-shape',
    allowedTool: 'same-tool',
  } as const),
  authority: Object.freeze({
    code: 'authority',
    stage: 'provider-terminal-validation',
    stateless: true,
    maxAttempts: 1,
    correctionCode: 'remove-authority-claims',
    allowedTool: 'same-tool',
  } as const),
  'spatial-authority': Object.freeze({
    code: 'spatial-authority',
    stage: 'provider-terminal-validation',
    stateless: true,
    maxAttempts: 1,
    correctionCode: 'route-region-to-review',
    allowedTool: 'any-declared',
  } as const),
});

const own = Object.prototype.hasOwnProperty;

export function retryMetadataForAgentFailure(value: unknown): AgentRetryRule | null {
  return typeof value === 'string' && own.call(AGENT_RETRY_REGISTRY, value)
    ? AGENT_RETRY_REGISTRY[value as AgentRetryCode]
    : null;
}

/** Closed-world by design: consent, policy, budget, stale, commit-uncertain,
 * and provider-output-invalid failures remain terminal. */
export function isTerminalAgentFailure(value: unknown): boolean {
  return retryMetadataForAgentFailure(value) === null;
}
