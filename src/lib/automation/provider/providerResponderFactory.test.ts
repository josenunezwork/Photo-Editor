import { describe, expect, it, vi } from 'vitest';

import {
  createAutomationProviderResponder,
  disposeAutomationProviderResponder,
  type AutomationProviderEnvironmentV1,
} from './providerResponderFactory';
import { AUTOMATION_PROVIDERS, type AutomationProvider } from './providerModelSelection';
import { openAiAutomationUserInput, type OpenAiResponsesRequest } from './responsesProtocol';
import { GEMINI_AUTOMATION_DEFAULT_MODEL } from './providerDefaults';

const ENVIRONMENT: AutomationProviderEnvironmentV1 = Object.freeze({
  ANTHROPIC_API_KEY: 'anthropic-test-key',
  GEMINI_API_KEY: 'gemini-test-key',
  OPENAI_API_KEY: 'openai-test-key',
});

const MODELS: Readonly<Record<AutomationProvider, string>> = {
  anthropic: 'claude-opus-5',
  gemini: GEMINI_AUTOMATION_DEFAULT_MODEL,
  openai: 'gpt-5-mini',
};

const RESPONSES: Readonly<Record<AutomationProvider, unknown>> = {
  anthropic: {
    content: [{ text: 'ok', type: 'text' }],
    id: 'msg_01', role: 'assistant', stop_reason: 'end_turn', type: 'message',
    usage: { input_tokens: 11, output_tokens: 2 },
  },
  gemini: {
    candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }],
    responseId: 'gemini-1',
  },
  openai: { id: 'resp_01', output: [], output_text: 'ok', status: 'completed' },
};

function request(model: string): OpenAiResponsesRequest {
  return {
    input: [openAiAutomationUserInput('Warm the highlights')],
    instructions: 'You are the harness.',
    max_output_tokens: 1024,
    model,
    parallel_tool_calls: false,
    store: false,
    tool_choice: 'auto',
    tools: [],
  };
}

function fetcherFor(provider: AutomationProvider): { calls: string[]; fetcher: typeof fetch } {
  const calls: string[] = [];
  return {
    calls,
    fetcher: (async (input: RequestInfo | URL): Promise<Response> => {
      calls.push(String(input));
      return new Response(JSON.stringify(RESPONSES[provider]), {
        headers: { 'content-type': 'application/json' }, status: 200,
      });
    }) as unknown as typeof fetch,
  };
}

describe('automation provider responder factory', () => {
  it('builds a working responder for every arm of the union', async () => {
    for (const provider of AUTOMATION_PROVIDERS) {
      const { calls, fetcher } = fetcherFor(provider);
      const responder = createAutomationProviderResponder({ environment: ENVIRONMENT, fetcher, provider });
      await expect(responder(request(MODELS[provider]))).resolves.toBeTruthy();
      expect(calls).toHaveLength(1);
      // Each arm must reach its own vendor's host, never a shared default.
      expect(new URL(calls[0]).hostname).toContain(provider === 'gemini' ? 'googleapis' : provider);
      disposeAutomationProviderResponder(responder);
    }
  });

  /**
   * The whole point of concentrating dispatch here: a missing arm used to mean
   * "route to whichever branch the `else` happened to be", which is a
   * wrong-vendor request rather than an error. The default arm makes it loud.
   */
  it('refuses a provider outside the union instead of falling through to a vendor', () => {
    expect(() => createAutomationProviderResponder({
      environment: ENVIRONMENT,
      provider: 'mistral' as AutomationProvider,
    })).toThrow('Unsupported automation provider: mistral');
  });

  it('reads each vendor credential from its own environment variable', () => {
    expect(() => createAutomationProviderResponder({ environment: {}, provider: 'anthropic' }))
      .toThrow('ANTHROPIC_API_KEY is required');
    expect(() => createAutomationProviderResponder({ environment: {}, provider: 'gemini' }))
      .toThrow('GEMINI_API_KEY or GOOGLE_API_KEY is required');
    expect(() => createAutomationProviderResponder({ environment: {}, provider: 'openai' }))
      .toThrow('OPENAI_API_KEY is required');
    // The Gemini arm accepts either of its two documented variables.
    expect(() => createAutomationProviderResponder({
      environment: { GOOGLE_API_KEY: 'google-test-key' }, provider: 'gemini',
    })).not.toThrow();
  });

  it('routes Anthropic-only options to the Anthropic arm alone', async () => {
    const onUsage = vi.fn();
    const { calls, fetcher } = fetcherFor('anthropic');
    const responder = createAutomationProviderResponder({
      effort: 'high',
      environment: ENVIRONMENT,
      fetcher,
      onUsage,
      provider: 'anthropic',
    });
    await responder(request(MODELS.anthropic));
    expect(onUsage).toHaveBeenCalledWith({
      cacheCreationInputTokens: 0, cacheReadInputTokens: 0, inputTokens: 11, outputTokens: 2,
    });
    expect(calls).toHaveLength(1);

    // The same options on another vendor are inert, not an error: a caller that
    // sweeps providers should not have to strip vendor-specific hints.
    const gemini = fetcherFor('gemini');
    const geminiResponder = createAutomationProviderResponder({
      effort: 'high', environment: ENVIRONMENT, fetcher: gemini.fetcher, onUsage, provider: 'gemini',
    });
    await geminiResponder(request(MODELS.gemini));
    expect(onUsage).toHaveBeenCalledTimes(1);
    disposeAutomationProviderResponder(geminiResponder);
  });

  it('disposes any responder without needing the caller to know which vendor keeps state', () => {
    for (const provider of AUTOMATION_PROVIDERS) {
      const responder = createAutomationProviderResponder({
        environment: ENVIRONMENT, fetcher: fetcherFor(provider).fetcher, provider,
      });
      expect(() => disposeAutomationProviderResponder(responder)).not.toThrow();
      expect(() => disposeAutomationProviderResponder(responder)).not.toThrow();
    }
  });
});
