import { Buffer } from 'node:buffer';
import { APP_SHORT_NAME } from '@/lib/brand';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import type { GeneralImageCollectionSampleModelRequest } from '@/lib/automation/generalImage/collection/collectionSampleSelectionTypes';
import { createGeminiGeneralImageProviderBackend, geminiResponseSchema, geminiResponseSchemaFor, type GeminiResponseSchemaMode } from './geminiProvider';
import { prepareGeneralImageModelContract } from './modelContract';
import {
  createGeminiRoutingPolicy,
  geminiModelCostMicros,
  geminiPlannerPriceReviewNotice,
  geminiPlannerPricingReady,
  parseGeminiProviderUsage,
  resolveGeminiRoutingPolicy,
  upperGeminiModelCostMicros,
} from './geminiProviderRouting';

const policy = createGeminiRoutingPolicy();
const request: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: 'planner', routingPolicyId: policy.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 484_000, planAllowed: true,
  goal: 'Recolor the chair', assets: [{ id: 'source', name: 'source', role: 'source', width: 1, height: 1 }], journal: [], previews: [], feedback: '', shareEvidence: false, remainingInspections: 4, observations: [], userDirections: [], previousProgram: null, remainingExperiments: 8, imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Recolor the chair.', status: 'open' }], step: 1,
};
const finish = { proposal: { kind: 'finish', outcome: 'partial', summary: 'Need more evidence.', unmet: ['chair detail'] } };
function payload(patch: Record<string, unknown> = {}) {
  return { modelVersion: 'gemini-4-carbon', candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text: JSON.stringify(finish) }] } }], usageMetadata: { serviceTier: 'standard', promptTokenCount: 100, candidatesTokenCount: 10, thoughtsTokenCount: 20, totalTokenCount: 130 }, ...patch };
}
function backend(result: unknown = payload(), count = 100) {
  const fetcher = vi.fn<typeof fetch>(async url => {
    if (String(url).includes('?pageSize=')) return new Response(JSON.stringify({ models: ['gemini-3.8-flash', 'gemini-4-argon', 'gemini-4-carbon'].map(id => ({ name: `models/${id}`, inputTokenLimit: 1_048_576, outputTokenLimit: 32_768, supportedGenerationMethods: ['generateContent', 'countTokens'] })) }));
    if (String(url).endsWith(':countTokens')) return new Response(JSON.stringify({ totalTokens: count }));
    return new Response(JSON.stringify(result));
  });
  return { provider: createGeminiGeneralImageProviderBackend({ environment: { GEMINI_API_KEY: 'test-key' }, workerId: 'worker', fetcher }), fetcher };
}
const signal = new AbortController().signal;

describe('Gemini planner transport', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-01T18:00:00Z')); });
  afterEach(() => vi.useRealTimers());
  it('uses stateless shared admission with bounded full-cost reservation and no tools', async () => {
    const { provider, fetcher } = backend();
    const result = await provider.propose(request, signal);
    expect(result.proposal.kind).toBe('finish');
    expect(result.receipt.reservedMicros).toBe(policy.routine.maxCostMicrosPerCall);
    expect(result.receipt.usage?.outputTokens).toBe(30);
    const call = fetcher.mock.calls.find(([url]) => String(url).endsWith(':generateContent'));
    const body = JSON.parse(String(call?.[1]?.body));
    expect(body.store).toBe(false); expect(body.serviceTier).toBe('standard');
    expect(body.tools).toBeUndefined(); expect(body.cachedContent).toBeUndefined(); expect(body.continuationToken).toBeUndefined();
    expect(body.generationConfig.maxOutputTokens).toBe(8192);
    // No previews: task-stable metadata, per-turn metadata, then per-turn guidance (the shared cache-prefix order).
    expect(body.contents[0].parts).toHaveLength(3);
    expect(body.contents[0].parts.at(-1).text.startsWith('Additional guidance for this turn:')).toBe(true);
    expect(call?.[1]?.redirect).toBe('error');
    expect(String(call?.[0])).not.toContain('test-key');
  });
  it.each([['2026-12-31T23:59:59Z', 1_000], ['2027-01-02T12:00:00Z', 1_000], ['2027-01-11T12:00:00Z', 1_000], ['2027-01-13T12:00:00Z', 1_100]])('answers a Carbon turn at %s and settles it at that day\'s price', async (date, cost) => {
    vi.setSystemTime(new Date(date));
    const { provider } = backend();
    expect((await provider.status(signal)).providerReady).toBe(true);
    expect((await provider.propose(request, signal)).receipt).toMatchObject({ reservedMicros: 484_000, usage: { estimatedCostMicros: cost } });
  });
  it('keeps answering under one policy when a worker runs across both price changes', async () => {
    vi.setSystemTime(new Date('2026-12-31T23:00:00Z'));
    const { provider } = backend();
    const before = (await provider.status(signal)).modelRouting;
    vi.setSystemTime(new Date('2027-01-13T12:00:00Z'));
    expect((await provider.status(signal)).modelRouting).toEqual(before);
    expect((await provider.propose(request, signal)).proposal.kind).toBe('finish');
  });
  it('answers until the price review date and sends nothing after it', async () => {
    for (const date of ['2027-03-10T12:00:00Z', '2027-03-31T12:00:00Z']) {
      vi.setSystemTime(new Date(date));
      expect((await backend().provider.propose(request, signal)).proposal.kind).toBe('finish');
    }
    const { provider, fetcher } = backend();
    await provider.status(signal);
    vi.setSystemTime(new Date('2027-04-02T12:00:00Z'));
    await expect(provider.propose(request, signal)).rejects.toMatchObject({ reason: 'model-provider-unavailable' });
    expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith(':generateContent') || String(url).endsWith(':countTokens'))).toEqual([]);
  });
  const criticRequest = { ...request, role: 'critic', routing: { route: 'critic', reason: 'routine' } } as unknown as GeneralImageModelRequest;
  it.each([['planner', request], ['critic', criticRequest]])('stops calling a model after one %s reply names another', async (_role, turn) => {
    const { provider, fetcher } = backend(payload({ modelVersion: 'gemini-5-carbon' }));
    await expect(provider.propose(turn, signal)).rejects.toMatchObject({ refusalCause: 'model-replaced', receipt: { reservedMicros: 484_000, usage: null } });
    const sent = fetcher.mock.calls.length;
    expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith(':generateContent'))).toHaveLength(1);
    for (const next of [turn, request]) await expect(provider.propose(next, signal)).rejects.toMatchObject({ refusalCause: 'model-replaced', receipt: null });
    expect(fetcher).toHaveBeenCalledTimes(sent);
  });
  it('holds back a turn that was still counting tokens when another reply named a different model', async () => {
    const { provider, fetcher } = backend(payload({ modelVersion: 'gemini-5-carbon' }));
    await provider.status(signal);
    const answer = fetcher.getMockImplementation()!;
    // Both turns are counting tokens before either may go on, and the second goes on only after the first has its reply.
    const gates: (() => void)[] = [];
    fetcher.mockImplementation(async (url, init) => { if (String(url).endsWith(':countTokens')) await new Promise<void>(resolve => { gates.push(resolve); }); return answer(url, init); });
    const turns = [request, request].map(turn => provider.propose(turn, signal).catch((error: unknown) => error));
    await vi.waitFor(() => { expect(gates).toHaveLength(2); });
    gates[0]!();
    const first = await Promise.race(turns);
    expect(first).toMatchObject({ refusalCause: 'model-replaced', receipt: { usage: null } });
    gates[1]!();
    const second = (await Promise.all(turns)).find(error => error !== first);
    expect(second).toMatchObject({ refusalCause: 'model-replaced', receipt: null });
    expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith(':generateContent'))).toHaveLength(1);
  });
  it('treats a reply that names no model as an ordinary bad reply', async () => {
    const { provider, fetcher } = backend(payload({ modelVersion: undefined }));
    for (let turn = 0; turn < 2; turn++) await expect(provider.propose(request, signal)).rejects.toMatchObject({ reason: 'provider-refused', refusalCause: null });
    expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith(':generateContent'))).toHaveLength(2);
  });
  it('sends nothing for a configuration whose model price has ended', async () => {
    vi.setSystemTime(new Date('2026-12-16T12:00:00Z'));
    const fetcher = vi.fn<typeof fetch>();
    const provider = createGeminiGeneralImageProviderBackend({ environment: { GEMINI_API_KEY: 'test-key' }, workerId: 'worker', fetcher, criticModel: 'gemini-4-argon' });
    expect((await provider.status(signal)).providerReady).toBe(false);
    await expect(provider.propose(request, signal)).rejects.toMatchObject({ reason: 'model-provider-unavailable' });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('reports a newer listed Carbon and still sends every call to the priced one', async () => {
    const fetcher = vi.fn<typeof fetch>(async url => {
      if (String(url).includes('?pageSize=')) return new Response(JSON.stringify({ models: ['gemini-4-carbon', 'gemini-5-carbon'].map(id => ({ name: `models/${id}`, inputTokenLimit: 1_048_576, outputTokenLimit: 32_768, supportedGenerationMethods: ['generateContent', 'countTokens'] })) }));
      return new Response(JSON.stringify(String(url).endsWith(':countTokens') ? { totalTokens: 100 } : payload()));
    });
    const provider = createGeminiGeneralImageProviderBackend({ environment: { GEMINI_API_KEY: 'test-key' }, workerId: 'worker', fetcher });
    expect(await provider.status(signal)).toMatchObject({ providerReady: true, model: 'gemini-4-carbon', newerModels: ['gemini-5-carbon'] });
    await provider.propose(request, signal);
    expect(fetcher.mock.calls.map(([url]) => String(url)).filter(url => url.includes('gemini-5'))).toEqual([]);
  });
  it('uses a schema small enough for the live Carbon v1 planner and settles its reported standard-tier usage', async () => {
    const proposal = { kind: 'image-edit', prompt: 'Warm the paper.', sourceAssetId: 'source', maskAssetId: null, explanation: 'Warm the paper.', requirementIds: ['req-1'] };
    const { provider, fetcher } = backend(payload({
      candidates: [{ index: 0, finishReason: 'STOP', content: { role: 'model', parts: [{ text: JSON.stringify({ proposal }), thoughtSignature: 'fixture-signature' }] } }],
      usageMetadata: {
        promptTokenCount: 10835, candidatesTokenCount: 189, totalTokenCount: 11024, serviceTier: 'standard',
        promptTokensDetails: [{ modality: 'TEXT', tokenCount: 10835 }], candidatesTokensDetails: [{ modality: 'TEXT', tokenCount: 189 }],
      },
    }), 4800);
    const imageService = { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 1_500_000, executionRevision: 'gemini-image-jpeg-v4' };
    const result = await provider.propose({ ...request, shareEvidence: true, imageServicesAllowed: true, imageService, maxImageCostMicros: 1_500_000 }, signal);
    const countCall = fetcher.mock.calls.find(([url]) => String(url).endsWith(':countTokens'));
    const generation = fetcher.mock.calls.find(([url]) => String(url).endsWith(':generateContent'));
    expect(String(generation?.[0])).toBe('https://generativelanguage.googleapis.com/v1/models/gemini-4-carbon:generateContent');
    const schema = JSON.parse(String(generation?.[1]?.body)).generationConfig.responseFormat.text.schema;
    expect(JSON.parse(String(countCall?.[1]?.body)).generateContentRequest.generationConfig.responseFormat.text.schema).toEqual(schema);
    // The live provider refused the bounded schema even though countTokens accepted it.
    expect(JSON.stringify(schema)).not.toMatch(/"minItems"|"maxItems"|"minimum"|"maximum"|"exclusiveMinimum"|"exclusiveMaximum"/);
    expect(result.proposal.kind).toBe('image-edit');
    expect(result.receipt).toMatchObject({ reservedMicros: 484_000, usage: { inputTokens: 10835, outputTokens: 189, estimatedCostMicros: 47120 } });
  });
  it('sends LOW thinking on routine, critic and repair and MEDIUM on expert-critic (HIGH filled the output on real argon turns)', async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      if (String(url).includes('?pageSize=')) return new Response(JSON.stringify({ models: ['gemini-3.8-flash', 'gemini-4-argon', 'gemini-4-carbon'].map(id => ({ name: `models/${id}`, inputTokenLimit: 1_048_576, outputTokenLimit: 32_768, supportedGenerationMethods: ['generateContent', 'countTokens'] })) }));
      if (String(url).endsWith(':countTokens')) return new Response(JSON.stringify({ totalTokens: 100 }));
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify(payload()));
    });
    const provider = createGeminiGeneralImageProviderBackend({ environment: { GEMINI_API_KEY: 'test-key' }, workerId: 'worker', fetcher });
    const routes = [['planner', 'routine'], ['planner', 'repair'], ['critic', 'critic'], ['critic', 'expert-critic']] as const;
    for (const [role, route] of routes) await provider.propose({ ...request, role, routing: { route, reason: route } } as unknown as GeneralImageModelRequest, signal).catch(() => null);
    expect(bodies.map(body => (body.generationConfig as { thinkingConfig: unknown }).thinkingConfig)).toEqual(['LOW', 'LOW', 'LOW', 'MEDIUM'].map(thinkingLevel => ({ thinkingLevel, includeThoughts: false })));
  });
  it('admits per-route overrides through the catalog and dispatches the critic route to its configured model', async () => {
    const argonPolicy = createGeminiRoutingPolicy({ criticModel: 'gemini-4-argon' });
    const result = payload({ modelVersion: 'gemini-4-argon' });
    const fetcher = vi.fn<typeof fetch>(async url => {
      if (String(url).includes('?pageSize=')) return new Response(JSON.stringify({ models: ['gemini-3.8-flash', 'gemini-4-argon', 'gemini-4-carbon'].map(id => ({ name: `models/${id}`, inputTokenLimit: 1_048_576, outputTokenLimit: 32_768, supportedGenerationMethods: ['generateContent', 'countTokens'] })) }));
      if (String(url).endsWith(':countTokens')) return new Response(JSON.stringify({ totalTokens: 100 }));
      return new Response(JSON.stringify(result));
    });
    const provider = createGeminiGeneralImageProviderBackend({ environment: { GEMINI_API_KEY: 'test-key' }, workerId: 'worker', fetcher, criticModel: 'gemini-4-argon' });
    expect((await provider.status(signal)).modelRouting).toEqual(argonPolicy);
    const critic = { ...request, role: 'critic', routingPolicyId: argonPolicy.policyId, routing: { route: 'critic', reason: 'routine' } } as unknown as GeneralImageModelRequest;
    const outcome = await provider.propose(critic, signal).catch((error: unknown) => error);
    expect(outcome).toMatchObject({ reason: 'wrong-role', receipt: { route: 'critic', model: 'gemini-4-argon', policyId: argonPolicy.policyId, reservedMicros: 420_000 } });
    const urls = fetcher.mock.calls.map(([url]) => String(url));
    expect(urls.some(url => url.endsWith('gemini-4-argon:generateContent'))).toBe(true);
    expect(urls.some(url => url.includes('gemini-4-carbon:'))).toBe(false);
  });
  it('defaults to OpenAPI and keeps the other planner schema dialects available for explicit callers', async () => {
    const schema = prepareGeneralImageModelContract(request).schema;
    const text = (value: unknown) => JSON.stringify(value);
    expect(geminiResponseSchemaFor(schema)).toEqual(geminiResponseSchema(schema));
    expect(text(schema)).toContain('"$ref"');
    const inline = geminiResponseSchemaFor(schema, 'inline-refs');
    expect(text(inline)).not.toMatch(/"\$ref"|"\$defs"/);
    expect(text(inline)).toContain('"additionalProperties"');
    expect(text(inline)).toContain('"geometric"');
    const openapi = geminiResponseSchemaFor(schema, 'openapi');
    expect(text(openapi)).not.toMatch(/"\$ref"|"\$defs"|"additionalProperties"|"minItems"|"maxItems"|"minimum"|"maximum"|"type":\[/);
    expect(text(inline)).toMatch(/"minItems"[\s\S]*"maxItems"|"maxItems"[\s\S]*"minItems"/);
    expect(text(inline)).toContain('"maximum"');
    expect(text(openapi)).toContain('"nullable":true');
    expect(text(openapi)).not.toMatch(/"pattern"|"minLength"|"maxLength"/);
    expect(() => geminiResponseSchemaFor({ $defs: { a: { $ref: '#/$defs/a' } }, properties: { x: { $ref: '#/$defs/a' } } }, 'inline-refs')).toThrow();
    expect(() => geminiResponseSchemaFor({ properties: { x: { $ref: 'https://example.com/schema' } } }, 'inline-refs')).toThrow();
    expect(() => geminiResponseSchemaFor(schema, 'bogus' as never)).toThrow();
    const sent = async (mode?: GeminiResponseSchemaMode) => {
      const { fetcher } = backend();
      const provider = createGeminiGeneralImageProviderBackend({ environment: { GEMINI_API_KEY: 'test-key' }, workerId: 'worker', fetcher, ...(mode ? { responseSchemaMode: mode } : {}) });
      await provider.propose(request, signal);
      return JSON.parse(String(fetcher.mock.calls.find(([url]) => String(url).endsWith(':generateContent'))?.[1]?.body)).generationConfig.responseFormat.text.schema;
    };
    expect(await sent()).toEqual(openapi);
    expect(await sent('as-is')).toEqual(geminiResponseSchema(schema));
    expect(() => createGeminiGeneralImageProviderBackend({ environment: {}, workerId: 'worker', responseSchemaMode: 'bogus' as never })).toThrow();
  });
  it('bounds the model turn by the task deadline and falls back to taskTimeoutMs while keeping preflight at 60s', async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout');
    try {
      const { provider } = backend();
      await provider.propose(request, signal, Date.now() + 240_000);
      expect(timeoutSpy.mock.calls.map(([ms]) => ms)).toEqual([60_000, 60_000, 240_000]);
      timeoutSpy.mockClear();
      await provider.propose(request, signal);
      expect(timeoutSpy.mock.calls.map(([ms]) => ms)).toEqual([60_000, GENERAL_IMAGE_LIMITS.taskTimeoutMs]);
    } finally {
      timeoutSpy.mockRestore();
    }
  });
  it('preserves full uncertainty hold when usage omits thinking or tier', async () => {
    const { provider } = backend(payload({ usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 10, totalTokenCount: 110 } }));
    const result = await provider.propose(request, signal);
    expect(result.receipt.usage).toBeNull();
    expect(result.receipt.reservedMicros).toBe(policy.routine.maxCostMicrosPerCall);
  });
  it('rejects response identity changes, blocking, truncation, tools, and invalid host proposals without retry', async () => {
    for (const response of [payload({ modelVersion: 'different-model' }), payload({ promptFeedback: { blockReason: 'SAFETY' } }), payload({ candidates: [{ finishReason: 'MAX_TOKENS' }] }), payload({ candidates: [{ finishReason: 'CONTINUATION', continuationToken: 'opaque' }] }), payload({ candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ functionCall: { name: 'execute' } }] } }] }), payload({ candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text: JSON.stringify({ proposal: { kind: 'shell', command: 'true' } }) }] } }] })]) {
      const { provider, fetcher } = backend(response);
      await expect(provider.propose(request, signal)).rejects.toMatchObject({ receipt: { reservedMicros: policy.routine.maxCostMicrosPerCall } });
      expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith(':generateContent'))).toHaveLength(1);
    }
  });
  it('stops before generation for over-budget, oversized count, stale policy, and cancellation', async () => {
    for (const [input, count] of [[{ ...request, maxModelCostMicros: 1 }, 100], [request, 64_001], [{ ...request, routingPolicyId: 'stale' }, 100]] as const) {
      const { provider, fetcher } = backend(payload(), count);
      await expect(provider.propose(input, signal)).rejects.toThrow();
      expect(fetcher.mock.calls.some(([url]) => String(url).endsWith(':generateContent'))).toBe(false);
    }
    const { provider, fetcher } = backend();
    await expect(provider.propose(request, AbortSignal.abort())).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('names the person-facing cause where the transport knows it, never with provider text', async () => {
    const refused = (refusalCause: string | null) => ({ name: 'GeneralImageModelTurnError', reason: 'provider-refused', refusalCause });
    await expect(backend(payload(), 100).provider.propose({ ...request, maxModelCostMicros: 1 }, signal)).rejects.toMatchObject(refused('allowance-exhausted'));
    await expect(backend(payload(), 64_001).provider.propose(request, signal)).rejects.toMatchObject(refused('request-too-large'));
    for (const [where, status, cause] of [[':countTokens', 403, 'provider-auth'], [':countTokens', 503, 'provider-unavailable'], [':generateContent', 400, 'provider-rejected'], [':generateContent', 429, 'provider-rate-limited'], [':generateContent', 500, 'provider-unavailable']] as const) {
      const fetcher = vi.fn<typeof fetch>(async url => {
        if (String(url).includes('?pageSize=')) return new Response(JSON.stringify({ models: ['gemini-3.8-flash', 'gemini-4-argon', 'gemini-4-carbon'].map(id => ({ name: `models/${id}`, inputTokenLimit: 1_048_576, outputTokenLimit: 32_768, supportedGenerationMethods: ['generateContent', 'countTokens'] })) }));
        if (String(url).endsWith(where)) return new Response(JSON.stringify({ error: { message: 'provider text' } }), { status });
        return new Response(JSON.stringify(String(url).endsWith(':countTokens') ? { totalTokens: 100 } : payload()));
      });
      const error = await createGeminiGeneralImageProviderBackend({ environment: { GEMINI_API_KEY: 'test-key' }, workerId: 'worker', fetcher }).propose(request, signal).catch((caught: unknown) => caught);
      expect(error).toMatchObject(refused(cause));
      expect(String((error as { detail?: unknown }).detail)).not.toContain('provider text');
    }
    const schemaFetcher = vi.fn<typeof fetch>(async url => {
      if (String(url).includes('?pageSize=')) return new Response(JSON.stringify({ models: ['gemini-3.8-flash', 'gemini-4-argon', 'gemini-4-carbon'].map(id => ({ name: `models/${id}`, inputTokenLimit: 1_048_576, outputTokenLimit: 32_768, supportedGenerationMethods: ['generateContent', 'countTokens'] })) }));
      if (String(url).endsWith(':generateContent')) return new Response(JSON.stringify({ error: { message: 'The specified schema produces a constraint that has too many states for serving.' } }), { status: 400 });
      return new Response(JSON.stringify({ totalTokens: 100 }));
    });
    const schemaErr = await createGeminiGeneralImageProviderBackend({ environment: { GEMINI_API_KEY: 'test-key' }, workerId: 'worker', fetcher: schemaFetcher }).propose(request, signal).catch((caught: unknown) => caught);
    expect(schemaErr).toMatchObject({ ...refused('schema-rejected'), detail: 'gemini:schema-rejected:400' });
    expect(String((schemaErr as { detail?: unknown }).detail)).not.toContain('too many states');
  });
  it('keeps readiness false without credentials and has no image-service authority', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const provider = createGeminiGeneralImageProviderBackend({ environment: {}, workerId: 'worker', fetcher });
    expect(await provider.status(signal)).toMatchObject({ provider: 'gemini', providerReady: false, imageService: null });
    await expect(provider.imageEdit({} as never, signal)).rejects.toMatchObject({ dispatch: 'notSent' });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('cancels after token preflight without dispatching a paid generation', async () => {
    const controller = new AbortController();
    const fixture = backend();
    const wrapped: typeof fetch = async (url, init) => {
      const response = await fixture.fetcher(url, init);
      if (String(url).endsWith(':countTokens')) controller.abort();
      return response;
    };
    const provider = createGeminiGeneralImageProviderBackend({ environment: { GEMINI_API_KEY: 'test-key' }, workerId: 'worker', fetcher: wrapped });
    await expect(provider.propose(request, controller.signal)).rejects.toThrow();
    expect(fixture.fetcher.mock.calls.some(([url]) => String(url).endsWith(':generateContent'))).toBe(false);
  });
  it('enforces the response byte bound while retaining a paid hold', async () => {
    const { provider } = backend(payload({ oversized: 'x'.repeat(512 * 1024) }));
    await expect(provider.propose(request, signal)).rejects.toMatchObject({ reason: 'provider-refused', receipt: { reservedMicros: policy.routine.maxCostMicrosPerCall, usage: null } });
  });
  it('retains JSON schema property names while removing unsupported string constraints', () => {
    expect(geminiResponseSchema({ properties: { pattern: { type: 'string', pattern: '^x$', maxLength: 2 }, maxLength: { type: 'number', minimum: 1 } }, required: ['pattern', 'maxLength'] })).toEqual({ properties: { pattern: { type: 'string' }, maxLength: { type: 'number', minimum: 1 } }, required: ['pattern', 'maxLength'] });
  });
});

const selectionRequest: GeneralImageCollectionSampleModelRequest = {
  selectionId: 'selection-1', routingPolicyId: policy.policyId, model: policy.routine.model, modelCeilingMicros: policy.routine.maxCostMicrosPerCall,
  goal: 'Recolor the chair', visualRequirements: [{ id: 'chair', text: 'Keep the chair shape.' }],
  method: { name: 'Chair recolor', purpose: 'Recolor the visible chair', appliesWhen: 'One visible chair', excludes: 'Hidden chairs', parameters: [] },
  sheet: { dataUrl: 'data:image/png;base64,' + Buffer.from(encodeRgba8Png({ width: 1152, height: 320, data: new Uint8Array(1152 * 320 * 4) })).toString('base64'), width: 1152, height: 320, cells: [0, 1].map(index => ({ index, x: index * 384, y: 0, width: 384, height: 320 })) },
};
const selectionDecision = { kind: 'chosen', chosenIndex: 1, reason: 'The chair is visible.' };
function selectionPayload(decision: unknown = selectionDecision) {
  return payload({ candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text: JSON.stringify(decision) }] } }] });
}
describe('closed Gemini representative selection', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-01T18:00:00Z')); });
  afterEach(() => vi.useRealTimers());
  it('uses one routine generation, one sheet, settled thinking usage and selection identity', async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout');
    try {
      const { provider, fetcher } = backend(selectionPayload());
      const result = await provider.selectRepresentative!(selectionRequest, signal);
      expect(timeoutSpy.mock.calls.map(([ms]) => ms)).toEqual([60_000, 60_000, GENERAL_IMAGE_LIMITS.taskTimeoutMs]);
      expect(result).toMatchObject({ decision: selectionDecision, receipt: { taskId: 'selection-1', intentEpoch: 0, route: 'routine', model: policy.routine.model, reservedMicros: policy.routine.maxCostMicrosPerCall, usage: { outputTokens: 30 } } });
      const calls = fetcher.mock.calls.filter(([url]) => String(url).endsWith(':generateContent'));
      expect(calls).toHaveLength(1);
      const body = JSON.parse(String(calls[0]?.[1]?.body));
      expect(body.contents[0].parts.filter((part: Record<string, unknown>) => part.inlineData)).toHaveLength(1);
      expect(body.tools).toBeUndefined(); expect(body.cachedContent).toBeUndefined();
      expect(body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'LOW', includeThoughts: false });
      expect(body.generationConfig.maxOutputTokens).toBe(policy.maxOutputTokens);
      expect(calls[0]?.[1]?.redirect).toBe('error');
      expect(await provider.status(signal)).toMatchObject({ collectionSelection: { ready: true } });
    } finally {
      timeoutSpy.mockRestore();
    }
  });
  it('returns null only for conclusive invalid decisions with settled accounting', async () => {
    for (const decision of [{ ...selectionDecision, chosenIndex: 42 }, { proposal: { kind: 'finish' } }, { ...selectionDecision, groups: [{ label: 'duplicate', indexes: [0, 0] }] }]) {
      const { provider } = backend(selectionPayload(decision));
      expect(await provider.selectRepresentative!(selectionRequest, signal)).toMatchObject({ decision: null, receipt: { usage: { outputTokens: 30 } } });
    }
  });
  it('refuses uncertain accounting, wrong models, incomplete output and tool calls without synthetic fallback', async () => {
    for (const response of [payload({ usageMetadata: {} }), payload({ modelVersion: 'other' }), payload({ candidates: [{ finishReason: 'MAX_TOKENS' }] }), payload({ candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ functionCall: { name: 'run' } }] } }] })]) {
      const { provider, fetcher } = backend(response);
      await expect(provider.selectRepresentative!(selectionRequest, signal)).rejects.toMatchObject({ receipt: { reservedMicros: policy.routine.maxCostMicrosPerCall } });
      expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith(':generateContent'))).toHaveLength(1);
    }
  });
  it('keeps the full hold for malformed envelopes and oversized responses, while settled invalid JSON is conclusive', async () => {
    const malformedDecision = selectionPayload();
    malformedDecision.candidates[0]!.content.parts[0]!.text = '{';
    expect(await backend(malformedDecision).provider.selectRepresentative!(selectionRequest, signal)).toMatchObject({ decision: null, receipt: { usage: { outputTokens: 30 } } });
    await expect(backend(payload({ oversized: 'x'.repeat(512 * 1024) })).provider.selectRepresentative!(selectionRequest, signal)).rejects.toMatchObject({ receipt: { reservedMicros: policy.routine.maxCostMicrosPerCall, usage: null } });
  });
  it('pins policy, routine model and exact ceiling before counting or generation', async () => {
    for (const change of [{ routingPolicyId: 'stale' }, { model: 'gemini-4-argon' }, { modelCeilingMicros: policy.routine.maxCostMicrosPerCall + 1 }]) {
      const { provider, fetcher } = backend(selectionPayload());
      await expect(provider.selectRepresentative!({ ...selectionRequest, ...change }, signal)).rejects.toThrow();
      expect(fetcher.mock.calls.some(([url]) => /:(?:countTokens|generateContent)$/.test(String(url)))).toBe(false);
    }
  });
  it('stops after token preflight and never dispatches generation', async () => {
    const controller = new AbortController(); const fixture = backend(selectionPayload());
    const fetcher: typeof fetch = async (url, init) => { const response = await fixture.fetcher(url, init); if (String(url).endsWith(':countTokens')) controller.abort(); return response; };
    const provider = createGeminiGeneralImageProviderBackend({ environment: { GEMINI_API_KEY: 'test-key' }, workerId: 'worker', fetcher });
    await expect(provider.selectRepresentative!(selectionRequest, controller.signal)).rejects.toThrow();
    expect(fixture.fetcher.mock.calls.some(([url]) => String(url).endsWith(':generateContent'))).toBe(false);
  });
});

describe('geminiProviderRouting', () => {
const signal = new AbortController().signal;
// Argon had a price until 2026-12-15; the usage shapes below were read while it ran.
const NOVEMBER = Date.parse('2026-11-20T00:00:00Z');
const models = ['gemini-3.8-flash', 'gemini-4-argon', 'gemini-4-carbon'].map(id => ({ name: `models/${id}`, inputTokenLimit: 1_048_576, outputTokenLimit: 32_768, supportedGenerationMethods: ['generateContent', 'countTokens'] }));

describe('Gemini planner routing', () => {
  it('defaults repair routing to the global call ceiling without widening explicit policies or parser bounds', () => {
    expect(createGeminiRoutingPolicy().maxRepairCallsPerTask).toBe(24);
    expect(createGeminiRoutingPolicy({},false).maxRepairCallsPerTask).toBe(24);
    expect(createGeminiRoutingPolicy({maxRepairCallsPerTask:8}).maxRepairCallsPerTask).toBe(8);
    expect(createGeminiRoutingPolicy({maxRepairCallsPerTask:8},false).maxRepairCallsPerTask).toBe(8);
    expect(() => createGeminiRoutingPolicy({maxRepairCallsPerTask:25})).toThrow();
  });
  it('binds one recipient and revision across all four priced routes', () => {
    const policy = createGeminiRoutingPolicy();
    expect(policy.plannerProvider).toBe('gemini');
    expect(policy.plannerAdapterRevision).toBe('gemini-generate-content-v1');
    for (const route of ['routine', 'repair', 'critic', 'expert-critic'] as const) {
      expect(policy[route]).toEqual({ model: 'gemini-4-carbon', maxCostMicrosPerCall: 484_000 });
    }
    expect(Object.isFrozen(policy)).toBe(true);
  });
  it('prices optional per-route overrides at their own ceilings and leaves the default policy identity unchanged', () => {
    const defaults = createGeminiRoutingPolicy();
    expect(createGeminiRoutingPolicy({ model: 'gemini-4-carbon', repairModel: 'gemini-4-carbon', criticModel: 'gemini-4-carbon', expertCriticModel: 'gemini-4-carbon' }).policyId).toBe(defaults.policyId);
    const argon = createGeminiRoutingPolicy({ model: 'gemini-4-argon', criticModel: 'gemini-4-argon' });
    expect(argon.critic).toEqual({ model: 'gemini-4-argon', maxCostMicrosPerCall: 420_000 });
    expect(argon.repair.maxCostMicrosPerCall).toBe(484_000);
    expect(argon.policyId).not.toBe(defaults.policyId);
    const flash = createGeminiRoutingPolicy({ repairModel: 'gemini-3.8-flash', expertCriticModel: 'gemini-3.8-flash' });
    expect(flash.repair).toEqual({ model: 'gemini-3.8-flash', maxCostMicrosPerCall: 158_000 });
    expect(flash['expert-critic']).toEqual({ model: 'gemini-3.8-flash', maxCostMicrosPerCall: 158_000 });
    for (const override of [{ repairModel: 'gemini-9-unpriced' }, { criticModel: 'gpt-6.1-sol' }, { expertCriticModel: 'gemini-2-flash' }]) expect(() => createGeminiRoutingPolicy(override)).toThrow('price');
    expect(createGeminiRoutingPolicy({ criticModel: 'gemini-9-unpriced' }, false)).toEqual(createGeminiRoutingPolicy({}, false));
  });
  it.each([
    ['2026-12-31T23:59:59Z', 4, 0.75, 3.75],
    ['2027-01-02T12:00:00Z', 4, 1.5, 7.5],
    ['2027-01-11T12:00:00Z', 4, 1.5, 7.5],
    ['2027-01-13T12:00:00Z', 5, 1.5, 7.5],
  ])('at %s runs Carbon and Flash, each at its own price, under a ceiling that does not move', (date, carbonInput, flashInput, flashOutput) => {
    const now = Date.parse(date);
    for (const model of ['gemini-4-carbon', 'gemini-3.8-flash']) expect(geminiPlannerPricingReady({ model, repairModel: model }, now)).toBe(true);
    expect(geminiModelCostMicros('gemini-4-carbon', 1_000, 100, now)).toBe(1_000 * carbonInput + 100 * 20);
    expect(geminiModelCostMicros('gemini-3.8-flash', 1_000, 100, now)).toBe(1_000 * flashInput + 100 * flashOutput);
    vi.useFakeTimers(); vi.setSystemTime(now);
    try {
      const { policyId } = createGeminiRoutingPolicy();
      vi.setSystemTime(Date.parse('2026-12-01T00:00:00Z'));
      expect(createGeminiRoutingPolicy().policyId).toBe(policyId);
    } finally { vi.useRealTimers(); }
    for (const model of ['gemini-4-carbon', 'gemini-3.8-flash']) {
      expect(upperGeminiModelCostMicros(model, 64_000, 8192)).toBeGreaterThanOrEqual(geminiModelCostMicros(model, 64_000, 8192, now));
    }
    const usage = { serviceTier: 'standard', promptTokenCount: 1_000, candidatesTokenCount: 100, totalTokenCount: 1_100 };
    expect(parseGeminiProviderUsage(usage, 'gemini-4-carbon', 1_000, 100, now)?.estimatedCostMicros).toBe(1_000 * carbonInput + 100 * 20);
  });
  it('holds cache writes and the 2027 Flash price before they start, so a call in flight at the change is covered', () => {
    expect(upperGeminiModelCostMicros('gemini-4-carbon', 64_000, 8192)).toBe(64_000 * 5 + 8192 * 20);
    expect(upperGeminiModelCostMicros('gemini-3.8-flash', 64_000, 8192)).toBe(64_000 * 1.5 + 8192 * 7.5);
    expect(() => upperGeminiModelCostMicros('unknown', 1, 1)).toThrow();
    expect(() => upperGeminiModelCostMicros('gemini-4-carbon', 64_001, 1)).toThrow();
  });
  it('refuses only a configuration that names a model whose price has ended', () => {
    const lastDay = Date.parse('2026-12-14T23:59:59Z'), after = Date.parse('2026-12-15T00:00:00Z');
    expect(geminiPlannerPricingReady({ criticModel: 'gemini-4-argon' }, lastDay)).toBe(true);
    expect(geminiPlannerPricingReady({ criticModel: 'gemini-4-argon' }, after)).toBe(false);
    expect(geminiPlannerPricingReady({}, after)).toBe(true);
    expect(() => geminiModelCostMicros('gemini-4-argon', 1, 1, after)).toThrow();
    const usage = { serviceTier: 'standard', promptTokenCount: 10, candidatesTokenCount: 1, totalTokenCount: 11 };
    expect(parseGeminiProviderUsage(usage, 'gemini-4-argon', 10, 1, after)).toBeNull();
    for (const now of [Number.NaN, Date.parse('2026-10-31T23:59:59Z')]) expect(geminiPlannerPricingReady({}, now)).toBe(false);
    expect(geminiPlannerPricingReady({ model: 'gemini-9-unpriced' }, after)).toBe(false);
  });
  it('counts thinking and answer once and charges cached input at full standard input price', () => {
    const usage = { serviceTier: 'standard', promptTokenCount: 100, candidatesTokenCount: 10, thoughtsTokenCount: 20, totalTokenCount: 130, cachedContentTokenCount: 50 };
    expect(parseGeminiProviderUsage(usage, 'gemini-4-argon', 100, 30, NOVEMBER)).toEqual({ inputTokens: 100, outputTokens: 30, cachedInputTokens: 50, cacheWriteTokens: 0, estimatedCostMicros: 1000 });
    for (const patch of [{ thoughtsTokenCount: undefined }, { thoughtsTokenCount: null }, { thoughtsTokenCount: 21 }, { totalTokenCount: 131 }, { serviceTier: 'priority' }, { toolUsePromptTokenCount: 1 }, { cachedContentTokenCount: 101 }]) {
      expect(parseGeminiProviderUsage({ ...usage, ...patch }, 'gemini-4-argon', 100, 30, NOVEMBER)).toBeNull();
    }
  });
  it('accepts an absent serviceTier only for gemini-4-argon, and still only on an exact total', () => {
    const argon = { promptTokenCount: 16309, candidatesTokenCount: 257, thoughtsTokenCount: 566, totalTokenCount: 17132 };
    expect(parseGeminiProviderUsage(argon, 'gemini-4-argon', 20_000, 8192, NOVEMBER)).toMatchObject({ inputTokens: 16309, outputTokens: 823 });
    expect(parseGeminiProviderUsage({ ...argon, totalTokenCount: 17133 }, 'gemini-4-argon', 20_000, 8192, NOVEMBER)).toBeNull();
    expect(parseGeminiProviderUsage({ ...argon, serviceTier: 'priority' }, 'gemini-4-argon', 20_000, 8192, NOVEMBER)).toBeNull();
    expect(parseGeminiProviderUsage(argon, 'gemini-4-carbon', 20_000, 8192, NOVEMBER)).toBeNull();
    expect(parseGeminiProviderUsage(argon, 'gemini-3.8-flash', 20_000, 8192, NOVEMBER)).toBeNull();
  });
  it('treats absent thinking as zero only when the reported total proves it', () => {
    const usage = { serviceTier: 'standard', promptTokenCount: 100, candidatesTokenCount: 10 };
    expect(parseGeminiProviderUsage({ ...usage, totalTokenCount: 130 }, 'gemini-4-argon', 100, 30, NOVEMBER)).toBeNull();
    expect(parseGeminiProviderUsage({ ...usage, totalTokenCount: 110 }, 'gemini-4-argon', 100, 30, NOVEMBER)).toEqual({ inputTokens: 100, outputTokens: 10, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 600 });
    const truck = { promptTokenCount: 5836, candidatesTokenCount: 54, totalTokenCount: 5890, promptTokensDetails: [{ modality: 'TEXT', tokenCount: 436 }, { modality: 'IMAGE', tokenCount: 5400 }], serviceTier: 'standard' };
    expect(parseGeminiProviderUsage(truck, 'gemini-3.8-flash', 16_000, 2048, NOVEMBER)).toMatchObject({ inputTokens: 5836, outputTokens: 54, estimatedCostMicros: Math.ceil(5836 * 0.75 + 54 * 3.75) });
  });
  const listed = (...names: string[]) => names.map(id => ({ ...models[0]!, name: `models/${id}` }));
  const resolve = async (catalog: unknown, configuration = {}) => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify(catalog)));
    const newer = vi.fn();
    const policy = await resolveGeminiRoutingPolicy(fetcher, 'test-key', signal, configuration, newer);
    return { policy, newer };
  };
  it('keeps running Carbon when a newer one is listed, and names the newer one', async () => {
    const { policy, newer } = await resolve({ models: listed('gemini-3.8-flash', 'gemini-4-carbon', 'gemini-4.1-carbon', 'gemini-5-carbon', 'gemini-6-carbon-preview') });
    expect(policy).toEqual(createGeminiRoutingPolicy());
    expect(newer.mock.calls).toEqual([['gemini-5-carbon']]);
    expect((await resolve({ models })).newer.mock.calls).toEqual([[null]]);
  });
  it('refuses when Carbon is gone, even with a newer one listed', async () => {
    await expect(resolve({ models: listed('gemini-3.8-flash', 'gemini-5-carbon') })).rejects.toThrow('capabilities unavailable');
    await expect(resolve({ models: listed('gemini-3.8-flash') })).rejects.toThrow('capabilities unavailable');
  });
  it('refuses incomplete pagination and missing token-count support', async () => {
    for (const catalog of [{ models, nextPageToken: 'more' }, { models: models.map(model => ({ ...model, supportedGenerationMethods: ['generateContent'] })) }]) {
      const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify(catalog)));
      await expect(resolveGeminiRoutingPolicy(fetcher, 'test-key', signal)).rejects.toThrow();
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(fetcher.mock.calls[0]?.[1]?.redirect).toBe('error');
    }
  });
  it.each([
    ['gemini-4-carbon', '2027-03-10T00:00:00Z', true, null],
    ['gemini-4-carbon', '2027-03-31T12:00:00Z', true, `gemini-4-carbon prices need a check before 2027-04-01 (1 day left). From that date the engine does not call it. Update ${APP_SHORT_NAME}, or choose another Gemini model.`],
    ['gemini-4-carbon', '2027-04-02T12:00:00Z', false, `gemini-4-carbon has no checked price for today, so the engine does not call it. Update ${APP_SHORT_NAME}, or choose another Gemini model.`],
    ['gemini-3.8-flash', '2027-03-10T00:00:00Z', true, null],
    ['gemini-3.8-flash', '2027-03-31T12:00:00Z', true, `gemini-3.8-flash prices need a check before 2027-04-01 (1 day left). From that date the engine does not call it. Update ${APP_SHORT_NAME}, or choose another Gemini model.`],
    ['gemini-3.8-flash', '2027-04-02T12:00:00Z', false, `gemini-3.8-flash has no checked price for today, so the engine does not call it. Update ${APP_SHORT_NAME}, or choose another Gemini model.`],
  ])('holds %s to its review date at %s', (model, date, ready, notice) => {
    const every = { model, repairModel: model, criticModel: model, expertCriticModel: model }, now = Date.parse(date);
    expect(geminiPlannerPricingReady(every, now)).toBe(ready);
    expect(geminiPlannerPriceReviewNotice(every, now)).toBe(notice);
    if (!ready) expect(() => geminiModelCostMicros(model, 1, 1, now)).toThrow();
  });
  it('warns only about a configured model, in the last three weeks of its price and once it has ended', () => {
    const end = Date.parse('2026-12-15T00:00:00Z'), argon = { criticModel: 'gemini-4-argon' };
    expect(geminiPlannerPriceReviewNotice(argon, end - 22 * 86_400_000)).toBeNull();
    expect(geminiPlannerPriceReviewNotice(argon, end - 20 * 86_400_000)).toContain('gemini-4-argon prices need a check before 2026-12-15 (20 days left)');
    expect(geminiPlannerPriceReviewNotice(argon, end - 3_600_000)).toContain('(1 day left)');
    expect(geminiPlannerPriceReviewNotice(argon, end)).toContain('gemini-4-argon has no checked price for today');
    for (const date of ['2026-12-31', '2027-01-02', '2027-01-13']) expect(geminiPlannerPriceReviewNotice({ criticModel: 'gemini-3.8-flash' }, Date.parse(date))).toBeNull();
  });
});
});
