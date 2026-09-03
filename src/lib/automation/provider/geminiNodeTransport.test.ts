import { describe, expect, it, vi } from 'vitest';
import {
  disposeGeminiNodeResponder,
  geminiInteractionsNodeResponder,
  geminiNodeResponder,
  GeminiInteractionFunctionCallCardinalityError,
  GeminiProviderTerminalClassification,
  GeminiProviderTerminalError,
  normalizeGeminiAutomationResponse,
  normalizeGeminiInteractionsAutomationResponse,
  resolveGeminiApiKey,
} from './geminiNodeTransport';
import { runOpenAiAutomationInstruction } from './responsesProtocol';
import { aiTreatmentPlanningToolDefinitionsForRound, projectIntentPlanningToolDefinitionsForRound } from '@/lib/automation/recipe/toolCatalog';
import { agentProviderTurnToolDefinitionsV1 } from '@/lib/automation/agent/agentProviderTurn';

const request = {
  input: [{ content: [{ text: 'Denoise', type: 'input_text' as const }], role: 'user' as const }],
  instructions: 'Use tools.', max_output_tokens: 100, model: 'gemini-test', parallel_tool_calls: false as const,
  store: false as const, tool_choice: 'auto' as const,
  tools: [{ description: 'Denoise.', name: 'gimpshop_apply_photo_action', parameters: { type: 'object' }, strict: false as const, type: 'function' as const }],
};

function inFlightAbortFetcher(): typeof fetch {
  return ((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    const signal = init?.signal;
    if (!signal) {
      reject(new Error('Expected the Gemini transport to pass an abort signal.'));
      return;
    }
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  })) as typeof fetch;
}

describe('Gemini Node transport', () => {
  it('keeps systemInstruction byte-identical across successive turns while delivering each user payload', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Done.' }] }, finishReason: 'STOP' }] })));
    const responder = geminiNodeResponder({ apiKey: 'gemini-test-key', fetcher });
    for (const text of ['turn-one-payload', 'turn-two-payload', 'turn-three-payload']) {
      await responder({
        ...request,
        input: [{ content: [{ text, type: 'input_text' as const }], role: 'user' as const }],
      });
    }
    const calls = fetcher.mock.calls as unknown as Array<[unknown, RequestInit]>;
    const bodies = calls.map(([, init]) => JSON.parse(init.body as string) as {
      contents: Array<{ parts: Array<{ text?: string }> }>;
      systemInstruction: { parts: Array<{ text: string }> };
    });
    expect(bodies.map((body) => body.systemInstruction.parts[0]?.text)).toEqual([
      'Use tools.',
      'Use tools.',
      'Use tools.',
    ]);
    expect(bodies.map((body) => body.contents[0]?.parts[0]?.text)).toEqual([
      'turn-one-payload',
      'turn-two-payload',
      'turn-three-payload',
    ]);
  });

  it('projects local schemas to the documented GenerateContent function subset', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Done.' }] }, finishReason: 'STOP' }] })));
    const [treatmentTool] = aiTreatmentPlanningToolDefinitionsForRound(0, []);
    await geminiNodeResponder({ apiKey: 'gemini-test-key', fetcher })({ ...request, tools: [treatmentTool] });

    const calls = fetcher.mock.calls as unknown as Array<[unknown, RequestInit]>;
    const body = JSON.parse(calls[0][1].body as string) as { tools: Array<{ functionDeclarations: Array<{ parametersJsonSchema: unknown }> }> };
    const serialized = JSON.stringify(body.tools[0].functionDeclarations[0].parametersJsonSchema);
    expect(serialized).not.toContain('"pattern"');
    expect(serialized).not.toContain('"minLength"');
    expect(serialized).not.toContain('"maxLength"');
    expect(serialized).not.toContain('"minProperties"');
    expect(serialized).not.toContain('"maxProperties"');
    expect(serialized).not.toContain('"multipleOf"');
    expect(JSON.stringify(treatmentTool.parameters)).toContain('"maxLength"');
  });

  it('forwards the compact narrated manage_effect declaration to Gemini unchanged in its supported subset', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Done.' }] }, finishReason: 'STOP' }] })));
    await geminiNodeResponder({ apiKey: 'gemini-test-key', fetcher })({ ...request, tools: [...agentProviderTurnToolDefinitionsV1()] });
    const calls = fetcher.mock.calls as unknown as Array<[unknown, RequestInit]>;
    const body = JSON.parse(calls[0][1].body as string) as {
      tools: Array<{
        functionDeclarations: Array<{
          name: string;
          parametersJsonSchema: { anyOf?: Array<{ properties?: Record<string, unknown> }> };
        }>;
      }>;
    };
    const effect = body.tools[0].functionDeclarations.find((declaration) => declaration.name === 'gimpshop_manage_effect')?.parametersJsonSchema;
    const serialized = JSON.stringify(effect);
    expect(effect?.anyOf).toBeUndefined();
    expect(Buffer.byteLength(serialized, 'utf8')).toBeLessThanOrEqual(4096);
    expect(serialized).not.toMatch(/"(?:oneOf|anyOf|const|params|edits|items)"/);
    expect((effect as { properties?: Record<string, unknown> } | undefined)?.properties?.intent).toEqual({ type: 'string' });
    expect((effect as { properties?: Record<string, unknown> } | undefined)?.properties?.expectation).toEqual({ type: 'string' });
  });

  it('keeps supported schema constraints while dropping unsupported provider-only detail under AUTO', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Done.' }] }, finishReason: 'STOP' }] })));
    const tools = projectIntentPlanningToolDefinitionsForRound(0, []);
    await geminiNodeResponder({ apiKey: 'gemini-test-key', fetcher })({ ...request, tools });

    const calls = fetcher.mock.calls as unknown as Array<[unknown, RequestInit]>;
    const body = JSON.parse(calls[0][1].body as string) as {
      store: boolean;
      toolConfig: { functionCallingConfig: { mode: string } };
      tools: Array<{ functionDeclarations: Array<{ name: string; parametersJsonSchema: unknown }> }>;
    };
    expect(body.toolConfig.functionCallingConfig).toEqual({ mode: 'AUTO' });
    expect(body.store).toBe(false);
    expect(body.tools[0].functionDeclarations.map((declaration) => declaration.name)).toEqual(tools.map((tool) => tool.name));
    for (const declaration of body.tools[0].functionDeclarations) {
      const serialized = JSON.stringify(declaration.parametersJsonSchema);
      expect(serialized).not.toMatch(/"(?:pattern|minLength|maxLength|minProperties|maxProperties|multipleOf)"/);
    }
    const submit = body.tools[0].functionDeclarations.find((declaration) => declaration.name === 'gimpshop_submit_project_intent');
    expect(submit?.parametersJsonSchema).toMatchObject({
      additionalProperties: false,
      properties: {
        batchRecipe: {
          additionalProperties: false,
          properties: {
            steps: { maxItems: 64 },
            tags: { maxItems: 16 },
          },
        },
      },
    });
  });

  it('translates function declarations and normalizes Gemini function calls', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ functionCall: { args: { action: 'denoise' }, name: 'gimpshop_apply_photo_action' } }] }, finishReason: 'STOP' }], responseId: 'gemini-response' })));
    const result = await geminiNodeResponder({ apiKey: 'gemini-test-key', fetcher })(request);
    expect(result).toMatchObject({ id: 'gemini-response', output: [{ arguments: '{"action":"denoise"}', call_id: 'gemini-call-0', name: 'gimpshop_apply_photo_action', type: 'function_call' }], output_text: '' });
    expect((result as { output: Array<Record<string, unknown>> }).output[0].gemini_replay_token).toMatch(/^gemini-replay-/);
    expect(fetcher).toHaveBeenCalledWith('https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent', expect.objectContaining({
      headers: expect.objectContaining({ 'x-goog-api-key': 'gemini-test-key' }),
      method: 'POST',
    }));
    const calls = fetcher.mock.calls as unknown as Array<[unknown, RequestInit]>;
    const body = JSON.parse(calls[0][1].body as string) as {
      store: boolean;
      toolConfig: { functionCallingConfig: { mode: string } };
      tools: Array<{ functionDeclarations: Array<{ parametersJsonSchema: unknown }> }>;
    };
    expect(body.tools[0].functionDeclarations[0].parametersJsonSchema).toEqual({ type: 'object' });
    expect(body.toolConfig.functionCallingConfig).toEqual({ mode: 'AUTO' });
    expect(body.store).toBe(false);
  });

  it('requires one allowlisted generateContent function for a closed planner', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Done.' }] }, finishReason: 'STOP' }] })));
    const tools = aiTreatmentPlanningToolDefinitionsForRound(0, []);
    await geminiNodeResponder({ apiKey: 'gemini-test-key', fetcher })({
      ...request,
      tool_choice: 'required',
      tools,
    });

    const calls = fetcher.mock.calls as unknown as Array<[unknown, RequestInit]>;
    const body = JSON.parse(calls[0][1].body as string) as {
      toolConfig: { functionCallingConfig: { allowedFunctionNames: string[]; mode: string } };
    };
    expect(body.toolConfig.functionCallingConfig).toEqual({
      allowedFunctionNames: ['gimpshop_apply_recipe', 'gimpshop_report_capability_gap'],
      mode: 'ANY',
    });
  });

  it('preserves Gemini text alongside a function call', () => {
    expect(normalizeGeminiAutomationResponse({ candidates: [{ content: { parts: [{ text: 'Working.' }, { functionCall: { args: {}, name: 'gimpshop_get_status' } }] }, finishReason: 'STOP' }] })).toMatchObject({ output_text: 'Working.', output: [{ name: 'gimpshop_get_status' }] });
  });

  it('accepts documented thought metadata on text and empty-text parts without exposing thought text', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ candidates: [{ content: { parts: [
        { text: 'private model reasoning', thought: true, thoughtSignature: 'dGV4dC10aG91Z2h0LXNpZw==' },
        { text: '', thought: true, thoughtSignature: 'ZW1wdHktdGhvdWdodC1zaWc=' },
        {
          functionCall: { args: { action: 'denoise' }, id: 'provider-call-8', name: 'gimpshop_apply_photo_action' },
          thoughtSignature: 'Y2FsbC10aG91Z2h0LXNpZw==',
        },
      ] }, finishReason: 'STOP' }] })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Done.' }] }, finishReason: 'STOP' }] })));
    const responder = geminiNodeResponder({ apiKey: 'gemini-test-key', fetcher });

    const first = await responder(request) as { output: Array<Record<string, unknown>>; output_text: string };
    expect(first.output_text).toBe('');
    expect(first.output.map((item) => item.type)).toEqual(['function_call']);
    expect(first.output.some((item) => JSON.stringify(item).includes('private model reasoning'))).toBe(false);

    await responder({
      ...request,
      input: [...request.input, ...first.output, { call_id: 'provider-call-8', output: '{"ok":true}', type: 'function_call_output' }],
    });

    const calls = fetcher.mock.calls as unknown as Array<[unknown, RequestInit]>;
    const body = JSON.parse(calls[1][1].body as string) as { contents: Array<{ parts: Array<Record<string, unknown>> }> };
    expect(body.contents).toHaveLength(3);
    expect(body.contents.slice(1, 2)).toEqual([{
      parts: [
        { text: 'private model reasoning', thought: true, thoughtSignature: 'dGV4dC10aG91Z2h0LXNpZw==' },
        { text: '', thought: true, thoughtSignature: 'ZW1wdHktdGhvdWdodC1zaWc=' },
        { functionCall: { args: { action: 'denoise' }, id: 'provider-call-8', name: 'gimpshop_apply_photo_action' }, thoughtSignature: 'Y2FsbC10aG91Z2h0LXNpZw==' },
      ],
      role: 'model',
    }]);
  });

  it('replays long byte signatures, part metadata, and signature-only Parts exactly once without exposing them', async () => {
    const longSignature = 'QUJD'.repeat(1_500);
    const privateMetadata = { trace: { classification: 'private-metadata-sentinel' }, values: [1, 2] };
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ candidates: [{ content: { parts: [
        { thought: true, thoughtSignature: longSignature },
        { text: 'private-thought-sentinel', thought: true, thoughtSignature: 'c2lnLXRleHQ=', partMetadata: privateMetadata },
        {
          functionCall: { args: { action: 'denoise' }, id: 'provider-call-metadata', name: 'gimpshop_apply_photo_action' },
          partMetadata: privateMetadata,
          thought: true,
          thoughtSignature: longSignature,
        },
      ] }, finishReason: 'STOP' }] })))
      .mockResolvedValue(new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Done.' }] }, finishReason: 'STOP' }] })));
    const responder = geminiNodeResponder({ apiKey: 'gemini-test-key', fetcher });
    const first = await responder(request) as { output: Array<Record<string, unknown>>; output_text: string };
    const serialized = JSON.stringify(first);

    expect(first.output_text).toBe('');
    expect(first.output.map((item) => item.type)).toEqual(['function_call']);
    expect(serialized).not.toContain('private-thought-sentinel');
    expect(serialized).not.toContain('private-metadata-sentinel');
    expect(serialized).not.toContain(longSignature);

    const continuation = {
      ...request,
      input: [...request.input, ...first.output, { call_id: 'provider-call-metadata', output: '{"ok":true}', type: 'function_call_output' }],
    };
    await responder(continuation);
    const calls = fetcher.mock.calls as unknown as Array<[unknown, RequestInit]>;
    const body = JSON.parse(calls[1][1].body as string) as { contents: Array<{ parts: Array<Record<string, unknown>> }> };
    expect(body.contents).toHaveLength(3);
    expect(body.contents.slice(1, 2)).toEqual([{
      parts: [
        { thought: true, thoughtSignature: longSignature },
        { text: 'private-thought-sentinel', thought: true, thoughtSignature: 'c2lnLXRleHQ=', partMetadata: privateMetadata },
        {
          functionCall: { args: { action: 'denoise' }, id: 'provider-call-metadata', name: 'gimpshop_apply_photo_action' },
          partMetadata: privateMetadata,
          thought: true,
          thoughtSignature: longSignature,
        },
      ],
      role: 'model',
    }]);

    await expect(responder(continuation)).rejects.toThrow('Gemini continuation metadata is unavailable.');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('binds an opaque replay token to its exact sanitized function call and rejects reordered outputs', async () => {
    const providerResponse = { candidates: [{ content: { parts: [{
      functionCall: { args: { action: 'denoise' }, id: 'provider-bound', name: 'gimpshop_apply_photo_action' },
      thoughtSignature: 'c2lnbmF0dXJl',
    }] }, finishReason: 'STOP' }] };
    const mutations = [
      (call: Record<string, unknown>) => ({ ...call, name: 'gimpshop_get_status' }),
      (call: Record<string, unknown>) => ({ ...call, arguments: '{"action":"different"}' }),
      (call: Record<string, unknown>) => ({ ...call, gemini_provider_call_id: 'different-provider-id' }),
      (call: Record<string, unknown>) => ({ ...call, call_id: 'different-local-id' }),
      (call: Record<string, unknown>) => ({ ...call, thoughtSignature: 'c2lnbmF0dXJl' }),
      (call: Record<string, unknown>) => ({ ...call, gemini_replay_token: 'gemini-replay-forged' }),
    ];
    for (const mutate of mutations) {
      const fetcher = vi.fn(async () => new Response(JSON.stringify(providerResponse)));
      const responder = geminiNodeResponder({ apiKey: 'gemini-test-key', fetcher });
      const first = await responder(request) as { output: Array<Record<string, unknown>> };
      await expect(responder({ ...request, input: [...request.input, mutate(first.output[0]) ] }))
        .rejects.toThrow('Gemini continuation metadata is unavailable.');
      expect(fetcher).toHaveBeenCalledTimes(1);
    }

    const fetcher = vi.fn();
    const responder = geminiNodeResponder({ apiKey: 'gemini-test-key', fetcher });
    await expect(responder({ ...request, input: [...request.input, { call_id: 'unknown', output: '{}', type: 'function_call_output' }] }))
      .rejects.toThrow('Gemini function call output is malformed.');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('replays bounded exact model history across three sequential tool rounds', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ candidates: [{ content: { parts: [{ functionCall: { args: {}, id: 'provider-1', name: 'gimpshop_get_status' } }] }, finishReason: 'STOP' }] })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ candidates: [{ content: { parts: [{ functionCall: { args: {}, id: 'provider-2', name: 'gimpshop_get_status' } }] }, finishReason: 'STOP' }] })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ candidates: [{ content: { parts: [{ functionCall: { args: {}, id: 'provider-3', name: 'gimpshop_get_status' } }] }, finishReason: 'STOP' }] })));
    const responder = geminiNodeResponder({ apiKey: 'gemini-test-key', fetcher });
    const first = await responder(request) as { output: Array<Record<string, unknown>> };
    const secondInput = [...request.input, ...first.output, { call_id: 'provider-1', output: '{"ok":true}', type: 'function_call_output' }];
    const second = await responder({ ...request, input: secondInput }) as { output: Array<Record<string, unknown>> };
    const thirdInput = [...secondInput, ...second.output, { call_id: 'provider-2', output: '{"ok":true}', type: 'function_call_output' }];
    await responder({ ...request, input: thirdInput });

    const calls = fetcher.mock.calls as unknown as Array<[unknown, RequestInit]>;
    const thirdBody = JSON.parse(calls[2][1].body as string) as { contents: Array<{ parts: Array<Record<string, unknown>>; role: string }> };
    expect(thirdBody.contents).toHaveLength(5);
    expect(thirdBody.contents.map((content) => content.role)).toEqual(['user', 'model', 'user', 'model', 'user']);
    expect(thirdBody.contents[1].parts[0].functionCall).toMatchObject({ id: 'provider-1', name: 'gimpshop_get_status' });
    expect(thirdBody.contents[3].parts[0].functionCall).toMatchObject({ id: 'provider-2', name: 'gimpshop_get_status' });
  });

  it('keeps replay metadata responder-local, bounded, expiring, and empty for terminal outputs', async () => {
    const counts: number[] = [];
    const terminalFetcher = vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{
      partMetadata: { private: 'terminal-metadata-sentinel' }, text: 'Done.', thoughtSignature: 'dGVybWluYWw=',
    }] }, finishReason: 'STOP' }] })));
    const terminalResponder = geminiNodeResponder({
      apiKey: 'gemini-test-key',
      fetcher: terminalFetcher,
      replayVaultTestOptions: { onCount: (count) => counts.push(count), ttlMs: 1 },
    });
    await terminalResponder(request);
    await terminalResponder(request);
    expect(counts).toEqual([0, 0, 0, 0]);

    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
      const functionResponse = { candidates: [{ content: { parts: [{
        functionCall: { args: {}, name: 'gimpshop_get_status' }, partMetadata: { private: 'vault-sentinel' }, thoughtSignature: 'ZnVuY3Rpb24=',
      }] }, finishReason: 'STOP' }] };
      const sourceCounts: number[] = [];
      const source = geminiNodeResponder({
        apiKey: 'gemini-test-key',
        fetcher: vi.fn(async () => new Response(JSON.stringify(functionResponse))),
        replayVaultTestOptions: { onCount: (count) => sourceCounts.push(count), ttlMs: 1 },
      });
      const first = await source(request) as { output: Array<Record<string, unknown>> };
      expect(sourceCounts[sourceCounts.length - 1]).toBe(1);

      const other = geminiNodeResponder({ apiKey: 'gemini-test-key', fetcher: vi.fn() });
      await expect(other({ ...request, input: [...request.input, ...first.output] }))
        .rejects.toThrow('Gemini continuation metadata is unavailable.');

      vi.advanceTimersByTime(2);
      await expect(source({ ...request, input: [...request.input, ...first.output] }))
        .rejects.toThrow('Gemini continuation metadata is unavailable.');
      expect(sourceCounts[sourceCounts.length - 1]).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('disposes responder-local replay metadata synchronously and fails old continuations before fetch', async () => {
    const counts: number[] = [];
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{
      functionCall: { args: {}, name: 'gimpshop_get_status' }, thoughtSignature: 'c2lnbmF0dXJl',
    }] }, finishReason: 'STOP' }] })));
    const responder = geminiNodeResponder({
      apiKey: 'gemini-test-key',
      fetcher,
      replayVaultTestOptions: { onCount: (count) => counts.push(count) },
    });
    const first = await responder(request) as { output: Array<Record<string, unknown>> };
    expect(counts[counts.length - 1]).toBe(1);

    disposeGeminiNodeResponder(responder);
    expect(counts[counts.length - 1]).toBe(0);
    disposeGeminiNodeResponder(responder);
    expect(counts[counts.length - 1]).toBe(0);

    await expect(responder({ ...request, input: [...request.input, ...first.output] }))
      .rejects.toThrow('Gemini continuation metadata is unavailable.');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('disposes only the selected responder replay vault', async () => {
    const functionResponse = () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{
      functionCall: { args: {}, name: 'gimpshop_get_status' }, thoughtSignature: 'c2lnbmF0dXJl',
    }] }, finishReason: 'STOP' }] }));
    const leftFetcher = vi.fn(async () => functionResponse());
    const rightFetcher = vi.fn(async () => functionResponse());
    const left = geminiNodeResponder({ apiKey: 'gemini-test-key', fetcher: leftFetcher });
    const right = geminiNodeResponder({ apiKey: 'gemini-test-key', fetcher: rightFetcher });
    const leftFirst = await left(request) as { output: Array<Record<string, unknown>> };
    const rightFirst = await right(request) as { output: Array<Record<string, unknown>> };

    disposeGeminiNodeResponder(left);
    await expect(left({ ...request, input: [...request.input, ...leftFirst.output] }))
      .rejects.toThrow('Gemini continuation metadata is unavailable.');
    await expect(right({ ...request, input: [...request.input, ...rightFirst.output] }))
      .resolves.toMatchObject({ output: [{ type: 'function_call' }] });
    expect(leftFetcher).toHaveBeenCalledTimes(1);
    expect(rightFetcher).toHaveBeenCalledTimes(2);
  });

  it('fails closed and clears its private replay vault for multiple replayable function calls', async () => {
    const counts: number[] = [];
    const responder = geminiNodeResponder({
      apiKey: 'gemini-test-key',
      fetcher: vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [
        { functionCall: { args: {}, name: 'gimpshop_get_status' }, thoughtSignature: 'c2lnbmF0dXJl' },
        { functionCall: { args: {}, name: 'gimpshop_get_status' }, thoughtSignature: 'c2lnbmF0dXJl' },
      ] }, finishReason: 'STOP' }] }))),
      replayVaultTestOptions: { maxEntries: 1, onCount: (count) => counts.push(count) },
    });

    await expect(responder(request)).rejects.toBeInstanceOf(GeminiProviderTerminalError);
    expect(counts[counts.length - 1]).toBe(0);
  });

  it('eagerly expires an abandoned replay entry while its responder remains reachable', async () => {
    vi.useFakeTimers();
    try {
      const counts: number[] = [];
      const responder = geminiNodeResponder({
        apiKey: 'gemini-test-key',
        fetcher: vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{
          functionCall: { args: {}, name: 'gimpshop_get_status' }, thoughtSignature: 'c2lnbmF0dXJl',
        }] }, finishReason: 'STOP' }] }))),
        replayVaultTestOptions: { onCount: (count) => counts.push(count), ttlMs: 10 },
      });
      await responder(request);
      expect(counts[counts.length - 1]).toBe(1);
      await vi.advanceTimersByTimeAsync(10);
      expect(counts[counts.length - 1]).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('clamps replay test limits so non-finite or oversized values cannot weaken production bounds', async () => {
    vi.useFakeTimers();
    try {
      const ttlCounts: number[] = [];
      const ttlResponder = geminiNodeResponder({
        apiKey: 'gemini-test-key',
        fetcher: vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{
          functionCall: { args: {}, name: 'gimpshop_get_status' }, thoughtSignature: 'c2lnbmF0dXJl',
        }] }, finishReason: 'STOP' }] }))),
        replayVaultTestOptions: { onCount: (count) => ttlCounts.push(count), ttlMs: Number.POSITIVE_INFINITY },
      });
      await ttlResponder(request);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(ttlCounts[ttlCounts.length - 1]).toBe(0);

      const cappedResponder = geminiNodeResponder({
        apiKey: 'gemini-test-key',
        fetcher: vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{
          functionCall: { args: {}, name: 'gimpshop_get_status' }, thoughtSignature: 'c2lnbmF0dXJl',
        }] }, finishReason: 'STOP' }] }))),
        replayVaultTestOptions: { maxEntries: 0 },
      });
      await expect(cappedResponder(request)).resolves.toMatchObject({ output: [{ type: 'function_call' }] });
    } finally {
      vi.useRealTimers();
    }
  });

  it('uses a trimmed Google key when the preferred Gemini key is whitespace', () => {
    expect(resolveGeminiApiKey({ GEMINI_API_KEY: '  ', GOOGLE_API_KEY: '  google-key  ' })).toBe('google-key');
  });

  it('sends the selected Gemini thinking level without deprecated sampling controls', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Done.' }] }, finishReason: 'STOP' }] })));
    await geminiNodeResponder({ apiKey: 'gemini-test-key', fetcher, thinkingLevel: 'medium' })(request);
    const calls = fetcher.mock.calls as unknown as Array<[unknown, RequestInit]>;
    const body = JSON.parse(calls[0][1].body as string) as {
      generationConfig: Record<string, unknown>;
      store: boolean;
    };
    expect(body.generationConfig).toEqual({ maxOutputTokens: 100, thinkingConfig: { thinkingLevel: 'medium' } });
    expect(body.generationConfig).not.toHaveProperty('temperature');
    expect(body.generationConfig).not.toHaveProperty('topP');
    expect(body.store).toBe(false);
  });

  it('raises media resolution exactly when a high-detail image part rides (ADR 0033)', async () => {
    const png = 'data:image/png;base64,iVBORw0KGgo=';
    const capture = async (detail?: 'high' | 'low') => {
      const fetcher = vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Done.' }] }, finishReason: 'STOP' }] })));
      await geminiNodeResponder({ apiKey: 'gemini-test-key', fetcher })({
        ...request,
        input: [{
          content: [
            { text: 'IMAGE 1 \u2014 after', type: 'input_text' as const },
            { ...(detail ? { detail } : {}), image_url: png, type: 'input_image' as const },
          ],
          role: 'user' as const,
        }],
      });
      const calls = fetcher.mock.calls as unknown as Array<[unknown, RequestInit]>;
      return JSON.parse(calls[0][1].body as string) as { contents: Array<{ parts: unknown[] }>; generationConfig: Record<string, unknown> };
    };
    const high = await capture('high');
    expect(high.generationConfig.mediaResolution).toBe('MEDIA_RESOLUTION_HIGH');
    // The interleaved label part precedes the image part in exact order.
    expect(high.contents[0]?.parts).toEqual([
      { text: 'IMAGE 1 \u2014 after' },
      { inlineData: { data: 'iVBORw0KGgo=', mimeType: 'image/png' } },
    ]);
    // Low/absent detail keeps the previous request bytes: no resolution key.
    expect((await capture('low')).generationConfig).not.toHaveProperty('mediaResolution');
    expect((await capture()).generationConfig).not.toHaveProperty('mediaResolution');
  });

  it('returns each tool output to Gemini with its matching function name', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Done.' }] }, finishReason: 'STOP' }] })));
    await geminiNodeResponder({ apiKey: 'gemini-test-key', fetcher })({
      ...request,
      input: [
        { content: [{ text: 'Denoise', type: 'input_text' as const }], role: 'user' as const },
        {
          arguments: { action: 'denoise' },
          call_id: 'call-denoise',
          gemini_provider_call_id: 'provider-call-denoise',
          name: 'gimpshop_apply_photo_action',
          type: 'function_call',
        },
        { call_id: 'call-denoise', output: '{"ok":true}', type: 'function_call_output' },
      ],
    });
    const calls = fetcher.mock.calls as unknown as Array<[unknown, RequestInit]>;
    const body = JSON.parse(calls[0][1].body as string) as { contents: Array<{ parts: Array<{ functionResponse?: { id: string; name: string; response: { result: unknown } } }> }> };
    expect(body.contents[2].parts[0].functionResponse).toEqual({ id: 'provider-call-denoise', name: 'gimpshop_apply_photo_action', response: { result: { ok: true } } });
  });

  it('replays a Gemini 3 function-call ID and thought signature exactly across a tool round', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        candidates: [{ content: { parts: [{
          functionCall: { args: { action: 'denoise' }, id: 'provider-call-7', name: 'gimpshop_apply_photo_action' },
          thoughtSignature: 'b3BhcXVlLWdlbWluaS10aG91Z2h0LXNpZw==',
        }] }, finishReason: 'STOP' }],
      })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Done.' }] }, finishReason: 'STOP' }] })));
    const responder = geminiNodeResponder({ apiKey: 'gemini-test-key', fetcher });

    const firstResponse = await responder(request) as { output: Array<Record<string, unknown>> };
    expect(firstResponse.output[0]).toMatchObject({
      call_id: 'provider-call-7',
      gemini_provider_call_id: 'provider-call-7',
    });
    expect(firstResponse.output[0]).toHaveProperty('gemini_replay_token');
    expect(firstResponse.output[0]).not.toHaveProperty('thoughtSignature');

    await responder({
      ...request,
      input: [
        ...request.input,
        ...firstResponse.output,
        { call_id: 'provider-call-7', output: '{"ok":true}', type: 'function_call_output' },
      ],
    });

    const calls = fetcher.mock.calls as unknown as Array<[unknown, RequestInit]>;
    const body = JSON.parse(calls[1][1].body as string) as {
      contents: Array<{ parts: Array<{
        functionCall?: { args: Record<string, unknown>; id: string; name: string };
        functionResponse?: { id: string; name: string; response: { result: unknown } };
        thoughtSignature?: string;
      }> }>;
    };
    expect(body.contents[1].parts[0]).toEqual({
      functionCall: { args: { action: 'denoise' }, id: 'provider-call-7', name: 'gimpshop_apply_photo_action' },
      thoughtSignature: 'b3BhcXVlLWdlbWluaS10aG91Z2h0LXNpZw==',
    });
    expect(firstResponse.output[0]).toHaveProperty('gemini_replay_token');
    expect(firstResponse.output[0]).not.toHaveProperty('thoughtSignature');
    expect(body.contents[2].parts[0].functionResponse).toEqual({
      id: 'provider-call-7', name: 'gimpshop_apply_photo_action', response: { result: { ok: true } },
    });
  });

  it('uses local id-less correlations without replaying them as Gemini function IDs', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        candidates: [{ content: { parts: [{
          functionCall: { args: { action: 'denoise' }, name: 'gimpshop_apply_photo_action' },
          thoughtSignature: 'b3BhcXVlLWdlbWluaS10aG91Z2h0LXNpZw==',
        }] }, finishReason: 'STOP' }],
      })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Done.' }] }, finishReason: 'STOP' }] })));
    const responder = geminiNodeResponder({ apiKey: 'gemini-test-key', fetcher });

    const firstResponse = await responder(request) as { output: Array<Record<string, unknown>> };
    expect(firstResponse.output[0]).toMatchObject({
      call_id: 'gemini-call-0',
      name: 'gimpshop_apply_photo_action',
    });
    expect(firstResponse.output[0]).toHaveProperty('gemini_replay_token');
    expect(firstResponse.output[0]).not.toHaveProperty('thoughtSignature');
    expect(firstResponse.output[0]).not.toHaveProperty('gemini_provider_call_id');

    await responder({
      ...request,
      input: [
        ...request.input,
        ...firstResponse.output,
        { call_id: 'gemini-call-0', output: '{"ok":true}', type: 'function_call_output' },
      ],
    });

    const calls = fetcher.mock.calls as unknown as Array<[unknown, RequestInit]>;
    const body = JSON.parse(calls[1][1].body as string) as {
      contents: Array<{ parts: Array<{
        functionCall?: { args: Record<string, unknown>; id?: string; name: string };
        functionResponse?: { id?: string; name: string; response: { result: unknown } };
        thoughtSignature?: string;
      }> }>;
    };
    expect(body.contents[1].parts[0]).toEqual({
      functionCall: { args: { action: 'denoise' }, name: 'gimpshop_apply_photo_action' },
      thoughtSignature: 'b3BhcXVlLWdlbWluaS10aG91Z2h0LXNpZw==',
    });
    expect(body.contents[2].parts[0].functionResponse).toEqual({
      name: 'gimpshop_apply_photo_action', response: { result: { ok: true } },
    });
  });

  it('creates collision-safe local correlations for multiple id-less Gemini calls', () => {
    const normalized = normalizeGeminiAutomationResponse({ candidates: [{ content: { parts: [
      { functionCall: { args: {}, id: 'gemini-call-1', name: 'provider_named' } },
      { functionCall: { args: {}, name: 'first_idless' } },
      { functionCall: { args: {}, name: 'second_idless' } },
    ] }, finishReason: 'STOP' }] }) as { output: Array<Record<string, unknown>> };

    expect(normalized.output.map((call) => call.call_id)).toEqual([
      'gemini-call-1',
      'gemini-call-1-1',
      'gemini-call-2',
    ]);
    expect(new Set(normalized.output.map((call) => call.call_id)).size).toBe(3);
  });

  it.each([
    { promptFeedback: { blockReason: 'SAFETY' } },
    { candidates: [] },
    { candidates: [{ content: { parts: [] }, finishReason: 'STOP' }, { content: { parts: [] }, finishReason: 'STOP' }] },
    { candidates: [{ content: { parts: [] }, finishReason: 'MAX_TOKENS' }] },
    { candidates: [{ content: { parts: [] }, finishReason: 'SAFETY' }] },
    { candidates: [{ content: { parts: [] }, finishReason: 'RECITATION' }] },
    { candidates: [{ content: { parts: [] }, finishReason: 'OTHER' }] },
  ])('rejects blocked or incomplete GenerateContent results before any repair call', async (body) => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify(body)));
    const respond = geminiNodeResponder({ apiKey: 'gemini-test-key', fetcher });
    const executeToolCall = vi.fn();

    await expect(runOpenAiAutomationInstruction({
      executeToolCall,
      instruction: 'Denoise the active document.',
      respond,
    })).rejects.toThrow('Gemini provider response was blocked or incomplete.');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(executeToolCall).not.toHaveBeenCalled();
  });

  it.each([
    [null, GeminiProviderTerminalClassification.UnsupportedPartShape],
    [{ promptFeedback: { blockReason: 'SAFETY' } }, GeminiProviderTerminalClassification.PromptBlocked],
    [{ promptFeedback: { blockReason: 'IMAGE_SAFETY' } }, GeminiProviderTerminalClassification.PromptBlocked],
    [{ promptFeedback: { blockReason: '' } }, GeminiProviderTerminalClassification.UnsupportedPartShape],
    [{ promptFeedback: { blockReason: 1 } }, GeminiProviderTerminalClassification.UnsupportedPartShape],
    [{ promptFeedback: { blockReason: 'UNKNOWN_BLOCK' } }, GeminiProviderTerminalClassification.UnsupportedPartShape],
    [{ candidates: [] }, GeminiProviderTerminalClassification.CandidateCount],
    [{ candidates: [{ content: { parts: [{ text: 'Done.' }] } }] }, GeminiProviderTerminalClassification.UnsupportedPartShape],
    [{ candidates: [{ content: { parts: [{ text: 'Done.' }] }, finishReason: 1 }] }, GeminiProviderTerminalClassification.UnsupportedPartShape],
    [{ candidates: [{ content: { parts: [{ text: 'partial' }] }, finishReason: 'MAX_TOKENS' }] }, GeminiProviderTerminalClassification.FinishMaxTokens],
    [{ candidates: [{ content: { parts: [] }, finishReason: 'SAFETY' }] }, GeminiProviderTerminalClassification.FinishSafetyPolicy],
    [{ candidates: [{ content: { parts: [] }, finishReason: 'MALFORMED_FUNCTION_CALL' }] }, GeminiProviderTerminalClassification.FinishMalformedFunctionCall],
    [{ candidates: [{ content: { parts: [] }, finishReason: 'STOP' }] }, GeminiProviderTerminalClassification.MissingEmptyContent],
    [{ candidates: [{ content: { parts: [{ inlineData: {} }] }, finishReason: 'STOP' }] }, GeminiProviderTerminalClassification.UnsupportedPartShape],
    [{ candidates: [{ content: { parts: [] }, finishReason: 'LANGUAGE' }] }, GeminiProviderTerminalClassification.FinishOtherKnown],
    [{ candidates: [{ content: { parts: [] }, finishReason: 'IMAGE_SAFETY' }] }, GeminiProviderTerminalClassification.FinishSafetyPolicy],
    [{ candidates: [{ content: { parts: [] }, finishReason: 'IMAGE_PROHIBITED_CONTENT' }] }, GeminiProviderTerminalClassification.FinishSafetyPolicy],
    [{ candidates: [{ content: { parts: [] }, finishReason: 'IMAGE_RECITATION' }] }, GeminiProviderTerminalClassification.FinishSafetyPolicy],
    [{ candidates: [{ content: { parts: [] }, finishReason: 'ESCALATION' }] }, GeminiProviderTerminalClassification.FinishSafetyPolicy],
    [{ candidates: [{ content: { parts: [] }, finishReason: 'BOGUS' }] }, GeminiProviderTerminalClassification.UnsupportedPartShape],
  ] as const)('returns safe typed terminal classification for GenerateContent fixtures', (body, classification) => {
    try {
      normalizeGeminiAutomationResponse(body);
      throw new Error('Expected a terminal error.');
    } catch (error) {
      expect(error).toBeInstanceOf(GeminiProviderTerminalError);
      expect((error as GeminiProviderTerminalError).classification).toBe(classification);
      expect((error as Error).message).toBe('Gemini provider response was blocked or incomplete.');
      expect((error as Error).message).not.toContain('SAFETY');
    }
  });

  it.each([
    undefined,
    [],
    'scalar',
    '{not json}',
    Object.create({ inherited: true }),
    Object.defineProperty({}, 'hidden', { enumerable: true, get: () => ({}) }),
  ])('rejects malformed GenerateContent function arguments without coercing them', (args) => {
    expect(() => normalizeGeminiAutomationResponse({ candidates: [{
      content: { parts: [{ functionCall: { args, name: 'gimpshop_apply_photo_action' } }] },
      finishReason: 'STOP',
    }] })).toThrow('Gemini provider response was blocked or incomplete.');
  });

  it('preserves a valid empty GenerateContent argument object and rejects duplicate IDs or unsafe signatures', () => {
    expect(normalizeGeminiAutomationResponse({ candidates: [{
      content: { parts: [{ functionCall: { args: {}, name: 'gimpshop_get_status' } }] }, finishReason: 'STOP',
    }] })).toMatchObject({ output: [{ arguments: '{}' }] });
    expect(() => normalizeGeminiAutomationResponse({ candidates: [{
      content: { parts: [
        { functionCall: { args: {}, id: 'provider-call', name: 'first' } },
        { functionCall: { args: {}, id: 'provider-call', name: 'second' } },
      ] }, finishReason: 'STOP',
    }] })).toThrow('Gemini provider response was blocked or incomplete.');
    expect(() => normalizeGeminiAutomationResponse({ candidates: [{
      content: { parts: [{ functionCall: { args: {}, name: 'first' }, thoughtSignature: ' unsafe\n' }] }, finishReason: 'STOP',
    }] })).toThrow('Gemini provider response was blocked or incomplete.');
  });

  it('clones ordinary nested JSON arguments exactly and rejects non-JSON, cyclic, and oversized values', () => {
    const nested = { layers: [{ amount: 0.5, enabled: true, tags: ['clean'] }], options: { mask: null } };
    const normalized = normalizeGeminiAutomationResponse({ candidates: [{
      content: { parts: [{ functionCall: { args: nested, name: 'gimpshop_apply_photo_action' } }] }, finishReason: 'STOP',
    }] }) as { output: Array<{ arguments: string }> };
    expect(JSON.parse(normalized.output[0].arguments)).toEqual(nested);
    const cyclic: Record<string, unknown> = {}; cyclic.self = cyclic;
    const trapped = new Proxy({ safe: true }, { getOwnPropertyDescriptor: () => { throw new Error('provider sentinel'); } });
    for (const args of [
      { nested: [undefined] }, { nested: [Number.NaN] }, { nested: [1n] },
      { nested: [() => undefined] }, { toJSON: 'not permitted' }, cyclic, trapped, { text: 'x'.repeat(256 * 1024 + 1) },
    ]) {
      expect(() => normalizeGeminiAutomationResponse({ candidates: [{
        content: { parts: [{ functionCall: { args, name: 'gimpshop_apply_photo_action' } }] }, finishReason: 'STOP',
      }] })).toThrow('Gemini provider response was blocked or incomplete.');
    }
  });

  it.each([
    { candidates: [{ content: { parts: [] }, finishReason: 'STOP' }] },
    { candidates: [{ content: { parts: [{ text: '   ' }] }, finishReason: 'STOP' }] },
    { candidates: [{ content: { parts: [null] }, finishReason: 'STOP' }] },
    { candidates: [{ content: { parts: [{ inlineData: {} }] }, finishReason: 'STOP' }] },
    { candidates: [{ content: { parts: [{ functionCall: { name: 'gimpshop_apply_photo_action' } }] }, finishReason: 'STOP' }] },
    { candidates: [{ content: { parts: [{ functionCall: { args: {}, name: 'gimpshop_apply_photo_action' }, text: 'mixed' }] }, finishReason: 'STOP' }] },
  ])('rejects empty or ambiguous STOP content before a harness repair request', async (body) => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify(body)));
    const executeToolCall = vi.fn();
    await expect(runOpenAiAutomationInstruction({ executeToolCall, instruction: 'Denoise.', respond: geminiNodeResponder({ apiKey: 'gemini-test-key', fetcher }) }))
      .rejects.toThrow('Gemini provider response was blocked or incomplete.');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(executeToolCall).not.toHaveBeenCalled();
  });

  it('never includes GenerateContent HTTP response bodies in errors', async () => {
    expect.assertions(3);
    const responder = geminiNodeResponder({
      apiKey: 'AIzaSecretKeyForTest123',
      fetcher: async () => new Response('prompt=data:image/png;base64,private-sentinel Bearer secret AIzaSecretKeyForTest123', { status: 401, statusText: 'status-text-sentinel' }),
    });

    await responder(request).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      expect(message).toBe('Gemini request failed: 401');
      expect(message).not.toContain('private-sentinel');
      expect(message).not.toContain('data:image');
    });
  });

  it('redacts GenerateContent network exception text with a fixed closed message', async () => {
    const responder = geminiNodeResponder({
      apiKey: 'AIzaSecretKeyForTest123',
      fetcher: async () => { throw new Error('Bearer sentinel-secret AIzaSecretKeyForTest123'); },
    });
    await expect(responder(request)).rejects.toThrow('Gemini request failed before a response was received.');
    await responder(request).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      expect(message).not.toContain('sentinel-secret');
      expect(message).not.toContain('AIzaSecretKeyForTest123');
    });
  });

  it('preserves an in-flight cancellation rejection for the caller taxonomy', async () => {
    const controller = new AbortController();
    const fetcher = vi.fn(inFlightAbortFetcher());
    const responder = geminiNodeResponder({ apiKey: 'gemini-test-key', fetcher, signal: controller.signal });
    const pending = responder(request);
    const cancelled = new DOMException('Planning was canceled.', 'AbortError');
    controller.abort(cancelled);

    await expect(pending).rejects.toBe(cancelled);
    const calls = fetcher.mock.calls as unknown as Array<[unknown, RequestInit]>;
    expect(calls[0][1].signal).toBe(controller.signal);
  });
});

describe('Gemini Interactions Node transport', () => {
  function interactionResponder(fetcher: typeof fetch, signal?: AbortSignal) {
    return geminiInteractionsNodeResponder({ apiKey: 'gemini-test-key', fetcher, signal });
  }

  function completed(text = 'Done.') {
    return new Response(JSON.stringify({ id: 'interaction-1', status: 'completed', steps: [
      { content: [{ text, type: 'text' }], type: 'model_output' },
    ] }));
  }

  it('serializes the unmodified AI Treatment schema into the Interactions declaration', async () => {
    const fetcher = vi.fn(async () => completed());
    const [treatmentTool] = aiTreatmentPlanningToolDefinitionsForRound(0, []);
    await interactionResponder(fetcher)({ ...request, tools: [treatmentTool] });

    const calls = fetcher.mock.calls as unknown as Array<[unknown, RequestInit]>;
    const body = JSON.parse(calls[0][1].body as string) as { tools: Array<{ parameters: unknown }> };
    const serialized = JSON.stringify(body.tools[0].parameters);
    expect(serialized).not.toMatch(/"(?:oneOf|const|pattern|minLength|maxLength|minProperties|maxProperties|multipleOf)"/);
    expect(body.tools[0].parameters).toMatchObject({ additionalProperties: false, type: 'object' });
  });

  it('projects the compact narrated manage_effect declaration for Interactions too', async () => {
    const fetcher = vi.fn(async () => completed());
    await interactionResponder(fetcher)({ ...request, tools: [...agentProviderTurnToolDefinitionsV1()] });
    const calls = fetcher.mock.calls as unknown as Array<[unknown, RequestInit]>;
    const body = JSON.parse(calls[0][1].body as string) as { tools: Array<{ name: string; parameters: { anyOf?: unknown[]; properties?: Record<string, unknown> } }> };
    const effect = body.tools.find((tool) => tool.name === 'gimpshop_manage_effect')?.parameters;
    const serialized = JSON.stringify(effect);
    expect(effect?.anyOf).toBeUndefined();
    expect(Buffer.byteLength(serialized, 'utf8')).toBeLessThanOrEqual(4096);
    expect(serialized).not.toMatch(/"(?:oneOf|anyOf|const|params|edits|items|pattern|minLength|maxLength|minProperties|maxProperties|multipleOf)"/);
    expect(effect?.properties?.intent).toEqual({ type: 'string' });
    expect(effect?.properties?.expectation).toEqual({ type: 'string' });
  });

  it('posts direct REST Interactions input with ordered text, data images, URL images, and documented resolution', async () => {
    const fetcher = vi.fn(async () => completed());
    await interactionResponder(fetcher)({
      ...request,
      input: [{ content: [
        { text: 'Inspect this image', type: 'input_text' as const },
        { detail: 'high' as const, image_url: 'data:image/png;base64,aGVsbG8=', type: 'input_image' as const },
        { detail: 'low' as const, image_url: 'https://images.example.test/before.png', type: 'input_image' as const },
        { image_url: 'http://images.example.test/reference.jpg', type: 'input_image' as const },
        { text: 'then denoise it', type: 'input_text' as const },
      ], role: 'user' as const }],
    });

    expect(fetcher).toHaveBeenCalledWith('https://generativelanguage.googleapis.com/v1beta/interactions', expect.objectContaining({ method: 'POST' }));
    const calls = fetcher.mock.calls as unknown as Array<[unknown, RequestInit]>;
    const body = JSON.parse(calls[0][1].body as string) as Record<string, unknown>;
    expect(body).toMatchObject({
      generation_config: { max_output_tokens: 100 },
      input: [{ content: [
        { text: 'Inspect this image', type: 'text' },
        { data: 'aGVsbG8=', mime_type: 'image/png', resolution: 'high', type: 'image' },
        { resolution: 'low', type: 'image', uri: 'https://images.example.test/before.png' },
        { type: 'image', uri: 'http://images.example.test/reference.jpg' },
        { text: 'then denoise it', type: 'text' },
      ], type: 'user_input' }],
      model: 'gemini-test',
      store: false,
      system_instruction: 'Use tools.',
      tools: [{ description: 'Denoise.', name: 'gimpshop_apply_photo_action', parameters: { type: 'object' }, type: 'function' }],
    });
    expect(body).not.toHaveProperty('previous_interaction_id');
    expect(body).not.toHaveProperty('background');
    expect(body).not.toHaveProperty('toolConfig');
  });

  it('uses snake_case thinking configuration and always remains stateless', async () => {
    const fetcher = vi.fn(async () => completed());
    const responder = geminiInteractionsNodeResponder({ apiKey: 'gemini-test-key', fetcher, thinkingLevel: 'medium' });
    await responder(request);
    await responder(request);
    const calls = fetcher.mock.calls as unknown as Array<[unknown, RequestInit]>;
    for (const [, init] of calls) {
      const body = JSON.parse(init.body as string) as Record<string, unknown>;
      expect(body.generation_config).toEqual({ max_output_tokens: 100, thinking_level: 'medium' });
      expect(body).toHaveProperty('store', false);
      expect(body).not.toHaveProperty('previous_interaction_id');
      expect(body).not.toHaveProperty('background');
    }
  });

  it('requires one allowlisted Interactions function for a closed planner', async () => {
    const fetcher = vi.fn(async () => completed());
    const tools = aiTreatmentPlanningToolDefinitionsForRound(0, []);
    await interactionResponder(fetcher)({
      ...request,
      tool_choice: 'required',
      tools,
    });

    const calls = fetcher.mock.calls as unknown as Array<[unknown, RequestInit]>;
    const body = JSON.parse(calls[0][1].body as string) as {
      generation_config: Record<string, unknown>;
    };
    expect(body.generation_config).toEqual({
      max_output_tokens: 100,
      tool_choice: {
        allowed_tools: {
          mode: 'any',
          tools: ['gimpshop_apply_recipe', 'gimpshop_report_capability_gap'],
        },
      },
    });
  });

  it('rejects malformed, unsupported, and omitted image inputs rather than omitting them', async () => {
    const fetcher = vi.fn(async () => completed());
    const responder = interactionResponder(fetcher);
    for (const image of [
      { image_url: 'data:image/png;base64,not valid!', type: 'input_image' },
      { image_url: 'data:text/plain;base64,aGVsbG8=', type: 'input_image' },
      { image_url: 'file:///private/image.png', type: 'input_image' },
      { image_url: undefined, type: 'input_image' },
      { detail: 'medium', image_url: 'https://images.example.test/image.png', type: 'input_image' },
    ]) {
      await expect(responder({
        ...request,
        input: [{ content: [image], role: 'user' as const }],
      })).rejects.toThrow('Gemini image');
    }
    expect(fetcher).not.toHaveBeenCalled();

    const executeToolCall = vi.fn();
    await expect(runOpenAiAutomationInstruction({
      executeToolCall,
      imageContext: { imageUrl: 'file:///private/image.png', role: 'before' },
      instruction: 'Inspect the image.',
      respond: responder,
    })).rejects.toThrow('unsupported URL scheme');
    expect(executeToolCall).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('normalizes completed terminal output chronologically without retaining a response body', async () => {
    const result = await interactionResponder(async () => new Response(JSON.stringify({
      id: 'interaction-2', status: 'completed', steps: [
        { signature: 'thought-1', summary: [{ text: 'Checking the document.', type: 'text' }], type: 'thought' },
        { content: [{ text: 'All set.', type: 'text' }], type: 'model_output' },
      ],
    })))(request);
    expect(result).toEqual({
      id: 'interaction-2',
      output: [
        { signature: 'thought-1', summary: [{ text: 'Checking the document.', type: 'text' }], type: 'thought' },
        { content: [{ text: 'All set.', type: 'text' }], type: 'model_output' },
      ],
      output_text: 'All set.',
    });
  });

  it('replays thought and function-call steps exactly before matching function_result', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'interaction-3', status: 'requires_action', steps: [
        { signature: 'opaque-thought', summary: [{ text: 'I should use the editor tool.', type: 'text' }], type: 'thought' },
        { arguments: { action: 'denoise' }, id: 'provider-call-9', name: 'gimpshop_apply_photo_action', type: 'function_call' },
      ] })))
      .mockResolvedValueOnce(completed('Applied.'));
    const responder = interactionResponder(fetcher);
    const first = await responder(request) as { output: Array<Record<string, unknown>> };
    expect(first.output).toEqual([
      { signature: 'opaque-thought', summary: [{ text: 'I should use the editor tool.', type: 'text' }], type: 'thought' },
      { arguments: { action: 'denoise' }, id: 'provider-call-9', name: 'gimpshop_apply_photo_action', type: 'function_call' },
    ]);

    await responder({
      ...request,
      input: [...request.input, ...first.output, { call_id: 'provider-call-9', output: '{"ok":true}', type: 'function_call_output' }],
    });
    const calls = fetcher.mock.calls as unknown as Array<[unknown, RequestInit]>;
    const body = JSON.parse(calls[1][1].body as string) as { input: unknown[] };
    expect(body.input).toEqual([
      { content: [{ text: 'Denoise', type: 'text' }], type: 'user_input' },
      { signature: 'opaque-thought', summary: [{ text: 'I should use the editor tool.', type: 'text' }], type: 'thought' },
      { arguments: { action: 'denoise' }, id: 'provider-call-9', name: 'gimpshop_apply_photo_action', type: 'function_call' },
      { call_id: 'provider-call-9', name: 'gimpshop_apply_photo_action', result: [{ text: '{"ok":true}', type: 'text' }], type: 'function_result' },
    ]);
  });

  it('requires provider call IDs and valid function arguments without inventing either', async () => {
    const responder = interactionResponder(async () => new Response(JSON.stringify({ status: 'requires_action', steps: [
      { arguments: { action: 'denoise' }, name: 'gimpshop_apply_photo_action', type: 'function_call' },
    ] })));
    await expect(responder(request)).rejects.toThrow('Gemini provider response was blocked or incomplete.');

    const malformed = interactionResponder(async () => new Response(JSON.stringify({ status: 'requires_action', steps: [
      { arguments: '{not json}', id: 'call-1', name: 'gimpshop_apply_photo_action', type: 'function_call' },
    ] })));
    await expect(malformed(request)).rejects.toThrow('Gemini provider response was blocked or incomplete.');
  });

  it('accepts requires_action only for usable calls and rejects non-terminal statuses', async () => {
    const missingCalls = interactionResponder(async () => new Response(JSON.stringify({ status: 'requires_action', steps: [] })));
    await expect(missingCalls(request)).rejects.toThrow('Gemini provider response was blocked or incomplete.');

    for (const status of ['failed', 'cancelled', 'incomplete', 'in_progress', 'queued', 'budget_exceeded', 'unknown']) {
      const responder = interactionResponder(async () => new Response(JSON.stringify({ status, steps: [] })));
      await expect(responder(request)).rejects.toThrow('Gemini provider response was blocked or incomplete.');
    }
  });

  it('rejects multiple function calls before the harness can execute either one', async () => {
    const responder = interactionResponder(async () => new Response(JSON.stringify({ status: 'requires_action', steps: [
      { arguments: { action: 'denoise' }, id: 'call-1', name: 'gimpshop_apply_photo_action', type: 'function_call' },
      { arguments: { action: 'sharpen' }, id: 'call-2', name: 'gimpshop_apply_photo_action', type: 'function_call' },
    ] })));
    await expect(responder(request)).rejects.toBeInstanceOf(GeminiInteractionFunctionCallCardinalityError);

    const executeToolCall = vi.fn();
    await expect(runOpenAiAutomationInstruction({
      executeToolCall,
      instruction: 'Denoise the active document.',
      respond: responder,
    })).rejects.toBeInstanceOf(GeminiInteractionFunctionCallCardinalityError);
    expect(executeToolCall).not.toHaveBeenCalled();
  });

  it('fails closed for explicit Interactions blocked/incomplete state and duplicate IDs', async () => {
    for (const body of [
      { status: 'blocked', steps: [] },
      { incomplete_details: { reason: 'max_tokens' }, status: 'completed', steps: [] },
    ]) {
      await expect(interactionResponder(async () => new Response(JSON.stringify(body)))(request))
        .rejects.toThrow('Gemini provider response was blocked or incomplete.');
    }
    await expect(interactionResponder(async () => new Response(JSON.stringify({ status: 'requires_action', steps: [
      { arguments: {}, id: 'provider-call', name: 'first', type: 'function_call' },
      { arguments: {}, id: 'provider-call', name: 'second', type: 'function_call' },
    ] })))(request)).rejects.toThrow('Gemini provider response was blocked or incomplete.');
    await expect(interactionResponder(async () => new Response(JSON.stringify({ status: 'completed', steps: [
      { signature: ' bad\n', type: 'thought' },
      { content: [{ text: 'Done.', type: 'text' }], type: 'model_output' },
    ] })))(request)).rejects.toThrow('Gemini provider response was blocked or incomplete.');
  });

  it('rejects unsafe Interactions IDs and blank completed output before the tool seam', async () => {
    for (const id of [' provider-call', 'provider-call ', 'provider\ncall', 'provider\u0085call', 'provider\u202Ecall', 'x'.repeat(4097)]) {
      const responder = interactionResponder(async () => new Response(JSON.stringify({ status: 'requires_action', steps: [
        { arguments: {}, id, name: 'gimpshop_apply_photo_action', type: 'function_call' },
      ] })));
      const executeToolCall = vi.fn();
      await expect(runOpenAiAutomationInstruction({ executeToolCall, instruction: 'Denoise.', respond: responder }))
        .rejects.toThrow('Gemini provider response was blocked or incomplete.');
      expect(executeToolCall).not.toHaveBeenCalled();
    }
    await expect(interactionResponder(async () => new Response(JSON.stringify({ status: 'completed', steps: [
      { content: [{ text: '   ', type: 'text' }], type: 'model_output' },
    ] })))(request)).rejects.toThrow('Gemini provider response was blocked or incomplete.');
  });

  it('clones valid nested Interactions arguments and fails closed for unsafe nested values', async () => {
    const nested = { options: { strength: 0.5 }, regions: [{ x: 1, y: 2 }] };
    const result = await interactionResponder(async () => new Response(JSON.stringify({ status: 'requires_action', steps: [
      { arguments: nested, id: 'provider-call', name: 'gimpshop_apply_photo_action', type: 'function_call' },
    ] })))(request) as { output: Array<{ arguments: unknown }> };
    expect(result.output[0].arguments).toEqual(nested);
    expect(() => normalizeGeminiInteractionsAutomationResponse({ status: 'requires_action', steps: [
      { arguments: { values: [Number.NaN] }, id: 'provider-call', name: 'gimpshop_apply_photo_action', type: 'function_call' },
    ] })).toThrow('Gemini provider response was blocked or incomplete.');
  });

  it('rejects unsafe Interactions IDs again when replaying provider history', async () => {
    const fetcher = vi.fn(async () => completed());
    const responder = interactionResponder(fetcher);
    await expect(responder({
      ...request,
      input: [...request.input, { arguments: {}, id: 'provider\u202Ecall', name: 'gimpshop_apply_photo_action', type: 'function_call' }],
    })).rejects.toThrow('Gemini function call is missing the provider function-call ID.');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('preserves the abort signal and never includes Interactions HTTP response bodies', async () => {
    expect.assertions(4);
    const controller = new AbortController();
    const fetcher = vi.fn(async () => new Response('prompt=data:image/png;base64,private-sentinel Bearer secret AIzaSecretKeyForTest123', { status: 401, statusText: 'status-text-sentinel' }));
    const responder = geminiInteractionsNodeResponder({ apiKey: 'AIzaSecretKeyForTest123', fetcher, signal: controller.signal });
    await responder(request).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      expect(message).toBe('Gemini Interactions request failed: 401');
      expect(message).not.toContain('private-sentinel');
      expect(message).not.toContain('data:image');
    });
    const calls = fetcher.mock.calls as unknown as Array<[unknown, RequestInit]>;
    expect(calls[0][1].signal).toBe(controller.signal);
  });

  it('redacts Interactions network exception text with a fixed closed message', async () => {
    const responder = geminiInteractionsNodeResponder({
      apiKey: 'AIzaSecretKeyForTest123',
      fetcher: async () => { throw new Error('Bearer sentinel-secret AIzaSecretKeyForTest123'); },
    });
    await expect(responder(request)).rejects.toThrow('Gemini Interactions request failed before a response was received.');
    await responder(request).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      expect(message).not.toContain('sentinel-secret');
      expect(message).not.toContain('AIzaSecretKeyForTest123');
    });
  });

  it('preserves an in-flight timeout rejection for the caller taxonomy', async () => {
    const controller = new AbortController();
    const fetcher = vi.fn(inFlightAbortFetcher());
    const responder = geminiInteractionsNodeResponder({ apiKey: 'gemini-test-key', fetcher, signal: controller.signal });
    const pending = responder(request);
    const timedOut = new DOMException('Planning timed out.', 'TimeoutError');
    controller.abort(timedOut);

    await expect(pending).rejects.toBe(timedOut);
    const calls = fetcher.mock.calls as unknown as Array<[unknown, RequestInit]>;
    expect(calls[0][1].signal).toBe(controller.signal);
  });
});
