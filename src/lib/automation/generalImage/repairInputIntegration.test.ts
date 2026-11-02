import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY as policy } from '@/test/generalImageModelFixture';
import { encodeGeneralImagePixels } from './pixels';
import { parseGeneralImageModelRequest, parseGeneralImageModelTurnResult, parseGeneralImageProposal, parseGeneralImageServiceRequest, parseGeneralImageWorkerStatus } from './protocol';
import { generalImageWorkerFeatureReadiness } from './featureCapabilities';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from './types';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA as version, GENERAL_IMAGE_REPAIR_INPUT_PURPOSE as purpose } from './repairInputTypes';
const hash = 'a'.repeat(64);
const pixels = encodeGeneralImagePixels(1, 1, new Uint8Array([10, 20, 30, 128]))!;
const source = { ...pixels, id: 'source', role: 'source' as const, name: 'Source' };
const imageService = { provider: 'test', model: 'image', executionRevision: 'test-v1', maxCostMicrosPerCall: 1000 };
const status = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: policy.routine.model, providerReady: true, modelRouting: policy, imageService };
const context = { version, sourceAssetId: 'REPAIR' as const, verdict: 'revise' as const, summary: 'Preserve the chair', issues: ['Chair changed'] };
function request(): GeneralImageModelRequest {
  return { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, role: 'critic', goal: 'Change only wall', assets: [{ id: 'source', role: 'source', name: 'Source', width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 4, remainingInspections: 2, observations: [], userDirections: [], imageServicesAllowed: true, imageService, maxImageCostMicros: 1000, maxModelCostMicros: 1000, routingPolicyId: policy.policyId, routing: { route: 'critic', reason: 'critic' }, requirements: [{ id: 'req-1', text: 'Preserve chair' }], step: 1, planAllowed: false, workingReview: { outputId: 'output', scopeDigest: hash, candidate: pixels }, repairReviewVersion: version };
}
const review = { version, purpose, verdict: 'revise', taskId: 'task', intentEpoch: 0, outputId: 'output', reviseReviewId: 'revise-review', reviewSequence: 1, scopeDigest: hash, candidatePixelDigest: hash, candidatePngDigest: hash, effectiveMaskSha256: null, reviewInputDigest: hash, routingPolicyId: policy.policyId, route: 'critic', model: policy.critic.model, summary: context.summary, issues: context.issues, metRequirementIds: [], unmetRequirementIds: ['req-1'] };
const turn = { proposal: { kind: 'critique', verdict: 'revise', summary: context.summary, issues: context.issues, metRequirementIds: [], unmetRequirementIds: ['req-1'] }, receipt: { taskId: 'task', intentEpoch: 0, policyId: policy.policyId, route: 'critic', model: policy.critic.model, reservedMicros: 1000, usage: null }, workingRepairReview: review };

describe('optional reviewed REPAIR integration', () => {
  it('negotiates separately without implying CURRENT and preserves legacy status', () => {
    expect(parseGeneralImageWorkerStatus(status)).toEqual(status);
    expect(generalImageWorkerFeatureReadiness(status, 'repair-input').status).toBe('update-required');
    const ready = { ...status, repairInput: { version, ready: true } };
    expect(parseGeneralImageWorkerStatus(ready)?.repairInput).toEqual(ready.repairInput);
    expect(generalImageWorkerFeatureReadiness(ready, 'repair-input').status).toBe('ready');
    expect(generalImageWorkerFeatureReadiness(ready, 'current').status).toBe('update-required');
    expect(parseGeneralImageWorkerStatus({ ...ready, repairInput: { version, ready: true, accepted: true } })).toBeNull();
  });
  it('requires critic-only review negotiation and planner-only advisory context', () => {
    expect(parseGeneralImageModelRequest(request())?.repairReviewVersion).toBe(version);
    for (const invalid of [{ ...request(), workingReview: undefined }, { ...request(), shareEvidence: false }, { ...request(), repairReviewVersion: 'unknown' }, { ...request(), role: 'planner', routing: { route: 'routine', reason: 'routine' } }]) expect(parseGeneralImageModelRequest(invalid)).toBeNull();
    const { workingReview: _review, repairReviewVersion: _flag, ...ordinary } = request();
    const planner = { ...ordinary, role: 'planner', routing: { route: 'routine', reason: 'routine' }, requirements: ordinary.requirements.map(item => ({ ...item, status: 'open' })), repairInput: context };
    expect(parseGeneralImageModelRequest(planner)?.repairInput).toEqual(context);
    expect(parseGeneralImageModelRequest({ ...planner, shareEvidence: false })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...request(), repairInput: context })).toBeNull();
  });
  it('binds the separate receipt to exact canonical verdict, policy, route, summary and coverage', () => {
    expect(parseGeneralImageModelTurnResult(turn)?.workingRepairReview).toEqual(review);
    for (const change of [{ verdict: 'accept' }, { summary: 'Different' }, { issues: [] }, { unmetRequirementIds: [] }]) expect(parseGeneralImageModelTurnResult({ ...turn, proposal: { ...turn.proposal, ...change } })).toBeNull();
    for (const change of [{ intentEpoch: 1 }, { route: 'expert-critic' }, { model: 'other' }, { routingPolicyId: 'b'.repeat(64) }]) expect(parseGeneralImageModelTurnResult({ ...turn, workingRepairReview: { ...review, ...change } })).toBeNull();
    expect(parseGeneralImageModelTurnResult({ ...turn, workingAcceptedReview: {} })).toBeNull();
  });
  it('refuses CURRENT mixtures, new region handles, widening masks and missing footprint authority', () => {
    const repairInput = { purpose, activationId: 'activation', selectionRevision: 1, scopeDigest: hash, pixels, footprint: { kind: 'task-permission' } };
    const service = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, prompt: 'Repair', source, mask: null, imageService, maxCostMicros: 1000, repairInput };
    expect(parseGeneralImageServiceRequest(service)?.repairInput).toEqual(repairInput);
    for (const change of [{ workingInput: { activationId: 'current', selectionRevision: 1, scopeDigest: hash, pixels } }, { method: {} }, { targetRegionId: 'new-mask' }, { repairInput: { ...repairInput, footprint: undefined } }]) expect(parseGeneralImageServiceRequest({ ...service, ...change })).toBeNull();
    const mask = { ...source, id: 'mask', role: 'mask', rgbaBase64: encodeGeneralImagePixels(1, 1, new Uint8Array([0, 0, 0, 64]))!.rgbaBase64 };
    expect(parseGeneralImageServiceRequest({ ...service, mask, repairInput: { ...repairInput, footprint: { kind: 'retained-mask', pixels } } })).toBeNull();
    expect(parseGeneralImageServiceRequest({ ...service, mask, repairInput: { ...repairInput, footprint: { kind: 'retained-mask', pixels: mask } } })).toBeNull();
    const retained = { width: mask.width, height: mask.height, rgbaBase64: mask.rgbaBase64 };
    expect(parseGeneralImageServiceRequest({ ...service, mask, repairInput: { ...repairInput, footprint: { kind: 'retained-mask', pixels: retained } } })).not.toBeNull();
    const proposal = { kind: 'image-edit', sourceAssetId: 'REPAIR', maskAssetId: null, prompt: 'Repair', explanation: 'Preserve accepted changes' };
    expect(parseGeneralImageProposal(proposal)).not.toBeNull();
    expect(parseGeneralImageProposal({ ...proposal, targetRegionId: 'region' })).toBeNull();
  });
});
