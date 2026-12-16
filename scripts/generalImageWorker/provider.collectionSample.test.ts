import { Buffer } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import type { GeneralImageCollectionSampleModelRequest } from '@/lib/automation/generalImage/collection/collectionSampleSelectionTypes';
import { createGeneralImageProviderBackend } from './provider';
import { createGeminiGeneralImageProviderBackend } from './geminiProvider';
import { createRoutingPolicy } from './providerRouting';
import { createGeminiRoutingPolicy } from './geminiProviderRouting';
import { observedGeneralImageModelCost } from './modelObservedCost';

const signal = new AbortController().signal;
const chosen = { kind: 'chosen', chosenIndex: 1, reason: 'Visible detail' };
function fixture(provider: 'openai' | 'gemini', decision: unknown = chosen, patch: Record<string, unknown> = {}, gemini: { model?: string } = {}) {
  const policy = provider === 'openai' ? createRoutingPolicy('gpt-6.2-sol', 'gpt-6.2-sol') : createGeminiRoutingPolicy(gemini);
  const request: GeneralImageCollectionSampleModelRequest = { selectionId: 'private-selection', routingPolicyId: policy.policyId, model: policy.routine.model, modelCeilingMicros: policy.routine.maxCostMicrosPerCall, sampleContext: { kind: 'collection-sample' }, goal: 'Recolor chair', visualRequirements: [], method: { name: 'Recolor', purpose: 'Change paint', appliesWhen: 'Visible chair', excludes: '', parameters: [] }, sheet: { dataUrl: 'data:image/png;base64,' + Buffer.from(encodeRgba8Png({ width: 1152, height: 320, data: new Uint8Array(1152 * 320 * 4) })).toString('base64'), width: 1152, height: 320, cells: [0, 1].map(index => ({ index, x: index * 384, y: 0, width: 384, height: 320 })) } };
  const fetcher = vi.fn<typeof fetch>(async url => {
    const address = String(url);
    if (address.endsWith('/v1/models')) return new Response(JSON.stringify({ data: ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.1-sol', 'gpt-6.2-sol'].map(id => ({ id })) }));
    if (address.includes('?pageSize=')) return new Response(JSON.stringify({ models: ['gemini-3.8-flash', 'gemini-4-argon', 'gemini-4-carbon'].map(id => ({ name: `models/${id}`, inputTokenLimit: 1048576, outputTokenLimit: 32768, supportedGenerationMethods: ['generateContent', 'countTokens'] })) }));
    if (address.endsWith('/input_tokens')) return new Response(JSON.stringify({ input_tokens: 100 }));
    if (address.endsWith(':countTokens')) return new Response(JSON.stringify({ totalTokens: 100 }));
    return new Response(JSON.stringify(provider === 'openai' ? { model: policy.routine.model, status: 'completed', service_tier: 'default', usage: { input_tokens: 100, output_tokens: 10 }, output_text: JSON.stringify(decision), ...patch } : { modelVersion: policy.routine.model, candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text: JSON.stringify(decision) }] } }], usageMetadata: { serviceTier: 'standard', promptTokenCount: 100, candidatesTokenCount: 10, thoughtsTokenCount: 0, totalTokenCount: 110 }, ...patch }));
  });
  const backend = provider === 'openai' ? createGeneralImageProviderBackend({ environment: { OPENAI_API_KEY: 'test' }, workerId: 'worker', fetcher }) : createGeminiGeneralImageProviderBackend({ environment: { GEMINI_API_KEY: 'test' }, workerId: 'worker', fetcher, ...gemini });
  const generations = () => fetcher.mock.calls.filter(([url]) => String(url).endsWith('/responses') || String(url).endsWith(':generateContent'));
  return { backend, fetcher, request, policy, generations };
}
describe('bounded collection sample selection transport', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-01T18:00:00Z')); });
  afterEach(() => vi.useRealTimers());
  for (const provider of ['openai', 'gemini'] as const) {
    it(`${provider} requires ready policy before a sample can dispatch`, async () => {
      const f = fixture(provider);
      await expect(f.backend.selectRepresentative!(f.request, signal)).rejects.toThrow();
      expect(f.fetcher).not.toHaveBeenCalled();
      expect(await f.backend.status(signal)).toMatchObject({ collectionSelection: { version: 'general-image-collection-sample-trial-v1', ready: true } });
      const catalogCalls = f.fetcher.mock.calls.length;
      expect(await f.backend.selectRepresentative!(f.request, signal)).toMatchObject({ decision: chosen, receipt: { taskId: 'private-selection', route: 'routine' } });
      expect(f.fetcher.mock.calls.length).toBe(catalogCalls + 2);
      expect(f.generations()).toHaveLength(1);
      const body = String(f.generations()[0]?.[1]?.body);
      expect(body).toContain('Only a bounded sample');
      expect(body).not.toContain('private-selection');
      expect(JSON.parse(body).tools).toBeUndefined();
    });
    it(`${provider} preserves uncertainty separately from unsupported and schema failure`, async () => {
      for (const decision of [{ kind: 'uncertain', chosenIndex: null, reason: 'Cannot infer compatibility' }, { kind: 'unsupported', chosenIndex: null, reason: 'Method does not apply' }, { kind: 'chosen', chosenIndex: 99, reason: 'Invalid index' }]) {
        const f = fixture(provider, decision); await f.backend.status(signal);
        const result = await f.backend.selectRepresentative!(f.request, signal);
        expect(result.decision?.kind ?? null).toBe(decision.kind === 'chosen' ? null : decision.kind);
        expect(result.receipt.usage).not.toBeNull();
        expect(f.generations()).toHaveLength(1);
      }
    });
    it(`${provider} blocks malformed explicit uncertainty without fallback`, async () => {
      const f = fixture(provider, { kind: 'uncertain', chosenIndex: 1, reason: 'Uncertain' }); await f.backend.status(signal);
      await expect(f.backend.selectRepresentative!(f.request, signal)).rejects.toMatchObject({ receipt: { reservedMicros: f.policy.routine.maxCostMicrosPerCall } });
      expect(f.generations()).toHaveLength(1);
    });
    it(`${provider} retains known token overages for parent observed-cost accounting`, async () => {
      const patch = provider === 'openai' ? { usage: { input_tokens: 100000, output_tokens: 10000 } } : { usageMetadata: { serviceTier: 'standard', promptTokenCount: 100000, candidatesTokenCount: 10000, thoughtsTokenCount: 1000, totalTokenCount: 111000 } };
      const f = fixture(provider, chosen, patch); await f.backend.status(signal);
      let receipt: unknown;
      try { await f.backend.selectRepresentative!(f.request, signal); } catch (error) { receipt = (error as { receipt: unknown }).receipt; }
      const observed = observedGeneralImageModelCost(receipt, { taskId: f.request.selectionId, intentEpoch: 0, routing: { route: 'routine', reason: 'routine' } }, f.policy, f.request.modelCeilingMicros);
      expect(observed).toBe(provider === 'openai' ? 350000 : 620000);
      expect(observed).toBeGreaterThan(f.request.modelCeilingMicros);
      expect(f.generations()).toHaveLength(1);
    });
    it(`${provider} rejects changed routing identity and exact ceiling without generation`, async () => {
      for (const change of [{ model: 'changed' }, { routingPolicyId: 'b'.repeat(64) }, { modelCeilingMicros: 1 }]) {
        const f = fixture(provider); await f.backend.status(signal);
        await expect(f.backend.selectRepresentative!({ ...f.request, ...change }, signal)).rejects.toThrow();
        expect(f.generations()).toHaveLength(0);
      }
    });
  }
  it('stops choosing samples with a Gemini model after one reply names another', async () => {
    const f = fixture('gemini', chosen, { modelVersion: 'gemini-5-carbon' });
    await f.backend.status(signal);
    await expect(f.backend.selectRepresentative!(f.request, signal)).rejects.toMatchObject({ refusalCause: 'model-replaced', receipt: { usage: null } });
    await expect(f.backend.selectRepresentative!(f.request, signal)).rejects.toMatchObject({ refusalCause: 'model-replaced', receipt: null });
    expect(f.generations()).toHaveLength(1);
  });
  it('keeps the whole hold when the model price ends while an over-limit call is in flight', async () => {
    vi.setSystemTime(new Date('2026-12-14T23:59:59Z'));
    const usageMetadata = { serviceTier: 'standard', promptTokenCount: 100000, candidatesTokenCount: 10000, totalTokenCount: 110000 };
    const f = fixture('gemini', chosen, { usageMetadata }, { model: 'gemini-4-argon' });
    const answer = f.fetcher.getMockImplementation()!;
    f.fetcher.mockImplementation(async (url, init) => {
      const response = await answer(url, init);
      if (String(url).endsWith(':generateContent')) vi.setSystemTime(new Date('2026-12-15T00:00:01Z'));
      return response;
    });
    await f.backend.status(signal);
    await expect(f.backend.selectRepresentative!(f.request, signal)).rejects.toMatchObject({ receipt: { reservedMicros: 420_000, usage: null } });
    expect(f.generations()).toHaveLength(1);
  });
});
