import { describe, expect, it } from 'vitest';
import {
  AGENT_AUTOPILOT_AUTHORIZATION_BASIS_V1,
  AGENT_AUTOPILOT_SETTLEMENT_VERSION_V1,
  projectAgentAutopilotSettlementV1,
  type AgentAutopilotSettlementV1,
} from './agentAutopilotSettlement';

function valid(): AgentAutopilotSettlementV1 {
  return {
    version: AGENT_AUTOPILOT_SETTLEMENT_VERSION_V1,
    authorizationBasis: AGENT_AUTOPILOT_AUTHORIZATION_BASIS_V1,
    outputDocumentId: 'document-output-7',
    outcome: 'created',
    counts: { elapsedMs: 4_000, mutationAttempts: 2, provenMutationSuccesses: 2, providerRequestsObserved: 3, providerRequestsUpperBound: 4, turns: 2, visualObservations: 2 },
    finalEvidence: 'completed-verified',
  };
}

describe('Autopilot settlement V1', () => {
  it('projects frozen factual terminal counters without authority material', () => {
    const settlement = projectAgentAutopilotSettlementV1(valid());
    expect(settlement).toMatchObject({ authorizationBasis: 'autopilot-initial-submit', outputDocumentId: 'document-output-7', outcome: 'created' });
    expect(Object.isFrozen(settlement)).toBe(true);
    expect(Object.keys(settlement!)).toEqual(['version', 'authorizationBasis', 'outputDocumentId', 'outcome', 'counts', 'finalEvidence']);
  });

  it('allows a pre-output stopped result and unknown tighter request bound', () => {
    const input = { ...valid(), outputDocumentId: null, outcome: 'stopped' as const, counts: { ...valid().counts, providerRequestsUpperBound: null } };
    expect(projectAgentAutopilotSettlementV1({ ...input, counts: { ...input.counts, providerRequestsObserved: null } })).toMatchObject({ outcome: 'stopped', outputDocumentId: null, counts: { providerRequestsObserved: null } });
  });

  it('rejects hidden prompt, provider, grant, and pixel-shaped receipt fields', () => {
    for (const forbidden of ['prompt', 'providerResponse', 'providerKey', 'grant', 'pixels', 'keep', 'taste', 'trust']) {
      expect(projectAgentAutopilotSettlementV1({ ...valid(), [forbidden]: 'secret' })).toBeNull();
    }
  });

  it('rejects impossible counter relations, invalid terminal evidence, and recovery-shaped records', () => {
    expect(projectAgentAutopilotSettlementV1({ ...valid(), counts: { ...valid().counts, provenMutationSuccesses: 3 } })).toBeNull();
    expect(projectAgentAutopilotSettlementV1({ ...valid(), counts: { ...valid().counts, providerRequestsObserved: 5, providerRequestsUpperBound: 4 } })).toBeNull();
    expect(projectAgentAutopilotSettlementV1({ ...valid(), outcome: 'uncertain', finalEvidence: 'edit-checkpoint' })).toBeNull();
    expect(projectAgentAutopilotSettlementV1({ ...valid(), outputDocumentId: null })).toBeNull();
  });

  it('fails closed for accessors and inherited values', () => {
    const inherited = Object.create(valid()) as Record<string, unknown>;
    expect(projectAgentAutopilotSettlementV1(inherited)).toBeNull();
    const accessor = valid() as unknown as Record<string, unknown>;
    Object.defineProperty(accessor, 'outcome', { enumerable: true, get: () => 'created' });
    expect(projectAgentAutopilotSettlementV1(accessor)).toBeNull();
  });
});
