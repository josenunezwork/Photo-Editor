import { describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { decodeGeneralImagePixels, encodeGeneralImagePixels, measureGeneralImageCandidate } from '@/lib/automation/generalImage/pixels';
import { digestGeneralImageWorkingScope } from '@/lib/automation/generalImage/workingInputProtocol';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, type GeneralImageRepairActivationRequest, type GeneralImageRepairReviewReceipt } from '@/lib/automation/generalImage/repairInputTypes';
import type { GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import type { GeneralImageAsset, GeneralImageCandidate, GeneralImageModelRequest, GeneralImageModelTurnResult, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import type { GeneralImageRegionResource } from '@/lib/automation/generalImage/regionTypes';
import { GeneralImageWorkingInputs, preservesGeneralImageWorkingInput, type GeneralImageWorkingContext } from './generalImageWorkingInput';
import { fitsGeneralImageRepairInput } from './generalImageRepairFootprint';
const pixels = (values: readonly number[]) => encodeGeneralImagePixels(3, 1, new Uint8Array(values))!;
const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...pixels([1,2,3,255, 4,5,6,255, 7,8,9,255]) };
const permission: GeneralImageAsset = { id: 'permission', name: 'Permission', role: 'mask', ...pixels([0,0,0,0, 0,0,0,255, 0,0,0,255]) };
const parent = pixels([1,2,3,255, 40,50,60,255, 7,8,9,255]);
const footprint: GeneralImageAsset = { ...permission, ...pixels([0,0,0,0, 0,0,0,255, 0,0,0,0]) };
const context: GeneralImageWorkingContext = { taskId: 'task', intentEpoch: 0, goal: 'Repair the middle object', userDirections: [], requirements: [{ id: 'one', text: 'Preserve object identity' }, { id: 'two', text: 'Fix appearance' }], serviceContextDigest: 'a'.repeat(64), source, mask: permission };
async function setup() {
  const state = new GeneralImageWorkingInputs(); let resourceCurrent = true;
  const sourceSha256 = await sha256Bytes(decodeGeneralImagePixels(source)!); const protectionMaskSha256 = await sha256Bytes(decodeGeneralImagePixels(permission)!);
  const effectiveMaskSha256 = await sha256Bytes(decodeGeneralImagePixels(footprint)!);
  const region = { id: 'held', taskId: 'task', intentEpoch: 0, sourceAssetId: 'source', sourceSha256, width: 3, height: 1, alpha8Base64: btoa(String.fromCharCode(0,255,0)) } as GeneralImageRegionResource;
  const candidate: GeneralImageCandidate = { id: 'candidate', pixels: parent, summary: 'Unaccepted edit', measurement: measureGeneralImageCandidate(source, parent, permission)!, hardChecks: 'passed', review: 'revise', reviewSummary: 'Fix appearance', reviewRevision: 0, requirementIds: ['one','two'], metRequirementIds: [] };
  const output: GeneralImageWorkingOutputProof = { version: 'general-image-working-input-v1', taskId: 'task', intentEpoch: 0, outputId: 'output', kind: 'python', sourceSha256, protectionMaskSha256, scopeDigest: await digestGeneralImageWorkingScope({ ...context, width: 3, height: 1, sourceSha256, protectionMaskSha256 }), serviceContextDigest: context.serviceContextDigest, width: 3, height: 1, candidatePixelDigest: await sha256Bytes(decodeGeneralImagePixels(parent)!), candidatePngDigest: 'b'.repeat(64), effectiveMaskSha256 };
  const held = { kind: 'region-resource' as const, region, permission, isCurrent: () => resourceCurrent };
  expect(await state.retain(candidate, output, context, () => true, held)).toBe(true);
  const request = { taskId: 'task', intentEpoch: 0, role: 'critic', shareEvidence: true, repairReviewVersion: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, routingPolicyId: 'c'.repeat(64), routing: { route: 'expert-critic', reason: 'generative-review' }, workingReview: state.reviewBinding(candidate, context) } as GeneralImageModelRequest;
  const review: GeneralImageRepairReviewReceipt = { version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, purpose: 'reviewed-repair', verdict: 'revise', taskId: 'task', intentEpoch: 0, outputId: output.outputId, reviseReviewId: 'revise', reviewSequence: 1, scopeDigest: output.scopeDigest, candidatePixelDigest: output.candidatePixelDigest, candidatePngDigest: output.candidatePngDigest, effectiveMaskSha256, reviewInputDigest: 'd'.repeat(64), routingPolicyId: request.routingPolicyId, route: 'expert-critic', model: 'expert', summary: 'Keep the shape; fix appearance', issues: ['The middle object looks wrong'], metRequirementIds: ['one'], unmetRequirementIds: ['two'] };
  const turn: GeneralImageModelTurnResult = { proposal: { kind: 'critique', verdict: 'revise', summary: review.summary, issues: review.issues, metRequirementIds: review.metRequirementIds, unmetRequirementIds: review.unmetRequirementIds }, receipt: { taskId: 'task', intentEpoch: 0, policyId: request.routingPolicyId, route: 'expert-critic', model: 'expert', reservedMicros: 10, usage: null }, workingRepairReview: review };
  function settle(value = turn, sent = request) { state.beginRepairReview(sent); state.observeReview(sent, value); state.selectRepair(candidate.id); }
  const activate = vi.fn(async (value: GeneralImageRepairActivationRequest) => ({ ...value, activationId: 'activation', candidatePixelDigest: output.candidatePixelDigest, candidatePngDigest: output.candidatePngDigest, expiresAt: 1000 }));
  const worker = { activateRepairInput: activate } as unknown as GeneralImageWorkerPort;
  return { state, candidate, output, request, review, turn, settle, activate, worker, loseResource: () => { resourceCurrent = false; } };
}
describe('actual reviewed REPAIR input', () => {
  it('requires actual negotiated canonical REVISE while leaving accepted-current eligibility false', async () => {
    const f = await setup();
    expect(f.state.repairAvailable(f.candidate, context)).toBe(false); f.settle();
    expect(f.state.repairAvailable(f.candidate, context)).toBe(true);
    expect(f.state.available(f.candidate, context)).toBe(false);
    expect(f.state.repairPlanning(f.candidate, context)).toEqual({ version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, sourceAssetId: 'REPAIR', verdict: 'revise', summary: f.review.summary, issues: f.review.issues });
    const selected = await f.state.activateRepair(f.candidate, context, f.worker, new AbortController().signal, () => true, () => 0);
    expect(selected?.input.pixels).toBe(parent); expect(selected?.input.footprint.kind).toBe('retained-mask');
    expect(selected?.footprint?.rgbaBase64).toBe(footprint.rgbaBase64);
    expect(f.activate).toHaveBeenCalledWith(expect.objectContaining({ reviseReviewId: 'revise', purpose: 'reviewed-repair', effectiveMaskSha256: f.output.effectiveMaskSha256 }), expect.any(AbortSignal));
    expect(f.activate.mock.calls[0]?.[0]).not.toHaveProperty('acceptedReviewId');
  });
  it('uses task-permission only for an actual matching registered footprint and refuses missing retained metadata', async () => {
    const f = await setup();
    const output = { ...f.output, effectiveMaskSha256: f.output.protectionMaskSha256 };
    expect(await f.state.retain(f.candidate, output, context, () => true, { kind: 'original-permission', permission, isCurrent: () => true })).toBe(true);
    f.settle({ ...f.turn, workingRepairReview: { ...f.review, effectiveMaskSha256: output.effectiveMaskSha256 } });
    const selected = await f.state.activateRepair(f.candidate, context, f.worker, new AbortController().signal, () => true, () => 0);
    expect(selected?.input.footprint).toEqual({ kind: 'task-permission' }); expect(selected?.footprint).toBe(permission);
    expect(await f.state.retain(f.candidate, f.output, context, () => true)).toBe(true); f.settle();
    expect(f.state.repairAvailable(f.candidate, context)).toBe(false);
  });
  it.each(['accept','reject','uncertain'] as const)('refuses a %s disposition even with a copied revise receipt', async verdict => {
    const f = await setup(); f.settle({ ...f.turn, proposal: { kind: 'critique', verdict, summary: f.review.summary, issues: f.review.issues, metRequirementIds: ['one'], unmetRequirementIds: ['two'] } });
    expect(f.state.repairAvailable(f.candidate, context)).toBe(false);
  });
  it('refuses receipt text, preview, or routing substitution and missing negotiation', async () => {
    const f = await setup();
    for (const turn of [{ ...f.turn, workingRepairReview: { ...f.review, summary: 'Other summary' } }, { ...f.turn, workingRepairReview: { ...f.review, issues: ['Other issue'] } }, { ...f.turn, receipt: { ...f.turn.receipt, model: 'other' } }]) { f.settle(turn); expect(f.state.repairAvailable(f.candidate, context)).toBe(false); }
    f.settle(f.turn, { ...f.request, workingReview: { ...f.request.workingReview!, candidate: source } }); expect(f.state.repairAvailable(f.candidate, context)).toBe(false);
    f.settle(f.turn, { ...f.request, repairReviewVersion: undefined }); expect(f.state.repairAvailable(f.candidate, context)).toBe(false);
  });
  it('invalidates same-output review eligibility before an awaited rereview and retains no replay through a newer rejection', async () => {
    const f = await setup(); f.settle(); f.state.beginRepairReview(f.request);
    expect(f.state.repairAvailable(f.candidate, context)).toBe(false);
    f.state.observeReview(f.request, { ...f.turn, proposal: { kind: 'critique', verdict: 'reject', summary: 'Reject', issues: [] }, workingRepairReview: undefined }); f.state.selectRepair(f.candidate.id);
    expect(f.state.repairAvailable(f.candidate, context)).toBe(false);
  });
  it('keeps the selected output isolated from another output’s review disposition', async () => {
    const f = await setup(); f.settle();
    const other = { ...f.candidate, id: 'other' }; const output = { ...f.output, outputId: 'other-output' };
    expect(await f.state.retain(other, output, context, () => true)).toBe(true);
    const request = { ...f.request, workingReview: f.state.reviewBinding(other, context) };
    f.state.beginRepairReview(request); f.state.observeReview(request, { ...f.turn, proposal: { kind: 'critique', verdict: 'reject', summary: 'Other output rejected', issues: [] }, workingRepairReview: undefined });
    expect(f.state.repairAvailable(f.candidate, context)).toBe(true);
  });
  it('fences delayed activation after selection or Stop and missing exact footprint resources', async () => {
    const f = await setup(); f.settle();
    f.activate.mockImplementationOnce(async request => { f.state.selectRepair(null); return { ...request, activationId: 'stale', candidatePixelDigest: f.output.candidatePixelDigest, candidatePngDigest: f.output.candidatePngDigest, expiresAt: 1000 }; });
    expect(await f.state.activateRepair(f.candidate, context, f.worker, new AbortController().signal, () => true, () => 0)).toBeNull();
    f.settle(); const abort = new AbortController();
    f.activate.mockImplementationOnce(async request => { abort.abort(); f.state.reset(); return { ...request, activationId: 'stopped', candidatePixelDigest: f.output.candidatePixelDigest, candidatePngDigest: f.output.candidatePngDigest, expiresAt: 1000 }; });
    expect(await f.state.activateRepair(f.candidate, context, f.worker, abort.signal, () => true, () => 0)).toBeNull();
    const other = await setup(); other.settle(); other.loseResource(); expect(other.state.repairAvailable(other.candidate, context)).toBe(false);
  });
  it('enforces parent preservation, original permission and alpha independently and measures no-op against the parent', () => {
    expect(preservesGeneralImageWorkingInput(source, parent, parent, permission, footprint)).toBe(true);
    expect(measureGeneralImageCandidate(parent, parent, footprint)?.changedPixels).toBe(0);
    expect(preservesGeneralImageWorkingInput(source, parent, pixels([1,2,3,255, 45,50,60,255, 70,8,9,255]), permission, footprint)).toBe(false);
    expect(preservesGeneralImageWorkingInput(source, parent, pixels([99,2,3,255, 45,50,60,255, 7,8,9,255]), permission, footprint)).toBe(false);
    expect(preservesGeneralImageWorkingInput(source, parent, pixels([1,2,3,255, 45,50,60,128, 7,8,9,255]), permission, footprint)).toBe(false);
  });
  it('counts the retained mask under the existing combined pixel cap before activation', async () => {
    const f = await setup(); const large = { ...context, source: { ...source, width: 2048, height: 1200 }, mask: { ...permission, width: 2048, height: 1200 } };
    expect(fitsGeneralImageRepairInput(large, f.output)).toBe(false);
    expect(fitsGeneralImageRepairInput(large, { ...f.output, effectiveMaskSha256: f.output.protectionMaskSha256 })).toBe(true);
  });
  it('passes open critic repair findings with normalized and pixel boxes through repairPlanning and localRepairPlanning', async () => {
    const f = await setup();
    const withFindings: GeneralImageCandidate = {
      ...f.candidate,
      qualityEvidence: {
        version: 'general-image-localized-quality-v1',
        viewSetDigest: 'e'.repeat(64),
        findings: [
          {
            requirementId: 'one',
            viewIds: ['quality-view-0', 'quality-view-1'],
            bbox: { x: 0, y: 0, width: 0.5, height: 1 },
            category: 'texture',
            sourceObservation: 'Clean grey panel.',
            candidateObservation: 'Faint ghost outline remains.',
            origin: 'introduced',
            disposition: 'defect',
            severity: 'minor',
            confidence: 'high',
            suggestedIntervention: 'local-compositing',
          },
          {
            requirementId: 'one',
            viewIds: ['quality-view-0', 'quality-view-1'],
            bbox: { x: 0.5, y: 0, width: 0.5, height: 1 },
            category: 'geometry',
            sourceObservation: 'Crisp plate.',
            candidateObservation: 'Plate stays crisp.',
            origin: 'intentional-or-valid',
            disposition: 'nonissue',
            severity: 'none',
            confidence: 'high',
            suggestedIntervention: 'none',
          },
        ],
      },
    };
    f.settle();
    const planned = f.state.repairPlanning(withFindings, context);
    expect(planned?.findings).toEqual([
      {
        category: 'texture',
        severity: 'minor',
        bbox: [0, 0, 0.5, 1],
        pixelBox: [0, 0, 2, 1],
        observation: 'Faint ghost outline remains.',
      },
    ]);
    const localPlanned = f.state.localRepairPlanning(withFindings, {
      taskId: context.taskId,
      intentEpoch: context.intentEpoch,
      source,
      mask: permission,
      scopeDigest: f.output.scopeDigest,
      outputId: 'source',
      candidate: { id: 'source', pixels: source },
    });
    expect(localPlanned.findings).toEqual(planned?.findings);
  });
});
