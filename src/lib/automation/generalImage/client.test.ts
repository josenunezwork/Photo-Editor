import { GENERAL_IMAGE_REPAIR_FINDINGS_FEATURE, GENERAL_IMAGE_REPAIR_FINDINGS_HEADER } from './layerProgramContract';
import { PROJECT_METHOD_AUTHORING, type ProjectMethodAuthoringRequest } from './methodAuthoringProtocol';
import { decodeImagePacket, ImagePacketCache, IMAGE_PACKET_HEADER, IMAGE_PACKET_TYPE, IMAGE_PACKET_VERSION } from './binaryTransport';
import { GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA } from './currentRegionInputTypes';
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
import { GENERAL_IMAGE_MAX_WIRE_BYTES } from './protocol';
import { GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, GENERAL_IMAGE_PRESERVATION_REVIEW_FEATURE, GENERAL_IMAGE_PRESERVATION_REVIEW_HEADER, GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from './types';
const policy = { policyId: 'a'.repeat(64), plannerProvider: 'gemini' as const, plannerAdapterRevision: 'gemini-generate-content-v1' as const, routine: { model: 'configured', maxCostMicrosPerCall: 21000 }, repair: { model: 'repair', maxCostMicrosPerCall: 210000 }, critic: { model: 'critic', maxCostMicrosPerCall: 21000 }, 'expert-critic': { model: 'expert', maxCostMicrosPerCall: 210000 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64000, maxOutputTokens: 8192 };
const token = 'a'.repeat(64);
const uri = `http://127.0.0.1:48732#${token}`;
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
describe('paired image worker transport', () => {
  it.each(['fetch', 'body'] as const)('retries one local fill %s disconnect without retiring the engine', async boundary => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const status = {
      version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'gemini',
      model: policy.routine.model, providerReady: true, modelRouting: policy, imageService: null,
      localCritic: { version: GENERAL_IMAGE_LOCAL_CRITIC_FEATURE, ready: true },
      modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true },
    };
    const path = 'http://127.0.0.1:48732/v1/layer-source';
    const header = 'X-Gimpshop-Request-Id';
    const attempts: Array<string | null> = [];
    const onFailure = vi.fn();
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      if (url !== path) return Response.json(status, { headers: { [header]: 'supported' } });
      attempts.push(new Headers(init.headers).get(header));
      if (attempts.length === 1) {
        const fault = new TypeError('The connection closed.');
        if (boundary === 'fetch') throw fault;
        return new Response(new ReadableStream({ start: controller => controller.error(fault) }));
      }
      return Response.json({ kind: 'refused', sourceKind: 'lama', reason: 'No visible context.' });
    }));
    const client = createGeneralImageWorkerClient(uri, onFailure);
    const { signal } = new AbortController();
    await client.status(signal);
    await expect(client.runLayerSource!({
      version: GENERAL_IMAGE_PROTOCOL, kind: 'lama', taskId: 'local-fill',
      crop: { width: 1, height: 1, rgbaBase64: 'AQID/w==' }, alpha8Base64: '/w==',
    }, signal)).resolves.toEqual({ kind: 'refused', sourceKind: 'lama', reason: 'No visible context.' });
    expect(attempts).toEqual([expect.stringMatching(/^[0-9a-f-]{36}$/), attempts[0]]);
    expect(onFailure).not.toHaveBeenCalled();
  });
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
    const sharedFeatures = [GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA, GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA, GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA, GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA];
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
  it.each([GENERAL_IMAGE_REPAIR_FINDINGS_FEATURE, 'unknown-revision', null])(
    'negotiates repair feasibility only for the supported worker header %s', async revision => {
      vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
      const status = {
        version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'gemini',
        model: policy.routine.model, providerReady: true, modelRouting: policy, imageService: null,
        localCritic: { version: GENERAL_IMAGE_LOCAL_CRITIC_FEATURE, ready: true },
        modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true },
      };
      const headers = revision === null ? undefined : { [GENERAL_IMAGE_REPAIR_FINDINGS_HEADER]: revision };
      vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(status), { headers })));
      expect((await createGeneralImageWorkerClient(uri).status(new AbortController().signal)).layerRepairFindings)
        .toBe(revision === GENERAL_IMAGE_REPAIR_FINDINGS_FEATURE ? true : undefined);
    },
  );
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
      if (url.endsWith('/v1/spend/ledger')) return new Response(JSON.stringify({ version: GENERAL_IMAGE_PROTOCOL, assignment: null, unconfirmed: [] }));
      return new Response(JSON.stringify({ proposal: { kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] }, receipt }));
    }));
    const client = createGeneralImageWorkerClient(uri);
    await client.spendLedger!(null, new AbortController().signal);
    expect(timeoutSpy).toHaveBeenLastCalledWith(90_000);
    await client.propose({} as GeneralImageModelRequest, new AbortController().signal);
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
  it('stops after six busy retries within the original request deadline', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    vi.useFakeTimers();
    const fetcher = vi.fn(async () => Response.json({ code: 'busy' }, { status: 429 }));
    vi.stubGlobal('fetch', fetcher);
    try {
      const client = createGeneralImageWorkerClient(uri);
      const outcome = expect(client.propose({} as GeneralImageModelRequest, new AbortController().signal))
        .rejects.toThrow('The local image worker refused the request');
      await vi.advanceTimersByTimeAsync(30_000);
      await outcome;
      expect(fetcher).toHaveBeenCalledTimes(7);
    } finally {
      vi.useRealTimers();
    }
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
  it('retains a bounded proposal diagnostic across HTTP', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const diagnostic = { path: 'proposal.reframe.margin', reason: 'invalid-value' };
    const fetcher = vi.fn(async () => Response.json({ code: 'model-turn-refused', reason: 'invalid-proposal', receipt: null, diagnostic }, { status: 422 }));
    vi.stubGlobal('fetch', fetcher);
    await expect(createGeneralImageWorkerClient(uri).propose({} as GeneralImageModelRequest, new AbortController().signal))
      .rejects.toMatchObject({ reason: 'invalid-proposal', diagnostic });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('retains the receipt when an older worker returns a retired region proposal', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const receipt = { taskId: 'task-1', intentEpoch: 0, policyId: policy.policyId, route: 'routine', model: 'configured', reservedMicros: 5000, usage: null };
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      receipt,
      proposal: { kind: 'region', operation: { kind: 'derive', operation: 'invert', regionIds: ['region-1'] }, explanation: 'Invert the region.' },
    })));
    await expect(createGeneralImageWorkerClient(uri).propose({} as GeneralImageModelRequest, new AbortController().signal))
      .rejects.toMatchObject({ reason: 'invalid-proposal', receipt });
  });
  it('enforces the response byte limit on planner calls', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const client = createGeneralImageWorkerClient(uri);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Content-Length': String(GENERAL_IMAGE_MAX_WIRE_BYTES + 1) },
    })));
    await expect(client.propose({} as GeneralImageModelRequest, new AbortController().signal)).rejects.toThrow('The image worker response exceeds the limit.');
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

  it('reads the recipient the engine reports, and OpenAI from an engine that names none', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const version = PROJECT_METHOD_AUTHORING.version;
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ version, ready: true, recipient: 'agy-cli' }))
      .mockResolvedValueOnce(Response.json({ version, ready: true }))
      .mockResolvedValueOnce(Response.json({ version, ready: false }))
      .mockResolvedValueOnce(Response.json({ version, ready: true, recipient: 'gemini' }))
      .mockResolvedValueOnce(Response.json({ version, ready: true, recipient: 'agy-cli' }));
    vi.stubGlobal('fetch', fetcher);
    const client = createProjectMethodAuthoringClient(uri);
    const signal = new AbortController().signal;
    expect(await client.status(signal)).toEqual({ ready: true, recipient: 'agy-cli' });
    expect(await client.status(signal)).toEqual({ ready: true, recipient: 'openai' });
    expect(await client.status(signal)).toBeNull();
    expect(await client.status(signal)).toBeNull();
    expect(await client.ready(signal)).toBe(true);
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
