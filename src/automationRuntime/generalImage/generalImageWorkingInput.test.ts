import type { GeneralImageContinuationParent } from './generalImageContinuationReview';
import { runGeneralImageNativeAdjustmentStep } from './generalImageNativeAdjustmentRunner';
import { describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { decodeGeneralImagePixels, encodeGeneralImagePixels, measureGeneralImageCandidate } from '@/lib/automation/generalImage/pixels';
import { digestGeneralImageWorkingScope } from '@/lib/automation/generalImage/workingInputProtocol';
import type { GeneralImageWorkingOutputProof, GeneralImageWorkingActivationRequest } from '@/lib/automation/generalImage/workingInputTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCanvasPort, type GeneralImageCandidate, type GeneralImageModelRequest, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { GeneralImageWorkingInputs, preservesGeneralImageWorkingInput, type GeneralImageWorkingContext } from './generalImageWorkingInput';
const pixels = (values: readonly number[]) => encodeGeneralImagePixels(3, 1, new Uint8Array(values))!;
const source: GeneralImageAsset = { id: 'source', name: 'Original', role: 'source', ...pixels([1,2,3,255, 4,5,6,255, 7,8,9,255]) };
const mask: GeneralImageAsset = { id: 'mask', name: 'Permission', role: 'mask', ...pixels([0,0,0,0, 0,0,0,255, 0,0,0,255]) };
const currentPixels = pixels([1,2,3,255, 40,50,60,255, 7,8,9,255]);
const context: GeneralImageWorkingContext = { taskId: 'task', intentEpoch: 0, goal: 'Two changes', userDirections: [], requirements: [{ id: 'one', text: 'Retain the first change' }, { id: 'two', text: 'Make the second change' }], serviceContextDigest: 'a'.repeat(64), source, mask };
function candidate(id = 'candidate'): GeneralImageCandidate { return { id, pixels: currentPixels, summary: 'First change', measurement: measureGeneralImageCandidate(source, currentPixels, mask)!, hardChecks: 'passed', review: 'accepted', reviewSummary: 'Accepted', reviewRevision: 0, requirementIds: ['one'], metRequirementIds: ['one'] }; }
async function proof(contextValue = context): Promise<GeneralImageWorkingOutputProof> {
  const sourceSha256 = await sha256Bytes(decodeGeneralImagePixels(source)!); const protectionMaskSha256 = await sha256Bytes(decodeGeneralImagePixels(mask)!);
  const scopeDigest = await digestGeneralImageWorkingScope({ ...contextValue, width: source.width, height: source.height, sourceSha256, protectionMaskSha256 });
  return { version: 'general-image-working-input-v1', taskId: 'task', intentEpoch: 0, outputId: 'output', kind: 'python', sourceSha256, protectionMaskSha256, scopeDigest, serviceContextDigest: contextValue.serviceContextDigest, width: 3, height: 1, candidatePixelDigest: await sha256Bytes(decodeGeneralImagePixels(currentPixels)!), candidatePngDigest: 'b'.repeat(64), effectiveMaskSha256: protectionMaskSha256 };
}
async function accepted(state: GeneralImageWorkingInputs, item = candidate(), scope = context, localParent?: GeneralImageContinuationParent, holdFootprint = true) {
  const output = { ...await proof(scope), outputId: `${item.id}-output` }; expect(await state.retain(item, output, scope, () => true, holdFootprint ? { kind: 'original-permission', permission: mask, isCurrent: () => true } : undefined, localParent)).toBe(true);
  const request = { taskId: 'task', intentEpoch: 0, role: 'critic', routingPolicyId: 'c'.repeat(64), routing: { route: 'critic', reason: 'critic' }, workingReview: state.reviewBinding(item, scope) } as GeneralImageModelRequest;
  const receipt = { taskId: 'task', intentEpoch: 0, policyId: request.routingPolicyId, route: 'critic' as const, model: 'critic', reservedMicros: 10, usage: null };
  const review = { version: 'general-image-working-input-v1' as const, taskId: 'task', intentEpoch: 0, outputId: output.outputId, acceptedReviewId: `${item.id}-review`, scopeDigest: output.scopeDigest, candidatePixelDigest: output.candidatePixelDigest, reviewInputDigest: 'd'.repeat(64), routingPolicyId: request.routingPolicyId, model: 'critic', metRequirementIds: ['one'], unmetRequirementIds: ['two'] };
  state.observeReview(request, { receipt, proposal: { kind: 'critique', verdict: 'accept', summary: 'First change accepted', issues: [], metRequirementIds: ['one'], unmetRequirementIds: ['two'] }, workingAcceptedReview: review });
  return { output, item, request, receipt, review };
}
describe('live accepted working input', () => {
  it('requires actual bound output and accept records rather than accepted view metadata', async () => {
    const state = new GeneralImageWorkingInputs(); const item = candidate();
    expect(state.available(item, context)).toBe(false);
    expect(await state.retain(item, { ...await proof(), candidatePixelDigest: 'f'.repeat(64) }, context, () => true)).toBe(false);
    await accepted(state, item); expect(state.available(item, context)).toBe(true);
    expect(state.available(item, { ...context, intentEpoch: 1 })).toBe(false);
    state.fence(item.id); expect(state.available(item, context)).toBe(false);
    state.reset(); expect(state.available(item, context)).toBe(false);
  });
  it('admits only the exact retained native footprint and invalidates the handoff on selection change', async () => {
    const state = new GeneralImageWorkingInputs(); const { item, output } = await accepted(state);
    expect(state.nativeAvailable(item, context)).toBe(true);
    const base = await state.nativeBase(item, context, () => true);
    expect(base?.request.outputId).toBe(output.outputId);
    expect(base?.request.footprint).toEqual({ kind: 'registered-effective-mask', maskSha256: output.effectiveMaskSha256 });
    expect(base?.footprint).toBe(mask);
    state.selectionChanged(); expect(base?.isCurrent()).toBe(false);
  });
  it('retains actual accepted native eligibility with a null image-service context', async () => {
    const state = new GeneralImageWorkingInputs(); const local = { ...context, serviceContextDigest: null };
    const { item } = await accepted(state, candidate(), local);
    expect(state.nativeAvailable(item, local)).toBe(true);
    expect((await state.nativeBase(item, local, () => true))?.request.serviceContextDigest).toBeNull();
    expect(await state.activate(item, local, {} as GeneralImageWorkerPort, new AbortController().signal, () => true, () => 0)).toBeNull();
  });
  it('does not consume or stage CURRENT after selection changes during Node attestation', async () => {
    const state = new GeneralImageWorkingInputs(); const { item } = await accepted(state);
    const selected = await state.nativeBase(item, context, () => true); expect(selected).not.toBeNull();
    const consume = vi.fn(); const stage = vi.fn(); const charge = vi.fn();
    const worker = { attestNativeAdjustmentBase: vi.fn(async () => { state.selectionChanged(); return {}; }), consumeNativeAdjustmentBase: consume } as unknown as GeneralImageWorkerPort;
    const canvas = { stageNativeAdjustmentStep: stage } as unknown as GeneralImageCanvasPort;
    const result = await runGeneralImageNativeAdjustmentStep({ step: { base: 'CURRENT', operations: [{ adjustment: 'brightness-contrast', values: { brightness: 0.1, contrast: 0 }, name: 'Light' }] }, task: { binding: { documentId: 'doc', revision: 1, generation: 1 }, source, protectionMask: mask, taskId: 'task', intentEpoch: 0, remainingOperations: 4, signal: new AbortController().signal, isCurrent: () => true, now: () => 0 }, regions: [], base: selected, canvas, worker, onDispatch: charge, release: async () => true });
    expect(result.status).toBe('stale'); expect(consume).not.toHaveBeenCalled(); expect(stage).not.toHaveBeenCalled(); expect(charge).not.toHaveBeenCalled();
  });
  it('does not infer a native footprint from accepted metadata or an unretained worker mask hash', async () => {
    const state = new GeneralImageWorkingInputs(); const item = candidate();
    expect(await state.retain(item, await proof(), context, () => true)).toBe(true);
    expect(state.nativeAvailable(item, context)).toBe(false);
    expect(await state.nativeBase(item, context, () => true)).toBeNull();
  });
  it('activates only the host incumbent and refuses a selection change during activation', async () => {
    const state = new GeneralImageWorkingInputs(); const { item, output } = await accepted(state);
    const activate = vi.fn(async (request: GeneralImageWorkingActivationRequest) => ({ ...request, activationId: 'activation', candidatePixelDigest: output.candidatePixelDigest, width: 3, height: 1, expiresAt: 1000 }));
    const worker = { activateWorkingInput: activate } as unknown as GeneralImageWorkerPort;
    const active = await state.activate(item, context, worker, new AbortController().signal, () => true, () => 0);
    expect(active?.pixels).toBe(item.pixels); expect(activate).toHaveBeenCalledWith(expect.objectContaining({ version: GENERAL_IMAGE_PROTOCOL, outputId: output.outputId, width: 3, height: 1 }), expect.any(AbortSignal));
    expect(state.activationCurrent(item, context, active!)).toBe(true);
    activate.mockImplementationOnce(async request => { state.selectionChanged(); return { ...request, activationId: 'stale', candidatePixelDigest: output.candidatePixelDigest, width: 3, height: 1, expiresAt: 1000 }; });
    expect(await state.activate(item, context, worker, new AbortController().signal, () => true, () => 0)).toBeNull();
    expect(state.activationCurrent(item, context, active!)).toBe(false);
  });
  it('retains earlier accepted eligibility when another accepted output does not become host incumbent', async () => {
    const state = new GeneralImageWorkingInputs(); const { item } = await accepted(state);
    const next = candidate('next'); await accepted(state, next);
    expect(state.available(item, context)).toBe(true); expect(state.available(next, context)).toBe(true);
  });
  it('releases a retired local parent without revoking the still-retained accepted CURRENT output', async () => {
    const state = new GeneralImageWorkingInputs(); const baseline = await accepted(state, candidate('baseline'));
    const parent: GeneralImageContinuationParent = { candidate: baseline.item, outputId: baseline.output.outputId, scopeDigest: baseline.output.scopeDigest, taskId: context.taskId, intentEpoch: context.intentEpoch, source, mask };
    const retained = await accepted(state, candidate('incumbent'), context, parent);
    expect(state.localRepairDerived(retained.item)).toBe(true);
    const binding = state.reviewBinding(retained.item, context);
    state.forget(baseline.item.id);
    expect(state.reviewBinding(baseline.item, context)).toBeUndefined();
    expect(state.localRepairDerived(retained.item)).toBe(false);
    expect(state.reviewBinding(retained.item, context)).toEqual(binding);
    expect(state.available(retained.item, context)).toBe(true); expect(state.nativeAvailable(retained.item, context)).toBe(true);
    const worker = { activateWorkingInput: vi.fn(async (request: GeneralImageWorkingActivationRequest) => ({ ...request, activationId: 'retained', candidatePixelDigest: retained.output.candidatePixelDigest, width: 3, height: 1, expiresAt: 1000 })) } as unknown as GeneralImageWorkerPort;
    expect((await state.activate(retained.item, context, worker, new AbortController().signal, () => true, () => 0))?.pixels).toBe(retained.item.pixels);
  });
  it('resolves accepted CURRENT without image readiness or an ancestor footprint and fences nonce changes', async () => {
    const state = new GeneralImageWorkingInputs(); const local = { ...context, serviceContextDigest: null }; const { item } = await accepted(state, candidate(), local, undefined, false);
    expect(state.nativeAvailable(item, local)).toBe(false); const selected = await state.currentRegion(item, local, new AbortController().signal, () => true);
    expect(selected?.input.pixels).toBe(item.pixels); expect(selected?.source.id).toBe('CURRENT'); expect(selected?.imageDerived).toBe(false);
    state.selectionChanged(); expect(selected?.isCurrent()).toBe(false); expect((await state.currentRegion(item, local, new AbortController().signal, () => true))?.input.acceptedReviewId).toBe(selected?.input.acceptedReviewId);
  });
  it('refuses activation after Stop while awaiting its response', async () => {
    const state = new GeneralImageWorkingInputs(); const { item, output } = await accepted(state); const abort = new AbortController();
    const worker = { activateWorkingInput: vi.fn(async (request: GeneralImageWorkingActivationRequest) => { abort.abort(); state.reset(); return { ...request, activationId: 'stopped', candidatePixelDigest: output.candidatePixelDigest, width: 3, height: 1, expiresAt: 1000 }; }) } as unknown as GeneralImageWorkerPort;
    expect(await state.activate(item, context, worker, abort.signal, () => true, () => 0)).toBeNull();
  });
});
describe('separate CURRENT and ORIGINAL hard checks', () => {
  it('preserves an earlier accepted change outside the later edit and original permission independently', () => {
    const edit: GeneralImageAsset = { ...mask, id: 'edit', ...pixels([0,0,0,0, 0,0,0,0, 0,0,0,255]) };
    const output = pixels([1,2,3,255, 40,50,60,255, 70,80,90,255]);
    expect(preservesGeneralImageWorkingInput(source, currentPixels, output, mask, edit)).toBe(true);
    expect(preservesGeneralImageWorkingInput(source, currentPixels, pixels([1,2,3,255, 4,5,6,255, 70,80,90,255]), mask, edit)).toBe(false);
    expect(preservesGeneralImageWorkingInput(source, currentPixels, pixels([9,2,3,255, 40,50,60,255, 70,80,90,255]), mask, edit)).toBe(false);
    expect(preservesGeneralImageWorkingInput(source, currentPixels, pixels([1,2,3,255, 40,50,60,255, 70,80,90,254]), mask, edit)).toBe(false);
  });
});
