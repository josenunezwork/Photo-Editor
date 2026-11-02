import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { createGeneralImageTaskController } from './generalImageTaskController';
const source: GeneralImageAsset = { id: 'source', name: 'Original', role: 'source', ...encodeGeneralImagePixels(1, 1, new Uint8Array([10, 20, 30, 255]))! };
const inspect = { kind: 'inspect', views: [{ assetId: 'source', rect: { x: 0, y: 0, width: 1, height: 1 } }] } as const;
function fixture(options: Readonly<{ observations?: number; globalBoundary?: boolean; finalRevise?: boolean; ninthInspection?: boolean; pauseBetweenCandidates?: boolean }>) {
  let observations = 0, images = 0, inspections = 0, malformed = false, paused = false;
  const critics: GeneralImageModelRequest[] = [];
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: 'planner', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: { provider: 'image', model: 'generation', maxCostMicrosPerCall: 10, executionRevision: 'fixed' }, generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true } })),
    propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
      if (request.role === 'planner') {
        if (options.pauseBetweenCandidates && images === 1 && !paused) { paused = true; return generalImageTestTurn(request, { kind: 'question', question: 'Continue the same task?', options: ['Continue'] }); }
        if (observations++ < (options.observations ?? 0)) return generalImageTestTurn(request, { kind: 'experiment', program: 'def edit(images, context): return {"summary": "Measured"}', explanation: 'Measure source' });
        return generalImageTestTurn(request, { kind: 'image-edit', prompt: `Improve appearance ${images + 1}`, sourceAssetId: 'source', maskAssetId: null, explanation: 'One image result' });
      }
      critics.push(request);
      const wanted = options.globalBoundary && images === 2 ? 2 : 4;
      if (inspections < wanted) { inspections += 1; return generalImageTestTurn(request, inspect); }
      if (options.globalBoundary && images === 2 && !malformed) { malformed = true; throw new GeneralImageModelTurnError('invalid-json', generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Checked', issues: [] }).receipt); }
      if (options.ninthInspection && images === 2) return generalImageTestTurn(request, inspect);
      return generalImageTestTurn(request, { kind: 'critique', verdict: images === 1 || options.finalRevise ? 'revise' : 'accept', summary: 'Checked', issues: [], metRequirementIds: images === 2 && !options.finalRevise ? ['req-1'] : [], unmetRequirementIds: images === 1 || options.finalRevise ? ['req-1'] : [] });
    }),
    experiment: vi.fn(async () => ({ kind: 'observation' as const, report: { summary: 'Measured', measurements: {} } })),
    imageEdit: vi.fn(async () => { images += 1; inspections = 0; return { pixels: encodeGeneralImagePixels(1, 1, new Uint8Array([20 + images, 20, 30, 255]))!, summary: 'Edited', measurements: {}, chargedMicros: 10, costStatus: 'reported' as const }; }),
    cancel: vi.fn(async () => undefined),
  };
  const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, { createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }) });
  controller.setPace('until-complete');
  const start = () => controller.start({ goal: 'Improve appearance', assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 30, maxModelCostMicros: 10_000_000 });
  return { worker, controller, critics, start };
}
describe('ordinary task capacity captured at admission', () => {
  it('retains four usable task inspections for a later candidate after four on the first', async () => {
    const f = fixture({}); await f.start();
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'ready', inspectionLimit: 8, inspections: 8, modelCalls: 12 });
    expect(f.critics[5]!.remainingInspections).toBe(4);
    expect(f.critics.every(request => request.remainingInspections >= 0 && request.remainingInspections <= 4)).toBe(true);
    expect(f.critics.at(-1)!.previews.filter(preview => preview.crop)).toHaveLength(2);
    f.controller.dispose();
  });
  it('preserves the captured limit and used inspections across an answer in the existing task', async () => {
    const f = fixture({ pauseBetweenCandidates: true }); await f.start();
    const before = f.controller.getSnapshot(); expect(before).toMatchObject({ phase: 'needs-input', inspections: 4, inspectionLimit: 8, modelCalls: 7 });
    await f.controller.answer('Continue');
    expect(f.controller.getSnapshot()).toMatchObject({ taskId: before.taskId, phase: 'ready', inspections: 8, inspectionLimit: 8, modelCalls: 13, intentRevision: 1 });
    expect(f.critics[5]!.remainingInspections).toBe(4); f.controller.dispose();
  });
  it('refuses a ninth inspection without capturing another crop or resetting the task', async () => {
    const f = fixture({ ninthInspection: true }); await f.start();
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'partial', inspectionLimit: 8, inspections: 8, modelCalls: 12 });
    expect(f.critics.at(-1)!.remainingInspections).toBe(0); expect(f.worker.imageEdit).toHaveBeenCalledTimes(2);
    f.controller.dispose();
  });
  it.each([false, true])('allows the ninth expert as the 24th total call, final revise=%s', async finalRevise => {
    const f = fixture({ globalBoundary: true, observations: 13, finalRevise }); await f.start();
    expect(f.worker.propose).toHaveBeenCalledTimes(24); expect(f.critics).toHaveLength(9);
    expect(f.critics.every(request => request.routing.route === 'expert-critic')).toBe(true);
    expect(f.critics.at(-1)!.remainingInspections).toBe(0);
    expect(f.controller.getSnapshot()).toMatchObject({ phase: finalRevise ? 'partial' : 'ready', modelCalls: 24, modelCostMicros: 24_000, inspectionLimit: 8, inspections: 6 });
    expect(f.worker.imageEdit).toHaveBeenCalledTimes(2); expect(f.worker.experiment).toHaveBeenCalledTimes(13);
    f.controller.dispose();
  });
});
