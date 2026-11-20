import { describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { decodeGeneralImagePixels, encodeGeneralImagePixels, measureGeneralImageCandidate } from '@/lib/automation/generalImage/pixels';
import { digestGeneralImageWorkingScope } from '@/lib/automation/generalImage/workingInputProtocol';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, type GeneralImageRepairActivationRequest, type GeneralImageRepairReviewReceipt } from '@/lib/automation/generalImage/repairInputTypes';
import type { GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import type { GeneralImageAsset, GeneralImageCandidate, GeneralImageModelRequest, GeneralImageModelTurnResult, GeneralImagePixels, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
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

  it('routes a lossless Python near-miss with a localized floor-contact defect box to finding-scoped REPAIR + ORIGINAL reference without touching upper pixels', async () => {
    const { createGeneralImageTaskController } = await import('./generalImageTaskController');
    const { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } = await import('@/test/generalImageModelFixture');
    const { digestGeneralImageImageServiceContext } = await import('@/lib/automation/generalImage/imageServiceContext');
    const { GENERAL_IMAGE_ORIGINAL_REFERENCE_LIMITS, GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA } = await import('@/lib/automation/generalImage/originalReferenceTypes');
    const { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA } = await import('@/lib/automation/generalImage/qualityEvidenceTypes');
    const { GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA } = await import('@/lib/automation/generalImage/localRepairInputTypes');
    const { GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA } = await import('@/lib/automation/generalImage/continuationReviewTypes');
    const { GENERAL_IMAGE_PROTOCOL } = await import('@/lib/automation/generalImage/types');
    const { parseGeneralImageServiceRequest } = await import('@/lib/automation/generalImage/protocol');

    const W = 80;
    const H = 80;
    const fillRect = (base: Uint8Array, y0: number, y1: number, rgba: readonly [number, number, number, number]) => {
      for (let y = y0; y < y1; y += 1) {
        for (let x = 0; x < W; x += 1) {
          const i = (y * W + x) * 4;
          base[i] = rgba[0]; base[i + 1] = rgba[1]; base[i + 2] = rgba[2]; base[i + 3] = rgba[3];
        }
      }
    };
    const srcBytes = new Uint8Array(W * H * 4);
    fillRect(srcBytes, 0, 56, [72, 62, 54, 255]); // upper warm brown lockers
    fillRect(srcBytes, 56, 80, [156, 162, 168, 255]); // concrete floor
    const cand1Bytes = new Uint8Array(srcBytes);
    fillRect(cand1Bytes, 0, 56, [88, 94, 98, 255]); // lossless Python cooled lockers; floor untouched
    const cand2Bytes = new Uint8Array(cand1Bytes);
    fillRect(cand2Bytes, 58, 74, [96, 102, 108, 255]); // paid REPAIR adds floor shadow ONLY in the bottom box; upper lockers unchanged

    const bigSource: GeneralImageAsset = { id: 'source', name: 'Original', role: 'source', ...encodeGeneralImagePixels(W, H, srcBytes)! };
    const cand1Px = encodeGeneralImagePixels(W, H, cand1Bytes)!;
    const cand2Px = encodeGeneralImagePixels(W, H, cand2Bytes)!;
    const service = { provider: 'image-test', model: 'image-model', maxCostMicrosPerCall: 10, executionRevision: 'fixed' };
    const sourceSha256 = await sha256Bytes(srcBytes);
    const serviceContextDigest = await digestGeneralImageImageServiceContext(service);
    const recipientDigest = 'e'.repeat(64);
    const outputs = new Map<string, GeneralImageWorkingOutputProof>();
    let seq = 0;
    let plannerStep = 0;
    const planners: GeneralImageModelRequest[] = [];
    const makeProof = async (req: GeneralImageModelRequest, px: GeneralImagePixels, kind: 'python' | 'image-service'): Promise<GeneralImageWorkingOutputProof> => {
      const scopeDigest = await digestGeneralImageWorkingScope({ taskId: req.taskId, intentEpoch: req.intentEpoch, width: W, height: H, sourceSha256, protectionMaskSha256: null, serviceContextDigest, goal: req.goal, userDirections: req.userDirections, requirements: req.requirements.map(({ id, text, proof }) => ({ id, text, ...(proof ? { proof } : {}) })) });
      const proof: GeneralImageWorkingOutputProof = { version: 'general-image-working-input-v1', taskId: req.taskId, intentEpoch: req.intentEpoch, outputId: `out-${++seq}`, kind, sourceSha256, protectionMaskSha256: null, scopeDigest, serviceContextDigest, width: W, height: H, candidatePixelDigest: await sha256Bytes(decodeGeneralImagePixels(px)!), candidatePngDigest: 'b'.repeat(64), effectiveMaskSha256: null };
      outputs.set(proof.outputId, proof);
      return proof;
    };

    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: 'planner', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY,
        imageService: service,
        workingInput: { version: 'general-image-working-input-v1' as const, ready: true },
        repairInput: { version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, ready: true },
        localRepairInput: { version: GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA, ready: true },
        continuationReview: { version: GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA, ready: true },
        generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
        qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true },
        originalReference: { version: GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA, ready: true, executionRevision: service.executionRevision, recipientDigest, ...GENERAL_IMAGE_ORIGINAL_REFERENCE_LIMITS },
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async req => {
        if (req.role === 'planner') {
          planners.push(req);
          plannerStep += 1;
          if (plannerStep === 1) return generalImageTestTurn(req, { kind: 'plan', requirements: ['Match warehouse lighting', 'Add floor contact shadow'], summary: 'Harmonize first then add shadow' });
          if (plannerStep === 2) return generalImageTestTurn(req, { kind: 'experiment', program: 'def edit(images, context): return harmonize_subject_to_scene(images["source"], mask)', explanation: 'Cool lockers on device.', requirementIds: ['req-1', 'req-2'] });
          return generalImageTestTurn(req, { kind: 'image-edit', sourceAssetId: 'REPAIR', maskAssetId: null, reference: { source: 'ORIGINAL' }, prompt: 'Add a realistic soft floor contact shadow along the locker base while keeping the upper lockers unchanged.', explanation: 'Crop-focused paid REPAIR on lossless Python near-miss.', requirementIds: ['req-2'] });
        }
        const proof = outputs.get(req.workingReview!.outputId)!;
        if (proof.kind === 'python') {
          const quality = req.qualityEvidence!;
          const viewIds = quality.views.filter(v => v.kind === 'individual-full').map(v => v.viewId).slice(0, 2);
          const turn = generalImageTestTurn(req, {
            kind: 'critique', verdict: 'revise', summary: 'Cooled the lockers cleanly, but left the floor contact shadow missing.', issues: ['Missing floor contact shadow along locker base'],
            metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'],
            qualityEvidence: {
              version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: quality.viewSetDigest,
              findings: [{ requirementId: 'req-2', viewIds, bbox: { x: 0.05, y: 0.725, width: 0.9, height: 0.2 }, category: 'contact', sourceObservation: 'No contact shadow on floor.', candidateObservation: 'Floor contact shadow still missing.', origin: 'inherited', disposition: 'defect', severity: 'major', confidence: 'high', suggestedIntervention: 'bounded-image-repair' }],
            },
          });
          return { ...turn, workingRepairReview: { version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, purpose: 'reviewed-repair', verdict: 'revise', taskId: req.taskId, intentEpoch: req.intentEpoch, outputId: proof.outputId, reviseReviewId: 'rev-python-1', reviewSequence: 1, scopeDigest: proof.scopeDigest, candidatePixelDigest: proof.candidatePixelDigest, candidatePngDigest: proof.candidatePngDigest, effectiveMaskSha256: null, reviewInputDigest: 'd'.repeat(64), routingPolicyId: req.routingPolicyId, route: 'critic', model: turn.receipt.model, summary: 'Cooled the lockers cleanly, but left the floor contact shadow missing.', issues: ['Missing floor contact shadow along locker base'], metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'] } };
        }
        return generalImageTestTurn(req, { kind: 'critique', verdict: 'accept', summary: 'Added soft floor shadow while preserving cooled lockers.', issues: [], metRequirementIds: ['req-1', 'req-2'], unmetRequirementIds: [], qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: req.qualityEvidence!.viewSetDigest, findings: [] } });
      }),
      experiment: vi.fn<GeneralImageWorkerPort['experiment']>(async () => ({ kind: 'candidate', pixels: cand1Px, workingOutput: await makeProof(planners.at(-1)!, cand1Px, 'python'), report: { summary: 'Cooled lockers.', measurements: {} } })),
      activateRepairInput: vi.fn(async (req: GeneralImageRepairActivationRequest) => ({ ...req, activationId: 'repair-act-1', candidatePixelDigest: outputs.get(req.outputId)!.candidatePixelDigest, candidatePngDigest: outputs.get(req.outputId)!.candidatePngDigest, expiresAt: Date.now() + 60_000 })),
      imageEdit: vi.fn<GeneralImageWorkerPort['imageEdit']>(async () => ({ pixels: cand2Px, workingOutput: await makeProof(planners.at(-1)!, cand2Px, 'image-service'), summary: 'Added floor contact shadow.', measurements: {}, chargedMicros: 10, costStatus: 'reported' })),
      cancel: vi.fn(async () => undefined),
    };

    const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, {
      createTaskId: () => 'task-rank6',
    });
    await controller.start({
      goal: 'Ground the lockers in the warehouse',
      assets: [bigSource],
      binding: { documentId: 'doc', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 10,
      maxModelCostMicros: 5_000_000,
      originalReferenceSharing: {
        version: GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA,
        sourceAssetId: bigSource.id,
        sourceSha256,
        width: W,
        height: H,
        imageService: service,
        recipientDigest,
      },
    });

    const repairPlanner = planners.find(req => req.repairInput !== undefined);
    expect(repairPlanner).toBeDefined();
    expect(repairPlanner?.repairInput).toMatchObject({ sourceAssetId: 'REPAIR', verdict: 'revise' });
    expect(repairPlanner?.originalReferenceEligible).toBe(true);
    expect(worker.imageEdit).toHaveBeenCalledOnce();
    const editCall = vi.mocked(worker.imageEdit).mock.calls[0]![0];
    expect(parseGeneralImageServiceRequest(editCall)).not.toBeNull();
    expect(editCall.reference).toEqual({ source: 'ORIGINAL' });
    expect(editCall.repairInput?.pixels).toEqual(cand1Px);
    expect(editCall.repairInput?.footprint.kind).toBe('finding-scoped');
    expect(editCall.targetRects).toEqual([{ x: 4, y: 58, width: 72, height: 16 }]);
    const finalCandidate = controller.getSnapshot().candidates.at(-1)!;
    expect(finalCandidate.review).toBe('accepted');
    // Upper locker rows (y=0..45, outside the finding-scoped floor box + outward padding) stay bit-exact to Candidate 1.
    const finalBytes = decodeGeneralImagePixels(finalCandidate.pixels)!;
    for (let y = 0; y < 40; y += 1) {
      for (let x = 0; x < W; x += 1) {
        const i = (y * W + x) * 4;
        expect(finalBytes.slice(i, i + 4)).toEqual(cand1Bytes.slice(i, i + 4));
      }
    }
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', imageCostMicros: 10 });
    controller.dispose();
  });
});
