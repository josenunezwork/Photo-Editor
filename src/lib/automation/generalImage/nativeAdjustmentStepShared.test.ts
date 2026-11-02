import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from './types';
import { parseGeneralImageModelRequest, parseGeneralImageProposalForRole, parseGeneralImageWorkerStatus } from './protocol';
import { GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_SCHEMA, GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_REVISION } from './nativeAdjustmentStepTypes';

const capability = { version: GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_SCHEMA, executionRevision: GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_REVISION, ready: true };
const context = { version: GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_SCHEMA, bases: ['ORIGINAL', 'CURRENT'] as const, remainingOperations: 4 };
function planner(): GeneralImageModelRequest {
  return { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, role: 'planner', routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 1000, planAllowed: true, goal: 'Adjust the current result', assets: [{ id: 'source', name: 'Source', role: 'source', width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 4, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Preserve prior changes', status: 'open' }], step: 1 };
}
describe('native adjustment additive shared wire integration', () => {
  it('preserves absent legacy status and rejects malformed advertised native handlers', () => {
    const legacy = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null };
    expect(parseGeneralImageWorkerStatus(legacy)).toEqual(legacy);
    expect(parseGeneralImageWorkerStatus({ ...legacy, nativeAdjustmentStep: capability })?.nativeAdjustmentStep).toEqual(capability);
    expect(parseGeneralImageWorkerStatus({ ...legacy, nativeAdjustmentStep: { ...capability, executionRevision: 'unsupported' } })).toBeNull();
  });
  it('admits planner-only bounded hints without private provenance and refuses the tool from critic proposals', () => {
    expect(parseGeneralImageModelRequest({ ...planner(), nativeAdjustmentStep: context })?.nativeAdjustmentStep).toEqual(context);
    expect(parseGeneralImageModelRequest({ ...planner(), shareEvidence: false, nativeAdjustmentStep: context })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...planner(), nativeAdjustmentStep: { ...context, attestationId: 'private' } })).toBeNull();
    const proposal = { kind: 'native-adjustment-step', base: 'CURRENT', operations: [{ adjustment: 'brightness-contrast', values: { brightness: 0.1, contrast: 0 }, name: 'Light' }], explanation: 'Adjust light', requirementIds: ['req-1'] };
    expect(parseGeneralImageProposalForRole(proposal, 'planner')).toMatchObject(proposal);
    expect(parseGeneralImageProposalForRole(proposal, 'critic')).toBeNull();
  });
});
