import { describe, expect, it, vi } from 'vitest';
import { createGeminiRoutingPolicy, GEMINI_PLANNER_PRICE_REVIEW_EXPIRES_AT, geminiPlannerPriceReviewNotice, geminiPlannerPricingReady, parseGeminiProviderUsage, resolveGeminiRoutingPolicy, upperGeminiModelCostMicros } from './geminiProviderRouting';

const signal = new AbortController().signal;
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
      expect(policy[route]).toEqual({ model: 'gemini-4-carbon', maxCostMicrosPerCall: 420_000 });
    }
    expect(Object.isFrozen(policy)).toBe(true);
  });
  it('prices optional per-route overrides at their own ceilings and leaves the default policy identity unchanged', () => {
    const defaults = createGeminiRoutingPolicy();
    expect(createGeminiRoutingPolicy({ model: 'gemini-4-carbon', repairModel: 'gemini-4-carbon', criticModel: 'gemini-4-carbon', expertCriticModel: 'gemini-4-carbon' }).policyId).toBe(defaults.policyId);
    const argon = createGeminiRoutingPolicy({ model: 'gemini-4-argon', criticModel: 'gemini-4-argon' });
    expect(argon.critic).toEqual({ model: 'gemini-4-argon', maxCostMicrosPerCall: 420_000 });
    expect(argon.routine.maxCostMicrosPerCall).toBe(420_000);
    expect(argon.policyId).not.toBe(defaults.policyId);
    const flash = createGeminiRoutingPolicy({ repairModel: 'gemini-3.8-flash', expertCriticModel: 'gemini-3.8-flash' });
    expect(flash.repair).toEqual({ model: 'gemini-3.8-flash', maxCostMicrosPerCall: 79_000 });
    expect(flash['expert-critic']).toEqual({ model: 'gemini-3.8-flash', maxCostMicrosPerCall: 79_000 });
    for (const override of [{ repairModel: 'gemini-9-unpriced' }, { criticModel: 'gpt-6.1-sol' }, { expertCriticModel: 'gemini-2-flash' }]) expect(() => createGeminiRoutingPolicy(override)).toThrow('price');
    expect(createGeminiRoutingPolicy({ criticModel: 'gemini-9-unpriced' }, false)).toEqual(createGeminiRoutingPolicy({}, false));
  });
  it('expires readiness before the Flash price change and prices Gemini 4 at its December rate throughout', () => {
    expect(geminiPlannerPricingReady(Date.parse('2026-11-30T23:59:59Z'))).toBe(true);
    expect(geminiPlannerPricingReady(Date.parse('2026-12-31T23:59:59Z'))).toBe(true);
    expect(geminiPlannerPricingReady(Date.parse('2027-01-01T00:00:00Z'))).toBe(false);
    expect(upperGeminiModelCostMicros('gemini-4-carbon', 1_000, 100)).toBe(1_000 * 4 + 100 * 20);
    expect(upperGeminiModelCostMicros('gemini-4-argon', 1_000, 100)).toBe(1_000 * 4 + 100 * 20);
    expect(geminiPlannerPricingReady(Number.NaN)).toBe(false);
    expect(() => upperGeminiModelCostMicros('unknown', 1, 1)).toThrow();
    expect(() => upperGeminiModelCostMicros('gemini-4-argon', 64_001, 1)).toThrow();
  });
  it('counts thinking and answer once and charges cached input at full standard input price', () => {
    const usage = { serviceTier: 'standard', promptTokenCount: 100, candidatesTokenCount: 10, thoughtsTokenCount: 20, totalTokenCount: 130, cachedContentTokenCount: 50 };
    expect(parseGeminiProviderUsage(usage, 'gemini-4-argon', 100, 30)).toEqual({ inputTokens: 100, outputTokens: 30, cachedInputTokens: 50, cacheWriteTokens: 0, estimatedCostMicros: 1000 });
    for (const patch of [{ thoughtsTokenCount: undefined }, { thoughtsTokenCount: null }, { thoughtsTokenCount: 21 }, { totalTokenCount: 131 }, { serviceTier: 'priority' }, { toolUsePromptTokenCount: 1 }, { cachedContentTokenCount: 101 }]) {
      expect(parseGeminiProviderUsage({ ...usage, ...patch }, 'gemini-4-argon', 100, 30)).toBeNull();
    }
  });
  it('accepts an absent serviceTier only for gemini-4-argon, and still only on an exact total', () => {
    const argon = { promptTokenCount: 16309, candidatesTokenCount: 257, thoughtsTokenCount: 566, totalTokenCount: 17132 };
    expect(parseGeminiProviderUsage(argon, 'gemini-4-argon', 20_000, 8192)).toMatchObject({ inputTokens: 16309, outputTokens: 823 });
    expect(parseGeminiProviderUsage({ ...argon, totalTokenCount: 17133 }, 'gemini-4-argon', 20_000, 8192)).toBeNull();
    expect(parseGeminiProviderUsage({ ...argon, serviceTier: 'priority' }, 'gemini-4-argon', 20_000, 8192)).toBeNull();
    expect(parseGeminiProviderUsage(argon, 'gemini-4-carbon', 20_000, 8192)).toBeNull();
    expect(parseGeminiProviderUsage(argon, 'gemini-3.8-flash', 20_000, 8192)).toBeNull();
  });
  it('treats absent thinking as zero only when the reported total proves it', () => {
    const usage = { serviceTier: 'standard', promptTokenCount: 100, candidatesTokenCount: 10 };
    expect(parseGeminiProviderUsage({ ...usage, totalTokenCount: 130 }, 'gemini-4-argon', 100, 30)).toBeNull();
    expect(parseGeminiProviderUsage({ ...usage, totalTokenCount: 110 }, 'gemini-4-argon', 100, 30)).toEqual({ inputTokens: 100, outputTokens: 10, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 600 });
    const truck = { promptTokenCount: 5836, candidatesTokenCount: 54, totalTokenCount: 5890, promptTokensDetails: [{ modality: 'TEXT', tokenCount: 436 }, { modality: 'IMAGE', tokenCount: 5400 }], serviceTier: 'standard' };
    expect(parseGeminiProviderUsage(truck, 'gemini-3.8-flash', 16_000, 2048)).toMatchObject({ inputTokens: 5836, outputTokens: 54, estimatedCostMicros: Math.ceil(5836 * 0.75 + 54 * 3.75) });
  });
  it('refuses an unpriced latest family, incomplete pagination, and missing token-count support', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-01T18:00:00Z'));
    try {
      for (const catalog of [{ models: [...models, { ...models[0], name: 'models/gemini-4.1-carbon' }] }, { models, nextPageToken: 'more' }, { models: models.map(model => ({ ...model, supportedGenerationMethods: ['generateContent'] })) }]) {
        const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify(catalog)));
        await expect(resolveGeminiRoutingPolicy(fetcher, 'test-key', signal)).rejects.toThrow();
        expect(fetcher).toHaveBeenCalledTimes(1);
        expect(fetcher.mock.calls[0]?.[1]?.redirect).toBe('error');
      }
    } finally { vi.useRealTimers(); }
  });
  it('warns in the last three weeks of the price review window and says so once it is over', () => {
    const end = GEMINI_PLANNER_PRICE_REVIEW_EXPIRES_AT;
    expect(geminiPlannerPriceReviewNotice(end - 22 * 86_400_000)).toBeNull();
    expect(geminiPlannerPriceReviewNotice(end - 20 * 86_400_000)).toContain('expire on 2027-01-01 (20 days)');
    expect(geminiPlannerPriceReviewNotice(end - 3_600_000)).toContain('(1 day)');
    expect(geminiPlannerPriceReviewNotice(end)).toContain('are refused');
    expect(geminiPlannerPriceReviewNotice(end)).toContain('outside their window');
  });
});
