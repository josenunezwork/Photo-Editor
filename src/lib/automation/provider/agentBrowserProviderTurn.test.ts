import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { AGENT_RUN_PROTOCOL_VERSION } from '@/lib/automation/agent/agentRunProtocol';
import { geminiNodeResponder } from './geminiNodeTransport';
import { HOSTED_AGENT_TURN_FAILURE_CODES } from './hostedAgentTurnCore';
import { MAX_HOSTED_AGENT_PROVIDER_REQUESTS_PER_TURN } from './hostedAgentTurnLimits';
import { openAiNodeResponder } from './openaiNodeTransport';
import { GEMINI_AGENT_RUN_MODEL } from './providerDefaults';
import type { OpenAiResponsesRequest } from './responsesProtocol';
import {
  AGENT_BROWSER_PROVIDERS_V1,
  AGENT_BROWSER_PROVIDER_MODELS_V1,
  agentBrowserProviderTurnAvailable,
  createAgentBrowserProviderResponderV1,
  runAutopilotBrowserProviderTurnV1,
  runAgentBrowserProviderTurnV1,
  type AgentBrowserProviderTurnResultV1,
  type AgentBrowserProviderV1,
} from './agentBrowserProviderTurn';

/**
 * Teardown is the one property a browser page needs that a Node process gets
 * for free (its exit disposes everything), so it is worth an observer. The
 * real implementation still runs — this wraps `disposeGeminiNodeResponder`
 * rather than replacing it, so the behavioural vault test below still
 * exercises the vendor code, and wire parity still compares the genuine
 * translator against itself.
 */
const geminiDisposals = vi.hoisted(() => [] as unknown[]);
vi.mock('./geminiNodeTransport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./geminiNodeTransport')>();
  return {
    ...actual,
    disposeGeminiNodeResponder: (responder: Parameters<typeof actual.disposeGeminiNodeResponder>[0]) => {
      geminiDisposals.push(responder);
      actual.disposeGeminiNodeResponder(responder);
    },
  };
});

/**
 * Assembled at run time, never spelled out: a credential-shaped literal fails
 * the build in every mode, and a test that embedded one would be the first
 * thing to trip that rule.
 */
const API_KEY = ['gimpshop', 'browser', 'provider', 'test', 'key'].join('-');

function turnRequest(): Record<string, unknown> {
  return {
    allowRemoteContent: true,
    budget: { maxMutations: 4, maxTurns: 20, maxVisualObservations: 12 },
    goal: 'Finish the run',
    journal: [],
    observation: {
      commandCatalogGeneration: 'b'.repeat(64),
      localBinding: null,
      observationDigest: 'a'.repeat(64),
      summary: {
        activeLayer: null,
        document: null,
        selection: null,
        structure: { groupCount: 0, layerCount: 0, visibleLayerCount: 0 },
      },
    },
    runId: 'run-browser-1',
    turn: 1,
    version: AGENT_RUN_PROTOCOL_VERSION,
  };
}

/** One internal-wire request, the shape both vendors translate from. */
function wireRequest(provider: AgentBrowserProviderV1): OpenAiResponsesRequest {
  return {
    input: [{ content: [{ text: 'Finish the run', type: 'input_text' }], role: 'user' }],
    instructions: 'Use tools.',
    max_output_tokens: 4096,
    model: AGENT_BROWSER_PROVIDER_MODELS_V1[provider],
    parallel_tool_calls: false,
    store: false,
    tool_choice: 'required',
    tools: [{
      description: 'Finish the agent run.',
      name: 'gimpshop_finish_agent_run',
      parameters: { type: 'object' },
      strict: false,
      type: 'function',
    }],
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json' },
    status,
  });
}

/** A terminal `finish` call in each vendor's own response grammar. */
function finishResponse(provider: AgentBrowserProviderV1): Response {
  return jsonResponse(provider === 'gemini'
    ? {
      candidates: [{
        content: {
          parts: [{ functionCall: { args: { outcomeCode: 'completed' }, name: 'gimpshop_finish_agent_run' } }],
        },
        finishReason: 'STOP',
      }],
    }
    : {
      output: [{
        arguments: JSON.stringify({ outcomeCode: 'completed' }),
        call_id: 'provider-call',
        name: 'gimpshop_finish_agent_run',
        type: 'function_call',
      }],
    });
}

/** Prose with no function call: the harness spends its rounds and gives up. */
function proseResponse(provider: AgentBrowserProviderV1): Response {
  return jsonResponse(provider === 'gemini'
    ? { candidates: [{ content: { parts: [{ text: 'I will not call a function.' }] }, finishReason: 'STOP' }] }
    : { output: [{ content: [{ text: 'I will not call a function.', type: 'output_text' }], role: 'assistant', type: 'message' }] });
}

function capturingFetcher(sink: Array<[unknown, RequestInit]>, response: () => Response): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    sink.push([input, init ?? {}]);
    return response();
  }) as typeof fetch;
}

function headerRecord(init: RequestInit): Record<string, string> {
  return init.headers as Record<string, string>;
}

function failure(result: AgentBrowserProviderTurnResultV1): { code: string; providerRequestCount: number } {
  if (result.ok) throw new Error('Expected a closed failure, not a proposal.');
  // Every code this module can produce must already be in the hosted six.
  expect(HOSTED_AGENT_TURN_FAILURE_CODES as readonly string[]).toContain(result.code);
  return { code: result.code, providerRequestCount: result.providerRequestCount };
}

afterEach(() => {
  geminiDisposals.length = 0;
  vi.restoreAllMocks();
});

describe('agent browser provider turn', () => {
  it('is reachable under the agentic define the test runner mirrors', () => {
    expect(agentBrowserProviderTurnAvailable()).toBe(true);
    expect(AGENT_BROWSER_PROVIDER_MODELS_V1.gemini).toBe(GEMINI_AGENT_RUN_MODEL);
    expect(AGENT_BROWSER_PROVIDERS_V1).toEqual(['gemini', 'openai']);
  });

  it('reuses the hosted taxonomy unchanged: six codes, including invalid-plan', () => {
    expect([...HOSTED_AGENT_TURN_FAILURE_CODES].sort()).toEqual([
      'invalid-plan',
      'invalid-request',
      'provider-request-failed',
      'provider-unavailable',
      'rate-limited',
      'timeout',
    ]);
  });

  // The proof that the vendor translators and normalizers were REUSED rather
  // than reimplemented: only the fetch seam and the credential source differ,
  // so the bytes on the wire must be identical to the Node responder's.
  it.each(['gemini', 'openai'] as const)('puts byte-identical %s bytes on the wire as the Node responder', async (provider) => {
    const request = wireRequest(provider);
    const nodeCalls: Array<[unknown, RequestInit]> = [];
    const browserCalls: Array<[unknown, RequestInit]> = [];
    const nodeResponder = provider === 'gemini'
      ? geminiNodeResponder({
        apiKey: API_KEY,
        fetcher: capturingFetcher(nodeCalls, () => finishResponse(provider)),
        thinkingLevel: 'medium',
      })
      : openAiNodeResponder({
        apiKey: API_KEY,
        fetcher: capturingFetcher(nodeCalls, () => finishResponse(provider)),
      });
    const handle = createAgentBrowserProviderResponderV1({
      apiKey: API_KEY,
      fetcher: capturingFetcher(browserCalls, () => finishResponse(provider)),
      provider,
    });

    await nodeResponder(request);
    await handle.respond(request);
    handle.dispose();

    expect(browserCalls).toHaveLength(1);
    expect(browserCalls[0][0]).toStrictEqual(nodeCalls[0][0]);
    expect(browserCalls[0][1].method).toBe(nodeCalls[0][1].method);
    expect(browserCalls[0][1].headers).toStrictEqual(nodeCalls[0][1].headers);
    expect(browserCalls[0][1].body).toBe(nodeCalls[0][1].body);
  });

  it.each(['gemini', 'openai'] as const)('collapses one %s turn into the strict envelope', async (provider) => {
    const calls: Array<[unknown, RequestInit]> = [];
    const result = await runAgentBrowserProviderTurnV1({
      apiKey: API_KEY,
      fetcher: capturingFetcher(calls, () => finishResponse(provider)),
      provider,
      request: turnRequest(),
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('unreachable');
    expect(result.providerRequestCount).toBe(1);
    expect(result.proposal.proposal).toEqual({ kind: 'finish', outcomeCode: 'completed' });
    expect(result.proposal.model).toBe(AGENT_BROWSER_PROVIDER_MODELS_V1[provider]);
    expect(result.proposal.profile).toBe('agentic-reasoning-v1');
    expect(result.proposal.runId).toBe('run-browser-1');
  });

  it('returns the actual bounded responder count only for an Autopilot browser turn', async () => {
    const result = await runAutopilotBrowserProviderTurnV1({
      apiKey: API_KEY,
      fetcher: capturingFetcher([], () => finishResponse('gemini')),
      provider: 'gemini',
      request: { ...turnRequest(), interactionMode: 'autopilot' },
    });
    expect(result).toMatchObject({ ok: true, providerRequestCount: 1 });
  });

  it.each(['gemini', 'openai'] as const)('lets the %s key reach the auth header and nothing else', async (provider) => {
    const consoleKeys = ['debug', 'error', 'info', 'log', 'warn'] as const;
    const consoleSpies = consoleKeys.map((key) => vi.spyOn(console, key).mockImplementation(() => {}));
    const calls: Array<[unknown, RequestInit]> = [];
    // The key arrives as a closure — the one-use-grant form — and must be
    // consumed exactly once per turn.
    let reads = 0;
    const result = await runAgentBrowserProviderTurnV1({
      apiKey: () => { reads += 1; return API_KEY; },
      fetcher: capturingFetcher(calls, () => finishResponse(provider)),
      provider,
      request: turnRequest(),
    });

    expect(reads).toBe(1);
    expect(result.ok).toBe(true);
    expect(JSON.stringify(result)).not.toContain(API_KEY);
    const headers = headerRecord(calls[0][1]);
    expect(provider === 'gemini' ? headers['x-goog-api-key'] : headers.Authorization)
      .toBe(provider === 'gemini' ? API_KEY : 'Bearer ' + API_KEY);
    expect(String(calls[0][0])).not.toContain(API_KEY);
    expect(String(calls[0][1].body)).not.toContain(API_KEY);
    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
  });

  it('discards provider error prose, including a body that echoes the key back', async () => {
    // OpenAI's transport folds up to 1000 characters of response body into its
    // error message. Nothing downstream may ever see a character of it.
    const result = await runAgentBrowserProviderTurnV1({
      apiKey: API_KEY,
      fetcher: (async () => new Response(
        'Invalid credential ' + API_KEY + ': contact support, incident 42.',
        { status: 401, statusText: 'Unauthorized' },
      )) as typeof fetch,
      provider: 'openai',
      request: turnRequest(),
    });

    expect(failure(result)).toEqual({ code: 'provider-unavailable', providerRequestCount: 1 });
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(API_KEY);
    expect(serialized).not.toContain('incident 42');
    expect(serialized).not.toContain('Invalid credential');
  });

  it('refuses an invalid request without reading the key or constructing a transport', async () => {
    const fetcher = vi.fn();
    let reads = 0;
    const result = await runAgentBrowserProviderTurnV1({
      apiKey: () => { reads += 1; return API_KEY; },
      fetcher: fetcher as unknown as typeof fetch,
      provider: 'gemini',
      request: { not: 'a turn request' },
    });

    expect(failure(result)).toEqual({ code: 'invalid-request', providerRequestCount: 0 });
    expect(reads).toBe(0);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('refuses a request carrying any field outside the closed DTO', async () => {
    const fetcher = vi.fn();
    const result = await runAgentBrowserProviderTurnV1({
      apiKey: API_KEY,
      fetcher: fetcher as unknown as typeof fetch,
      provider: 'openai',
      request: { ...turnRequest(), smuggled: true },
    });

    expect(failure(result)).toEqual({ code: 'invalid-request', providerRequestCount: 0 });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('treats an absent key as an absent capability, never as a provider fault', async () => {
    const fetcher = vi.fn();
    const result = await runAgentBrowserProviderTurnV1({
      apiKey: '   ',
      fetcher: fetcher as unknown as typeof fetch,
      provider: 'gemini',
      request: turnRequest(),
    });

    expect(failure(result)).toEqual({ code: 'provider-unavailable', providerRequestCount: 0 });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    [401, 'provider-unavailable'],
    [403, 'provider-unavailable'],
    [404, 'provider-unavailable'],
    [408, 'timeout'],
    [418, 'provider-request-failed'],
    [429, 'rate-limited'],
    [500, 'provider-unavailable'],
    [504, 'timeout'],
  ])('maps provider status %i onto the closed code %s', async (status, code) => {
    for (const provider of AGENT_BROWSER_PROVIDERS_V1) {
      const result = await runAgentBrowserProviderTurnV1({
        apiKey: API_KEY,
        fetcher: (async () => jsonResponse({ error: { message: 'provider prose' } }, status)) as typeof fetch,
        provider,
        request: turnRequest(),
      });
      expect(failure(result)).toEqual({ code, providerRequestCount: 1 });
    }
  });

  it('maps a network TypeError onto the unavailable code, for both vendors', async () => {
    for (const provider of AGENT_BROWSER_PROVIDERS_V1) {
      const result = await runAgentBrowserProviderTurnV1({
        apiKey: API_KEY,
        // Exactly what a page's own `fetch` rejects with when it is offline,
        // the DNS lookup fails, or CSP refuses the origin.
        fetcher: (async () => { throw new TypeError('Failed to fetch'); }) as typeof fetch,
        provider,
        request: turnRequest(),
      });
      expect(failure(result)).toEqual({ code: 'provider-unavailable', providerRequestCount: 1 });
    }
  });

  it('maps an unusable proposal onto invalid-plan within the dispatch cap', async () => {
    for (const provider of AGENT_BROWSER_PROVIDERS_V1) {
      const calls: Array<[unknown, RequestInit]> = [];
      const result = await runAgentBrowserProviderTurnV1({
        apiKey: API_KEY,
        fetcher: capturingFetcher(calls, () => proseResponse(provider)),
        provider,
        request: turnRequest(),
      });
      expect(failure(result).code).toBe('invalid-plan');
      expect(calls.length).toBeLessThanOrEqual(MAX_HOSTED_AGENT_PROVIDER_REQUESTS_PER_TURN);
    }
  });

  it('hands the caller signal to the provider fetch and collapses an abort', async () => {
    for (const provider of AGENT_BROWSER_PROVIDERS_V1) {
      const controller = new AbortController();
      const seen: Array<AbortSignal | null | undefined> = [];
      const result = await runAgentBrowserProviderTurnV1({
        apiKey: API_KEY,
        fetcher: ((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          seen.push(signal);
          if (!signal) {
            reject(new Error('Expected the browser transport to pass the caller abort signal.'));
            return;
          }
          signal.addEventListener('abort', () => { reject(signal.reason as unknown); }, { once: true });
          controller.abort();
        })) as typeof fetch,
        provider,
        request: turnRequest(),
        signal: controller.signal,
      });

      // The signal handed to `fetch` is now a per-turn composition of the
      // caller's signal and this module's dispatch deadline. The property the
      // old identity assertion bought is proven here instead, behaviourally
      // and in both directions: the fetcher rejects only when the signal it was
      // handed fires, and the only thing that fired it was the caller's abort.
      expect(seen).toHaveLength(1);
      expect(seen[0]).toBeInstanceOf(AbortSignal);
      expect(seen[0]).not.toBe(controller.signal);
      expect(seen[0]?.aborted).toBe(true);
      expect(seen[0]?.reason).toBeInstanceOf(DOMException);
      expect((seen[0]?.reason as DOMException).name).toBe('AbortError');
      expect(failure(result)).toEqual({ code: 'timeout', providerRequestCount: 1 });
    }
  });

  it('normalizes a non-DOMException caller abort to timeout', async () => {
    const controller = new AbortController();
    const result = await runAgentBrowserProviderTurnV1({
      apiKey: API_KEY,
      fetcher: ((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => { reject(init.signal?.reason as unknown); }, { once: true });
        controller.abort(new Error('Caller stopped the run.'));
      })) as typeof fetch,
      provider: 'openai',
      request: turnRequest(),
      signal: controller.signal,
    });
    expect(failure(result)).toEqual({ code: 'timeout', providerRequestCount: 1 });
  });

  it('settles immediately when the caller signal is already aborted', async () => {
    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      controller.abort();
      const settled: AgentBrowserProviderTurnResultV1[] = [];
      void runAgentBrowserProviderTurnV1({
        apiKey: API_KEY,
        fetcher: (() => new Promise<Response>(() => undefined)) as typeof fetch,
        provider: 'openai',
        request: turnRequest(),
        signal: controller.signal,
      }).then((result) => { settled.push(result); });
      await vi.advanceTimersByTimeAsync(0);
      expect(settled.map((result) => result.ok ? 'ok' : result.code)).toEqual(['timeout']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not read a key or dispatch when the caller signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetcher = vi.fn(() => new Promise<Response>(() => undefined)) as unknown as typeof fetch;
    let keyReads = 0;
    const result = await runAgentBrowserProviderTurnV1({
      apiKey: () => { keyReads += 1; return API_KEY; },
      fetcher,
      provider: 'openai',
      request: turnRequest(),
      signal: controller.signal,
    });
    expect(keyReads).toBe(0);
    expect(fetcher).not.toHaveBeenCalled();
    expect(failure(result)).toEqual({ code: 'timeout', providerRequestCount: 0 });
  });

  it('does not start its first responder after Stop lands at the dynamic-import boundary', async () => {
    const controller = new AbortController();
    const fetcher = vi.fn() as unknown as typeof fetch;
    const result = await runAgentBrowserProviderTurnV1({
      apiKey: () => {
        queueMicrotask(() => controller.abort(new DOMException('Stopped before the first responder.', 'AbortError')));
        return API_KEY;
      },
      fetcher,
      provider: 'openai',
      request: turnRequest(),
      signal: controller.signal,
    });
    expect(fetcher).not.toHaveBeenCalled();
    expect(failure(result)).toEqual({ code: 'timeout', providerRequestCount: 0 });
  });

  it('bounds a stalled provider at its 45-second dispatch deadline', async () => {
    vi.useFakeTimers();
    try {
      for (const provider of AGENT_BROWSER_PROVIDERS_V1) {
        const seen: AbortSignal[] = [];
        // A provider that accepts the request and then never answers. It
        // settles only when the signal it was handed is aborted.
        const pending = runAgentBrowserProviderTurnV1({
          apiKey: API_KEY,
          fetcher: ((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
            const signal = init?.signal;
            if (!signal) { reject(new Error('Expected the browser transport to pass a signal.')); return; }
            seen.push(signal);
            signal.addEventListener('abort', () => { reject(signal.reason as unknown); }, { once: true });
          })) as typeof fetch,
          provider,
          request: turnRequest(),
        });
        await vi.advanceTimersByTimeAsync(44_999);
        expect(seen[0]?.aborted).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        expect(seen[0]?.aborted).toBe(true);
        expect(failure(await pending)).toEqual({ code: 'timeout', providerRequestCount: 1 });
        // A `TimeoutError` DOMException, not a bare abort: the Gemini transport
        // rewrites anything else raised during a body read into a terminal
        // parse classification, which would surface as provider-request-failed.
        expect(seen[0]?.reason).toBeInstanceOf(DOMException);
        expect((seen[0]?.reason as DOMException).name).toBe('TimeoutError');
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('settles the whole turn at its deadline even when an injected fetcher ignores abort', async () => {
    vi.useFakeTimers();
    try {
      const seen: AbortSignal[] = [];
      const settled: AgentBrowserProviderTurnResultV1[] = [];
      const pending = runAgentBrowserProviderTurnV1({
        apiKey: API_KEY,
        fetcher: ((_input: RequestInfo | URL, init?: RequestInit) => {
          const signal = init?.signal;
          if (signal) seen.push(signal);
          return new Promise<Response>(() => undefined);
        }) as typeof fetch,
        provider: 'openai',
        request: turnRequest(),
        timeoutMs: 25,
      });
      void pending.then((result) => { settled.push(result); }, () => undefined);

      await vi.advanceTimersByTimeAsync(24);
      expect(settled).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(settled).toHaveLength(1);
      expect(failure(await pending)).toEqual({ code: 'timeout', providerRequestCount: 1 });
      expect(seen[0]?.reason).toBeInstanceOf(DOMException);
      expect((seen[0]?.reason as DOMException).name).toBe('TimeoutError');
    } finally {
      vi.useRealTimers();
    }
  });

  it('bounds post-provider response fingerprinting inside the same whole-turn deadline', async () => {
    vi.useFakeTimers();
    let rejectDigest: ((reason?: unknown) => void) | undefined;
    vi.spyOn(globalThis.crypto.subtle, 'digest').mockImplementation(() => new Promise<ArrayBuffer>((_resolve, reject) => {
      rejectDigest = reject;
    }));
    try {
      const calls: Array<[unknown, RequestInit]> = [];
      const settled: AgentBrowserProviderTurnResultV1[] = [];
      const pending = runAgentBrowserProviderTurnV1({
        apiKey: API_KEY,
        fetcher: capturingFetcher(calls, () => finishResponse('gemini')),
        provider: 'gemini',
        request: turnRequest(),
        timeoutMs: 25,
      });
      void pending.then((result) => { settled.push(result); }, () => undefined);

      await vi.advanceTimersByTimeAsync(0);
      expect(globalThis.crypto.subtle.digest).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(24);
      expect(settled).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(settled).toHaveLength(1);
      expect(failure(await pending)).toEqual({ code: 'timeout', providerRequestCount: 1 });
      expect(calls[0][1].signal).toBeInstanceOf(AbortSignal);
      expect((calls[0][1].signal as AbortSignal).reason).toBeInstanceOf(DOMException);
      expect(((calls[0][1].signal as AbortSignal).reason as DOMException).name).toBe('TimeoutError');
      expect(geminiDisposals).toHaveLength(1);

      // The fingerprint work may reject after the boundary has already won.
      // Its normalized observer must contain that late rejection rather than
      // leaking an unhandled promise into the page or test runner.
      rejectDigest?.(new Error('late digest failure'));
      await vi.advanceTimersByTimeAsync(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not start a corrective dispatch after the whole-turn deadline wins', async () => {
    vi.useFakeTimers();
    let resolveFirst: ((response: Response) => void) | undefined;
    try {
      let dispatches = 0;
      const fetcher = vi.fn((_input: RequestInfo | URL, _init?: RequestInit) => {
        dispatches += 1;
        if (dispatches === 1) {
          return new Promise<Response>((resolve) => { resolveFirst = resolve; });
        }
        return Promise.resolve(finishResponse('openai'));
      }) as unknown as typeof fetch;
      const pending = runAgentBrowserProviderTurnV1({
        apiKey: API_KEY,
        fetcher,
        provider: 'openai',
        request: turnRequest(),
        timeoutMs: 25,
      });

      await vi.advanceTimersByTimeAsync(25);
      expect(failure(await pending)).toEqual({ code: 'timeout', providerRequestCount: 1 });
      expect(fetcher).toHaveBeenCalledOnce();

      // The first response arrives after the visible timeout and would normally
      // trigger a same-turn format repair. The aborted boundary quarantines it.
      resolveFirst?.(proseResponse('openai'));
      for (let flush = 0; flush < 10; flush += 1) await Promise.resolve();
      expect(fetcher).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a stalled Gemini response-body read inside the whole-turn deadline', async () => {
    vi.useFakeTimers();
    try {
      const seen: AbortSignal[] = [];
      let bodyReadStarted = false;
      const pending = runAgentBrowserProviderTurnV1({
        apiKey: API_KEY,
        fetcher: (async (_input: RequestInfo | URL, init?: RequestInit) => {
          const signal = init?.signal;
          if (!signal) throw new Error('Expected a composed browser turn signal.');
          seen.push(signal);
          return new Response(new ReadableStream<Uint8Array>({
            pull: () => {
              bodyReadStarted = true;
              return new Promise<void>(() => undefined);
            },
          }), { headers: { 'content-type': 'application/json' } });
        }) as typeof fetch,
        provider: 'gemini',
        request: turnRequest(),
        timeoutMs: 25,
      });

      await vi.advanceTimersByTimeAsync(0);
      expect(bodyReadStarted).toBe(true);
      await vi.advanceTimersByTimeAsync(25);
      expect(failure(await pending)).toEqual({ code: 'timeout', providerRequestCount: 1 });
      expect(seen[0]?.reason).toBeInstanceOf(DOMException);
      expect((seen[0]?.reason as DOMException).name).toBe('TimeoutError');
    } finally {
      vi.useRealTimers();
    }
  });

  it('clears its deadline when a turn settles', async () => {
    vi.useFakeTimers();
    try {
      const result = await runAgentBrowserProviderTurnV1({
        apiKey: API_KEY,
        fetcher: (async () => finishResponse('openai')) as typeof fetch,
        provider: 'openai',
        request: turnRequest(),
        timeoutMs: 45_000,
      });
      expect(result.ok).toBe(true);
      // A 45-second timer per turn, uncleared, is 20 live timers in a default
      // run and a page that cannot be garbage collected.
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaves no abort listener on the caller signal once a turn settles', async () => {
    const controller = new AbortController();
    const { signal } = controller;
    const added: unknown[] = [];
    const removed: unknown[] = [];
    const realAdd = signal.addEventListener.bind(signal);
    const realRemove = signal.removeEventListener.bind(signal);
    vi.spyOn(signal, 'addEventListener').mockImplementation(((...args: Parameters<typeof realAdd>) => {
      added.push(args[1]);
      return realAdd(...args);
    }) as typeof realAdd);
    vi.spyOn(signal, 'removeEventListener').mockImplementation(((...args: Parameters<typeof realRemove>) => {
      removed.push(args[1]);
      return realRemove(...args);
    }) as typeof realRemove);

    // The workspace holds ONE controller for a whole run, so a turn that does
    // not clean up after itself leaves one listener per turn behind.
    for (let turn = 0; turn < 3; turn += 1) {
      await runAgentBrowserProviderTurnV1({
        apiKey: API_KEY,
        fetcher: (async () => finishResponse('openai')) as typeof fetch,
        provider: 'openai',
        request: turnRequest(),
        signal,
        timeoutMs: 45_000,
      });
    }
    expect(added).toHaveLength(3);
    expect(removed).toEqual(added);
  });

  it('cleans up its deadline when responder construction fails closed', async () => {
    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      const { signal } = controller;
      const added: unknown[] = [];
      const removed: unknown[] = [];
      const realAdd = signal.addEventListener.bind(signal);
      const realRemove = signal.removeEventListener.bind(signal);
      vi.spyOn(signal, 'addEventListener').mockImplementation(((...args: Parameters<typeof realAdd>) => {
        added.push(args[1]);
        return realAdd(...args);
      }) as typeof realAdd);
      vi.spyOn(signal, 'removeEventListener').mockImplementation(((...args: Parameters<typeof realRemove>) => {
        removed.push(args[1]);
        return realRemove(...args);
      }) as typeof realRemove);

      const result = await runAgentBrowserProviderTurnV1({
        apiKey: API_KEY,
        fetcher: vi.fn() as unknown as typeof fetch,
        provider: 'anthropic' as AgentBrowserProviderV1,
        request: turnRequest(),
        signal,
        timeoutMs: 45_000,
      });

      expect(failure(result)).toEqual({ code: 'provider-request-failed', providerRequestCount: 0 });
      expect(vi.getTimerCount()).toBe(0);
      expect(added).toHaveLength(1);
      expect(removed).toEqual(added);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not disturb a turn that answers inside its deadline', async () => {
    vi.useFakeTimers();
    try {
      const pending = runAgentBrowserProviderTurnV1({
        apiKey: API_KEY,
        fetcher: (async () => finishResponse('gemini')) as typeof fetch,
        provider: 'gemini',
        request: turnRequest(),
        timeoutMs: 45_000,
      });
      await vi.advanceTimersByTimeAsync(0);
      const result = await pending;
      expect(result.ok).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('disposes the Gemini replay vault on teardown', async () => {
    const request = wireRequest('gemini');
    const fetcher = vi.fn(async () => jsonResponse({
      candidates: [{
        content: {
          parts: [{
            functionCall: { args: {}, name: 'gimpshop_get_status' },
            thoughtSignature: 'c2lnbmF0dXJl',
          }],
        },
        finishReason: 'STOP',
      }],
    }));
    const handle = createAgentBrowserProviderResponderV1({
      apiKey: API_KEY,
      fetcher: fetcher as unknown as typeof fetch,
      provider: 'gemini',
    });

    const first = await handle.respond(request) as { output: Array<Record<string, unknown>> };
    handle.dispose();
    handle.dispose();

    // The vault is gone, so the continuation it held can no longer be replayed
    // — and the refusal happens before any further dispatch.
    await expect(handle.respond({ ...request, input: [...request.input, ...first.output] }))
      .rejects.toThrow('Gemini continuation metadata is unavailable.');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('tears its responder down when a turn settles, on both the success and failure paths', async () => {
    await runAgentBrowserProviderTurnV1({
      apiKey: API_KEY,
      fetcher: (async () => finishResponse('gemini')) as typeof fetch,
      provider: 'gemini',
      request: turnRequest(),
    });
    expect(geminiDisposals).toHaveLength(1);

    await runAgentBrowserProviderTurnV1({
      apiKey: API_KEY,
      fetcher: (async () => { throw new TypeError('Failed to fetch'); }) as typeof fetch,
      provider: 'gemini',
      request: turnRequest(),
    });
    expect(geminiDisposals).toHaveLength(2);
  });
});

const MODULE_DIRECTORY = dirname(fileURLToPath(import.meta.url));
const SOURCE_ROOT = resolve(MODULE_DIRECTORY, '../../..');
const NON_SOURCE_SPECIFIER = /\.(?:css|json|svg|png|wasm)$|\?/;

function importSpecifiers(source: string): readonly string[] {
  const found = new Set<string>();
  for (const match of source.matchAll(/\bfrom\s+'([^']+)'/g)) found.add(match[1]);
  for (const match of source.matchAll(/\bimport\s*\(\s*'([^']+)'\s*\)/g)) found.add(match[1]);
  for (const match of source.matchAll(/^\s*import\s+'([^']+)'/gm)) found.add(match[1]);
  return [...found];
}

function resolveSourceFile(specifier: string, importer: string): string | null {
  if (NON_SOURCE_SPECIFIER.test(specifier)) return null;
  const base = specifier.startsWith('@/')
    ? resolve(SOURCE_ROOT, specifier.slice(2))
    : specifier.startsWith('.') ? resolve(dirname(importer), specifier) : null;
  // A bare package specifier is not repo source, so the walk stops there.
  if (base === null) return null;
  for (const candidate of [base + '.ts', base + '.tsx', join(base, 'index.ts'), join(base, 'index.tsx')]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

function transitiveImportGraph(entry: string): readonly string[] {
  const visited = new Set<string>([entry]);
  const queue = [entry];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const specifier of importSpecifiers(readFileSync(current, 'utf8'))) {
      const resolved = resolveSourceFile(specifier, current);
      if (resolved === null || visited.has(resolved)) continue;
      visited.add(resolved);
      queue.push(resolved);
    }
  }
  return [...visited].map((file) => relative(SOURCE_ROOT, file).split('\\').join('/'));
}

describe('agent browser provider turn module graph', () => {
  /**
   * `providerResponderFactory.ts` is pinned Node-only because it reaches every
   * vendor. Importing it — directly or through anything this module pulls —
   * would put the Anthropic transport and an environment-record credential
   * surface into the browser bundle, which ADR 0046 forbids. Specifiers are
   * parsed rather than grepped, because `providerModelSelection.ts` names the
   * factory in a comment and a substring scan would call that an import.
   */
  it('never reaches the Node-only responder factory or the Anthropic transport', () => {
    const entry = resolve(MODULE_DIRECTORY, 'agentBrowserProviderTurn.ts');
    const direct = importSpecifiers(readFileSync(entry, 'utf8'));
    expect(direct.filter((specifier) => /providerResponderFactory|anthropic/i.test(specifier))).toEqual([]);

    const graph = transitiveImportGraph(entry);
    expect(graph.length).toBeGreaterThan(1);
    expect(graph.filter((file) => /providerResponderFactory\.ts$|anthropic/i.test(file))).toEqual([]);
  });
});
