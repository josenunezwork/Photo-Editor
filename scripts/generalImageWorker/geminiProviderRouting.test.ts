import { describe, expect, it, vi } from 'vitest';
import { createGeminiRoutingPolicy, geminiModelCostMicros, geminiPlannerPriceReviewNotice, geminiPlannerPricingReady, parseGeminiProviderUsage, resolveGeminiRoutingPolicy, upperGeminiModelCostMicros } from './geminiProviderRouting';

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
    ['gemini-4-carbon', '2027-03-31T12:00:00Z', true, 'gemini-4-carbon prices need a check before 2027-04-01 (1 day left). From that date the engine does not call it. Update GIMPshop Web, or choose another Gemini model.'],
    ['gemini-4-carbon', '2027-04-02T12:00:00Z', false, 'gemini-4-carbon has no checked price for today, so the engine does not call it. Update GIMPshop Web, or choose another Gemini model.'],
    ['gemini-3.8-flash', '2027-03-10T00:00:00Z', true, null],
    ['gemini-3.8-flash', '2027-03-31T12:00:00Z', true, 'gemini-3.8-flash prices need a check before 2027-04-01 (1 day left). From that date the engine does not call it. Update GIMPshop Web, or choose another Gemini model.'],
    ['gemini-3.8-flash', '2027-04-02T12:00:00Z', false, 'gemini-3.8-flash has no checked price for today, so the engine does not call it. Update GIMPshop Web, or choose another Gemini model.'],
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
