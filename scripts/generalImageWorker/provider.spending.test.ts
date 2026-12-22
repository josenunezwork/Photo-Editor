import { afterEach, expect, it, vi, beforeEach, describe } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageServiceRequest,
  type GeneralImageModelRequest,
  type GeneralImageModelRoutingPolicy,
} from '@/lib/automation/generalImage/types';
import { createGeneralImageProviderBackend } from './provider';
import * as imagePrices from './imagePrices';
import type {
  GeneralImageCollectionRepairModelRequest,
} from '@/lib/automation/generalImage/collection/collectionRepairTypes';
import { createGeminiGeneralImageProviderBackend } from './geminiProvider';
import {
  createRoutingPolicy,
  parseProviderUsage,
  resolveOpenAISol,
  resolveRoutingPolicy,
  upperModelCostMicros,
} from './providerRouting';
import { createGeminiRoutingPolicy } from './geminiProviderRouting';
import { Buffer } from 'node:buffer';
import type {
  GeneralImageCollectionSampleModelRequest,
} from '@/lib/automation/generalImage/collection/collectionSampleSelectionTypes';
import { observedGeneralImageModelCost, reportedGeneralImageModelCost } from './modelObservedCost';
import { createPlannerRoutingPolicy } from './policyIdentity';
import { flattenProviderAlpha } from './providerAlpha';
import { parseGeneralImageModelReceipt } from '@/lib/automation/generalImage/modelRouting';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';

afterEach(() => vi.restoreAllMocks());

const source = { ...encodeGeneralImagePixels(1, 1, new Uint8Array([20, 30, 40, 255]))!, id: 'source', name: 'Photo', role: 'source' as const };
const request: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, prompt: 'Warm the photo', source, mask: null, maxCostMicros: 250_000 };
function fixture(cap = 250_000, inputTokens = 1000, model?: string, usage?: unknown) {
  // Fix the pre-check input estimate so guard boundaries are independent of geometry.
  vi.spyOn(imagePrices, 'openAIImageInputTokenBound').mockReturnValue(inputTokens < 0 ? null : inputTokens);
  const paid = vi.fn(async () => {
    const data = new Uint8Array(1024 * 1024 * 4); for (let i = 3; i < data.length; i += 4) data[i] = 255;
    const b64_json = Buffer.from(encodeRgba8Png({ width: 1024, height: 1024, data })).toString('base64');
    return new Response(JSON.stringify({ data: [{ b64_json }], ...(usage === undefined ? {} : { usage }) }));
  });
  const fetcher = vi.fn<typeof fetch>(async (url) => String(url).endsWith('/input_tokens') ? new Response(JSON.stringify({ input_tokens: inputTokens })) : paid());
  const backend = createGeneralImageProviderBackend({ workerId: 'worker', environment: { OPENAI_API_KEY: 'fixture' }, fetcher, imageService: { maxCostMicrosPerCall: cap, ...(model ? { model } : {}) } });
  return { backend, paid, fetcher };
}
it('refuses an insufficient configured ceiling before any paid image dispatch', async () => {
  const f = fixture(1);
  await expect(f.backend.imageEdit(request, new AbortController().signal)).rejects.toMatchObject({ kind: 'billing', dispatch: 'notSent' });
  expect(f.paid).not.toHaveBeenCalled();
});
it('refuses an insufficient remaining task allowance before any paid image dispatch', async () => {
  const f = fixture();
  await expect(f.backend.imageEdit({ ...request, maxCostMicros: 218719 }, new AbortController().signal)).rejects.toMatchObject({ kind: 'billing', dispatch: 'notSent' });
  expect(f.paid).not.toHaveBeenCalled();
});
it('settles at the trusted request quote when usage is absent', async () => {
  const f = fixture();
  expect(await f.backend.imageEdit(request, new AbortController().signal)).toMatchObject({ chargedMicros: 221_435, reservedMicros: 250_000, costStatus: 'upper-bound' });
  expect(f.paid).toHaveBeenCalledOnce();
});
it.each([[-1, undefined], [1000, 'unreviewed']] as const)('refuses unknown input pricing or model prices (%s, %s)', async (inputTokens, model) => {
  const f = fixture(250_000, inputTokens, model);
  await expect(f.backend.imageEdit(request, new AbortController().signal)).rejects.toMatchObject({ kind: 'input', dispatch: 'notSent' });
  expect(f.paid).not.toHaveBeenCalled();
});
it('prices the whole n=3 request and refuses all three arms together', async () => {
  const f = fixture(218719);
  await expect(f.backend.imageEditMany!(request, 3, new AbortController().signal)).rejects.toMatchObject({ kind: 'billing', dispatch: 'notSent' });
  expect(f.paid).not.toHaveBeenCalled();
});

it('admits an unknown exact input formula under the cap using the conservative pre-check', async () => {
  const f = fixture();
  vi.restoreAllMocks();
  expect(await f.backend.imageEdit(request, new AbortController().signal)).toMatchObject({ chargedMicros: 222_731, reservedMicros: 250_000, costStatus: 'upper-bound' });
  expect(f.paid).toHaveBeenCalledOnce();
});
const usage = { input_tokens: 1500, output_tokens: 1000, total_tokens: 2500, input_tokens_details: { text_tokens: 500, image_tokens: 1000, cached_tokens: 300, cached_tokens_details: { text_tokens: 100, image_tokens: 200 } } };
it('reconciles every token class including cached text and image input to actual spend', async () => {
  const f = fixture(250_000, 1000, undefined, usage);
  expect(await f.backend.imageEdit(request, new AbortController().signal)).toMatchObject({ chargedMicros: 40500, costStatus: 'actual', reservedMicros: 250_000, usage: { textInputTokens: 500, imageInputTokens: 1000, cachedTextInputTokens: 100, cachedImageInputTokens: 200, imageOutputTokens: 1000 } });
});
it.each([null, {}, { ...usage, output_tokens: -1 }, { ...usage, total_tokens: 1 }, { ...usage, output_tokens: 0 }, { input_tokens:0,output_tokens:0,input_tokens_details:{text_tokens:0,image_tokens:0} }])('settles at the trusted request quote for malformed usage %j', async reported => {
  const f = fixture(250_000, 1000, undefined, reported);
  expect(await f.backend.imageEdit(request, new AbortController().signal)).toMatchObject({ chargedMicros: 221_435, reservedMicros: 250_000, costStatus: 'upper-bound' });
});
it('records an over-cap actual amount and stops further paid images in that task', async () => {
  const f = fixture(250_000, 1000, undefined, { ...usage, output_tokens: 10_000, total_tokens: 11_500 });
  expect(await f.backend.imageEdit(request, new AbortController().signal)).toMatchObject({ chargedMicros: 310500, costStatus: 'actual' });
  await expect(f.backend.imageEdit(request, new AbortController().signal)).rejects.toMatchObject({ kind: 'billing', dispatch: 'notSent' });
  expect(f.paid).toHaveBeenCalledOnce();
});
it('uses the lower in-app per-image cap for its reservation while settling at the request quote without usage', async () => {
  const f = fixture(500_000);
  expect(await f.backend.imageEdit(request, new AbortController().signal)).toMatchObject({ reservedMicros: 250_000, chargedMicros: 221_435 });
});

it.each(['invalid-png', 'invalid-count', 'decoder-failure'] as const)('retains actual spend and the over-cap stop after %s', async mode => {
 const f = fixture();
 const reported = { ...usage, output_tokens: 10_000, total_tokens: 11_500 };
 const png = encodeRgba8Png({width:1024,height:1024,data:new Uint8Array(1024*1024*4)});
 const b64_json = mode === 'decoder-failure' ? Buffer.from(png.subarray(0,45)).toString('base64') : 'invalid';
 f.paid.mockResolvedValue(new Response(JSON.stringify({usage:reported,data:mode==='invalid-count'?[]:[{b64_json}]})));
 await expect(f.backend.imageEdit(request,new AbortController().signal)).rejects.toMatchObject({kind:'invalid',dispatch:'sent',receipt:{chargedMicros:310500,reservedMicros:250000,costStatus:'actual',usage:{imageOutputTokens:10000}}});
 await expect(f.backend.imageEdit(request,new AbortController().signal)).rejects.toMatchObject({kind:'billing',dispatch:'notSent'});
 expect(f.paid).toHaveBeenCalledOnce();
});
it('reports zero for every unusable batch image when usage is unusable', async () => {
 const f = fixture(250000,1000,undefined,{...usage,output_tokens:196,total_tokens:1696});
 f.paid.mockImplementation(async()=>new Response(JSON.stringify({usage:{...usage,output_tokens:196,total_tokens:1696},data:[{b64_json:'bad'},{b64_json:'bad'},{b64_json:'bad'}]})));
 await expect(f.backend.imageEditMany!(request,3,new AbortController().signal)).rejects.toMatchObject({receipts:Array.from({length:3},()=>({chargedMicros:0,reservedMicros:250_000,costStatus:'reported',usageStatus:'no-charge-reported'}))});
});
it('allocates every native request charge to a failure receipt before validating any image',async()=>{
 const f=fixture(),reported={...usage,output_tokens:100000,total_tokens:101500};
 f.paid.mockImplementation(async()=>new Response(JSON.stringify({usage:reported,data:[{b64_json:'bad'},{b64_json:'bad'},{b64_json:'bad'}]})));
 await expect(f.backend.imageEditMany!(request,3,new AbortController().signal)).rejects.toMatchObject({receipts:Array.from({length:3},()=>({chargedMicros:1003500,reservedMicros:250000,costStatus:'actual'}))});
 await expect(f.backend.imageEdit(request,new AbortController().signal)).rejects.toMatchObject({kind:'billing',dispatch:'notSent'});
 expect(f.paid).toHaveBeenCalledOnce();
});

describe('provider.collectionRepair', () => {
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
});

describe('provider.collectionSample', () => {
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
});

describe('provider.engineProblem', () => {
  // Stub transports only: nothing leaves the machine and no key is real.
  const timeout = () => { throw new DOMException('The operation was aborted due to timeout', 'TimeoutError'); };
  const unreachable = () => { throw new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } }); };
  const signal = new AbortController().signal;

  function modelRequest(policyId: string): GeneralImageModelRequest {
    return {
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: 'planner', routingPolicyId: policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 5_000_000, planAllowed: true,
      goal: 'Warm the paper', assets: [{ id: 'source', name: 'source', role: 'source', width: 1, height: 1 }], journal: [], previews: [], feedback: '', shareEvidence: false, remainingInspections: 4, observations: [], userDirections: [],
      previousProgram: null, remainingExperiments: 8, imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Warm the paper.', status: 'open' }], step: 1,
    };
  }

  describe('OpenAI planner: no reply is a timeout or an unreachable service, told apart', () => {
    const policy = createRoutingPolicy('gpt-6-luna', 'gpt-6.1-sol');
    const openai = (count: () => Response, turn: () => Response) => createGeneralImageProviderBackend({
      environment: { OPENAI_API_KEY: 'test-key' }, workerId: 'worker-1', model: 'gpt-6-luna', imageService: null,
      fetcher: async url => {
        if (String(url).endsWith('/v1/models')) return new Response(JSON.stringify({ data: [{ id: 'gpt-6-luna' }, { id: 'gpt-6.1-terra' }, { id: 'gpt-6.1-sol' }] }));
        if (String(url).endsWith('/input_tokens')) return count();
        return turn();
      },
    });
    const counted = () => new Response(JSON.stringify({ input_tokens: 100 }));

    it.each([
      ['the token count', timeout, counted, 'timed-out'],
      ['the model request', counted, timeout, 'timed-out'],
      ['the token count', unreachable, counted, 'offline'],
      ['the model request', counted, unreachable, 'offline'],
    ] as const)('%s failing as %s', async (_where, count, turn, kind) => {
      const backend = openai(count, turn);
      await backend.status(signal);
      await expect(backend.propose(modelRequest(policy.policyId), signal)).rejects.toMatchObject({ problem: { kind } });
    });
  });

  describe('Gemini planner: no reply is a timeout or an unreachable service, told apart', () => {
    const policy = createGeminiRoutingPolicy();
    const gemini = (count: () => Response, turn: () => Response) => createGeminiGeneralImageProviderBackend({
      environment: { GEMINI_API_KEY: 'test-key' }, workerId: 'worker',
      fetcher: async url => {
        if (String(url).includes('?pageSize=')) return new Response(JSON.stringify({ models: ['gemini-3.8-flash', 'gemini-4-argon', 'gemini-4-carbon'].map(id => ({ name: `models/${id}`, inputTokenLimit: 1_048_576, outputTokenLimit: 32_768, supportedGenerationMethods: ['generateContent', 'countTokens'] })) }));
        if (String(url).endsWith(':countTokens')) return count();
        return turn();
      },
    });
    const counted = () => new Response(JSON.stringify({ totalTokens: 100 }));

    it.each([
      ['the token count', timeout, counted, 'timed-out'],
      ['the model request', counted, timeout, 'timed-out'],
      ['the token count', unreachable, counted, 'offline'],
      ['the model request', counted, unreachable, 'offline'],
    ] as const)('%s failing as %s', async (_where, count, turn, kind) => {
      const backend = gemini(count, turn);
      await backend.status(signal);
      await expect(backend.propose(modelRequest(policy.policyId), signal)).rejects.toMatchObject({ problem: { kind } });
    });
  });
});

describe('providerRouting', () => {
  const ids = [{ id: 'gpt-6-luna' }, { id: 'gpt-6.1-terra' }, { id: 'gpt-6.1-sol' }, { id: 'gpt-6.2-sol' }];
  // Without a configured model, every route resolves to the newest Sol in the catalog.
  const policy = createRoutingPolicy('gpt-6.2-sol', 'gpt-6.2-sol');
  const request: GeneralImageModelRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: 'planner', routingPolicyId: policy.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 5_000_000, planAllowed: true, goal: 'Repair the image', assets: [{ id: 'source', name: 'source', role: 'source', width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: false, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Repair', status: 'open' }], step: 1 };
  const completed = (model: string) => new Response(JSON.stringify({ model, service_tier: 'default', status: 'completed', output_text: JSON.stringify({ proposal: { kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] } }), usage: { input_tokens: 100, output_tokens: 20, input_tokens_details: { cached_tokens: 10, cache_write_tokens: 80 } } }));

  describe('model routing and provider admission', () => {
    it('defaults repair routing to the global call ceiling while preserving explicit tighter policies', () => {
      expect(policy.maxRepairCallsPerTask).toBe(24);
      const tighter=createRoutingPolicy('gpt-6.1-terra','gpt-6.1-sol',{maxRepairCallsPerTask:8});
      expect(tighter.maxRepairCallsPerTask).toBe(8);
      expect(tighter.policyId).not.toBe(policy.policyId);
      expect(() => createRoutingPolicy('gpt-6.1-terra','gpt-6.1-sol',{maxRepairCallsPerTask:25})).toThrow();
    });
    it('discloses the same repair default and explicit tighter policy before provider readiness', async () => {
      for(const maxRepairCallsPerTask of [undefined,8]){
        const backend=createGeneralImageProviderBackend({environment:{},workerId:'worker',...(maxRepairCallsPerTask===undefined?{}:{maxRepairCallsPerTask})});
        const status=await backend.status(new AbortController().signal);
        expect(status.providerReady).toBe(false);expect(status.modelRouting.maxRepairCallsPerTask).toBe(maxRepairCallsPerTask??24);
      }
    });
    it('binds recipient and reviewed adapter revision even when models and prices match', () => {
      const legacy = createRoutingPolicy('gpt-6.1-terra', 'gpt-6.1-sol', { reasoningEffort: { routine: 'default', critic: 'default' } });
      const { policyId: _id, ...body } = legacy;
      const otherRecipient = createPlannerRoutingPolicy({ ...body, plannerProvider: 'gemini', plannerAdapterRevision: 'gemini-generate-content-v1' });
      expect(otherRecipient.policyId).not.toBe(legacy.policyId);
      expect(createPlannerRoutingPolicy({ ...body }).policyId).toBe(legacy.policyId);
      expect(createPlannerRoutingPolicy({ ...body, routine: { ...body.routine } })).toEqual(legacy);
      expect(Object.isFrozen(otherRecipient)).toBe(true);
      expect(Object.isFrozen(otherRecipient.routine)).toBe(true);
      expect(() => createPlannerRoutingPolicy({ ...body, plannerAdapterRevision: 'gemini-generate-content-v1' })).toThrow();
    });
    it('prices worst-case cache writes within advertised ceilings', () => {
      expect(upperModelCostMicros('gpt-6-luna', 64000, 8192)).toBe(20096);
      expect(upperModelCostMicros('gpt-6.1-terra', 64000, 8192)).toBe(200960);
      expect(upperModelCostMicros('gpt-6.1-sol', 64000, 8192)).toBe(401920);
      expect(upperModelCostMicros('gpt-6.2-sol', 64000, 8192)).toBe(241920);
      for (const route of ['routine', 'repair', 'critic', 'expert-critic'] as const) expect(policy[route].maxCostMicrosPerCall).toBe(250000);
    });
    it('prices the live Sol usage by input, cache write and output tokens', () => {
      const details = { cached_tokens: 0, cache_write_tokens: 5055, cache_write_tokens_details: { ttl_12h_tokens: 0, ttl_30m_tokens: 5055 } };
      const usage = { input_tokens: 8853, input_tokens_details: details, output_tokens: 186, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 9039 };
      expect(parseProviderUsage(usage, 'gpt-6.2-sol', 8853, 8192)).toEqual({
        inputTokens: 8853, outputTokens: 186, cachedInputTokens: 0, cacheWriteTokens: 5055, estimatedCostMicros: 22094,
      });
      expect(parseProviderUsage({ ...usage, input_tokens_details: { ...details, cached_tokens: 1000 } }, 'gpt-6.2-sol', 8853, 8192))
        .toMatchObject({ estimatedCostMicros: 20194 });
      expect(parseProviderUsage({ ...usage, input_tokens_details: { ...details, cache_write_tokens_details: { ttl_12h_tokens: 5055, ttl_30m_tokens: 0 } } }, 'gpt-6.2-sol', 8853, 8192))
        .toBeNull();
    });
    it('refuses dispatch when the allowance covers ordinary input but cannot cover possible cache writes', async () => {
      const fetcher = vi.fn<typeof fetch>(async url => {
        if (String(url).endsWith('/models')) return Response.json({ data: ids });
        if (String(url).endsWith('/input_tokens')) return Response.json({ input_tokens: 8853 });
        return completed('gpt-6.2-sol');
      });
      const backend = createGeneralImageProviderBackend({ environment: { OPENAI_API_KEY: 'test-key' }, fetcher, workerId: 'worker' });
      await expect(backend.propose({ ...request, maxModelCostMicros: 99_626 }, new AbortController().signal))
        .rejects.toMatchObject({ refusalCause: 'allowance-exhausted' });
      expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/responses'))).toBe(false);
    });
    it('refuses a receipt-bearing request issued under a different recipient policy', async () => {
      const { policyId: _id, ...body } = createRoutingPolicy('gpt-6.1-terra', 'gpt-6.1-sol', { reasoningEffort: { routine: 'default', critic: 'default' } });
      const other = createPlannerRoutingPolicy({ ...body, plannerProvider: 'gemini', plannerAdapterRevision: 'gemini-generate-content-v1' });
      const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ data: ids })));
      const backend = createGeneralImageProviderBackend({ environment: { OPENAI_API_KEY: 'test-key' }, fetcher, workerId: 'worker' });
      await expect(backend.propose({ ...request, routingPolicyId: other.policyId }, new AbortController().signal)).rejects.toMatchObject({ reason: 'provider-refused' });
      expect(fetcher).toHaveBeenCalledTimes(1);
    });
    it('keeps the priced Sol while it is listed beside a newer one without a price, and reports the newer one', async () => {
      const urls: string[] = [];
      const fetcher = vi.fn<typeof fetch>(async (url, init) => {
        urls.push(`${String(url)} ${String(init?.body ?? '')}`);
        if (String(url).endsWith('/models')) return Response.json({ data: [...ids, { id: 'gpt-7-sol' }] });
        return String(url).endsWith('/input_tokens') ? Response.json({ input_tokens: 100 }) : completed('gpt-6.2-sol');
      });
      const backend = createGeneralImageProviderBackend({ environment: { OPENAI_API_KEY: 'test-key' }, fetcher, workerId: 'worker' });
      const status = await backend.status(new AbortController().signal);
      expect(status).toMatchObject({ providerReady: true, newerModels: ['gpt-7-sol'] });
      expect(status.modelRouting).toEqual(policy);
      expect((await backend.propose(request, new AbortController().signal)).receipt.model).toBe('gpt-6.2-sol');
      expect(urls.filter(url => url.includes('gpt-7'))).toEqual([]);
    });
    it('refuses when only an unpriced newer Sol and an older priced one are left', async () => {
      const fetcher = vi.fn<typeof fetch>(async () => Response.json({ data: [...ids.filter(({ id }) => id !== 'gpt-6.2-sol'), { id: 'gpt-7-sol' }] }));
      await expect(resolveRoutingPolicy(fetcher, 'test-key', new AbortController().signal)).rejects.toThrow('price');
      expect(resolveOpenAISol(['gpt-7-sol'])).toBeNull();
      expect(resolveOpenAISol(ids.map(({ id }) => id))).toEqual({ model: 'gpt-6.2-sol', newerModel: null });
    });
    it('routes bounded planning and method repair to the newest Sol using the pinned policy, with one catalog lookup', async () => {
      const outbound: Array<{ endpoint: string; body: Record<string, unknown> }> = [];
      const fetcher = vi.fn<typeof fetch>(async (url, init) => {
        const endpoint = String(url);
        const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
        outbound.push({ endpoint, body });
        if (endpoint.endsWith('/models')) return new Response(JSON.stringify({ data: ids }));
        if (endpoint.endsWith('/input_tokens')) return new Response(JSON.stringify({ input_tokens: 100 }));
        return completed(String(body.model));
      });
      const backend = createGeneralImageProviderBackend({ environment: { OPENAI_API_KEY: 'test-key' }, fetcher, workerId: 'worker' });
      expect((await backend.status(new AbortController().signal)).modelRouting).toEqual(policy);
      const routine = await backend.propose(request, new AbortController().signal);
      const repair = await backend.propose({ ...request, routing: { route: 'repair', reason: 'execution-failure' } }, new AbortController().signal);
      expect(routine.receipt).toMatchObject({ model: 'gpt-6.2-sol', route: 'routine', reservedMicros: 82170 });
      expect(repair.receipt).toMatchObject({ model: 'gpt-6.2-sol', route: 'repair', reservedMicros: 82170 });
      const generated = outbound.filter(x => x.endpoint.endsWith('/responses'));
      expect(generated.map(x => x.body.model)).toEqual(['gpt-6.2-sol', 'gpt-6.2-sol']);
      expect(generated.every(x => x.body.service_tier === 'default')).toBe(true);
      expect(JSON.stringify(generated)).not.toContain('execution-failure');
      expect(outbound.filter(x => x.endpoint.endsWith('/models'))).toHaveLength(1);
      await expect(backend.propose({ ...request, role: 'critic', routing: { route: 'repair', reason: 'execution-failure' } }, new AbortController().signal)).rejects.toMatchObject({ reason: 'provider-refused' });
    });
    it('retries a transient catalog failure within the same lookup and caches the successful policy', async () => {
      let attempts = 0;
      const fetcher = vi.fn<typeof fetch>(async () => {
        attempts += 1;
        return attempts === 1 ? new Response('', { status: 503 }) : new Response(JSON.stringify({ data: ids }));
      });
      const backend = createGeneralImageProviderBackend({ environment: { OPENAI_API_KEY: 'test-key' }, fetcher, workerId: 'worker' });
      expect((await backend.status(new AbortController().signal)).providerReady).toBe(true);
      expect((await backend.status(new AbortController().signal)).modelRouting).toEqual(policy);
      expect((await backend.status(new AbortController().signal)).modelRouting).toEqual(policy);
      expect(fetcher).toHaveBeenCalledTimes(2);
    });
    it('rechecks only after a model-not-found response and never retries generation', async () => {
      let catalogs = 0; let generations = 0;
      const fetcher: typeof fetch = async (url) => {
        if (String(url).endsWith('/models')) { catalogs++; return new Response(JSON.stringify({ data: ids })); }
        if (String(url).endsWith('/input_tokens')) return new Response(JSON.stringify({ input_tokens: 100 }));
        generations++; return new Response(JSON.stringify({ error: { code: 'model_not_found' } }), { status: 404 });
      };
      const backend = createGeneralImageProviderBackend({ environment: { OPENAI_API_KEY: 'test-key' }, fetcher, workerId: 'worker' });
      expect((await backend.status(new AbortController().signal)).providerReady).toBe(true);
      await expect(backend.propose(request, new AbortController().signal)).rejects.toMatchObject({ reason: 'provider-refused', receipt: null });
      expect(generations).toBe(1);
      expect((await backend.status(new AbortController().signal)).providerReady).toBe(true);
      expect(catalogs).toBe(2);
    });
    it('allows another catalog waiter to complete when one caller cancels', async () => {
      let release!: () => void; let announce!: () => void;
      const started = new Promise<void>(resolve => { announce = resolve; });
      const gate = new Promise<void>(resolve => { release = resolve; });
      const fetcher = vi.fn<typeof fetch>(async () => { announce(); await gate; return new Response(JSON.stringify({ data: ids })); });
      const backend = createGeneralImageProviderBackend({ environment: { OPENAI_API_KEY: 'test-key' }, fetcher, workerId: 'worker' });
      const a = new AbortController(); const b = new AbortController();
      const first = backend.status(a.signal); const second = backend.status(b.signal);
      await started; a.abort();
      await expect(first).rejects.toMatchObject({ name: 'AbortError' });
      release(); expect((await second).modelRouting).toEqual(policy);
      expect(fetcher).toHaveBeenCalledTimes(1);
    });
    it('cancels pending catalog transport after its final waiter is aborted', async () => {
      let entered!: () => void; let observedSignal: AbortSignal | null | undefined;
      const started = new Promise<void>(resolve => { entered = resolve; });
      const fetcher: typeof fetch = async (_url, init) => {
        observedSignal = init?.signal; entered();
        return await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
        });
      };
      const backend = createGeneralImageProviderBackend({ environment: { OPENAI_API_KEY: 'test-key' }, fetcher, workerId: 'worker' });
      const abort = new AbortController(); const pending = backend.status(abort.signal);
      await started; abort.abort(); await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
      expect(observedSignal?.aborted).toBe(true);
    });
    it('does not dispatch after cancellation during input-token preflight', async () => {
      let release!: () => void; let signalCount!: () => void;
      const entered = new Promise<void>(resolve => { signalCount = resolve; });
      const gate = new Promise<void>(resolve => { release = resolve; });
      let generated = 0;
      const fetcher: typeof fetch = async (url) => {
        if (String(url).endsWith('/models')) return new Response(JSON.stringify({ data: ids }));
        if (String(url).endsWith('/input_tokens')) { signalCount(); await gate; return new Response(JSON.stringify({ input_tokens: 100 })); }
        generated++; return completed('gpt-6.2-sol');
      };
      const backend = createGeneralImageProviderBackend({ environment: { OPENAI_API_KEY: 'test-key' }, fetcher, workerId: 'worker' });
      const abort = new AbortController();
      const pending = backend.propose(request, abort.signal);
      await entered; abort.abort(); release();
      await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
      expect(generated).toBe(0);
    });
    it('checks absolute deadline after preflight even if its abort timer has not fired', async () => {
      let now = 1000; let generated = 0;
      const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
      const fetcher: typeof fetch = async (url) => {
        if (String(url).endsWith('/models')) return new Response(JSON.stringify({ data: ids }));
        if (String(url).endsWith('/input_tokens')) { now = 2000; return new Response(JSON.stringify({ input_tokens: 100 })); }
        generated++; return completed('gpt-6.2-sol');
      };
      try {
        const backend = createGeneralImageProviderBackend({ environment: { OPENAI_API_KEY: 'test-key' }, fetcher, workerId: 'worker' });
        await expect(backend.propose(request, new AbortController().signal, 1500)).rejects.toMatchObject({ name: 'AbortError' });
        expect(generated).toBe(0);
      } finally { clock.mockRestore(); }
    });
    it('retains the ceiling for missing tier and refuses an unexpected fast tier', async () => {
      const make = (serviceTier: string | undefined) => {
        const fetcher: typeof fetch = async (url) => {
          if (String(url).endsWith('/models')) return new Response(JSON.stringify({ data: ids }));
          if (String(url).endsWith('/input_tokens')) return new Response(JSON.stringify({ input_tokens: 100 }));
          return new Response(JSON.stringify({ model: 'gpt-6.2-sol', ...(serviceTier ? { service_tier: serviceTier } : {}), status: 'completed', output_text: JSON.stringify({ proposal: { kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] } }), usage: { input_tokens: 100, output_tokens: 20 } }));
        };
        return createGeneralImageProviderBackend({ environment: { OPENAI_API_KEY: 'test-key' }, fetcher, workerId: 'worker' });
      };
      expect((await make(undefined).propose(request, new AbortController().signal)).receipt.reservedMicros).toBe(policy.routine.maxCostMicrosPerCall);
      await expect(make('priority').propose(request, new AbortController().signal)).rejects.toMatchObject({ reason: 'provider-refused', receipt: null });
    });
    it('does not reconcile an unverified or over-limit provider usage record', async () => {
      const fetcher: typeof fetch = async (url) => {
        if (String(url).endsWith('/models')) return new Response(JSON.stringify({ data: ids }));
        if (String(url).endsWith('/input_tokens')) return new Response(JSON.stringify({ input_tokens: 100 }));
        return new Response(JSON.stringify({ model: 'gpt-6.2-sol', status: 'completed', output_text: '{}', usage: { input_tokens: 101, output_tokens: 1 } }));
      };
      const backend = createGeneralImageProviderBackend({ environment: { OPENAI_API_KEY: 'test-key' }, fetcher, workerId: 'worker' });
      await expect(backend.propose(request, new AbortController().signal)).rejects.toMatchObject({ reason: 'provider-refused', receipt: null });
    });
    it('resolves a separate OpenAI criticModel on critic and expert-critic routes', async () => {
      const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ data: ids })));
      const split = await resolveRoutingPolicy(fetcher, 'test-key', new AbortController().signal, {
        model: 'gpt-6.1-terra',
        criticModel: 'gpt-6.2-sol',
      });
      expect(split.routine.model).toBe('gpt-6.1-terra');
      expect(split.critic.model).toBe('gpt-6.2-sol');
      expect(split['expert-critic'].model).toBe('gpt-6.2-sol');
      await expect(resolveRoutingPolicy(fetcher, 'test-key', new AbortController().signal, { criticModel: 'gpt-unknown' })).rejects.toThrow('critic model');
    });
  });
});

describe('providerAlpha', () => {
  it('preserves the opaque buffer byte for byte and leaves its carrier untouched', () => {
    const candidate = Uint8Array.from([1, 9, 35, 255, 72, 240, 193, 255]);
    const before = candidate.slice(), carrier = new Uint8Array(8).fill(7);
    expect(flattenProviderAlpha(candidate, carrier)).toBe(0);
    expect(candidate).toEqual(before);
    expect(carrier).toEqual(new Uint8Array(8).fill(7));
  });

  it('resolves zero, fractional and nearly opaque straight alpha without mutating the uploaded carrier', () => {
    const carrier = Uint8Array.from([200, 100, 50, 255, 200, 100, 50, 255, 200, 100, 50, 255]);
    const before = carrier.slice();
    const candidate = Uint8Array.from([255, 0, 255, 0, 100, 200, 150, 128, 100, 200, 150, 254]);
    expect(flattenProviderAlpha(candidate, carrier)).toBe(3);
    expect(candidate).toEqual(Uint8Array.from([200, 100, 50, 255, 150, 150, 100, 255, 100, 200, 150, 255]));
    expect(carrier).toEqual(before);
  });

  it('refuses mismatched carrier lengths before writing pixels', () => {
    const candidate = Uint8Array.from([1, 2, 3, 0]);
    expect(() => flattenProviderAlpha(candidate, new Uint8Array(8))).toThrow('dimensions');
    expect(candidate).toEqual(Uint8Array.from([1, 2, 3, 0]));
  });
});

describe('modelObservedCost', () => {
  const policy:GeneralImageModelRoutingPolicy={policyId:'a'.repeat(64),plannerProvider:'gemini',plannerAdapterRevision:'gemini-generate-content-v1',routine:{model:'routine',maxCostMicrosPerCall:50},repair:{model:'repair',maxCostMicrosPerCall:50},critic:{model:'critic',maxCostMicrosPerCall:50},'expert-critic':{model:'expert',maxCostMicrosPerCall:50},maxRepairCallsPerTask:8,maxConcurrentModelCalls:4,maxInputTokens:64000,maxOutputTokens:8192};
  const request={taskId:'task',intentEpoch:0,routing:{route:'routine' as const,reason:'routine' as const}};
  const receipt={taskId:'task',intentEpoch:0,policyId:policy.policyId,route:'routine' as const,model:'routine',reservedMicros:50,usage:{inputTokens:10,outputTokens:10,cachedInputTokens:0,cacheWriteTokens:0,estimatedCostMicros:75}};
  describe('model accounting after execution token refusal',()=>{
   it('retains settled amounts and over-ceiling costs beside recovered diagnostics', () => {
    const proposalDiagnostics = [{ path: 'proposal.reframe.expand', reason: 'incompatible-fields' }];
    const value = { ...receipt, proposalDiagnostics };
    expect(reportedGeneralImageModelCost(value, request, policy, 50)).toBe(75);
    expect(observedGeneralImageModelCost(value, request, policy, 50)).toBe(75);
    expect(reportedGeneralImageModelCost({ ...value, usage: { ...value.usage, estimatedCostMicros: 0 } }, request, policy, 50)).toBe(0);
    expect(reportedGeneralImageModelCost({ ...value, proposalDiagnostics: [{ path: 'proposal.secretKey', reason: 'invalid-value' }] }, request, policy, 50)).toBeNull();
   });
   it.each([{inputTokens:64001,outputTokens:10},{inputTokens:10,outputTokens:8193}])('retains full observed cost for over-limit usage %j',tokens=>{const value={...receipt,usage:{...receipt.usage,...tokens}};expect(parseGeneralImageModelReceipt(value)).toBeNull();expect(observedGeneralImageModelCost(value,request,policy,50)).toBe(75);const error=new GeneralImageModelTurnError('provider-refused',value);expect(observedGeneralImageModelCost(error.receipt,request,policy,50)).toBe(75);});
   it('retains safe known amounts beyond ordinary receipt bounds without clamping',()=>{expect(observedGeneralImageModelCost({...receipt,usage:{...receipt.usage,inputTokens:100000000,estimatedCostMicros:100000001}},request,policy,50)).toBe(100000001);});
   it('keeps the full conservative ceiling for foreign identity or invalid accounting',()=>{for(const value of [{...receipt,taskId:'foreign'},{...receipt,intentEpoch:1},{...receipt,policyId:'b'.repeat(64)},{...receipt,route:'critic'},{...receipt,model:'other'},{...receipt,reservedMicros:49},{...receipt,usage:{...receipt.usage,inputTokens:-1}},{...receipt,usage:{...receipt.usage,estimatedCostMicros:NaN}},{...receipt,usage:{...receipt.usage,cachedInputTokens:11}},{...receipt,usage:{...receipt.usage,estimatedCostMicros:Number.MAX_SAFE_INTEGER+1}}])expect(observedGeneralImageModelCost(value,request,policy,50)).toBe(50);});
  });
});
