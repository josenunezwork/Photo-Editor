import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { createGeminiGeneralImageProviderBackend, geminiResponseSchema } from './geminiProvider';
import { createGeminiRoutingPolicy } from './geminiProviderRouting';

const policy = createGeminiRoutingPolicy();
const request: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: 'planner', routingPolicyId: policy.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 210_000, planAllowed: true,
  goal: 'Recolor the chair', assets: [{ id: 'source', name: 'source', role: 'source', width: 1, height: 1 }], journal: [], previews: [], feedback: '', shareEvidence: false, remainingInspections: 4, observations: [], userDirections: [], previousProgram: null, remainingExperiments: 8, imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Recolor the chair.', status: 'open' }], step: 1,
};
const finish = { proposal: { kind: 'finish', outcome: 'partial', summary: 'Need more evidence.', unmet: ['chair detail'] } };
function payload(patch: Record<string, unknown> = {}) {
  return { modelVersion: 'gemini-3.8-flash', candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text: JSON.stringify(finish) }] } }], usageMetadata: { serviceTier: 'standard', promptTokenCount: 100, candidatesTokenCount: 10, thoughtsTokenCount: 20, totalTokenCount: 130 }, ...patch };
}
function backend(result: unknown = payload(), count = 100) {
  const fetcher = vi.fn<typeof fetch>(async url => {
    if (String(url).includes('?pageSize=')) return new Response(JSON.stringify({ models: ['gemini-3.8-flash', 'gemini-4-argon'].map(id => ({ name: `models/${id}`, inputTokenLimit: 1_048_576, outputTokenLimit: 32_768, supportedGenerationMethods: ['generateContent', 'countTokens'] })) }));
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
    expect(body.contents[0].parts).toHaveLength(1);
    expect(call?.[1]?.redirect).toBe('error');
    expect(String(call?.[0])).not.toContain('test-key');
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
