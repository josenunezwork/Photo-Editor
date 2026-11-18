import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageWorkerClient } from './client';
import { GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION as revision, GeneralImageImageServiceError } from './errors';
import { encodeGeneralImagePixels } from './pixels';
import { GENERAL_IMAGE_LOCAL_CRITIC_FEATURE } from './localCriticTypes';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { READY_MODEL_CALL_CAPACITY } from '@/test/generalImageStatusFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageExperimentRequest, type GeneralImageModelRequest, type GeneralImageServiceRequest } from './types';
const pixels = encodeGeneralImagePixels(1, 1, new Uint8Array([10, 20, 30, 1]))!;
const input: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, prompt: 'Change the wall', source: { ...pixels, id: 'source', name: 'Source', role: 'source' }, mask: null, maxCostMicros: 1000 };
const failure = { code: 'image-service-failed', kind: 'invalid', dispatch: 'sent' };
const diagnostic = { revision, reason: 'image-geometry', expectedWidth: 1, expectedHeight: 1, observedWidth: 2, observedHeight: 1 };
const uri = `http://127.0.0.1:48732#${'a'.repeat(64)}`;
afterEach(() => vi.unstubAllGlobals());
describe('image-edit-only response diagnostic negotiation', () => {
  it('uses one opted-in POST with unchanged body and retains closed failure metadata', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ ...failure, diagnostic }), { status: 422 })); vi.stubGlobal('fetch', fetcher);
    const client = createGeneralImageWorkerClient(uri);
    await expect(client.imageEdit(input, new AbortController().signal)).rejects.toMatchObject({ name: 'GeneralImageImageServiceError', kind: 'invalid', dispatch: 'sent', diagnostic });
    expect(fetcher).toHaveBeenCalledOnce();
    const [url, options] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`http://127.0.0.1:48732/v1/image-edit?features=${revision}`);
    expect(options.method).toBe('POST'); expect(options.body).toBe(JSON.stringify(input)); expect(JSON.parse(options.body as string)).not.toHaveProperty('features');
    expect(options.redirect).toBe('error'); expect(options.credentials).toBe('omit');
  });
  it('accepts diagnostic-free legacy failures and legacy successes without retrying or resending', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const oldFailure = vi.fn(async () => new Response(JSON.stringify(failure), { status: 422 })); vi.stubGlobal('fetch', oldFailure);
    const client = createGeneralImageWorkerClient(uri);
    const error = await client.imageEdit(input, new AbortController().signal).catch(value => value as unknown);
    expect(error).toBeInstanceOf(GeneralImageImageServiceError); expect(error).not.toHaveProperty('diagnostic'); expect(oldFailure).toHaveBeenCalledOnce();
    const result = { pixels, summary: 'Changed', measurements: {}, chargedMicros: 1000, costStatus: 'upper-bound' };
    const oldSuccess = vi.fn(async () => new Response(JSON.stringify(result))); vi.stubGlobal('fetch', oldSuccess);
    expect(await client.imageEdit(input, new AbortController().signal)).toEqual(result); expect(oldSuccess).toHaveBeenCalledOnce();
  });
  it('asks for the local critic only after the worker status advertised it, so an older worker keeps its exact feature match', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const status = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, modelCallCapacity: READY_MODEL_CALL_CAPACITY };
    const result = { pixels, summary: 'Changed', measurements: {}, chargedMicros: 1000, costStatus: 'upper-bound' };
    for (const [advertised, expected] of [[false, `features=${revision}`], [true, `features=${revision},${GENERAL_IMAGE_LOCAL_CRITIC_FEATURE}`]] as const) {
      const fetcher = vi.fn(async (url: string) => new Response(JSON.stringify(url.includes('/v1/status') ? { ...status, ...(advertised && url.includes(GENERAL_IMAGE_LOCAL_CRITIC_FEATURE) ? { localCritic: { version: GENERAL_IMAGE_LOCAL_CRITIC_FEATURE, ready: true } } : {}) } : result)));
      vi.stubGlobal('fetch', fetcher);
      const client = createGeneralImageWorkerClient(uri);
      expect(await client.status(new AbortController().signal)).toMatchObject(advertised ? { localCritic: { ready: true } } : {});
      await client.imageEdit(input, new AbortController().signal);
      expect((fetcher.mock.calls.at(-1) as unknown as [string])[0]).toBe(`http://127.0.0.1:48732/v1/image-edit?${expected}`);
    }
  });
  it('carries the worker\'s local critic report on a success and refuses a malformed one', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const localCritic = { verdict: 'broken', defects: ['checkerboard'], repairs: [], measurements: { checkerFraction: 0.2 }, summary: 'Checkerboard.' };
    const result = { pixels, summary: 'Changed', measurements: {}, chargedMicros: 1000, costStatus: 'upper-bound', localCritic };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(result))));
    expect(await createGeneralImageWorkerClient(uri).imageEdit(input, new AbortController().signal)).toEqual(result);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ...result, localCritic: { ...localCritic, verdict: 'fine' } }))));
    await expect(createGeneralImageWorkerClient(uri).imageEdit(input, new AbortController().signal)).rejects.toBeInstanceOf(Error);
  });
  it('quarantines malformed diagnostics without exposing raw fields or retrying', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ ...failure, diagnostic: { ...diagnostic, message: 'private-provider-text', url: 'https://private.example/' } }), { status: 422 })); vi.stubGlobal('fetch', fetcher);
    const error = await createGeneralImageWorkerClient(uri).imageEdit(input, new AbortController().signal).catch(value => value as unknown);
    expect(error).toBeInstanceOf(Error); expect(error).not.toBeInstanceOf(GeneralImageImageServiceError);
    expect(error).not.toHaveProperty('diagnostic'); expect(String(error)).not.toContain('private'); expect(fetcher).toHaveBeenCalledOnce();
  });
  it('leaves other POST paths unnegotiated', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const fetcher = vi.fn(async () => new Response(JSON.stringify(failure), { status: 422 })); vi.stubGlobal('fetch', fetcher);
    const client = createGeneralImageWorkerClient(uri);
    await expect(client.experiment({} as GeneralImageExperimentRequest, new AbortController().signal)).rejects.toBeInstanceOf(GeneralImageImageServiceError);
    await expect(client.propose({} as GeneralImageModelRequest, new AbortController().signal)).rejects.toBeInstanceOf(GeneralImageImageServiceError);
    expect(fetcher.mock.calls.map(call => (call as unknown as [string])[0])).toEqual(['http://127.0.0.1:48732/v1/experiment', 'http://127.0.0.1:48732/v1/turn']);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

it('carries the closed pricing failure to the controller without accepting free text', async () => {
  vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code: 'image-service-failed', kind: 'input', dispatch: 'notSent', reason: 'token-count-rejected' }), { status: 422 })));
  const client = createGeneralImageWorkerClient(uri);
  await expect(client.imageEdit(input, new AbortController().signal)).rejects.toMatchObject({ kind: 'input', dispatch: 'notSent', reason: 'token-count-rejected' });
});

it.each([422,502])('retains a receipt on a failed HTTP %i image response',async status=>{
 vi.stubGlobal('__AGENTIC_PROVIDERS__',true);
 const receipt={chargedMicros:1200,reservedMicros:1000,costStatus:'actual',usage:{textInputTokens:1,imageInputTokens:1,cachedTextInputTokens:0,cachedImageInputTokens:0,imageOutputTokens:40}};
 vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify({...failure,receipt}),{status})));
 await expect(createGeneralImageWorkerClient(uri).imageEdit(input,new AbortController().signal)).rejects.toMatchObject({kind:'invalid',dispatch:'sent',receipt});
});
