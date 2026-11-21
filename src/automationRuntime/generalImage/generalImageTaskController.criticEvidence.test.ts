import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_FINAL_INSPECTION_FEEDBACK } from '@/lib/automation/generalImage/criticInspectionFeedback';
import { withSimulatedWholePhotoClick } from '@/test/generalImageWholePhotoTestHelper';
import { createGeneralImageTaskController as createRawGeneralImageTaskController } from './generalImageTaskController';
const createGeneralImageTaskController: typeof createRawGeneralImageTaskController = (...args) => withSimulatedWholePhotoClick(createRawGeneralImageTaskController(...args));
import { GENERAL_IMAGE_CRITIC_INSPECTION_COPY } from './generalImageCriticInspectionCopy';
import { GENERAL_IMAGE_BEST_EFFORT_COPY } from './generalImageBestEffortDelivery';
const source: GeneralImageAsset = { id: 'source', name: 'Original', role: 'source', ...encodeGeneralImagePixels(2, 1, new Uint8Array([10,20,30,255,40,50,60,255]))! };
const result = encodeGeneralImagePixels(2, 1, new Uint8Array([20,20,30,255,40,50,60,255]))!;
async function fixture(slots: number, malformed = false, inspectCorrection = false) {
  const critics: GeneralImageModelRequest[] = []; let corrected = false;
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: 'planner', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: { provider: 'image', model: 'generation', maxCostMicrosPerCall: 10, executionRevision: 'fixed' }, generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true } })),
    propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
      if (request.role === 'planner') return generalImageTestTurn(request, { kind: 'image-edit', prompt: 'Improve appearance', sourceAssetId: 'source', maskAssetId: null, explanation: 'One image result' });
      critics.push(request);
      if (malformed && !corrected) { corrected = true; throw new GeneralImageModelTurnError('invalid-json', generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Checked', issues: [] }).receipt); }
      if ((!malformed && critics.length === 1 || inspectCorrection && critics.length === 2) && request.remainingInspections > 0) return generalImageTestTurn(request, { kind: 'inspect', views: [{ assetId: 'source', rect: { x: 0, y: 0, width: 1, height: 1 } }] });
      return generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Checked', issues: [] });
    }),
    experiment: vi.fn(), imageEdit: vi.fn(async () => ({ pixels: result, summary: 'Edited', measurements: {}, chargedMicros: 10, costStatus: 'reported' as const })), cancel: vi.fn(async () => undefined),
  };
  const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() });
  await controller.start({ goal: 'Improve appearance', assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 10, maxModelCostMicros: 1000 + slots * GENERAL_IMAGE_TEST_POLICY['expert-critic'].maxCostMicrosPerCall - (inspectCorrection ? 1 : 0) });
  return { worker, controller, critics };
}
describe('actual critic usable inspection metadata', () => {
  it('reserves the final verdict and correction under a tight paid expert allowance', async () => {
    const f = await fixture(3); expect(f.critics.map(request => request.remainingInspections)).toEqual([1, 0]);
    expect(f.critics[1]!.previews.filter(preview => preview.crop).map(preview => preview.assetId)).toEqual(['source', 'candidate-1']);
    expect(f.controller.getSnapshot()).toMatchObject({ inspections: 1, modelCalls: 3, phase: 'ready' }); expect(f.worker.imageEdit).toHaveBeenCalledOnce(); f.controller.dispose();
  });
  it('advertises no inspection when the remaining paid slots cover only verdict and correction', async () => {
    const f = await fixture(2); expect(f.critics.map(request => request.remainingInspections)).toEqual([0]);
    expect(f.controller.getSnapshot()).toMatchObject({ inspections: 0, modelCalls: 2, phase: 'ready' }); f.controller.dispose();
  });
  it('refreshes usable capacity after a malformed critic turn without resetting any counter', async () => {
    const f = await fixture(3, true); expect(f.critics.map(request => request.remainingInspections)).toEqual([1, 1]);
    expect(f.controller.getSnapshot()).toMatchObject({ inspections: 0, modelCalls: 3, phase: 'ready' }); f.controller.dispose();
  });
  it('accepts a corrected turn using its actual newly available inspection slot', async () => {
    const f = await fixture(3, true, true); expect(f.critics.map(request => request.remainingInspections)).toEqual([0, 1, 0]);
    expect(f.controller.getSnapshot()).toMatchObject({ inspections: 1, modelCalls: 4, phase: 'ready' }); f.controller.dispose();
  });
});
async function repeating(stubborn: boolean) {
  const critics: GeneralImageModelRequest[] = [];
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: 'planner', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: { provider: 'image', model: 'generation', maxCostMicrosPerCall: 10, executionRevision: 'fixed' }, generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true } })),
    propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
      if (request.role === 'planner') return generalImageTestTurn(request, { kind: 'image-edit', prompt: 'Improve appearance', sourceAssetId: 'source', maskAssetId: null, explanation: 'One image result' });
      critics.push(request);
      // The critic keeps asking for the same close-up; only a stubborn critic ignores the inspection-free final call.
      if (stubborn || request.remainingInspections > 0) return generalImageTestTurn(request, { kind: 'inspect', views: [{ assetId: 'source', rect: { x: 0, y: 0, width: 1, height: 1 } }] });
      return generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Checked', issues: [] });
    }),
    experiment: vi.fn(), imageEdit: vi.fn(async () => ({ pixels: result, summary: 'Edited', measurements: {}, chargedMicros: 10, costStatus: 'reported' as const })), cancel: vi.fn(async () => undefined),
  };
  // Downscaled whole-image previews leave every native crop as new detail, so only exact repeats are redundant.
  const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, { createPreview: async (_pixels, assetId, role) => ({ assetId, role, width: 1, height: 1, dataUrl: 'data:image/png;base64,AA==' }) });
  await controller.start({ goal: 'Improve appearance', assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 10, maxModelCostMicros: 10_000_000 });
  return { controller, critics };
}
describe('repeated critic close-ups', () => {
  it('goes straight to an inspection-free verdict instead of re-asking or leaving the candidate unreviewed', async () => {
    const f = await repeating(false);
    expect(f.critics.map(request => [request.remainingInspections > 0, request.feedback])).toEqual([[true, expect.not.stringContaining('general-image-inspection')], [true, expect.not.stringContaining('general-image-inspection')], [false, GENERAL_IMAGE_FINAL_INSPECTION_FEEDBACK]]);
    const repeated = f.critics[1]!.previews.filter(preview => preview.crop);
    expect(repeated.map(preview => preview.assetId)).toEqual(['source', 'candidate-1']);
    expect(f.critics[2]!.previews.filter(preview => preview.crop)).toEqual(repeated);
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'ready', inspections: 1, modelCalls: 4 }); f.controller.dispose();
  });
  it('leaves the candidate unreviewed when the final verdict call still asks for a close-up', async () => {
    const f = await repeating(true);
    expect(f.critics).toHaveLength(3); expect(f.critics.at(-1)).toMatchObject({ remainingInspections: 0, feedback: GENERAL_IMAGE_FINAL_INSPECTION_FEEDBACK });
    // Best-effort delivery (default on): the inspection-limit stop still hands over the checked, unreviewed candidate, so the summary
    // is the best-effort copy and the close-up refusal stays in the unmet list.
    const snapshot = f.controller.getSnapshot();
    expect(snapshot).toMatchObject({ phase: 'partial', terminalReason: 'inspection-limit', summary: GENERAL_IMAGE_BEST_EFFORT_COPY['inspection-limit'], unmet: [GENERAL_IMAGE_CRITIC_INSPECTION_COPY.outsideLimits], delivery: { basis: 'best-effort' }, inspections: 1, modelCalls: 4 });
    expect(snapshot.candidates[0]).toMatchObject({ review: 'unreviewed', reviewSummary: snapshot.unmet[0] });
    f.controller.dispose();
  });
});

it('supplies the localized composite findings and native crop pairs to the critic', async () => {
  const width = 180, height = 144;
  const rgba = new Uint8Array(width * height * 4).fill(210);
  const pixels = encodeGeneralImagePixels(width, height, rgba)!;
  const localSource: GeneralImageAsset = { id: 'source', name: 'Original', role: 'source', ...pixels };
  rgba[(103 * width + 130) * 4] = 85;
  const edited = encodeGeneralImagePixels(width, height, rgba)!;
  const finding = 'Composite inspection found possible defects: uneven shadow at x 112-148, y 93-119. Judge each location against the original at native scale.';
  const critics: GeneralImageModelRequest[] = [];
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: 'planner', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null })),
    propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
      if (request.role === 'planner') return generalImageTestTurn(request, { kind: 'experiment', program: 'def edit(images, context): return images["source"]', explanation: 'Ground the product.' });
      critics.push(request);
      return generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Checked.', issues: [] });
    }),
    experiment: vi.fn(async () => ({ kind: 'candidate' as const, pixels: edited, report: { summary: `Edited. ${finding}`, measurements: {} } })),
    imageEdit: vi.fn(),
    cancel: vi.fn(async () => undefined),
  };
  const publish = vi.fn();
  const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish });
  await controller.start({ goal: 'Add a floor contact shadow.', assets: [localSource], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 10_000_000 });
  expect(critics[0]?.feedback).toContain(finding);
  const crops = critics[0]?.previews.filter(preview => preview.crop);
  expect(crops?.map(preview => preview.assetId)).toEqual(['source', 'candidate-1']);
  expect(crops?.[0]?.crop).toMatchObject({ width: 128, height: 128 });
  expect(crops?.[1]?.crop).toEqual(crops?.[0]?.crop);
  expect(controller.getSnapshot().inspections).toBe(0);
  expect(publish).not.toHaveBeenCalled();
  controller.dispose();
});
