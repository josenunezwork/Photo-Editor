import { describe, expect, it, vi } from 'vitest';

import {
  ANTHROPIC_AUTOMATION_API_VERSION,
  ANTHROPIC_AUTOMATION_DEFAULT_ENDPOINT,
  ANTHROPIC_AUTOMATION_DEFAULT_MODEL,
  AnthropicProviderTerminalClassification,
  AnthropicProviderTerminalError,
  anthropicMessagesRequestBody,
  anthropicNodeResponder,
  anthropicTurnUsage,
  normalizeAnthropicAutomationResponse,
  resolveAnthropicApiKey,
} from './anthropicNodeTransport';
import { openAiAutomationUserInput, type OpenAiResponsesRequest } from './responsesProtocol';

const PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgo=';

function request(overrides: Partial<OpenAiResponsesRequest> = {}): OpenAiResponsesRequest {
  return {
    input: [openAiAutomationUserInput('Warm the highlights')],
    instructions: 'You are the harness.',
    max_output_tokens: 2048,
    model: 'claude-opus-5',
    parallel_tool_calls: false,
    store: false,
    tool_choice: 'auto',
    tools: [],
    ...overrides,
  };
}

function tool(parameters: unknown = { properties: {}, type: 'object' }) {
  return { description: 'Apply a recipe.', name: 'gimpshop_apply_recipe', parameters, strict: false as const, type: 'function' as const };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' }, status });
}

function messageResponse(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    content: [{ text: 'Two directions follow.', type: 'text' }],
    id: 'msg_01',
    model: 'claude-opus-5',
    role: 'assistant',
    stop_reason: 'end_turn',
    type: 'message',
    usage: { input_tokens: 120, output_tokens: 34 },
    ...overrides,
  };
}

describe('anthropic request translation', () => {
  it('maps the internal wire onto the Messages API surface', () => {
    const body = anthropicMessagesRequestBody(request());

    expect(body).toMatchObject({
      max_tokens: 2048,
      messages: [{ content: [{ text: 'Edit instruction:\nWarm the highlights', type: 'text' }], role: 'user' }],
      model: 'claude-opus-5',
      system: 'You are the harness.',
    });
    expect(anthropicMessagesRequestBody(request({ model: '   ' })).model).toBe(ANTHROPIC_AUTOMATION_DEFAULT_MODEL);
  });

  /**
   * `temperature`, `top_p`, `top_k`, and `thinking.budget_tokens` are all
   * removed on the current models and return 400. The absence of a `thinking`
   * field is the correct request, not an omission — adaptive thinking is the
   * models' own default. `store` has no Messages equivalent at all.
   */
  it('never emits sampling parameters, a thinking budget, or a store flag', () => {
    const body = anthropicMessagesRequestBody(request({ tools: [tool()] }));
    for (const banned of ['temperature', 'top_p', 'top_k', 'thinking', 'store', 'parallel_tool_calls', 'instructions']) {
      expect(Object.prototype.hasOwnProperty.call(body, banned)).toBe(false);
    }
  });

  it('expresses parallel_tool_calls:false on tool_choice and never forces a tool choice', () => {
    expect(anthropicMessagesRequestBody(request({ tools: [tool()] }))).toMatchObject({
      tool_choice: { disable_parallel_tool_use: true, type: 'auto' },
      tools: [{ description: 'Apply a recipe.', input_schema: { properties: {}, type: 'object' }, name: 'gimpshop_apply_recipe' }],
    });
    expect(anthropicMessagesRequestBody(request({ tool_choice: 'required', tools: [tool()] })))
      .toMatchObject({ tool_choice: { disable_parallel_tool_use: true, type: 'auto' } });
  });

  it('projects a tool schema through the keyword allowlist', () => {
    const body = anthropicMessagesRequestBody(request({
      tools: [tool({
        additionalProperties: false,
        properties: { amount: { minimum: 0, type: 'integer', unevaluatedItems: true } },
        required: ['amount'],
        type: 'object',
        // Not a keyword the boundary admits; the local contract keeps it.
        'x-local-only': true,
      })],
    }));
    const schema = (body.tools as { input_schema: Record<string, unknown> }[])[0].input_schema;
    expect(schema).toEqual({
      additionalProperties: false,
      properties: { amount: { minimum: 0, type: 'integer' } },
      required: ['amount'],
      type: 'object',
    });
  });

  it('carries a base64 image and refuses anything it cannot carry as one', () => {
    const withImage = request({
      input: [openAiAutomationUserInput('Match this', null, [{ imageUrl: PNG_DATA_URL }])],
    });
    expect(anthropicMessagesRequestBody(withImage)).toMatchObject({
      messages: [{ content: [
        { text: expect.stringContaining('Match this') as string, type: 'text' },
        { source: { data: 'iVBORw0KGgo=', media_type: 'image/png', type: 'base64' }, type: 'image' },
      ], role: 'user' }],
    });
    // Refused, not dropped: silently removing a visual part changes what the
    // model was asked, which is repair by another name.
    for (const url of ['https://example.test/a.png', 'data:image/png;base64,not base64!', 'data:image/svg+xml;base64,abcd']) {
      expect(() => anthropicMessagesRequestBody(request({
        input: [openAiAutomationUserInput('Match this', null, [{ imageUrl: url }])],
      }))).toThrow('supported base64 data URL');
    }
  });

  it('refuses an empty text part, an unbounded budget, and required-with-no-tools', () => {
    expect(() => anthropicMessagesRequestBody(request({
      input: [{ content: [{ text: '   ', type: 'input_text' }], role: 'user' }],
    }))).toThrow('non-empty string');
    for (const max_output_tokens of [0, -1, 1.5, 128_001]) {
      expect(() => anthropicMessagesRequestBody(request({ max_output_tokens }))).toThrow('positive bounded integer');
    }
    expect(() => anthropicMessagesRequestBody(request({ tool_choice: 'required' })))
      .toThrow('at least one declared tool');
  });

  it('round-trips a tool call and its result, and refuses an orphan result', () => {
    const body = anthropicMessagesRequestBody(request({
      input: [
        openAiAutomationUserInput('Warm the highlights'),
        { arguments: '{"json":"{}"}', call_id: 'toolu_01', name: 'gimpshop_apply_recipe', type: 'function_call' },
        { call_id: 'toolu_01', output: '{"ok":true}', type: 'function_call_output' },
      ],
    }));
    expect(body.messages).toEqual([
      { content: [{ text: 'Edit instruction:\nWarm the highlights', type: 'text' }], role: 'user' },
      { content: [{ id: 'toolu_01', input: { json: '{}' }, name: 'gimpshop_apply_recipe', type: 'tool_use' }], role: 'assistant' },
      { content: [{ content: '{"ok":true}', tool_use_id: 'toolu_01', type: 'tool_result' }], role: 'user' },
    ]);

    expect(() => anthropicMessagesRequestBody(request({
      input: [openAiAutomationUserInput('Go'), { call_id: 'toolu_missing', output: '{}', type: 'function_call_output' }],
    }))).toThrow('does not match a prior tool call');
    expect(() => anthropicMessagesRequestBody(request({
      input: [
        openAiAutomationUserInput('Go'),
        { arguments: '{}', call_id: 'toolu_01', name: 'a', type: 'function_call' },
        { arguments: '{}', call_id: 'toolu_01', name: 'a', type: 'function_call' },
      ],
    }))).toThrow('tool call history is malformed');
  });

  /**
   * Silent drops are repair by another name.
   *
   * The transport already refused a non-data image URL on the grounds that
   * removing a visual part changes what the model was asked. Every other
   * unrecognised item used to be skipped, so a transcript carrying an assistant
   * text turn — or any item the internal wire grows later — reached the provider
   * quietly shorter than the caller assembled it, and the caller had no way to
   * see that its question had changed.
   */
  it.each([
    ['an assistant text turn', { content: [{ text: 'Sure.', type: 'output_text' }], role: 'assistant' }],
    ['a reasoning item', { type: 'reasoning', summary: [] }],
    ['an item that is not a record', 'just a string'],
    ['an unknown item type', { type: 'web_search_call', id: 'ws_1' }],
  ])('refuses %s rather than dropping it', (_label, item) => {
    expect(() => anthropicMessagesRequestBody(request({
      input: [openAiAutomationUserInput('Warm the highlights'), item],
    }))).toThrow('does not translate');
  });

  it('refuses an unrecognised user content part rather than dropping it', () => {
    expect(() => anthropicMessagesRequestBody(request({
      input: [{ content: [{ text: 'Hi', type: 'input_text' }, { type: 'input_file', file_id: 'f_1' }], role: 'user' }],
    }))).toThrow('does not translate');
    expect(() => anthropicMessagesRequestBody(request({
      input: [{ content: ['not a part'], role: 'user' }],
    }))).toThrow('does not translate');
  });

  it('merges adjacent same-role parts and requires the transcript to open with a user turn', () => {
    const body = anthropicMessagesRequestBody(request({
      input: [openAiAutomationUserInput('First'), openAiAutomationUserInput('Second')],
    }));
    expect(body.messages).toHaveLength(1);
    expect((body.messages as { content: unknown[] }[])[0].content).toHaveLength(2);

    expect(() => anthropicMessagesRequestBody(request({
      input: [{ arguments: '{}', call_id: 'toolu_01', name: 'a', type: 'function_call' }],
    }))).toThrow('begin with a user message');
    expect(() => anthropicMessagesRequestBody(request({ input: [] }))).toThrow('begin with a user message');
  });

  it('renders effort and a JSON output format, and refuses tools alongside a format', () => {
    expect(anthropicMessagesRequestBody(request(), { effort: 'high' }))
      .toMatchObject({ output_config: { effort: 'high' } });
    expect(Object.prototype.hasOwnProperty.call(anthropicMessagesRequestBody(request(), { effort: null }), 'output_config')).toBe(false);

    const schema = { additionalProperties: false, properties: {}, type: 'object' };
    expect(anthropicMessagesRequestBody(request(), { outputFormat: { schema } }))
      .toMatchObject({ output_config: { format: { schema, type: 'json_schema' } } });
    expect(() => anthropicMessagesRequestBody(request({ tools: [tool()] }), { outputFormat: { schema } }))
      .toThrow('never both');
  });

  it('omits an empty system prompt rather than sending a blank one', () => {
    expect(Object.prototype.hasOwnProperty.call(anthropicMessagesRequestBody(request({ instructions: '  ' })), 'system')).toBe(false);
  });
});

describe('anthropic response normalization', () => {
  it('turns text and tool_use blocks into the harness Responses shape', () => {
    const normalized = normalizeAnthropicAutomationResponse(messageResponse({
      content: [
        { text: 'Direction one.', type: 'text' },
        { id: 'toolu_09', input: { json: '{"steps":[]}' }, name: 'gimpshop_apply_recipe', type: 'tool_use' },
      ],
      stop_reason: 'tool_use',
    }));

    expect(normalized).toEqual({
      id: 'msg_01',
      output: [{
        arguments: '{"json":"{\\"steps\\":[]}"}',
        call_id: 'toolu_09',
        name: 'gimpshop_apply_recipe',
        type: 'function_call',
      }],
      output_text: 'Direction one.',
    });
  });

  /** Reasoning is execution metadata, exactly as Gemini's thought parts are. */
  it('never surfaces thinking blocks as provider prose', () => {
    const normalized = normalizeAnthropicAutomationResponse(messageResponse({
      content: [
        { signature: 'abc', thinking: 'The brief wants restraint.', type: 'thinking' },
        { data: 'opaque', type: 'redacted_thinking' },
        { text: 'Restrained direction.', type: 'text' },
      ],
    })) as { output_text: string };
    expect(normalized.output_text).toBe('Restrained direction.');
  });

  it('classifies every terminal stop reason without leaking provider prose', () => {
    const cases: readonly [unknown, AnthropicProviderTerminalClassification][] = [
      ['max_tokens', AnthropicProviderTerminalClassification.FinishMaxTokens],
      ['refusal', AnthropicProviderTerminalClassification.Refusal],
      ['pause_turn', AnthropicProviderTerminalClassification.PauseUnsupported],
      ['model_context_window_exceeded', AnthropicProviderTerminalClassification.ContextWindowExceeded],
      ['something_new', AnthropicProviderTerminalClassification.UnsupportedResponseShape],
      [undefined, AnthropicProviderTerminalClassification.UnsupportedResponseShape],
      [null, AnthropicProviderTerminalClassification.UnsupportedResponseShape],
    ];
    for (const [stop_reason, classification] of cases) {
      try {
        normalizeAnthropicAutomationResponse(messageResponse({ stop_reason }));
        expect.unreachable('stop reason ' + String(stop_reason) + ' should be terminal');
      } catch (error) {
        expect(error).toBeInstanceOf(AnthropicProviderTerminalError);
        expect((error as AnthropicProviderTerminalError).classification).toBe(classification);
        expect((error as Error).message).toBe('Anthropic provider response was blocked or incomplete.');
      }
    }
  });

  it('refuses an unknown block, a duplicate tool id, and an answerless response', () => {
    const refusal = (response: unknown): AnthropicProviderTerminalClassification => {
      try {
        normalizeAnthropicAutomationResponse(response);
        return AnthropicProviderTerminalClassification.Refusal;
      } catch (error) {
        return (error as AnthropicProviderTerminalError).classification;
      }
    };

    expect(refusal(messageResponse({ content: [{ id: 'srvtoolu_1', name: 'web_search', type: 'server_tool_use' }] })))
      .toBe(AnthropicProviderTerminalClassification.UnsupportedBlockShape);
    expect(refusal(messageResponse({
      content: [
        { id: 'toolu_1', input: {}, name: 'a', type: 'tool_use' },
        { id: 'toolu_1', input: {}, name: 'a', type: 'tool_use' },
      ],
      stop_reason: 'tool_use',
    }))).toBe(AnthropicProviderTerminalClassification.DuplicateToolUseId);
    expect(refusal(messageResponse({ content: [] })))
      .toBe(AnthropicProviderTerminalClassification.MissingEmptyContent);
    expect(refusal(messageResponse({ content: [{ text: '   ', type: 'text' }] })))
      .toBe(AnthropicProviderTerminalClassification.MissingEmptyContent);
    expect(refusal(messageResponse({ role: 'user' })))
      .toBe(AnthropicProviderTerminalClassification.UnsupportedResponseShape);
    expect(refusal('not a record')).toBe(AnthropicProviderTerminalClassification.UnsupportedResponseShape);
  });

  /**
   * Usage is cost telemetry (ADR 0025). A malformed counter yields zero rather
   * than a refusal: letting a broken counter fail an otherwise valid proposal
   * would make spending data an authority channel.
   */
  it('reads bounded usage counters and zeroes malformed ones', () => {
    expect(anthropicTurnUsage(messageResponse({
      usage: { cache_creation_input_tokens: 5, cache_read_input_tokens: 7, input_tokens: 120, output_tokens: 34 },
    }))).toEqual({ cacheCreationInputTokens: 5, cacheReadInputTokens: 7, inputTokens: 120, outputTokens: 34 });
    expect(anthropicTurnUsage(messageResponse({ usage: { input_tokens: -3, output_tokens: 'many' } })))
      .toEqual({ cacheCreationInputTokens: 0, cacheReadInputTokens: 0, inputTokens: 0, outputTokens: 0 });
    expect(anthropicTurnUsage({}).inputTokens).toBe(0);
  });
});

describe('anthropic node responder', () => {
  it('requires a credential and sends it only as the documented header', async () => {
    expect(() => anthropicNodeResponder({ apiKey: '   ' })).toThrow('ANTHROPIC_API_KEY is required');
    expect(resolveAnthropicApiKey({ ANTHROPIC_API_KEY: '  sk-ant-test  ' })).toBe('sk-ant-test');
    expect(resolveAnthropicApiKey({})).toBe('');

    const fetcher = vi.fn(async () => jsonResponse(messageResponse()));
    await anthropicNodeResponder({ apiKey: 'sk-ant-test', fetcher: fetcher as unknown as typeof fetch })(request());

    const [endpoint, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(endpoint).toBe(ANTHROPIC_AUTOMATION_DEFAULT_ENDPOINT);
    expect(ANTHROPIC_AUTOMATION_API_VERSION).toBe('2026-10-21');
    expect(init.headers).toEqual({
      'anthropic-version': ANTHROPIC_AUTOMATION_API_VERSION,
      'content-type': 'application/json',
      'x-api-key': 'sk-ant-test',
    });
    expect(String(init.body)).not.toContain('sk-ant-test');
  });

  it('reports a failed status and a transport failure without echoing anything', async () => {
    const failing = anthropicNodeResponder({
      apiKey: 'sk-ant-test',
      fetcher: (async () => jsonResponse({ error: { message: 'key sk-ant-test is invalid' } }, 401)) as unknown as typeof fetch,
    });
    await expect(failing(request())).rejects.toThrow('Anthropic request failed: 401');
    await expect(failing(request())).rejects.not.toThrow('sk-ant-test');

    const offline = anthropicNodeResponder({
      apiKey: 'sk-ant-test',
      fetcher: (async () => { throw new Error('connect ECONNREFUSED 10.0.0.1:443'); }) as unknown as typeof fetch,
    });
    await expect(offline(request())).rejects.toThrow('Anthropic request failed before a response was received.');
  });

  it('reports usage even when the turn is terminal, and survives a throwing sink', async () => {
    const seen: unknown[] = [];
    const refused = anthropicNodeResponder({
      apiKey: 'sk-ant-test',
      fetcher: (async () => jsonResponse(messageResponse({ stop_reason: 'refusal' }))) as unknown as typeof fetch,
      onUsage: (usage) => seen.push(usage),
    });
    await expect(refused(request())).rejects.toBeInstanceOf(AnthropicProviderTerminalError);
    expect(seen).toEqual([{ cacheCreationInputTokens: 0, cacheReadInputTokens: 0, inputTokens: 120, outputTokens: 34 }]);

    const noisy = anthropicNodeResponder({
      apiKey: 'sk-ant-test',
      fetcher: (async () => jsonResponse(messageResponse())) as unknown as typeof fetch,
      onUsage: () => { throw new Error('telemetry sink exploded'); },
    });
    await expect(noisy(request())).resolves.toMatchObject({ output_text: 'Two directions follow.' });
  });
});
