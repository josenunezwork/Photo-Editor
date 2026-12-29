/**
 * The closed set of vendors a local runner may dispatch to, plus the
 * cross-vendor model guard.
 *
 * The guard is deliberately *vendor-shaped* rather than an allowlist of known
 * model ids: an allowlist would have to be edited every time a vendor ships a
 * model, and the failure it exists to catch is not "unknown model" (the vendor
 * reports that itself, clearly) but "you pointed a Gemini key at a GPT id and
 * got a confusing 404". Keep that discipline when adding an arm — one prefix
 * pattern per vendor, and a message that names the fix in both directions.
 *
 * `'anthropic'` has no adapter here. Anything that branches on this union must
 * branch exhaustively and refuse it, never let it fall through to another vendor.
 */
export type AutomationProvider = 'gemini' | 'openai' | 'anthropic';

/** Canonical order for anything that must enumerate providers deterministically. */
export const AUTOMATION_PROVIDERS: readonly AutomationProvider[] = Object.freeze([
  'gemini', 'openai', 'anthropic',
] as const);

function normalizedModel(model: string): string {
  return model.trim().toLowerCase();
}

export function providerModelMismatch(provider: AutomationProvider, model: string | undefined): string | null {
  const requestedModel = model?.trim();

  if (!requestedModel) {
    return null;
  }

  const normalized = normalizedModel(requestedModel);
  const belongsToOpenAi = /^(?:gpt-|o\d)/.test(normalized);
  const belongsToGemini = /^gemini-/.test(normalized);
  const belongsToAnthropic = /^claude-/.test(normalized);

  if (provider === 'gemini' && belongsToOpenAi) {
    return 'Model “' + requestedModel + '” is an OpenAI model; use --provider openai or choose a Gemini model.';
  }

  if (provider === 'gemini' && belongsToAnthropic) {
    return 'Model “' + requestedModel + '” is an Anthropic model; use --provider anthropic or choose a Gemini model.';
  }

  if (provider === 'openai' && belongsToGemini) {
    return 'Model “' + requestedModel + '” is a Gemini model; use --provider gemini or choose an OpenAI model.';
  }

  if (provider === 'openai' && belongsToAnthropic) {
    return 'Model “' + requestedModel + '” is an Anthropic model; use --provider anthropic or choose an OpenAI model.';
  }

  if (provider === 'anthropic' && belongsToOpenAi) {
    return 'Model “' + requestedModel + '” is an OpenAI model; use --provider openai or choose an Anthropic model.';
  }

  if (provider === 'anthropic' && belongsToGemini) {
    return 'Model “' + requestedModel + '” is a Gemini model; use --provider gemini or choose an Anthropic model.';
  }

  return null;
}

export function assertProviderModelMatch(provider: AutomationProvider, model: string | undefined): void {
  const mismatch = providerModelMismatch(provider, model);

  if (mismatch) {
    throw new Error(mismatch);
  }
}
