/**
 * Cross-vendor cassette replay (DT5).
 *
 * The council needs the SAME suite to run against three vendors without a
 * network. This file proves that end to end for each one, and it does it the
 * way the cassette module intends: the recording seam is the transport's
 * injected `fetcher`, so a replay re-runs the real request builder and the real
 * normalizer. Recording an already-normalized result would prove nothing about
 * either.
 */
import { describe, expect, it } from 'vitest';

import { anthropicNodeResponder } from './anthropicNodeTransport';
import { geminiNodeResponder } from './geminiNodeTransport';
import { openAiNodeResponder } from './openaiNodeTransport';
import { GEMINI_AUTOMATION_DEFAULT_MODEL } from './providerDefaults';
import {
  createCassetteResponderFetcher,
  recordProviderCassetteV1,
  type ProviderCassetteTransportV1,
} from './providerCassette';
import { openAiAutomationUserInput, parseOpenAiAutomationResponse, type OpenAiResponsesRequest } from './responsesProtocol';
import type { AutomationProvider } from './providerModelSelection';

interface Recorded {
  readonly endpoint: string;
  readonly requestBody: string;
}

/** Captures the exact bytes a transport puts on the wire, then answers canned. */
function recordingFetcher(responseBody: string, recorded: Recorded[]): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    recorded.push({ endpoint: String(input), requestBody: String(init?.body) });
    return new Response(responseBody, { headers: { 'content-type': 'application/json' }, status: 200 });
  }) as unknown as typeof fetch;
}

function request(model: string, tools: OpenAiResponsesRequest['tools'] = []): OpenAiResponsesRequest {
  return {
    input: [openAiAutomationUserInput('Warm the highlights')],
    instructions: 'You are the harness.',
    max_output_tokens: 2048,
    model,
    parallel_tool_calls: false,
    store: false,
    tool_choice: 'auto',
    tools,
  };
}

const RECIPE_TOOL = {
  description: 'Apply a recipe.',
  name: 'gimpshop_apply_recipe',
  parameters: { additionalProperties: false, properties: { json: { type: 'string' } }, required: ['json'], type: 'object' },
  strict: false as const,
  type: 'function' as const,
};

/** The comparable part of a normalized turn: the tool call, minus vendor-local ids. */
function comparableCalls(value: unknown): { arguments: string; name: string }[] {
  const parsed = parseOpenAiAutomationResponse(value);
  expect(parsed.errors).toEqual([]);
  return parsed.functionCalls.map((call) => ({ arguments: JSON.stringify(call.arguments), name: call.name }));
}

interface VendorCase {
  readonly provider: AutomationProvider;
  readonly transport: ProviderCassetteTransportV1;
  readonly responseBody: string;
  readonly responder: (fetcher: typeof fetch) => (request: OpenAiResponsesRequest) => Promise<unknown>;
  readonly request: OpenAiResponsesRequest;
}

const VENDORS: readonly VendorCase[] = [
  {
    provider: 'anthropic',
    request: request('claude-opus-5', [RECIPE_TOOL]),
    responder: (fetcher) => anthropicNodeResponder({ apiKey: 'test-key', fetcher }),
    responseBody: JSON.stringify({
      content: [
        { text: 'Applying the recipe.', type: 'text' },
        { id: 'toolu_01', input: { json: '{"steps":[]}' }, name: 'gimpshop_apply_recipe', type: 'tool_use' },
      ],
      id: 'msg_01',
      role: 'assistant',
      stop_reason: 'tool_use',
      type: 'message',
      usage: { input_tokens: 42, output_tokens: 8 },
    }),
    transport: 'messages',
  },
  {
    provider: 'gemini',
    request: request(GEMINI_AUTOMATION_DEFAULT_MODEL, [RECIPE_TOOL]),
    responder: (fetcher) => geminiNodeResponder({ apiKey: 'test-key', fetcher }),
    responseBody: JSON.stringify({
      candidates: [{
        content: { parts: [{ functionCall: { args: { json: '{"steps":[]}' }, name: 'gimpshop_apply_recipe' } }] },
        finishReason: 'STOP',
      }],
      responseId: 'gemini-response-1',
    }),
    transport: 'generate-content',
  },
  {
    provider: 'openai',
    request: request('gpt-5-mini', [RECIPE_TOOL]),
    responder: (fetcher) => openAiNodeResponder({ apiKey: 'test-key', fetcher }),
    responseBody: JSON.stringify({
      id: 'resp_01',
      output: [{
        arguments: '{"json":"{\\"steps\\":[]}"}',
        call_id: 'call_01',
        name: 'gimpshop_apply_recipe',
        type: 'function_call',
      }],
      output_text: '',
      status: 'completed',
    }),
    transport: 'openai-responses',
  },
];

describe('cross-vendor cassette replay', () => {
  for (const vendor of VENDORS) {
    it('records and replays a ' + vendor.provider + ' tool-call turn with no network', async () => {
      const recorded: Recorded[] = [];
      const live = await vendor.responder(recordingFetcher(vendor.responseBody, recorded))(vendor.request);
      expect(recorded).toHaveLength(1);

      const cassette = await recordProviderCassetteV1({
        endpoint: recorded[0].endpoint,
        method: 'POST',
        recordedWith: 'dt5-cross-vendor-suite',
        requestBody: recorded[0].requestBody,
        responseBody: vendor.responseBody,
        status: 200,
      });
      expect(cassette.transport).toBe(vendor.transport);
      // The host never reaches disk; only the endpoint path does.
      expect(cassette.path.startsWith('/')).toBe(true);

      const dispatched: string[] = [];
      const replayFetcher = createCassetteResponderFetcher(
        { cassettes: [cassette] },
        { onDispatch: (hit) => dispatched.push(hit.requestKey) },
      );
      const replayed = await vendor.responder(replayFetcher)(vendor.request);

      expect(dispatched).toEqual([cassette.requestKey]);
      // Vendor-local correlation ids (and Gemini's replay token) differ per run
      // by design; what must be stable is the tool call the harness receives.
      expect(comparableCalls(replayed)).toEqual(comparableCalls(live));
      expect(comparableCalls(replayed)).toEqual([{ arguments: '{"json":"{\\"steps\\":[]}"}', name: 'gimpshop_apply_recipe' }]);
    });

    it('misses rather than reaching the network when a ' + vendor.provider + ' request drifts', async () => {
      const recorded: Recorded[] = [];
      await vendor.responder(recordingFetcher(vendor.responseBody, recorded))(vendor.request);
      const cassette = await recordProviderCassetteV1({
        endpoint: recorded[0].endpoint,
        method: 'POST',
        recordedWith: 'dt5-cross-vendor-suite',
        requestBody: recorded[0].requestBody,
        responseBody: vendor.responseBody,
        status: 200,
      });
      const replayFetcher = createCassetteResponderFetcher({ cassettes: [cassette] });
      const drifted = { ...vendor.request, instructions: 'You are a different harness.' };

      await expect(vendor.responder(replayFetcher)(drifted)).rejects.toBeInstanceOf(Error);
    });
  }

  it('covers every declared transport that a shipped responder can produce', () => {
    // `interactions` is deliberately absent: its responder exists but no caller
    // is wired to it yet (`geminiInteractionsNodeResponder`), and the existing
    // cassette suite already covers that path's classification.
    expect(VENDORS.map((vendor) => vendor.transport).sort())
      .toEqual(['generate-content', 'messages', 'openai-responses']);
  });
});
