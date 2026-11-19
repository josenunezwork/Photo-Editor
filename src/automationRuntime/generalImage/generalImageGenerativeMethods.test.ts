import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { saveProject } from '@/lib/library/libraryDb';
import { listProjectMethods, saveProjectMethod } from '@/lib/automation/generalImage/methodLibrary';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCanvasPort, type GeneralImageImageServiceDescriptor, type GeneralImageModelRequest, type GeneralImageModelRoutingPolicy, type GeneralImageProposal, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { withSimulatedWholePhotoClick } from '@/test/generalImageWholePhotoTestHelper';
import { createGeneralImageTaskController as createRawGeneralImageTaskController } from './generalImageTaskController';
const createGeneralImageTaskController: typeof createRawGeneralImageTaskController = (...args) => withSimulatedWholePhotoClick(createRawGeneralImageTaskController(...args));

const policy: GeneralImageModelRoutingPolicy = { plannerProvider: 'openai', plannerAdapterRevision: 'openai-responses-v1', policyId: 'a'.repeat(64), routine: { model: 'terra', maxCostMicrosPerCall: 100 }, repair: { model: 'sol', maxCostMicrosPerCall: 100 }, critic: { model: 'luna', maxCostMicrosPerCall: 100 }, 'expert-critic': { model: 'sol', maxCostMicrosPerCall: 100 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64000, maxOutputTokens: 8192 };
const service: GeneralImageImageServiceDescriptor = { provider: 'gemini', model: 'image', executionRevision: 'adapter-v1', maxCostMicrosPerCall: 10 };
const definition: GeneralImageMethodDefinition = { schema: 'general-image-method-v2', name: 'Material', purpose: 'Change material', appliesWhen: 'A material change is requested', excludes: 'Exact pixel edits', guidance: 'Preserve shape.', parameters: [{ name: 'material', type: 'text', maxLength: 40, default: 'linen' }], referenceSlots: [], artifact: { kind: 'image-service', target: 'task-allowed-area', promptParts: [{ kind: 'literal', text: 'Use ' }, { kind: 'parameter', name: 'material' }] } };
const invocation = { parameters: [{ name: 'material', value: 'velvet' }], referenceBindings: [] };
const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', width: 1, height: 1, rgbaBase64: btoa(String.fromCharCode(10, 20, 30, 255)) };
const pixels = { width: 1, height: 1, rgbaBase64: btoa(String.fromCharCode(40, 20, 30, 255)) };
const input = { goal: 'Use velvet and test a reusable method.', assets: [source], binding: { documentId: 'document', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 1000, maxModelCostMicros: 10000 };
const plan: GeneralImageProposal = { kind: 'plan', requirements: ['Use velvet'], methodRequirements: [{ kind: 'method-tested', visualRequirementIndexes: [0] }], summary: 'Plan.' };
const create: GeneralImageProposal = { kind: 'method-create', definition, invocation, parentDigest: null, requirementIds: ['req-1'] };
const accept: GeneralImageProposal = { kind: 'critique', verdict: 'accept', summary: 'Velvet.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [] };
function response(request: GeneralImageModelRequest, proposal: GeneralImageProposal) { return { proposal, receipt: { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: request.routingPolicyId, route: request.routing.route, model: policy[request.routing.route].model, reservedMicros: 1, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } } }; }
function fixture(proposals: GeneralImageProposal[], descriptor = service, receipt: 'valid' | 'missing' | 'wrong' | 'wrong-invocation' | 'wrong-context' = 'valid') {
  const worker: GeneralImageWorkerPort = { status: vi.fn().mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'terra', providerReady: true, modelRouting: policy, imageService: descriptor }), propose: vi.fn(async request => response(request, proposals.shift()!)), experiment: vi.fn(), imageEdit: vi.fn(async request => ({ pixels, summary: 'Material changed.', measurements: {}, chargedMicros: 10, costStatus: 'reported' as const, ...(receipt === 'missing' ? {} : { method: { contentDigest: receipt === 'wrong' ? '0'.repeat(64) : request.method!.contentDigest, invocationDigest: receipt === 'wrong-invocation' ? '1'.repeat(64) : request.method!.invocationDigest, serviceContextDigest: receipt === 'wrong-context' ? '2'.repeat(64) : request.method!.serviceContextDigest! } }) })), cancel: vi.fn().mockResolvedValue(undefined) };
  const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
  let id = 0; const controller = createGeneralImageTaskController(worker, canvas, { createTaskId: () => `id-${++id}`, createPreview: async (image, assetId, role) => ({ assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' }) });
  return { worker, controller };
}
afterEach(() => vi.unstubAllGlobals());

describe('generative method execution', () => {
  it('renders a declared parameter, verifies the service receipt and exposes no method to the critic', async () => {
    const { controller, worker } = fixture([plan, create, accept]);
    await controller.start(input);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', methods: [{ status: 'tested-here' }] });
    const request = vi.mocked(worker.imageEdit).mock.calls[0]![0];
    expect(request.prompt).toBe('Use velvet');
    expect(request.method?.serviceContextDigest).toBe(await digestGeneralImageImageServiceContext(service));
    const critic = vi.mocked(worker.propose).mock.calls[2]![0];
    expect(critic).not.toHaveProperty('methods'); expect(critic).not.toHaveProperty('loadedMethod');
    const method = controller.getSnapshot().methods![0]!;
    expect(controller.methodEvidence!(method.methodId, method.contentDigest)?.serviceContextDigest).toBe(request.method?.serviceContextDigest);
  });
  it('binds a region-required image method to the freshly returned task region', async () => {
    const region = { id: 'region-1', taskId: 'id-1', intentEpoch: 0, sourceAssetId: 'source', sourceSha256: '85b0134ceffc9fbba06039e7645b449c566f4379bd4a1770e1beefeb919e9e8d', maskSha256: 'a8100ae6aa1940d0b663bb31cd466142ebbdbd5187131b92d93818987832eb89', width: 1, height: 1, provenance: 'model' as const, modelId: 'sam', checkpointSha256: 'c'.repeat(64), version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 1, score: 0.9, scoreKind: 'predicted-iou' as const, parentIds: [], overlayPreviewId: null, alpha8Base64: '/w==' };
    const regionPlan: GeneralImageProposal = { ...plan, initialAction: { kind: 'region', operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam', prompt: { kind: 'geometric', foreground: [[0.5, 0.5]], background: [], box: null } }, explanation: 'Find fabric.' } };
    const regional: GeneralImageMethodDefinition = { ...definition, artifact: { kind: 'image-service', target: 'region-required', promptParts: [{ kind: 'literal', text: 'Use velvet.' }] } };
    const regionCreate: GeneralImageProposal = { kind: 'method-create', definition: regional, invocation: { ...invocation, targetRegionId: 'region-1' }, parentDigest: null, requirementIds: ['req-1'] };
    const { controller, worker } = fixture([regionPlan, regionCreate, accept]);
    vi.mocked(worker.status).mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'terra', providerReady: true, modelRouting: policy, imageService: service, regionCapabilities: [{ modelId: 'sam', checkpointSha256: 'c'.repeat(64), scoreModes: [{ promptKind: 'geometric', scoreKind: 'predicted-iou' }] }] });
    worker.region = vi.fn().mockResolvedValue({ regions: [region], outcome: { kind: 'alternatives', matchedCount: 1, returnedCount: 1, hasMore: false } });
    await controller.start(input);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', methods: [{ status: 'tested-here' }] });
    expect(vi.mocked(worker.imageEdit).mock.calls[0]![0]).toMatchObject({ targetRegionId: 'region-1', method: { invocation: { targetRegionId: 'region-1' } } });
    expect(worker.propose).toHaveBeenCalledTimes(3);
  });

  it.each(['missing', 'wrong', 'wrong-invocation', 'wrong-context'] as const)('rejects a %s service receipt before publishing or proving a trial', async receipt => {
    const { controller } = fixture([plan, create], service, receipt);
    await controller.start(input);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'failed', candidates: [], imageCostMicros: 10 });
    const method = controller.getSnapshot().methods![0]!;
    expect(await controller.exportMethod!(method.methodId, method.contentDigest)).toBeNull();
  });
  it('refuses invalid parameters and a required missing region before an image call', async () => {
    const invalid: GeneralImageProposal = { kind: 'method-create', definition, invocation: { parameters: [{ name: 'material', value: 'x'.repeat(41) }], referenceBindings: [] }, parentDigest: null, requirementIds: ['req-1'] };
    const finish: GeneralImageProposal = { kind: 'finish', outcome: 'partial', summary: 'Cannot edit.', unmet: [] };
    const first = fixture([plan, invalid, finish]);
    await first.controller.start(input);
    expect(first.worker.imageEdit).not.toHaveBeenCalled();
    expect(first.controller.getSnapshot().imageCostMicros).toBe(0);
    const requiringRegion: GeneralImageMethodDefinition = { ...definition, artifact: { kind: 'image-service', target: 'region-required', promptParts: [{ kind: 'literal', text: 'Use velvet' }] } };
    const missing: GeneralImageProposal = { kind: 'method-create', definition: requiringRegion, invocation, parentDigest: null, requirementIds: ['req-1'] };
    const second = fixture([plan, missing, finish]);
    await second.controller.start(input);
    expect(second.worker.imageEdit).not.toHaveBeenCalled();
    expect(second.controller.getSnapshot().imageCostMicros).toBe(0);
  });

  it('does not dispatch a service call when Stop occurs at its notification', async () => {
    const { controller, worker } = fixture([plan, create]);
    controller.subscribe(() => { if (controller.getSnapshot().activeRequest?.kind === 'image-edit') controller.stop(); });
    await controller.start(input);
    expect(worker.imageEdit).not.toHaveBeenCalled();
    expect(controller.getSnapshot().phase).toBe('stopped');
  });
  it('never tests a candidate returned after steering during the image call', async () => {
    const finish: GeneralImageProposal = { kind: 'finish', outcome: 'partial', summary: 'Changed direction.', unmet: [] };
    const { controller, worker } = fixture([plan, create, finish]);
    let release!: (value: Awaited<ReturnType<GeneralImageWorkerPort['imageEdit']>>) => void;
    vi.mocked(worker.imageEdit).mockImplementation(() => new Promise(resolve => { release = resolve; }));
    const started = controller.start(input);
    await vi.waitFor(() => expect(worker.imageEdit).toHaveBeenCalledTimes(1));
    const sent = vi.mocked(worker.imageEdit).mock.calls[0]![0];
    expect(controller.steer('Keep the original fabric.')).toBe('queued');
    release({ pixels, summary: 'Late', measurements: {}, chargedMicros: 10, costStatus: 'reported', method: { contentDigest: sent.method!.contentDigest, invocationDigest: sent.method!.invocationDigest, serviceContextDigest: sent.method!.serviceContextDigest! } });
    await started;
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', candidates: [] });
    const method = controller.getSnapshot().methods![0]!;
    expect(await controller.exportMethod!(method.methodId, method.contentDigest)).toBeNull();
  });

  it('rejects an image adapter revision change within the same assignment', async () => {
    const { controller, worker } = fixture([plan, create, accept]);
    await controller.start(input);
    vi.mocked(worker.status).mockResolvedValueOnce({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'terra', providerReady: true, modelRouting: policy, imageService: { ...service, executionRevision: 'adapter-v2' } });
    await controller.correct('Use a softer treatment.');
    expect(controller.getSnapshot().notice?.kind).toBe('worker-changed');
    expect(worker.propose).toHaveBeenCalledTimes(3);
    expect(worker.imageEdit).toHaveBeenCalledTimes(1);
  });

  it('requires matching execution context for different-source reuse and refreshes it on explicit save', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    await saveProject({ id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [] });
    const first = fixture([plan, create, accept]); await first.controller.start(input);
    const info = first.controller.getSnapshot().methods![0]!; const version = (await first.controller.exportMethod!(info.methodId, info.contentDigest))!;
    const evidence = first.controller.methodEvidence!(info.methodId, info.contentDigest)!;
    const initial = await listProjectMethods('project'); if (initial.status !== 'ready') throw new Error('Missing project.');
    expect(await saveProjectMethod('project', initial.fence, version, () => true, evidence)).toEqual({ status: 'saved' });
    const library = await listProjectMethods('project'); if (library.status !== 'ready') throw new Error('Missing method.');
    const reusePlan: GeneralImageProposal = { ...plan, methodRequirements: [{ kind: 'method-reused', visualRequirementIndexes: [0] }] };
    const reuse: GeneralImageProposal = { kind: 'method-use', methodId: version.methodId, contentDigest: version.contentDigest, invocation, requirementIds: ['req-1'] };
    const sameSource = fixture([reusePlan, reuse, accept]);
    await sameSource.controller.start({ ...input, selectedMethods: [version], selectedMethodEvidence: library.selectedEvidence });
    expect(sameSource.controller.getSnapshot().requirements.find(item => item.id === 'method-req-1')?.status).toBe('open');
    const nextSource = { ...source, rgbaBase64: btoa(String.fromCharCode(11, 20, 30, 255)) };
    const changed = fixture([reusePlan, reuse, accept], { ...service, executionRevision: 'adapter-v2' });
    vi.mocked(changed.worker.imageEdit).mockImplementation(async request => ({ pixels: { ...pixels, rgbaBase64: btoa(String.fromCharCode(42, 20, 30, 255)) }, summary: 'Material changed.', measurements: {}, chargedMicros: 10, costStatus: 'reported' as const, method: { contentDigest: request.method!.contentDigest, invocationDigest: request.method!.invocationDigest, serviceContextDigest: request.method!.serviceContextDigest! } }));
    await changed.controller.start({ ...input, assets: [nextSource], selectedMethods: [version], selectedMethodEvidence: library.selectedEvidence });
    expect(changed.controller.getSnapshot().requirements.find(item => item.id === 'method-req-1')?.status).toBe('open');
    const changedEvidence = changed.controller.methodEvidence!(version.methodId, version.contentDigest)!;
    expect(changedEvidence.serviceContextDigest).not.toBe(evidence.serviceContextDigest);
    expect(vi.mocked(changed.worker.propose).mock.calls.at(-1)![0].routing).toEqual({ route: 'expert-critic', reason: 'method-qualification' });
    expect(await saveProjectMethod('project', library.fence, version, () => true, changedEvidence)).toEqual({ status: 'existing' });
    const refreshed = await listProjectMethods('project'); if (refreshed.status !== 'ready') throw new Error('Missing refresh.');
    expect(refreshed.selectedEvidence[0]?.serviceContextDigest).toBe(changedEvidence.serviceContextDigest);
    const third = fixture([reusePlan, reuse, accept], { ...service, executionRevision: 'adapter-v2' });
    vi.mocked(third.worker.imageEdit).mockImplementation(async request => ({ pixels: { ...pixels, rgbaBase64: btoa(String.fromCharCode(43, 20, 30, 255)) }, summary: 'Material changed.', measurements: {}, chargedMicros: 10, costStatus: 'reported' as const, method: { contentDigest: request.method!.contentDigest, invocationDigest: request.method!.invocationDigest, serviceContextDigest: request.method!.serviceContextDigest! } }));
    const thirdSource = { ...source, rgbaBase64: btoa(String.fromCharCode(12, 20, 30, 255)) };
    await third.controller.start({ ...input, assets: [thirdSource], selectedMethods: [version], selectedMethodEvidence: refreshed.selectedEvidence });
    expect(third.controller.getSnapshot().requirements.find(item => item.id === 'method-req-1')).toMatchObject({ status: 'met', basis: 'host' });
    expect(vi.mocked(third.worker.propose).mock.calls.at(-1)![0].routing.route).toBe('critic');
  });
});
