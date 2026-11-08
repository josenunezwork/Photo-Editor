import { digestGeneralImageMethodRegionPreparationSupportKey } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import { generalImageTestReconciliation } from '@/test/generalImageModelFixture';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { digestGeneralImageMethodQualificationScope } from '@/lib/automation/generalImage/methodQualification';
import { IDBFactory } from 'fake-indexeddb';
import { saveProject } from '@/lib/library/libraryDb';
import { listProjectMethods, saveProjectMethod } from '@/lib/automation/generalImage/methodLibrary';
import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest, type GeneralImageModelRoutingPolicy, type GeneralImageProposal, type GeneralImageWorkerPort, type GeneralImageCanvasPort } from '@/lib/automation/generalImage/types';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageMethodRegionPreparationRequest, GeneralImageMethodRegionPreparationResult, GeneralImageMethodSourceRegionPreparationReceipt, GeneralImageMethodRegionPreparationCapability } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { createGeneralImageTaskController } from './generalImageTaskController';

type SourcePreparationResult = Omit<GeneralImageMethodRegionPreparationResult, 'receipt'> & Readonly<{ receipt: GeneralImageMethodSourceRegionPreparationReceipt }>;

const policy: GeneralImageModelRoutingPolicy = { plannerProvider: 'openai', plannerAdapterRevision: 'openai-responses-v1', policyId: 'a'.repeat(64), routine: { model: 'terra', maxCostMicrosPerCall: 100 }, repair: { model: 'sol', maxCostMicrosPerCall: 100 }, critic: { model: 'luna', maxCostMicrosPerCall: 100 }, 'expert-critic': { model: 'sol', maxCostMicrosPerCall: 100 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64000, maxOutputTokens: 8192 };
const definition: GeneralImageMethodDefinition = { schema: 'general-image-method-v1', name: 'Warmth', purpose: 'Warm a photo', appliesWhen: 'Warmer tone requested', excludes: 'Exact color preservation', guidance: 'Preserve alpha.', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } };
const invocation = { parameters: [], referenceBindings: [] };
const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', width: 1, height: 1, rgbaBase64: btoa(String.fromCharCode(10, 20, 30, 255)) };
const pixels = { width: 1, height: 1, rgbaBase64: btoa(String.fromCharCode(40, 20, 30, 255)) };
const input = { goal: 'Warm the photo', assets: [source], binding: { documentId: 'document', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 10000 };
function response(request: GeneralImageModelRequest, proposal: GeneralImageProposal) { return { proposal, receipt: { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: request.routingPolicyId, route: request.routing.route, model: policy[request.routing.route].model, reservedMicros: 1, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } } }; }
function fixture(proposals: GeneralImageProposal[], clock?: () => number) {
  if (proposals[0]?.kind === 'method-create' || proposals[0]?.kind === 'method-use') proposals = [{ kind: 'plan', requirements: ['Warm the photo'], methodRequirements: [{ kind: 'method-tested', visualRequirementIndexes: [0] }], summary: 'Warm and test.' }, ...proposals];
  const worker: GeneralImageWorkerPort = { status: vi.fn().mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'terra', providerReady: true, modelRouting: policy, imageService: null }), propose: vi.fn(async request => response(request, proposals.shift()!)), experiment: vi.fn().mockResolvedValue({ kind: 'candidate', pixels, report: { summary: 'Changed', measurements: {} } }), imageEdit: vi.fn(), cancel: vi.fn().mockResolvedValue(undefined) };
  const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
  let id = 0; const controller = createGeneralImageTaskController(worker, canvas, { createTaskId: () => `id-${++id}`, ...(clock ? { now: clock } : {}), createPreview: async (image, assetId, role) => ({ assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' }) });
  return { worker, controller, canvas };
}
const create: GeneralImageProposal = { kind: 'method-create', definition, invocation, parentDigest: null, requirementIds: ['req-1'] };
const accept: GeneralImageProposal = { kind: 'critique', verdict: 'accept', summary: 'Warmer', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [] };

describe('method controller integration', () => {
  it('prepares an ordinary V3 trial before computation and binds expert proof to that actual preparation', async () => {
    const model = { modelId: 'sam', checkpointSha256: 'e'.repeat(64), executionRevision: 'sam-revision' };
    const preparedDefinition: Extract<GeneralImageMethodDefinition, { schema: 'general-image-method-v3' }> = { ...definition, schema: 'general-image-method-v3', referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' }, regionPreparation: { kind: 'sam-text', model, queryParts: [{ kind: 'literal', text: 'chair' }], matches: 'exactly-one', target: 'inside' } };
    const { controller, worker } = fixture([{ ...create, kind: 'method-create', definition: preparedDefinition }, accept]);
    const status = await worker.status(new AbortController().signal);
    const capability: GeneralImageMethodRegionPreparationCapability = { version: 'general-image-method-region-preparation-v2', ready: true, executionRevision: 'sam-text-region-preparation-v2', models: [model] };
    vi.mocked(worker.status).mockResolvedValue({ ...status, methodRegionPreparation: capability });
    const prepareMethodRegion = vi.fn(async (request: GeneralImageMethodRegionPreparationRequest): Promise<SourcePreparationResult> => {
      const resolved = { ...request.invocation, targetRegionId: 'prepared-target' };
      const sourceSha256 = await sha256Bytes(decodeGeneralImagePixels(request.source)!);
      const support = new Uint8Array([0, 0, 0, 255]);
      return { invocation: resolved, receipt: { schema: 'general-image-method-region-preparation-v2', proofRevision: 'sam-support-reuse-v1', logicalOperations: 1, supportOrigin: 'computed', originPreparationId: 'preparation-1', registryId: 'registry-1', supportKey: await digestGeneralImageMethodRegionPreparationSupportKey(request, 'registry-1'), preparationId: 'preparation-1', taskId: request.taskId, intentEpoch: request.intentEpoch, methodContentDigest: request.method.contentDigest, originalInvocationDigest: request.invocationDigest, resolvedInvocationDigest: await digestGeneralImageMethodInvocation(resolved), sourceDigest: await digestGeneralImagePixels(request.source), sourceSha256, protectionDigest: null, effectiveMaskSha256: await sha256Bytes(support), model, targetRegionId: 'prepared-target', completedOperations: 1 }, region: { id: 'prepared-target', taskId: request.taskId, intentEpoch: request.intentEpoch, sourceAssetId: 'source', sourceSha256, maskSha256: await sha256Bytes(new Uint8Array([255])), width: 1, height: 1, version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 1, parentIds: [], overlayPreviewId: null, provenance: 'model', modelId: model.modelId, checkpointSha256: model.checkpointSha256, score: 1, scoreKind: 'detector-confidence', alpha8Base64: btoa(String.fromCharCode(255)) }, effectiveMask: { id: 'mask', name: 'Support', role: 'mask', ...encodeGeneralImagePixels(1, 1, support)! } };
    });
    worker.prepareMethodRegion = prepareMethodRegion;
    await controller.start(input);
    expect(prepareMethodRegion).toHaveBeenCalledOnce();
    const prep = prepareMethodRegion.mock.calls[0]![0];
    expect(prep.invocation).not.toHaveProperty('targetRegionId');
    const execution = vi.mocked(worker.experiment).mock.calls[0]![0].method!;
    expect(execution.preparation?.originalInvocationDigest).toBe(prep.invocationDigest);
    expect(execution.invocation.targetRegionId).toBe('prepared-target');
    const method = controller.getSnapshot().methods![0]!;
    const evidence = controller.methodEvidence!(method.methodId, method.contentDigest)!;
    expect(evidence.preparation?.sourceDigest).toBe(evidence.sourceDigest);
    expect(evidence.qualification?.preparation).toEqual(evidence.preparation);
    expect(vi.mocked(worker.propose).mock.calls.filter(call => call[0].role === 'critic')[0]![0].methodLearning).toBeUndefined();
  });

  it('creates and tests a method, then uses the exact saved artifact with a fresh critic', async () => {
    const first = fixture([create, accept]);
    await first.controller.start(input);
    expect(first.controller.getSnapshot()).toMatchObject({ phase: 'ready', methods: [{ status: 'tested-here' }] });
    const view = first.controller.getSnapshot().methods![0]!;
    const saved = await first.controller.exportMethod!(view.methodId, view.contentDigest);
    expect(saved).not.toBeNull();
    expect(view.latestTrial?.summary).toBe('Warmer');
    expect(view.learningObservations?.[0]).toMatchObject({ reviewBasis: 'expert', reason: 'accepted', outcome: 'tested-here' });
    expect(vi.mocked(first.worker.propose).mock.calls.map(call => call[0].routing.route)).toEqual(['routine', 'repair', 'expert-critic']);
    expect(vi.mocked(first.worker.experiment).mock.calls[0]![0].method).toMatchObject({ contentDigest: view.contentDigest, definition });
    const second = fixture([{ kind: 'method-use', methodId: view.methodId, contentDigest: view.contentDigest, invocation, requirementIds: ['req-1'] }, accept]);
    await second.controller.start({ ...input, selectedMethods: [saved!], selectedMethodLearning: [{ methodId: saved!.methodId, contentDigest: saved!.contentDigest, observations: view.learningObservations! }] });
    expect(second.controller.getSnapshot()).toMatchObject({ phase: 'ready', methods: [{ status: 'tested-here', origin: 'reused' }] });
    expect(vi.mocked(second.worker.propose).mock.calls.map(call => call[0].routing.route)).toEqual(['routine', 'routine', 'expert-critic']);
    expect(vi.mocked(second.worker.experiment).mock.calls[0]![0].method?.contentDigest).toBe(view.contentDigest);
    const critic = vi.mocked(second.worker.propose).mock.calls[2]![0];
    expect(critic.methods).toBeUndefined(); expect(critic.loadedMethod).toBeUndefined(); expect(critic.previousProgram).toBeNull();
    expect(critic.methodLearning).toBeUndefined();
    const planner = vi.mocked(second.worker.propose).mock.calls[0]![0];
    expect(planner.methodLearning?.[0]).toMatchObject({ methodId: saved!.methodId, contentDigest: saved!.contentDigest, reviewBasis: 'expert' });
    expect(JSON.stringify(planner.methodLearning)).not.toContain('Warmer');
    expect(planner.methodLearning?.[0]).not.toHaveProperty('sourceDigest');
  });
  it('separates visual acceptance from host method proof and permits partial method save', async () => {
    const plan: GeneralImageProposal = { kind: 'plan', requirements: ['Warm the photo', 'Add a border'], methodRequirements: [{ kind: 'method-tested', visualRequirementIndexes: [0] }], summary: 'Warm, test, then border.' };
    const partial: GeneralImageProposal = { kind: 'critique', verdict: 'accept', summary: 'Warmer.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'] };
    const { controller, worker } = fixture([plan, create, partial]);
    await controller.start({ ...input, requireInitialPlan: true });
    expect(controller.getSnapshot().requirements).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'req-1', status: 'met', basis: 'model' }),
      expect.objectContaining({ id: 'req-2', status: 'open' }),
      expect.objectContaining({ id: 'method-req-1', status: 'met', basis: 'host' }),
    ]));
    const method = controller.getSnapshot().methods![0]!;
    expect(await controller.exportMethod!(method.methodId, method.contentDigest)).not.toBeNull();
    const evidence = controller.methodEvidence!(method.methodId, method.contentDigest)!;
    expect(evidence.sourceDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(evidence.qualification?.scopeDigest).toBe(await digestGeneralImageMethodQualificationScope({ goal: input.goal, visualRequirements: [{ id: 'req-1', text: 'Warm the photo' }] }));
    const critic = vi.mocked(worker.propose).mock.calls[2]![0];
    expect(critic.requirements.map(item => item.id)).toEqual(['req-1', 'req-2']);
    expect(critic.requirements.every(item => item.proof === undefined)).toBe(true);
    expect(vi.mocked(worker.propose).mock.calls[0]![0].planRequired).toBe(true);
  });
  it('does not qualify a method when a bound preservation requirement is unmet', async () => {
    const plan: GeneralImageProposal = { kind: 'plan', requirements: ['Warm the photo', 'Preserve the highlights'], summary: 'Warm with preservation.' };
    const method: GeneralImageProposal = { ...create, requirementIds: ['req-1', 'req-2'] };
    const partial: GeneralImageProposal = { kind: 'critique', verdict: 'accept', summary: 'Warm but highlights changed.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'] };
    const { controller } = fixture([plan, { kind: 'method-request', purpose: 'Develop the requested reusable warmth method', repairMethodId: null }, method, partial]);
    await controller.start({ ...input, requireInitialPlan: true });
    const entry = controller.getSnapshot().methods![0]!;
    expect(await controller.exportMethod!(entry.methodId, entry.contentDigest)).toBeNull();
    expect(controller.methodEvidence!(entry.methodId, entry.contentDigest)).toBeNull();
    expect(entry.qualification).toBeNull();
  });
  it.each(['reject', 'accept'] as const)('keeps a prior %s method trial unchanged when a later task reuses its candidate id', async verdict => {
    const previous: GeneralImageProposal = verdict === 'accept' ? accept : { kind: 'critique', verdict: 'reject', summary: 'Rejected.', issues: ['Needs work.'], unmetRequirementIds: ['req-1'] };
    const later: GeneralImageProposal = verdict === 'accept' ? { kind: 'critique', verdict: 'reject', summary: 'New candidate rejected.', issues: [], unmetRequirementIds: ['req-1'] } : accept;
    const finish: GeneralImageProposal = { kind: 'finish', outcome: 'partial', summary: 'Finished.', unmet: [] };
    const oneOff: GeneralImageProposal = { kind: 'experiment', program: 'def edit(images, context): pass', explanation: 'One-off edit.', requirementIds: ['req-1'] };
    const proposals: GeneralImageProposal[] = verdict === 'accept' ? [create, previous, oneOff, later, finish] : [create, previous, finish, oneOff, later];
    const { controller, canvas } = fixture(proposals);
    vi.mocked(canvas.capture).mockResolvedValue({ binding: input.binding, asset: source, sourceKey: null });
    await controller.start(input);
    expect(controller.getSnapshot().methods?.[0]?.status).toBe(verdict === 'accept' ? 'tested-here' : 'failed-here');
    controller.stop(); await controller.continueAssignment(null);
    expect(controller.getSnapshot().methods?.[0]?.status).toBe(verdict === 'accept' ? 'tested-here' : 'failed-here');
    expect(controller.getSnapshot().candidates[0]?.id).toBe('candidate-1');
    expect(controller.getSnapshot().requirements.find(item => item.id === 'method-req-1')?.status).not.toBe('met');
  });

  it('does not revive host proof when selecting a candidate after Stop', async () => {
    const { controller } = fixture([create, accept]);
    await controller.start(input);
    expect(controller.getSnapshot().requirements.find(item => item.id === 'method-req-1')?.status).toBe('met');
    controller.stop();
    controller.selectCandidate('candidate-1');
    expect(controller.getSnapshot().requirements.find(item => item.id === 'method-req-1')?.status).toBe('open');
  });

  it('does not revive host proof when selecting a candidate after expiry', async () => {
    let clock = 1;
    const { controller } = fixture([create, accept], () => clock);
    await controller.start(input);
    expect(controller.getSnapshot().requirements.find(item => item.id === 'method-req-1')?.status).toBe('met');
    clock += GENERAL_IMAGE_LIMITS.taskTimeoutMs + 1;
    await controller.correct('Change the tone.');
    expect(controller.getSnapshot().phase).toBe('expired');
    controller.selectCandidate('candidate-1');
    expect(controller.getSnapshot().requirements.find(item => item.id === 'method-req-1')?.status).toBe('open');
  });

  it('retries a failed method with changed parameters and independently reviews the fresh result', async () => {
    const revisedDefinition: GeneralImageMethodDefinition = { ...definition, parameters: [{ name: 'amount', type: 'number', min: 0, max: 1, default: 0.2 }] };
    const firstInvocation = { parameters: [{ name: 'amount', value: 0.2 }], referenceBindings: [] };
    const secondInvocation = { parameters: [{ name: 'amount', value: 0.7 }], referenceBindings: [] };
    const first: GeneralImageProposal = { kind: 'method-create', definition: revisedDefinition, invocation: firstInvocation, parentDigest: null, requirementIds: ['req-1'] };
    const { controller, worker } = fixture([]);
    let turn = 0;
    vi.mocked(worker.propose).mockImplementation(async request => {
      turn += 1;
      if (turn === 1) return response(request, { kind: 'plan', requirements: ['Warm the photo'], methodRequirements: [{ kind: 'method-tested', visualRequirementIndexes: [0] }], summary: 'Plan.' });
      if (turn === 2) return response(request, first);
      if (turn === 3) return response(request, { kind: 'critique', verdict: 'revise', summary: 'Not warm enough.', issues: ['Increase warmth'], unmetRequirementIds: ['req-1'] });
      if (turn === 4 || turn === 5) { const method = request.methods![0]!; return response(request, { kind: 'method-use', methodId: method.methodId, contentDigest: method.contentDigest, invocation: turn === 4 ? firstInvocation : secondInvocation, requirementIds: ['req-1'] }); }
      return response(request, accept);
    });
    vi.mocked(worker.experiment).mockResolvedValueOnce({ kind: 'candidate', pixels, report: { summary: 'Too weak.', measurements: {} } }).mockResolvedValueOnce({ kind: 'candidate', pixels: { ...pixels, rgbaBase64: btoa(String.fromCharCode(80, 20, 30, 255)) }, report: { summary: 'Warmer.', measurements: {} } });
    await controller.start(input);
    expect(worker.experiment).toHaveBeenCalledTimes(2);
    expect(vi.mocked(worker.propose).mock.calls.filter(([request]) => request.role === 'critic')).toHaveLength(2);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', methods: [{ status: 'tested-here', trials: 2 }] });
    const method = controller.getSnapshot().methods![0]!;
    expect(await controller.exportMethod!(method.methodId, method.contentDigest)).not.toBeNull();
    expect(vi.mocked(worker.propose).mock.calls[4]![0].feedback).toContain('exact invocation has already failed');
  });

  it('refuses a third unqualified version trial before compute after its candidate cap', async () => {
    const parameterized: GeneralImageMethodDefinition = { ...definition, parameters: [{ name: 'amount', type: 'number', min: 0, max: 1, default: 0.2 }] };
    const invocations = [0.2, 0.5, 0.8].map(value => ({ parameters: [{ name: 'amount', value }], referenceBindings: [] }));
    const { controller, worker } = fixture([]);
    let planners = 0; let generated = 0;
    vi.mocked(worker.propose).mockImplementation(async request => {
      if (request.role === 'critic') return response(request, { kind: 'critique', verdict: 'revise', summary: 'Needs work.', issues: [], unmetRequirementIds: ['req-1'] });
      planners += 1;
      if (planners === 1) return response(request, { kind: 'plan', requirements: ['Warm the photo'], methodRequirements: [{ kind: 'method-tested', visualRequirementIndexes: [0] }], summary: 'Plan.' });
      if (planners === 2) return response(request, { kind: 'method-create', definition: parameterized, invocation: invocations[0]!, parentDigest: null, requirementIds: ['req-1'] });
      const method = request.methods![0]!;
      return response(request, { kind: 'method-use', methodId: method.methodId, contentDigest: method.contentDigest, invocation: invocations[planners - 2]!, requirementIds: ['req-1'] });
    });
    vi.mocked(worker.experiment).mockImplementation(async () => ({ kind: 'candidate', pixels: { ...pixels, rgbaBase64: btoa(String.fromCharCode(40 + generated++, 20, 30, 255)) }, report: { summary: 'Changed', measurements: {} } }));
    await controller.start(input);
    expect(worker.experiment).toHaveBeenCalledTimes(2);
    expect(vi.mocked(worker.propose).mock.calls.filter(([request]) => request.role === 'critic')).toHaveLength(2);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', methods: [{ status: 'unreviewed', trials: 3 }] });
  });

  it('requires fresh expert review when a correction changes the visual intent', async () => {
    const { controller, worker } = fixture([create, accept]);
    await controller.start(input);
    const method = controller.getSnapshot().methods![0]!;
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => response(request, generalImageTestReconciliation(request)))
      .mockImplementationOnce(async request => response(request, { kind: 'method-use', methodId: method.methodId, contentDigest: method.contentDigest, invocation, requirementIds: ['req-1'] }))
      .mockImplementationOnce(async request => response(request, accept));
    vi.mocked(worker.experiment).mockResolvedValueOnce({ kind: 'candidate', pixels: { ...pixels, rgbaBase64: btoa(String.fromCharCode(41, 20, 30, 255)) }, report: { summary: 'Changed', measurements: {} } });
    await controller.correct('Preserve the original shadows.');
    const critic = vi.mocked(worker.propose).mock.calls.at(-1)![0];
    expect(critic.routing).toEqual({ route: 'expert-critic', reason: 'method-qualification' });
    expect(critic.userDirections).toContain('Preserve the original shadows.');
    const qualification = controller.methodEvidence!(method.methodId, method.contentDigest)!.qualification!;
    expect(qualification.scopeDigest).toBe(await digestGeneralImageMethodQualificationScope({ goal: input.goal, visualRequirements: [{ id: 'req-1', text: 'Warm the photo' }], userDirections: ['Preserve the original shadows.'] }));
  });
  it('refuses automatic method compute when the remaining expert ceiling does not fit', async () => {
    const { controller, worker } = fixture([create]);
    await controller.start({ ...input, maxModelCostMicros: 101 });
    expect(worker.experiment).not.toHaveBeenCalled();
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', methods: [{ status: 'unreviewed' }] });
  });

  it('allows an explicitly paced manual review when automatic expert review cannot fit', async () => {
    const { controller, worker } = fixture([create]);
    let finishExperiment!: (result: { kind: 'candidate'; pixels: typeof pixels; report: { summary: string; measurements: Record<string, number> } }) => void;
    vi.mocked(worker.experiment).mockImplementation(() => new Promise(resolve => { finishExperiment = resolve; }));
    controller.setPace('each-candidate');
    const started = controller.start({ ...input, maxModelCostMicros: 101 });
    await vi.waitFor(() => expect(worker.experiment).toHaveBeenCalledTimes(1));
    controller.setPace('until-complete');
    finishExperiment({ kind: 'candidate', pixels, report: { summary: 'Changed', measurements: {} } });
    await vi.waitFor(() => expect(controller.getSnapshot()).toMatchObject({ phase: 'held', holdPoint: 'before-critic' }));
    expect(worker.experiment).toHaveBeenCalledTimes(1);
    expect(worker.propose).toHaveBeenCalledTimes(2);
    controller.stop();
    await started;
  });

  it('honors a pending explicit hold as a manual-review path before method compute', async () => {
    const { controller, worker } = fixture([]);
    let resolveMethod!: (value: ReturnType<typeof response>) => void;
    let calls = 0;
    vi.mocked(worker.propose).mockImplementation(request => {
      calls += 1;
      if (calls === 1) return Promise.resolve(response(request, { kind: 'plan', requirements: ['Warm the photo'], methodRequirements: [{ kind: 'method-tested', visualRequirementIndexes: [0] }], summary: 'Warm.' }));
      return new Promise(resolve => { resolveMethod = resolve; });
    });
    const started = controller.start({ ...input, maxModelCostMicros: 101 });
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(2));
    expect(controller.hold()).toBe(true);
    const request = vi.mocked(worker.propose).mock.calls[1]![0];
    resolveMethod(response(request, create));
    await vi.waitFor(() => expect(controller.getSnapshot()).toMatchObject({ phase: 'held', holdPoint: 'before-critic' }));
    expect(worker.experiment).toHaveBeenCalledTimes(1);
    controller.stop();
    await started;
  });

  it('accounts for malformed planner response repair before method compute', async () => {
    const { controller, worker } = fixture([]);
    let calls = 0;
    vi.mocked(worker.propose).mockImplementation(async request => {
      calls += 1;
      if (calls === 1) return response(request, { kind: 'plan', requirements: ['Warm the photo'], summary: 'Warm.' });
      if (calls === 2) throw new GeneralImageModelTurnError('invalid-json');
      return response(request, create);
    });
    await controller.start({ ...input, maxModelCostMicros: 201 });
    expect(worker.propose).toHaveBeenCalledTimes(3);
    expect(worker.experiment).not.toHaveBeenCalled();
    expect(controller.getSnapshot().phase).toBe('partial');
  });

  it('records an explicit human-approved method as a human qualification', async () => {
    const { controller, worker, canvas } = fixture([create]);
    vi.mocked(canvas.publish).mockResolvedValue({ status: 'published', historyEntryId: 'history', layerId: 'layer', form: 'replacement', binding: input.binding, sourceKey: null });
    await controller.start({ ...input, sharePreviews: false });
    expect(worker.propose).toHaveBeenCalledTimes(2);
    expect(await controller.keep('human')).toMatchObject({ status: 'published' });
    const method = controller.getSnapshot().methods![0]!;
    expect(controller.methodEvidence!(method.methodId, method.contentDigest)).toMatchObject({ basis: 'human', qualification: { basis: 'human', expertReceipt: null } });
  });
  it('does not turn human approval of a one-off edit into method proof', async () => {
    const plan: GeneralImageProposal = { kind: 'plan', requirements: ['Warm the photo'], methodRequirements: [{ kind: 'method-tested', visualRequirementIndexes: [0] }], summary: 'Warm and test.' };
    const experiment: GeneralImageProposal = { kind: 'experiment', program: 'def edit(images, context): pass', explanation: 'Warm.', requirementIds: ['req-1'] };
    const { controller, canvas } = fixture([plan, experiment]);
    vi.mocked(canvas.publish).mockResolvedValue({ status: 'published', historyEntryId: 'history', layerId: 'layer', form: 'replacement', binding: input.binding, sourceKey: null });
    await controller.start({ ...input, requireInitialPlan: true, sharePreviews: false });
    expect(controller.getSnapshot().requirements.find(item => item.id === 'method-req-1')?.status).toBe('open');
    expect(await controller.keep('human')).toMatchObject({ status: 'published' });
    expect(controller.getSnapshot().requirements.find(item => item.id === 'method-req-1')?.status).toBe('open');
  });

  it('requires a separately verified different source for reuse proof', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    try {
      await saveProject({ id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [] });
      const first = fixture([create, accept]); await first.controller.start(input);
      const created = first.controller.getSnapshot().methods![0]!;
      const version = (await first.controller.exportMethod!(created.methodId, created.contentDigest))!;
      const evidence = first.controller.methodEvidence!(created.methodId, created.contentDigest)!;
      const initial = await listProjectMethods('project'); if (initial.status !== 'ready') throw new Error('Missing project');
      expect(await saveProjectMethod('project', initial.fence, version, () => true, evidence)).toEqual({ status: 'saved' });
      const library = await listProjectMethods('project'); if (library.status !== 'ready') throw new Error('Missing method');
      const plan: GeneralImageProposal = { kind: 'plan', requirements: ['Warm the photo'], methodRequirements: [{ kind: 'method-reused', visualRequirementIndexes: [0] }], summary: 'Reuse the method.' };
      const use: GeneralImageProposal = { kind: 'method-use', methodId: version.methodId, contentDigest: version.contentDigest, invocation, requirementIds: ['req-1'] };
      const same = fixture([plan, use, accept]);
      await same.controller.start({ ...input, selectedMethods: [version], selectedMethodEvidence: library.selectedEvidence, requireInitialPlan: true });
      expect(same.controller.getSnapshot().requirements.find(item => item.id === 'method-req-1')?.status).toBe('open');
      expect(vi.mocked(same.worker.propose).mock.calls.at(-1)![0].routing.route).toBe('critic');
      const different = fixture([plan, use, accept]);
      const otherSource = { ...source, rgbaBase64: btoa(String.fromCharCode(11, 20, 30, 255)) };
      vi.mocked(different.worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: { ...pixels, rgbaBase64: btoa(String.fromCharCode(41, 20, 30, 255)) }, report: { summary: 'Changed', measurements: {} } });
      await different.controller.start({ ...input, assets: [otherSource], selectedMethods: [version], selectedMethodEvidence: library.selectedEvidence, requireInitialPlan: true });
      expect(different.controller.getSnapshot().requirements.find(item => item.id === 'method-req-1')).toMatchObject({ status: 'met', basis: 'host' });
      expect(vi.mocked(different.worker.propose).mock.calls.at(-1)![0].routing.route).toBe('critic');
      const reusedEvidence = different.controller.methodEvidence!(version.methodId, version.contentDigest)!;
      expect(reusedEvidence.qualification).toBe(library.selectedEvidence[0]!.qualification);
      expect(reusedEvidence.sourceDigest).not.toBe(reusedEvidence.qualification!.sourceDigest);
      const changedScope = fixture([plan, use, accept]);
      vi.mocked(changedScope.worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: { ...pixels, rgbaBase64: btoa(String.fromCharCode(42, 20, 30, 255)) }, report: { summary: 'Changed', measurements: {} } });
      await changedScope.controller.start({ ...input, goal: 'Warm this with a softer look', assets: [otherSource], selectedMethods: [version], selectedMethodEvidence: library.selectedEvidence, requireInitialPlan: true });
      expect(vi.mocked(changedScope.worker.propose).mock.calls.at(-1)![0].routing).toEqual({ route: 'expert-critic', reason: 'method-qualification' });
      const forged = fixture([plan]);
      await forged.controller.start({ ...input, selectedMethods: [version], selectedMethodEvidence: library.selectedEvidence.map(item => ({ ...item })) });
      expect(forged.controller.getSnapshot().phase).toBe('failed');
    } finally { vi.unstubAllGlobals(); }
  });
  it('rejects a critic claiming host-only proof', async () => {
    const bad: GeneralImageProposal = { kind: 'critique', verdict: 'accept', summary: 'Looks good.', issues: [], metRequirementIds: ['method-req-1'] };
    const { controller } = fixture([create, bad]);
    await controller.start(input);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'failed' });
    const method = controller.getSnapshot().methods![0]!;
    expect(await controller.exportMethod!(method.methodId, method.contentDigest)).toBeNull();
  });
  it('forces a typed plan after an unplanned method proposal before executing it', async () => {
    const plan: GeneralImageProposal = { kind: 'plan', requirements: ['Warm the photo'], methodRequirements: [{ kind: 'method-tested', visualRequirementIndexes: [0] }], summary: 'Plan.' };
    const { controller, worker } = fixture([ { kind: 'inspect', views: [{ assetId: 'source', rect: { x: 0, y: 0, width: 1, height: 1 } }] }, create, plan, create, accept ]);
    await controller.start(input);
    expect(worker.experiment).toHaveBeenCalledTimes(1);
    expect(vi.mocked(worker.propose).mock.calls[2]![0].planRequired).toBe(true);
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
    expect(vi.mocked(worker.propose).mock.calls.map(call => call[0].routing.route)).toEqual(['routine', 'repair', 'expert-critic', 'repair']);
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

  it('shares the global model-call ceiling across method versions and malformed expert corrections', async () => {
    const plan: GeneralImageProposal = { kind: 'plan', requirements: ['Warm the photo'], methodRequirements: [{ kind: 'method-tested', visualRequirementIndexes: [0] }], summary: 'Warm.' };
    const creates: GeneralImageProposal[] = Array.from({ length: 8 }, (_, index) => index).map(index => ({ kind: 'method-create', definition: { ...definition, name: `Version ${index}` }, invocation, parentDigest: null, requirementIds: ['req-1'] }));
    const { controller, worker } = fixture([]);
    let planners = 0, critics = 0, candidates = 0;
    vi.mocked(worker.propose).mockImplementation(async request => {
      if (request.role === 'planner') {
        const proposal=planners++ === 0 ? plan : creates[planners - 2];
        if (!proposal) throw new Error('The bounded method-version sequence was exhausted.');
        return response(request,proposal);
      }
      critics += 1;
      if (critics % 2 === 1) throw new GeneralImageModelTurnError('invalid-json');
      return response(request, { kind: 'critique', verdict: 'reject', summary: 'Needs work.', issues: [] });
    });
    vi.mocked(worker.experiment).mockImplementation(async () => ({ kind: 'candidate', pixels: { ...pixels, rgbaBase64: btoa(String.fromCharCode(40 + candidates++, 20, 30, 255)) }, report: { summary: 'Changed', measurements: {} } }));
    await controller.start(input);
    expect(critics).toBe(15);
    expect(planners).toBe(9);
    expect(worker.experiment).toHaveBeenCalledTimes(8);
    expect(controller.getSnapshot().modelCalls).toBe(24);
    expect(vi.mocked(worker.propose).mock.calls.filter(call => call[0].role === 'critic').every(call => call[0].routing.route === 'expert-critic')).toBe(true);
    expect(controller.getSnapshot().phase).toBe('partial');
    expect(controller.getSnapshot().methods?.at(-1)?.status).toBe('unreviewed');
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
    expect(worker.propose).toHaveBeenCalledTimes(2);
  });

  it('escalates ambiguous review once, while retaining a negative verdict as repair evidence', async () => {
    const uncertain: GeneralImageProposal = { kind: 'critique', verdict: 'uncertain', uncertainReason: 'ambiguous-result', summary: 'Unclear', issues: [] };
    const { controller, worker } = fixture([create, uncertain, uncertain]);
    await controller.start(input);
    expect(vi.mocked(worker.propose).mock.calls.map(call => call[0].routing.route)).toEqual(['routine', 'repair', 'expert-critic']);
    // Best-effort delivery (default on): an uncertain stop with no accepted or minor-only result ends 'partial' and hands over the
    // checked candidate; the method itself stays unreviewed.
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', terminalReason: 'uncertain-stopped', delivery: { basis: 'best-effort' }, methods: [{ status: 'unreviewed' }] });
    const view = controller.getSnapshot().methods![0]!;
    expect(await controller.exportMethod!(view.methodId, view.contentDigest)).toBeNull();
  });
});
