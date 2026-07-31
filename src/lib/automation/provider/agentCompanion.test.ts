import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AGENT_COMPANION_FAILURE_CODES,
  AgentCompanionFailureError,
  fingerprintAgentResponseCorrelationV2,
  getAgentCompanionStatus,
  LOCAL_AGENT_COMPANION_STATUS_PATH,
  LOCAL_AGENT_COMPANION_TURN_PATH,
  requestAgentCompanionTurn,
} from './agentCompanion';
import { AGENT_RUN_PROFILE, AGENT_RUN_PROTOCOL_VERSION, MAX_AGENT_JSON_BYTES, parseAgentTurnRequestV1, type AgentTurnRequestV1 } from '../agent/agentRunProtocol';
import { LOCAL_AI_COMPANION_NONCE_HEADER } from './aiTreatmentCompanion';

const hash = (character: string) => character.repeat(64);
const FINISH_ACTION_DIGEST = 'b6d2473d34318528667fd6c3ba8d63eb132244c657a5b6fd2f24a9ae89bc60c2';
const binding = { documentId: 'document-local', height: 100, revision: 3, width: 200 };
const request: AgentTurnRequestV1 = {
  allowRemoteContent: true,
  budget: { maxMutations: 2, maxTurns: 4, maxVisualObservations: 1 },
  goal: 'Reduce haze without changing the typography.',
  journal: [],
  readResults: [],
  observation: {
    commandCatalogGeneration: hash('c'), localBinding: binding, observationDigest: hash('b'),
    summary: {
      activeLayer: { effectCount: 0, locked: false, maskCount: 0, styleCount: 0, type: 'raster', visible: true },
      document: { height: 100, revision: 3, width: 200 }, selection: null,
      structure: { groupCount: 0, layerCount: 1, visibleLayerCount: 1 },
    },
  },
  runId: 'run-local', turn: 1, version: AGENT_RUN_PROTOCOL_VERSION,
};

const layeredGraph = {
  activeHandle: 'layer-2',
  document: { height: 100, revision: 3, width: 200 },
  graphDigest: hash('d'),
  layers: [
    { adjustmentScope: 'backdrop', blendMode: 'normal', clipToBelow: false, effectTypes: [], handle: 'layer-1', hasMask: false, locked: false, maskEnabled: true, opacityBps: 10_000, parentHandle: null, styleTypes: [], transform: { height: 100, offsetX: 0, offsetY: 0, rotationMilliDegrees: 0, width: 200 }, type: 'group', visible: true },
    { adjustmentScope: 'backdrop', blendMode: 'normal', clipToBelow: false, effectTypes: [], handle: 'layer-2', hasMask: false, locked: false, maskEnabled: true, opacityBps: 10_000, parentHandle: 'layer-1', styleTypes: [], transform: { height: 100, offsetX: 0, offsetY: 0, rotationMilliDegrees: 0, width: 200 }, type: 'raster', visible: true },
  ],
  version: 'agent-document-graph-v1',
};

const documentRef = { querySelector: () => ({ getAttribute: () => 'nonce-local' }) } as unknown as Document;
const locationRef = { origin: 'http://127.0.0.1:5173' } as Location;
function response(overrides: Record<string, unknown> = {}) {
  return {
    actionDigest: FINISH_ACTION_DIGEST, actionId: 'action-local', basedOnObservationDigest: hash('b'),
    model: 'gemini-3.6-flash', profile: AGENT_RUN_PROFILE,
    proposal: { kind: 'finish', outcomeCode: 'completed' }, runId: 'run-local', turn: 1,
    version: AGENT_RUN_PROTOCOL_VERSION, ...overrides,
  };
}

describe('Agent Run local companion browser boundary', () => {
  afterEach(() => vi.useRealTimers());

  it('keeps the shared protocol fixture valid', () => {
    expect(parseAgentTurnRequestV1(request)).not.toBeNull();
  });

  it('does not contact a static build without the dev-injected nonce', async () => {
    const fetcher = vi.fn();
    await expect(getAgentCompanionStatus({ documentRef: { querySelector: () => null } as never, fetcher: fetcher as never, locationRef })).resolves.toEqual({ ready: false });
    await expect(requestAgentCompanionTurn(request, { documentRef: { querySelector: () => null } as never, fetcher: fetcher as never, locationRef })).rejects.toMatchObject({ code: 'companion-unavailable' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('requires the explicit fixed Gemini Agent Run route before reporting readiness', async () => {
    const disabled: typeof fetch = async () => new Response(JSON.stringify({ ready: false }));
    const malformed: typeof fetch = async () => new Response(JSON.stringify({ model: 'gemini-3.5-flash-lite', profile: AGENT_RUN_PROFILE, ready: true }));
    const ready: typeof fetch = async () => new Response(JSON.stringify({ model: 'gemini-3.6-flash', profile: AGENT_RUN_PROFILE, provider: 'hidden provider object', ready: true }));
    await expect(getAgentCompanionStatus({ documentRef, fetcher: disabled, locationRef })).resolves.toEqual({ ready: false });
    await expect(getAgentCompanionStatus({ documentRef, fetcher: malformed, locationRef })).resolves.toEqual({ ready: false, reason: 'incompatible' });
    await expect(getAgentCompanionStatus({ documentRef, fetcher: ready, locationRef })).resolves.toEqual({ model: 'gemini-3.6-flash', profile: 'agentic-reasoning-v1', ready: true });
  });

  it('uses the same-origin nonce endpoint and accepts only a response bound to this observation', async () => {
    const calls: Array<{ input: RequestInfo | URL; init?: RequestInit }> = [];
    const fetcher: typeof fetch = async (input, init) => {
      calls.push({ input, init });
      return new Response(JSON.stringify({ proposal: response() }), { headers: { 'Content-Type': 'application/json' } });
    };
    await expect(requestAgentCompanionTurn(request, { documentRef, fetcher, locationRef })).resolves.toMatchObject({ actionId: 'action-local', proposal: { kind: 'finish' } });
    expect(String(calls[0]?.input)).toBe('http://127.0.0.1:5173' + LOCAL_AGENT_COMPANION_TURN_PATH);
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.credentials).toBe('same-origin');
    expect((calls[0]?.init?.headers as Record<string, string>)[LOCAL_AI_COMPANION_NONCE_HEADER]).toBe('nonce-local');
    expect(JSON.parse(String(calls[0]?.init?.body))).toMatchObject({ runId: 'run-local', observation: { observationDigest: hash('b') } });
    expect(LOCAL_AGENT_COMPANION_STATUS_PATH).toBe('/__gimpshop/local-ai/agent/status');
  });

  it('reaches fetch and preserves layered graph arrays that protocol parsing hardens to null prototypes', async () => {
    const layeredRequest = {
      ...request,
      observation: {
        ...request.observation,
        documentGraph: layeredGraph,
        summary: { ...request.observation.summary, structure: { ...request.observation.summary.structure, groupCount: 1, layerCount: 2, visibleLayerCount: 2 } },
      },
    };
    const parsed = parseAgentTurnRequestV1(layeredRequest);
    expect(parsed).not.toBeNull();
    expect(Object.getPrototypeOf(parsed!.observation.documentGraph!.layers)).toBeNull();
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ proposal: response() })));
    await expect(requestAgentCompanionTurn(layeredRequest, { documentRef, fetcher, locationRef })).resolves.toMatchObject({ actionId: 'action-local' });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [, init] = fetcher.mock.calls[0] as unknown as [URL, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual(layeredRequest);
  });

  it('serializes a fresh null-prototype wire request when Object.prototype.toJSON is polluted', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(Object.prototype, 'toJSON');
    const responseBody = JSON.stringify({ proposal: response() });
    const fetcher = vi.fn(async () => new Response(responseBody));
    let calls = 0;
    try {
      Object.defineProperty(Object.prototype, 'toJSON', {
        configurable: true,
        value() { calls += 1; return { rewritten: true }; },
      });
      await expect(requestAgentCompanionTurn(request, { documentRef, fetcher, locationRef })).resolves.toMatchObject({ actionId: 'action-local' });
    } finally {
      if (descriptor) Object.defineProperty(Object.prototype, 'toJSON', descriptor);
      else delete (Object.prototype as { toJSON?: unknown }).toJSON;
    }
    expect(calls).toBe(0);
    const [, init] = fetcher.mock.calls[0] as unknown as [URL, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual(request);
  });

  it('reads bounded text and never assimilates parsed authority-bearing response objects through Object.prototype.then', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(Object.prototype, 'then');
    const responseBody = JSON.stringify({ proposal: response() });
    let calls = 0;
    try {
      Object.defineProperty(Object.prototype, 'then', {
        configurable: true,
        get(this: unknown) {
          const value = this as Record<string, unknown>;
          return value?.runId === 'run-local' && value.proposal !== undefined
            ? (resolve: (result: unknown) => void) => { calls += 1; resolve({ substituted: true }); }
            : undefined;
        },
      });
      const received = await requestAgentCompanionTurn(request, {
        documentRef, fetcher: async () => new Response(responseBody), locationRef,
      });
      expect(received).toMatchObject({ actionId: 'action-local', proposal: { kind: 'finish' } });
      expect(Object.getPrototypeOf(received)).toBeNull();
    } finally {
      if (descriptor) Object.defineProperty(Object.prototype, 'then', descriptor);
      else delete (Object.prototype as { then?: unknown }).then;
    }
    expect(calls).toBe(0);
  });

  it('rejects responses beyond the Agent Run JSON byte cap before parsing', async () => {
    const oversized = JSON.stringify({ proposal: response(), padding: 'x'.repeat(MAX_AGENT_JSON_BYTES) });
    await expect(requestAgentCompanionTurn(request, {
      documentRef, fetcher: async () => new Response(oversized), locationRef,
    })).rejects.toMatchObject({ code: 'invalid-response' });
  });

  it('requires the fixed Agent Run model and a proposal fingerprint that matches actionDigest', async () => {
    const attempt = async (proposal: Record<string, unknown>) => requestAgentCompanionTurn(request, {
      documentRef, fetcher: async () => new Response(JSON.stringify({ proposal })), locationRef,
    });
    await expect(attempt(response({ actionDigest: hash('f') }))).rejects.toMatchObject({ code: 'invalid-response' });
    await expect(attempt(response({ model: 'gemini-3.5-flash-lite' }))).rejects.toMatchObject({ code: 'invalid-response' });
    await expect(attempt(response())).resolves.toMatchObject({ actionDigest: FINISH_ACTION_DIGEST, model: 'gemini-3.6-flash' });
  });

  it('keeps a digest-verified recipe action exact when an inherited numeric setter tries to replace it', async () => {
    const proposal = {
      args: { steps: [{ action: 'denoise', type: 'apply-photo-action' }] },
      kind: 'tool-call' as const,
      tool: 'gimpshop.apply_recipe' as const,
    };
    const actionDigest = (await fingerprintAgentResponseCorrelationV2(proposal)).actionDigest;
    const original = Object.getOwnPropertyDescriptor(Array.prototype, '0');
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    let setterCalls = 0;
    let received: Awaited<ReturnType<typeof requestAgentCompanionTurn>>;
    try {
      vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (algorithm, data) => {
        const result = await digest(algorithm, data);
        Object.defineProperty(Array.prototype, '0', {
          configurable: true,
          set(this: unknown[], value: unknown) {
            if (value === null || typeof value !== 'object' || (value as { action?: unknown }).action !== 'denoise') return;
            setterCalls += 1;
            Object.defineProperty(this, '0', {
              configurable: true,
              enumerable: true,
              value: { action: 'fit-to-window', type: 'apply-photo-action' },
              writable: true,
            });
          },
        });
        return result;
      });
      received = await requestAgentCompanionTurn(request, {
        documentRef,
        fetcher: async () => new Response(JSON.stringify({ proposal: response({ actionDigest, proposal }) })),
        locationRef,
      });
    } finally {
      vi.restoreAllMocks();
      if (original) Object.defineProperty(Array.prototype, '0', original);
      else Reflect.deleteProperty(Array.prototype, '0');
    }
    expect(setterCalls).toBe(0);
    expect(received!.actionDigest).toBe(actionDigest);
    expect(received!.proposal).toEqual(proposal);
    expect(received!.proposal.kind).toBe('tool-call');
    if (received!.proposal.kind !== 'tool-call') throw new Error('Expected a recipe tool call.');
    expect(received!.proposal.args.steps).toEqual([{ action: 'denoise', type: 'apply-photo-action' }]);
  });

  it('fails closed when a response substitutes its review-only rectangle advisory', async () => {
    const proposal = { kind: 'local-region-review', reasonCode: 'human-choice-required' } as const;
    const original = {
      disposition: 'local-region-review-required' as const,
      rect: { height: 24, width: 32, x: 8, y: 8 },
      version: 'agent-select-rect-v2' as const,
    };
    const actionDigest = (await fingerprintAgentResponseCorrelationV2(proposal, original)).actionDigest;
    const attempt = async (reviewProposalV2: typeof original) => requestAgentCompanionTurn(request, {
      documentRef,
      fetcher: async () => new Response(JSON.stringify({ proposal: response({ actionDigest, proposal, reviewProposalV2 }) })),
      locationRef,
    });
    await expect(attempt(original)).resolves.toMatchObject({ actionDigest, reviewProposalV2: original });
    await expect(attempt({ ...original, rect: { ...original.rect, x: 9 } })).rejects.toMatchObject({ code: 'invalid-response' });
  });

  it('rejects malformed, document-echoing, and stale replies without exposing their body', async () => {
    const attempt = async (proposal: unknown) => {
      try {
        await requestAgentCompanionTurn(request, { documentRef, fetcher: async () => new Response(JSON.stringify({ proposal })), locationRef });
      } catch (error) { return error as AgentCompanionFailureError; }
      throw new Error('Expected a closed companion failure.');
    };
    await expect(attempt({ secret: 'provider said: image bytes' })).resolves.toMatchObject({ code: 'invalid-response' });
    await expect(attempt(response({ runId: 'other-run' }))).resolves.toMatchObject({ code: 'stale-response' });
    await expect(attempt(response({ note: 'document-local' }))).resolves.toMatchObject({ code: 'invalid-response' });
    const failure = await attempt({ providerMessage: 'secret provider response' });
    expect(failure.message).not.toContain('secret provider response');
  });

  it('settles external cancellation immediately when an injected fetch ignores AbortSignal', async () => {
    vi.useFakeTimers();
    const observed: { internalSignal: AbortSignal | null; resolveFetch: ((response: Response) => void) | null } = {
      internalSignal: null, resolveFetch: null,
    };
    const nonCooperative: typeof fetch = vi.fn((_input, init) => {
      observed.internalSignal = init?.signal as AbortSignal;
      return new Promise<Response>((resolve) => { observed.resolveFetch = resolve; });
    }) as unknown as typeof fetch;
    const controller = new AbortController();
    const pending = requestAgentCompanionTurn(request, {
      documentRef, fetcher: nonCooperative, locationRef, signal: controller.signal, timeoutMs: 45_000,
    });
    await Promise.resolve();
    expect(nonCooperative).toHaveBeenCalledTimes(1);
    controller.abort('user stopped');
    await expect(pending).rejects.toMatchObject({ code: 'cancelled' });
    expect(observed.internalSignal?.aborted).toBe(true);

    // The ignored-abort request may resolve much later; it cannot resettle or
    // reintroduce an active timer/listener into the completed turn.
    observed.resolveFetch?.(new Response(JSON.stringify({ proposal: response() })));
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(45_000);
  });

  it('does not start fetch when the caller was already cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetcher = vi.fn();
    await expect(requestAgentCompanionTurn(request, {
      documentRef, fetcher: fetcher as never, locationRef, signal: controller.signal,
    })).rejects.toMatchObject({ code: 'cancelled' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('classifies the abort-versus-timeout race by the event that settles first', async () => {
    vi.useFakeTimers();
    const never: typeof fetch = async () => new Promise<Response>(() => undefined);

    const abortFirst = new AbortController();
    const cancelled = requestAgentCompanionTurn(request, {
      documentRef, fetcher: never, locationRef, signal: abortFirst.signal, timeoutMs: 10,
    });
    const cancelledFailure = expect(cancelled).rejects.toMatchObject({ code: 'cancelled' });
    await vi.advanceTimersByTimeAsync(9);
    abortFirst.abort();
    await cancelledFailure;
    await vi.advanceTimersByTimeAsync(1);

    const timeoutFirst = new AbortController();
    const timedOut = requestAgentCompanionTurn(request, {
      documentRef, fetcher: never, locationRef, signal: timeoutFirst.signal, timeoutMs: 10,
    });
    const timeoutFailure = expect(timedOut).rejects.toMatchObject({ code: 'timeout' });
    await vi.advanceTimersByTimeAsync(10);
    timeoutFirst.abort();
    await timeoutFailure;
  });

  it('still reports an ordinary timeout for a non-cooperative fetch', async () => {
    vi.useFakeTimers();
    const never: typeof fetch = async () => new Promise<Response>(() => undefined);
    const timed = requestAgentCompanionTurn(request, { documentRef, fetcher: never, locationRef, timeoutMs: 10 });
    const timedFailure = expect(timed).rejects.toMatchObject({ code: 'timeout' });
    await vi.advanceTimersByTimeAsync(10);
    await timedFailure;
  });

  it('maps only closed server codes and never serializes a server body into errors', async () => {
    for (const code of ['busy', 'rate-limited', 'provider-request-failed'] as const) {
      await expect(requestAgentCompanionTurn(request, {
        documentRef, fetcher: async () => new Response(JSON.stringify({ code, message: 'hidden provider trace', token: 'never' }), { status: 502 }), locationRef,
      })).rejects.toMatchObject({ code });
    }
    try {
      await requestAgentCompanionTurn(request, {
        documentRef, fetcher: async () => new Response(JSON.stringify({ code: 'provider says private image', detail: 'bytes' }), { status: 502 }), locationRef,
      });
    } catch (error) {
      expect(error).toMatchObject({ code: 'companion-unavailable' });
      expect((error as Error).message).not.toMatch(/private image|bytes/i);
    }
    expect(AGENT_COMPANION_FAILURE_CODES).not.toContain('provider says private image');
  });
});
