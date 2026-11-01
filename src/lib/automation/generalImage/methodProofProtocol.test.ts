import { describe, expect, it } from 'vitest';
import { parseGeneralImageModelRequest, parseGeneralImageProposalForRole } from './protocol';
import { GENERAL_IMAGE_PROTOCOL } from './types';

const visual = [{ id: 'req-1', text: 'The truck is blue', status: 'open' }, { id: 'req-2', text: 'The wheels stay dark', status: 'open' }];
const request = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: 'planner', routingPolicyId: 'a'.repeat(64), routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 5_000_000, planAllowed: true, planRequired: true,
  goal: 'Make the truck blue and develop a reusable method.', assets: [{ id: 'source', name: 'Photo', role: 'source', width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null,
  shareEvidence: false, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: visual, step: 1,
};
const host = { id: 'method-req-1', text: 'Create and test a method for req-1.', status: 'open', proof: { kind: 'method-tested', visualRequirementIds: ['req-1'] } };
const plan = { kind: 'plan', requirements: visual.map(item => item.text), methodRequirements: [{ kind: 'method-tested', visualRequirementIndexes: [0, 1] }, { kind: 'method-reused', visualRequirementIndexes: [0] }], summary: 'Separate visible changes and host proof.' };

describe('visual and host method proof contracts', () => {
  it('admits bounded visual references and rejects malformed or duplicate host obligations', () => {
    expect(parseGeneralImageProposalForRole(plan, 'planner')).toEqual(plan);
    expect(parseGeneralImageProposalForRole({ ...plan, methodRequirements: null }, 'planner')).toMatchObject({ methodRequirements: [] });
    for (const methodRequirements of [
      [{ kind: 'method-tested', visualRequirementIndexes: [] }],
      [{ kind: 'method-tested', visualRequirementIndexes: [0, 0] }],
      [{ kind: 'method-tested', visualRequirementIndexes: [2] }],
      [{ kind: 'method-tested', visualRequirementIndexes: [-1] }],
      [{ kind: 'method-tested', visualRequirementIndexes: [0.5] }],
      [{ kind: 'method-tested', visualRequirementIndexes: [0] }, { kind: 'method-tested', visualRequirementIndexes: [1] }],
      [{ kind: 'self-certified', visualRequirementIndexes: [0] }],
      [{ kind: 'method-tested', visualRequirementIndexes: [0], proof: true }],
    ]) expect(parseGeneralImageProposalForRole({ ...plan, methodRequirements }, 'planner')).toBeNull();
  });
  it('keeps host proof and unknown IDs out of critic input', () => {
    expect(parseGeneralImageModelRequest({ ...request, requirements: [...visual, host] })?.requirements).toEqual([...visual, host]);
    expect(parseGeneralImageModelRequest({ ...request, requirements: [...visual, { ...host, proof: { ...host.proof, visualRequirementIds: ['missing'] } }] })).toBeNull();
    const critic = { ...request, role: 'critic', planRequired: undefined, planAllowed: false, routing: { route: 'critic', reason: 'critic' }, requirements: visual.map(({ id, text }) => ({ id, text })) };
    delete critic.planRequired;
    expect(parseGeneralImageModelRequest(critic)).not.toBeNull();
    expect(parseGeneralImageModelRequest({ ...critic, requirements: [{ id: host.id, text: host.text }] })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...critic, requirements: [{ id: 'req-1', text: 'Blue truck', proof: { kind: 'visual' } }] })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...critic, planRequired: false })).toBeNull();
  });
  it('requires a plan-capable planner for the plan-required marker', () => {
    expect(parseGeneralImageModelRequest(request)?.planRequired).toBe(true);
    expect(parseGeneralImageModelRequest({ ...request, planRequired: true, planAllowed: false })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...request, planRequired: 'yes' })).toBeNull();
  });
});
