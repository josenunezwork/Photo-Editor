import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getProviderKey = vi.fn<(provider: string) => Promise<string | null>>();
const runTurn = vi.fn();
const runAutopilotTurn = vi.fn();
const turnAvailable = vi.fn<() => boolean>();

vi.mock('@/lib/library/providerKeyStore', () => ({
  getProviderKey: (provider: string) => getProviderKey(provider),
}));
vi.mock('@/lib/automation/provider/agentBrowserProviderTurn', async (importOriginal) => {
  const actual = await importOriginal<
    typeof import('@/lib/automation/provider/agentBrowserProviderTurn')
  >();
  return {
    ...actual,
    agentBrowserProviderTurnAvailable: () => turnAvailable(),
    runAutopilotBrowserProviderTurnV1: (options: unknown) => runAutopilotTurn(options),
    runAgentBrowserProviderTurnV1: (options: unknown) => runTurn(options),
  };
});

const { AgentCompanionFailureError } = await import(
  '@/lib/automation/provider/agentCompanion'
);
const {
  AGENT_BROWSER_PROVIDER_GRANT_V1,
  digestAgentBrowserProviderGrantDescriptorV1,
  mintAgentBrowserProviderGrantV1,
  mintAgentBrowserProviderReviewTokenV1,
  revokeAgentBrowserProviderGrantV1,
} = await import('@/lib/automation/agent/trust/agentBrowserProviderConsent');
type AgentBrowserProviderGrantDescriptorV1 = import(
  '@/lib/automation/agent/trust/agentBrowserProviderConsent'
).AgentBrowserProviderGrantDescriptorV1;
const {
  browserProviderKeyStoredV1,
  resolveAgentBrowserProviderTransportV1,
} = await import('./browserProviderTransport');

const RUN_ID = 'run-0001';
const DOCUMENT_ID = 'doc-0001';
// Assembled from parts so this file is never itself a key-shaped literal.
const STORED_KEY = ['k', 'e', 'y'].join('') + '-'.concat('0'.repeat(24));

async function armGrant(maxTurns = 4) {
  // The digest is computed over the descriptor with its own digest field
  // excluded, so seeding an empty one and overwriting it is the intended shape.
  const unsigned = {
    version: AGENT_BROWSER_PROVIDER_GRANT_V1,
    grantDigest: '',
    runId: RUN_ID,
    documentId: DOCUMENT_ID,
    provider: 'openai',
    maxTurns,
  } as const satisfies AgentBrowserProviderGrantDescriptorV1;
  const descriptor: AgentBrowserProviderGrantDescriptorV1 = {
    ...unsigned,
    grantDigest: await digestAgentBrowserProviderGrantDescriptorV1(unsigned),
  };
  const token = await mintAgentBrowserProviderReviewTokenV1({ descriptor });
  const grant = mintAgentBrowserProviderGrantV1({
    trustedHumanReviewToken: token as object,
    descriptor,
  });
  // A silently-null grant would make every `transport?.` below a no-op that
  // still passes, so the helper refuses to hand one back.
  expect(grant).not.toBeNull();
  return grant as object;
}

function binding(grant: object | null) {
  return { documentId: DOCUMENT_ID, grant, provider: 'openai' as const, runId: RUN_ID };
}

beforeEach(() => {
  turnAvailable.mockReturnValue(true);
  getProviderKey.mockResolvedValue(STORED_KEY);
  runTurn.mockResolvedValue({ ok: true, proposal: { turn: 1 }, providerRequestCount: 1 });
  runAutopilotTurn.mockResolvedValue({ ok: true, proposal: { turn: 1 }, providerRequestCount: 1 });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('ADR 0046 browser provider seam gating', () => {
  it('resolves null in a non-agentic artifact even with a key and an armed run', async () => {
    turnAvailable.mockReturnValue(false);
    const grant = await armGrant();
    expect(await resolveAgentBrowserProviderTransportV1(binding(grant))).toBeNull();
    // The default build must not even consult storage for a key it can never use.
    expect(getProviderKey).not.toHaveBeenCalled();
  });

  it('resolves null when no key is stored, however armed the run is', async () => {
    getProviderKey.mockResolvedValue(null);
    const grant = await armGrant();
    expect(await resolveAgentBrowserProviderTransportV1(binding(grant))).toBeNull();
  });

  it('resolves null when the run is not armed, however stored the key is', async () => {
    // The load-bearing half of the consent model: storing a key makes a source
    // selectable, and nothing else. Without the run's own gesture there is no
    // route at all, and the workspace degrades to its keyless behavior.
    expect(await resolveAgentBrowserProviderTransportV1(binding(null))).toBeNull();
  });

  it('resolves null once the grant has been revoked', async () => {
    const grant = await armGrant();
    revokeAgentBrowserProviderGrantV1(grant);
    expect(await resolveAgentBrowserProviderTransportV1(binding(grant))).toBeNull();
  });

  it('reports a stored key only when the artifact could actually use it', async () => {
    expect(await browserProviderKeyStoredV1('openai')).toBe(true);
    turnAvailable.mockReturnValue(false);
    expect(await browserProviderKeyStoredV1('openai')).toBe(false);
    turnAvailable.mockReturnValue(true);
    getProviderKey.mockResolvedValue(null);
    expect(await browserProviderKeyStoredV1('openai')).toBe(false);
  });
});

describe('ADR 0046 browser provider seam dispatch', () => {
  it.each([
    ['ordinary', (transport: NonNullable<Awaited<ReturnType<typeof resolveAgentBrowserProviderTransportV1>>>, signal: AbortSignal) => transport.requestTurn({ turn: 1 }, { signal }), runTurn],
    ['Autopilot', (transport: NonNullable<Awaited<ReturnType<typeof resolveAgentBrowserProviderTransportV1>>>, signal: AbortSignal) => transport.requestAutopilotTurn?.({ interactionMode: 'autopilot', turn: 1 }, { signal }), runAutopilotTurn],
  ] as const)('does not consume a grant or dispatch a %s turn when Stop lands during a key read', async (_kind, request, responder) => {
    let resolveKey: ((value: string | null) => void) | undefined;
    const delayedKey = new Promise<string | null>((resolve) => { resolveKey = resolve; });
    const transport = await resolveAgentBrowserProviderTransportV1(binding(await armGrant(1)));
    if (!transport) throw new Error('Expected an armed browser provider transport.');
    getProviderKey.mockImplementationOnce(() => delayedKey);
    const controller = new AbortController();
    const pending = request(transport, controller.signal);

    await vi.waitFor(() => expect(getProviderKey).toHaveBeenCalledTimes(2));
    controller.abort(new DOMException('Stopped before dispatch.', 'AbortError'));
    resolveKey?.(STORED_KEY);

    await expect(pending).rejects.toMatchObject({ code: 'timeout', providerRequestCount: _kind === 'Autopilot' ? 0 : undefined });
    expect(responder).not.toHaveBeenCalled();

    // A pre-dispatch Stop has sent no bytes, so its one-use allowance remains.
    if (_kind === 'ordinary') await transport.requestTurn({ turn: 2 }, {});
    else await transport.requestAutopilotTurn?.({ interactionMode: 'autopilot', turn: 2 }, {});
    expect(responder).toHaveBeenCalledOnce();
  });

  it.each([
    ['ordinary', (transport: NonNullable<Awaited<ReturnType<typeof resolveAgentBrowserProviderTransportV1>>>, signal: AbortSignal) => transport.requestTurn({ turn: 1 }, { signal }), runTurn],
    ['Autopilot', (transport: NonNullable<Awaited<ReturnType<typeof resolveAgentBrowserProviderTransportV1>>>, signal: AbortSignal) => transport.requestAutopilotTurn?.({ interactionMode: 'autopilot', turn: 1 }, { signal }), runAutopilotTurn],
  ] as const)('does not read a key, consume a grant, or dispatch an already-stopped %s turn', async (_kind, request, responder) => {
    const transport = await resolveAgentBrowserProviderTransportV1(binding(await armGrant(1)));
    if (!transport) throw new Error('Expected an armed browser provider transport.');
    const controller = new AbortController();
    controller.abort(new DOMException('Stopped before the key read.', 'AbortError'));

    await expect(request(transport, controller.signal)).rejects.toMatchObject({ code: 'timeout', providerRequestCount: _kind === 'Autopilot' ? 0 : undefined });
    expect(getProviderKey).toHaveBeenCalledTimes(1);
    expect(responder).not.toHaveBeenCalled();

    if (_kind === 'ordinary') await transport.requestTurn({ turn: 2 }, {});
    else await transport.requestAutopilotTurn?.({ interactionMode: 'autopilot', turn: 2 }, {});
    expect(responder).toHaveBeenCalledOnce();
  });

  it('passes the request through and returns the proposal unchanged', async () => {
    const transport = await resolveAgentBrowserProviderTransportV1(binding(await armGrant()));
    const signal = new AbortController().signal;
    const proposal = await transport?.requestTurn({ turn: 1 }, { planArmed: true, signal });

    expect(proposal).toEqual({ turn: 1 });
    expect(runTurn).toHaveBeenCalledWith({
      apiKey: STORED_KEY,
      planArmed: true,
      provider: 'openai',
      request: { turn: 1 },
      signal,
    });
  });

  it('routes an Autopilot turn through the counted responder and preserves its count', async () => {
    const resolved = await resolveAgentBrowserProviderTransportV1(binding(await armGrant()));
    const result = await resolved?.requestAutopilotTurn?.({ interactionMode: 'autopilot', turn: 1 }, {});
    expect(result).toEqual({ proposal: { turn: 1 }, providerRequestCount: 1 });
    expect(runAutopilotTurn).toHaveBeenCalledWith({
      apiKey: STORED_KEY,
      provider: 'openai',
      request: { interactionMode: 'autopilot', turn: 1 },
      signal: undefined,
    });
    expect(runTurn).not.toHaveBeenCalled();
  });

  it('preserves a known counted Autopilot failure', async () => {
    const resolved = await resolveAgentBrowserProviderTransportV1(binding(await armGrant()));
    runAutopilotTurn.mockResolvedValue({ code: 'rate-limited', ok: false, providerRequestCount: 2 });
    await expect(resolved?.requestAutopilotTurn?.({ interactionMode: 'autopilot' }, {}))
      .rejects.toMatchObject({ code: 'rate-limited', providerRequestCount: 2 });
  });

  it('reports zero only for a known pre-dispatch Autopilot key failure', async () => {
    const resolved = await resolveAgentBrowserProviderTransportV1(binding(await armGrant()));
    getProviderKey.mockResolvedValue(null);
    await expect(resolved?.requestAutopilotTurn?.({ interactionMode: 'autopilot' }, {}))
      .rejects.toMatchObject({ code: 'companion-unavailable', providerRequestCount: 0 });
    expect(runAutopilotTurn).not.toHaveBeenCalled();
  });

  it('re-reads the key every turn so a forgotten key stops the next one', async () => {
    const transport = await resolveAgentBrowserProviderTransportV1(binding(await armGrant()));
    await transport?.requestTurn({ turn: 1 }, {});
    getProviderKey.mockResolvedValue(null);

    await expect(transport?.requestTurn({ turn: 2 }, {})).rejects.toBeInstanceOf(
      AgentCompanionFailureError,
    );
    // Zero bytes sent for the refused turn: the transport was never called.
    expect(runTurn).toHaveBeenCalledTimes(1);
  });

  it('spends one allowance per turn and fails closed when it runs out', async () => {
    const transport = await resolveAgentBrowserProviderTransportV1(binding(await armGrant(2)));
    await transport?.requestTurn({ turn: 1 }, {});
    await transport?.requestTurn({ turn: 2 }, {});

    await expect(transport?.requestTurn({ turn: 3 }, {})).rejects.toMatchObject({
      code: 'companion-unavailable',
    });
    expect(runTurn).toHaveBeenCalledTimes(2);
  });

  it('never refunds an allowance a failed dispatch already spent', async () => {
    // Once the request is in flight the operator cannot un-send it, so a
    // transport failure must not hand the turn back as if nothing happened.
    const transport = await resolveAgentBrowserProviderTransportV1(binding(await armGrant(1)));
    runTurn.mockResolvedValue({ ok: false, code: 'rate-limited', providerRequestCount: 1 });

    await expect(transport?.requestTurn({ turn: 1 }, {})).rejects.toMatchObject({
      code: 'rate-limited',
    });
    await expect(transport?.requestTurn({ turn: 2 }, {})).rejects.toMatchObject({
      code: 'companion-unavailable',
    });
    expect(runTurn).toHaveBeenCalledTimes(1);
  });

  it('re-throws every closed transport code unchanged', async () => {
    for (const code of [
      'invalid-request', 'invalid-plan', 'provider-request-failed',
      'provider-unavailable', 'rate-limited', 'timeout',
    ] as const) {
      const transport = await resolveAgentBrowserProviderTransportV1(binding(await armGrant(1)));
      runTurn.mockResolvedValue({ ok: false, code, providerRequestCount: 1 });
      await expect(transport?.requestTurn({ turn: 1 }, {})).rejects.toMatchObject({ code });
    }
  });

  it('holds no key material on the binding it returns', async () => {
    const transport = await resolveAgentBrowserProviderTransportV1(binding(await armGrant()));
    expect(JSON.stringify(transport)).not.toContain(STORED_KEY);
    expect(transport?.model).toEqual(expect.any(String));
    expect(transport?.provider).toBe('openai');
  });
});
