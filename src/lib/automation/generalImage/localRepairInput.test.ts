import { GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA } from './currentRegionInputTypes';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY as policy } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL } from './types';
import { encodeGeneralImagePixels } from './pixels';
import { createGeneralImageWorkerClient } from './client';
import { createGeneralImageRepairInputClient } from './repairInputClient';
import { generalImageWorkerFeatureReadiness } from './featureCapabilities';
import { parseGeneralImageExperimentRequest, parseGeneralImageModelRequest, parseGeneralImageProposal, parseGeneralImageWorkerStatus } from './protocol';
import { GeneralImageWorkerUpdateRequiredError } from './errors';
import { parseGeneralImageLocalRepairActivation, parseGeneralImageLocalRepairActivationRequest, parseGeneralImageLocalRepairInput, parseGeneralImageLocalRepairInputCapability, parseGeneralImageLocalRepairInputPlanningContext } from './localRepairInputProtocol';
import { GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA as version, GENERAL_IMAGE_LOCAL_REPAIR_INPUT_PURPOSE as purpose, type GeneralImageLocalRepairActivationRequest } from './localRepairInputTypes';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA } from './repairInputTypes';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA } from './qualityEvidenceTypes';
import { GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA } from './continuationReviewTypes';

const hash = 'a'.repeat(64);
const pixels = encodeGeneralImagePixels(1, 1, new Uint8Array([20, 30, 40, 255]))!;
const source = { ...pixels, id: 'source', role: 'source' as const, name: 'Original' };
const input = { purpose, activationId: 'activation', selectionRevision: 2, scopeDigest: hash, pixels, footprint: { kind: 'task-permission' as const }, parent: { kind: 'original' as const } };
const request: GeneralImageLocalRepairActivationRequest = { version: GENERAL_IMAGE_PROTOCOL, purpose, taskId: 'task', intentEpoch: 0, sourceSha256: hash, protectionMaskSha256: null, serviceContextDigest: hash, width: 1, height: 1, goal: 'Repair the contact', userDirections: [], requirements: [{ id: 'req-1', text: 'Preserve the chair' }], outputId: 'proposal', reviseReviewId: 'review', reviewSequence: 1, selectionRevision: 2, scopeDigest: hash, effectiveMaskSha256: null };
const activation = { ...request, activationId: 'activation', candidatePixelDigest: hash, candidatePngDigest: hash, expiresAt: 1000 };
const context = { version, sourceAssetId: 'REPAIR', parentAssetId: 'source', verdict: 'revise', summary: 'Improve contact', issues: ['Floating feet'] };
const legacy = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: policy.routine.model, providerReady: true, modelRouting: policy, imageService: null };
const capability = { version, ready: true };
const experiment = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, program: 'def edit(images, context): return images', assets: [source], localRepairInput: input };
const model = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, role: 'planner', routingPolicyId: policy.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 5000000, planAllowed: true, goal: request.goal, assets: [{ id: 'source', name: 'Photo', role: 'source', width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Repair', status: 'open' }], step: 1, localRepairInput: context };
afterEach(() => vi.unstubAllGlobals());

describe('purpose-bound reviewed local repair input', () => {
  it('reuses exact repair scope and rejects cross-purpose, missing, hostile and extended activations', () => {
    expect(parseGeneralImageLocalRepairActivationRequest(request)).toEqual(request);
    expect(parseGeneralImageLocalRepairActivation(activation)).toEqual(activation);
    for (const invalid of [{ ...request, purpose: 'reviewed-repair' }, { ...request, serviceContextDigest: null }, { ...request, parentOutputId: 'forged' }, { ...request, effectiveMaskSha256: undefined }, Object.defineProperty({ ...request }, 'goal', { get() { throw Error('getter'); }, enumerable: true })]) expect(parseGeneralImageLocalRepairActivationRequest(invalid)).toBeNull();
  });
  it('admits only the exact original or registered-parent pair and retains inherited footprint', () => {
    expect(parseGeneralImageLocalRepairInput(input)).toEqual(input);
    const registered = { ...input, parent: { kind: 'registered-parent', outputId: 'parent', pixels }, footprint: { kind: 'retained-mask', pixels } };
    expect(parseGeneralImageLocalRepairInput(registered)).toEqual(registered);
    for (const parent of [{ kind: 'original', pixels }, { kind: 'original', outputId: 'source' }, { kind: 'registered-parent', pixels }, { kind: 'registered-parent', outputId: 'parent', pixels: { ...pixels, width: 2 } }, { kind: 'history', outputId: 'parent', pixels }]) expect(parseGeneralImageLocalRepairInput({ ...input, parent })).toBeNull();
    for (const change of [{ purpose: 'reviewed-repair' }, { footprint: undefined }, { footprint: { kind: 'box', x: 0, y: 0, width: 1, height: 1 } }, { targetRegionId: 'expanded' }]) expect(parseGeneralImageLocalRepairInput({ ...input, ...change })).toBeNull();
  });
  it('extends only ordinary experiments without smuggling extra assets, methods or region authority', () => {
    expect(parseGeneralImageExperimentRequest(experiment)?.localRepairInput).toEqual(input);
    const normal = { ...experiment }; delete (normal as Partial<typeof experiment>).localRepairInput;
    expect(parseGeneralImageExperimentRequest(normal)).not.toHaveProperty('localRepairInput');
    for (const change of [{ targetRegionId: 'override' }, { method: {} }, { collectionBinding: {} }, { assets: [source, { ...source, role: 'reference', id: 'older' }] }, { assets: [source, { ...source, role: 'mask', id: 'REPAIR_PARENT' }] }]) expect(parseGeneralImageExperimentRequest({ ...experiment, ...change })).toBeNull();
    const proposal = { kind: 'experiment', input: 'repair-integration', program: 'x', explanation: 'Integrate contact' };
    expect(parseGeneralImageProposal(proposal)).toMatchObject(proposal);
    for (const change of [{ input: 'previous' }, { targetRegionId: 'new' }, { parentOutputId: 'selected' }, { localRepairInput: input }]) expect(parseGeneralImageProposal({ ...proposal, ...change })).toBeNull();
  });
  it('counts every proposal, parent and footprint image under the unchanged aggregate pixel limit', () => {
    const large = encodeGeneralImagePixels(2048, 1024, new Uint8Array(2048 * 1024 * 4))!;
    const largeSource = { ...source, ...large };
    const largeInput = { ...input, pixels: large, parent: { kind: 'registered-parent', outputId: 'parent', pixels: large }, footprint: { kind: 'retained-mask', pixels: large } };
    expect(parseGeneralImageExperimentRequest({ ...experiment, assets: [largeSource], localRepairInput: largeInput })).not.toBeNull();
    expect(parseGeneralImageExperimentRequest({ ...experiment, assets: [largeSource, { ...largeSource, id: 'mask', role: 'mask' }], localRepairInput: largeInput })).toBeNull();
  });
  it('exposes no ancestry identifiers and permits planning with no further image-service allowance', () => {
    expect(parseGeneralImageLocalRepairInputPlanningContext(context)).toEqual(context);
    expect(parseGeneralImageLocalRepairInputPlanningContext({ ...context, parentAssetId: 'REPAIR_PARENT' })).not.toBeNull();
    for (const change of [{ parentAssetId: 'output-1' }, { activationId: 'private' }, { sourceAssetId: 'candidate-1' }]) expect(parseGeneralImageLocalRepairInputPlanningContext({ ...context, ...change })).toBeNull();

    expect(parseGeneralImageModelRequest(model)?.localRepairInput).toEqual(context);
    for (const change of [{ shareEvidence: false }, { role: 'critic' }, { loadedMethod: {} }, { methodLearning: {} }, { cohortBinding: {} }, { collectionBinding: {} }, { planRequired: true }, { assets: [...model.assets, { ...model.assets[0], id: 'reference', role: 'reference' }] }, { requirements: [...model.requirements, { id: 'proof', text: 'Reuse method', status: 'open', proof: { kind: 'method-reused', visualRequirementIds: ['req-1'] } }] }]) expect(parseGeneralImageModelRequest({ ...model, ...change })).toBeNull();
  });
  it('retains inert method catalogs and empty or selected learning beside ordinary local planning', () => {
    const method = { methodId: 'saved', version: 1, contentDigest: hash, name: 'Saved correction', purpose: 'Correct edges', appliesWhen: 'Visible edge', excludes: '', parameters: [], referenceSlots: [], artifactKind: 'python' };
    const observation = { methodId: method.methodId, contentDigest: hash, outcome: 'failed-here', reason: 'critic-rejected', conditions: { artifactKind: 'python', referenceCount: 0, targetMode: 'whole-image', protectedArea: true }, reviewBasis: 'expert' };
    for (const methodLearning of [[], [observation]]) {
      const advisory = { ...model, methods: [method], methodLearning };
      const parsed = parseGeneralImageModelRequest(advisory);
      expect(parsed?.localRepairInput).toEqual(context);
      expect(parsed?.methods).toEqual([method]);
      expect(parsed?.methodLearning).toEqual(methodLearning);
      const { localRepairInput: _local, ...ordinary } = advisory;
      expect(parseGeneralImageModelRequest(ordinary)?.methodLearning).toEqual(methodLearning);
      expect(parseGeneralImageModelRequest({ ...advisory, loadedMethod: {} })).toBeNull();
      expect(parseGeneralImageModelRequest({ ...advisory, planRequired: true })).toBeNull();
      expect(parseGeneralImageModelRequest({ ...advisory, methodLearning: [{ ...observation, methodId: 'unselected' }] })).toBeNull();
    }
  });
  it('requires the explicit capability and local/provider readiness independently of a fresh image recipient', () => {
    expect(parseGeneralImageLocalRepairInputCapability(capability)).toEqual(capability);
    expect(parseGeneralImageWorkerStatus({ ...legacy, localRepairInput: capability })?.localRepairInput).toEqual(capability);
    expect(generalImageWorkerFeatureReadiness(legacy, 'local-repair-input').status).toBe('update-required');
    expect(generalImageWorkerFeatureReadiness({ ...legacy, localRepairInput: capability }, 'local-repair-input').status).toBe('ready');
    for (const change of [{ localRepairInput: { ...capability, ready: false } }, { runtime: 'unavailable' as const }, { providerReady: false }]) expect(generalImageWorkerFeatureReadiness({ ...legacy, localRepairInput: capability, ...change }, 'local-repair-input').status).toBe('unavailable');
    expect(parseGeneralImageWorkerStatus({ ...legacy, localRepairInput: { ...capability, parent: 'anything' } })).toBeNull();
  });
  it('authenticates the distinct activation endpoint and rejects substitution or Stop without retries', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const fetcher = vi.fn(async () => new Response(JSON.stringify(activation))); vi.stubGlobal('fetch', fetcher);
    const worker = createGeneralImageWorkerClient(`http://127.0.0.1:48732#${hash}`);
    expect(await worker.activateLocalRepairInput!(request, new AbortController().signal)).toEqual(activation);
    const [url, options] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:48732/v1/repair-input/local-activate'); expect(JSON.parse(options.body as string)).toEqual(request); expect(options.headers).toMatchObject({ Authorization: `Bearer ${hash}` });
    for (const change of [{ purpose: 'reviewed-repair' }, { selectionRevision: 1 }, { requirements: [] }, { effectiveMaskSha256: hash }]) {
      const send = vi.fn(async () => ({ ...activation, ...change }));
      await expect(createGeneralImageRepairInputClient(send).activateLocalRepairInput(request, new AbortController().signal)).rejects.toThrow(); expect(send).toHaveBeenCalledOnce();
    }
    const stop = new AbortController(); const raced = vi.fn(async () => { stop.abort(); return activation; });
    await expect(createGeneralImageRepairInputClient(raced).activateLocalRepairInput(request, stop.signal)).rejects.toMatchObject({ name: 'AbortError' });
    await expect(createGeneralImageRepairInputClient(raced).activateLocalRepairInput(request, stop.signal)).rejects.toMatchObject({ name: 'AbortError' }); expect(raced).toHaveBeenCalledOnce();
  });
  it('negotiates one exact new status query without fallback for known unavailable or malformed capability', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    for (const ready of [true, false]) {
      const status = { ...legacy, localRepairInput: { ...capability, ready } };
      const fetcher = vi.fn(async () => new Response(JSON.stringify(status))); vi.stubGlobal('fetch', fetcher);
      expect(await createGeneralImageWorkerClient(`http://127.0.0.1:48732#${hash}`).status(new AbortController().signal)).toEqual(status); expect(fetcher).toHaveBeenCalledOnce();
      expect((fetcher.mock.calls[0] as unknown as [string])[0]).toBe(`http://127.0.0.1:48732/v1/status?features=${GENERAL_IMAGE_REPAIR_INPUT_SCHEMA},${GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA},${GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA},${version},${GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA}`);
    }
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ ...legacy, localRepairInput: { ...capability, version: 'unknown' } }))); vi.stubGlobal('fetch', fetcher);
    await expect(createGeneralImageWorkerClient(`http://127.0.0.1:48732#${hash}`).status(new AbortController().signal)).rejects.toBeInstanceOf(GeneralImageWorkerUpdateRequiredError); expect(fetcher).toHaveBeenCalledOnce();
  });
});
