import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { encodeGeneralImagePixels } from './pixels';
import { parseGeneralImageAssets, parseGeneralImageModelRequest, parseGeneralImageWorkerStatus } from './protocol';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from './types';
import { GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA as version, GENERAL_IMAGE_CONTINUATION_PARENT_ID } from './continuationReviewTypes';
import { parseGeneralImageContinuationReviewBinding, parseGeneralImageContinuationReviewCapability } from './continuationReviewProtocol';
const hash = 'a'.repeat(64);
const pixels = encodeGeneralImagePixels(1, 1, new Uint8Array([20, 30, 40, 1]))!;
const source = { ...pixels, id: 'source', name: 'Source', role: 'source' as const };
const scope = { goal: 'Preserve earlier work', userDirections: [], requirements: [{ id: 'req-1', text: 'Preserve earlier work' }] };
function modelRequest(): GeneralImageModelRequest {
  return { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 1, role: 'critic', routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route: 'critic', reason: 'critic' }, maxModelCostMicros: 1000, planAllowed: false, goal: scope.goal, assets: [{ id: 'source', role: 'source', name: 'Source', width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: scope.userDirections, imageServicesAllowed: false, maxImageCostMicros: 1000, requirements: scope.requirements.map(requirement => ({ id: requirement.id, text: requirement.text })), step: 1 };
}

const binding = { version, parentOutputId: 'parent', parent: pixels };
function request() { return { ...modelRequest(), workingReview: { outputId: 'child', scopeDigest: hash, candidate: pixels }, continuationReview: binding }; }
describe('continuation review contract', () => {
  it('accepts exact bounded inert parent context and explicit unavailable capability', () => {
    expect(parseGeneralImageContinuationReviewBinding(binding)).toEqual(binding);
    expect(parseGeneralImageContinuationReviewCapability({ version, ready: false })).toEqual({ version, ready: false });
    expect(parseGeneralImageContinuationReviewBinding({ ...binding, authority: true })).toBeNull();
    expect(parseGeneralImageContinuationReviewBinding({ ...binding, parent: { ...pixels, hidden: true } })).toBeNull();
    expect(parseGeneralImageContinuationReviewBinding({ ...binding, parentOutputId: '../parent' })).toBeNull();
  });
  it('requires a shared ordinary working critic and distinct parent output', () => {
    expect(parseGeneralImageModelRequest(request())?.continuationReview).toEqual(binding);
    expect(parseGeneralImageModelRequest(modelRequest())).not.toBeNull();
    for (const change of [{ role: 'planner' }, { shareEvidence: false }, { workingReview: undefined }, { continuationReview: { ...binding, parentOutputId: 'child' } }, { continuationReview: { ...binding, parent: { ...pixels, width: 2 } } }]) {
      expect(parseGeneralImageModelRequest({ ...request(), ...change })).toBeNull();
    }
  });
  it('refuses caller-created reserved assets and previews', () => {
    expect(parseGeneralImageAssets([source, { ...source, id: GENERAL_IMAGE_CONTINUATION_PARENT_ID, role: 'reference' }])).toBeNull();
    expect(parseGeneralImageModelRequest({ ...request(), previews: [{ assetId: GENERAL_IMAGE_CONTINUATION_PARENT_ID, role: 'reference', dataUrl: 'data:image/png;base64,AA==', width: 1, height: 1 }] })).toBeNull();
  });
  it('counts parent and child alongside source against the unchanged aggregate limit', () => {
    const large = encodeGeneralImagePixels(2048, 1536, new Uint8Array(2048 * 1536 * 4))!;
    expect(parseGeneralImageModelRequest({ ...request(), assets: [{ id: 'source', role: 'source', name: 'Source', width: large.width, height: large.height }], workingReview: { outputId: 'child', scopeDigest: hash, candidate: large }, continuationReview: { ...binding, parent: large } })).toBeNull();
  });
  it('parses capability without inventing readiness for legacy status', () => {
    const status = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: GENERAL_IMAGE_TEST_POLICY.plannerProvider, model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null };
    expect(parseGeneralImageWorkerStatus(status)).not.toHaveProperty('continuationReview');
    expect(parseGeneralImageWorkerStatus({ ...status, continuationReview: { version, ready: false } })?.continuationReview?.ready).toBe(false);
    expect(parseGeneralImageWorkerStatus({ ...status, continuationReview: { version, ready: true, authority: true } })).toBeNull();
  });
});
