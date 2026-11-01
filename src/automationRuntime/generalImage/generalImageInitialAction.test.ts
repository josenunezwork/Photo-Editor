import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCanvasPort, type GeneralImageProposal, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { createGeneralImageTaskController } from './generalImageTaskController';
import { GeneralImageMethods } from './generalImageMethods';

const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', width: 1, height: 1, rgbaBase64: btoa(String.fromCharCode(10, 20, 30, 255)) };
const geometric = { kind: 'geometric' as const, foreground: [[0.5, 0.5] as const], background: [], box: null };
const action = { kind: 'region' as const, operation: { kind: 'segment' as const, sourceAssetId: 'source', modelId: 'sam-text', prompt: { kind: 'text' as const, text: 'chair', exemplarBox: null } }, explanation: 'Find subject.', zeroMatchFallback: { modelId: 'sam-geom', prompt: geometric } };
const plan: GeneralImageProposal = { kind: 'plan', requirements: ['Change chair'], summary: 'Plan.', initialAction: action };
const finish: GeneralImageProposal = { kind: 'finish', outcome: 'partial', summary: 'Finished.', unmet: [] };
const input = { goal: 'Change chair.', assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 5_000_000 };
const capabilities = [{ modelId: 'sam-text', checkpointSha256: 'c'.repeat(64), scoreModes: [{ promptKind: 'text' as const, scoreKind: 'detector-confidence' as const }] }, { modelId: 'sam-geom', checkpointSha256: 'd'.repeat(64), scoreModes: [{ promptKind: 'geometric' as const, scoreKind: 'predicted-iou' as const }] }];
function fixture(proposals: GeneralImageProposal[]) {
  const worker: GeneralImageWorkerPort = { status: vi.fn().mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, regionCapabilities: capabilities }), propose: vi.fn(async request => generalImageTestTurn(request, proposals.shift()!)), experiment: vi.fn(), imageEdit: vi.fn(), region: vi.fn(), cancel: vi.fn().mockResolvedValue(undefined) };
  const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
  let id = 0; const controller = createGeneralImageTaskController(worker, canvas, { createTaskId: () => `task-${++id}`, createPreview: async (image, assetId, role) => ({ assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' }) });
  return { controller, worker };
}
const empty = { regions: [], outcome: { kind: 'instances' as const, matchedCount: 0, returnedCount: 0, hasMore: false } };

describe('checked first action and region fallback', () => {
  it('admits the plan then runs text and explicit geometric fallback without extra model calls', async () => {
    const { controller, worker } = fixture([plan, finish]);
    vi.mocked(worker.region!).mockResolvedValue(empty);
    await controller.start({ ...input, requireInitialPlan: true });
    expect(worker.region).toHaveBeenCalledTimes(2);
    expect(vi.mocked(worker.region!).mock.calls.map(([request]) => request.operation)).toEqual([action.operation, { kind: 'segment', sourceAssetId: 'source', modelId: 'sam-geom', prompt: geometric }]);
    expect(worker.propose).toHaveBeenCalledTimes(2);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', experiments: 2, modelCalls: 2 });
    expect(vi.mocked(worker.propose).mock.calls.map(([request]) => request.remainingModelCalls)).toEqual([24, 23]);
  });
  it.each(['error', 'wrong-kind', 'partial'] as const)('does not run a fallback for %s', async result => {
    const { controller, worker } = fixture([plan, finish]);
    if (result === 'error') vi.mocked(worker.region!).mockRejectedValueOnce(new Error('unavailable'));
    else if (result === 'wrong-kind') vi.mocked(worker.region!).mockResolvedValueOnce({ ...empty, outcome: { ...empty.outcome, kind: 'alternatives' } });
    else vi.mocked(worker.region!).mockResolvedValueOnce({ ...empty, outcome: { ...empty.outcome, matchedCount: 1, hasMore: true } });
    await controller.start({ ...input, requireInitialPlan: true });
    expect(worker.region).toHaveBeenCalledTimes(1);
  });
  it('does not run a fallback after the task exhausts region quota', async () => {
    const repeated: GeneralImageProposal = { kind: 'region', operation: action.operation, explanation: 'Find subject.' };
    const { controller, worker } = fixture([...Array.from({ length: 7 }, () => repeated), plan, finish]);
    vi.mocked(worker.region!).mockResolvedValue(empty);
    await controller.start(input);
    expect(worker.region).toHaveBeenCalledTimes(8);
    expect(vi.mocked(worker.region!).mock.calls.every(([request]) => request.operation.kind === 'segment' && request.operation.modelId === 'sam-text')).toBe(true);
    expect(vi.mocked(worker.propose).mock.calls.at(-1)?.[0].remainingRegionOperations).toBe(0);
  });
  it('loads an initial selected method before the next model turn', async () => {
    const methods = new GeneralImageMethods(() => 'method-id');
    const selected = (await methods.create({ schema: 'general-image-method-v1', name: 'Warm', purpose: 'Warm image', appliesWhen: 'Warmth', excludes: '', guidance: '', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } }, null, 'test-sol', 'repair'))!;
    const initial: GeneralImageProposal = { kind: 'plan', requirements: ['Warm image'], summary: 'Plan.', initialAction: { kind: 'method-load', methodId: selected.methodId, contentDigest: selected.contentDigest } };
    const { controller, worker } = fixture([initial, finish]);
    await controller.start({ ...input, selectedMethods: [selected], requireInitialPlan: true });
    expect(worker.propose).toHaveBeenCalledTimes(2);
    expect(vi.mocked(worker.propose).mock.calls[1]![0].loadedMethod?.contentDigest).toBe(selected.contentDigest);
    expect(vi.mocked(worker.propose).mock.calls.map(([request]) => request.routing.route)).toEqual(['routine', 'routine']);
  });

  it('does not dispatch the fallback after steering while the first region is pending', async () => {
    const { controller, worker } = fixture([plan, finish]);
    let release!: (value: typeof empty) => void;
    vi.mocked(worker.region!).mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const started = controller.start({ ...input, requireInitialPlan: true });
    await vi.waitFor(() => expect(worker.region).toHaveBeenCalledTimes(1));
    expect(controller.steer('Edit the table instead.')).toBe('queued'); release(empty); await started;
    expect(worker.region).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot().phase).toBe('partial');
  });

  it('does not dispatch the fallback after Stop while the first region is pending', async () => {
    const { controller, worker } = fixture([plan]);
    let release!: (value: typeof empty) => void;
    vi.mocked(worker.region!).mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const started = controller.start({ ...input, requireInitialPlan: true });
    await vi.waitFor(() => expect(worker.region).toHaveBeenCalledTimes(1));
    controller.stop(); release(empty); await started;
    expect(worker.region).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot().phase).toBe('stopped');
  });
  it('does not carry localization failures across a new intent', async () => {
    const methods = new GeneralImageMethods(() => 'method-id');
    const selected = (await methods.create({ schema: 'general-image-method-v1', name: 'Warm', purpose: 'Warm image', appliesWhen: 'Warmth', excludes: '', guidance: '', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } }, null, 'test-sol', 'repair'))!;
    const segment: GeneralImageProposal = { kind: 'region', operation: action.operation, explanation: 'Find subject.' };
    const { controller, worker } = fixture([segment, segment, segment, finish]);
    vi.mocked(worker.region!).mockRejectedValue(new Error('unavailable'));
    let steered = false;
    controller.subscribe(() => { if (!steered && vi.mocked(worker.region!).mock.calls.length === 1 && controller.getSnapshot().activeRequest?.kind === 'region') { steered = true; controller.steer('Find the table instead.'); } });
    await controller.start({ ...input, selectedMethods: [selected] });
    expect(steered).toBe(true);
    expect(vi.mocked(worker.propose).mock.calls.map(([request]) => request.routing.route)).toEqual(['routine', 'routine', 'routine', 'repair']);
    expect(vi.mocked(worker.propose).mock.calls.map(([request]) => request.intentEpoch)).toEqual([0, 1, 1, 1]);
  });

  it('clears old localization failures when steering while held before the next planner', async () => {
    const methods = new GeneralImageMethods(() => 'method-id');
    const selected = (await methods.create({ schema: 'general-image-method-v1', name: 'Warm', purpose: 'Warm image', appliesWhen: 'Warmth', excludes: '', guidance: '', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } }, null, 'test-sol', 'repair'))!;
    const segment: GeneralImageProposal = { kind: 'region', operation: action.operation, explanation: 'Find subject.' };
    const { controller, worker } = fixture([segment, segment, segment, finish]);
    vi.mocked(worker.region!).mockRejectedValue(new Error('unavailable'));
    let requested = false;
    controller.subscribe(() => { if (!requested && vi.mocked(worker.region!).mock.calls.length === 1 && controller.getSnapshot().activeRequest?.kind === 'region') { requested = true; controller.hold(); } });
    const started = controller.start({ ...input, selectedMethods: [selected] });
    await vi.waitFor(() => expect(controller.getSnapshot().phase).toBe('held'));
    expect(controller.steer('Find the table instead.')).toBe('queued');
    await controller.resume(); await started;
    expect(vi.mocked(worker.propose).mock.calls.map(([request]) => request.routing.route)).toEqual(['routine', 'routine', 'routine', 'repair']);
    expect(vi.mocked(worker.propose).mock.calls.map(([request]) => request.intentEpoch)).toEqual([0, 1, 1, 1]);
  });

  it('escalates repeated no-op loads but not the first successful method load', async () => {
    const methods = new GeneralImageMethods(() => 'method-id');
    const selected = (await methods.create({ schema: 'general-image-method-v1', name: 'Warm', purpose: 'Warm image', appliesWhen: 'Warmth', excludes: '', guidance: '', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } }, null, 'test-sol', 'repair'))!;
    const load: GeneralImageProposal = { kind: 'method-load', methodId: selected.methodId, contentDigest: selected.contentDigest };
    const { controller, worker } = fixture([load, load, load, finish]);
    await controller.start({ ...input, selectedMethods: [selected] });
    expect(vi.mocked(worker.propose).mock.calls.map(([request]) => request.routing.route)).toEqual(['routine', 'routine', 'routine', 'repair']);
  });

  it('does not escalate a successful routine segmentation', async () => {
    const methods = new GeneralImageMethods(() => 'method-id');
    const selected = (await methods.create({ schema: 'general-image-method-v1', name: 'Warm', purpose: 'Warm image', appliesWhen: 'Warmth', excludes: '', guidance: '', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } }, null, 'test-sol', 'repair'))!;
    const segment: GeneralImageProposal = { kind: 'region', operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam-geom', prompt: geometric }, explanation: 'Find subject.' };
    const { controller, worker } = fixture([segment, finish]);
    vi.mocked(worker.region!).mockResolvedValue({ regions: [{ id: 'region-1', taskId: 'task-1', intentEpoch: 0, sourceAssetId: 'source', sourceSha256: '85b0134ceffc9fbba06039e7645b449c566f4379bd4a1770e1beefeb919e9e8d', maskSha256: 'a8100ae6aa1940d0b663bb31cd466142ebbdbd5187131b92d93818987832eb89', width: 1, height: 1, provenance: 'model', modelId: 'sam-geom', checkpointSha256: 'd'.repeat(64), version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 1, score: 0.9, scoreKind: 'predicted-iou', parentIds: [], overlayPreviewId: null, alpha8Base64: '/w==' }], outcome: { kind: 'alternatives', matchedCount: 1, returnedCount: 1, hasMore: false } });
    await controller.start({ ...input, selectedMethods: [selected] });
    expect(vi.mocked(worker.propose).mock.calls.map(([request]) => request.routing.route)).toEqual(['routine', 'routine']);
    expect(controller.getSnapshot().regions).toHaveLength(1);
  });

  it('escalates only after two failed routine localization attempts', async () => {
    const methods = new GeneralImageMethods(() => 'method-id');
    const selected = (await methods.create({ schema: 'general-image-method-v1', name: 'Warm', purpose: 'Warm image', appliesWhen: 'Warmth', excludes: '', guidance: '', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } }, null, 'test-sol', 'repair'))!;
    const segment: GeneralImageProposal = { kind: 'region', operation: action.operation, explanation: 'Find subject.' };
    const { controller, worker } = fixture([segment, segment, finish]);
    vi.mocked(worker.region!).mockRejectedValue(new Error('unavailable'));
    await controller.start({ ...input, selectedMethods: [selected] });
    expect(vi.mocked(worker.propose).mock.calls.map(([request]) => request.routing.route)).toEqual(['routine', 'routine', 'repair']);
  });

  it('escalates repeated routine inspection rather than a useful initial action', async () => {
    const methods = new GeneralImageMethods(() => 'method-id');
    const definition = { schema: 'general-image-method-v1' as const, name: 'Warm', purpose: 'Warm image', appliesWhen: 'Warmth', excludes: '', guidance: '', parameters: [], referenceSlots: [], artifact: { kind: 'python' as const, program: 'def edit(images, context): pass' } };
    const selected = (await methods.create(definition, null, 'test-sol', 'repair'))!;
    const inspect: GeneralImageProposal = { kind: 'inspect', views: [{ assetId: 'source', rect: { x: 0, y: 0, width: 1, height: 1 } }] };
    const { controller, worker } = fixture([inspect, inspect, finish]);
    await controller.start({ ...input, selectedMethods: [selected] });
    expect(vi.mocked(worker.propose).mock.calls.map(([request]) => request.routing.route)).toEqual(['routine', 'routine', 'repair']);
  });
});
