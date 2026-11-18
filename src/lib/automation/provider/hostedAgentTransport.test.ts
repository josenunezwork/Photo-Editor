import { describe, expect, it, vi } from 'vitest';

import {
  AGENT_RUN_PROFILE,
  AGENT_RUN_PROTOCOL_VERSION,
  fingerprintAgentResponseCorrelationV2,
  parseAgentTurnRequestV1,
  type AgentProposalV1,
} from '@/lib/automation/agent/agentRunProtocol';
import {
  AgentCompanionFailureError,
  LOCAL_AGENT_PLAN_ARMED_HEADER,
} from './agentCompanion';
import {
  getHostedAgentTransportStatus,
  hostedAgentTransportAvailable,
  requestAutopilotHostedAgentTurn,
  requestHostedAgentTurn,
  type HostedAgentTransportConfig,
} from './hostedAgentTransport';
import {
  HOSTED_AGENT_TURN_FUNCTION_NAME,
  MAX_HOSTED_AGENT_TURN_REQUEST_BYTES,
} from './hostedAgentTurnLimits';
import { GEMINI_AGENT_RUN_MODEL } from './providerDefaults';

const CONFIG: HostedAgentTransportConfig = {
  enabled: true,
  supabaseAnonKey: 'sb_publishable_0123456789abcdefghijkl',
  supabaseUrl: 'https://abcdefghijklmnopqrst.supabase.co',
};
const AUTH = { accessToken: 'session-jwt-token' };

function turnRequest(): Record<string, unknown> {
  return {
    allowRemoteContent: true,
    budget: { maxMutations: 4, maxTurns: 20, maxVisualObservations: 12 },
    goal: 'Brighten the photo slightly',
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
    runId: 'run-hosted-1',
    turn: 1,
    version: AGENT_RUN_PROTOCOL_VERSION,
  };
}

function highEntropyMultipartTurnRequest(): Record<string, unknown> {
  const dataUrl = (payloadChars: number) => `data:image/png;base64,iVBORw0KGgo${'A'.repeat(payloadChars - 11)}`;
  const preview = (payloadChars: number) => ({
    byteLength: payloadChars * 3 / 4,
    dataUrl: dataUrl(payloadChars),
    height: 1024,
    sha256: 'c'.repeat(64),
    width: 1024,
  });
  // Near the shared aggregate preview budget: a maximal primary plus the one
  // highest-priority retained part. A second such part would be omitted by
  // verify assembly before this transport is called.
  const after = preview(1_398_100);
  const before = { ...preview(650_000), role: 'before' };
  const request = turnRequest();
  request.observation = {
    ...(request.observation as Record<string, unknown>),
    preview: after,
    previewManifest: {
      document: { height: 100, width: 100 },
      parts: [
        { height: 1024, role: 'before', width: 1024 },
        { height: 1024, role: 'after', width: 1024 },
      ],
    },
  };
  request.previewParts = [before];
  return request;
}

async function proposalEnvelope(request: Record<string, unknown>): Promise<Record<string, unknown>> {
  const proposal: AgentProposalV1 = { kind: 'finish', outcomeCode: 'completed' };
  const interactionMode = request.interactionMode === 'autopilot' ? 'autopilot' : undefined;
  const { actionDigest } = await fingerprintAgentResponseCorrelationV2(proposal, undefined, undefined, interactionMode);
  return {
    actionDigest,
    actionId: 'action-1',
    basedOnObservationDigest: (request.observation as Record<string, unknown>).observationDigest,
    model: GEMINI_AGENT_RUN_MODEL,
    profile: AGENT_RUN_PROFILE,
    proposal,
    runId: request.runId,
    turn: request.turn,
    version: AGENT_RUN_PROTOCOL_VERSION,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json' },
    status,
  });
}

describe('hostedAgentTransportAvailable', () => {
  it('requires the hosted flag AND a signed-in session token', () => {
    expect(hostedAgentTransportAvailable({ auth: AUTH, config: CONFIG })).toBe(true);
    expect(hostedAgentTransportAvailable({ auth: AUTH, config: { ...CONFIG, enabled: false } })).toBe(false);
    expect(hostedAgentTransportAvailable({ auth: null, config: CONFIG })).toBe(false);
    expect(hostedAgentTransportAvailable({ auth: { accessToken: '' }, config: CONFIG })).toBe(false);
    expect(hostedAgentTransportAvailable({ auth: AUTH, config: null })).toBe(false);
    expect(hostedAgentTransportAvailable({ auth: AUTH, config: { ...CONFIG, supabaseUrl: 'https://example.com' } })).toBe(false);
  });
});

describe('getHostedAgentTransportStatus', () => {
  it('mirrors the companion status shape with the fixed hosted route', () => {
    expect(getHostedAgentTransportStatus({ auth: AUTH, config: CONFIG })).toEqual({
      model: GEMINI_AGENT_RUN_MODEL,
      profile: AGENT_RUN_PROFILE,
      ready: true,
    });
    expect(getHostedAgentTransportStatus({ auth: null, config: CONFIG })).toEqual({ ready: false });
    expect(getHostedAgentTransportStatus({ auth: AUTH, config: { ...CONFIG, enabled: false } })).toEqual({ ready: false });
  });
});

describe('requestHostedAgentTurn', () => {
  it('accepts exactly the companion turn-request DTO and returns the validated envelope', async () => {
    const request = turnRequest();
    const envelope = await proposalEnvelope(request);
    const fetcher = vi.fn(async () => jsonResponse({ proposal: envelope, requestId: 'req-1' }));
    const result = await requestHostedAgentTurn(request, { auth: AUTH, config: CONFIG, fetcher: fetcher as unknown as typeof fetch });
    expect(result.proposal).toEqual({ kind: 'finish', outcomeCode: 'completed' });
    expect(result.model).toBe(GEMINI_AGENT_RUN_MODEL);
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${CONFIG.supabaseUrl}/functions/v1/${HOSTED_AGENT_TURN_FUNCTION_NAME}`);
    expect(init.method).toBe('POST');
    // The sent body is byte-compatible with the companion DTO: the shared
    // strict parser accepts it unchanged.
    expect(parseAgentTurnRequestV1(JSON.parse(init.body as string))).not.toBeNull();
  });

  it('forwards the parsed inert Autopilot teaching field through the hosted DTO', async () => {
    const request = { ...turnRequest(), interactionMode: 'autopilot' as const };
    const envelope = await proposalEnvelope(request);
    const fetcher = vi.fn(async () => jsonResponse({ proposal: envelope }));
    await requestHostedAgentTurn(request, { auth: AUTH, config: CONFIG, fetcher: fetcher as unknown as typeof fetch });
    const [, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string).interactionMode).toBe('autopilot');
  });

  it('requires an actual responder-reported closed request count for Autopilot', async () => {
    const request = { ...turnRequest(), interactionMode: 'autopilot' as const };
    const envelope = await proposalEnvelope(request);
    const result = await requestAutopilotHostedAgentTurn(request, {
      auth: AUTH,
      config: CONFIG,
      fetcher: (async () => jsonResponse({ proposal: envelope, providerRequestCount: 1 })) as typeof fetch,
    });
    expect(result).toMatchObject({ providerRequestCount: 1, proposal: { proposal: { kind: 'finish' } } });
  });

  it('keeps an Autopilot count unknown when the hosted failure omits it', async () => {
    const request = { ...turnRequest(), interactionMode: 'autopilot' as const };
    await expect(requestAutopilotHostedAgentTurn(request, {
      auth: AUTH,
      config: CONFIG,
      fetcher: (async () => jsonResponse({ code: 'timeout', ready: true }, 504)) as typeof fetch,
    })).rejects.toMatchObject({ code: 'timeout', providerRequestCount: undefined });
  });

  it('rejects an out-of-domain Autopilot count even when the proposal is valid', async () => {
    const request = { ...turnRequest(), interactionMode: 'autopilot' as const };
    const envelope = await proposalEnvelope(request);
    await expect(requestAutopilotHostedAgentTurn(request, {
      auth: AUTH,
      config: CONFIG,
      fetcher: (async () => jsonResponse({ proposal: envelope, providerRequestCount: 3 })) as typeof fetch,
    })).rejects.toMatchObject({ code: 'invalid-response' });
  });

  it('treats an impossible successful Autopilot zero count as unknown', async () => {
    const request = { ...turnRequest(), interactionMode: 'autopilot' as const };
    const envelope = await proposalEnvelope(request);
    await expect(requestAutopilotHostedAgentTurn(request, {
      auth: AUTH,
      config: CONFIG,
      fetcher: (async () => jsonResponse({ proposal: envelope, providerRequestCount: 0 })) as typeof fetch,
    })).rejects.toMatchObject({ code: 'invalid-response', providerRequestCount: undefined });
  });

  it('sends the session JWT and anon key headers, never any provider key material', async () => {
    const request = turnRequest();
    const envelope = await proposalEnvelope(request);
    const fetcher = vi.fn(async () => jsonResponse({ proposal: envelope }));
    await requestHostedAgentTurn(request, { auth: AUTH, config: CONFIG, fetcher: fetcher as unknown as typeof fetch });
    const [, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${AUTH.accessToken}`);
    expect(headers.apikey).toBe(CONFIG.supabaseAnonKey);
    expect(headers['Content-Type']).toBe('application/json');
    expect(headers[LOCAL_AGENT_PLAN_ARMED_HEADER]).toBeUndefined();
    // The only key-shaped value on the wire is the public Supabase anon key;
    // no provider key name or secret-key shape can appear anywhere.
    const everything = JSON.stringify(fetcher.mock.calls);
    expect(everything).not.toMatch(/gemini|google_api_key/i);
    expect(everything).not.toMatch(/sb_secret_|service_role/i);
    expect(Object.keys(headers).sort()).toEqual(['Authorization', 'Content-Type', 'apikey']);
  });

  it('carries the ADR 0013 plan-arming header only when armed', async () => {
    const request = turnRequest();
    const envelope = await proposalEnvelope(request);
    const fetcher = vi.fn(async () => jsonResponse({ proposal: envelope }));
    await requestHostedAgentTurn(request, { auth: AUTH, config: CONFIG, fetcher: fetcher as unknown as typeof fetch, planArmed: true });
    const [, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>)[LOCAL_AGENT_PLAN_ARMED_HEADER]).toBe('1');
  });

  it('refuses an extra-field request client-side before any fetch', async () => {
    const fetcher = vi.fn();
    await expect(requestHostedAgentTurn(
      { ...turnRequest(), extraField: 'nope' },
      { auth: AUTH, config: CONFIG, fetcher: fetcher as unknown as typeof fetch },
    )).rejects.toMatchObject({ code: 'invalid-request' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('refuses an oversized request client-side before any fetch', async () => {
    const fetcher = vi.fn();
    await expect(requestHostedAgentTurn(
      turnRequest(),
      { auth: AUTH, config: CONFIG, fetcher: fetcher as unknown as typeof fetch, maxRequestBytes: 64 },
    )).rejects.toMatchObject({ code: 'invalid-request' });
    expect(fetcher).not.toHaveBeenCalled();
    expect(MAX_HOSTED_AGENT_TURN_REQUEST_BYTES).toBe(2_621_440);
  });

  it('counts Unicode JSON bytes exactly at the cap and one byte over', async () => {
    const request = { ...turnRequest(), goal: 'é'.repeat(1_000) };
    const envelope = await proposalEnvelope(request);
    const measuringFetcher = vi.fn(async () => jsonResponse({ proposal: envelope }));
    await requestHostedAgentTurn(request, { auth: AUTH, config: CONFIG, fetcher: measuringFetcher as unknown as typeof fetch });
    const [, init] = measuringFetcher.mock.calls[0] as unknown as [string, RequestInit];
    const exactBytes = new TextEncoder().encode(init.body as string).byteLength;
    const exactFetcher = vi.fn(async () => jsonResponse({ proposal: envelope }));
    await requestHostedAgentTurn(request, { auth: AUTH, config: CONFIG, fetcher: exactFetcher as unknown as typeof fetch, maxRequestBytes: exactBytes });
    const overFetcher = vi.fn();
    await expect(requestHostedAgentTurn(request, { auth: AUTH, config: CONFIG, fetcher: overFetcher as unknown as typeof fetch, maxRequestBytes: exactBytes - 1 }))
      .rejects.toMatchObject({ code: 'invalid-request' });
    expect(overFetcher).not.toHaveBeenCalled();
  });

  it('sends a high-entropy multipart verify turn under the same shared body cap the local companion enforces', async () => {
    const request = highEntropyMultipartTurnRequest();
    const envelope = await proposalEnvelope(request);
    const fetcher = vi.fn(async () => jsonResponse({ proposal: envelope }));
    await requestHostedAgentTurn(request, { auth: AUTH, config: CONFIG, fetcher: fetcher as unknown as typeof fetch });
    const [, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(new TextEncoder().encode(init.body as string).byteLength).toBeLessThanOrEqual(MAX_HOSTED_AGENT_TURN_REQUEST_BYTES);
    const sent = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(((sent.previewParts as { role: string }[]).map((part) => part.role))).toEqual(['before']);
    expect('omittedParts' in ((sent.observation as Record<string, unknown>).previewManifest as object)).toBe(false);
  });

  it('fails closed as companion-unavailable when the gate is off', async () => {
    const fetcher = vi.fn();
    await expect(requestHostedAgentTurn(
      turnRequest(),
      { auth: null, config: CONFIG, fetcher: fetcher as unknown as typeof fetch },
    )).rejects.toMatchObject({ code: 'companion-unavailable' });
    await expect(requestHostedAgentTurn(
      turnRequest(),
      { auth: AUTH, config: { ...CONFIG, enabled: false }, fetcher: fetcher as unknown as typeof fetch },
    )).rejects.toMatchObject({ code: 'companion-unavailable' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('admits closed companion failure codes from the proxy verbatim', async () => {
    const fetcher = vi.fn(async () => jsonResponse({ code: 'rate-limited', ready: true }, 429));
    await expect(requestHostedAgentTurn(
      turnRequest(),
      { auth: AUTH, config: CONFIG, fetcher: fetcher as unknown as typeof fetch },
    )).rejects.toMatchObject({ code: 'rate-limited' });
  });

  it('maps hosted control-plane error bodies onto the closed taxonomy', async () => {
    const quota = vi.fn(async () => jsonResponse({ error: { code: 'agent_turn_quota_exceeded', message: 'x' } }, 429));
    await expect(requestHostedAgentTurn(turnRequest(), { auth: AUTH, config: CONFIG, fetcher: quota as unknown as typeof fetch }))
      .rejects.toMatchObject({ code: 'rate-limited' });
    const auth = vi.fn(async () => jsonResponse({ error: { code: 'invalid_authentication', message: 'x' } }, 401));
    await expect(requestHostedAgentTurn(turnRequest(), { auth: AUTH, config: CONFIG, fetcher: auth as unknown as typeof fetch }))
      .rejects.toMatchObject({ code: 'companion-unavailable' });
    const tooLarge = vi.fn(async () => jsonResponse({ error: { code: 'body_too_large', message: 'x' } }, 413));
    await expect(requestHostedAgentTurn(turnRequest(), { auth: AUTH, config: CONFIG, fetcher: tooLarge as unknown as typeof fetch }))
      .rejects.toMatchObject({ code: 'invalid-request' });
  });

  it('rejects a stale response whose binding does not match this turn', async () => {
    const request = turnRequest();
    const envelope = await proposalEnvelope(request);
    const fetcher = vi.fn(async () => jsonResponse({ proposal: { ...envelope, runId: 'run-other' } }));
    await expect(requestHostedAgentTurn(request, { auth: AUTH, config: CONFIG, fetcher: fetcher as unknown as typeof fetch }))
      .rejects.toMatchObject({ code: 'stale-response' });
  });

  it('rejects a response from any model other than the fixed hosted route', async () => {
    const request = turnRequest();
    const envelope = await proposalEnvelope(request);
    const fetcher = vi.fn(async () => jsonResponse({ proposal: { ...envelope, model: 'some-other-model' } }));
    await expect(requestHostedAgentTurn(request, { auth: AUTH, config: CONFIG, fetcher: fetcher as unknown as typeof fetch }))
      .rejects.toMatchObject({ code: 'invalid-response' });
  });

  it('accepts a hosted proxy that has not yet been regenerated onto the newest model', async () => {
    const request = turnRequest();
    const envelope = await proposalEnvelope(request);
    const fetcher = vi.fn(async () => jsonResponse({ proposal: { ...envelope, model: 'gemini-3.6-flash' } }));
    await expect(requestHostedAgentTurn(request, { auth: AUTH, config: CONFIG, fetcher: fetcher as unknown as typeof fetch }))
      .resolves.toMatchObject({ model: 'gemini-3.6-flash' });
  });

  it('rejects a substituted proposal via the digest re-verification', async () => {
    const request = turnRequest();
    const envelope = await proposalEnvelope(request);
    const substituted = { ...envelope, proposal: { kind: 'finish', outcomeCode: 'no-safe-action' } };
    const fetcher = vi.fn(async () => jsonResponse({ proposal: substituted }));
    await expect(requestHostedAgentTurn(request, { auth: AUTH, config: CONFIG, fetcher: fetcher as unknown as typeof fetch }))
      .rejects.toMatchObject({ code: 'invalid-response' });
  });

  it('classifies a transport failure as companion-unavailable', async () => {
    const fetcher = vi.fn(async () => { throw new TypeError('network down'); });
    await expect(requestHostedAgentTurn(turnRequest(), { auth: AUTH, config: CONFIG, fetcher: fetcher as unknown as typeof fetch }))
      .rejects.toSatisfy((error: unknown) => error instanceof AgentCompanionFailureError && error.code === 'companion-unavailable');
  });
});
