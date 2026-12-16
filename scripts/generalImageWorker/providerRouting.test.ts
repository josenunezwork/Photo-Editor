import { describe, expect, it, vi } from 'vitest';
import { createGeneralImageProviderBackend } from './provider';
import { createRoutingPolicy, parseProviderUsage, resolveOpenAISol, resolveRoutingPolicy, upperModelCostMicros } from './providerRouting';
import { createPlannerRoutingPolicy } from './policyIdentity';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';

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
