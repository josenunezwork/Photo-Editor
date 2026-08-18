/**
 * The one production switch over `AutomationProvider` (DT5).
 *
 * Before this module every caller open-coded a two-armed ternary
 * (`provider === 'gemini' ? … : openai`), which is not a switch at all: adding
 * a third vendor silently routed it to whichever arm the `else` happened to be.
 * Concentrating the dispatch here means a fourth vendor is a compile error in
 * exactly one place — the `never` guard below — rather than a wrong-endpoint
 * bug at run time.
 *
 * Node/loopback only. This module reaches every provider transport, so nothing
 * on a browser-reachable path may import it (`AGENTS.md`: provider credentials
 * and network transports stay Node or same-device loopback concerns).
 */
import {
  anthropicNodeResponder,
  resolveAnthropicApiKey,
  type AnthropicJsonOutputFormatV1,
  type AnthropicTurnUsageV1,
} from './anthropicNodeTransport';
import type { AnthropicEffortV1 } from './anthropicDefaults';
import { disposeGeminiNodeResponder, geminiNodeResponder, resolveGeminiApiKey } from './geminiNodeTransport';
import { openAiNodeResponder } from './openaiNodeTransport';
import type { GeminiThinkingLevel } from './providerDefaults';
import type { AutomationProvider } from './providerModelSelection';
import type { OpenAiResponsesRequest } from './responsesProtocol';

export type AutomationProviderResponder = (request: OpenAiResponsesRequest) => Promise<unknown>;

/**
 * The credential surface, named explicitly rather than taking `process.env`:
 * a typed shape is what keeps a key from being read out of an ambient global
 * somewhere deep in the call stack.
 */
export interface AutomationProviderEnvironmentV1 {
  readonly ANTHROPIC_API_KEY?: string;
  readonly GEMINI_API_KEY?: string;
  readonly GOOGLE_API_KEY?: string;
  readonly OPENAI_API_KEY?: string;
}

export interface AutomationProviderResponderOptionsV1 {
  readonly provider: AutomationProvider;
  readonly environment: AutomationProviderEnvironmentV1;
  readonly fetcher?: typeof fetch;
  readonly signal?: AbortSignal;
  /** Gemini-only reasoning hint; ignored by the other vendors. */
  readonly thinkingLevel?: GeminiThinkingLevel;
  /** Anthropic-only `output_config.effort`; ignored by the other vendors. */
  readonly effort?: AnthropicEffortV1 | null;
  /** Anthropic-only `output_config.format`; ignored by the other vendors. */
  readonly outputFormat?: AnthropicJsonOutputFormatV1 | null;
  /** Anthropic-only cost telemetry sink (ADR 0025: cost, never authority). */
  readonly onUsage?: (usage: AnthropicTurnUsageV1) => void;
}

export function createAutomationProviderResponder(
  options: AutomationProviderResponderOptionsV1,
): AutomationProviderResponder {
  const { environment, fetcher, provider, signal } = options;

  switch (provider) {
    case 'gemini':
      return geminiNodeResponder({
        apiKey: resolveGeminiApiKey(environment),
        fetcher,
        signal,
        thinkingLevel: options.thinkingLevel,
      });
    case 'openai':
      return openAiNodeResponder({
        apiKey: environment.OPENAI_API_KEY,
        fetcher,
        signal,
      });
    case 'anthropic':
      return anthropicNodeResponder({
        apiKey: resolveAnthropicApiKey(environment),
        effort: options.effort ?? null,
        fetcher,
        onUsage: options.onUsage,
        outputFormat: options.outputFormat ?? null,
        signal,
      });
    default: {
      // A new arm of AutomationProvider fails to compile here, on purpose.
      const exhaustive: never = provider;
      throw new Error('Unsupported automation provider: ' + String(exhaustive));
    }
  }
}

/**
 * Releases per-run continuation state. Only Gemini keeps any, but a caller that
 * dispatches by union should not have to know which vendor that is.
 */
export function disposeAutomationProviderResponder(responder: AutomationProviderResponder): void {
  disposeGeminiNodeResponder(responder);
}
