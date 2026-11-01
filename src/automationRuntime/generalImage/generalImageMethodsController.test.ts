import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest, type GeneralImageModelRoutingPolicy, type GeneralImageProposal, type GeneralImageWorkerPort, type GeneralImageCanvasPort } from '@/lib/automation/generalImage/types';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { createGeneralImageTaskController } from './generalImageTaskController';

const policy: GeneralImageModelRoutingPolicy = { policyId: 'a'.repeat(64), routine: { model: 'terra', maxCostMicrosPerCall: 100 }, repair: { model: 'sol', maxCostMicrosPerCall: 100 }, critic: { model: 'luna', maxCostMicrosPerCall: 100 }, 'expert-critic': { model: 'sol', maxCostMicrosPerCall: 100 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64000, maxOutputTokens: 8192 };
const definition: GeneralImageMethodDefinition = { schema: 'general-image-method-v1', name: 'Warmth', purpose: 'Warm a photo', appliesWhen: 'Warmer tone requested', excludes: 'Exact color preservation', guidance: 'Preserve alpha.', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } };
const invocation = { parameters: [], referenceBindings: [] };
const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', width: 1, height: 1, rgbaBase64: btoa(String.fromCharCode(10, 20, 30, 255)) };
const pixels = { width: 1, height: 1, rgbaBase64: btoa(String.fromCharCode(40, 20, 30, 255)) };
const input = { goal: 'Warm the photo', assets: [source], binding: { documentId: 'document', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 10000 };
function response(request: GeneralImageModelRequest, proposal: GeneralImageProposal) { return { proposal, receipt: { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: request.routingPolicyId, route: request.routing.route, model: policy[request.routing.route].model, reservedMicros: 1, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } } }; }
function fixture(proposals: GeneralImageProposal[]) {
  const worker: GeneralImageWorkerPort = { status: vi.fn().mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'test', model: 'terra', providerReady: true, modelRouting: policy, imageService: null }), propose: vi.fn(async request => response(request, proposals.shift()!)), experiment: vi.fn().mockResolvedValue({ kind: 'candidate', pixels, report: { summary: 'Changed', measurements: {} } }), imageEdit: vi.fn(), cancel: vi.fn().mockResolvedValue(undefined) };
  const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
  let id = 0; const controller = createGeneralImageTaskController(worker, canvas, { createTaskId: () => `id-${++id}`, createPreview: async (image, assetId, role) => ({ assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' }) });
  return { worker, controller };
}
const create: GeneralImageProposal = { kind: 'method-create', definition, invocation, parentDigest: null, requirementIds: ['req-1'] };
const accept: GeneralImageProposal = { kind: 'critique', verdict: 'accept', summary: 'Warmer', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [] };

describe('method controller integration', () => {
  it('creates and tests a method, then uses the exact saved artifact with a fresh critic', async () => {
    const first = fixture([create, accept]);
    await first.controller.start(input);
    expect(first.controller.getSnapshot()).toMatchObject({ phase: 'ready', methods: [{ status: 'tested-here' }] });
    const view = first.controller.getSnapshot().methods![0]!;
    const saved = await first.controller.exportMethod!(view.methodId, view.contentDigest);
    expect(saved).not.toBeNull();
    expect(vi.mocked(first.worker.propose).mock.calls.map(call => call[0].routing.route)).toEqual(['repair', 'critic']);
    expect(vi.mocked(first.worker.experiment).mock.calls[0]![0].method).toMatchObject({ contentDigest: view.contentDigest, definition });
    const second = fixture([{ kind: 'method-use', methodId: view.methodId, contentDigest: view.contentDigest, invocation, requirementIds: ['req-1'] }, accept]);
    await second.controller.start({ ...input, selectedMethods: [saved!] });
    expect(second.controller.getSnapshot()).toMatchObject({ phase: 'ready', methods: [{ status: 'tested-here', origin: 'reused' }] });
    expect(vi.mocked(second.worker.propose).mock.calls.map(call => call[0].routing.route)).toEqual(['routine', 'critic']);
    expect(vi.mocked(second.worker.experiment).mock.calls[0]![0].method?.contentDigest).toBe(view.contentDigest);
    const critic = vi.mocked(second.worker.propose).mock.calls[1]![0];
    expect(critic.methods).toBeUndefined(); expect(critic.loadedMethod).toBeUndefined(); expect(critic.previousProgram).toBeNull();
  });
  it('exposes only source, mask and declared references to a method trial', async () => {
    const reference = (id: string): GeneralImageAsset => ({ ...source, id, name: id, role: 'reference' });
    const withReference = { ...definition, referenceSlots: [{ name: 'style', required: true }] };
    const method: GeneralImageProposal = { kind: 'method-create', definition: withReference, invocation: { parameters: [], referenceBindings: [{ name: 'style', assetId: 'used' }] }, parentDigest: null, requirementIds: ['req-2'] };
    const plan: GeneralImageProposal = { kind: 'plan', requirements: ['Warm the source', 'Apply the style'], summary: 'Two requirements' };
    const experiment: GeneralImageProposal = { kind: 'experiment', program: 'def edit(images, context): pass', explanation: 'Warm the source', requirementIds: ['req-1'] };
    const partial: GeneralImageProposal = { kind: 'critique', verdict: 'accept', summary: 'Warm', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'] };
    const complete: GeneralImageProposal = { kind: 'critique', verdict: 'accept', summary: 'Styled', issues: [], metRequirementIds: ['req-1', 'req-2'], unmetRequirementIds: [] };
    const { controller, worker } = fixture([plan, experiment, partial, { kind: 'method-request', purpose: 'Create a reusable style method', repairMethodId: null }, method, complete]);
    vi.mocked(worker.experiment).mockResolvedValueOnce({ kind: 'candidate', pixels, report: { summary: 'Warm', measurements: {} } }).mockResolvedValueOnce({ kind: 'candidate', pixels: { ...pixels, rgbaBase64: btoa(String.fromCharCode(60, 20, 30, 255)) }, report: { summary: 'Styled', measurements: {} } });
    controller.setPace('until-complete');
    await controller.start({ ...input, assets: [source, reference('used'), reference('private')] });
    const sent = vi.mocked(worker.experiment).mock.calls[1]![0];
    expect(sent.assets.map(asset => asset.id)).toEqual(['source', 'used']);
    expect(sent.method?.invocation.referenceBindings).toEqual([{ name: 'style', assetId: 'used' }]);
    expect(sent.assets.some(asset => asset.id === 'private' || asset.id === 'previous-candidate')).toBe(false);
  });

  it('creates a method through the real default UUID factory when the UUID starts with a digit', async () => {
    const uuid = vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue('12345678-1234-4123-8123-123456789abc');
    try {
      const { worker } = fixture([create, accept]);
      const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, { createPreview: async (image, assetId, role) => ({ assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' }) });
      await controller.start(input);
      expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', methods: [{ methodId: 'method-12345678-1234-4123-8123-123456789abc', status: 'tested-here' }] });
    } finally { uuid.mockRestore(); }
  });

  it.each([1, 2, 4])('replans after steering during digest %i', async delayedCall => {
    const subtle = globalThis.crypto.subtle;
    const original = subtle.digest.bind(subtle);
    let count = 0; let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const digest = vi.spyOn(subtle, 'digest').mockImplementation(async (...args) => {
      count += 1;
      if (count === delayedCall) await gate;
      return original(...args);
    });
    try {
      const finish: GeneralImageProposal = { kind: 'finish', outcome: 'partial', summary: 'Direction received.', unmet: ['Work'] };
      const { controller, worker } = fixture([create, finish]);
      const started = controller.start(input);
      await vi.waitFor(() => expect(count).toBeGreaterThanOrEqual(delayedCall));
      expect(controller.steer('Keep the original shadows.')).toBe('queued');
      release(); await started;
      expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', pendingDirection: null });
      expect(vi.mocked(worker.propose).mock.calls.at(-1)![0].userDirections).toContain('Keep the original shadows.');
      expect(controller.getSnapshot().methods?.[0]?.status).not.toBe('tested-here');
    } finally { digest.mockRestore(); }
  });

  it('does not shop for acceptance after a confident rejection', async () => {
    const reject: GeneralImageProposal = { kind: 'critique', verdict: 'reject', summary: 'The result damages the subject.', issues: ['Subject damaged'], unmetRequirementIds: ['req-1'] };
    const finish: GeneralImageProposal = { kind: 'finish', outcome: 'partial', summary: 'Could not finish.', unmet: ['Subject'] };
    const { controller, worker } = fixture([create, reject, finish]);
    await controller.start(input);
    expect(vi.mocked(worker.propose).mock.calls.map(call => call[0].routing.route)).toEqual(['repair', 'critic', 'repair']);
    expect(controller.getSnapshot().methods?.[0]).toMatchObject({ status: 'failed-here' });
  });
  it('marks a no-change method trial failed without visual sharing', async () => {
    const { controller, worker } = fixture([create]);
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: source, report: { summary: 'Unchanged', measurements: {} } });
    await controller.start({ ...input, sharePreviews: false });
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', methods: [{ status: 'failed-here' }] });
    const method = controller.getSnapshot().methods![0]!;
    expect(await controller.exportMethod!(method.methodId, method.contentDigest)).toBeNull();
  });

  it('does not test or export a result returned after Stop', async () => {
    let resolveExperiment!: (value: {kind: 'candidate'; pixels: typeof pixels; report: {summary: string; measurements: Record<string, number>}}) => void;
    const { controller, worker } = fixture([create]);
    vi.mocked(worker.experiment).mockImplementation(() => new Promise(resolve => { resolveExperiment = resolve; }));
    const started = controller.start(input);
    await vi.waitFor(() => expect(worker.experiment).toHaveBeenCalled());
    controller.stop();
    resolveExperiment({ kind: 'candidate', pixels, report: { summary: 'Late', measurements: {} } });
    await started;
    const method = controller.getSnapshot().methods?.[0];
    expect(method?.status).toBe('unreviewed');
    expect(await controller.exportMethod!(method!.methodId, method!.contentDigest)).toBeNull();
    expect(worker.propose).toHaveBeenCalledTimes(1);
  });

  it('escalates ambiguous review once, while retaining a negative verdict as repair evidence', async () => {
    const uncertain: GeneralImageProposal = { kind: 'critique', verdict: 'uncertain', uncertainReason: 'ambiguous-result', summary: 'Unclear', issues: [] };
    const { controller, worker } = fixture([create, uncertain, uncertain]);
    await controller.start(input);
    expect(vi.mocked(worker.propose).mock.calls.map(call => call[0].routing.route)).toEqual(['repair', 'critic', 'expert-critic']);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', methods: [{ status: 'unreviewed' }] });
    const view = controller.getSnapshot().methods![0]!;
    expect(await controller.exportMethod!(view.methodId, view.contentDigest)).toBeNull();
  });
});
