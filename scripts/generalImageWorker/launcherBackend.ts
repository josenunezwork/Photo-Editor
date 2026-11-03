import { createGeneralImageProviderBackend } from './provider';
import { createGeminiGeneralImageProviderBackend } from './geminiProvider';
import { createGeminiRoutingPolicy } from './geminiProviderRouting';
import { createGeminiImageService, createGeminiOriginalReferenceImageService, GEMINI_IMAGE_MIN_RESERVATION_MICROS } from './geminiImageService';
import { createGeneralImageMixedBackend } from './mixedBackend';
import type { GeneralImageWorkerBackend } from './service';

export interface GeneralImageLauncherBackendConfiguration {
  readonly plannerProvider: 'openai' | 'gemini';
  readonly imageProvider: 'openai' | 'gemini';
  readonly imageCost: number | null;
  readonly originalReference?: boolean;
  readonly model?: string;
  readonly maxRepairCallsPerTask: number;
  readonly maxConcurrentModelCalls: number;
}

export function generalImageLauncherBackendConfiguration(args: readonly string[]): GeneralImageLauncherBackendConfiguration {
  const stringArgument = (name: string): string | null => {
    const index = args.indexOf(name); if (index < 0) return null;
    const value = args[index + 1]; if (!value || value.startsWith('-')) throw new Error('Invalid ' + name + ' value.'); return value;
  };
  const boundedNumber = (name: string, fallback: number, maximum: number): number => {
    const raw = stringArgument(name); const value = raw === null ? fallback : Number(raw);
    if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw new Error('Invalid ' + name + ' value.'); return value;
  };
  const plannerProvider = stringArgument('--planner-provider') ?? 'openai';
  if (plannerProvider !== 'openai' && plannerProvider !== 'gemini') throw new Error('Invalid --planner-provider value.');
  const imageProvider = stringArgument('--image-provider') ?? 'openai';
  if (imageProvider !== 'openai' && imageProvider !== 'gemini') throw new Error('Invalid --image-provider value.');
  const rawCost = stringArgument('--image-cost-micros'); const imageCost = rawCost === null ? null : Number(rawCost);
  if (imageCost !== null && (!Number.isSafeInteger(imageCost) || imageCost < 1 || imageCost > 100_000_000 || imageProvider === 'gemini' && imageCost < GEMINI_IMAGE_MIN_RESERVATION_MICROS)) throw new Error('Invalid --image-cost-micros value.');
  if (plannerProvider === 'gemini' && imageProvider === 'openai' && imageCost !== null) throw new Error('Gemini planning with the OpenAI image service is unavailable; select --image-provider gemini or omit --image-cost-micros.');
  const originalReference = stringArgument('--image-original-reference') ?? 'disabled';
  if (!['disabled', 'enabled'].includes(originalReference) || originalReference === 'enabled' && (imageProvider !== 'gemini' || imageCost === null)) throw new Error('Original reference requires an admitted Gemini image service.');
  const configuration: GeneralImageLauncherBackendConfiguration = {
    plannerProvider, imageProvider, imageCost, ...(originalReference === 'enabled' ? { originalReference: true } : {}), model: stringArgument('--routine-model') ?? undefined,
    maxRepairCallsPerTask: boundedNumber('--model-repair-calls', 24, 24),
    maxConcurrentModelCalls: boundedNumber('--model-concurrency', 4, 8),
  };
  if (plannerProvider === 'gemini') createGeminiRoutingPolicy(configuration);
  return configuration;
}

/** Only the selected model recipient receives credentials; image recipients are selected independently. */
export function createGeneralImageLauncherBackend(configuration: GeneralImageLauncherBackendConfiguration, environment: Readonly<{ OPENAI_API_KEY?: string; GEMINI_API_KEY?: string; GOOGLE_API_KEY?: string }>, workerId: string, fetcher?: typeof fetch): GeneralImageWorkerBackend {
  if (configuration.plannerProvider === 'gemini' && configuration.imageProvider === 'openai' && configuration.imageCost !== null) throw new Error('Gemini planning with the OpenAI image service is unavailable.');
  if (configuration.originalReference && (configuration.imageProvider !== 'gemini' || configuration.imageCost === null)) throw new Error('Original reference requires an admitted Gemini image service.');
  const common = { workerId, fetcher, model: configuration.model, maxRepairCallsPerTask: configuration.maxRepairCallsPerTask, maxConcurrentModelCalls: configuration.maxConcurrentModelCalls };
  const planner = configuration.plannerProvider === 'gemini'
    ? createGeminiGeneralImageProviderBackend({ ...common, environment: { GEMINI_API_KEY: environment.GEMINI_API_KEY?.trim() || environment.GOOGLE_API_KEY?.trim() } })
    : createGeneralImageProviderBackend({ ...common, environment: { OPENAI_API_KEY: environment.OPENAI_API_KEY }, imageService: configuration.imageProvider === 'openai' && configuration.imageCost !== null ? { maxCostMicrosPerCall: configuration.imageCost } : null });
  if (configuration.imageProvider !== 'gemini' || configuration.imageCost === null) return planner;
  const key = environment.GEMINI_API_KEY?.trim() || environment.GOOGLE_API_KEY?.trim() || '';
  const unavailableImageService = { status: async (): Promise<never> => { throw new Error('Gemini image service is unavailable.'); }, imageEdit: async (): Promise<never> => { throw new Error('Gemini image service is unavailable.'); } };
  return createGeneralImageMixedBackend({ planner, imageService: key ? (configuration.originalReference ? createGeminiOriginalReferenceImageService : createGeminiImageService)({ apiKey: key, maxCostMicrosPerCall: configuration.imageCost, fetcher }) : unavailableImageService });
}
