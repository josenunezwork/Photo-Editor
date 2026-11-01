import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCanvasPort, type GeneralImageModelRequest, type GeneralImageProposal, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { createGeneralImageTaskController } from './generalImageTaskController';

const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', width: 1, height: 1, rgbaBase64: btoa(String.fromCharCode(10, 20, 30, 255)) };
const region = { id: 'region-1', taskId: 'task-1', intentEpoch: 0, sourceAssetId: 'source', sourceSha256: '85b0134ceffc9fbba06039e7645b449c566f4379bd4a1770e1beefeb919e9e8d', maskSha256: 'a8100ae6aa1940d0b663bb31cd466142ebbdbd5187131b92d93818987832eb89', width: 1, height: 1, provenance: 'model' as const, modelId: 'sam2.1-hiera-small', checkpointSha256: 'c'.repeat(64), version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 1, score: 0.9, scoreKind: 'predicted-iou' as const, parentIds: [], overlayPreviewId: null, alpha8Base64: '/w==' };
const prompt = { kind: 'geometric' as const, foreground: [[0.5, 0.5] as const], background: [], box: null };
const segment: GeneralImageProposal = { kind: 'region', operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam2.1-hiera-small', prompt }, explanation: 'Find subject.' };
const refine: GeneralImageProposal = { kind: 'region', operation: { kind: 'refine', regionId: 'region-1', prompt }, explanation: 'Refine subject.' };
const finish: GeneralImageProposal = { kind: 'finish', outcome: 'partial', summary: 'Finished.', unmet: [] };
const input = { goal: 'Edit subject.', assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 5_000_000 };
function fixture(propose: (request: GeneralImageModelRequest) => GeneralImageProposal) {
  const worker: GeneralImageWorkerPort = {
    status: vi.fn().mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, regionCapabilities: [{ modelId: region.modelId, checkpointSha256: region.checkpointSha256, scoreModes: [{ promptKind: 'geometric', scoreKind: 'predicted-iou' }] }] }),
    propose: vi.fn(async request => generalImageTestTurn(request, propose(request))), experiment: vi.fn(), imageEdit: vi.fn(), region: vi.fn(), cancel: vi.fn().mockResolvedValue(undefined),
  };
  const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
  const controller = createGeneralImageTaskController(worker, canvas, { createTaskId: () => 'task-1', createPreview: async (image, assetId, role) => ({ assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' }) });
  return { controller, worker };
}

describe('task-owned region dispatch budget', () => {
  it('charges failures, no matches and malformed replies, then refuses a ninth dispatch', async () => {
    const { controller, worker } = fixture(() => segment);
    vi.mocked(worker.region!).mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce({ regions: [], outcome: { kind: 'alternatives', matchedCount: 0, returnedCount: 0, hasMore: false } }).mockResolvedValueOnce({ regions: [], outcome: { kind: 'alternatives', matchedCount: 2, returnedCount: 1, hasMore: false } }).mockRejectedValue(new Error('unavailable'));
    await controller.start(input);
    expect(worker.region).toHaveBeenCalledTimes(8);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', experiments: 8 });
    expect(vi.mocked(worker.propose).mock.calls.map(([request]) => request.remainingRegionOperations)).toEqual([8, 7, 6, 5, 4, 3, 2, 1, 0]);
    expect(vi.mocked(worker.propose).mock.calls.every(([request]) => request.remainingMethodCreations === 8)).toBe(true);
  });
  it('does not dispatch when Stop fires at the region request notification', async () => {
    const { controller, worker } = fixture(() => segment);
    controller.subscribe(() => { if (controller.getSnapshot().activeRequest?.kind === 'region') controller.stop(); });
    await controller.start(input);
    expect(worker.region).not.toHaveBeenCalled();
    expect(controller.getSnapshot().phase).toBe('stopped');
  });

  it('keeps consumed region spend when steering while a request is pending', async () => {
    let count = 0; const { controller, worker } = fixture(() => count++ === 0 ? segment : finish);
    let resolve!: (value: Awaited<ReturnType<NonNullable<GeneralImageWorkerPort['region']>>>) => void;
    vi.mocked(worker.region!).mockImplementation(() => new Promise(done => { resolve = done; }));
    const started = controller.start(input);
    await vi.waitFor(() => expect(worker.region).toHaveBeenCalledTimes(1));
    expect(controller.steer('Use the new direction.')).toBe('queued');
    resolve({ regions: [], outcome: { kind: 'alternatives', matchedCount: 0, returnedCount: 0, hasMore: false } });
    await started;
    expect(vi.mocked(worker.propose).mock.calls.map(([request]) => request.remainingRegionOperations)).toEqual([8, 7]);
    expect(controller.getSnapshot().phase).toBe('partial');
  });
  it('charges failed refinements to the same target lineage', async () => {
    let count = 0; const { controller, worker } = fixture(() => count++ === 0 ? segment : count < 5 ? refine : finish);
    vi.mocked(worker.region!).mockResolvedValueOnce({ regions: [region], outcome: { kind: 'alternatives', matchedCount: 1, returnedCount: 1, hasMore: false } }).mockRejectedValue(new Error('refinement failed'));
    await controller.start(input);
    expect(worker.region).toHaveBeenCalledTimes(3);
    const requests = vi.mocked(worker.propose).mock.calls.map(([request]) => request);
    expect(requests.at(-1)?.feedback).toContain('exhausted its refinement allowance');
    expect(controller.getSnapshot().phase).toBe('partial');
  });
});
