/**
 * ADR 0029 follow-up — the workspace seam that resolves the hosted provider
 * transport from the app-wide hosted-access context. The properties under
 * test: the double gate decides everything (gate off ⇒ `null` ⇒ keyless build
 * behaviour unchanged), the session token is re-read per turn and never
 * stored, and a resolved turn dispatches through `requestHostedAgentTurn`
 * with the caller's plan-arming and abort signal intact — the transport's own
 * validation ladder (already pinned in `hostedAgentTransport.test.ts`) then
 * runs unchanged.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const transport = vi.hoisted(() => ({
  available: vi.fn(),
  requestAutopilotTurn: vi.fn(),
  requestTurn: vi.fn(),
  status: vi.fn(),
}));

vi.mock('@/lib/automation/provider/hostedAgentTransport', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/lib/automation/provider/hostedAgentTransport')
  >()),
  getHostedAgentTransportStatus: transport.status,
  hostedAgentTransportAvailable: transport.available,
  requestHostedAgentTurn: transport.requestTurn,
  requestAutopilotHostedAgentTurn: transport.requestAutopilotTurn,
}));

import { resolveHostedAgentRunTransportV1 } from './hostedProviderTransport';

const CONFIG = {
  enabled: true,
  supabaseUrl: 'https://example-project.supabase.co',
  supabaseAnonKey: 'anon-key',
};

function accessWithToken(token: string | null) {
  return {
    config: { ...CONFIG },
    getSyncClient: () => ({
      auth: {
        getSession: async () =>
          token === null
            ? { data: { session: null } }
            : { data: { session: { access_token: token } } },
      },
    }),
  };
}

beforeEach(() => {
  transport.available.mockReset();
  transport.requestTurn.mockReset();
  transport.requestAutopilotTurn.mockReset();
  transport.status.mockReset();
  transport.available.mockImplementation(
    (gate: { auth: { accessToken: string } | null; config: unknown }) =>
      gate.auth !== null && gate.config !== null,
  );
  transport.status.mockReturnValue({ model: 'gemini-3.6-flash', profile: 'agentic-reasoning-v1', ready: true });
  transport.requestTurn.mockResolvedValue({ envelope: 'sentinel' });
  transport.requestAutopilotTurn.mockResolvedValue({ proposal: { envelope: 'autopilot' }, providerRequestCount: 1 });
});

describe('resolveHostedAgentRunTransportV1 (ADR 0029 double gate)', () => {
  it('resolves null with no context at all (bare test mounts, static builds)', async () => {
    expect(await resolveHostedAgentRunTransportV1(null)).toBeNull();
    expect(transport.requestTurn).not.toHaveBeenCalled();
  });

  it('resolves null when the hosted build config is disabled', async () => {
    const access = accessWithToken('token-1');
    const disabled = { ...access, config: { ...CONFIG, enabled: false } };
    expect(await resolveHostedAgentRunTransportV1(disabled)).toBeNull();
  });

  it('resolves null with no signed-in session token', async () => {
    expect(await resolveHostedAgentRunTransportV1(accessWithToken(null))).toBeNull();
    expect(
      await resolveHostedAgentRunTransportV1({
        config: { ...CONFIG },
        getSyncClient: null,
      }),
    ).toBeNull();
  });

  it('fails closed to null when the duck-typed session read throws', async () => {
    const access = {
      config: { ...CONFIG },
      getSyncClient: () => ({
        auth: {
          getSession: async () => {
            throw new Error('session backend down');
          },
        },
      }),
    };
    expect(await resolveHostedAgentRunTransportV1(access)).toBeNull();
  });

  it('defers to the pure predicate: available=false refuses even with a token', async () => {
    transport.available.mockReturnValue(false);
    expect(await resolveHostedAgentRunTransportV1(accessWithToken('token-1'))).toBeNull();
  });

  it('resolves a ready binding and dispatches with gate, planArmed, and signal intact', async () => {
    const binding = await resolveHostedAgentRunTransportV1(accessWithToken('token-1'));
    expect(binding).not.toBeNull();
    expect(binding!.status.ready).toBe(true);

    const controller = new AbortController();
    const request = { runId: 'run-1', turn: 1 };
    await expect(
      binding!.requestTurn(request, { planArmed: true, signal: controller.signal }),
    ).resolves.toEqual({ envelope: 'sentinel' });

    expect(transport.requestTurn).toHaveBeenCalledOnce();
    const [sentRequest, options] = transport.requestTurn.mock.calls[0]!;
    expect(sentRequest).toBe(request);
    expect(options).toMatchObject({
      auth: { accessToken: 'token-1' },
      config: CONFIG,
      planArmed: true,
    });
    expect(options.signal).toBe(controller.signal);
    // No credential-shaped extras: the options carry exactly the gate + turn
    // controls the transport's own types define.
    expect(Object.keys(options).sort()).toEqual([
      'auth',
      'config',
      'planArmed',
      'signal',
    ]);
  });

  it('re-reads the fresh hosted gate for a counted Autopilot turn', async () => {
    const binding = await resolveHostedAgentRunTransportV1(accessWithToken('token-1'));
    const controller = new AbortController();
    await expect(binding!.requestAutopilotTurn?.({ interactionMode: 'autopilot' }, { signal: controller.signal }))
      .resolves.toEqual({ proposal: { envelope: 'autopilot' }, providerRequestCount: 1 });
    expect(transport.requestAutopilotTurn).toHaveBeenCalledWith(
      { interactionMode: 'autopilot' },
      expect.objectContaining({ auth: { accessToken: 'token-1' }, config: CONFIG, signal: controller.signal }),
    );
    expect(transport.requestTurn).not.toHaveBeenCalled();
  });

  it('preserves a known counted Autopilot transport failure', async () => {
    const binding = await resolveHostedAgentRunTransportV1(accessWithToken('token-1'));
    transport.requestAutopilotTurn.mockRejectedValue(
      Object.assign(new Error('closed'), { code: 'timeout', providerRequestCount: 2 }),
    );
    await expect(binding!.requestAutopilotTurn?.({ interactionMode: 'autopilot' }, {}))
      .rejects.toMatchObject({ code: 'timeout', providerRequestCount: 2 });
  });

  it('re-reads the session token per turn instead of pinning the resolve-time one', async () => {
    let token = 'token-early';
    const access = {
      config: { ...CONFIG },
      getSyncClient: () => ({
        auth: {
          getSession: async () => ({ data: { session: { access_token: token } } }),
        },
      }),
    };
    const binding = await resolveHostedAgentRunTransportV1(access);
    token = 'token-refreshed';
    await binding!.requestTurn({}, {});
    expect(transport.requestTurn.mock.calls[0]![1]).toMatchObject({
      auth: { accessToken: 'token-refreshed' },
    });
  });

  it('hands a turn whose gate has gone stale to the transport with a null auth (fails closed there)', async () => {
    let token: string | null = 'token-early';
    const access = {
      config: { ...CONFIG },
      getSyncClient: () => ({
        auth: {
          getSession: async () =>
            token === null
              ? { data: { session: null } }
              : { data: { session: { access_token: token } } },
        },
      }),
    };
    const binding = await resolveHostedAgentRunTransportV1(access);
    token = null; // signed out between turns
    await binding!.requestTurn({}, {});
    expect(transport.requestTurn.mock.calls[0]![1]).toMatchObject({ auth: null });
  });
});
