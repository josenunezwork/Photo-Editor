import { describe, expect, it } from 'vitest';

import { createAgentAutopilotTaskGrantV1, deriveAgentAutopilotCallProofV1 } from './agentAutopilotTaskGrant';

const source = { generation: 1, id: 'source', revision: 4 };
const output = { generation: 1, id: 'output', revision: 0 };
const sourceObject = {};
const outputObject = {};
const policySnapshot = Object.freeze({});
const base = {
  executionEpoch: 3, initialGoal: 'Make this feel cinematic.', nowMs: 100, operationPolicySnapshot: policySnapshot,
  outputDocument: output, outputDocumentObject: outputObject, proofRule: 'task' as const, providerRecipient: 'configured-provider', runId: 'run-a', runSource: 'gemini', sourceDocument: source, sourceDocumentObject: sourceObject,
};
const call = { arguments: { action: 'add', layer: 'layer-1', op: 'gaussian-blur', params: { stdDevX: 2, stdDevY: 2 }, target: 'layer' }, name: 'gimpshop.manage_effect' };
const proofInput = { actionDigest: 'action-digest', actionId: 'action-1', basedOnObservationDigest: 'observation-digest', executionEpoch: 3, initialGoal: base.initialGoal, nowMs: 101, operationPolicySnapshot: base.operationPolicySnapshot, outputDocument: output, outputDocumentObject: outputObject, providerRecipient: 'configured-provider', runId: 'run-a', runSource: 'gemini', sourceDocument: source, sourceDocumentObject: sourceObject, toolCall: call };

describe('Agent Autopilot task grants', () => {

  it('reserves one exact response action even across preview attempts', () => {
    const grant = createAgentAutopilotTaskGrantV1(base)!;
    expect(deriveAgentAutopilotCallProofV1(grant, proofInput)).not.toBeNull();
    expect(deriveAgentAutopilotCallProofV1(grant, proofInput)).toBeNull();
  });

  it('refuses to mint without a declared ADR 0088 proof rule', () => {
    const undeclared = { ...base } as Partial<typeof base>;
    delete undeclared.proofRule;
    expect(createAgentAutopilotTaskGrantV1(undeclared as typeof base)).toBeNull();
    expect(createAgentAutopilotTaskGrantV1({ ...base, proofRule: 'each-mutation' })).not.toBeNull();
    expect(createAgentAutopilotTaskGrantV1({ ...base, proofRule: 'everything' as unknown as typeof base.proofRule })).toBeNull();
  });
});
