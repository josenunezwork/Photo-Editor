import { describe, expect, it } from 'vitest';

import {
  agentAutopilotProviderTurnRefusalOutcomeV1,
  agentAutopilotTaskGrantBudgetV1,
  autopilotCallProofAdmitsGoalTermV1,
  consumeAgentAutopilotCallProofV1,
  consumeAgentAutopilotVisualObservationV1,
  createAgentAutopilotTaskGrantV1,
  deriveAgentAutopilotCallProofV1,
  agentAutopilotCallProofRefusalV1,
  AGENT_AUTOPILOT_PROOF_RULE_REFUSAL_V1,
  revokeAgentAutopilotTaskGrantV1,
  reserveAgentAutopilotProviderRequestV1,
  reserveAgentAutopilotProviderTurnV1,
  settleAgentAutopilotProviderTurnV1,
} from './agentAutopilotTaskGrant';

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
  it('mints opaque exact-call proofs and previews never consume them', () => {
    const grant = createAgentAutopilotTaskGrantV1(base); expect(grant).not.toBeNull();
    const proof = deriveAgentAutopilotCallProofV1(grant, proofInput); expect(proof).not.toBeNull();
    expect(autopilotCallProofAdmitsGoalTermV1(proof, proofInput)).toBe(true);
    expect(autopilotCallProofAdmitsGoalTermV1(proof, proofInput)).toBe(true);
    expect(autopilotCallProofAdmitsGoalTermV1(proof, { ...proofInput, toolCall: { ...call, arguments: { ...call.arguments, target: 'document' } } })).toBe(false);
    expect(consumeAgentAutopilotCallProofV1(proof, proofInput)).toBe(true);
    expect(consumeAgentAutopilotCallProofV1(proof, proofInput)).toBe(false);
  });

  it('reserves one exact response action even across preview attempts', () => {
    const grant = createAgentAutopilotTaskGrantV1(base)!;
    expect(deriveAgentAutopilotCallProofV1(grant, proofInput)).not.toBeNull();
    expect(deriveAgentAutopilotCallProofV1(grant, proofInput)).toBeNull();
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

  it('refuses to mint without a declared ADR 0088 proof rule', () => {
    const undeclared = { ...base } as Partial<typeof base>;
    delete undeclared.proofRule;
    expect(createAgentAutopilotTaskGrantV1(undeclared as typeof base)).toBeNull();
    expect(createAgentAutopilotTaskGrantV1({ ...base, proofRule: 'each-mutation' })).not.toBeNull();
    expect(createAgentAutopilotTaskGrantV1({ ...base, proofRule: 'everything' as unknown as typeof base.proofRule })).toBeNull();
  });

  it('refuses the model an exact-call proof under every rung but task', () => {
    /*
     * OAS M4 decision 10 (ADR 0088 § Closed grammar as amended): `each-mutation`
     * joined `marked-region` and `checked-local` here. Under all three a person
     * witnesses an exact preview before the mutation, so the model's per-call
     * proof is refused outright rather than narrowed — and a refusal costs the
     * grant nothing, which is why the budget is asserted unspent beside it.
     */
    for (const proofRule of ['each-mutation', 'marked-region', 'checked-local'] as const) {
      const grant = createAgentAutopilotTaskGrantV1({ ...base, proofRule })!;
      expect(grant).not.toBeNull();
      expect(agentAutopilotCallProofRefusalV1(grant)).toBe(AGENT_AUTOPILOT_PROOF_RULE_REFUSAL_V1);
      expect(deriveAgentAutopilotCallProofV1(grant, proofInput)).toBeNull();
      expect(agentAutopilotTaskGrantBudgetV1(grant, 101)).toMatchObject({ active: true, remainingMutations: 8 });
    }
    // `task` is the one rung with no human witness inside the run, so it is the
    // one rung whose model-derived proof still stands.
    const task = createAgentAutopilotTaskGrantV1({ ...base, proofRule: 'task' })!;
    expect(agentAutopilotCallProofRefusalV1(task)).toBeNull();
    expect(deriveAgentAutopilotCallProofV1(task, proofInput)).not.toBeNull();
    expect(agentAutopilotCallProofRefusalV1({})).toBe(AGENT_AUTOPILOT_PROOF_RULE_REFUSAL_V1);
  });

  it('rejects backward clocks, mutable policy, and aliased source output', () => {
    expect(createAgentAutopilotTaskGrantV1({ ...base, operationPolicySnapshot: {} })).toBeNull();
    expect(createAgentAutopilotTaskGrantV1({ ...base, outputDocumentObject: sourceObject })).toBeNull();
    const grant = createAgentAutopilotTaskGrantV1(base)!;
    expect(deriveAgentAutopilotCallProofV1(grant, { ...proofInput, nowMs: 99 })).toBeNull();
    expect(agentAutopilotTaskGrantBudgetV1(grant, 99)?.active).toBe(false);
  });

  it('spends failed mutation attempts even without a successor', () => {
    const grant = createAgentAutopilotTaskGrantV1(base)!;
    const proof = deriveAgentAutopilotCallProofV1(grant, proofInput)!;
    expect(consumeAgentAutopilotCallProofV1(proof, proofInput)).toBe(true);
    expect(agentAutopilotTaskGrantBudgetV1(grant, 102)).toMatchObject({ active: true, remainingMutations: 7 });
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

  it('reserves and settles one exact routed provider turn', () => {
    const route = Object.freeze({ model: 'model', profile: 'autopilot', provider: 'provider', recipient: 'recipient', source: 'gemini' });
    const grant = createAgentAutopilotTaskGrantV1({ ...base, resolvedRoute: route })!;
    const turn = reserveAgentAutopilotProviderTurnV1(grant, { executionEpoch: 3, nowMs: 101, route, runId: 'run-a', turn: 1 });
    expect(turn).not.toBeNull();
    expect(reserveAgentAutopilotProviderTurnV1(grant, { executionEpoch: 3, nowMs: 101, route, runId: 'run-a', turn: 1 })).toBeNull();
    expect(reserveAgentAutopilotProviderTurnV1(grant, { executionEpoch: 3, nowMs: 101, route, runId: 'run-a', turn: 2 })).toBeNull();
    expect(settleAgentAutopilotProviderTurnV1(turn, 2)).toEqual({ chargedRequests: 2, observedRequests: 2, terminal: false });
    expect(settleAgentAutopilotProviderTurnV1(turn, 2)).toBeNull();
    const next = reserveAgentAutopilotProviderTurnV1(grant, { executionEpoch: 3, nowMs: 101, route, runId: 'run-a', turn: 2 })!;
    expect(settleAgentAutopilotProviderTurnV1(next, 'unknown')).toEqual({ chargedRequests: 2, observedRequests: null, terminal: true });
    expect(reserveAgentAutopilotProviderTurnV1(grant, { executionEpoch: 3, nowMs: 101, route, runId: 'run-a', turn: 3 })).toBeNull();
  });

  it('buys no provider turn and no provider request for any rung but task', () => {
    /*
     * OAS M4 item 8a: M3's intake fence sat one caller up, at the site that
     * arms the initial dispatch, and held only because the other arming sites
     * happen to run downstream of it — a property of today's ordering, not of
     * the code. The refusal now lives at the two sites that actually spend, so
     * no path to them can be the path that gets through.
     *
     * The budget assertion beside each refusal is the half that matters: ADR
     * 0088 invariant 2 says a pause consumes no turn and no request, so a
     * refusal here must leave the grant exactly where it found it. Every
     * counter is read once before and once after all six refusals.
     */
    const route = Object.freeze({ model: 'model', profile: 'autopilot', provider: 'provider', recipient: 'recipient', source: 'gemini' });
    const request = { executionEpoch: 3, nowMs: 101, operationPolicySnapshot: base.operationPolicySnapshot, providerRecipient: 'configured-provider', request: 1, runId: 'run-a', runSource: 'gemini', turn: 1 };
    for (const proofRule of ['each-mutation', 'marked-region', 'checked-local'] as const) {
      const grant = createAgentAutopilotTaskGrantV1({ ...base, proofRule, resolvedRoute: route })!;
      expect(grant).not.toBeNull();
      const before = agentAutopilotTaskGrantBudgetV1(grant, 101);
      expect(reserveAgentAutopilotProviderTurnV1(grant, { executionEpoch: 3, nowMs: 101, route, runId: 'run-a', turn: 1 })).toBeNull();
      expect(reserveAgentAutopilotProviderRequestV1(grant, request)).toBe(false);
      // Unspent: still live, still its whole budget, and still refusing.
      expect(agentAutopilotTaskGrantBudgetV1(grant, 101)).toEqual(before);
      expect(before).toMatchObject({ active: true, remainingMutations: 8, remainingVisualObservations: 12 });
      // And a second attempt is refused identically — no first-attempt latch.
      expect(reserveAgentAutopilotProviderTurnV1(grant, { executionEpoch: 3, nowMs: 101, route, runId: 'run-a', turn: 1 })).toBeNull();
    }
    // The same inputs on a `task` grant are admitted, so the refusals above are
    // the rung's doing and not a malformed route or request.
    const task = createAgentAutopilotTaskGrantV1({ ...base, resolvedRoute: route })!;
    expect(reserveAgentAutopilotProviderTurnV1(task, { executionEpoch: 3, nowMs: 101, route, runId: 'run-a', turn: 1 })).not.toBeNull();
    expect(reserveAgentAutopilotProviderRequestV1(task, request)).toBe(true);
  });

  it('reports a refused provider turn as the reason it was refused', () => {
    /*
     * Root's decision-16 note (i). A refusal at the turn-reservation site had
     * one terminal for two unrelated causes, and `'budget'` was wrong for one
     * of them: a non-task rung is refused before anything is spent and never
     * had a model turn to exhaust, so the person was told they ran out of
     * something they never had. `'unsupported'` is the terminal M3 already
     * uses for "there is no model turn to fall back to".
     */
    expect(agentAutopilotProviderTurnRefusalOutcomeV1('task')).toBe('budget');
    expect(agentAutopilotProviderTurnRefusalOutcomeV1(null)).toBe('budget');
    for (const rule of ['each-mutation', 'marked-region', 'checked-local'] as const)
      expect(agentAutopilotProviderTurnRefusalOutcomeV1(rule)).toBe('unsupported');
  });

});
