import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { createGeneralImageWorkerClient } from './client';
import { parseGeneralImageModelRequest, parseGeneralImageProposal, parseGeneralImageWorkerStatus } from './protocol';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from './types';
import { GENERAL_IMAGE_METHOD_SUPPORT_SET_SCHEMA, GENERAL_IMAGE_METHOD_SUPPORT_SET_REVISION } from './methodSupportSetPreparationTypes';

const model = { modelId: 'sam3.1-multiplex', checkpointSha256: 'a'.repeat(64), executionRevision: 'native-sam-text-v1' };
const capability = { version: GENERAL_IMAGE_METHOD_SUPPORT_SET_SCHEMA, executionRevision: GENERAL_IMAGE_METHOD_SUPPORT_SET_REVISION, ready: true, models: [model] };
const definition = { schema: 'general-image-method-v5', name: 'Recolor complete subject', purpose: 'Recolor the subject while preserving the scene', appliesWhen: 'Subject is visible', excludes: '', guidance: '', parameters: [], referenceSlots: [], regionPreparation: { kind: 'sam-support-set', model, target: 'inside', groups: [{ name: 'subject', queryParts: [{ kind: 'literal', text: 'person' }], matches: 'all-complete' }] }, artifact: { kind: 'python', program: 'def edit(images, context): return images[0]' } };
const proposal = { kind: 'method-create', definition, invocation: { parameters: [], referenceBindings: [] }, parentDigest: null };
function planner(): GeneralImageModelRequest {
  return { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, role: 'planner', routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 1000, planAllowed: true, goal: 'Recolor the subject', assets: [{ id: 'source', name: 'Source', role: 'source', width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Recolor subject', status: 'open' }], step: 1 };
}
afterEach(() => vi.unstubAllGlobals());

describe('support-set optional shared capability readers', () => {
  it('keeps absent historical status exact while requiring the dedicated support-set revision', () => {
    const legacy = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null };
    expect(parseGeneralImageWorkerStatus(legacy)).toEqual(legacy);
    expect(parseGeneralImageWorkerStatus({ ...legacy, methodSupportSet: capability })?.methodSupportSet).toEqual(capability);
    expect(parseGeneralImageWorkerStatus({ ...legacy, methodSupportSet: { ...capability, executionRevision: 'wrong-revision' } })).toBeNull();
    expect(parseGeneralImageWorkerStatus({ ...legacy, methodSupportSet: { ...capability, ready: true, models: [] } })).toBeNull();
  });
  it('admits V5 proposals only under a matching explicit support-set capability', () => {
    expect(parseGeneralImageProposal(proposal)).toBeNull();
    expect(parseGeneralImageProposal(proposal, capability)).toBeNull();
    expect(parseGeneralImageProposal(proposal, undefined, capability)).toMatchObject({ kind: 'method-create', definition });
    expect(parseGeneralImageProposal(proposal, undefined, { ...capability, ready: false })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...planner(), methodSupportSet: capability })?.methodSupportSet).toEqual(capability);
    expect(parseGeneralImageModelRequest({ ...planner(), role: 'critic', planAllowed: false, routing: { route: 'critic', reason: 'critic' }, requirements: [{ id: 'req-1', text: 'Recolor subject' }], methodSupportSet: capability })).toBeNull();
  });
  it('threads the actual planner capability into returned proposal parsing without manufacturing readiness', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ proposal, receipt: { taskId: 'task', intentEpoch: 0, policyId: GENERAL_IMAGE_TEST_POLICY.policyId, route: 'routine', model: GENERAL_IMAGE_TEST_POLICY.routine.model, reservedMicros: 1000, usage: null } }))));
    const worker = createGeneralImageWorkerClient(`http://127.0.0.1:48732#${'a'.repeat(64)}`);
    await expect(worker.propose(planner(), new AbortController().signal)).rejects.toMatchObject({ reason: 'invalid-model-receipt' });
    expect((await worker.propose({ ...planner(), methodSupportSet: capability }, new AbortController().signal)).proposal).toMatchObject({ kind: 'method-create', definition });
  });
});
