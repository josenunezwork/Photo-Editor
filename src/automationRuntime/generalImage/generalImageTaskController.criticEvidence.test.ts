import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { createGeneralImageTaskController } from './generalImageTaskController';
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
