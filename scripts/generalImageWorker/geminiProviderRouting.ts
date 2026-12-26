import { Buffer } from 'node:buffer';
import { APP_SHORT_NAME } from '@/lib/brand';
import { isRecord } from '@/lib/guards';
import type { GeneralImageModelRoutingPolicy, GeneralImageModelUsage } from '@/lib/automation/generalImage/types';
import { createPlannerRoutingPolicy } from './policyIdentity';
import { GEMINI_LATEST_MODEL } from '@/lib/automation/provider/providerDefaults';
import { newerListedModel } from './modelCatalog';

export const GEMINI_PLANNER_ADAPTER_REVISION = 'gemini-generate-content-v1' as const;
export const GEMINI_PLANNER_MAX_INPUT = 64_000;
export const GEMINI_PLANNER_MAX_OUTPUT = 8192;
const ENDPOINT = 'https://generativelanguage.googleapis.com/v1/models';
const CARBON_FAMILY = /^gemini-(\d{1,3})(?:\.(\d{1,3}))?-carbon$/;
/** One reviewed price, in dollars per million tokens, and the time it is trusted for. */
interface GeminiPricePeriod { readonly from: number; readonly until: number; readonly input: number; readonly cacheWrite?: number; readonly output: number }
const REVIEWED_FROM = Date.parse('2026-11-01T00:00:00Z');
const FLASH_2027 = Date.parse('2027-01-01T00:00:00Z');
const GEMINI_4_CACHE_WRITES = Date.parse('2027-01-12T00:00:00Z');
/** Where Google has announced no end, the price is trusted until this date and must then be read again, so a quiet rise is not missed. */
const REVIEW_BY = Date.parse('2027-04-01T00:00:00Z');
/**
 * Standard Developer API prices, one list of periods per model, so a price that changes or ends stops that model only.
 * Output includes thinking. Periods start at midnight UTC, ahead of Google's Pacific date, so a change is never charged late.
 * - https://aistudio.google.com/docs/pricing (read 2026-12-16): Carbon $4/$20; 3.8 Flash $0.75/$3.75 through 2026 and
 *   $1.50/$7.50 from 2027-01-01. Carbon was $2/$10 until 2026-12-01; the higher rate covers that time too.
 * - https://aistudio.google.com/docs/caching (read 2026-12-16): from 2027-01-12 cache writes on every Gemini 4 model cost 1.25x
 *   the input rate, and eligible input is written unless a request opts out. Gemini 3 models do not change.
 * - https://aistudio.google.com/docs/deprecations (read 2026-12-16): Argon shut down on 2026-12-15. Its requests now go to
 *   Carbon and the pricing page no longer lists it, so its price ends there.
 */
const PRICES: Readonly<Record<string, readonly GeminiPricePeriod[]>> = Object.freeze({
  'gemini-3.8-flash': [
    { from: REVIEWED_FROM, until: FLASH_2027, input: 0.75, output: 3.75 },
    { from: FLASH_2027, until: REVIEW_BY, input: 1.5, output: 7.5 },
  ],
  'gemini-4-argon': [{ from: REVIEWED_FROM, until: Date.parse('2026-12-15T00:00:00Z'), input: 4, output: 20 }],
  [GEMINI_LATEST_MODEL]: [
    { from: REVIEWED_FROM, until: GEMINI_4_CACHE_WRITES, input: 4, output: 20 },
    { from: GEMINI_4_CACHE_WRITES, until: REVIEW_BY, input: 4, cacheWrite: 5, output: 20 },
  ],
});
function pricePeriods(model: string): readonly GeminiPricePeriod[] { return Object.hasOwn(PRICES, model) ? PRICES[model]! : []; }
function pricePeriodAt(model: string, now: number): GeminiPricePeriod | undefined {
  return pricePeriods(model).find(period => now >= period.from && now < period.until);
}
export interface GeminiPlannerRoutingConfiguration {
  readonly model?: string;
  /** Optional per-route overrides; omitted routes keep the reviewed default, the newest Gemini model, on every route. */
  readonly repairModel?: string;
  readonly criticModel?: string;
  readonly expertCriticModel?: string;
  readonly maxRepairCallsPerTask?: number;
  readonly maxConcurrentModelCalls?: number;
}
function routeModels(configuration: GeminiPlannerRoutingConfiguration) {
  const model = (value: string | undefined) => value?.trim() || GEMINI_LATEST_MODEL;
  return { routine: model(configuration.model), repair: model(configuration.repairModel), critic: model(configuration.criticModel), expertCritic: model(configuration.expertCriticModel) };
}
/** Whether every model this configuration names has a reviewed price now. A model it does not name never counts. */
export function geminiPlannerPricingReady(configuration: GeminiPlannerRoutingConfiguration = {}, now = Date.now()): boolean {
  return Object.values(routeModels(configuration)).every(model => pricePeriodAt(model, now) !== undefined);
}
/**
 * What to tell someone starting a worker whose Gemini models include one with no price now, or with one due a check within
 * 21 days: turns on that configuration are then refused until another model is chosen or PRICES is read again. Null otherwise.
 */
export function geminiPlannerPriceReviewNotice(configuration: GeminiPlannerRoutingConfiguration = {}, now = Date.now()): string | null {
  const notices = [...new Set(Object.values(routeModels(configuration)))].flatMap(model => {
    const fix = `Update ${APP_SHORT_NAME}, or choose another Gemini model.`;
    if (!pricePeriodAt(model, now)) return [`${model} has no checked price for today, so the engine does not call it. ${fix}`];
    const until = pricePeriods(model).at(-1)!.until;
    const days = Math.ceil((until - now) / 86_400_000);
    return days > 21 ? [] : [`${model} prices need a check before ${new Date(until).toISOString().slice(0, 10)} (${days} day${days === 1 ? '' : 's'} left). From that date the engine does not call it. ${fix}`];
  });
  return notices.length ? notices.join(' ') : null;
}
function option(value: number | undefined, fallback: number, max: number): number {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new Error('Invalid Gemini model routing configuration.');
  return value;
}
function periodCostMicros(period: GeminiPricePeriod | undefined, inputTokens: number, outputTokens: number): number {
  if (!period || !Number.isSafeInteger(inputTokens) || inputTokens < 0 || inputTokens > GEMINI_PLANNER_MAX_INPUT || !Number.isSafeInteger(outputTokens) || outputTokens < 0 || outputTokens > GEMINI_PLANNER_MAX_OUTPUT) throw new Error('Gemini model pricing or token limits are unavailable.');
  // Usage never reports how much input was written to the cache, so all of it is priced as written.
  return Math.ceil(inputTokens * (period.cacheWrite ?? period.input) + outputTokens * period.output);
}
/**
 * The most a call can cost at any reviewed price of the model, including a later one already announced. A worker pins its
 * policy, ceilings included, until it restarts: a ceiling that followed the calendar would stop a running worker on the
 * day a price rises, or hold too little for a call in flight at midnight.
 */
export function upperGeminiModelCostMicros(model: string, inputTokens: number, outputTokens: number): number {
  const periods = pricePeriods(model);
  return Math.max(...(periods.length ? periods : [undefined]).map(period => periodCostMicros(period, inputTokens, outputTokens)));
}
/** What a finished call costs at the price in force now. */
export function geminiModelCostMicros(model: string, inputTokens: number, outputTokens: number, now = Date.now()): number {
  return periodCostMicros(pricePeriodAt(model, now), inputTokens, outputTokens);
}
export function createGeminiRoutingPolicy(configuration: GeminiPlannerRoutingConfiguration = {}, available = true): GeneralImageModelRoutingPolicy {
  const { routine, repair, critic, expertCritic } = routeModels(configuration);
  if (available && [routine, repair, critic, expertCritic].some(model => !pricePeriods(model).length)) throw new Error('Configured Gemini model price is unavailable.');
  const route = (model: string, fallback: string) => {
    const priced = available ? model : fallback;
    return { model: available ? model : 'unavailable', maxCostMicrosPerCall: Math.ceil(upperGeminiModelCostMicros(priced, GEMINI_PLANNER_MAX_INPUT, GEMINI_PLANNER_MAX_OUTPUT) / 1000) * 1000 };
  };
  return createPlannerRoutingPolicy({
    plannerProvider: 'gemini', plannerAdapterRevision: GEMINI_PLANNER_ADAPTER_REVISION,
    routine: route(routine, GEMINI_LATEST_MODEL), repair: route(repair, GEMINI_LATEST_MODEL), critic: route(critic, GEMINI_LATEST_MODEL), 'expert-critic': route(expertCritic, GEMINI_LATEST_MODEL),
    maxInputTokens: GEMINI_PLANNER_MAX_INPUT, maxOutputTokens: GEMINI_PLANNER_MAX_OUTPUT,
    maxRepairCallsPerTask: option(configuration.maxRepairCallsPerTask, 24, 24), maxConcurrentModelCalls: option(configuration.maxConcurrentModelCalls, 4, 8),
  });
}
/** Bounded reads also cover catalog/count responses; raw provider errors never escape. */
export async function boundedGeminiJson(response: Response, maximum = 512 * 1024): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Gemini response unavailable.');
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    for (;;) { const part = await reader.read(); if (part.done) break; size += part.value.byteLength; if (size > maximum) throw new Error('Gemini response exceeds its bound.'); chunks.push(part.value); }
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}
/** Runs the configured (or default) models while they are listed and priced; `onNewerModel` only hears of a newer Carbon. */
export async function resolveGeminiRoutingPolicy(fetcher: typeof fetch, key: string, signal: AbortSignal, configuration: GeminiPlannerRoutingConfiguration = {}, onNewerModel?: (model: string | null) => void): Promise<GeneralImageModelRoutingPolicy> {
  if (!key || signal.aborted || !geminiPlannerPricingReady(configuration)) throw new Error('Gemini model catalog or pricing unavailable.');
  const response = await fetcher(`${ENDPOINT}?pageSize=1000`, { method: 'GET', headers: { 'x-goog-api-key': key }, redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]) });
  if (!response.ok) { await response.body?.cancel(); throw new Error('Gemini model catalog unavailable.'); }
  const value = await boundedGeminiJson(response, 1024 * 1024);
  if (!isRecord(value) || !Array.isArray(value.models) || value.models.length > 1000 || value.nextPageToken) throw new Error('Gemini model catalog is incomplete.');
  const models = value.models;
  if (models.some(model => !isRecord(model) || typeof model.name !== 'string' || model.name.length > 160)) throw new Error('Gemini model catalog invalid.');
  const policy = createGeminiRoutingPolicy(configuration);
  const used = new Set([policy.routine.model, policy.repair.model, policy.critic.model, policy['expert-critic'].model]);
  for (const id of used) {
    const model = models.find(item => isRecord(item) && item.name === `models/${id}`);
    if (!isRecord(model) || !Array.isArray(model.supportedGenerationMethods) || !model.supportedGenerationMethods.includes('generateContent') || !model.supportedGenerationMethods.includes('countTokens') || !Number.isSafeInteger(model.inputTokenLimit) || (model.inputTokenLimit as number) < GEMINI_PLANNER_MAX_INPUT || !Number.isSafeInteger(model.outputTokenLimit) || (model.outputTokenLimit as number) < GEMINI_PLANNER_MAX_OUTPUT) throw new Error('Gemini model capabilities unavailable.');
  }
  if (signal.aborted || !geminiPlannerPricingReady(configuration)) throw new Error('Gemini model admission expired.');
  onNewerModel?.(used.has(GEMINI_LATEST_MODEL) ? newerListedModel(models.map(model => String((model as { name: string }).name).replace(/^models\//, '')), CARBON_FAMILY, GEMINI_LATEST_MODEL) : null);
  return policy;
}
/**
 * gemini-4-argon responses omit serviceTier; for it alone an absent tier is standard, and the exact-total check below still binds.
 * The newest model is not added without a live response showing the same omission; until then an absent tier keeps its full hold.
 */
const OMITS_SERVICE_TIER: ReadonlySet<string> = new Set(['gemini-4-argon']);

/**
 * Missing or inconsistent usage retains the entire reservation, including billed thinking. Gemini omits
 * thoughtsTokenCount when no thinking was billed; the exact total check still binds that absence to zero.
 */
export function parseGeminiProviderUsage(value: unknown, model: string, inputLimit: number, outputLimit: number, now = Date.now()): GeneralImageModelUsage | null {
  if (!pricePeriodAt(model, now) || !isRecord(value) || !(value.serviceTier === 'standard' || value.serviceTier === undefined && OMITS_SERVICE_TIER.has(model))) return null;
  const input = value.promptTokenCount, answer = value.candidatesTokenCount, thoughts = value.thoughtsTokenCount === undefined ? 0 : value.thoughtsTokenCount, total = value.totalTokenCount;
  const cached = value.cachedContentTokenCount ?? 0, tools = value.toolUsePromptTokenCount ?? 0;
  if (![input, answer, thoughts, total, cached, tools].every(item => typeof item === 'number' && Number.isSafeInteger(item) && item >= 0)) return null;
  const inputTokens = input as number, outputTokens = (answer as number) + (thoughts as number);
  if (inputTokens > inputLimit || outputTokens > outputLimit || (cached as number) > inputTokens || tools !== 0 || total !== inputTokens + outputTokens) return null;
  return { inputTokens, outputTokens, cachedInputTokens: cached as number, cacheWriteTokens: 0, estimatedCostMicros: geminiModelCostMicros(model, inputTokens, outputTokens, now) };
}
