import { PROJECT_METHOD_AUTHORING, type ProjectMethodAuthoringRequest } from './methodAuthoringProtocol';
import { decodeImagePacket, ImagePacketCache, IMAGE_PACKET_HEADER, IMAGE_PACKET_TYPE, IMAGE_PACKET_VERSION } from './binaryTransport';
import { GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA } from './currentRegionInputTypes';
import { GENERAL_IMAGE_DIAGNOSTIC_RASTER_SCHEMA } from './diagnosticRasterTypes';
import { GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_SCHEMA } from './diagnosticCandidateTypes';
import { GENERAL_IMAGE_ORIGINAL_REFERENCE_LIMITS, GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA } from './originalReferenceTypes';
import { GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA } from './imageVariantTypes';
import { GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA } from './localRepairInputTypes';
import { GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA } from './continuationReviewTypes';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA } from './qualityEvidenceTypes';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA } from './repairInputTypes';
import { GENERAL_IMAGE_LOCAL_CRITIC_FEATURE } from './localCriticTypes';
import { GENERAL_IMAGE_GLASS_RELIGHT_FEATURE, GENERAL_IMAGE_GLASS_RELIGHT_HEADER } from './glassContentsIntent';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_UNSENDABLE_REQUEST_MESSAGE, createGeneralImageWorkerClient, createProjectMethodAuthoringClient, parseGeneralImagePairing } from './client';
import { GENERAL_IMAGE_MODEL_REFUSAL_CAUSES, GeneralImageModelTurnError, GeneralImageWorkerUpdateRequiredError } from './errors';
import { candidateFixtureOutcomes, candidateFixtureResult, candidateFixtureService } from '@/test/generalImageCandidateFixture';
import { encodeGeneralImagePixels, renderGeneralImagePreviewFromBytes } from './pixels';
import { GENERAL_IMAGE_MAX_PARTIAL_PREVIEWS, GENERAL_IMAGE_MAX_WIRE_BYTES } from './protocol';
import { GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, GENERAL_IMAGE_PRESERVATION_REVIEW_FEATURE, GENERAL_IMAGE_PRESERVATION_REVIEW_HEADER, GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from './types';
const policy = { policyId: 'a'.repeat(64), plannerProvider: 'gemini' as const, plannerAdapterRevision: 'gemini-generate-content-v1' as const, routine: { model: 'configured', maxCostMicrosPerCall: 21000 }, repair: { model: 'repair', maxCostMicrosPerCall: 210000 }, critic: { model: 'critic', maxCostMicrosPerCall: 21000 }, 'expert-critic': { model: 'expert', maxCostMicrosPerCall: 210000 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64000, maxOutputTokens: 8192 };
const token = 'a'.repeat(64);
const uri = `http://127.0.0.1:48732#${token}`;
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
describe('paired image worker transport', () => {
  it('requires an update from the previous V12 peer', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ version: 'general-image-v12' }))));
    await expect(createGeneralImageWorkerClient(uri).status(new AbortController().signal)).rejects.toBeInstanceOf(GeneralImageWorkerUpdateRequiredError);
  });
  it('admits only the fixed numeric loopback origin and fragment token', () => {
    expect(parseGeneralImagePairing(uri)?.token).toBe(token);
    for (const bad of [`https://remote.example/#${token}`, `http://localhost:48732#${token}`, `http://127.0.0.1:48732/path#${token}`, `http://user@127.0.0.1:48732#${token}`, `http://127.0.0.1:48732?token=${token}`]) expect(parseGeneralImagePairing(bad)).toBeNull();
  });
  it('does no request at construction and authenticates metadata-only status with the older-variants fallback', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const imageService = { provider: 'gemini', model: 'configured-image', executionRevision: 'fixture-v1', maxCostMicrosPerCall: 10 };
    const base = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'unavailable', provider: 'gemini', model: 'configured', providerReady: false, modelRouting: policy, imageService };
    const originalReference = { version: GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA, ready: false, executionRevision: 'fixture-v1', recipientDigest: token, ...GENERAL_IMAGE_ORIGINAL_REFERENCE_LIMITS };
    const modelCallCapacity = { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true };
    let requests = 0;
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _options?: RequestInit) => {
      requests += 1;
      return new Response(JSON.stringify(requests <= 2 ? base : { ...base, originalReference, modelCallCapacity }));
    });
    vi.stubGlobal('fetch', fetcher);
    const client = createGeneralImageWorkerClient(uri);
    expect(fetcher).not.toHaveBeenCalled();
    expect(await client.status(new AbortController().signal)).toMatchObject({ runtime: 'unavailable', providerReady: false, originalReference, modelCallCapacity });
    expect(fetcher).toHaveBeenCalledTimes(3);
    const sharedFeatures = [GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA, GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA, GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA, GENERAL_IMAGE_DIAGNOSTIC_RASTER_SCHEMA, GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_SCHEMA, GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA];
    const expectedFeatures = [
      [...sharedFeatures, GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA, GENERAL_IMAGE_LOCAL_CRITIC_FEATURE, GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA],
      [...sharedFeatures, GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA, GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA],
      [...sharedFeatures, GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA],
    ];
    for (const [index, [url, options]] of fetcher.mock.calls.entries()) {
      expect(url).toBe(`http://127.0.0.1:48732/v1/status?features=${expectedFeatures[index]!.join(',')}`);
      expect(options?.method).toBe('GET'); expect(options?.body).toBeNull();
      expect(options?.redirect).toBe('error'); expect(options?.credentials).toBe('omit');
      expect(options?.headers).toEqual({ Authorization: `Bearer ${token}` });
    }
  });
  it('requires model-call capacity on the older-variants fallback response', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const base = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'unavailable', provider: 'gemini', model: 'configured', providerReady: false, modelRouting: policy, imageService: null };
    const fetcher = vi.fn(async () => new Response(JSON.stringify(base)));
    vi.stubGlobal('fetch', fetcher);
    await expect(createGeneralImageWorkerClient(uri).status(new AbortController().signal)).rejects.toBeInstanceOf(GeneralImageWorkerUpdateRequiredError);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
  it.each([GENERAL_IMAGE_GLASS_RELIGHT_FEATURE, 'unknown-revision', null])('admits glass relighting only for the supported status header %s', async revision => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const status = {
      version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'gemini',
      model: policy.routine.model, providerReady: true, modelRouting: policy, imageService: null,
      localCritic: { version: GENERAL_IMAGE_LOCAL_CRITIC_FEATURE, ready: true },
      modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true },
    };
    const headers = revision === null ? undefined : { [GENERAL_IMAGE_GLASS_RELIGHT_HEADER]: revision };
    const fetcher = vi.fn(async () => new Response(JSON.stringify(status), { headers }));
    vi.stubGlobal('fetch', fetcher);
    expect((await createGeneralImageWorkerClient(uri).status(new AbortController().signal)).glassRelight)
      .toBe(revision === GENERAL_IMAGE_GLASS_RELIGHT_FEATURE ? true : undefined);
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it.each([GENERAL_IMAGE_PRESERVATION_REVIEW_FEATURE, 'unknown-revision', null])('negotiates preservation review only for the supported status header %s', async revision => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const status = {
      version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'gemini',
      model: policy.routine.model, providerReady: true, modelRouting: policy, imageService: null,
      localCritic: { version: GENERAL_IMAGE_LOCAL_CRITIC_FEATURE, ready: true },
      modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true },
    };
    const headers = revision === null ? undefined : { [GENERAL_IMAGE_PRESERVATION_REVIEW_HEADER]: revision };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(status), { headers })));
    expect((await createGeneralImageWorkerClient(uri).status(new AbortController().signal)).preservationReview)
      .toBe(revision === GENERAL_IMAGE_PRESERVATION_REVIEW_FEATURE ? true : undefined);
  });
  it('rejects malformed wire responses before returning to the controller', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"kind":"shell","command":"bad"}')));
    await expect(createGeneralImageWorkerClient(uri).status(new AbortController().signal)).rejects.toThrow('invalid response');
  });
  it('preserves a verified failure receipt and does not turn admission exhaustion into a retryable error', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const receipt = { taskId: 'task-1', intentEpoch: 0, policyId: policy.policyId, route: 'routine', model: 'configured', reservedMicros: 5000, usage: null };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code: 'model-turn-refused', reason: 'invalid-json', receipt }), { status: 422 })));
    const client = createGeneralImageWorkerClient(uri);
    await expect(client.propose({} as GeneralImageModelRequest, new AbortController().signal)).rejects.toMatchObject({ reason: 'invalid-json', receipt });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code: 'model-repair-limit-reached' }), { status: 409 })));
    await expect(client.propose({} as GeneralImageModelRequest, new AbortController().signal)).rejects.toMatchObject({ reason: 'model-repair-limit-reached', receipt: null });
  });
  it('reads a closed refusal cause and refuses an unknown cause or key as an unrecognised body', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const client = createGeneralImageWorkerClient(uri);
    for (const cause of GENERAL_IMAGE_MODEL_REFUSAL_CAUSES) {
      vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code: 'model-turn-refused', reason: 'provider-refused', receipt: null, cause }), { status: 422 })));
      await expect(client.propose({} as GeneralImageModelRequest, new AbortController().signal)).rejects.toMatchObject({ name: 'GeneralImageModelTurnError', reason: 'provider-refused', refusalCause: cause, detail: null });
    }
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code: 'model-turn-refused', reason: 'provider-refused', receipt: null }), { status: 422 })));
    await expect(client.propose({} as GeneralImageModelRequest, new AbortController().signal)).rejects.toMatchObject({ reason: 'provider-refused', refusalCause: null });
    for (const body of [{ code: 'model-turn-refused', reason: 'provider-refused', receipt: null, cause: 'quota' }, { code: 'model-turn-refused', reason: 'provider-refused', receipt: null, cause: null }, { code: 'model-turn-refused', reason: 'provider-refused', receipt: null, message: 'provider text' }]) {
      vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status: 422 })));
      const error = await client.propose({} as GeneralImageModelRequest, new AbortController().signal).catch((caught: unknown) => caught);
      expect(error).not.toBeInstanceOf(GeneralImageModelTurnError);
      expect(error).toMatchObject({ message: 'The local image worker refused the request (422 model-turn-refused).' });
    }
  });
  it('quarantines malformed receipts instead of treating them as unknown spend', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const client = createGeneralImageWorkerClient(uri);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code: 'model-turn-refused', reason: 'invalid-json', receipt: { reservedMicros: -1 } }), { status: 422 })));
    await expect(client.propose({} as GeneralImageModelRequest, new AbortController().signal)).rejects.toMatchObject({ reason: 'invalid-model-receipt' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ proposal: { kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] }, receipt: { reservedMicros: -1 } }))));
    await expect(client.propose({} as GeneralImageModelRequest, new AbortController().signal)).rejects.toMatchObject({ reason: 'invalid-model-receipt' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{')));
    await expect(client.propose({} as GeneralImageModelRequest, new AbortController().signal)).rejects.toMatchObject({ reason: 'invalid-model-receipt' });
  });
  it('rejects a current-version peer that omits reviewed planner recipient identity', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const { plannerProvider: _provider, plannerAdapterRevision: _revision, ...legacyPolicy } = policy;
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'gemini', model: policy.routine.model, providerReady: true, modelRouting: legacyPolicy, imageService: null }))));
    await expect(createGeneralImageWorkerClient(uri).status(new AbortController().signal)).rejects.toThrow('invalid response');
  });
  it.each(['general-image-v1', 'general-image-v2', 'general-image-v3', 'general-image-v4', 'general-image-v5', 'general-image-v6', 'general-image-v7', 'general-image-v8', 'general-image-v9', 'general-image-v10', 'general-image-v11'])('refuses %s pairing responses with an explicit update requirement', async (version) => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ version, workerId: 'worker' }))));
    await expect(createGeneralImageWorkerClient(uri).status(new AbortController().signal)).rejects.toBeInstanceOf(GeneralImageWorkerUpdateRequiredError);
  });
  it('keeps a 90s bound on short control paths while allowing long operations beyond 90s under the caller signal', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout');
    const receipt = { taskId: 'task-1', intentEpoch: 0, policyId: policy.policyId, route: 'routine' as const, model: 'configured', reservedMicros: 5000, usage: null };
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/v1/diagnostic-raster/retire')) return new Response(JSON.stringify({ version: GENERAL_IMAGE_DIAGNOSTIC_RASTER_SCHEMA, taskId: 'task-1', intentEpoch: 0, sourceDigest: 'a'.repeat(64), retired: true }));
      if (url.endsWith('/v1/image-variants/revoke')) return new Response(JSON.stringify({ version: GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA, taskId: 'task-1', intentEpoch: 0, requestId: 'req-1', revoked: true, drained: true, generationAdmitted: false, imageReceipts: [], drainedAt: 1 }));
      return new Response(JSON.stringify({ proposal: { kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] }, receipt }));
    }));
    const client = createGeneralImageWorkerClient(uri);
    await client.retireDiagnosticRasters!({ version: GENERAL_IMAGE_DIAGNOSTIC_RASTER_SCHEMA, taskId: 'task-1', intentEpoch: 0, sourceDigest: 'a'.repeat(64) }, new AbortController().signal);
    expect(timeoutSpy).toHaveBeenLastCalledWith(90_000);
    await client.propose({} as GeneralImageModelRequest, new AbortController().signal);
    expect(timeoutSpy).toHaveBeenLastCalledWith(900_000);
    await client.revokeImageVariants!({ version: GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA, taskId: 'task-1', intentEpoch: 0, requestId: 'req-1' }, new AbortController().signal);
    expect(timeoutSpy).toHaveBeenLastCalledWith(900_000);
  });
  it('retries 429 busy with the original payload and single timeout budget before succeeding', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout');
    const receipt = { taskId: 'task-1', intentEpoch: 0, policyId: policy.policyId, route: 'routine' as const, model: 'configured', reservedMicros: 5000, usage: null };
    let attempts = 0;
    const fetcher = vi.fn(async () => {
      attempts += 1;
      if (attempts < 3) return new Response(JSON.stringify({ code: 'busy' }), { status: 429 });
      return new Response(JSON.stringify({ proposal: { kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] }, receipt }));
    });
    vi.stubGlobal('fetch', fetcher);
    const client = createGeneralImageWorkerClient(uri);
    const request = { taskId: 'task-1' } as GeneralImageModelRequest;
    const result = await client.propose(request, new AbortController().signal);
    expect(result.proposal.kind).toBe('finish');
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(timeoutSpy).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls.map(call => (call as unknown as [string, RequestInit])[1].body)).toEqual([JSON.stringify(request), JSON.stringify(request), JSON.stringify(request)]);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code: 'busy', extra: true }), { status: 429 })));
    await expect(client.propose(request, new AbortController().signal)).rejects.toThrow('The local image worker refused the request');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code: 'busy' }), { status: 409 })));
    await expect(client.propose(request, new AbortController().signal)).rejects.toThrow('The local image worker refused the request');
  });
  it('aborts promptly during 429 busy backoff without resending the request', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const controller = new AbortController();
    const fetcher = vi.fn(async () => {
      setTimeout(() => controller.abort(new DOMException('Stopped.', 'AbortError')), 20);
      return new Response(JSON.stringify({ code: 'busy' }), { status: 429 });
    });
    vi.stubGlobal('fetch', fetcher);
    await expect(createGeneralImageWorkerClient(uri).propose({} as GeneralImageModelRequest, controller.signal)).rejects.toThrow('Stopped.');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('sends a region-chain request with only the source pixels on a reference-guided task', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const source = { ...encodeGeneralImagePixels(1, 1, new Uint8Array([10, 20, 30, 255]))!, id: 'source', name: 'Source', role: 'source' as const };
    const reference = { ...encodeGeneralImagePixels(1, 1, new Uint8Array([40, 50, 60, 255]))!, id: 'reference-1', name: 'Reference', role: 'reference' as const };
    const result = { attemptedSteps: 1, regions: [], evictedRegionIds: [], targetRegionId: null, feedback: 'No region matched.' };
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(result));
    vi.stubGlobal('fetch', fetcher);
    const input = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 3, assets: [source, reference] };

    await expect(createGeneralImageWorkerClient(uri).regionChain!(input, new AbortController().signal)).resolves.toEqual(result);

    expect(fetcher).toHaveBeenCalledOnce();
    const [url, options] = fetcher.mock.calls[0]!;
    expect(url).toBe('http://127.0.0.1:48732/v1/region-chain');
    expect(options?.method).toBe('POST');
    expect(JSON.parse(String(options?.body))).toEqual({ ...input, assets: [source] });
    expect(String(options?.body)).not.toContain(reference.rgbaBase64);
    expect(input.assets).toEqual([source, reference]);
  });
  it('refuses its own unparseable planner request without sending it and without blaming the worker', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const fetcher = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', fetcher);
    const unsendable = { modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true }, role: 'planner', shareEvidence: false, nativeAdjustmentStep: { version: 'general-image-native-adjustment-step-v1', bases: ['ORIGINAL'], remainingOperations: 16 } } as unknown as GeneralImageModelRequest;
    const error = await createGeneralImageWorkerClient(uri).propose(unsendable, new AbortController().signal).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).name).toBe('GeneralImageUnsentModelRequestError');
    expect((error as Error).message).toBe(GENERAL_IMAGE_UNSENDABLE_REQUEST_MESSAGE);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('identifies a local serialization refusal before transport', async () => {
    const fetcher = vi.fn<typeof fetch>(); vi.stubGlobal('fetch', fetcher);
    const request = { goal: 1n } as unknown as GeneralImageModelRequest;
    await expect(createGeneralImageWorkerClient(uri).propose(request, new AbortController().signal)).rejects.toMatchObject({ name: 'GeneralImageUnsentModelRequestError' });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each([100_000, 40_000, 100_001])('applies streaming byte bounds and accepts a computed image bound of %s within the ceiling', async bound => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const sourcePixels = encodeGeneralImagePixels(2, 2, new Uint8Array([40, 60, 80, 255, 50, 70, 90, 255, 60, 80, 100, 255, 70, 90, 110, 255]))!;
    const variantsRequest = {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-variants',
      intentEpoch: 0,
      requestId: 'req-variants',
      humanSelection: true as const,
      source: { id: 'source', name: 'Photo', role: 'source' as const, ...sourcePixels },
      mask: null,
      variants: [
        { prompt: 'Warm option 1', explanation: 'First option' },
        { prompt: 'Warm option 2', explanation: 'Second option' },
        { prompt: 'Warm option 3', explanation: 'Third option' },
      ],
      imageService: candidateFixtureService,
      maxCostMicrosPerCall: candidateFixtureService.maxCostMicrosPerCall,
      reviewCeilingMicros: 210_000,
      selectorCeilingMicros: 210_000,
    };
    const planner = { goal: 'Warm the photo', userDirections: [], requirements: [{ id: 'req-1', text: 'Warm the photo' }] } as unknown as GeneralImageModelRequest;
    const outcomes = (await candidateFixtureOutcomes(variantsRequest, planner)).map(arm => arm.kind === 'candidate' ? { ...arm, receipt: { ...arm.receipt, reservedMicros: bound, retainedMicros: bound }, result: { ...arm.result, chargedMicros: bound } } : arm);
    const ndjsonBody = [...outcomes.map(outcome => JSON.stringify({ outcome })), JSON.stringify({ result: candidateFixtureResult(variantsRequest, outcomes) })].join('\n') + '\n';
    const maxStreamBytes = GENERAL_IMAGE_MAX_WIRE_BYTES * (GENERAL_IMAGE_MAX_PARTIAL_PREVIEWS + 2);
    const largeStreamLength = String(GENERAL_IMAGE_MAX_WIRE_BYTES + 16 * 1024 * 1024);

    vi.stubGlobal('fetch', vi.fn(async () => new Response(ndjsonBody, {
      status: 200,
      headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Content-Length': largeStreamLength },
    })));
    const streamed: number[] = [];
    const client = createGeneralImageWorkerClient(uri);
    if (bound > candidateFixtureService.maxCostMicrosPerCall) {
      await expect(client.imageVariants!(variantsRequest, new AbortController().signal)).rejects.toThrow();
      return;
    }
    const result = await client.imageVariants!(variantsRequest, new AbortController().signal, async arm => { streamed.push(arm.receipt.ordinal); });
    expect(streamed).toEqual([0, 1, 2]);
    expect(result.outcomes).toHaveLength(3);

    vi.stubGlobal('fetch', vi.fn(async () => new Response(ndjsonBody, {
      status: 200,
      headers: { 'Content-Type': 'application/x-ndjson', 'Content-Length': String(maxStreamBytes + 1) },
    })));
    await expect(client.imageVariants!(variantsRequest, new AbortController().signal)).rejects.toThrow('The image worker response exceeds the limit.');

    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Content-Length': String(GENERAL_IMAGE_MAX_WIRE_BYTES + 1) },
    })));
    await expect(client.propose({} as GeneralImageModelRequest, new AbortController().signal)).rejects.toThrow('The image worker response exceeds the limit.');
  });
  it('admits an opted-in color-variant operation-plan reply and rejects it without enabledTypedFamilies', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const baseScene = {
      native: { width: 1000, height: 1000 }, working: { width: 1000, height: 1000 }, backdrop: 'plain' as const,
      subject: { x: 200, y: 100, width: 600, height: 800 }, tilt: null, corners: [] as const,
      logoReference: false, upscale: false, localSkills: 'evaluation' as const, localSkillSegmentation: true as const,
    };
    const baseRequest: GeneralImageModelRequest = {
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-recolor', intentEpoch: 0, role: 'planner',
      goal: 'Make this locker dark blue. Keep everything else the same.',
      routingPolicyId: policy.policyId, routing: { route: 'routine', reason: 'routine' },
      shareEvidence: true, planAllowed: false, imageServicesAllowed: false, maxImageCostMicros: 0, maxModelCostMicros: 100_000,
      previousProgram: null, feedback: '', userDirections: [], journal: [], observations: [], step: 1,
      requirements: [{ id: 'req-1', text: 'Make this locker dark blue.', status: 'open' }], remainingInspections: 0, remainingExperiments: 4,
      assets: [{ id: 'source', role: 'source', name: 'Locker', width: 1000, height: 1000 }],
      previews: [renderGeneralImagePreviewFromBytes(2, 2, new Uint8Array(16).fill(255), 'source', 'source', 2)],
      operationScene: baseScene,
    };
    const reply = {
      proposal: {
        kind: 'operation-plan',
        operations: [{
          kind: 'recolor-surface',
          parameters: { left: 2000, top: 1000, right: 8000, bottom: 9000, red: 27, green: 52, blue: 93 },
          variants: [{ strength: 0.85, featherPx: 1 }, { strength: 1, featherPx: 2 }],
        }],
      },
      receipt: {
        taskId: 'task-recolor', intentEpoch: 0, policyId: policy.policyId, route: 'routine',
        model: policy.routine.model, reservedMicros: 1000,
        usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 },
      },
    };
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(reply)));
    const client = createGeneralImageWorkerClient(uri);
    await expect(client.propose(baseRequest, new AbortController().signal)).rejects.toMatchObject({ reason: 'invalid-proposal' });
    const admitted = await client.propose({ ...baseRequest, operationScene: { ...baseScene, enabledTypedFamilies: ['color-variant'] } }, new AbortController().signal);
    expect(admitted.proposal).toEqual(reply.proposal);
  });
});

it('reports a transport failure immediately, excluding cancellation and HTTP refusal', async () => {
  const failed = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
  await expect(createGeneralImageWorkerClient(uri, failed).status(new AbortController().signal)).rejects.toThrow();
  expect(failed).toHaveBeenCalled();
  failed.mockClear();
  const cancelled = new AbortController(); cancelled.abort();
  await expect(createGeneralImageWorkerClient(uri, failed).status(cancelled.signal)).rejects.toThrow();
  expect(failed).not.toHaveBeenCalled();
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code: 'unavailable' }), { status: 503 })));
  await expect(createGeneralImageWorkerClient(uri, failed).status(new AbortController().signal)).rejects.toThrow();
  expect(failed).not.toHaveBeenCalled();
});

describe('project method authoring transport', () => {
  const preview = (index: number) => ({ id: `sample-${index}`, role: 'sample' as const, width: 2, height: 2, dataUrl: `data:image/jpeg;base64,${['AAAA', 'AAAB', 'AAAC'][index - 1]}` });
  const input: ProjectMethodAuthoringRequest = { version: PROJECT_METHOD_AUTHORING.version, runId: '00000001-0000-4000-8000-000000000000',
    request: 'Centre the products', recipient: 'openai', capMicros: 2_000_000, confirmed: true, samples: [1, 2, 3].map(preview) };
  const receipt = { status: 'proposal-rejected', spend: { calls: 4, actualMicros: 31001, unsettledMicros: 0 } };

  it('preserves the exact confirmed copies through negotiated packet transport and reads terminal spend', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    vi.stubGlobal('window', {});
    vi.stubGlobal('Worker', class {});
    const fetcher = vi.fn(async (url: RequestInfo | URL, options?: RequestInit) => {
      expect(url).toBe(`http://127.0.0.1:48732/v1/${PROJECT_METHOD_AUTHORING.path}`);
      expect(options).toMatchObject({ redirect: 'error', credentials: 'omit', headers: { Authorization: `Bearer ${token}` } });
      if (options?.method === 'GET') return Response.json({ version: PROJECT_METHOD_AUTHORING.version, ready: true }, { headers: { [IMAGE_PACKET_HEADER]: IMAGE_PACKET_VERSION } });
      expect(options?.headers).toMatchObject({ 'Content-Type': IMAGE_PACKET_TYPE });
      expect(options?.body).toBeInstanceOf(Blob);
      const bytes = new Uint8Array(await (options!.body as Blob).arrayBuffer());
      expect(await decodeImagePacket(bytes, new ImagePacketCache())).toEqual(input);
      return new Response([{ call: 1 }, { call: 2 }, { call: 3 }, { call: 4 }, { result: receipt }].map(value => JSON.stringify(value) + '\n').join(''),
        { headers: { 'Content-Type': 'application/x-ndjson' } });
    });
    vi.stubGlobal('fetch', fetcher);
    const client = createProjectMethodAuthoringClient(uri);
    const signal = new AbortController().signal;
    const progress = vi.fn();
    expect(await client.ready(signal)).toBe(true);
    expect(await client.author(input, signal, progress)).toEqual(receipt);
    expect(progress.mock.calls).toEqual([[1], [2], [3], [4]]);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('refuses absent confirmation and does not retry authoring POSTs on a busy response', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const fetcher = vi.fn(async () => Response.json({ code: 'busy' }, { status: 429 }));
    vi.stubGlobal('fetch', fetcher);
    const client = createProjectMethodAuthoringClient(uri);
    const signal = new AbortController().signal;
    await expect(client.author({ ...input, confirmed: false } as unknown as ProjectMethodAuthoringRequest, signal, vi.fn())).rejects.toThrow(/sharing choice/);
    expect(fetcher).not.toHaveBeenCalled();
    await expect(client.author(input, signal, vi.fn())).rejects.toThrow(/busy/);
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('reports an explicit missing receipt separately from a malformed success or a busy receipt lookup', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ code: 'not-found' }, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ active: false }))
      .mockResolvedValueOnce(Response.json({ code: 'busy' }, { status: 429 }));
    vi.stubGlobal('fetch', fetcher);
    const client = createProjectMethodAuthoringClient(uri);
    const signal = new AbortController().signal;
    await expect(client.receipt(input.runId, signal)).resolves.toBeNull();
    await expect(client.receipt(input.runId, signal)).rejects.toThrow(/invalid response/);
    await expect(client.receipt(input.runId, signal)).rejects.toMatchObject({ status: 429, code: 'busy' });
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(fetcher).toHaveBeenLastCalledWith(`http://127.0.0.1:48732/v1/${PROJECT_METHOD_AUTHORING.path}/receipt/${input.runId}`, expect.objectContaining({ method: 'GET', body: null }));
  });
});
