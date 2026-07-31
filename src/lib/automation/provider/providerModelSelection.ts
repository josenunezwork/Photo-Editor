export type AutomationProvider = 'gemini' | 'openai';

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

  if (provider === 'gemini' && belongsToOpenAi) {
    return 'Model “' + requestedModel + '” is an OpenAI model; use --provider openai or choose a Gemini model.';
  }

  if (provider === 'openai' && belongsToGemini) {
    return 'Model “' + requestedModel + '” is a Gemini model; use --provider gemini or choose an OpenAI model.';
  }

  return null;
}

export function assertProviderModelMatch(provider: AutomationProvider, model: string | undefined): void {
  const mismatch = providerModelMismatch(provider, model);

  if (mismatch) {
    throw new Error(mismatch);
  }
}
