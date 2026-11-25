import { describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { deriveGeneralImageFindingScopedMask } from '@/lib/automation/generalImage/findingScopedFootprint';
import { decodeGeneralImagePixels, encodeGeneralImagePixels, measureGeneralImageCandidate } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageQualityFinding } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import type { GeneralImageRegionResource } from '@/lib/automation/generalImage/regionTypes';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, type GeneralImageRepairActivationRequest, type GeneralImageRepairReviewReceipt } from '@/lib/automation/generalImage/repairInputTypes';
import { digestGeneralImageWorkingScope } from '@/lib/automation/generalImage/workingInputProtocol';
import type { GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import type { GeneralImageAsset, GeneralImageCandidate, GeneralImageModelRequest, GeneralImageModelTurnResult, GeneralImagePixels, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { readGeneralImageRetainedNativeFootprint } from './generalImageNativeAdjustmentFootprint';
import { activateGeneralImageRepairSelection, generalImageRepairBase } from './generalImageRepairInput';
import { GeneralImageWorkingInputs, type GeneralImageWorkingContext } from './generalImageWorkingInput';

const W = 80, H = 30;
const image = (pixel: (x: number, y: number) => readonly number[]) => { const rgba = new Uint8Array(W * H * 4); for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) rgba.set(pixel(x, y), (y * W + x) * 4); return encodeGeneralImagePixels(W, H, rgba)!; };
const alphaOf = (pixels: GeneralImagePixels) => { const rgba = decodeGeneralImagePixels(pixels)!; return Array.from({ length: W * H }, (_, index) => rgba[index * 4 + 3]!); };
const inBase = (x: number, y: number) => x >= 6 && x < 20 && y >= 4 && y < 26;
const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...image((x, y) => [x, y, 9, 255]) };
const permission: GeneralImageAsset = { id: 'permission', name: 'Permission', role: 'mask', ...image((x) => [0, 0, 0, x < 76 ? 255 : 0]) };
const footprint = image((x, y) => [0, 0, 0, inBase(x, y) ? 255 : 0]);
const parent = image((x, y) => inBase(x, y) ? [200, y, 9, 255] : [x, y, 9, 255]);
const context: GeneralImageWorkingContext = { taskId: 'task', intentEpoch: 0, goal: 'Clean the edge', userDirections: [], requirements: [{ id: 'one', text: 'Clean the edge' }, { id: 'two', text: 'Preserve the rest' }], serviceContextDigest: 'a'.repeat(64), source, mask: permission };
const finding = (bbox: GeneralImageQualityFinding['bbox'], patch: Partial<GeneralImageQualityFinding> = {}): GeneralImageQualityFinding => ({ requirementId: 'one', viewIds: ['a', 'b'], bbox, category: 'matte-edge', sourceObservation: 'Pale rim', candidateObservation: 'Pale rim remains', origin: 'inherited', disposition: 'defect', severity: 'minor', confidence: 'high', suggestedIntervention: 'bounded-image-repair', ...patch });
const evidence = (findings: GeneralImageQualityFinding[]) => ({ version: 'general-image-localized-quality-v1' as const, viewSetDigest: 'e'.repeat(64), findings });
// Just right of the base edge: x 21-23, y 9-11 in the 80x30 frame.
const nearBox = { x: 21 / W, y: 9 / H, width: 3 / W, height: 3 / H };

async function setup(findings: GeneralImageQualityFinding[] = [finding(nearBox)], held?: { kind: 'original-permission' }) {
  const state = new GeneralImageWorkingInputs();
  const sourceSha256 = await sha256Bytes(decodeGeneralImagePixels(source)!); const protectionMaskSha256 = await sha256Bytes(decodeGeneralImagePixels(permission)!);
  const effectiveMaskSha256 = held ? protectionMaskSha256 : await sha256Bytes(decodeGeneralImagePixels(footprint)!);
  const alpha = alphaOf(footprint);
  const region = { id: 'held', taskId: 'task', intentEpoch: 0, sourceAssetId: 'source', sourceSha256, width: W, height: H, alpha8Base64: btoa(String.fromCharCode(...alpha)) } as GeneralImageRegionResource;
  const candidate: GeneralImageCandidate = { id: 'candidate', pixels: parent, summary: 'Unaccepted edit', measurement: measureGeneralImageCandidate(source, parent, permission)!, hardChecks: 'passed', review: 'revise', reviewSummary: 'Rim remains', reviewRevision: 0, requirementIds: ['one', 'two'], metRequirementIds: [], qualityEvidence: evidence(findings) };
  const scopeDigest = await digestGeneralImageWorkingScope({ ...context, width: W, height: H, sourceSha256, protectionMaskSha256 });
  const proof = async (outputId: string, pixels: GeneralImagePixels, mask: string | null): Promise<GeneralImageWorkingOutputProof> => ({ version: 'general-image-working-input-v1', taskId: 'task', intentEpoch: 0, outputId, kind: 'image-service', sourceSha256, protectionMaskSha256, scopeDigest, serviceContextDigest: context.serviceContextDigest, width: W, height: H, candidatePixelDigest: await sha256Bytes(decodeGeneralImagePixels(pixels)!), candidatePngDigest: 'b'.repeat(64), effectiveMaskSha256: mask });
  const output = await proof('output', parent, effectiveMaskSha256);
  const heldFootprint = held ? { kind: 'original-permission' as const, permission, isCurrent: () => true } : { kind: 'region-resource' as const, region, permission, isCurrent: () => true };
  expect(await state.retain(candidate, output, context, () => true, heldFootprint)).toBe(true);
  const request = (target: GeneralImageCandidate) => ({ taskId: 'task', intentEpoch: 0, role: 'critic', shareEvidence: true, repairReviewVersion: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, routingPolicyId: 'c'.repeat(64), routing: { route: 'expert-critic', reason: 'generative-review' }, workingReview: state.reviewBinding(target, context) }) as GeneralImageModelRequest;
  function settle(target: GeneralImageCandidate, targetOutput: GeneralImageWorkingOutputProof) {
    const sent = request(target);
    const review: GeneralImageRepairReviewReceipt = { version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, purpose: 'reviewed-repair', verdict: 'revise', taskId: 'task', intentEpoch: 0, outputId: targetOutput.outputId, reviseReviewId: `revise-${targetOutput.outputId}`, reviewSequence: 1, scopeDigest, candidatePixelDigest: targetOutput.candidatePixelDigest, candidatePngDigest: targetOutput.candidatePngDigest, effectiveMaskSha256: targetOutput.effectiveMaskSha256, reviewInputDigest: 'd'.repeat(64), routingPolicyId: sent.routingPolicyId, route: 'expert-critic', model: 'expert', summary: 'Rim remains', issues: ['Pale rim'], metRequirementIds: ['two'], unmetRequirementIds: ['one'] };
    const turn: GeneralImageModelTurnResult = { proposal: { kind: 'critique', verdict: 'revise', summary: review.summary, issues: review.issues, metRequirementIds: review.metRequirementIds, unmetRequirementIds: review.unmetRequirementIds }, receipt: { taskId: 'task', intentEpoch: 0, policyId: sent.routingPolicyId, route: 'expert-critic', model: 'expert', reservedMicros: 10, usage: null }, workingRepairReview: review };
    state.beginRepairReview(sent); state.observeReview(sent, turn); state.selectRepair(target.id);
  }
  const activate = vi.fn(async (value: GeneralImageRepairActivationRequest) => ({ ...value, activationId: 'activation', candidatePixelDigest: value.outputId === output.outputId ? output.candidatePixelDigest : childDigest.value, candidatePngDigest: 'b'.repeat(64), expiresAt: 1000 }));
  const childDigest = { value: '' };
  const worker = { activateRepairInput: activate, activateLocalRepairInput: activate } as unknown as GeneralImageWorkerPort;
  settle(candidate, output);
  const select = (target = candidate) => state.activateRepair(target, context, worker, new AbortController().signal, () => true, () => 0);
  return { state, candidate, output, proof, settle, select, worker, childDigest, heldFootprint };
}

describe('finding-scoped REPAIR selection', () => {
  it('narrows an image-edit REPAIR to open localized findings and holds a footprint matching the worker recompute', async () => {
    const f = await setup([finding(nearBox), finding({ x: 0.9, y: 0.9, width: 0.05, height: 0.05 }, { disposition: 'nonissue', severity: 'none' })]);
    const selected = (await f.select())!;
    expect(selected.input.footprint).toMatchObject({ kind: 'finding-scoped', base: { kind: 'retained-mask', pixels: { rgbaBase64: footprint.rgbaBase64 } }, boxes: [{ x: 21, y: 9, width: 3, height: 3 }], outwardPx: 6 });
    expect(selected.findingScope).toMatchObject({ citedBoxes: [{ x: 21, y: 9, width: 3, height: 3 }], boxes: [{ x: 9, y: 0, width: 27, height: 24 }], outwardPx: 6, unreachable: [] });
    const scoped = selected.input.footprint as Extract<typeof selected.input.footprint, { kind: 'finding-scoped' }>;
    const recomputed = deriveGeneralImageFindingScopedMask({ base: footprint, permission, citedBoxes: scoped.boxes, outwardPx: scoped.outwardPx, width: W, height: H })!;
    expect(selected.footprint?.rgbaBase64).toBe(recomputed.rgbaBase64);
    expect(readGeneralImageRetainedNativeFootprint(selected.heldFootprint, permission)?.rgbaBase64).toBe(recomputed.rgbaBase64);
    expect(generalImageRepairBase(selected.heldFootprint)).toBe(f.heldFootprint);
    const a = alphaOf(selected.footprint!);
    expect(a[10 * W + 22]).toBe(255); expect(a[10 * W + 7]).toBe(0); expect(a[28 * W + 10]).toBe(0);
  });

  it('narrows local integration to finding-scoped when defect boxes are small, and respects full-mask override and the 35% cap', async () => {
    const f = await setup([finding(nearBox, { disposition: 'nonissue' }), finding(nearBox, { severity: 'none' }), finding({ ...nearBox, width: 0 })]);
    const selected = (await f.select())!;
    expect(selected.input.footprint.kind).toBe('retained-mask'); expect(selected.findingScope).toBeUndefined();
    const g = await setup([finding(nearBox)], { kind: 'original-permission' });
    const record = { pixels: parent, output: g.output, footprint: g.heldFootprint };
    const review = { reviseReviewId: 'revise-output', reviewSequence: 1 } as GeneralImageRepairReviewReceipt;
    // Small defect box on full permission (<= 35% area) narrows local integration to finding-scoped.
    const smallBox = { x: 10 / W, y: 10 / H, width: 2 / W, height: 2 / H };
    const scopedLocal = (await activateGeneralImageRepairSelection({ origin: record, review, context, selectionRevision: 9, worker: g.worker, signal: new AbortController().signal, isCurrent: () => true, now: () => 0, localParent: { kind: 'original' }, findings: [finding(smallBox)] }))!;
    expect(scopedLocal.input.footprint.kind).toBe('finding-scoped');
    expect(scopedLocal.findingScope?.citedBoxes).toEqual([{ x: 10, y: 10, width: 2, height: 2 }]);
    // Explicit repairScope: 'full-mask' opts out back to task-permission.
    const fullLocal = (await activateGeneralImageRepairSelection({ origin: record, review, context, selectionRevision: 10, worker: g.worker, signal: new AbortController().signal, isCurrent: () => true, now: () => 0, localParent: { kind: 'original' }, findings: [finding(smallBox)], repairScope: 'full-mask' }))!;
    expect(fullLocal.input.footprint.kind).toBe('task-permission');
    expect(fullLocal.findingScope).toBeUndefined();
    // When defect boxes exceed 35% of the parent mask area, local integration falls back to full retained-mask.
    const narrowBase = await setup();
    const narrowRecord = { pixels: parent, output: narrowBase.output, footprint: narrowBase.heldFootprint };
    const wideLocal = (await activateGeneralImageRepairSelection({ origin: narrowRecord, review, context, selectionRevision: 11, worker: narrowBase.worker, signal: new AbortController().signal, isCurrent: () => true, now: () => 0, localParent: { kind: 'original' }, findings: [finding({ x: 8 / W, y: 6 / H, width: 10 / W, height: 18 / H })] }))!;
    expect(wideLocal.input.footprint.kind).toBe('retained-mask');
    expect(wideLocal.findingScope).toBeUndefined();
  });

  it('uses a task-permission base when the parent used task permission', async () => {
    const f = await setup([finding(nearBox)], { kind: 'original-permission' });
    const selected = (await f.select())!;
    expect(selected.input.footprint).toMatchObject({ kind: 'finding-scoped', base: { kind: 'task-permission' } });
    expect(alphaOf(selected.footprint!).filter(Boolean).length).toBe(27 * 24); // the box padded by 12 and clipped at y=0
  });

  it('still returns a selection with an all-zero footprint when every box is unreachable', async () => {
    const f = await setup([finding({ x: 70 / W, y: 26 / H, width: 2 / W, height: 2 / H })]);
    const selected = (await f.select())!;
    expect(selected.findingScope).toMatchObject({ unreachable: [0], bounds: null });
    expect(alphaOf(selected.footprint!).every(value => value === 0)).toBe(true);
  });

  it('chains the next finding-scoped repair from the first base, not the narrowed mask', async () => {
    const f = await setup();
    const selected = (await f.select())!;
    const childPixels = image((x, y) => alphaOf(selected.footprint!)[y * W + x] ? [1, 2, 3, 255] : inBase(x, y) ? [200, y, 9, 255] : [x, y, 9, 255]);
    const childOutput = await f.proof('child', childPixels, await sha256Bytes(decodeGeneralImagePixels(selected.footprint!)!));
    f.childDigest.value = childOutput.candidatePixelDigest;
    // A later open finding inside the base but outside the narrowed mask.
    const child: GeneralImageCandidate = { ...f.candidate, id: 'child', pixels: childPixels, qualityEvidence: evidence([finding({ x: 8 / W, y: 24 / H, width: 2 / W, height: 2 / H })]) };
    expect(await f.state.retain(child, childOutput, context, () => true, selected.heldFootprint)).toBe(true);
    f.settle(child, childOutput);
    const next = (await f.select(child))!;
    expect(next).not.toBeNull();
    expect(next.input.footprint).toMatchObject({ kind: 'finding-scoped', base: { kind: 'retained-mask', pixels: { rgbaBase64: footprint.rgbaBase64 } }, boxes: [{ x: 8, y: 24, width: 2, height: 2 }] });
    expect(next.findingScope?.unreachable).toEqual([]);
    expect(generalImageRepairBase(next.heldFootprint)).toBe(f.heldFootprint);
  });

  it('keeps the reviewed proposal as the preservation baseline when wider local findings use the retained mask', async () => {
    const f = await setup();
    const first = (await f.select())!;
    const repairBase = generalImageRepairBase(first.heldFootprint)!;
    const childPixels = image((x, y) => x === 22 && y === 9 ? [12, 3, 4, 255] : inBase(x, y) ? [200, y, 9, 255] : [x, y, 9, 255]);
    const childOutput = await f.proof('child', childPixels, await sha256Bytes(decodeGeneralImagePixels(first.footprint!)!));
    f.childDigest.value = childOutput.candidatePixelDigest;
    const selected = (await activateGeneralImageRepairSelection({
      origin: { pixels: childPixels, output: childOutput, footprint: first.heldFootprint, repairBase },
      review: { reviseReviewId: 'revise-child', reviewSequence: 2 } as GeneralImageRepairReviewReceipt,
      context,
      selectionRevision: 2,
      worker: f.worker,
      signal: new AbortController().signal,
      isCurrent: () => true,
      now: () => 0,
      localParent: { kind: 'original' },
      repairScope: 'finding-boxes',
      findings: [finding({ x: 8 / W, y: 6 / H, width: 10 / W, height: 18 / H })],
    }))!;
    expect(selected.input.footprint).toMatchObject({ kind: 'retained-mask', pixels: { rgbaBase64: first.footprint!.rgbaBase64 } });
    expect(selected.input.pixels).toBe(childPixels);
    expect(selected.heldFootprint).toBe(first.heldFootprint);
    expect(selected.preserveProposal).toBe(true);
  });

  it('expands a partial contact-shadow finding on a composite-grounding repair to the full subject seam while keeping client and worker recompute identical', async () => {
    const compositeContext: GeneralImageWorkingContext = {
      ...context,
      goal: 'The lockers look pasted onto the floor. Make them sit in the room: shadow where they touch the floor.',
    };
    // Right-half-only contact finding (x=14..20, y=23..28) on the subject inBase (x=6..19, y=4..25).
    const rightOnlyContact = finding(
      { x: 14 / W, y: 23 / H, width: 6 / W, height: 5 / H },
      { category: 'contact', candidateObservation: 'Floor contact shadow stops halfway along the base' },
    );
    const f = await setup([rightOnlyContact], { kind: 'original-permission' });
    const subjectAlpha = alphaOf(footprint);
    const subjectRegion: GeneralImageRegionResource = {
      id: 'region_lockers', taskId: 'task', intentEpoch: 0, sourceAssetId: 'source',
      sourceSha256: f.output.sourceSha256, maskSha256: 'e'.repeat(64), width: W, height: H, version: 1,
      bounds: { x: 6, y: 4, width: 14, height: 22 }, coverage: subjectAlpha.filter(Boolean).length / (W * H),
      parentIds: [], overlayPreviewId: null, provenance: 'model', modelId: 'sam3.1-multiplex',
      checkpointSha256: 'a'.repeat(64), score: 0.9, scoreKind: 'detector-confidence',
      alpha8Base64: btoa(String.fromCharCode(...subjectAlpha)),
    };
    const scopeDigest = await digestGeneralImageWorkingScope({
      ...compositeContext, width: W, height: H, sourceSha256: f.output.sourceSha256, protectionMaskSha256: f.output.protectionMaskSha256,
    });
    const compOutput = { ...f.output, scopeDigest };
    const compReview = {
      version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, purpose: 'reviewed-repair' as const, verdict: 'revise' as const,
      taskId: 'task', intentEpoch: 0, outputId: compOutput.outputId, reviseReviewId: 'rev-comp', reviewSequence: 1,
      scopeDigest, candidatePixelDigest: compOutput.candidatePixelDigest, candidatePngDigest: compOutput.candidatePngDigest,
      effectiveMaskSha256: compOutput.effectiveMaskSha256, reviewInputDigest: 'd'.repeat(64), routingPolicyId: 'c'.repeat(64),
      route: 'expert-critic' as const, model: 'expert', summary: 'Shadow missing on left base', issues: ['Floor shadow stops partway'],
      metRequirementIds: [], unmetRequirementIds: ['one'],
    };
    const compWorker = {
      activateRepairInput: vi.fn(async (value: GeneralImageRepairActivationRequest) => ({
        ...value, activationId: 'activation-comp', candidatePixelDigest: compOutput.candidatePixelDigest, candidatePngDigest: compOutput.candidatePngDigest, expiresAt: 1000,
      })),
    } as unknown as GeneralImageWorkerPort;
    const selected = (await activateGeneralImageRepairSelection({
      origin: { pixels: parent, output: compOutput, footprint: f.heldFootprint },
      review: compReview,
      context: compositeContext,
      selectionRevision: 2,
      worker: compWorker,
      signal: new AbortController().signal,
      isCurrent: () => true,
      now: () => 0,
      findings: [rightOnlyContact],
      regions: [subjectRegion],
    }))!;
    expect(selected).not.toBeNull();
    expect(selected.input.footprint.kind).toBe('finding-scoped');
    const scoped = selected.input.footprint as Extract<typeof selected.input.footprint, { kind: 'finding-scoped' }>;
    // Full subject width x=6..19 must be covered by the expanded seam boxes (not just x=14..19).
    expect(Math.min(...scoped.boxes.map(b => b.x))).toBeLessThanOrEqual(6);
    expect(Math.max(...scoped.boxes.map(b => b.x + b.width))).toBeGreaterThanOrEqual(20);
    // Worker recompute from payload matches client footprint byte for byte.
    const recomputed = deriveGeneralImageFindingScopedMask({
      base: null, permission, citedBoxes: scoped.boxes, outwardPx: scoped.outwardPx, width: W, height: H,
    })!;
    expect(selected.footprint?.rgbaBase64).toBe(recomputed.rgbaBase64);
  });
});
