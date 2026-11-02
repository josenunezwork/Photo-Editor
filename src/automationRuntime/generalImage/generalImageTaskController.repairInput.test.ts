import { parseGeneralImageServiceRequest } from '@/lib/automation/generalImage/protocol';
import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import { digestGeneralImageWorkingScope } from '@/lib/automation/generalImage/workingInputProtocol';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, type GeneralImageRepairActivationRequest } from '@/lib/automation/generalImage/repairInputTypes';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest, type GeneralImagePixels, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import type { GeneralImageRegionResource } from '@/lib/automation/generalImage/regionTypes';
import type { GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import { GeneralImageImageServiceError } from '@/lib/automation/generalImage/errors';
import { createGeneralImageTaskController } from './generalImageTaskController';
const px = (values: readonly number[]) => encodeGeneralImagePixels(3, 1, new Uint8Array(values))!;
const source: GeneralImageAsset = { id: 'source', name: 'Original', role: 'source', ...px([1,2,3,255, 4,5,6,255, 7,8,9,255]) };
const mask: GeneralImageAsset = { id: 'mask', name: 'Permission', role: 'mask', ...px([0,0,0,0, 0,0,0,255, 0,0,0,255]) };
const first = px([1,2,3,255, 40,50,60,255, 7,8,9,255]);
const incumbentPixels = px([1,2,3,255, 4,5,6,255, 70,80,90,255]);
const second = px([1,2,3,255, 45,50,60,255, 7,8,9,255]);
const narrow = px([0,0,0,0, 0,0,0,255, 0,0,0,0]);
const service = { provider: 'image-test', model: 'image-model', maxCostMicrosPerCall: 10, executionRevision: 'fixed' };
async function fixture(options: Readonly<{ noOp?: boolean; substituteExterior?: boolean; capability?: boolean; inspect?: boolean; incumbent?: boolean }> = {}) {
  let planner: GeneralImageModelRequest; let sequence = 0; let plannerStep = 0; let inspected = false; let experimentSequence = 0;
  const outputs = new Map<string, GeneralImageWorkingOutputProof>();
  const sourceSha256 = await sha256Bytes(decodeGeneralImagePixels(source)!); const protectionMaskSha256 = await sha256Bytes(decodeGeneralImagePixels(mask)!); const effectiveMaskSha256 = await sha256Bytes(decodeGeneralImagePixels(narrow)!); const serviceContextDigest = await digestGeneralImageImageServiceContext(service);
  const region: GeneralImageRegionResource = { id: 'region', taskId: 'task', intentEpoch: 0, sourceAssetId: 'source', sourceSha256, maskSha256: await sha256Bytes(new Uint8Array([0,255,0])), width: 3, height: 1, provenance: 'model', modelId: 'sam2.1-hiera-small', checkpointSha256: 'c'.repeat(64), version: 1, bounds: { x: 1, y: 0, width: 1, height: 1 }, coverage: 1 / 3, score: 0.9, scoreKind: 'predicted-iou', parentIds: [], overlayPreviewId: null, alpha8Base64: btoa(String.fromCharCode(0,255,0)) };
  async function output(pixels: GeneralImagePixels, kind: 'python' | 'image-service', regional = true) {
    const proof: GeneralImageWorkingOutputProof = { version: 'general-image-working-input-v1', taskId: planner.taskId, intentEpoch: planner.intentEpoch, outputId: `output-${++sequence}`, kind, sourceSha256, protectionMaskSha256, scopeDigest: await digestGeneralImageWorkingScope({ taskId: planner.taskId, intentEpoch: planner.intentEpoch, width: 3, height: 1, sourceSha256, protectionMaskSha256, serviceContextDigest, goal: planner.goal, userDirections: planner.userDirections, requirements: planner.requirements.map(({ id, text, proof }) => ({ id, text, ...(proof ? { proof } : {}) })) }), serviceContextDigest, width: 3, height: 1, candidatePixelDigest: await sha256Bytes(decodeGeneralImagePixels(pixels)!), candidatePngDigest: 'b'.repeat(64), effectiveMaskSha256: regional ? effectiveMaskSha256 : protectionMaskSha256 };
    outputs.set(proof.outputId, proof); return proof;
  }
  const worker: GeneralImageWorkerPort = {
    status: vi.fn<GeneralImageWorkerPort['status']>(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'planner', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: service, repairInput: { version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, ready: options.capability !== false }, generativeReview: { version: 'general-image-generative-review-v1', executionRevision: 'direct-expert-generative-review-v1', ready: true }, regionCapabilities: [{ modelId: region.modelId, checkpointSha256: region.checkpointSha256, scoreModes: [{ promptKind: 'geometric', scoreKind: 'predicted-iou' }] }] })),
    propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
      if (request.role === 'planner') {
        planner = request;
        if (plannerStep++ === 0) return generalImageTestTurn(request, { kind: 'plan', requirements: ['Preserve identity', 'Fix appearance'], summary: 'A bounded repair' });
        if (options.incumbent && plannerStep === 2) return generalImageTestTurn(request, { kind: 'experiment', program: 'incumbent', explanation: 'Retain a partial accepted result', requirementIds: ['req-1'] });
        if (plannerStep === (options.incumbent ? 3 : 2)) return generalImageTestTurn(request, { kind: 'region', operation: { kind: 'segment', sourceAssetId: 'source', modelId: region.modelId, prompt: { kind: 'geometric', foreground: [[1.5,0.5]], background: [], box: null } }, explanation: 'Find the object' });
        if (plannerStep === (options.incumbent ? 4 : 3)) return generalImageTestTurn(request, { kind: 'experiment', program: 'first', targetRegionId: region.id, explanation: 'First edit', requirementIds: ['req-1','req-2'] });
        if (options.capability !== false) {
          expect(request.repairInput).toMatchObject({ sourceAssetId: 'REPAIR', verdict: 'revise', summary: 'Preserve the shape; fix appearance', issues: ['The middle object looks wrong'] });
          expect(request.previews.filter(item => item.assetId === 'REPAIR' && item.role === 'candidate' && item.crop === undefined)).toHaveLength(1);
        } else { expect(request.repairInput).toBeUndefined(); return generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Unsupported peer', unmet: ['Appearance'] }); }
        if (options.inspect && !inspected) { inspected = true; return generalImageTestTurn(request, { kind: 'inspect', views: [{ assetId: 'REPAIR', rect: { x: 0, y: 0, width: 1, height: 1 } }] }); }
        if (worker.imageEdit && vi.mocked(worker.imageEdit).mock.calls.length > 0) return generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'No accepted improvement', unmet: ['Appearance'] });
        return generalImageTestTurn(request, { kind: 'image-edit', prompt: 'Fix the actual issue', sourceAssetId: 'REPAIR', maskAssetId: 'mask', explanation: 'Bounded repair', requirementIds: ['req-1','req-2'] });
      }
      const proof = outputs.get(request.workingReview!.outputId)!;
      if (options.incumbent && proof.outputId === 'output-1') {
        const turn = generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Partial accepted result', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'] });
        return { ...turn, workingAcceptedReview: { version: 'general-image-working-input-v1', taskId: request.taskId, intentEpoch: request.intentEpoch, outputId: proof.outputId, acceptedReviewId: 'accepted', scopeDigest: proof.scopeDigest, candidatePixelDigest: proof.candidatePixelDigest, reviewInputDigest: 'e'.repeat(64), routingPolicyId: request.routingPolicyId, model: turn.receipt.model, metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'] } };
      }
      if (proof.kind === 'python') {
        expect(request.repairReviewVersion).toBe(options.capability === false ? undefined : GENERAL_IMAGE_REPAIR_INPUT_SCHEMA);
        const turn = generalImageTestTurn(request, { kind: 'critique', verdict: 'revise', summary: 'Preserve the shape; fix appearance', issues: ['The middle object looks wrong'], metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'] });
        return options.capability === false ? turn : { ...turn, workingRepairReview: { version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, purpose: 'reviewed-repair', verdict: 'revise', taskId: request.taskId, intentEpoch: request.intentEpoch, outputId: proof.outputId, reviseReviewId: 'revise', reviewSequence: 1, scopeDigest: proof.scopeDigest, candidatePixelDigest: proof.candidatePixelDigest, candidatePngDigest: proof.candidatePngDigest, effectiveMaskSha256: proof.effectiveMaskSha256, reviewInputDigest: 'd'.repeat(64), routingPolicyId: request.routingPolicyId, route: turn.receipt.route === 'expert-critic' ? 'expert-critic' : 'critic', model: turn.receipt.model, summary: turn.proposal.kind === 'critique' ? turn.proposal.summary : '', issues: ['The middle object looks wrong'], metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'] } };
      }
      return generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Repaired', issues: [], metRequirementIds: ['req-1','req-2'], unmetRequirementIds: [] });
    }),
    region: vi.fn<NonNullable<GeneralImageWorkerPort['region']>>(async () => ({ regions: [region], outcome: { kind: 'alternatives', matchedCount: 1, returnedCount: 1, hasMore: false } })),
    experiment: vi.fn<GeneralImageWorkerPort['experiment']>(async request => { const pixels = options.incumbent && experimentSequence++ === 0 ? incumbentPixels : first; return { kind: 'candidate', pixels, workingOutput: await output(pixels, 'python', request.targetRegionId !== undefined), report: { summary: 'First edit', measurements: {} } }; }),
    activateRepairInput: vi.fn(async (request: GeneralImageRepairActivationRequest) => ({ ...request, activationId: 'repair-activation', candidatePixelDigest: outputs.get(request.outputId)!.candidatePixelDigest, candidatePngDigest: outputs.get(request.outputId)!.candidatePngDigest, expiresAt: Date.now() + 60_000 })),
    imageEdit: vi.fn<GeneralImageWorkerPort['imageEdit']>(async () => { const pixels = options.noOp ? first : options.substituteExterior ? px([1,2,3,255, 45,50,60,255, 70,8,9,255]) : second; return { pixels, workingOutput: await output(pixels, 'image-service'), summary: 'Repair', measurements: {}, chargedMicros: 10, costStatus: 'reported' }; }), cancel: vi.fn(async () => undefined),
  };
  const previewCalls: Readonly<{ image: GeneralImagePixels; assetId: string }>[] = [];
  const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, { createTaskId: () => 'task', createPreview: async (image, assetId, role) => { previewCalls.push({ image, assetId }); return { assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' }; } });
  const start = () => controller.start({ goal: 'Repair appearance', assets: [source, mask], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 20, maxModelCostMicros: 5_000_000 });
  return { worker, controller, start, previewCalls };
}
describe('ordinary reviewed REPAIR dispatch', () => {
  it('uses the exact revise pixels/footprint beside ORIGINAL authority and reviews the child independently', async () => {
    const f = await fixture(); await f.start();
    expect(f.worker.activateRepairInput).toHaveBeenCalledOnce(); expect(f.worker.imageEdit).toHaveBeenCalledOnce();
    const request = vi.mocked(f.worker.imageEdit).mock.calls[0]![0];
    expect(request).toMatchObject({ source, mask, repairInput: { purpose: 'reviewed-repair', pixels: first, footprint: { kind: 'retained-mask', pixels: narrow } } });
    expect(parseGeneralImageServiceRequest(request)).not.toBeNull();
    expect(request).not.toHaveProperty('workingInput'); expect(request).not.toHaveProperty('method'); expect(request).not.toHaveProperty('targetRegionId');
    expect(f.previewCalls.some(item => item.assetId === 'REPAIR' && item.image.rgbaBase64 === first.rgbaBase64)).toBe(true);
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'ready', incumbentCandidateId: 'candidate-2', imageCostMicros: 10 });
    expect(f.controller.getSnapshot().candidates[0]?.review).toBe('revise');
    expect(vi.mocked(f.worker.propose).mock.calls.filter(([request]) => request.role === 'critic').map(([request]) => request.routing.route)).toEqual(['critic','expert-critic']); f.controller.dispose();
  });
  it('retains the accepted incumbent separately while showing and dispatching the exact unaccepted repair preview', async () => {
    const f = await fixture({ incumbent: true }); await f.start();
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'ready', incumbentCandidateId: 'candidate-1' });
    const actual = vi.mocked(f.worker.imageEdit).getMockImplementation()!;
    vi.mocked(f.worker.imageEdit).mockImplementation(async (request, signal) => {
      expect(f.controller.getSnapshot().incumbentCandidateId).toBe('candidate-1');
      expect(request.repairInput?.pixels).toEqual(first); expect(request.repairInput?.pixels).not.toEqual(incumbentPixels);
      return actual(request, signal);
    });
    await f.controller.proceed();
    const repairPlanner = vi.mocked(f.worker.propose).mock.calls.find(([request]) => request.role === 'planner' && request.repairInput)?.[0];
    expect(repairPlanner?.previews.some(item => item.assetId === 'previous-candidate')).toBe(true);
    expect(f.previewCalls.some(item => item.assetId === 'previous-candidate' && item.image.rgbaBase64 === incumbentPixels.rgbaBase64)).toBe(true);
    expect(f.previewCalls.some(item => item.assetId === 'REPAIR' && item.image.rgbaBase64 === first.rgbaBase64)).toBe(true);
    expect(f.controller.getSnapshot().candidates.find(item => item.id === 'candidate-2')?.review).toBe('revise');
    expect(f.controller.getSnapshot().incumbentCandidateId).toBe('candidate-3'); f.controller.dispose();
  });
  it('rejects changed parent-exterior pixels before child admission or final critique', async () => {
    const f = await fixture({ substituteExterior: true }); await f.start();
    expect(f.worker.imageEdit).toHaveBeenCalledOnce(); expect(f.controller.getSnapshot().candidates).toHaveLength(1);
    expect(vi.mocked(f.worker.propose).mock.calls.filter(([request]) => request.role === 'critic')).toHaveLength(1);
    expect(f.controller.getSnapshot().imageCostMicros).toBe(10); f.controller.dispose();
  });
  it('does not count inherited edits as progress or spend a critic call for a parent-relative no-op', async () => {
    const f = await fixture({ noOp: true }); await f.start();
    expect(f.worker.imageEdit).toHaveBeenCalledOnce(); expect(f.controller.getSnapshot().candidates.at(-1)?.measurement.changedPixels).toBe(0);
    expect(vi.mocked(f.worker.propose).mock.calls.filter(([request]) => request.role === 'critic')).toHaveLength(1); f.controller.dispose();
  });
  it('does not advertise or negotiate repair provenance with an unavailable peer', async () => {
    const f = await fixture({ capability: false }); await f.start(); expect(f.worker.activateRepairInput).not.toHaveBeenCalled(); expect(f.worker.imageEdit).not.toHaveBeenCalled(); f.controller.dispose();
  });
  it('resolves only the current REPAIR alias through the existing bounded crop path', async () => {
    const f = await fixture({ inspect: true }); await f.start();
    expect(f.controller.getSnapshot().inspections).toBe(1);
    const request = vi.mocked(f.worker.propose).mock.calls.find(([request]) => request.role === 'planner' && request.previews.some(item => item.assetId === 'REPAIR' && item.crop !== undefined))?.[0];
    expect(request?.repairInput?.sourceAssetId).toBe('REPAIR');
    expect(request?.previews.find(item => item.assetId === 'REPAIR' && item.crop)?.crop).toMatchObject({ sourceWidth: 3, sourceHeight: 1 });
    expect(f.worker.imageEdit).toHaveBeenCalledOnce(); f.controller.dispose();
  });
  it('refuses an activation that settles after Stop before any image charge', async () => {
    const f = await fixture(); let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
    const actual = vi.mocked(f.worker.activateRepairInput!).getMockImplementation()!;
    vi.mocked(f.worker.activateRepairInput!).mockImplementation(async (request, signal) => { await gate; return actual(request, signal); });
    const running = f.start(); await vi.waitFor(() => expect(f.worker.activateRepairInput).toHaveBeenCalledOnce());
    const stopped = f.controller.stop(); release(); await Promise.all([running, stopped]);
    expect(f.worker.imageEdit).not.toHaveBeenCalled(); expect(f.controller.getSnapshot().imageCostMicros).toBe(0); f.controller.dispose();
  });
  it.each(['notSent','unknown'] as const)('preserves existing %s accounting and refuses to resurrect a fenced parent', async dispatch => {
    const f = await fixture(); vi.mocked(f.worker.imageEdit).mockRejectedValueOnce(new GeneralImageImageServiceError('unknown', dispatch));
    // The next planner response finishes instead of reusing a failed dispatch.
    const actual = vi.mocked(f.worker.propose).getMockImplementation()!;
    vi.mocked(f.worker.propose).mockImplementation(async (request, signal) => request.role === 'planner' && vi.mocked(f.worker.imageEdit).mock.calls.length > 0 ? generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Image request settled', unmet: ['Appearance'] }) : actual(request, signal));
    await f.start(); expect(f.worker.imageEdit).toHaveBeenCalledOnce();
    expect(f.controller.getSnapshot().imageCostMicros).toBe(dispatch === 'notSent' ? 0 : 10);
    const lastPlanner = vi.mocked(f.worker.propose).mock.calls.filter(([request]) => request.role === 'planner').at(-1)?.[0];
    if (dispatch === 'unknown') expect(lastPlanner?.repairInput).toBeUndefined();
    f.controller.dispose();
  });
  it('reserves REPAIR against caller-supplied source aliases before worker contact', async () => {
    const f = await fixture(); await f.controller.start({ goal: 'Edit', assets: [{ ...source, id: 'REPAIR' }], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 20, maxModelCostMicros: 5_000_000 }); expect(f.worker.status).not.toHaveBeenCalled(); expect(f.controller.getSnapshot().phase).toBe('failed'); f.controller.dispose();
  });
});
