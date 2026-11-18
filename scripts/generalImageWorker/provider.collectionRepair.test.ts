import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageCollectionRepairModelRequest } from '@/lib/automation/generalImage/collection/collectionRepairTypes';
import { createGeneralImageProviderBackend } from './provider';
import { createGeminiGeneralImageProviderBackend } from './geminiProvider';
import { createRoutingPolicy } from './providerRouting';
import { createGeminiRoutingPolicy } from './geminiProviderRouting';

const proposal = { kind: 'adjust', changes: [{ name: 'amount', value: 0.5 }], reason: null };
function fixture(provider: 'openai' | 'gemini', output: unknown = proposal, patch: Record<string, unknown> = {}) {
  const policy = provider === 'openai' ? createRoutingPolicy('gpt-6.2-sol', 'gpt-6.2-sol') : createGeminiRoutingPolicy();
  const preview = { assetId: 'source', role: 'source' as const, dataUrl: 'data:image/png;base64,AAAA', width: 1, height: 1 };
  const request: GeneralImageCollectionRepairModelRequest = { taskId: 'task', intentEpoch: 0, routingPolicyId: policy.policyId, model: policy.routine.model, modelCeilingMicros: policy.routine.maxCostMicrosPerCall, goal: 'Brighten', visualRequirements: [{ id: 'r1', text: 'Brighten' }], method: { name: 'Light', purpose: 'Brighten', appliesWhen: 'Dark', excludes: '' }, parameters: [{ name: 'amount', min: 0, max: 1, current: 0.2 }], negative: { verdict: 'reject', summary: 'Dark', issues: [] }, previews: { source: preview, rejectedResult: { ...preview, role: 'candidate' } } };
  const fetcher = vi.fn<typeof fetch>(async url => {
    const address = String(url);
    if (address.endsWith('/v1/models')) return new Response(JSON.stringify({ data: ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.1-sol', 'gpt-6.2-sol'].map(id => ({ id })) }));
    if (address.includes('?pageSize=')) return new Response(JSON.stringify({ models: ['gemini-3.8-flash', 'gemini-4-argon', 'gemini-4-carbon'].map(id => ({ name: `models/${id}`, inputTokenLimit: 1048576, outputTokenLimit: 32768, supportedGenerationMethods: ['generateContent', 'countTokens'] })) }));
    if (address.endsWith('/input_tokens')) return new Response(JSON.stringify({ input_tokens: 100 }));
    if (address.endsWith(':countTokens')) return new Response(JSON.stringify({ totalTokens: 100 }));
    return new Response(JSON.stringify(provider === 'openai' ? { model: policy.routine.model, status: 'completed', service_tier: 'default', usage: { input_tokens: 100, output_tokens: 10 }, output_text: JSON.stringify(output), ...patch } : { modelVersion: policy.routine.model, candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text: JSON.stringify(output) }] } }], usageMetadata: { serviceTier: 'standard', promptTokenCount: 100, candidatesTokenCount: 10, thoughtsTokenCount: 0, totalTokenCount: 110 }, ...patch }));
  });
  const backend = provider === 'openai' ? createGeneralImageProviderBackend({ environment: { OPENAI_API_KEY: 'test' }, workerId: 'worker', fetcher }) : createGeminiGeneralImageProviderBackend({ environment: { GEMINI_API_KEY: 'test' }, workerId: 'worker', fetcher });
  return { backend, fetcher, request, policy };
}
describe('fixed collection repair recipients', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-01T18:00:00Z')); });
  afterEach(() => vi.useRealTimers());
  for (const provider of ['openai', 'gemini'] as const) {
    it(`${provider} makes one routine generation with two previews and no tools`, async () => {
      const timeoutSpy = vi.spyOn(AbortSignal, 'timeout');
      try {
        const f = fixture(provider);
        expect(await f.backend.proposeCollectionRepair!(f.request, new AbortController().signal, Date.now() + 240_000)).toMatchObject({ proposal, receipt: { route: 'routine', taskId: 'task', reservedMicros: f.policy.routine.maxCostMicrosPerCall } });
        expect(timeoutSpy.mock.calls.some(([ms]) => ms > 180_000 && ms <= 240_000)).toBe(true);
        const calls = f.fetcher.mock.calls.filter(([url]) => String(url).endsWith('/responses') || String(url).endsWith(':generateContent'));
        expect(calls).toHaveLength(1);
        const body = JSON.parse(String(calls[0]?.[1]?.body));
        expect(body.tools).toBeUndefined();
        expect(body.store).toBe(false);
      } finally {
        timeoutSpy.mockRestore();
      }
    });
    it(`${provider} returns settled schema failure and decline without retry`, async () => {
      for (const output of [{ kind: 'tools' }, { kind: 'decline', changes: [], reason: 'not-numeric' }]) {
        const f = fixture(provider, output);
        const result = await f.backend.proposeCollectionRepair!(f.request, new AbortController().signal, Date.now() + 60000);
        expect(result.proposal).toEqual(output.kind === 'tools' ? null : output);
        expect(result.receipt.usage).not.toBeNull();
        expect(f.fetcher.mock.calls.filter(([url]) => String(url).endsWith('/responses') || String(url).endsWith(':generateContent'))).toHaveLength(1);
      }
    });
    it(`${provider} refuses a changed ceiling before generation`, async () => {
      const f = fixture(provider);
      await expect(f.backend.proposeCollectionRepair!({ ...f.request, modelCeilingMicros: 1 }, new AbortController().signal, Date.now() + 60000)).rejects.toThrow();
      expect(f.fetcher.mock.calls.some(([url]) => String(url).endsWith('/responses') || String(url).endsWith(':generateContent'))).toBe(false);
    });
    it(`${provider} retains paid holds for tools and known overages`, async () => {
      const patches = provider === 'openai' ? [{ output: [{ type: 'function_call', name: 'execute' }] }, { usage: { input_tokens: 100000, output_tokens: 10000 } }] : [{ candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ functionCall: { name: 'execute' } }] } }] }, { usageMetadata: { serviceTier: 'standard', promptTokenCount: 100000, candidatesTokenCount: 10000, thoughtsTokenCount: 1000, totalTokenCount: 111000 } }];
      for (const patch of patches) {
        const f = fixture(provider, proposal, patch);
        await expect(f.backend.proposeCollectionRepair!(f.request, new AbortController().signal, Date.now() + 60000)).rejects.toMatchObject({ receipt: { reservedMicros: f.policy.routine.maxCostMicrosPerCall } });
      }
    });
  }
});
