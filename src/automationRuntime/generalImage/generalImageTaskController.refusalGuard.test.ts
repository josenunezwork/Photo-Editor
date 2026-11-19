import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import { digestGeneralImageWorkingScope } from '@/lib/automation/generalImage/workingInputProtocol';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, type GeneralImageRepairActivationRequest } from '@/lib/automation/generalImage/repairInputTypes';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest, type GeneralImagePixels, type GeneralImageProposal, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import type { GeneralImageRegionResource } from '@/lib/automation/generalImage/regionTypes';
import type { GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import { GeneralImageImageServiceError } from '@/lib/automation/generalImage/errors';
import { withSimulatedWholePhotoClick } from '@/test/generalImageWholePhotoTestHelper';
import { createGeneralImageTaskController as createRawGeneralImageTaskController } from './generalImageTaskController';
const createGeneralImageTaskController: typeof createRawGeneralImageTaskController = (...args) => withSimulatedWholePhotoClick(createRawGeneralImageTaskController(...args));
import { normalizeGeneralImageRefusalReason } from './generalImageRefusalGuard';

/**
 * A planner that keeps proposing an image edit the worker refuses before dispatch must not loop:
 * the second identical refusal steers the planner, the third withdraws the refused path.
 */
const STEER = 'refused before dispatch twice';
const DISABLED = 'disabled for the rest of this task';
type Outcome = 'refuse' | 'input' | 'local' | 'sent' | 'ok';

const px = (values: readonly number[]) => encodeGeneralImagePixels(3, 1, new Uint8Array(values))!;
const source: GeneralImageAsset = { id: 'source', name: 'Original', role: 'source', ...px([1,2,3,255, 4,5,6,255, 7,8,9,255]) };
const mask: GeneralImageAsset = { id: 'mask', name: 'Permission', role: 'mask', ...px([0,0,0,0, 0,0,0,255, 0,0,0,255]) };
const first = px([1,2,3,255, 40,50,60,255, 7,8,9,255]);
const narrow = px([0,0,0,0, 0,0,0,255, 0,0,0,0]);
const service = { provider: 'image-test', model: 'image-model', maxCostMicrosPerCall: 10, executionRevision: 'fixed' };
const refusal = () => new GeneralImageImageServiceError('unknown', 'notSent');

/** Ordinary reviewed REPAIR fixture (see generalImageTaskController.repairInput.test.ts) whose image edits follow `outcomes`. */
async function repairFixture(outcomes: readonly Outcome[], options: Readonly<{ stubborn?: boolean }> = {}) {
  let planner: GeneralImageModelRequest; let sequence = 0; let plannerStep = 0; let edits = 0;
  const planners: GeneralImageModelRequest[] = []; const proposals: GeneralImageProposal[] = [];
  const outputs = new Map<string, GeneralImageWorkingOutputProof>();
  const sourceSha256 = await sha256Bytes(decodeGeneralImagePixels(source)!); const protectionMaskSha256 = await sha256Bytes(decodeGeneralImagePixels(mask)!); const effectiveMaskSha256 = await sha256Bytes(decodeGeneralImagePixels(narrow)!); const serviceContextDigest = await digestGeneralImageImageServiceContext(service);
  const region: GeneralImageRegionResource = { id: 'region', taskId: 'task', intentEpoch: 0, sourceAssetId: 'source', sourceSha256, maskSha256: await sha256Bytes(new Uint8Array([0,255,0])), width: 3, height: 1, provenance: 'model', modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64), version: 1, bounds: { x: 1, y: 0, width: 1, height: 1 }, coverage: 1 / 3, score: 0.9, scoreKind: 'predicted-iou', parentIds: [], overlayPreviewId: null, alpha8Base64: btoa(String.fromCharCode(0,255,0)) };
  async function output(pixels: GeneralImagePixels, kind: 'python' | 'image-service') {
    const proof: GeneralImageWorkingOutputProof = { version: 'general-image-working-input-v1', taskId: planner.taskId, intentEpoch: planner.intentEpoch, outputId: `output-${++sequence}`, kind, sourceSha256, protectionMaskSha256, scopeDigest: await digestGeneralImageWorkingScope({ taskId: planner.taskId, intentEpoch: planner.intentEpoch, width: 3, height: 1, sourceSha256, protectionMaskSha256, serviceContextDigest, goal: planner.goal, userDirections: planner.userDirections, requirements: planner.requirements.map(({ id, text, proof }) => ({ id, text, ...(proof ? { proof } : {}) })) }), serviceContextDigest, width: 3, height: 1, candidatePixelDigest: await sha256Bytes(decodeGeneralImagePixels(pixels)!), candidatePngDigest: 'b'.repeat(64), effectiveMaskSha256 };
    outputs.set(proof.outputId, proof); return proof;
  }
  const turn = (request: GeneralImageModelRequest, proposal: GeneralImageProposal) => { proposals.push(proposal); return generalImageTestTurn(request, proposal); };
  const worker: GeneralImageWorkerPort = {
    status: vi.fn<GeneralImageWorkerPort['status']>(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'planner', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: service, repairInput: { version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, ready: true }, generativeReview: { version: 'general-image-generative-review-v1', executionRevision: 'direct-expert-generative-review-v1', ready: true }, regionCapabilities: [{ modelId: region.modelId, checkpointSha256: region.checkpointSha256, scoreModes: [{ promptKind: 'geometric', scoreKind: 'predicted-iou' }] }] })),
    propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
      if (request.role === 'planner') {
        planner = request; planners.push(request);
        const step = plannerStep++;
        if (step === 0) return turn(request, { kind: 'plan', requirements: ['Preserve identity', 'Fix appearance'], summary: 'A bounded repair' });
        if (step === 1) return turn(request, { kind: 'region', operation: { kind: 'segment', sourceAssetId: 'source', modelId: region.modelId, prompt: { kind: 'geometric', foreground: [[1.5,0.5]], background: [], box: null } }, explanation: 'Find the object' });
        if (step === 2) return turn(request, { kind: 'experiment', program: 'first', targetRegionId: region.id, explanation: 'First edit', requirementIds: ['req-1','req-2'] });
        if ((request.repairInput || options.stubborn) && edits < outcomes.length && planners.length < 20) return turn(request, { kind: 'image-edit', prompt: 'Fix the actual issue', sourceAssetId: 'REPAIR', maskAssetId: 'mask', explanation: 'Bounded repair', requirementIds: ['req-1','req-2'] });
        return turn(request, { kind: 'finish', outcome: 'partial', summary: 'No accepted improvement', unmet: ['Appearance'] });
      }
      const proof = outputs.get(request.workingReview!.outputId)!;
      const critique = generalImageTestTurn(request, { kind: 'critique', verdict: 'revise', summary: 'Preserve the shape; fix appearance', issues: ['The middle object looks wrong'], metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'] });
      return { ...critique, workingRepairReview: { version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, purpose: 'reviewed-repair', verdict: 'revise', taskId: request.taskId, intentEpoch: request.intentEpoch, outputId: proof.outputId, reviseReviewId: `revise-${proof.outputId}`, reviewSequence: sequence, scopeDigest: proof.scopeDigest, candidatePixelDigest: proof.candidatePixelDigest, candidatePngDigest: proof.candidatePngDigest, effectiveMaskSha256: proof.effectiveMaskSha256, reviewInputDigest: 'd'.repeat(64), routingPolicyId: request.routingPolicyId, route: critique.receipt.route === 'expert-critic' ? 'expert-critic' : 'critic', model: critique.receipt.model, summary: 'Preserve the shape; fix appearance', issues: ['The middle object looks wrong'], metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'] } };
    }),
    region: vi.fn<NonNullable<GeneralImageWorkerPort['region']>>(async () => ({ regions: [region], outcome: { kind: 'alternatives', matchedCount: 1, returnedCount: 1, hasMore: false } })),
    experiment: vi.fn<GeneralImageWorkerPort['experiment']>(async () => ({ kind: 'candidate', pixels: first, workingOutput: await output(first, 'python'), report: { summary: 'First edit', measurements: {} } })),
    activateRepairInput: vi.fn(async (request: GeneralImageRepairActivationRequest) => ({ ...request, activationId: `repair-activation-${request.outputId}`, candidatePixelDigest: outputs.get(request.outputId)!.candidatePixelDigest, candidatePngDigest: outputs.get(request.outputId)!.candidatePngDigest, expiresAt: Date.now() + 60_000 })),
    imageEdit: vi.fn<GeneralImageWorkerPort['imageEdit']>(async () => {
      const outcome = outcomes[edits++] ?? 'refuse';
      if (outcome === 'refuse') throw refusal();
      if (outcome === 'input') throw new GeneralImageImageServiceError('input', 'notSent', undefined, 'token-count-rejected');
      if (outcome === 'sent') throw new GeneralImageImageServiceError('input', 'sent');
      const pixels = px([1,2,3,255, 40 + edits,50,60,255, 7,8,9,255]);
      return { pixels, workingOutput: await output(pixels, 'image-service'), summary: 'Repair', measurements: {}, chargedMicros: 10, costStatus: 'reported' };
    }), cancel: vi.fn(async () => undefined),
  };
  const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, { createTaskId: () => 'task', createPreview: async (image, assetId, role) => ({ assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' }) });
  const start = () => controller.start({ goal: 'Repair appearance', assets: [source, mask], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 200, maxModelCostMicros: 5_000_000 });
  return { worker, controller, start, planners, proposals };
}

/** Source-path fixture (see generalImageTaskController.deadline.test.ts): ordinary image edits from SOURCE. */
function sourceFixture(outcomes: readonly Outcome[]) {
  const planners: GeneralImageModelRequest[] = []; let edits = 0; let local = false;
  const one = encodeGeneralImagePixels(2, 1, new Uint8Array([10, 20, 30, 255, 40, 50, 60, 255]))!;
  const asset: GeneralImageAsset = { id: 'source', name: 'Original', role: 'source', ...one };
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: 'planner', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: { provider: 'image', model: 'generation', maxCostMicrosPerCall: 10, executionRevision: 'fixed' }, generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true } })),
    propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
      if (request.role === 'planner') {
        planners.push(request);
        if (edits > 0 && outcomes.includes('local') && !local) return generalImageTestTurn(request, { kind: 'experiment', program: 'local', explanation: 'Draw a replacement' });
        if (local) return generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Local edit', unmet: [] });
        if (request.imageServicesAllowed && edits < outcomes.length && planners.length < 20) return generalImageTestTurn(request, { kind: 'image-edit', prompt: 'Improve appearance', sourceAssetId: 'source', maskAssetId: null, explanation: 'One image result' });
        return generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Stopped', unmet: ['Appearance'] });
      }
      return generalImageTestTurn(request, { kind: 'critique', verdict: 'revise', summary: 'Not yet', issues: ['Not yet'] });
    }),
    experiment: vi.fn(async () => { local = true; return { kind: 'candidate' as const, pixels: encodeGeneralImagePixels(2, 1, new Uint8Array([80, 20, 30, 255, 40, 50, 60, 255]))!, report: { summary: 'Added a lemon.', measurements: {} } }; }), cancel: vi.fn(async () => undefined),
    imageEdit: vi.fn(async () => {
      const outcome = outcomes[edits++] ?? 'refuse';
      if (outcome === 'refuse') throw refusal();
      if (outcome === 'input') throw new GeneralImageImageServiceError('input', 'notSent', undefined, 'token-count-rejected');
      if (outcome === 'sent') throw new GeneralImageImageServiceError('input', 'sent');
      return { pixels: encodeGeneralImagePixels(2, 1, new Uint8Array([60 + edits, 20, 30, 255, 40, 50, 60, 255]))!, summary: 'Edited', measurements: {}, chargedMicros: 10, costStatus: 'reported' as const };
    }),
  };
  const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, {});
  controller.setPace('until-complete');
  const start = () => controller.start({ goal: 'Improve appearance', assets: [asset], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 200, maxModelCostMicros: 10_000_000 });
  return { worker, controller, start, planners };
}

/** The planner request issued right after the nth image-edit call settled. */
const plannerAfterEdit = (worker: GeneralImageWorkerPort, n: number): GeneralImageModelRequest | undefined => {
  const calls = vi.mocked(worker.propose).mock.invocationCallOrder; const edits = vi.mocked(worker.imageEdit!).mock.invocationCallOrder;
  const at = edits[n - 1]; if (at === undefined) return undefined;
  const index = calls.findIndex((order, i) => order > at && vi.mocked(worker.propose).mock.calls[i]![0].role === 'planner');
  return index < 0 ? undefined : vi.mocked(worker.propose).mock.calls[index]![0];
};

describe('normalized refusal reason class', () => {
  it('strips repair ids and digests so per-attempt refusals share one class', () => {
    const a = 'reviewed-repair activation repair_d843dbb9b5a996bd4cdb34a8ea8c3d0a expects edit mask 4657d11b60ea7f70a64cb7b78e9462746d69f1c9063fd5077999fb98bd759ed4 but request mask is 0f2a6d71b5238001772b9ecebb9dcb59884cf22a43e889b96688cefb1b2c0637';
    const b = 'reviewed-repair activation repair_990d96016124e0a76b28b47950cbd92f expects edit mask 4657d11b60ea7f70a64cb7b78e9462746d69f1c9063fd5077999fb98bd759ed4 but request mask is 0f2a6d71b5238001772b9ecebb9dcb59884cf22a43e889b96688cefb1b2c0637';
    expect(normalizeGeneralImageRefusalReason(a)).toBe(normalizeGeneralImageRefusalReason(b));
    expect(normalizeGeneralImageRefusalReason(a)).toBe('reviewed-repair activation repair_<id> expects edit mask <digest> but request mask is <digest>');
  });
});

describe('repeated pre-dispatch image-edit refusals on the REPAIR path', () => {
  it('steers on the second refusal and stops offering REPAIR image edits after the third', async () => {
    const f = await repairFixture(Array(12).fill('refuse')); await f.start();
    expect(f.worker.imageEdit).toHaveBeenCalledTimes(3);
    expect(f.proposals.filter(proposal => proposal.kind === 'image-edit').length).toBeLessThanOrEqual(5);
    expect(plannerAfterEdit(f.worker, 1)?.feedback).not.toContain(STEER);
    const second = plannerAfterEdit(f.worker, 2)!;
    expect(second.feedback).toContain(STEER);
    expect(second.feedback).toContain('unknown: The image service could not complete the request.');
    expect(second.feedback).toContain('Python experiment on REPAIR or CURRENT input');
    expect(second.feedback).toContain('targetRegionId');
    expect(second.feedback).toContain('or finish');
    expect(second.repairInput).toBeDefined();
    const third = plannerAfterEdit(f.worker, 3)!;
    expect(third.repairInput).toBeUndefined();
    expect(third.feedback).toContain(DISABLED);
    expect(f.controller.getSnapshot().journal.some(entry => entry.summary.includes('no longer offered for this task'))).toBe(true);
    expect(f.controller.getSnapshot().imageCostMicros).toBe(0);
    f.controller.dispose();
  });
  it('bounds a planner that keeps proposing REPAIR image edits after the path is withdrawn', async () => {
    const f = await repairFixture(Array(12).fill('refuse'), { stubborn: true }); await f.start();
    expect(f.worker.imageEdit).toHaveBeenCalledTimes(3);
    expect(f.worker.activateRepairInput).toHaveBeenCalledTimes(3);
    expect(f.controller.getSnapshot().phase).not.toMatch(/planning|experimenting|reviewing/);
    f.controller.dispose();
  });
  it('a candidate issued between refusals resets the streak', async () => {
    const f = await repairFixture(['refuse', 'ok', 'refuse', 'refuse']); await f.start();
    expect(f.worker.imageEdit).toHaveBeenCalledTimes(4);
    // Without the reset, the third call (second refusal after a success) would already steer and the fourth would disable.
    expect(plannerAfterEdit(f.worker, 3)?.feedback).not.toContain(STEER);
    const fourth = plannerAfterEdit(f.worker, 4)!;
    expect(fourth.feedback).toContain(STEER); expect(fourth.feedback).not.toContain(DISABLED); expect(fourth.repairInput).toBeDefined();
    f.controller.dispose();
  });
});

describe('repeated pre-dispatch image-edit refusals on another path', () => {
  it('disables image edits for the task after the third identical refusal', async () => {
    const f = sourceFixture(Array(12).fill('refuse')); await f.start();
    expect(f.worker.imageEdit).toHaveBeenCalledTimes(3);
    expect(plannerAfterEdit(f.worker, 2)?.feedback).toContain(STEER);
    expect(plannerAfterEdit(f.worker, 2)?.imageServicesAllowed).toBe(true);
    const third = plannerAfterEdit(f.worker, 3)!;
    expect(third.imageServicesAllowed).toBe(false); expect(third.feedback).toContain(DISABLED);
    expect(f.controller.getSnapshot().journal.some(entry => entry.summary.includes('image edits are disabled for this task'))).toBe(true);
    f.controller.dispose();
  });
  it('a dispatched (paid) failure does not count toward the streak', async () => {
    const f = sourceFixture(['refuse', 'sent', 'refuse', 'refuse']); await f.start();
    expect(f.worker.imageEdit).toHaveBeenCalledTimes(4);
    expect(plannerAfterEdit(f.worker, 2)?.feedback).not.toContain(STEER);
    const third = plannerAfterEdit(f.worker, 3)!;
    expect(third.feedback).toContain(STEER); expect(third.imageServicesAllowed).toBe(true);
    expect(plannerAfterEdit(f.worker, 4)?.imageServicesAllowed).toBe(false);
    f.controller.dispose();
  });
});

// A deterministic pricing refusal cannot be repaired by another paid planner turn.
it('stops on the first deterministic input refusal, releases the image hold, and retains a closed actionable reason', async () => {
  const f = sourceFixture(['input', 'input', 'input']);
  await f.start();
  expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);
  expect(f.planners).toHaveLength(1);
  expect(f.controller.getSnapshot()).toMatchObject({ phase: 'failed', imageCostMicros: 0, imageServiceFailure: 'token-count-rejected' });
  expect(f.worker.experiment).not.toHaveBeenCalled();
});

it('retains local fallback provenance after model review, independently of the model summary', async () => {
  const f = sourceFixture(['sent', 'local']);
  await f.start();
  expect(f.worker.experiment).toHaveBeenCalledTimes(1);
  expect(f.controller.getSnapshot().candidates[0]).toMatchObject({ localFallback: true, summary: 'Added a lemon.', review: 'revise' });
});
