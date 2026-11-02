import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY as policy } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL } from './types';
import { encodeGeneralImagePixels } from './pixels';
import { createGeneralImageWorkerClient } from './client';
import { generalImageWorkerFeatureReadiness } from './featureCapabilities';
import { GeneralImageWorkerUpdateRequiredError } from './errors';
import { parseGeneralImageExperimentRequest, parseGeneralImageModelRequest, parseGeneralImageProposal, parseGeneralImageRegionRequest, parseGeneralImageWorkerStatus } from './protocol';
import { parseGeneralImageCurrentRegionInput, parseGeneralImageCurrentRegionInputCapability } from './currentRegionInputProtocol';
import { GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA as version, GENERAL_IMAGE_CURRENT_REGION_INPUT_PURPOSE as purpose } from './currentRegionInputTypes';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA } from './repairInputTypes';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA } from './qualityEvidenceTypes';
import { GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA } from './continuationReviewTypes';
import { GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA } from './localRepairInputTypes';

const hash = 'a'.repeat(64);
const pixels = encodeGeneralImagePixels(1, 1, new Uint8Array([1, 2, 3, 255]))!;
const source = { ...pixels, id: 'source', name: 'Original', role: 'source' as const };
const input = { purpose, outputId: 'output', acceptedReviewId: 'review', selectionRevision: 2, scopeDigest: hash, pixels };
const capability = { version, ready: true };
const segment = { kind: 'segment', sourceAssetId: 'CURRENT', modelId: 'sam', prompt: { kind: 'text', text: 'planter', exemplarBox: null } };
const region = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, assets: [source], operation: segment, currentRegionInput: input };
const experiment = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, assets: [source], program: 'def edit(images, context): return images', targetRegionId: 'planter', currentRegionInput: input };
const legacy = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: policy.routine.model, providerReady: true, modelRouting: policy, imageService: null };
const model = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, role: 'planner', routingPolicyId: policy.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 5000000, planAllowed: true, goal: 'Recolor the new planter', assets: [{ id: 'source', name: 'Photo', role: 'source', width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Repair', status: 'open' }], step: 1, currentRegionInput: capability };
afterEach(() => vi.unstubAllGlobals());

describe('accepted CURRENT region input contracts', () => {
  it('requires closed host-selected acceptance, selection and exact pixels without model handles', () => {
    expect(parseGeneralImageCurrentRegionInput(input)).toEqual(input);
    for (const change of [{ purpose: 'reviewed-repair' }, { acceptedReviewId: undefined }, { outputId: '../arbitrary' }, { selectionRevision: -1 }, { selectionRevision: 1.5 }, { scopeDigest: 'asserted' }, { pixels: { ...pixels, width: 2 } }, { activationId: 'extra' }, { protectionMask: pixels }]) expect(parseGeneralImageCurrentRegionInput({ ...input, ...change })).toBeNull();
    const hostile = Object.defineProperty({ ...input }, 'pixels', { enumerable: true, get() { throw Error('getter'); } });
    expect(parseGeneralImageCurrentRegionInput(hostile)).toBeNull();
    const parsed = parseGeneralImageCurrentRegionInput(input)!;
    expect(Object.isFrozen(parsed)).toBe(true); expect(Object.isFrozen(parsed.pixels)).toBe(true);
  });
  it('preserves ORIGINAL request defaults and requires CURRENT segment binding without changing refine/derive grammar', () => {
    expect(parseGeneralImageRegionRequest(region)?.currentRegionInput).toEqual(input);
    const { currentRegionInput: _current, ...unbound } = region;
    expect(parseGeneralImageRegionRequest(unbound)).toBeNull();
    const original = { ...unbound, operation: { ...segment, sourceAssetId: 'source' } };
    expect(parseGeneralImageRegionRequest(original)).toEqual(original);
    expect(parseGeneralImageRegionRequest({ ...original, currentRegionInput: input })).toBeNull();
    for (const operation of [{ kind: 'refine', regionId: 'planter', prompt: { kind: 'geometric', foreground: [[0.5, 0.5]], background: [], box: null } }, { kind: 'derive', operation: 'invert', regionIds: ['planter'] }]) expect(parseGeneralImageRegionRequest({ ...region, operation })).toMatchObject({ operation, currentRegionInput: input });
    expect(parseGeneralImageRegionRequest({ ...region, assets: [source, { ...source, role: 'reference', id: 'reference' }] })).toBeNull();
    expect(parseGeneralImageRegionRequest({ ...region, assets: [source, { ...source, role: 'mask', id: 'CURRENT' }] })).toBeNull();
    expect(parseGeneralImageRegionRequest({ ...region, currentRegionInput: { ...input, pixels: { ...pixels, width: 2 } } })).toBeNull();
  });
  it('requires a regional CURRENT experiment and rejects mixed consumers or asserted ancestry', () => {
    expect(parseGeneralImageExperimentRequest(experiment)?.currentRegionInput).toEqual(input);
    for (const change of [{ targetRegionId: undefined }, { targetRegionId: null }, { method: {} }, { collectionBinding: {} }, { localRepairInput: {} }, { assets: [source, { ...source, id: 'previous', role: 'reference' }] }]) expect(parseGeneralImageExperimentRequest({ ...experiment, ...change })).toBeNull();
    const proposal = { kind: 'experiment', input: 'CURRENT', targetRegionId: 'planter', program: 'x', explanation: 'Recolor this region' };
    expect(parseGeneralImageProposal(proposal)).toMatchObject(proposal);
    for (const change of [{ targetRegionId: undefined }, { targetRegionId: null }, { input: 'REPAIR' }, { currentRegionInput: input }, { outputId: 'output' }]) expect(parseGeneralImageProposal({ ...proposal, ...change })).toBeNull();
    expect(parseGeneralImageProposal({ kind: 'image-edit', prompt: 'x', sourceAssetId: 'CURRENT', maskAssetId: null, explanation: 'Edit', targetRegionId: 'planter' })).toBeNull();
  });
  it('counts the working raster beside immutable source and protection under the unchanged input bound', () => {
    const large = encodeGeneralImagePixels(3072, 1024, new Uint8Array(3072 * 1024 * 4))!;
    const assets = [{ ...source, ...large }]; const currentRegionInput = { ...input, pixels: large };
    expect(parseGeneralImageRegionRequest({ ...region, assets, currentRegionInput })).not.toBeNull();
    expect(parseGeneralImageExperimentRequest({ ...experiment, assets, currentRegionInput })).not.toBeNull();
    const protectedAssets = [...assets, { ...assets[0]!, id: 'mask', role: 'mask' as const }];
    expect(parseGeneralImageRegionRequest({ ...region, assets: protectedAssets, currentRegionInput })).toBeNull();
    expect(parseGeneralImageExperimentRequest({ ...experiment, assets: protectedAssets, currentRegionInput })).toBeNull();
  });
  it('admits only planner capability context, preserving inert method learning and refusing active incompatible modes', () => {
    expect(parseGeneralImageModelRequest(model)?.currentRegionInput).toEqual(capability);
    expect(parseGeneralImageModelRequest({ ...model, methods: [], methodLearning: [] })?.methodLearning).toEqual([]);
    expect(parseGeneralImageModelRequest({ ...model, currentRegionInput: { ...capability, ready: false } })?.currentRegionInput?.ready).toBe(false);
    for (const change of [{ role: 'critic' }, { shareEvidence: false }, { loadedMethod: {} }, { planRequired: true }, { collectionBinding: {} }, { cohortBinding: {} }, { assets: [...model.assets, { ...model.assets[0]!, id: 'reference', role: 'reference' }] }, { requirements: [...model.requirements, { id: 'proof', text: 'Reuse method', status: 'open', proof: { kind: 'method-reused', visualRequirementIds: ['req-1'] } }] }, { currentRegionInput: { ...capability, outputId: 'private' } }]) expect(parseGeneralImageModelRequest({ ...model, ...change })).toBeNull();
  });
  it('requires explicit capability and ready runtime/provider independently of another image call', () => {
    expect(parseGeneralImageCurrentRegionInputCapability(capability)).toEqual(capability);
    expect(parseGeneralImageWorkerStatus({ ...legacy, currentRegionInput: capability })?.currentRegionInput).toEqual(capability);
    expect(generalImageWorkerFeatureReadiness(legacy, 'current-region-input').status).toBe('update-required');
    expect(generalImageWorkerFeatureReadiness({ ...legacy, currentRegionInput: capability }, 'current-region-input').status).toBe('ready');
    for (const change of [{ providerReady: false }, { runtime: 'unavailable' as const }, { currentRegionInput: { ...capability, ready: false } }]) expect(generalImageWorkerFeatureReadiness({ ...legacy, currentRegionInput: capability, ...change }, 'current-region-input').status).toBe('unavailable');
    for (const change of [{ ready: 'yes' }, { version: 'unknown' }, { local: true }]) expect(parseGeneralImageWorkerStatus({ ...legacy, currentRegionInput: { ...capability, ...change } })).toBeNull();
  });
  it('authenticates one exact opt-in GET and never falls back from advertised unavailability or malformed capability', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const client = () => createGeneralImageWorkerClient(`http://127.0.0.1:48732#${hash}`);
    for (const ready of [true, false]) {
      const status = { ...legacy, currentRegionInput: { ...capability, ready } };
      const fetcher = vi.fn(async () => new Response(JSON.stringify(status))); vi.stubGlobal('fetch', fetcher);
      expect(await client().status(new AbortController().signal)).toEqual(status); expect(fetcher).toHaveBeenCalledOnce();
      const [url, options] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe(`http://127.0.0.1:48732/v1/status?features=${GENERAL_IMAGE_REPAIR_INPUT_SCHEMA},${GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA},${GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA},${GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA},${version}`); expect(options.body).toBeNull(); expect(options.headers).toEqual({ Authorization: `Bearer ${hash}` });
    }
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ ...legacy, currentRegionInput: { ...capability, version: 'unknown' } }))); vi.stubGlobal('fetch', fetcher);
    await expect(client().status(new AbortController().signal)).rejects.toBeInstanceOf(GeneralImageWorkerUpdateRequiredError); expect(fetcher).toHaveBeenCalledOnce();
  });
  it('retains the previous exact four-feature probe without inferring or merging CURRENT support', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const four = `http://127.0.0.1:48732/v1/status?features=${GENERAL_IMAGE_REPAIR_INPUT_SCHEMA},${GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA},${GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA},${GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA}`;
    const oldStatus = { ...legacy, localRepairInput: { version: GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA, ready: false } };
    const fetcher = vi.fn(async (url: string) => new Response(JSON.stringify(url === four ? oldStatus : legacy))); vi.stubGlobal('fetch', fetcher);
    const status = await createGeneralImageWorkerClient(`http://127.0.0.1:48732#${hash}`).status(new AbortController().signal);
    expect(status).toEqual(oldStatus); expect(status).not.toHaveProperty('currentRegionInput');
    expect(fetcher).toHaveBeenCalledTimes(2); expect(fetcher.mock.calls[1]![0]).toBe(four);
  });
  it('refuses malformed CURRENT payloads before transport rather than downgrading to original execution', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
    const worker = createGeneralImageWorkerClient(`http://127.0.0.1:48732#${hash}`);
    await expect(worker.region!({ ...region, currentRegionInput: { ...input, purpose: 'forged' } } as never, new AbortController().signal)).rejects.toThrow();
    await expect(worker.experiment({ ...experiment, targetRegionId: undefined }, new AbortController().signal)).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
});
