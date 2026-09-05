import { OPENAI_AUTOMATION_DEFAULT_MODEL } from './providerDefaults';
import {
  type OpenAiResponsesRequest,
} from './responsesProtocol';
import { redactOpenAiAutomationSecrets } from '@/lib/automation/recipe/reports';

export const OPENAI_AUTOMATION_DEFAULT_ENDPOINT = 'https://api.openai.com/v1/responses';

export function openAiNodeResponder(options: {
  apiKey?: string;
  endpoint?: string;
  fetcher?: typeof fetch;
  signal?: AbortSignal;
}): (request: OpenAiResponsesRequest) => Promise<unknown> {
  const apiKey = options.apiKey?.trim() ?? '';

  if (!apiKey) {
    throw new Error('OPENAI_API_KEY is required for live OpenAI automation.');
  }

  return async (request) => {
    let response: Response;

    try {
      response = await (options.fetcher ?? fetch)(options.endpoint ?? OPENAI_AUTOMATION_DEFAULT_ENDPOINT, {
        body: JSON.stringify(request),
        headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
        method: 'POST',
        signal: options.signal,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);

      throw new Error(redactOpenAiAutomationSecrets(message));
    }

    if (!response.ok) {
      const responseText = redactOpenAiAutomationSecrets((await response.text()).slice(0, 1000));
      const status = response.status.toString() + (response.statusText ? ' ' + response.statusText : '');

      throw new Error('OpenAI request failed: ' + status + (responseText ? '\n' + responseText : ''));
    }

    return response.json() as Promise<unknown>;
  };
}

export { OPENAI_AUTOMATION_DEFAULT_MODEL };
