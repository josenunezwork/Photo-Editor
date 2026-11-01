import { createHash } from 'node:crypto';
import { isRecord } from '@/lib/guards';
import type { GeneralImageModelRoutingPolicy, GeneralImageModelUsage } from '@/lib/automation/generalImage/types';

const CATALOG_ENDPOINT = 'https://api.openai.com/v1/models';
const prices: Readonly<Record<string, Readonly<{ input: number; output: number }>>> = Object.freeze({
  'gpt-6-luna': { input: 0.25, output: 0.5 },
  'gpt-6.1-terra': { input: 2.5, output: 5 },
  'gpt-6.1-sol': { input: 5, output: 10 },
});
const MAX_CATALOG_BYTES = 1024 * 1024;
const DEFAULT_MAX_INPUT = 64_000;
const DEFAULT_MAX_OUTPUT = 8192;

export interface GeneralImageRoutingConfiguration {
  readonly model?: string;
  readonly maxRepairCallsPerTask?: number;
  readonly maxConcurrentModelCalls?: number;
}
function option(value: number | undefined, fallback: number, max: number): number {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new Error('Invalid model routing configuration.');
  return value;
}
export function upperModelCostMicros(model: string, inputTokens: number, outputTokens: number): number {
  const price = prices[model];
  if (!price || !Number.isSafeInteger(inputTokens) || inputTokens < 0 || inputTokens > DEFAULT_MAX_INPUT || !Number.isSafeInteger(outputTokens) || outputTokens < 0 || outputTokens > DEFAULT_MAX_OUTPUT) throw new Error('Model pricing or token limits are unavailable.');
  return Math.ceil(inputTokens * price.input + outputTokens * price.output);
}
function ceiling(model: string, value: number): number { const unit = model === 'gpt-6-luna' ? 1000 : 10000; return Math.ceil(value / unit) * unit; }
function resolveFamily(ids: readonly string[], family: 'luna' | 'terra' | 'sol'): string {
  const matches = ids.flatMap(id => {
    const match = new RegExp(`^gpt-(\\d+)(?:\\.(\\d+))?-${family}$`).exec(id);
    return match ? [{ id, major: Number(match[1]), minor: Number(match[2] ?? 0) }] : [];
  });
  matches.sort((a, b) => b.major - a.major || b.minor - a.minor);
  const selected = matches[0]?.id;
  if (!selected || !prices[selected]) throw new Error(`Current ${family} model or its price is unavailable.`);
  return selected;
}
export function createRoutingPolicy(routine: string, repair: string, configuration: GeneralImageRoutingConfiguration = {}, critic = 'gpt-6-luna', expertCritic = repair): GeneralImageModelRoutingPolicy {
  const policy = {
    routine: { model: routine, maxCostMicrosPerCall: ceiling(routine, upperModelCostMicros(routine, DEFAULT_MAX_INPUT, DEFAULT_MAX_OUTPUT)) },
    repair: { model: repair, maxCostMicrosPerCall: ceiling(repair, upperModelCostMicros(repair, DEFAULT_MAX_INPUT, DEFAULT_MAX_OUTPUT)) },
    critic: { model: critic, maxCostMicrosPerCall: ceiling(critic, upperModelCostMicros(critic, DEFAULT_MAX_INPUT, DEFAULT_MAX_OUTPUT)) },
    'expert-critic': { model: expertCritic, maxCostMicrosPerCall: ceiling(expertCritic, upperModelCostMicros(expertCritic, DEFAULT_MAX_INPUT, DEFAULT_MAX_OUTPUT)) },
    maxRepairCallsPerTask: option(configuration.maxRepairCallsPerTask, 8, 24),
    maxConcurrentModelCalls: option(configuration.maxConcurrentModelCalls, 4, 8),
    maxInputTokens: DEFAULT_MAX_INPUT,
    maxOutputTokens: DEFAULT_MAX_OUTPUT,
  };
  const policyId = createHash('sha256').update(JSON.stringify(policy)).digest('hex');
  return Object.freeze({ policyId, ...policy, routine: Object.freeze(policy.routine), repair: Object.freeze(policy.repair), critic: Object.freeze(policy.critic), 'expert-critic': Object.freeze(policy['expert-critic']) });
}
export async function resolveRoutingPolicy(fetcher: typeof fetch, key: string, signal: AbortSignal, configuration: GeneralImageRoutingConfiguration = {}): Promise<GeneralImageModelRoutingPolicy> {
  if (!key || signal.aborted) throw new DOMException('Model catalog unavailable.', 'AbortError');
  const response = await fetcher(CATALOG_ENDPOINT, { method: 'GET', headers: { Authorization: `Bearer ${key}` }, redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]) });
  if (!response.ok) { await response.body?.cancel(); throw new Error('Model catalog unavailable.'); }
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Model catalog is unavailable.');
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > MAX_CATALOG_BYTES) throw new Error('Model catalog exceeds its bound.');
      chunks.push(part.value);
    }
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
  const data: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!isRecord(data) || !Array.isArray(data.data) || data.data.length > 10000 || data.data.some(item => !isRecord(item) || typeof item.id !== 'string' || item.id.length > 128)) throw new Error('Model catalog is invalid.');
  const ids = data.data.map(item => item.id as string);
  const latestRoutine = resolveFamily(ids, 'terra');
  const repair = resolveFamily(ids, 'sol');
  const critic = resolveFamily(ids, 'luna');
  const routine = configuration.model?.trim() || latestRoutine;
  if (!ids.includes(routine) || !prices[routine]) throw new Error('Configured model or its price is unavailable.');
  if (signal.aborted) throw new DOMException('Model catalog cancelled.', 'AbortError');
  return createRoutingPolicy(routine, repair, configuration, critic, repair);
}
export function parseProviderUsage(value: unknown, model: string, counted: number, outputLimit: number): GeneralImageModelUsage | null {
  if (!isRecord(value) || !Number.isSafeInteger(value.input_tokens) || !Number.isSafeInteger(value.output_tokens)) return null;
  const inputTokens = value.input_tokens as number; const outputTokens = value.output_tokens as number;
  const details = isRecord(value.input_tokens_details) ? value.input_tokens_details : {};
  const cached = details.cached_tokens ?? 0; const written = details.cache_write_tokens ?? 0;
  if (!Number.isSafeInteger(cached) || !Number.isSafeInteger(written) || inputTokens < 0 || inputTokens > counted || outputTokens < 0 || outputTokens > outputLimit || (cached as number) < 0 || (written as number) < 0 || (cached as number) + (written as number) > inputTokens) return null;
  return { inputTokens, outputTokens, cachedInputTokens: cached as number, cacheWriteTokens: written as number, estimatedCostMicros: upperModelCostMicros(model, inputTokens, outputTokens) };
}
