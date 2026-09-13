import { describe, expect, it } from 'vitest';

import {
  advanceAgentAutopilotCommittedSuccessorV1,
  agentAutopilotTaskGrantBudgetV1,
  autopilotCallProofAdmitsGoalTermV1,
  consumeAgentAutopilotCallProofV1,
  consumeAgentAutopilotVisualObservationV1,
  createAgentAutopilotTaskGrantV1,
  deriveAgentAutopilotCallProofV1,
  mintAgentAutopilotCommittedSuccessorWitnessV1,
  revokeAgentAutopilotTaskGrantV1,
  reserveAgentAutopilotProviderRequestV1,
} from './agentAutopilotTaskGrant';

const source = { generation: 1, id: 'source', revision: 4 };
const output = { generation: 1, id: 'output', revision: 0 };
const sourceObject = {};
const outputObject = {};
const base = {
  executionEpoch: 3, initialGoal: 'Make this feel cinematic.', nowMs: 100, operationPolicySnapshot: {},
  outputDocument: output, outputDocumentObject: outputObject, providerRecipient: 'configured-provider', runId: 'run-a', runSource: 'gemini', sourceDocument: source, sourceDocumentObject: sourceObject,
};
const call = { arguments: { action: 'add', layer: 'layer-1', op: 'gaussian-blur', params: { stdDevX: 2, stdDevY: 2 }, target: 'layer' }, name: 'gimpshop.manage_effect' };
const proofInput = { actionDigest: 'action-digest', actionId: 'action-1', basedOnObservationDigest: 'observation-digest', executionEpoch: 3, initialGoal: base.initialGoal, nowMs: 101, operationPolicySnapshot: base.operationPolicySnapshot, outputDocument: output, outputDocumentObject: outputObject, providerRecipient: 'configured-provider', runId: 'run-a', runSource: 'gemini', sourceDocument: source, sourceDocumentObject: sourceObject, toolCall: call };

describe('Agent Autopilot task grants', () => {
  it('mints opaque exact-call proofs and previews never consume them', () => {
    const grant = createAgentAutopilotTaskGrantV1(base); expect(grant).not.toBeNull();
    const proof = deriveAgentAutopilotCallProofV1(grant, proofInput); expect(proof).not.toBeNull();
    expect(autopilotCallProofAdmitsGoalTermV1(proof, proofInput)).toBe(true);
    expect(autopilotCallProofAdmitsGoalTermV1(proof, proofInput)).toBe(true);
    expect(autopilotCallProofAdmitsGoalTermV1(proof, { ...proofInput, toolCall: { ...call, arguments: { ...call.arguments, target: 'document' } } })).toBe(false);
    expect(consumeAgentAutopilotCallProofV1(proof, proofInput)).toBe(true);
    expect(consumeAgentAutopilotCallProofV1(proof, proofInput)).toBe(false);
  });

  it('refuses copied, stale, expired, stopped, and widened grants', () => {
    const grant = createAgentAutopilotTaskGrantV1(base)!;
    expect(deriveAgentAutopilotCallProofV1({ ...grant }, proofInput)).toBeNull();
    expect(deriveAgentAutopilotCallProofV1(grant, { ...proofInput, executionEpoch: 4 })).toBeNull();
    expect(deriveAgentAutopilotCallProofV1(grant, { ...proofInput, providerRecipient: 'other-provider' })).toBeNull();
    expect(deriveAgentAutopilotCallProofV1(grant, { ...proofInput, nowMs: 100 + 6 * 60 * 1000 + 1 })).toBeNull();
    expect(deriveAgentAutopilotCallProofV1(grant, { ...proofInput, toolCall: { name: 'gimpshop.request_export', arguments: {} } })).toBeNull();
    revokeAgentAutopilotTaskGrantV1(grant);
    expect(deriveAgentAutopilotCallProofV1(grant, proofInput)).toBeNull();
  });

  it('spends failed mutation attempts and only advances after the matching consumed proof', () => {
    const grant = createAgentAutopilotTaskGrantV1(base)!;
    const proof = deriveAgentAutopilotCallProofV1(grant, proofInput)!;
    expect(consumeAgentAutopilotCallProofV1(proof, proofInput)).toBe(true);
    expect(agentAutopilotTaskGrantBudgetV1(grant, 102)).toMatchObject({ active: true, remainingMutations: 7 });
    const successor = { ...output, revision: 1 }; const successorObject = {};
    const witness = mintAgentAutopilotCommittedSuccessorWitnessV1(grant, {
      executionEpoch: 3, nowMs: 102, predecessor: output, proof, runId: 'run-a', successor, successorObject,
    });
    expect(advanceAgentAutopilotCommittedSuccessorV1(grant, {
      executionEpoch: 3, nativeCommitWitness: witness, nowMs: 102, predecessor: output, proof, runId: 'run-a', successor, successorObject,
    })).toBe(true);
    const staleProof = deriveAgentAutopilotCallProofV1(grant, proofInput);
    expect(staleProof).toBeNull();
    expect(advanceAgentAutopilotCommittedSuccessorV1(grant, {
      executionEpoch: 3, nativeCommitWitness: witness, nowMs: 102, predecessor: { ...output, revision: 1 }, proof, runId: 'run-a', successor: { ...output, revision: 2 }, successorObject: {},
    })).toBe(false);
  });

  it('keeps visual observations separately counted from numeric inspection', () => {
    const grant = createAgentAutopilotTaskGrantV1(base)!;
    const visual = { arguments: { metrics: ['contrast'], scope: 'document' }, name: 'gimpshop.inspect_image' };
    const input = { ...proofInput, toolCall: visual };
    const proof = deriveAgentAutopilotCallProofV1(grant, input)!;
    expect(consumeAgentAutopilotCallProofV1(proof, input)).toBe(true);
    expect(agentAutopilotTaskGrantBudgetV1(grant, 102)).toMatchObject({ remainingMutations: 8, remainingVisualObservations: 12 });
    expect(consumeAgentAutopilotVisualObservationV1(grant, { executionEpoch: 3, nowMs: 102, outputDocument: output, outputDocumentObject: outputObject, runId: 'run-a' })).toBe(true);
    expect(agentAutopilotTaskGrantBudgetV1(grant, 102)).toMatchObject({ remainingVisualObservations: 11 });
  });

  it('reserves each bounded provider request only once', () => {
    const grant = createAgentAutopilotTaskGrantV1(base)!;
    const request = { executionEpoch: 3, nowMs: 101, operationPolicySnapshot: base.operationPolicySnapshot, providerRecipient: 'configured-provider', request: 1, runId: 'run-a', runSource: 'gemini', turn: 1 };
    expect(reserveAgentAutopilotProviderRequestV1(grant, request)).toBe(true);
    expect(reserveAgentAutopilotProviderRequestV1(grant, request)).toBe(false);
    expect(reserveAgentAutopilotProviderRequestV1(grant, { ...request, request: 3 })).toBe(false);
    expect(reserveAgentAutopilotProviderRequestV1(grant, { ...request, turn: 25 })).toBe(false);
  });

  it('cannot advance a pre-stop witness after Stop revokes the grant', () => {
    const grant = createAgentAutopilotTaskGrantV1(base)!;
    const proof = deriveAgentAutopilotCallProofV1(grant, proofInput)!;
    expect(consumeAgentAutopilotCallProofV1(proof, proofInput)).toBe(true);
    const successor = { ...output, revision: 1 }; const successorObject = {};
    const witness = mintAgentAutopilotCommittedSuccessorWitnessV1(grant, { executionEpoch: 3, nowMs: 102, predecessor: output, proof, runId: 'run-a', successor, successorObject });
    revokeAgentAutopilotTaskGrantV1(grant);
    expect(advanceAgentAutopilotCommittedSuccessorV1(grant, { executionEpoch: 3, nativeCommitWitness: witness, nowMs: 102, predecessor: output, proof, runId: 'run-a', successor, successorObject })).toBe(false);
  });
});
