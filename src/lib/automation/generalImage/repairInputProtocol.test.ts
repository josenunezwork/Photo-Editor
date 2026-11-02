import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL } from './types';
import { encodeGeneralImagePixels } from './pixels';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA as SCHEMA, GENERAL_IMAGE_REPAIR_INPUT_PURPOSE as PURPOSE } from './repairInputTypes';
import { parseGeneralImageRepairReviewReceipt, parseGeneralImageRepairActivationRequest, parseGeneralImageRepairActivation, parseGeneralImageRepairServiceInput, parseGeneralImageRepairInputPlanningContext, parseGeneralImageRepairInputCapability } from './repairInputProtocol';

const hash = 'a'.repeat(64);
const pixels = encodeGeneralImagePixels(1, 1, new Uint8Array([20, 30, 40, 255]))!;
const review = { version: SCHEMA, purpose: PURPOSE, verdict: 'revise', taskId: 'task', intentEpoch: 0, outputId: 'output', reviseReviewId: 'revise-review', reviewSequence: 1, scopeDigest: hash, candidatePixelDigest: hash, candidatePngDigest: hash, effectiveMaskSha256: null, reviewInputDigest: hash, routingPolicyId: hash, route: 'expert-critic', model: 'expert', summary: 'Preserve the chair', issues: ['The chair changed'], metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'] };
const request = { version: GENERAL_IMAGE_PROTOCOL, purpose: PURPOSE, taskId: 'task', intentEpoch: 0, sourceSha256: hash, protectionMaskSha256: null, serviceContextDigest: hash, width: 1, height: 1, goal: 'Change only the wall', userDirections: [], requirements: [{ id: 'req-1', text: 'Change wall' }, { id: 'req-2', text: 'Preserve chair' }], outputId: 'output', reviseReviewId: 'revise-review', reviewSequence: 1, selectionRevision: 2, scopeDigest: hash, effectiveMaskSha256: null };

describe('separate canonically reviewed REPAIR wire contracts', () => {
  it('requires actual REVISE identity and refuses accepted/rejected/unknown dispositions or arbitrary source handles', () => {
    expect(parseGeneralImageRepairReviewReceipt(review)).toEqual(review);
    for (const verdict of ['accept', 'reject', 'uncertain']) expect(parseGeneralImageRepairReviewReceipt({ ...review, verdict })).toBeNull();
    for (const extra of [{ acceptedReviewId: 'accepted' }, { candidateId: 'model-choice' }, { path: '/tmp/candidate.png' }, { accepted: true }]) expect(parseGeneralImageRepairReviewReceipt({ ...review, ...extra })).toBeNull();
    expect(parseGeneralImageRepairReviewReceipt({ ...review, outputId: '../source' })).toBeNull();
    expect(parseGeneralImageRepairReviewReceipt({ ...review, reviewSequence: 0 })).toBeNull();
    expect(parseGeneralImageRepairReviewReceipt({ ...review, reviewSequence: 1.5 })).toBeNull();
    expect(parseGeneralImageRepairReviewReceipt({ ...review, unmetRequirementIds: ['req-1'] })).toBeNull();
  });
  it('binds an exact separate activation without CURRENT accepted-review fields and requires explicit original/effective mask identity', () => {
    expect(parseGeneralImageRepairActivationRequest(request)).toEqual(request);
    const activation = { ...request, activationId: 'repair-activation', candidatePixelDigest: hash, candidatePngDigest: hash, expiresAt: 1000 };
    expect(parseGeneralImageRepairActivation(activation)).toEqual(activation);
    const { effectiveMaskSha256: _effective, ...missingEffective } = request;
    const { protectionMaskSha256: _permission, ...missingPermission } = request;
    for (const invalid of [missingEffective, missingPermission, { ...request, effectiveMaskSha256: undefined }, { ...request, acceptedReviewId: 'wrong-purpose' }, { ...request, purpose: 'native-adjustment' }, { ...request, serviceContextDigest: null }]) expect(parseGeneralImageRepairActivationRequest(invalid)).toBeNull();
  });
  it('requires an explicit task-permission or exact retained-mask payload, preserving null versus missing authority', () => {
    const input = { purpose: PURPOSE, activationId: 'repair-activation', selectionRevision: 2, scopeDigest: hash, pixels, footprint: { kind: 'task-permission' } };
    expect(parseGeneralImageRepairServiceInput(input)).toEqual(input);
    expect(parseGeneralImageRepairServiceInput({ ...input, footprint: { kind: 'retained-mask', pixels } })).not.toBeNull();
    const { footprint: _footprint, ...missing } = input;
    for (const invalid of [missing, { ...input, footprint: undefined }, { ...input, footprint: null }, { ...input, footprint: { kind: 'task-permission', pixels } }, { ...input, footprint: { kind: 'retained-mask', pixels: { ...pixels, width: 4_194_305 } } }, { ...input, targetRegionId: 'new-mask' }]) expect(parseGeneralImageRepairServiceInput(invalid)).toBeNull();
  });
  it('exposes only a bounded advisory planner context and a distinct explicit capability', () => {
    const context = { version: SCHEMA, sourceAssetId: 'REPAIR', verdict: 'revise', summary: review.summary, issues: review.issues };
    expect(parseGeneralImageRepairInputPlanningContext(context)).toEqual(context);
    expect(parseGeneralImageRepairInputPlanningContext({ ...context, reviseReviewId: review.reviseReviewId })).toBeNull();
    expect(parseGeneralImageRepairInputPlanningContext({ ...context, sourceAssetId: 'output' })).toBeNull();
    expect(parseGeneralImageRepairInputPlanningContext({ ...context, issues: Array(1) })).toBeNull();
    expect(parseGeneralImageRepairInputCapability({ version: SCHEMA, ready: true })).toEqual({ version: SCHEMA, ready: true });
    expect(parseGeneralImageRepairInputCapability({ version: SCHEMA, ready: true, accepted: true })).toBeNull();
  });
  it('matches neutral scope ledger bounds while leaving actual visual partition authority to canonical review', () => {
    const ids = Array.from({ length: 8 }, (_, index) => `req-${index}`);
    expect(parseGeneralImageRepairReviewReceipt({ ...review, metRequirementIds: ids, unmetRequirementIds: [] })).not.toBeNull();
    expect(parseGeneralImageRepairReviewReceipt({ ...review, metRequirementIds: [], unmetRequirementIds: [] })).not.toBeNull();
    expect(parseGeneralImageRepairReviewReceipt({ ...review, metRequirementIds: [...ids, 'req-8'], unmetRequirementIds: [] })).toBeNull();
  });

});
