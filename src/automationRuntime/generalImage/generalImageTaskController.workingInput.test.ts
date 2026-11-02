import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import { digestGeneralImageWorkingScope } from '@/lib/automation/generalImage/workingInputProtocol';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest, type GeneralImagePixels, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import type { GeneralImageWorkingActivationRequest, GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import { createGeneralImageTaskController } from './generalImageTaskController';
const px = (values: readonly number[]) => encodeGeneralImagePixels(3, 1, new Uint8Array(values))!;
const source: GeneralImageAsset = { id: 'source', name: 'Original', role: 'source', ...px([1,2,3,255, 4,5,6,255, 7,8,9,255]) };
const mask: GeneralImageAsset = { id: 'mask', name: 'Permission', role: 'mask', ...px([0,0,0,0, 0,0,0,255, 0,0,0,255]) };
const first = px([1,2,3,255, 40,50,60,255, 7,8,9,255]);
const second = px([1,2,3,255, 40,50,60,255, 70,80,90,255]);
const service = { provider: 'image-test', model: 'image-model', maxCostMicrosPerCall: 10, executionRevision: 'fixed' };

describe('ordinary accepted CURRENT dispatch', () => {
  it('refuses CURRENT as a caller-supplied source asset rather than treating it as original authority', async () => {
    const worker = { status: vi.fn(), propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn() } as unknown as GeneralImageWorkerPort;
    const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() });
    await controller.start({ goal: 'Edit', assets: [{ ...source, id: 'CURRENT' }], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 20, maxModelCostMicros: 5_000_000 });
    expect(controller.getSnapshot().phase).toBe('failed'); expect(worker.status).not.toHaveBeenCalled(); expect(worker.imageEdit).not.toHaveBeenCalled(); controller.dispose();
  });

  it('dispatches the actual accepted incumbent beside immutable ORIGINAL authority and keeps both edits', async () => {
    let planner: GeneralImageModelRequest; let outputSequence = 0;
    const outputs = new Map<string, GeneralImageWorkingOutputProof>();
    async function output(pixels: GeneralImagePixels, kind: 'python' | 'image-service') {
      const sourceSha256 = await sha256Bytes(decodeGeneralImagePixels(source)!); const protectionMaskSha256 = await sha256Bytes(decodeGeneralImagePixels(mask)!); const serviceContextDigest = await digestGeneralImageImageServiceContext(service);
      const scopeDigest = await digestGeneralImageWorkingScope({ taskId: planner.taskId, intentEpoch: planner.intentEpoch, width: 3, height: 1, sourceSha256, protectionMaskSha256, serviceContextDigest, goal: planner.goal, userDirections: planner.userDirections, requirements: planner.requirements.map(({ id, text, proof }) => ({ id, text, ...(proof ? { proof } : {}) })) });
      const proof: GeneralImageWorkingOutputProof = { version: 'general-image-working-input-v1', taskId: planner.taskId, intentEpoch: planner.intentEpoch, outputId: `output-${++outputSequence}`, kind, sourceSha256, protectionMaskSha256, scopeDigest, serviceContextDigest, width: 3, height: 1, candidatePixelDigest: await sha256Bytes(decodeGeneralImagePixels(pixels)!), candidatePngDigest: 'b'.repeat(64), effectiveMaskSha256: protectionMaskSha256 };
      outputs.set(proof.outputId, proof); return proof;
    }
    let planned = false; let didFirst = false;
    const worker: GeneralImageWorkerPort = {
      status: vi.fn<GeneralImageWorkerPort['status']>(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'planner', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: service, workingInput: { version: 'general-image-working-input-v1', ready: true }, generativeReview: { version: 'general-image-generative-review-v1', executionRevision: 'direct-expert-generative-review-v1', ready: true } })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        if (request.role === 'planner') {
          planner = request;
          if (!planned) { planned = true; return generalImageTestTurn(request, { kind: 'plan', requirements: ['Retain the first change', 'Make the second change'], summary: 'Two changes' }); }
          if (!didFirst) { didFirst = true; return generalImageTestTurn(request, { kind: 'experiment', program: 'first', explanation: 'First change', requirementIds: ['req-1'] }); }
          expect(request.workingInput?.ready).toBe(true);
          return generalImageTestTurn(request, { kind: 'image-edit', prompt: 'Keep the first change and make the second', sourceAssetId: 'CURRENT', maskAssetId: 'mask', explanation: 'Follow-up edit', requirementIds: ['req-2'] });
        }
        expect(request.workingReview).toBeDefined();
        const proof = outputs.get(request.workingReview!.outputId)!;
        const complete = proof.kind === 'image-service';
        const metRequirementIds = complete ? ['req-1', 'req-2'] : ['req-1']; const unmetRequirementIds = complete ? [] : ['req-2'];
        const turn = generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: complete ? 'Both changes accepted' : 'First change accepted', issues: [], metRequirementIds, unmetRequirementIds });
        return { ...turn, workingAcceptedReview: { version: 'general-image-working-input-v1', taskId: request.taskId, intentEpoch: request.intentEpoch, outputId: proof.outputId, acceptedReviewId: `${proof.outputId}-review`, scopeDigest: proof.scopeDigest, candidatePixelDigest: proof.candidatePixelDigest, reviewInputDigest: 'c'.repeat(64), routingPolicyId: request.routingPolicyId, model: turn.receipt.model, metRequirementIds, unmetRequirementIds } };
      }),
      experiment: vi.fn<GeneralImageWorkerPort['experiment']>(async () => ({ kind: 'candidate', pixels: first, workingOutput: await output(first, 'python'), report: { summary: 'First change', measurements: {} } })),
      activateWorkingInput: vi.fn(async (request: GeneralImageWorkingActivationRequest) => ({ ...request, activationId: 'activation', candidatePixelDigest: outputs.get(request.outputId)!.candidatePixelDigest, width: 3, height: 1, expiresAt: Date.now() + 60_000 })),
      imageEdit: vi.fn<GeneralImageWorkerPort['imageEdit']>(async () => ({ pixels: second, workingOutput: await output(second, 'image-service'), summary: 'Second change', measurements: {}, chargedMicros: 10, costStatus: 'reported' })),
      cancel: vi.fn(async () => undefined),
    };
    const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, { createTaskId: () => 'task', createPreview: async (image, assetId, role) => ({ assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' }) });
    await controller.start({ goal: 'Two changes', assets: [source, mask], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 20, maxModelCostMicros: 5_000_000 });
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', incumbentCandidateId: 'candidate-1', canProceed: true });
    expect(worker.imageEdit).not.toHaveBeenCalled();
    await controller.proceed();
    expect(worker.activateWorkingInput).toHaveBeenCalledOnce(); expect(worker.imageEdit).toHaveBeenCalledOnce();
    expect(vi.mocked(worker.imageEdit).mock.calls[0]![0]).toMatchObject({ source, mask, workingInput: { activationId: 'activation', pixels: first } });
    expect(vi.mocked(worker.imageEdit).mock.calls[0]![0]).not.toHaveProperty('targetRegionId');
    expect(vi.mocked(worker.imageEdit).mock.calls[0]![0]).not.toHaveProperty('method');
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', incumbentCandidateId: 'candidate-2', imageCostMicros: 10 });
    expect(controller.getSnapshot().candidates.at(-1)?.pixels).toEqual(second);
    expect(vi.mocked(worker.propose).mock.calls.map(([request]) => request).filter(request => request.role === 'critic').map(request => request.routing)).toEqual([{ route: 'critic', reason: 'critic' }, { route: 'expert-critic', reason: 'generative-review' }]);
    controller.dispose();
  });
});
