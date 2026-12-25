/**
 * The durable, counts-only terminal projection of an Autopilot task.
 *
 * This is deliberately a receipt projection, never a grant or recovery
 * mechanism. It contains no goal, provider reply, key, preview, pixel, or
 * executable proof, so parsing it cannot recreate Autopilot authority.
 */
export const AGENT_AUTOPILOT_SETTLEMENT_VERSION_V1 = 'agent-autopilot-settlement-v1' as const;
export const AGENT_AUTOPILOT_AUTHORIZATION_BASIS_V1 = 'autopilot-initial-submit' as const;
export const AGENT_AUTOPILOT_TERMINAL_OUTCOMES_V1 = ['created', 'partial', 'unsupported', 'stopped', 'budget', 'failed', 'uncertain'] as const;
export type AgentAutopilotTerminalOutcomeV1 = typeof AGENT_AUTOPILOT_TERMINAL_OUTCOMES_V1[number];
export const AGENT_AUTOPILOT_FINAL_EVIDENCE_V1 = ['completed-verified', 'edit-checkpoint', 'none'] as const;
export type AgentAutopilotFinalEvidenceV1 = typeof AGENT_AUTOPILOT_FINAL_EVIDENCE_V1[number];

export const AGENT_AUTOPILOT_SETTLEMENT_LIMITS_V1 = Object.freeze({
  maxElapsedMs: 6 * 60_000,
  maxMutationAttempts: 8,
  maxProviderRequests: 48,
  maxTurns: 24,
  maxVisualObservations: 12,
});

export interface AgentAutopilotSettlementCountsV1 {
  readonly elapsedMs: number;
  readonly mutationAttempts: number;
  readonly provenMutationSuccesses: number;
  /** Null means dispatch observation itself became unavailable during teardown. */
  readonly providerRequestsObserved: number | null;
  /** Null means the transport could not establish a tighter observed bound. */
  readonly providerRequestsUpperBound: number | null;
  readonly turns: number;
  readonly visualObservations: number;
}

export interface AgentAutopilotSettlementV1 {
  readonly version: typeof AGENT_AUTOPILOT_SETTLEMENT_VERSION_V1;
  readonly authorizationBasis: typeof AGENT_AUTOPILOT_AUTHORIZATION_BASIS_V1;
  readonly outputDocumentId: string | null;
  readonly outcome: AgentAutopilotTerminalOutcomeV1;
  readonly counts: AgentAutopilotSettlementCountsV1;
  readonly finalEvidence: AgentAutopilotFinalEvidenceV1;
}

const OUTCOMES = new Set<string>(AGENT_AUTOPILOT_TERMINAL_OUTCOMES_V1);
const EVIDENCE = new Set<string>(AGENT_AUTOPILOT_FINAL_EVIDENCE_V1);
const OWN = Object.prototype.hasOwnProperty;
const DOCUMENT_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/;

function exactRecord(value: unknown, keys: readonly string[]): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) return null;
  if (Object.getOwnPropertySymbols(value).length !== 0) return null;
  const actual = Object.keys(value);
  if (actual.length !== keys.length || !actual.every((key) => keys.includes(key))) return null;
  for (const key of actual) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !OWN.call(descriptor, 'value')) return null;
  }
  return value as Record<string, unknown>;
}

function value(record: Record<string, unknown> | null, key: string): unknown {
  const descriptor = record && Object.getOwnPropertyDescriptor(record, key);
  return descriptor && descriptor.enumerable && OWN.call(descriptor, 'value') ? descriptor.value : undefined;
}

function integer(value_: unknown, maximum: number): number | null {
  return typeof value_ === 'number' && Number.isSafeInteger(value_) && value_ >= 0 && value_ <= maximum ? value_ : null;
}

function frozen<T extends object>(value_: T): Readonly<T> {
  return Object.freeze(Object.assign(Object.create(null), value_)) as Readonly<T>;
}

/**
 * Strictly projects the terminal facts the existing local run history may
 * retain. It intentionally cannot carry a continuation seed or any data that
 * would be meaningful to a provider.
 */
export function projectAgentAutopilotSettlementV1(value_: unknown): AgentAutopilotSettlementV1 | null {
  try {
    const source = exactRecord(value_, ['version', 'authorizationBasis', 'outputDocumentId', 'outcome', 'counts', 'finalEvidence']);
    if (!source
      || value(source, 'version') !== AGENT_AUTOPILOT_SETTLEMENT_VERSION_V1
      || value(source, 'authorizationBasis') !== AGENT_AUTOPILOT_AUTHORIZATION_BASIS_V1) return null;
    const outputDocumentId = value(source, 'outputDocumentId');
    if (outputDocumentId !== null && (typeof outputDocumentId !== 'string' || !DOCUMENT_ID.test(outputDocumentId))) return null;
    const outcomeValue = value(source, 'outcome');
    const finalEvidenceValue = value(source, 'finalEvidence');
    if (typeof outcomeValue !== 'string' || !OUTCOMES.has(outcomeValue) || typeof finalEvidenceValue !== 'string' || !EVIDENCE.has(finalEvidenceValue)) return null;
    if ((outcomeValue === 'created' || outcomeValue === 'partial') && outputDocumentId === null) return null;
    if (outcomeValue === 'uncertain' && finalEvidenceValue !== 'none') return null;

    const counts = exactRecord(value(source, 'counts'), ['elapsedMs', 'mutationAttempts', 'provenMutationSuccesses', 'providerRequestsObserved', 'providerRequestsUpperBound', 'turns', 'visualObservations']);
    const elapsedMs = integer(value(counts, 'elapsedMs'), AGENT_AUTOPILOT_SETTLEMENT_LIMITS_V1.maxElapsedMs);
    const mutationAttempts = integer(value(counts, 'mutationAttempts'), AGENT_AUTOPILOT_SETTLEMENT_LIMITS_V1.maxMutationAttempts);
    const provenMutationSuccesses = integer(value(counts, 'provenMutationSuccesses'), AGENT_AUTOPILOT_SETTLEMENT_LIMITS_V1.maxMutationAttempts);
    const observedRaw = value(counts, 'providerRequestsObserved');
    const providerRequestsObserved = observedRaw === null ? null : integer(observedRaw, AGENT_AUTOPILOT_SETTLEMENT_LIMITS_V1.maxProviderRequests);
    const upperRaw = value(counts, 'providerRequestsUpperBound');
    const providerRequestsUpperBound = upperRaw === null ? null : integer(upperRaw, AGENT_AUTOPILOT_SETTLEMENT_LIMITS_V1.maxProviderRequests);
    const turns = integer(value(counts, 'turns'), AGENT_AUTOPILOT_SETTLEMENT_LIMITS_V1.maxTurns);
    const visualObservations = integer(value(counts, 'visualObservations'), AGENT_AUTOPILOT_SETTLEMENT_LIMITS_V1.maxVisualObservations);
    if (elapsedMs === null || mutationAttempts === null || provenMutationSuccesses === null || providerRequestsObserved === null && observedRaw !== null || providerRequestsUpperBound === null && upperRaw !== null || turns === null || visualObservations === null) return null;
    if (provenMutationSuccesses > mutationAttempts || providerRequestsUpperBound !== null && providerRequestsObserved !== null && providerRequestsObserved > providerRequestsUpperBound) return null;
    return frozen({
      version: AGENT_AUTOPILOT_SETTLEMENT_VERSION_V1,
      authorizationBasis: AGENT_AUTOPILOT_AUTHORIZATION_BASIS_V1,
      outputDocumentId,
      outcome: outcomeValue as AgentAutopilotTerminalOutcomeV1,
      counts: frozen({ elapsedMs, mutationAttempts, provenMutationSuccesses, providerRequestsObserved, providerRequestsUpperBound, turns, visualObservations }),
      finalEvidence: finalEvidenceValue as AgentAutopilotFinalEvidenceV1,
    });
  } catch {
    return null;
  }
}
