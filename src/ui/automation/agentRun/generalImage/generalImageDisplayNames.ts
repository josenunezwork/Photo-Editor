import type { GeneralImageImageServiceDescriptor, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { GEMINI_4_CARBON_MODEL } from '@/lib/automation/provider/providerDefaults';

/** Subscription CLI planners run on the person's local CLI sign-in and settle at $0 on metered API ledgers. */
const SUBSCRIPTION_CLI_PLANNERS: ReadonlySet<string> = new Set(['codex-cli', 'claude-cli', 'agy-cli']);

/** Effort suffixes appended by CLI model selectors that are stripped before matching the model family name. */
const EFFORT_SUFFIX_PATTERN = /-(?:none|low|medium|high|xhigh|max)$/;

const MODEL_DISPLAY_NAMES: Readonly<Record<string, string>> = Object.freeze({
  'gpt-6.2-sol': 'GPT-6.2 Sol',
  'gpt-6.1-sol': 'GPT-6.1 Sol',
  'gpt-6.1-terra': 'GPT-6.1 Terra',
  'gpt-6-luna': 'GPT-6 Luna',
  'gpt-oss-120b': 'GPT-OSS 120B',
  'gemini-4-neon': 'Gemini 4 Neon',
  [GEMINI_4_CARBON_MODEL]: 'Gemini 4 Carbon',
  'gemini-4-argon': 'Gemini 4 Argon',
  'gemini-4-hydrogen': 'Gemini 4 Hydrogen',
  'gemini-3.8-flash': 'Gemini 3.8 Flash',
  'claude-opus-5-5': 'Claude Opus 5.5',
  'claude-sonnet-5-5': 'Claude Sonnet 5.5',
  'claude-fable-5-2': 'Claude Fable 5.2',
  'gemini-nano-banana-3': 'Gemini',
  'gemini-nano-banana-2.1': 'Gemini',
  'gemini-3.1-flash-lite-image': 'Gemini',
  'gpt-image-2.6-sunburst': 'OpenAI',
  'gpt-image-2.5-sunburst': 'OpenAI',
});

const PROVIDER_DISPLAY_NAMES: Readonly<Record<string, string>> = Object.freeze({
  gemini: 'Gemini',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  'claude-cli': 'Claude',
  'codex-cli': 'Codex',
  'agy-cli': 'Antigravity',
  agy: 'Google, through your Antigravity sign-in',
});

function lookupModelDisplayName(model: string): string | null {
  const normalized = model.trim().toLowerCase();
  if (!normalized) return null;
  if (Object.hasOwn(MODEL_DISPLAY_NAMES, normalized)) return MODEL_DISPLAY_NAMES[normalized]!;
  const stripped = normalized.replace(EFFORT_SUFFIX_PATTERN, '');
  if (stripped !== normalized && Object.hasOwn(MODEL_DISPLAY_NAMES, stripped)) {
    return MODEL_DISPLAY_NAMES[stripped]!;
  }
  return null;
}

function lookupProviderDisplayName(provider: string): string | null {
  const normalized = provider.trim().toLowerCase();
  return normalized && Object.hasOwn(PROVIDER_DISPLAY_NAMES, normalized)
    ? PROVIDER_DISPLAY_NAMES[normalized]!
    : null;
}

/**
 * Returns true when the worker's planner uses a metered paid API rather than a local subscription CLI.
 * Unknown providers fail closed as paid APIs so spending limits stay disclosed.
 */
export function isPaidApiPlanner(
  worker: Pick<GeneralImageWorkerStatus, 'provider' | 'modelRouting'> | null | undefined,
): boolean {
  if (!worker) return false;
  const provider = (worker.modelRouting?.plannerProvider ?? worker.provider).trim().toLowerCase();
  return !SUBSCRIPTION_CLI_PLANNERS.has(provider);
}

/**
 * Plain human display name for the paired planner (model first, then provider).
 * Never returns raw tool or model identifiers; unknown pairs return null so the UI omits the parenthetical.
 */
export function plannerDisplayName(
  worker: Pick<GeneralImageWorkerStatus, 'provider' | 'model'> | null | undefined,
): string | null {
  if (!worker) return null;
  return lookupModelDisplayName(worker.model) ?? lookupProviderDisplayName(worker.provider);
}

/**
 * Plain human display name for the paired image service (provider first, then model).
 * Never returns raw tool or model identifiers; unknown pairs return null so the UI omits the parenthetical.
 */
export function imageServiceDisplayName(
  service: Pick<GeneralImageImageServiceDescriptor, 'provider' | 'model'> | null | undefined,
): string | null {
  if (!service) return null;
  return lookupProviderDisplayName(service.provider) ?? lookupModelDisplayName(service.model);
}

/**
 * The same name for the service a remembered setup approved, kept there as "provider / model". Null once the engine has
 * said it uses another service or none: a send then goes back to the person's choice, so the approved one is not paid.
 */
export function approvedImageServiceDisplayName(approved: string | null | undefined, worker: Readonly<{ imageService: Pick<GeneralImageImageServiceDescriptor, 'provider' | 'model'> | null }> | null = null): string | null {
  const [provider, model, ...rest] = approved?.split(' / ') ?? [];
  if (!provider || !model || rest.length > 0) return null;
  if (worker && (worker.imageService?.provider !== provider || worker.imageService.model !== model)) return null;
  return imageServiceDisplayName({ provider, model } as Pick<GeneralImageImageServiceDescriptor, 'provider' | 'model'>);
}
