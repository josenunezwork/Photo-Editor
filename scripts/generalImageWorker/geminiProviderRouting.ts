import { Buffer } from 'node:buffer';
import { isRecord } from '@/lib/guards';
import type { GeneralImageModelRoutingPolicy, GeneralImageModelUsage } from '@/lib/automation/generalImage/types';
import { createPlannerRoutingPolicy } from './policyIdentity';
import { GEMINI_LATEST_MODEL } from '@/lib/automation/provider/providerDefaults';

export const GEMINI_PLANNER_ADAPTER_REVISION = 'gemini-generate-content-v1' as const;
export const GEMINI_PLANNER_MAX_INPUT = 64_000;
export const GEMINI_PLANNER_MAX_OUTPUT = 8192;
// The Flash rows below double on 2027-01-01, so the reviewed window ends then.
export const GEMINI_PLANNER_PRICE_REVIEW_EXPIRES_AT = Date.parse('2027-01-01T00:00:00Z');
const PRICE_REVIEW_START = Date.parse('2026-11-01T00:00:00Z');
const ENDPOINT = 'https://generativelanguage.googleapis.com/v1/models';
/**
 * Standard Developer API prices, read at aistudio.google.com/docs/pricing on 2026-11-17; output includes thinking.
 * Gemini 4 Carbon and Argon are listed at $2/$10 through 2026-11-30 and $4/$20 from 2026-12-01; the later
 * (higher) rate is used throughout the window so no reservation or receipt understates a charge.
 */
const PRICES: Readonly<Record<string, Readonly<{ input: number; output: number }>>> = Object.freeze({
  'gemini-3.8-flash': { input: 0.75, output: 3.75 },
  'gemini-4-argon': { input: 4, output: 20 },
  [GEMINI_LATEST_MODEL]: { input: 4, output: 20 },
});
export interface GeminiPlannerRoutingConfiguration {
  readonly model?: string;
  /** Optional per-route overrides; omitted routes keep the reviewed default, the newest Gemini model, on every route. */
  readonly repairModel?: string;
  readonly criticModel?: string;
  readonly expertCriticModel?: string;
  readonly maxRepairCallsPerTask?: number;
  readonly maxConcurrentModelCalls?: number;
}
export function geminiPlannerPricingReady(now = Date.now()): boolean { return Number.isFinite(now) && now >= PRICE_REVIEW_START && now < GEMINI_PLANNER_PRICE_REVIEW_EXPIRES_AT; }
/**
 * What to tell someone starting a worker with the Gemini planner: the reviewed prices stop being trusted on a fixed date, after
 * which every Gemini planner turn is refused until PRICES and the date are reviewed again. Null while more than 21 days remain.
 */
export function geminiPlannerPriceReviewNotice(now = Date.now()): string | null {
  const date = new Date(GEMINI_PLANNER_PRICE_REVIEW_EXPIRES_AT).toISOString().slice(0, 10);
  if (!geminiPlannerPricingReady(now)) return `The Gemini planner's reviewed prices are outside their window (it ends ${date}), so Gemini planner and critic turns are refused. Review PRICES and the window in scripts/generalImageWorker/geminiProviderRouting.ts.`;
  const days = Math.ceil((GEMINI_PLANNER_PRICE_REVIEW_EXPIRES_AT - now) / 86_400_000);
  return days > 21 ? null : `The Gemini planner's reviewed prices expire on ${date} (${days} day${days === 1 ? '' : 's'}). After that its planner and critic turns are refused until PRICES in scripts/generalImageWorker/geminiProviderRouting.ts is reviewed again.`;
}
function option(value: number | undefined, fallback: number, max: number): number {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new Error('Invalid Gemini model routing configuration.');
  return value;
}
export function upperGeminiModelCostMicros(model: string, inputTokens: number, outputTokens: number): number {
  const price = PRICES[model];
  if (!price || !Number.isSafeInteger(inputTokens) || inputTokens < 0 || inputTokens > GEMINI_PLANNER_MAX_INPUT || !Number.isSafeInteger(outputTokens) || outputTokens < 0 || outputTokens > GEMINI_PLANNER_MAX_OUTPUT) throw new Error('Gemini model pricing or token limits are unavailable.');
  return Math.ceil(inputTokens * price.input + outputTokens * price.output);
}
export function createGeminiRoutingPolicy(configuration: GeminiPlannerRoutingConfiguration = {}, available = true): GeneralImageModelRoutingPolicy {
  const routine = configuration.model?.trim() || GEMINI_LATEST_MODEL;
  const repair = configuration.repairModel?.trim() || GEMINI_LATEST_MODEL, critic = configuration.criticModel?.trim() || GEMINI_LATEST_MODEL, expertCritic = configuration.expertCriticModel?.trim() || GEMINI_LATEST_MODEL;
  if (available && [routine, repair, critic, expertCritic].some(model => !PRICES[model])) throw new Error('Configured Gemini model price is unavailable.');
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
export async function resolveGeminiRoutingPolicy(fetcher: typeof fetch, key: string, signal: AbortSignal, configuration: GeminiPlannerRoutingConfiguration = {}): Promise<GeneralImageModelRoutingPolicy> {
  if (!key || signal.aborted || !geminiPlannerPricingReady()) throw new Error('Gemini model catalog or pricing unavailable.');
  const response = await fetcher(`${ENDPOINT}?pageSize=1000`, { method: 'GET', headers: { 'x-goog-api-key': key }, redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]) });
  if (!response.ok) { await response.body?.cancel(); throw new Error('Gemini model catalog unavailable.'); }
  const value = await boundedGeminiJson(response, 1024 * 1024);
  if (!isRecord(value) || !Array.isArray(value.models) || value.models.length > 1000 || value.nextPageToken) throw new Error('Gemini model catalog is incomplete.');
  const models = value.models;
  if (models.some(model => !isRecord(model) || typeof model.name !== 'string' || model.name.length > 160)) throw new Error('Gemini model catalog invalid.');
  const latest = (family: 'carbon') => {
    const candidates = models.flatMap(model => {
      if (!isRecord(model) || typeof model.name !== 'string') return [];
      const match = new RegExp(`^models/gemini-(\\d+)(?:\\.(\\d+))?-${family}$`).exec(model.name);
      return match ? [{ id: model.name.slice(7), major: Number(match[1]), minor: Number(match[2] ?? 0) }] : [];
    }).sort((a, b) => b.major - a.major || b.minor - a.minor);
    const id = candidates[0]?.id;
    if (!id || !PRICES[id]) throw new Error('Latest Gemini model price unavailable.');
    return id;
  };
  // A newer Carbon in the catalog means the reviewed default and its price are stale.
  if (latest('carbon') !== GEMINI_LATEST_MODEL) throw new Error('Gemini model review required.');
  const policy = createGeminiRoutingPolicy(configuration);
  for (const id of new Set([policy.routine.model, policy.repair.model, policy.critic.model, policy['expert-critic'].model])) {
    const model = models.find(item => isRecord(item) && item.name === `models/${id}`);
    if (!isRecord(model) || !Array.isArray(model.supportedGenerationMethods) || !model.supportedGenerationMethods.includes('generateContent') || !model.supportedGenerationMethods.includes('countTokens') || !Number.isSafeInteger(model.inputTokenLimit) || (model.inputTokenLimit as number) < GEMINI_PLANNER_MAX_INPUT || !Number.isSafeInteger(model.outputTokenLimit) || (model.outputTokenLimit as number) < GEMINI_PLANNER_MAX_OUTPUT) throw new Error('Gemini model capabilities unavailable.');
  }
  if (signal.aborted || !geminiPlannerPricingReady()) throw new Error('Gemini model admission expired.');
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
export function parseGeminiProviderUsage(value: unknown, model: string, inputLimit: number, outputLimit: number): GeneralImageModelUsage | null {
  if (!PRICES[model] || !isRecord(value) || !(value.serviceTier === 'standard' || value.serviceTier === undefined && OMITS_SERVICE_TIER.has(model))) return null;
  const input = value.promptTokenCount, answer = value.candidatesTokenCount, thoughts = value.thoughtsTokenCount === undefined ? 0 : value.thoughtsTokenCount, total = value.totalTokenCount;
  const cached = value.cachedContentTokenCount ?? 0, tools = value.toolUsePromptTokenCount ?? 0;
  if (![input, answer, thoughts, total, cached, tools].every(item => typeof item === 'number' && Number.isSafeInteger(item) && item >= 0)) return null;
  const inputTokens = input as number, outputTokens = (answer as number) + (thoughts as number);
  if (inputTokens > inputLimit || outputTokens > outputLimit || (cached as number) > inputTokens || tools !== 0 || total !== inputTokens + outputTokens) return null;
  return { inputTokens, outputTokens, cachedInputTokens: cached as number, cacheWriteTokens: 0, estimatedCostMicros: upperGeminiModelCostMicros(model, inputTokens, outputTokens) };
}
