import { afterEach, describe, expect, it, vi } from 'vitest';

import { installPrototypePoison } from '@/test/prototypePoison';

import {
  AGENT_COMPANION_FAILURE_CODES,
  AgentCompanionFailureError,
  fingerprintAgentResponseCorrelationV2,
  getAgentCompanionStatus,
  isAgentCompanionFailureCode,
  isAgentCompanionFailureError,
  LOCAL_AGENT_COMPANION_STATUS_PATH,
  LOCAL_AGENT_COMPANION_TURN_PATH,
  LOCAL_AGENT_PLAN_ARMED_HEADER,
  requestAutopilotAgentCompanionTurn,
  requestAgentCompanionTurn,
  type AgentCompanionStreamEvent,
} from './agentCompanion';
import { AGENT_RUN_PROFILE, AGENT_RUN_PROTOCOL_VERSION, MAX_AGENT_JSON_BYTES, parseAgentTurnRequestV1, type AgentTurnRequestV1 } from '@/lib/automation/agent/agentRunProtocol';
import { LOCAL_AI_COMPANION_NONCE_HEADER } from './aiTreatmentCompanion';
import { AGENT_TURN_MAX_REQUEST_WIRE_BYTES_V1 } from '@/lib/automation/core/agentTurnWireBudget';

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

  it('recognizes only closed failures, including inert null-prototype error records', () => {
    const nullPrototypeFailure = Object.create(null) as { code: unknown };
    nullPrototypeFailure.code = 'timeout';
    const accessorFailure = Object.create(null) as { code?: unknown };
    Object.defineProperty(accessorFailure, 'code', { enumerable: true, get: () => 'timeout' });
    expect(isAgentCompanionFailureCode('timeout')).toBe(true);
    expect(isAgentCompanionFailureCode('provider trace')).toBe(false);
    expect(isAgentCompanionFailureCode(1)).toBe(false);
    expect(isAgentCompanionFailureError(new AgentCompanionFailureError('busy'))).toBe(true);
    expect(isAgentCompanionFailureError(nullPrototypeFailure)).toBe(true);
    expect(isAgentCompanionFailureError(accessorFailure)).toBe(false);
    expect(isAgentCompanionFailureError(['timeout'])).toBe(false);
    expect(isAgentCompanionFailureError(Object.create({ code: 'timeout' }))).toBe(false);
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

  it('fails readiness closed for malformed, non-OK, oversized, unavailable, and timed-out status replies', async () => {
    const oversizedHeader: typeof fetch = async () => new Response('{"ready":true}', {
      headers: { 'content-length': String(MAX_AGENT_JSON_BYTES + 1) },
    });
    const malformed: typeof fetch = async () => new Response('{not-json');
    const nonOk: typeof fetch = async () => new Response(JSON.stringify({ ready: true, model: 'gemini-3.6-flash', profile: AGENT_RUN_PROFILE }), { status: 503 });
    const unavailable: typeof fetch = (() => { throw new Error('no local server'); }) as unknown as typeof fetch;
    await expect(getAgentCompanionStatus({ documentRef, fetcher: oversizedHeader, locationRef })).resolves.toEqual({ ready: false });
    await expect(getAgentCompanionStatus({ documentRef, fetcher: malformed, locationRef })).resolves.toEqual({ ready: false });
    await expect(getAgentCompanionStatus({ documentRef, fetcher: nonOk, locationRef })).resolves.toEqual({ ready: false });
    await expect(getAgentCompanionStatus({ documentRef, fetcher: unavailable, locationRef })).resolves.toEqual({ ready: false });

    vi.useFakeTimers();
    const never: typeof fetch = async () => new Promise<Response>(() => undefined);
    const timed = getAgentCompanionStatus({ documentRef, fetcher: never, locationRef, timeoutMs: 1 });
    await vi.advanceTimersByTimeAsync(1);
    await expect(timed).resolves.toEqual({ ready: false });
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

  it('uses JSON and requires the local responder count for an Autopilot turn', async () => {
    const autopilotRequest = { ...request, interactionMode: 'autopilot' as const };
    const { actionDigest } = await fingerprintAgentResponseCorrelationV2(
      { kind: 'finish', outcomeCode: 'completed' },
      undefined,
      undefined,
      'autopilot',
    );
    const fetcher = vi.fn(async () => new Response(JSON.stringify({
      proposal: response({ actionDigest }),
      providerRequestCount: 1,
    }), { headers: { 'Content-Type': 'application/json' } }));
    await expect(requestAutopilotAgentCompanionTurn(autopilotRequest, { documentRef, fetcher: fetcher as unknown as typeof fetch, locationRef }))
      .resolves.toMatchObject({ providerRequestCount: 1, proposal: { actionId: 'action-local' } });
    const [, init] = fetcher.mock.calls[0] as unknown as [RequestInfo | URL, RequestInit];
    expect((init.headers as Record<string, string>).Accept).toBe('application/json');
  });

  it('does not invent a local Autopilot count when the response omits it', async () => {
    const autopilotRequest = { ...request, interactionMode: 'autopilot' as const };
    const { actionDigest } = await fingerprintAgentResponseCorrelationV2(
      { kind: 'finish', outcomeCode: 'completed' }, undefined, undefined, 'autopilot',
    );
    await expect(requestAutopilotAgentCompanionTurn(autopilotRequest, {
      documentRef,
      fetcher: (async () => new Response(JSON.stringify({ proposal: response({ actionDigest }) }), { headers: { 'Content-Type': 'application/json' } })) as typeof fetch,
      locationRef,
    })).rejects.toMatchObject({ code: 'invalid-response', providerRequestCount: undefined });
  });

  it('does not report an impossible successful local Autopilot zero count', async () => {
    const autopilotRequest = { ...request, interactionMode: 'autopilot' as const };
    const { actionDigest } = await fingerprintAgentResponseCorrelationV2(
      { kind: 'finish', outcomeCode: 'completed' }, undefined, undefined, 'autopilot',
    );
    await expect(requestAutopilotAgentCompanionTurn(autopilotRequest, {
      documentRef,
      fetcher: (async () => new Response(JSON.stringify({
        proposal: response({ actionDigest }), providerRequestCount: 0,
      }), { headers: { 'Content-Type': 'application/json' } })) as typeof fetch,
      locationRef,
    })).rejects.toMatchObject({ code: 'invalid-response', providerRequestCount: undefined });
  });

  it('uses the existing bounded local response reader for counted Autopilot replies', async () => {
    const autopilotRequest = { ...request, interactionMode: 'autopilot' as const };
    await expect(requestAutopilotAgentCompanionTurn(autopilotRequest, {
      documentRef,
      fetcher: (async () => new Response('{"proposal":null}', {
        headers: { 'content-length': String(MAX_AGENT_JSON_BYTES + 1) },
      })) as typeof fetch,
      locationRef,
    })).rejects.toMatchObject({ code: 'invalid-response', providerRequestCount: undefined });
  });

  it('settles a non-cooperative counted Autopilot fetch through the turn timeout', async () => {
    vi.useFakeTimers();
    const autopilotRequest = { ...request, interactionMode: 'autopilot' as const };
    const never: typeof fetch = async () => new Promise<Response>(() => undefined);
    const pending = requestAutopilotAgentCompanionTurn(autopilotRequest, {
      documentRef, fetcher: never, locationRef, timeoutMs: 10,
    });
    const timeout = expect(pending).rejects.toMatchObject({ code: 'timeout', providerRequestCount: undefined });
    await vi.advanceTimersByTimeAsync(10);
    await timeout;
  });

  it('keeps the high-entropy multipart verify turn below the exact loopback body ceiling before fetch', async () => {
    const dataUrl = (chars: number) => `data:image/png;base64,iVBORw0KGgo${'A'.repeat(chars - 11)}`;
    const preview = (chars: number) => ({ byteLength: chars * 3 / 4, dataUrl: dataUrl(chars), height: 1024, sha256: hash('c'), width: 1024 });
    const multipart = {
      ...request,
      observation: {
        ...request.observation,
        preview: preview(1_398_100),
        previewManifest: {
          document: { height: 100, width: 200 },
          parts: [{ height: 1024, role: 'before' as const, width: 1024 }, { height: 1024, role: 'after' as const, width: 1024 }],
        },
      },
      previewParts: [{ ...preview(650_000), role: 'before' as const }],
    };
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(new TextEncoder().encode(String(init?.body)).byteLength).toBeLessThanOrEqual(AGENT_TURN_MAX_REQUEST_WIRE_BYTES_V1);
      return new Response(JSON.stringify({ proposal: response() }), { headers: { 'Content-Type': 'application/json' } });
    });
    await expect(requestAgentCompanionTurn(multipart, { documentRef, fetcher: fetcher as unknown as typeof fetch, locationRef })).resolves.toMatchObject({ actionId: 'action-local' });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  // ADR 0013. The arming gesture rides one local header and nothing else: the
  // POST body is identical either way, and an un-armed turn does not carry the
  // header at all.
  it('carries the Plan Mode arming gesture as a header only, and only when armed', async () => {
    const calls: Array<{ init?: RequestInit }> = [];
    const fetcher: typeof fetch = async (_input, init) => {
      calls.push({ init });
      return new Response(JSON.stringify({ proposal: response() }), { headers: { 'Content-Type': 'application/json' } });
    };
    const headersOf = (index: number) => calls[index]?.init?.headers as Record<string, string>;
    for (const planArmed of [undefined, false, true] as const) {
      await requestAgentCompanionTurn(request, { documentRef, fetcher, locationRef, planArmed });
    }
    expect(LOCAL_AGENT_PLAN_ARMED_HEADER).toBe('x-gimpshop-agent-plan-armed');
    expect(headersOf(0)).not.toHaveProperty(LOCAL_AGENT_PLAN_ARMED_HEADER);
    expect(headersOf(1)).not.toHaveProperty(LOCAL_AGENT_PLAN_ARMED_HEADER);
    expect(headersOf(2)[LOCAL_AGENT_PLAN_ARMED_HEADER]).toBe('1');
    // An un-armed request is byte-identical to the pre-Plan-Mode request, and
    // arming changes the header set only — never one byte of the body.
    expect(headersOf(1)).toEqual(headersOf(0));
    expect(String(calls[2]?.init?.body)).toBe(String(calls[0]?.init?.body));
    expect(String(calls[2]?.init?.body)).not.toContain('plan');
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
    const responseBody = JSON.stringify({ proposal: response() });
    const fetcher = vi.fn(async () => new Response(responseBody));
    const poison = installPrototypePoison();
    try {
      await expect(requestAgentCompanionTurn(request, { documentRef, fetcher, locationRef })).resolves.toMatchObject({ actionId: 'action-local' });
      expect(poison.productToJsonCalls()).toHaveLength(0);
    } finally {
      poison.restore();
    }
    const [, init] = fetcher.mock.calls[0] as unknown as [URL, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual(request);
  });

  it('reads bounded text and never assimilates parsed authority-bearing response objects through Object.prototype.then', async () => {
    const responseBody = JSON.stringify({ proposal: response() });
    const poison = installPrototypePoison();
    try {
      const received = await requestAgentCompanionTurn(request, {
        documentRef, fetcher: async () => new Response(responseBody), locationRef,
      });
      expect(received).toMatchObject({ actionId: 'action-local', proposal: { kind: 'finish' } });
      expect(Object.getPrototypeOf(received)).toBeNull();
      const productAuthorityReads = poison.productThenReads().filter(({ receiver }) => {
        const value = receiver as Record<string, unknown>;
        return value?.runId === 'run-local' && value.proposal !== undefined;
      });
      expect(productAuthorityReads).toHaveLength(0);
    } finally {
      poison.restore();
    }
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
    // A narration-free proposal stays on the established byte-identical V1 digest.
    const received = await attempt(response());
    expect(received).toMatchObject({ actionDigest: FINISH_ACTION_DIGEST, model: 'gemini-3.6-flash' });
    expect('intent' in received).toBe(false);
    expect('expectation' in received).toBe(false);
  });

  it('accepts canonical ADR 0009 narration only when the narration-domain digest binds it', async () => {
    const proposal = { kind: 'finish', outcomeCode: 'completed' } as const;
    const narration = { expectation: '{"revisionDelta":0}', intent: 'Finish: the requested edit is verified' };
    const actionDigest = (await fingerprintAgentResponseCorrelationV2(proposal, undefined, narration)).actionDigest;
    const attempt = async (overrides: Record<string, unknown>) => requestAgentCompanionTurn(request, {
      documentRef, fetcher: async () => new Response(JSON.stringify({ proposal: response(overrides) })), locationRef,
    });
    await expect(attempt({ actionDigest, expectation: narration.expectation, intent: narration.intent }))
      .resolves.toMatchObject({ actionDigest, expectation: narration.expectation, intent: narration.intent });
    // The same narration atop the narration-free V1 digest is a substitution.
    await expect(attempt({ expectation: narration.expectation, intent: narration.intent })).rejects.toMatchObject({ code: 'invalid-response' });
    await expect(attempt({ actionDigest, intent: narration.intent })).rejects.toMatchObject({ code: 'invalid-response' });
  });

  it('rejects oversized, dirty, and non-canonical narration fail-closed at the browser boundary', async () => {
    const attempt = async (overrides: Record<string, unknown>) => requestAgentCompanionTurn(request, {
      documentRef, fetcher: async () => new Response(JSON.stringify({ proposal: response(overrides) })), locationRef,
    });
    await expect(attempt({ intent: 'a'.repeat(281) })).rejects.toMatchObject({ code: 'invalid-response' });
    await expect(attempt({ intent: 'Adjust\u202e the layer' })).rejects.toMatchObject({ code: 'invalid-response' });
    await expect(attempt({ intent: ' padded, so not canonical ' })).rejects.toMatchObject({ code: 'invalid-response' });
    await expect(attempt({ intent: '\u200b\u200b' })).rejects.toMatchObject({ code: 'invalid-response' });
    await expect(attempt({ expectation: 'not json' })).rejects.toMatchObject({ code: 'invalid-response' });
    await expect(attempt({ expectation: '"' + 'a'.repeat(1023) + '"' })).rejects.toMatchObject({ code: 'invalid-response' });
  });

  it('serializes consented operator feedback for the companion turn round-trip', async () => {
    const feedbackRequest = { ...request, operatorFeedback: { consentAcknowledged: true, text: 'Prefer the milder of the two corrections.' } };
    expect(parseAgentTurnRequestV1(feedbackRequest)).not.toBeNull();
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ proposal: response() })));
    await expect(requestAgentCompanionTurn(feedbackRequest, { documentRef, fetcher, locationRef })).resolves.toMatchObject({ actionId: 'action-local', proposal: { kind: 'finish' } });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [, init] = fetcher.mock.calls[0] as unknown as [URL, RequestInit];
    expect(JSON.parse(String(init.body)).operatorFeedback).toEqual({ consentAcknowledged: true, text: 'Prefer the milder of the two corrections.' });
  });

  it('carries the parsed inert Autopilot teaching field without a second transport gesture', async () => {
    const autopilotRequest = { ...request, interactionMode: 'autopilot' as const };
    const actionDigest = (await fingerprintAgentResponseCorrelationV2(
      { kind: 'finish', outcomeCode: 'completed' }, undefined, undefined, 'autopilot',
    )).actionDigest;
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ proposal: response({ actionDigest }) })));
    await expect(requestAgentCompanionTurn(autopilotRequest, { documentRef, fetcher, locationRef })).resolves.toMatchObject({ actionId: 'action-local' });
    const [, init] = fetcher.mock.calls[0] as unknown as [URL, RequestInit];
    expect(JSON.parse(String(init.body)).interactionMode).toBe('autopilot');
    expect((init.headers as Record<string, string>)[LOCAL_AGENT_PLAN_ARMED_HEADER]).toBeUndefined();
  });

  it('rejects operator feedback without acknowledged consent locally before any dispatch', async () => {
    const fetcher = vi.fn();
    for (const operatorFeedback of [
      { consentAcknowledged: false, text: 'steer without consent' },
      { text: 'steer without consent' },
      { consentAcknowledged: true, text: '' },
      { consentAcknowledged: true, text: 'x'.repeat(501) },
    ]) {
      await expect(requestAgentCompanionTurn({ ...request, operatorFeedback }, { documentRef, fetcher: fetcher as never, locationRef })).rejects.toMatchObject({ code: 'invalid-request' });
    }
    expect(fetcher).not.toHaveBeenCalled();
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
    const { steps } = received!.proposal.args;
    expect(Array.isArray(steps)).toBe(true);
    if (!Array.isArray(steps)) throw new Error('Expected recipe steps to be an array.');
    expect(Object.getPrototypeOf(steps)).toBeNull();
    expect(steps[0]).toEqual({ action: 'denoise', type: 'apply-photo-action' });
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

  it('rejects every non-proposal envelope and strict terminal/proposal variant before it can reach the UI', async () => {
    const exact = response();
    const invalidEnvelopes: unknown[] = [
      null,
      [],
      {},
      { proposal: null },
      { proposal: [] },
      { proposal: { ...exact, proposal: { kind: 'finish', outcomeCode: 'not-a-real-outcome' } } },
      { proposal: { ...exact, proposal: { kind: 'finish', outcomeCode: 'completed' }, unexpected: true } },
      { proposal: { ...exact, proposal: { kind: 'tool-call', tool: 'gimpshop.not-real', args: {} } } },
      { proposal: { ...exact, proposal: { kind: 'local-region-review', reasonCode: 'human-choice-required' }, reviewProposalV2: { disposition: 'local-region-review-required', rect: { x: 0, y: 0, width: 0, height: 1 }, version: 'agent-select-rect-v2' } } },
    ];
    for (const envelope of invalidEnvelopes) {
      await expect(requestAgentCompanionTurn(request, {
        documentRef, fetcher: async () => new Response(JSON.stringify(envelope)), locationRef,
      })).rejects.toMatchObject({ code: 'invalid-response' });
    }
  });

  it('rejects malformed caller requests without reading accessors or starting provider work', async () => {
    const fetcher = vi.fn();
    const accessorRequest = Object.create(null) as Record<string, unknown>;
    Object.defineProperty(accessorRequest, 'goal', {
      enumerable: true,
      get() { throw new Error('must not execute accessor'); },
    });
    const throwingProxy = new Proxy({}, { getPrototypeOf() { throw new Error('must not inspect proxy'); } });
    for (const invalid of [null, [], { ...request, allowRemoteContent: false }, accessorRequest, throwingProxy]) {
      await expect(requestAgentCompanionTurn(invalid, { documentRef, fetcher: fetcher as never, locationRef })).rejects.toMatchObject({ code: 'invalid-request' });
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('maps malformed JSON and hostile body readers to a closed invalid response', async () => {
    const hostileBody = {
      getReader() { throw new Error('body reader failed'); },
    } as unknown as ReadableStream<Uint8Array>;
    const malformed: typeof fetch = async () => new Response('{');
    const hostile: typeof fetch = async () => ({ body: hostileBody, headers: new Headers(), ok: true } as Response);
    await expect(requestAgentCompanionTurn(request, { documentRef, fetcher: malformed, locationRef })).rejects.toMatchObject({ code: 'invalid-response' });
    await expect(requestAgentCompanionTurn(request, { documentRef, fetcher: hostile, locationRef })).rejects.toMatchObject({ code: 'invalid-response' });
  });

  it('maps synchronous and rejected local fetch failures to companion-unavailable', async () => {
    const synchronous: typeof fetch = (() => { throw new Error('socket setup failed'); }) as unknown as typeof fetch;
    const rejected: typeof fetch = async () => Promise.reject(new Error('network reset'));
    await expect(requestAgentCompanionTurn(request, { documentRef, fetcher: synchronous, locationRef })).rejects.toMatchObject({ code: 'companion-unavailable' });
    await expect(requestAgentCompanionTurn(request, { documentRef, fetcher: rejected, locationRef })).rejects.toMatchObject({ code: 'companion-unavailable' });
  });

  it('closes the cancellation window between the initial signal check and fetch startup', async () => {
    let checks = 0;
    const raceSignal = {
      // The first guard observes a live signal; the second guard runs after
      // listener installation and sees a cancellation that happened in-between.
      get aborted() { checks += 1; return checks >= 3; },
      addEventListener: vi.fn(),
      reason: 'cancelled while subscribing',
      removeEventListener: vi.fn(),
    } as unknown as AbortSignal;
    const fetcher = vi.fn();
    await expect(requestAgentCompanionTurn(request, { documentRef, fetcher: fetcher as never, locationRef, signal: raceSignal })).rejects.toMatchObject({ code: 'cancelled' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('contains a response getter failure and a fingerprint failure at the browser boundary', async () => {
    const getterFailure: typeof fetch = async () => ({
      body: null,
      get ok() { throw new Error('unexpected response getter'); },
    } as unknown as Response);
    await expect(requestAgentCompanionTurn(request, { documentRef, fetcher: getterFailure, locationRef })).rejects.toMatchObject({ code: 'companion-unavailable' });

    const digest = crypto.subtle.digest.bind(crypto.subtle);
    try {
      vi.spyOn(crypto.subtle, 'digest').mockRejectedValueOnce(new Error('digest unavailable'));
      await expect(requestAgentCompanionTurn(request, {
        documentRef, fetcher: async () => new Response(JSON.stringify({ proposal: response() })), locationRef,
      })).rejects.toMatchObject({ code: 'invalid-response' });
    } finally {
      vi.restoreAllMocks();
      // Calling the captured intrinsic confirms restore left the platform path usable.
      await digest('SHA-256', new Uint8Array());
    }
  });

  it('fails closed if a compromised protocol implementation returns a malformed array', async () => {
    const sparseRequest = { ...request, journal: new Array(1) } as AgentTurnRequestV1;
    const accessorJournal: unknown[] = [];
    Object.defineProperty(accessorJournal, '0', { enumerable: true, get: () => ({ outcome: 'ok' }) });
    const accessorRequest = { ...request, journal: accessorJournal } as unknown as AgentTurnRequestV1;
    for (const malformedRequest of [sparseRequest, accessorRequest]) {
      vi.resetModules();
      vi.doMock('../agent/agentRunProtocol', async (importOriginal) => {
        const actual = await importOriginal<typeof import('@/lib/automation/agent/agentRunProtocol')>();
        return { ...actual, parseAgentTurnRequestV1: () => malformedRequest };
      });
      try {
        const boundary = await import('./agentCompanion');
        await expect(boundary.requestAgentCompanionTurn(request, {
          documentRef, fetcher: async () => new Response(JSON.stringify({ proposal: response() })), locationRef,
        })).rejects.toMatchObject({ code: 'companion-unavailable' });
      } finally {
        vi.doUnmock('../agent/agentRunProtocol');
        vi.resetModules();
      }
    }
  });

  it('turns a protocol parser exception into an invalid response', async () => {
    vi.resetModules();
    vi.doMock('../agent/agentRunProtocol', async (importOriginal) => {
      const actual = await importOriginal<typeof import('@/lib/automation/agent/agentRunProtocol')>();
      return { ...actual, parseAgentTurnResponseV1: () => { throw new Error('parser invariant failed'); } };
    });
    try {
      const boundary = await import('./agentCompanion');
      await expect(boundary.requestAgentCompanionTurn(request, {
        documentRef, fetcher: async () => new Response(JSON.stringify({ proposal: response() })), locationRef,
      })).rejects.toMatchObject({ code: 'invalid-response' });
    } finally {
      vi.doUnmock('../agent/agentRunProtocol');
      vi.resetModules();
    }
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

describe('Agent Run local companion NDJSON streaming boundary', () => {
  afterEach(() => vi.useRealTimers());

  const streamBody = (events: readonly unknown[]) => events.map((event) => JSON.stringify(event) + '\n').join('');
  const streamFetcher = (body: string): typeof fetch => async () => new Response(body, { headers: { 'Content-Type': 'application/x-ndjson' } });
  const streamed = async (body: string, onStreamEvent: (event: AgentCompanionStreamEvent) => void = () => undefined) =>
    requestAgentCompanionTurn(request, { documentRef, fetcher: streamFetcher(body), locationRef, onStreamEvent });

  it('streams status and intent deltas to the subscribed listener and resolves the digest-bound envelope', async () => {
    const narration = { expectation: '{"revisionDelta":0}', intent: 'Finish: the requested edit is verified' };
    const actionDigest = (await fingerprintAgentResponseCorrelationV2({ kind: 'finish', outcomeCode: 'completed' }, undefined, narration)).actionDigest;
    const envelope = response({ actionDigest, expectation: narration.expectation, intent: narration.intent });
    const events: AgentCompanionStreamEvent[] = [];
    const inits: Array<RequestInit | undefined> = [];
    const fetcher: typeof fetch = async (_input, init) => {
      inits.push(init);
      return new Response(streamBody([
        { kind: 'status', seq: 1, stage: 'preparing' },
        { kind: 'status', seq: 2, stage: 'request-sent' },
        { kind: 'status', seq: 3, stage: 'provider-response' },
        { kind: 'intent-delta', seq: 4, text: 'Finish: the requested' },
        { kind: 'intent-delta', seq: 5, text: ' edit is verified' },
        { envelope, kind: 'proposal', seq: 6 },
        { kind: 'terminal', outcome: 'proposal', seq: 7 },
      ]), { headers: { 'Content-Type': 'application/x-ndjson' } });
    };
    await expect(requestAgentCompanionTurn(request, { documentRef, fetcher, locationRef, onStreamEvent: (event) => events.push(event) }))
      .resolves.toMatchObject({ actionDigest, expectation: narration.expectation, intent: narration.intent, proposal: { kind: 'finish' } });
    expect((inits[0]?.headers as Record<string, string>).Accept).toBe('application/x-ndjson');
    expect(events.map((event) => event.kind)).toEqual(['status', 'status', 'status', 'intent-delta', 'intent-delta']);
    expect(events.map((event) => event.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(events[4]).toMatchObject({ intentSoFar: narration.intent, kind: 'intent-delta', text: ' edit is verified' });
  });

  it('keeps the unsubscribed request on the blocking JSON wire and falls back when the companion does not stream', async () => {
    const blockingInits: Array<RequestInit | undefined> = [];
    const blocking: typeof fetch = async (_input, init) => { blockingInits.push(init); return new Response(JSON.stringify({ proposal: response() })); };
    await expect(requestAgentCompanionTurn(request, { documentRef, fetcher: blocking, locationRef })).resolves.toMatchObject({ actionId: 'action-local' });
    expect((blockingInits[0]?.headers as Record<string, string>).Accept).toBe('application/json');

    const listener = vi.fn();
    const jsonReply: typeof fetch = async () => new Response(JSON.stringify({ proposal: response() }), { headers: { 'Content-Type': 'application/json' } });
    await expect(requestAgentCompanionTurn(request, { documentRef, fetcher: jsonReply, locationRef, onStreamEvent: listener })).resolves.toMatchObject({ actionId: 'action-local' });
    expect(listener).not.toHaveBeenCalled();
  });

  it('aborts every grammar violation fail-closed as the existing conservative dispatch outcome', async () => {
    const envelope = response();
    const status = { kind: 'status', seq: 1, stage: 'preparing' };
    const cases: string[] = [
      // Truncated: dispatch began, but the stream ended without its terminal.
      streamBody([status, { envelope, kind: 'proposal', seq: 2 }]),
      // Malformed line.
      streamBody([status]) + '{garbage\n',
      // Unknown kind.
      streamBody([{ kind: 'surprise', seq: 1, stage: 'preparing' }]),
      // Out-of-order seq.
      streamBody([status, { kind: 'status', seq: 3, stage: 'request-sent' }]),
      // Events after the single terminal.
      streamBody([status, { envelope, kind: 'proposal', seq: 2 }, { kind: 'terminal', outcome: 'proposal', seq: 3 }, { kind: 'status', seq: 4, stage: 'validating' }]),
      // Success terminal without a proposal event.
      streamBody([status, { kind: 'terminal', outcome: 'proposal', seq: 2 }]),
      // A second proposal event.
      streamBody([status, { envelope, kind: 'proposal', seq: 2 }, { envelope, kind: 'proposal', seq: 3 }, { kind: 'terminal', outcome: 'proposal', seq: 4 }]),
      // Narration or status after the proposal.
      streamBody([{ envelope, kind: 'proposal', seq: 1 }, { kind: 'intent-delta', seq: 2, text: 'late' }, { kind: 'terminal', outcome: 'proposal', seq: 3 }]),
      // Blank line inside the stream.
      '\n' + streamBody([status, { envelope, kind: 'proposal', seq: 2 }, { kind: 'terminal', outcome: 'proposal', seq: 3 }]),
      // Event-budget overflow (65 events can never parse).
      streamBody(Array.from({ length: 65 }, (_, index) => ({ kind: 'status', seq: index + 1, stage: 'preparing' }))),
      // Cumulative intent deltas beyond the 280-character intent cap.
      streamBody([{ kind: 'intent-delta', seq: 1, text: 'a'.repeat(180) }, { kind: 'intent-delta', seq: 2, text: 'b'.repeat(180) }]),
    ];
    for (const body of cases) {
      await expect(streamed(body, vi.fn())).rejects.toMatchObject({ code: 'invalid-response' });
    }
  });

  it('rejects streamed intent deltas that do not reconstruct the digest-bound envelope intent', async () => {
    const narration = { expectation: null, intent: 'Add a mild contrast adjustment' };
    const actionDigest = (await fingerprintAgentResponseCorrelationV2({ kind: 'finish', outcomeCode: 'completed' }, undefined, narration)).actionDigest;
    const envelope = response({ actionDigest, intent: narration.intent });
    // The rendered deltas spell different text than the digest-bound intent.
    await expect(streamed(streamBody([
      { kind: 'intent-delta', seq: 1, text: 'Add a stronger contrast adjustment' },
      { envelope, kind: 'proposal', seq: 2 },
      { kind: 'terminal', outcome: 'proposal', seq: 3 },
    ]))).rejects.toMatchObject({ code: 'invalid-response' });
    // Deltas with no envelope intent at all are equally a substitution.
    await expect(streamed(streamBody([
      { kind: 'intent-delta', seq: 1, text: 'Phantom narration' },
      { envelope: response(), kind: 'proposal', seq: 2 },
      { kind: 'terminal', outcome: 'proposal', seq: 3 },
    ]))).rejects.toMatchObject({ code: 'invalid-response' });
    // The exact reconstruction still resolves.
    await expect(streamed(streamBody([
      { kind: 'intent-delta', seq: 1, text: 'Add a mild ' },
      { kind: 'intent-delta', seq: 2, text: 'contrast adjustment' },
      { envelope, kind: 'proposal', seq: 3 },
      { kind: 'terminal', outcome: 'proposal', seq: 4 },
    ]))).resolves.toMatchObject({ actionDigest, intent: narration.intent });
  });

  it('maps a streamed terminal failure onto closed local codes only', async () => {
    await expect(streamed(streamBody([
      { kind: 'status', seq: 1, stage: 'preparing' },
      { code: 'rate-limited', kind: 'terminal', outcome: 'failure', seq: 2 },
    ]))).rejects.toMatchObject({ code: 'rate-limited' });
    await expect(streamed(streamBody([
      { code: 'mystery-local-code', kind: 'terminal', outcome: 'failure', seq: 1 },
    ]))).rejects.toMatchObject({ code: 'companion-unavailable' });
    // A failure terminal after the proposal event is a protocol violation.
    await expect(streamed(streamBody([
      { envelope: response(), kind: 'proposal', seq: 1 },
      { code: 'timeout', kind: 'terminal', outcome: 'failure', seq: 2 },
    ]))).rejects.toMatchObject({ code: 'invalid-response' });
  });

  it('applies the full blocking-path envelope validation to a streamed proposal', async () => {
    await expect(streamed(streamBody([
      { envelope: response({ runId: 'other-run' }), kind: 'proposal', seq: 1 },
      { kind: 'terminal', outcome: 'proposal', seq: 2 },
    ]))).rejects.toMatchObject({ code: 'stale-response' });
    await expect(streamed(streamBody([
      { envelope: response({ model: 'gemini-3.5-flash-lite' }), kind: 'proposal', seq: 1 },
      { kind: 'terminal', outcome: 'proposal', seq: 2 },
    ]))).rejects.toMatchObject({ code: 'invalid-response' });
    await expect(streamed(streamBody([
      { envelope: response({ note: 'document-local' }), kind: 'proposal', seq: 1 },
      { kind: 'terminal', outcome: 'proposal', seq: 2 },
    ]))).rejects.toMatchObject({ code: 'invalid-response' });
  });
});
