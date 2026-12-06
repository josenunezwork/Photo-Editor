import { describe, expect, it, vi } from 'vitest';
import { createGeneralImageProviderBackend } from './provider';
import { createRoutingPolicy } from './providerRouting';
import { generalImageLauncherBackendConfiguration } from './launcherBackend';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageModelRoute } from '@/lib/automation/generalImage/types';
import { parseGeneralImageModelRoutingPolicy } from '@/lib/automation/generalImage/modelRouting';

// Critic runs on the newest Sol, which refuses `none`; the routine stays on a configured Terra that accepts it.
const efforts = { routine: 'none', repair: 'low', critic: 'medium', 'expert-critic': 'low' } as const;
const policy = createRoutingPolicy('gpt-6.1-terra', 'gpt-6.1-sol', { reasoningEffort: efforts });
const routes = ['routine', 'repair', 'critic', 'expert-critic'] as const;
const request = (route: GeneralImageModelRoute): GeneralImageModelRequest => ({
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, role: route.includes('critic') ? 'critic' : 'planner', routingPolicyId: policy.policyId,
  routing: { route, reason: route === 'routine' ? 'routine' : route === 'repair' ? 'execution-failure' : route === 'critic' ? 'critic' : 'uncertain-review' },
  maxModelCostMicros: 1_500_000, planAllowed: false, goal: 'Make it warmer', assets: [{ id: 'source', name: 'Photo', role: 'source', width: 1, height: 1 }],
  journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: false, remainingExperiments: 8, remainingInspections: 4,
  observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [], step: 1,
});

describe('OpenAI role reasoning effort', () => {
  it('pins all four efforts without changing token ceilings or old policy identities', () => {
    const original = createRoutingPolicy('gpt-6.1-terra', 'gpt-6.1-sol', { reasoningEffort: { routine: 'default', critic: 'default' } });
    expect(policy.policyId).not.toBe(original.policyId);
    expect(parseGeneralImageModelRoutingPolicy(policy)).toEqual(policy);
    for (const route of routes) {
      expect(policy[route]).toEqual({ ...original[route], reasoningEffort: efforts[route] });
      expect(original[route]).not.toHaveProperty('reasoningEffort');
    }
    expect(policy.maxOutputTokens).toBe(8192);
    expect(policy.maxInputTokens).toBe(64000);
    const defaults = createRoutingPolicy('gpt-6.1-terra', 'gpt-6.1-sol', { reasoningEffort: {} });
    expect(defaults.routine.reasoningEffort).toBe('low');
    expect(defaults.critic.reasoningEffort).toBe('low');
    expect(defaults.repair).not.toHaveProperty('reasoningEffort');
    expect(defaults['expert-critic']).not.toHaveProperty('reasoningEffort');
  });

  it.each(routes)('dispatches only the pinned %s effort and reserves the full output allowance', async route => {
    let sent: Record<string, unknown> | null = null;
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      if (String(url).endsWith('/models')) return new Response(JSON.stringify({ data: ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.1-sol'].map(id => ({ id })) }));
      if (String(url).endsWith('/input_tokens')) return new Response(JSON.stringify({ input_tokens: 100 }));
      sent = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({ model: policy[route].model, service_tier: 'default', status: 'completed', usage: { input_tokens: 100, output_tokens: 20 }, output_text: JSON.stringify({ proposal: route.includes('critic') ? { kind: 'critique', verdict: 'accept', summary: 'Fits.', issues: [], sourceComparison: { revision: 'source-comparison-v2', reviewScope: 'individual-item', edgeEvidence: 'sufficient', requirements: [], preservation: { sourceLandmarks: ['Photo'], candidateDifferences: ['Warmer'], result: 'preserved' } } } : { kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] } }) }));
    });
    const backend = createGeneralImageProviderBackend({ environment: { OPENAI_API_KEY: 'test-key' }, workerId: 'worker', fetcher, model: 'gpt-6.1-terra', reasoningEffort: efforts });
    const turn = await backend.propose(request(route), new AbortController().signal);
    expect(sent).toMatchObject({ reasoning: { effort: efforts[route] }, max_output_tokens: 8192 });
    expect(turn.receipt.reservedMicros).toBe(route === 'routine' ? 41210 : 82420);
    await expect(backend.propose({ ...request(route), maxModelCostMicros: 1 }, new AbortController().signal)).rejects.toMatchObject({ refusalCause: 'allowance-exhausted' });
    expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith('/responses'))).toHaveLength(1);
  });

  it('rejects unknown effort, unsupported Sol none and effort on other provider policies', () => {
    expect(() => createRoutingPolicy('gpt-6.1-terra', 'gpt-6.1-sol', { reasoningEffort: { repair: 'none' } })).toThrow();
    expect(() => createRoutingPolicy('gpt-6.1-terra', 'gpt-6.1-sol', { reasoningEffort: { routine: 'unexpected' as 'low' } })).toThrow();
    expect(parseGeneralImageModelRoutingPolicy({ ...policy, routine: { ...policy.routine, reasoningEffort: 'minimal' } })).toBeNull();
    expect(parseGeneralImageModelRoutingPolicy({ ...policy, routine: { ...policy.routine, reasoningEffort: null } })).toBeNull();
    expect(parseGeneralImageModelRoutingPolicy({ ...policy, plannerProvider: 'gemini', plannerAdapterRevision: 'gemini-generate-content-v1' })).toBeNull();
  });

  it('takes explicit per-role launch settings and preserves the provider-default opt-out', () => {
    const flags = routes.flatMap(route => [`--${route}-reasoning-effort`, efforts[route]]);
    expect(generalImageLauncherBackendConfiguration(['--planner-provider', 'openai', ...flags]).reasoningEffort).toEqual(efforts);
    expect(generalImageLauncherBackendConfiguration(['--planner-provider', 'openai', '--routine-reasoning-effort', 'default']).reasoningEffort).toEqual({ routine: 'default' });
    expect(() => generalImageLauncherBackendConfiguration(['--planner-provider', 'openai', '--critic-reasoning-effort', 'arbitrary'])).toThrow();
    expect(() => generalImageLauncherBackendConfiguration(['--planner-provider', 'gemini', ...flags])).toThrow();
  });
});
