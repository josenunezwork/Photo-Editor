import { GeneralImageWorkerUpdateRequiredError } from '@/lib/automation/generalImage/errors';
import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageServiceResult, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_GENERATIVE_REVIEW_COPY as COPY } from './generalImageGenerativeReview';
import { withSimulatedWholePhotoClick } from '@/test/generalImageWholePhotoTestHelper';
import { createGeneralImageTaskController as createRawGeneralImageTaskController } from './generalImageTaskController';
const createGeneralImageTaskController: typeof createRawGeneralImageTaskController = (...args) => withSimulatedWholePhotoClick(createRawGeneralImageTaskController(...args));
const source: GeneralImageAsset = { id: 'source', name: 'Original', role: 'source', width: 1, height: 1, rgbaBase64: btoa(String.fromCharCode(1,2,3,255)) };
const result: GeneralImageServiceResult = { pixels: { width: 1, height: 1, rgbaBase64: btoa(String.fromCharCode(20,30,40,255)) }, summary: 'Generated edit', measurements: {}, chargedMicros: 10, costStatus: 'upper-bound' };
function fixture() {
  const worker: GeneralImageWorkerPort = {
    status: vi.fn<GeneralImageWorkerPort['status']>(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'planner', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: { provider: 'image', model: 'generation', maxCostMicrosPerCall: 10, executionRevision: 'fixed' }, workingInput: { version: 'general-image-working-input-v1', ready: true }, generativeReview: { version: 'general-image-generative-review-v1', executionRevision: 'direct-expert-generative-review-v1', ready: true } })),
    propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => generalImageTestTurn(request, request.role === 'planner' ? { kind: 'image-edit', prompt: 'A bounded edit', sourceAssetId: 'source', maskAssetId: null, explanation: 'Generate one result' } : { kind: 'critique', verdict: 'accept', summary: 'Checked', issues: [] })),
    experiment: vi.fn(), imageEdit: vi.fn<GeneralImageWorkerPort['imageEdit']>(async () => result), cancel: vi.fn(async () => undefined),
  };
  const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, { createTaskId: () => 'task', createPreview: async (image, assetId, role) => ({ assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' }) });
  const input = { goal: 'A bounded edit', assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 10, maxModelCostMicros: 5_000_000 };
  return { worker, controller, input };
}
describe('actual one-off image-service expert review', () => {
  it('uses the paired expert role first with no preliminary routine critic', async () => {
    const { worker, controller, input } = fixture(); await controller.start(input);
    expect(worker.imageEdit).toHaveBeenCalledOnce();
    const critics = vi.mocked(worker.propose).mock.calls.map(([request]) => request).filter(request => request.role === 'critic');
    expect(critics).toHaveLength(1); expect(critics[0]!.routing).toEqual({ route: 'expert-critic', reason: 'generative-review' });
    expect(controller.getSnapshot().modelReceipts.at(-1)?.model).toBe(GENERAL_IMAGE_TEST_POLICY['expert-critic'].model);
    controller.dispose();
  });
  it('refuses generation before spending when its full expert ceiling cannot fit', async () => {
    const { worker, controller, input } = fixture();
    vi.mocked(worker.propose).mockImplementationOnce(async request => { const turn = generalImageTestTurn(request, { kind: 'image-edit', prompt: 'A bounded edit', sourceAssetId: 'source', maskAssetId: null, explanation: 'Generate one result' }); return { ...turn, receipt: { ...turn.receipt, reservedMicros: GENERAL_IMAGE_TEST_POLICY[request.routing.route].maxCostMicrosPerCall } }; });
    await controller.start({ ...input, maxModelCostMicros: GENERAL_IMAGE_TEST_POLICY.routine.maxCostMicrosPerCall + GENERAL_IMAGE_TEST_POLICY['expert-critic'].maxCostMicrosPerCall - 1 });
    expect(worker.imageEdit).not.toHaveBeenCalled(); expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', summary: COPY.unavailable, imageCostMicros: 0 });
    expect(vi.mocked(worker.propose).mock.calls.filter(([request]) => request.role === 'critic')).toHaveLength(0);
    controller.dispose();
  });
  it('refuses an older peer before generation rather than sending an unsupported review after charge', async () => {
    const { worker, controller, input } = fixture();
    const current = await worker.status(new AbortController().signal);
    const old = { ...current }; delete old.generativeReview;
    vi.mocked(worker.status).mockResolvedValue(old);
    await controller.start(input);
    expect(worker.imageEdit).not.toHaveBeenCalled(); expect(controller.getSnapshot().imageCostMicros).toBe(0);
    expect(controller.getSnapshot().notice?.text).toBe(new GeneralImageWorkerUpdateRequiredError().message);
    controller.dispose();
  });
  it.each(['missing', 'unavailable'] as const)('preserves manual generation and refuses %s expert dispatch after explicit Resume', async mode => {
    const { worker, controller, input } = fixture(); const old = { ...await worker.status(new AbortController().signal) }; if (mode === 'missing') delete old.generativeReview; else old.generativeReview = { ...old.generativeReview!, ready: false };
    vi.mocked(worker.status).mockResolvedValue(old);
    controller.setPace('each-candidate'); const running = controller.start(input);
    await vi.waitFor(() => expect(controller.getSnapshot().phase).toBe('held'));
    expect(worker.imageEdit).toHaveBeenCalledOnce();
    await controller.resume(); await running;
    expect(vi.mocked(worker.propose).mock.calls.filter(([request]) => request.role === 'critic')).toHaveLength(0);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', imageCostMicros: 10 });
    expect(controller.getSnapshot().candidates[0]?.review).toBe('unreviewed');
    expect(controller.getSnapshot().summary).toBe(mode === 'missing' ? new GeneralImageWorkerUpdateRequiredError().message : COPY.reviewUnavailable); controller.dispose();
  });
  it('does not send an expert review when Stop wins the image-service response race', async () => {
    const { worker, controller, input } = fixture(); let resolve!: (value: GeneralImageServiceResult) => void;
    vi.mocked(worker.imageEdit).mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const running = controller.start(input); await vi.waitFor(() => expect(worker.imageEdit).toHaveBeenCalledOnce());
    controller.stop(); resolve(result); await running;
    expect(controller.getSnapshot().phase).toBe('stopped');
    expect(vi.mocked(worker.propose).mock.calls.filter(([request]) => request.role === 'critic')).toHaveLength(0);
    controller.dispose();
  });
});
