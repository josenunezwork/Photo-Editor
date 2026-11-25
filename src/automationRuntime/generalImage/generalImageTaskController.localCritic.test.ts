import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageServiceResult, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import type { GeneralImageLocalCriticReport } from '@/lib/automation/generalImage/localCriticTypes';
import { withSimulatedWholePhotoClick } from '@/test/generalImageWholePhotoTestHelper';
import { createGeneralImageTaskController } from './generalImageTaskController';

const source: GeneralImageAsset = { id: 'source', name: 'Original', role: 'source', width: 1, height: 1, rgbaBase64: btoa(String.fromCharCode(1, 2, 3, 255)) };
const result: GeneralImageServiceResult = { pixels: { width: 1, height: 1, rgbaBase64: btoa(String.fromCharCode(20, 30, 40, 255)) }, summary: 'Generated edit', measurements: {}, chargedMicros: 10, costStatus: 'upper-bound' };
const report = (verdict: GeneralImageLocalCriticReport['verdict']): GeneralImageLocalCriticReport => verdict === 'broken'
  ? { verdict, defects: ['checkerboard'], repairs: [], measurements: { checkerFraction: 0.25 }, summary: '25.0% of the result is a painted transparency checkerboard.' }
  : { verdict, defects: [], repairs: [], measurements: { checkerFraction: 0 }, summary: 'The local check found no frame, checkerboard, transparency or outside-region defect.' };

function fixture(goal = 'Tint the photo', prompt = goal) {
  const worker: GeneralImageWorkerPort = {
    status: vi.fn<GeneralImageWorkerPort['status']>(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'planner', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: { provider: 'image', model: 'generation', maxCostMicrosPerCall: 10, executionRevision: 'fixed' }, workingInput: { version: 'general-image-working-input-v1', ready: true }, generativeReview: { version: 'general-image-generative-review-v1', executionRevision: 'direct-expert-generative-review-v1', ready: true } })),
    propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => generalImageTestTurn(request, request.role === 'planner'
      ? (request.imageServicesAllowed
          ? { kind: 'image-edit', prompt, sourceAssetId: 'source', maskAssetId: null, explanation: 'Generate one result' }
          : { kind: 'finish', outcome: 'partial', summary: 'Stopped after broken draft.', unmet: ['Result'] })
      : { kind: 'critique', verdict: 'accept', summary: 'Checked', issues: [] })),
    experiment: vi.fn(), imageEdit: vi.fn<GeneralImageWorkerPort['imageEdit']>(async () => result), cancel: vi.fn(async () => undefined),
  };
  const controller = withSimulatedWholePhotoClick(createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, { createTaskId: () => 'task', createPreview: async (image, assetId, role) => ({ assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' }) }));
  const input = { goal, assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 20, maxModelCostMicros: 5_000_000 };
  return { worker, controller, input };
}
const critics = (worker: GeneralImageWorkerPort) => vi.mocked(worker.propose).mock.calls.map(([request]) => request).filter(request => request.role === 'critic');
const planners = (worker: GeneralImageWorkerPort) => vi.mocked(worker.propose).mock.calls.map(([request]) => request).filter(request => request.role === 'planner');

describe('the worker\'s local critic before the paid review', () => {
  it.each(['Tint the photo', 'Fill it with white', 'Haz el fondo blanco'])('refuses a painted checkerboard before review without automatically spending a second paid call for %s', async goal => {
    const { worker, controller, input } = fixture(goal);
    vi.mocked(worker.imageEdit).mockResolvedValueOnce({ ...result, localCritic: report('broken') });
    await controller.start(input);
    expect(worker.imageEdit).toHaveBeenCalledTimes(1);
    expect(critics(worker)).toHaveLength(0);
    expect(planners(worker)[1]!.feedback).toContain('painted transparency checkerboard');
    expect(controller.getSnapshot().attempts.some(attempt => attempt.outcome === 'invalid')).toBe(true);
    expect(controller.getSnapshot().phase).toBe('partial');
    controller.dispose();
  });

  it.each([
    ['Replace the photo with a solid colour', 'Sharpen the photo'],
    ['Make it warmer', 'Fill it with white'],
    ['Haz el fondo blanco', 'Sharpen the photo'],
    ['Make it warmer', '背景を白くして'],
  ])('can use a flat result from an older worker for goal %s and image prompt %s', async (goal, prompt) => {
    const { worker, controller, input } = fixture(goal, prompt);
    vi.mocked(worker.imageEdit).mockResolvedValueOnce({ ...result, localCritic: { ...report('broken'), defects: ['blank'], summary: 'The result is a single flat colour.' } });
    await controller.start(input);
    expect(worker.imageEdit).toHaveBeenCalledOnce();
    expect(critics(worker)).toHaveLength(1);
    expect(controller.getSnapshot().attempts.some(attempt => attempt.outcome === 'invalid')).toBe(false);
    expect(controller.getSnapshot().phase).toBe('ready');
    controller.dispose();
  });

  it('still refuses an accidental blank before review without automatically spending a second paid call', async () => {
    const { worker, controller, input } = fixture('Make it warmer');
    const blank = { ...report('broken'), defects: ['blank'] as const, summary: 'The result is a single flat colour.' };
    vi.mocked(worker.imageEdit).mockResolvedValueOnce({ ...result, localCritic: blank });
    await controller.start(input);
    expect(worker.imageEdit).toHaveBeenCalledTimes(1);
    expect(critics(worker)).toHaveLength(0);
    expect(planners(worker)[1]!.feedback).toContain(blank.summary);
    expect(controller.getSnapshot().attempts.some(attempt => attempt.outcome === 'invalid')).toBe(true);
    controller.dispose();
  });

  it('sends a result marked broken for any other defect to the paid critic: only a painted checkerboard or a blank frame is refused', async () => {
    const { worker, controller, input } = fixture();
    vi.mocked(worker.imageEdit).mockResolvedValueOnce({ ...result, localCritic: { verdict: 'broken', defects: ['frame'], repairs: [], measurements: {}, summary: 'Padded.' } });
    await controller.start(input);
    expect(worker.imageEdit).toHaveBeenCalledOnce();
    expect(critics(worker)).toHaveLength(1);
    controller.dispose();
  });

  it.each(['clean', 'uncertain'] as const)('still sends a %s result to the paid critic: the local check never judges the goal', async verdict => {
    const { worker, controller, input } = fixture();
    vi.mocked(worker.imageEdit).mockResolvedValueOnce({ ...result, localCritic: report(verdict) });
    await controller.start(input);
    expect(worker.imageEdit).toHaveBeenCalledOnce();
    expect(critics(worker)).toHaveLength(1);
    controller.dispose();
  });
});
