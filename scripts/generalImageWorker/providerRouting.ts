import { requestProviderPreflight } from './providerPreflight';
import { createPlannerRoutingPolicy } from './policyIdentity';
import { isRecord } from '@/lib/guards';
import { OPENAI_AUTOMATION_DEFAULT_MODEL } from '@/lib/automation/provider/providerDefaults';
import { newestListedModel } from './modelCatalog';
import type { GeneralImageModelRoutingPolicy, GeneralImageModelUsage, GeneralImageModelRoute, GeneralImageReasoningEffort } from '@/lib/automation/generalImage/types';

/**
 * Standard-tier dollars per million tokens. gpt-6.2-sol was read from
 * https://developers.openai.com/api/docs/pricing on 2026-11-17 (short context;
 * the 64,000-token input cap stays inside it). Older rows keep their conservative input rates so
 * saved models still resolve.
 */
const prices: Readonly<Record<string, Readonly<{ input: number; output: number; cacheRead?: number; cacheWrite?: number }>>> = Object.freeze({
  'gpt-6-luna': { input: 0.25, output: 0.5 },
  'gpt-6.1-terra': { input: 2.5, output: 5 },
  'gpt-6.1-sol': { input: 5, output: 10 },
  'gpt-6.2-sol': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
});
const MAX_CATALOG_BYTES = 1024 * 1024;
const DEFAULT_MAX_INPUT = 64_000;
const DEFAULT_MAX_OUTPUT = 8192;
export const OPENAI_MODEL_TOKEN_LIMITS = Object.freeze({ input: DEFAULT_MAX_INPUT, output: DEFAULT_MAX_OUTPUT });
export const DEFAULT_OPENAI_REASONING_EFFORT: Readonly<Partial<Record<GeneralImageModelRoute, GeneralImageReasoningEffort>>> = Object.freeze({ routine: 'low', critic: 'low' });

export interface GeneralImageRoutingConfiguration {
  readonly model?: string;
  readonly criticModel?: string;
  readonly reasoningEffort?: Readonly<Partial<Record<GeneralImageModelRoute, GeneralImageReasoningEffort | 'default'>>>;
  readonly maxRepairCallsPerTask?: number;
  readonly maxConcurrentModelCalls?: number;
}
function option(value: number | undefined, fallback: number, max: number): number {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new Error('Invalid model routing configuration.');
  return value;
}
export function upperModelCostMicros(model: string, inputTokens: number, outputTokens: number): number {
  if (!Number.isSafeInteger(inputTokens) || inputTokens < 0 || inputTokens > DEFAULT_MAX_INPUT || !Number.isSafeInteger(outputTokens) || outputTokens < 0 || outputTokens > DEFAULT_MAX_OUTPUT) throw new Error('Model pricing or token limits are unavailable.');
  if (!Object.hasOwn(prices, model)) throw new Error('Model pricing is unavailable.');
  const price = prices[model]!;
  // A fresh prompt can write every input token at the Responses API's default 30-minute rate.
  return Math.ceil(inputTokens * (price.cacheWrite ?? price.input) + outputTokens * price.output);
}
function ceiling(model: string, value: number): number { const unit = model === 'gpt-6-luna' ? 1000 : 10000; return Math.ceil(value / unit) * unit; }
/**
 * The Sol model to run. The newest listed one when its price is reviewed; otherwise the reviewed default, for as long as it
 * is listed, with the unpriced newer one named only as a notice. Null when neither holds: an older priced Sol never stands in
 * for a default that has gone while a newer one is listed, because nobody chose it.
 */
export function resolveOpenAISol(ids: readonly string[]): Readonly<{ model: string; newerModel: string | null }> | null {
  const newest = newestListedModel(ids, /^gpt-(\d{1,3})(?:\.(\d{1,3}))?-sol$/);
  if (newest === null) return null;
  if (Object.hasOwn(prices, newest)) return { model: newest, newerModel: null };
  return ids.includes(OPENAI_AUTOMATION_DEFAULT_MODEL) && Object.hasOwn(prices, OPENAI_AUTOMATION_DEFAULT_MODEL)
    ? { model: OPENAI_AUTOMATION_DEFAULT_MODEL, newerModel: newest } : null;
}
export function createRoutingPolicy(routine: string, repair: string, configuration: GeneralImageRoutingConfiguration = {}, critic = repair, expertCritic = repair): GeneralImageModelRoutingPolicy {
  const effort = (route: GeneralImageModelRoute, model: string) => {
    const value = configuration.reasoningEffort?.[route] ?? DEFAULT_OPENAI_REASONING_EFFORT[route];
    if (value === undefined || value === 'default') return {};
    if (!['none', 'low', 'medium', 'high', 'xhigh', 'max'].includes(value) || value === 'none' && /-sol$/.test(model)) throw new Error('Invalid model reasoning effort.');
    return { reasoningEffort: value };
  };
  const policy = {
    plannerProvider: 'openai' as const,
    plannerAdapterRevision: 'openai-responses-v1' as const,
    routine: { model: routine, ...effort('routine', routine), maxCostMicrosPerCall: ceiling(routine, upperModelCostMicros(routine, DEFAULT_MAX_INPUT, DEFAULT_MAX_OUTPUT)) },
    repair: { model: repair, ...effort('repair', repair), maxCostMicrosPerCall: ceiling(repair, upperModelCostMicros(repair, DEFAULT_MAX_INPUT, DEFAULT_MAX_OUTPUT)) },
    critic: { model: critic, ...effort('critic', critic), maxCostMicrosPerCall: ceiling(critic, upperModelCostMicros(critic, DEFAULT_MAX_INPUT, DEFAULT_MAX_OUTPUT)) },
    'expert-critic': { model: expertCritic, ...effort('expert-critic', expertCritic), maxCostMicrosPerCall: ceiling(expertCritic, upperModelCostMicros(expertCritic, DEFAULT_MAX_INPUT, DEFAULT_MAX_OUTPUT)) },
    maxRepairCallsPerTask: option(configuration.maxRepairCallsPerTask, 24, 24),
    maxConcurrentModelCalls: option(configuration.maxConcurrentModelCalls, 4, 8),
    maxInputTokens: DEFAULT_MAX_INPUT,
    maxOutputTokens: DEFAULT_MAX_OUTPUT,
  };
  return createPlannerRoutingPolicy(policy);
}
export async function readOpenAIModelIds(fetcher: typeof fetch, key: string, signal: AbortSignal): Promise<readonly string[]> {
  if (!key || signal.aborted) throw new DOMException('Model catalog unavailable.', 'AbortError');
  const data = await requestProviderPreflight({ operation: { kind: 'catalog', key }, fetcher, signal, maximumResponseBytes: MAX_CATALOG_BYTES });
  if (!isRecord(data) || !Array.isArray(data.data) || data.data.length > 10000 || data.data.some(item => !isRecord(item) || typeof item.id !== 'string' || item.id.length > 128)) throw new Error('Model catalog is invalid.');
  return data.data.map(item => item.id as string);
}
export async function resolveRoutingPolicy(fetcher: typeof fetch, key: string, signal: AbortSignal, configuration: GeneralImageRoutingConfiguration = {}, onNewerModel?: (model: string | null) => void): Promise<GeneralImageModelRoutingPolicy> {
  const ids = await readOpenAIModelIds(fetcher, key, signal);
  // Every route runs the newest priced flagship; a configured routine model (one a person saved) is still honoured.
  const sol = resolveOpenAISol(ids);
  if (!sol) throw new Error('Current sol model or its price is unavailable.');
  const latest = sol.model;
  const routine = configuration.model?.trim() || latest;
  const critic = configuration.criticModel?.trim() || latest;
  if (!ids.includes(routine) || !prices[routine]) throw new Error('Configured model or its price is unavailable.');
  if (!ids.includes(critic) || !prices[critic]) throw new Error('Configured critic model or its price is unavailable.');
  if (signal.aborted) throw new DOMException('Model catalog cancelled.', 'AbortError');
  onNewerModel?.(sol.newerModel);
  return createRoutingPolicy(routine, latest, configuration, critic, critic);
}
export function parseProviderUsage(value: unknown, model: string, counted: number, outputLimit: number): GeneralImageModelUsage | null {
  if (!isRecord(value) || !Number.isSafeInteger(value.input_tokens) || !Number.isSafeInteger(value.output_tokens)) return null;
  const inputTokens = value.input_tokens as number; const outputTokens = value.output_tokens as number;
  const details = isRecord(value.input_tokens_details) ? value.input_tokens_details : {};
  const cached = details.cached_tokens ?? 0;
  const written = details.cache_write_tokens ?? 0;
  if (typeof cached !== 'number' || !Number.isSafeInteger(cached) || cached < 0 || typeof written !== 'number' || !Number.isSafeInteger(written) || written < 0 || inputTokens < 0 || inputTokens > counted || outputTokens < 0 || outputTokens > outputLimit || cached + written > inputTokens) return null;
  const price = Object.hasOwn(prices, model) ? prices[model] : undefined;
  if (!price) return null;
  const writeDetails = details.cache_write_tokens_details;
  // These requests never opt into 12-hour writes. Inconsistent accounting keeps the reservation.
  if (price.cacheWrite !== undefined && writeDetails !== undefined &&
    (!isRecord(writeDetails) || writeDetails.ttl_30m_tokens !== written || writeDetails.ttl_12h_tokens !== 0)) return null;
  const estimatedCostMicros = Math.ceil((inputTokens - cached - written) * price.input + cached * (price.cacheRead ?? price.input) +
    written * (price.cacheWrite ?? price.input) + outputTokens * price.output);
  if (!Number.isSafeInteger(estimatedCostMicros)) return null;
  return { inputTokens, outputTokens, cachedInputTokens: cached, cacheWriteTokens: written, estimatedCostMicros };
}
