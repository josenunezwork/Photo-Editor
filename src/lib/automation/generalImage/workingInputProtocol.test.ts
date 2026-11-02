import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { encodeGeneralImagePixels } from './pixels';
import { parseGeneralImageExperimentOutcome, parseGeneralImageModelRequest, parseGeneralImageModelTurnResult, parseGeneralImageProposal, parseGeneralImageServiceRequest, parseGeneralImageServiceResult, parseGeneralImageWorkerStatus } from './protocol';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from './types';
import { GENERAL_IMAGE_WORKING_INPUT_SCHEMA, type GeneralImageWorkingActivationRequest, type GeneralImageWorkingOutputProof } from './workingInputTypes';
import { digestGeneralImageWorkingScope, parseGeneralImageWorkingActivation, parseGeneralImageWorkingActivationRequest, parseGeneralImageWorkingAcceptedReview, parseGeneralImageWorkingOutputProof } from './workingInputProtocol';

const hash = 'a'.repeat(64); const other = 'b'.repeat(64);
const pixels = encodeGeneralImagePixels(1, 1, new Uint8Array([20, 30, 40, 1]))!;
const source = { ...pixels, id: 'source', name: 'Source', role: 'source' as const };
const imageService = { provider: 'test', model: 'image', executionRevision: 'test-v1', maxCostMicrosPerCall: 1000 };
const scope = { taskId: 'task', intentEpoch: 1, width: 1, height: 1, sourceSha256: hash, protectionMaskSha256: null, serviceContextDigest: hash, goal: 'Keep the first edit and add a second', userDirections: ['Preserve the border'], requirements: [{ id: 'req-1', text: 'Keep the border', proof: { kind: 'visual' as const } }] };
const activation: GeneralImageWorkingActivationRequest = { ...scope, version: GENERAL_IMAGE_PROTOCOL, outputId: 'output', acceptedReviewId: 'review', selectionRevision: 2, scopeDigest: hash };
const output: GeneralImageWorkingOutputProof = { version: GENERAL_IMAGE_WORKING_INPUT_SCHEMA, taskId: 'task', intentEpoch: 1, outputId: 'output', kind: 'python', sourceSha256: hash, protectionMaskSha256: null, scopeDigest: hash, serviceContextDigest: hash, width: 1, height: 1, candidatePixelDigest: hash, candidatePngDigest: hash, effectiveMaskSha256: null };
const accepted = { version: GENERAL_IMAGE_WORKING_INPUT_SCHEMA, taskId: 'task', intentEpoch: 1, outputId: 'output', acceptedReviewId: 'review', scopeDigest: hash, candidatePixelDigest: hash, reviewInputDigest: hash, routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, model: GENERAL_IMAGE_TEST_POLICY.critic.model, metRequirementIds: ['req-1'], unmetRequirementIds: [] };
function modelRequest(): GeneralImageModelRequest {
  return { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 1, role: 'critic', routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route: 'critic', reason: 'critic' }, maxModelCostMicros: 1000, planAllowed: false, goal: scope.goal, assets: [{ id: 'source', role: 'source', name: 'Source', width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: scope.userDirections, imageServicesAllowed: true, imageService, maxImageCostMicros: 1000, requirements: scope.requirements.map(requirement => ({ id: requirement.id, text: requirement.text })), step: 1 };
}

describe('closed current working-input wire records', () => {
  it('preserves absent-capability legacy status and original image request bytes', () => {
    const status = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService };
    expect(parseGeneralImageWorkerStatus(status)).toEqual(status);
    expect(parseGeneralImageWorkerStatus({ ...status, workingInput: { version: GENERAL_IMAGE_WORKING_INPUT_SCHEMA, ready: true } })?.workingInput?.ready).toBe(true);
    expect(parseGeneralImageWorkerStatus({ ...status, workingInput: { version: 'unknown', ready: true } })).toBeNull();
    const original = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 1, prompt: 'Edit', source, mask: null, maxCostMicros: 1000, imageService };
    expect(JSON.stringify(parseGeneralImageServiceRequest(original))).toBe(JSON.stringify({ ...original, source: { id: source.id, name: source.name, role: source.role, width: pixels.width, height: pixels.height, rgbaBase64: pixels.rgbaBase64 }, imageService: { provider: imageService.provider, model: imageService.model, maxCostMicrosPerCall: imageService.maxCostMicrosPerCall, executionRevision: imageService.executionRevision } }));
  });

  it('binds source shape, protection, service, direct intent and proof definitions in scope without mutable status', async () => {
    const digest = await digestGeneralImageWorkingScope(scope);
    const mutable = { ...scope, requirements: scope.requirements.map(requirement => ({ ...requirement, status: 'met' as const })), selectionRevision: 99, remainingBudget: 0 };
    expect(await digestGeneralImageWorkingScope(mutable)).toBe(digest);
    for (const changed of [{ ...scope, intentEpoch: 2 }, { ...scope, sourceSha256: other }, { ...scope, protectionMaskSha256: other }, { ...scope, serviceContextDigest: other }, { ...scope, width: 2 }, { ...scope, userDirections: ['Changed intent'] }, { ...scope, requirements: [{ id: 'req-1', text: 'New requirement' }] }]) expect(await digestGeneralImageWorkingScope(changed)).not.toBe(digest);
  });

  it('rejects asserted acceptance, arbitrary paths, duplicated consumption claims and malformed output metadata', () => {
    expect(parseGeneralImageWorkingActivationRequest(activation)).toEqual(activation);
    for (const extra of [{ accepted: true }, { path: '/tmp/output.png' }, { candidateId: 'model-choice' }, { consumed: false }]) expect(parseGeneralImageWorkingActivationRequest({ ...activation, ...extra })).toBeNull();
    expect(parseGeneralImageWorkingActivation({ ...activation, activationId: 'activation', candidatePixelDigest: hash, expiresAt: 1000 })).not.toBeNull();
    expect(parseGeneralImageWorkingOutputProof({ ...output, width: 4_194_305 })).toBeNull();
    expect(parseGeneralImageWorkingOutputProof({ ...output, outputId: '../output' })).toBeNull();
    expect(parseGeneralImageWorkingAcceptedReview({ ...accepted, unmetRequirementIds: ['req-1'] })).toBeNull();
  });

  it('admits CURRENT as a closed meaning but forbids original-localized regions and method/collection working requests', () => {
    const proposal = { kind: 'image-edit', prompt: 'Continue', sourceAssetId: 'CURRENT', maskAssetId: null, explanation: 'Preserve the accepted edit' };
    expect(parseGeneralImageProposal(proposal)).toMatchObject({ sourceAssetId: 'CURRENT' });
    expect(parseGeneralImageProposal({ ...proposal, targetRegionId: 'original-region' })).toBeNull();
    const request = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 1, prompt: 'Continue', source, mask: null, maxCostMicros: 1000, imageService, workingInput: { activationId: 'activation', selectionRevision: 2, scopeDigest: hash, pixels } };
    expect(parseGeneralImageServiceRequest(request)).toEqual(request);
    expect(parseGeneralImageServiceRequest({ ...request, targetRegionId: 'original-region' })).toBeNull();
    expect(parseGeneralImageServiceRequest({ ...request, method: {} })).toBeNull();
    expect(parseGeneralImageServiceRequest({ ...request, collectionBinding: {} })).toBeNull();
    expect(parseGeneralImageServiceRequest({ ...request, workingInput: { ...request.workingInput, pixels: encodeGeneralImagePixels(2, 1, new Uint8Array(8))! } })).toBeNull();
  });

  it('keeps local critic pixels out of planner/collection/composition bindings and binds accept records to actual verdict receipts', () => {
    const request = { ...modelRequest(), workingReview: { outputId: 'output', scopeDigest: hash, candidate: pixels } };
    expect(parseGeneralImageModelRequest(request)?.workingReview).toEqual(request.workingReview);
    expect(parseGeneralImageModelRequest({ ...request, role: 'planner', routing: { route: 'routine', reason: 'routine' } })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...request, shareEvidence: false })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...request, cohortBinding: { cohortId: 'cohort', itemId: 'item', candidatePixelDigest: hash } })).toBeNull();
    const receipt = { taskId: 'task', intentEpoch: 1, policyId: GENERAL_IMAGE_TEST_POLICY.policyId, route: 'critic', model: GENERAL_IMAGE_TEST_POLICY.critic.model, reservedMicros: 1000, usage: null };
    const turn = { proposal: { kind: 'critique', verdict: 'accept', summary: 'Meets the requirement', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [] }, receipt, workingAcceptedReview: accepted };
    expect(parseGeneralImageModelTurnResult(turn)?.workingAcceptedReview).toEqual(accepted);
    expect(parseGeneralImageModelTurnResult({ ...turn, proposal: { ...turn.proposal, verdict: 'reject' } })).toBeNull();
    expect(parseGeneralImageModelTurnResult({ ...turn, workingAcceptedReview: { ...accepted, intentEpoch: 0 } })).toBeNull();
    expect(parseGeneralImageModelTurnResult({ ...turn, workingAcceptedReview: { ...accepted, model: 'other-model' } })).toBeNull();
  });

  it('rejects substituted output kind or dimensions while preserving old candidate/result shapes', () => {
    const candidate = { kind: 'candidate', pixels, report: { summary: 'Done', measurements: {} } };
    expect(parseGeneralImageExperimentOutcome(candidate)).toEqual(candidate);
    expect(parseGeneralImageExperimentOutcome({ ...candidate, workingOutput: output })).not.toBeNull();
    expect(parseGeneralImageExperimentOutcome({ ...candidate, workingOutput: { ...output, width: 2 } })).toBeNull();
    const result = { pixels, summary: 'Done', measurements: {}, chargedMicros: 1000, costStatus: 'upper-bound' };
    expect(parseGeneralImageServiceResult(result)).toEqual(result);
    expect(parseGeneralImageServiceResult({ ...result, workingOutput: output })).toBeNull();
    expect(parseGeneralImageServiceResult({ ...result, workingOutput: { ...output, kind: 'image-service' } })).not.toBeNull();
  });
});
