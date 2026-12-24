import { Buffer } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { parseGeneralImageModelReceipt, parseGeneralImageModelRoutingPolicy } from '@/lib/automation/generalImage/modelRouting';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageModelRoute } from '@/lib/automation/generalImage/types';
import { CODEX_CLI_INACTIVITY_TIMEOUT_MS, CODEX_CLI_USAGE_LIMIT, createCodexCliGeneralImageProviderBackend, createCodexCliRoutingPolicy, type CodexCliGeneralImageProviderOptions, type CodexCliTurnDiagnostic } from './codexCliProvider';
import { admitCodexStream, projectCodexRequest } from './codexCliProtocol';
import { CodexCliCleanupUncertainError, runCodexCliProcess, verifyCodexExecutable, type CodexProcessResult, type VerifiedClaudeExecutable } from './codexCliProcess';
import { CODEX_APP_SERVER_PROFILE, CodexAppServerRunner, codexAppServerAuthFile, type CodexAppServerReceipt, type CodexAppServerResult } from './codexAppServerProcess';

vi.mock('./codexCliProtocol', async importOriginal => { const actual = await importOriginal<typeof import('./codexCliProtocol')>(); return { ...actual, projectCodexRequest: vi.fn(actual.projectCodexRequest), admitCodexStream: vi.fn(actual.admitCodexStream) }; });
vi.mock('./codexCliProcess', async importOriginal => ({ ...await importOriginal<typeof import('./codexCliProcess')>(), verifyCodexExecutable: vi.fn(), runCodexCliProcess: vi.fn() }));
vi.mock('./codexAppServerProcess', async importOriginal => ({ ...await importOriginal<typeof import('./codexAppServerProcess')>(), codexAppServerAuthFile: vi.fn() }));

const MODEL = 'gpt-6.2-sol';
const policy = createCodexCliRoutingPolicy();
const identity: VerifiedClaudeExecutable = { path: '/fixture/codex', requestedPath: '/fixture/codex', identity: 'fixture' };
const request: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: 'planner', routingPolicyId: policy.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 210_000, planAllowed: true,
  goal: 'Recolor the chair', assets: [{ id: 'source', name: 'source', role: 'source', width: 1, height: 1 }], journal: [], previews: [], feedback: '', shareEvidence: false, remainingInspections: 4, observations: [], userDirections: [], previousProgram: null, remainingExperiments: 8, imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Recolor the chair.', status: 'open' }], step: 1,
};
const finish = { proposal: { kind: 'finish', outcome: 'partial', summary: 'Need more evidence.', unmet: ['chair detail'] } };
function stream(answer: unknown = finish, _model = MODEL, usage: Record<string, number> = { input_tokens: 360, output_tokens: 10, cached_input_tokens: 300 }): Uint8Array {
  return Buffer.from([{ type: 'thread.started', thread_id: 'fixture' }, { type: 'turn.started' }, { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(answer) } }, { type: 'turn.completed', usage }].map(frame => JSON.stringify(frame)).join('\n'));
}
const processReceipt = { pid: 7, exitCode: 0, seconds: 1, stdoutBytes: 1, stderrBytes: 0, lastMessageBytes: 1, signalFailures: 0, groupAbsent: true, workspaceRemoved: true, retainedWorkspace: null, failure: null } as const;
const success = (stdout: Uint8Array = stream()): CodexProcessResult => ({ stdout, lastMessage: Buffer.from(JSON.parse(Buffer.from(stdout).toString().split('\n')[2]).item.text) , receipt: processReceipt });
const warmReceipt: CodexAppServerReceipt = {
  ...processReceipt, transport: 'app-server', dispatched: true, cacheRouteReused: true, protocolFailure: null, upstreamRetries: {},
  groupAbsent: null, workspaceRemoved: null, exitCode: null,
};
function warmFailure(overrides: Partial<CodexAppServerReceipt> = {}): CodexAppServerResult {
  const receipt: CodexAppServerReceipt = {
    ...warmReceipt, dispatched: false, cacheRouteReused: false, groupAbsent: true, workspaceRemoved: true,
    failure: 'protocol-error', protocolFailure: { category: 'rpc-error', rpc: 'thread/fork' }, ...overrides,
  };
  return { receipt, stdout: new Uint8Array(), lastMessage: new Uint8Array() };
}
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
const backend = (options: Partial<CodexCliGeneralImageProviderOptions> = {}) => createCodexCliGeneralImageProviderBackend({ executablePath: '/fixture/codex', workerId: 'worker', ...options });
const turn = (role: 'planner' | 'critic', route: GeneralImageModelRoute, value: GeneralImageModelRequest = request) => ({ ...value, role, routing: { route, reason: route } }) as unknown as GeneralImageModelRequest;
const signal = () => new AbortController().signal;
beforeEach(() => { vi.mocked(verifyCodexExecutable).mockResolvedValue(identity); vi.mocked(runCodexCliProcess).mockResolvedValue(success()); vi.mocked(codexAppServerAuthFile).mockResolvedValue(null); });
afterEach(() => { vi.restoreAllMocks(); vi.resetAllMocks(); });

describe('Codex CLI routing policy', () => {
  it('uses the verified app server for 0.169 with native file auth and keeps the same proposal and receipt', async () => {
    vi.mocked(codexAppServerAuthFile).mockResolvedValue('/fixture/auth.json');
    const runWarm = vi.spyOn(CodexAppServerRunner.prototype, 'run').mockResolvedValue({ ...success(), receipt: warmReceipt });
    const observe = vi.fn();
    const provider = backend({ executableProfile: CODEX_APP_SERVER_PROFILE, onDiagnostic: observe });
    try {
      const answer = await provider.propose(request, signal());
      expect(runWarm).toHaveBeenCalledOnce();
      expect(runWarm).toHaveBeenCalledWith(expect.objectContaining({ executable: identity, role: 'planner', authFile: '/fixture/auth.json' }), expect.anything());
      expect(runCodexCliProcess).not.toHaveBeenCalled();
      expect(answer.proposal).toEqual(finish.proposal);
      expect(answer.receipt.usage).toMatchObject({ cachedInputTokens: 300, estimatedCostMicros: 0 });
      expect(observe).toHaveBeenCalledWith(expect.objectContaining({ process: expect.objectContaining({ transport: 'app-server', cacheRouteReused: true }) }));
    } finally {
      runWarm.mockRestore();
      await provider.close?.();
    }
  });

  it('falls back to the same verified subscription after the warm restart fails, then tries warm on the next turn', async () => {
    const authFile = '/fixture/auth.json';
    vi.mocked(codexAppServerAuthFile).mockResolvedValue(authFile);
    const first = warmFailure({ dispatched: true, protocolFailure: { category: 'process-close' } });
    const second = { ...warmFailure(), restartAfter: first.receipt };
    const runWarm = vi.spyOn(CodexAppServerRunner.prototype, 'run').mockResolvedValueOnce(second)
      .mockResolvedValueOnce({ ...success(), receipt: warmReceipt });
    vi.mocked(runCodexCliProcess).mockImplementationOnce(async input => {
      input.beforeDispatch?.();
      return success();
    });
    const observe = vi.fn();
    const beforeDispatch = vi.fn();
    const provider = backend({ onDiagnostic: observe, beforeDispatch });
    try {
      await expect(provider.propose(request, signal())).resolves.toMatchObject({ proposal: finish.proposal, receipt: { usage: { estimatedCostMicros: 0 } } });
      expect(runWarm).toHaveBeenCalledOnce();
      expect(runCodexCliProcess).toHaveBeenCalledOnce();
      expect(runCodexCliProcess).toHaveBeenCalledWith(expect.objectContaining({
        executable: identity, authFile, beforeDispatch: expect.any(Function), model: MODEL, effort: 'low', serviceTier: 'fast',
        prompt: runWarm.mock.calls[0]![0].prompt, deadline: runWarm.mock.calls[0]![0].deadline,
      }), expect.anything());
      expect(beforeDispatch).toHaveBeenCalledOnce();
      expect(observe).toHaveBeenCalledWith(expect.objectContaining({
        stage: 'validated', process: processReceipt,
        appServerFailures: [
          { failure: 'protocol-error', dispatched: true, protocolFailure: { category: 'process-close' } },
          { failure: 'protocol-error', dispatched: false, protocolFailure: { category: 'rpc-error', rpc: 'thread/fork' } },
        ],
      }));
      await expect(provider.propose(request, signal())).resolves.toMatchObject({ proposal: finish.proposal });
      expect(runWarm).toHaveBeenCalledTimes(2);
      expect(runCodexCliProcess).toHaveBeenCalledOnce();
    } finally { await provider.close?.(); }
  });

  it.each([
    { label: 'dispatch guard refusal', overrides: { protocolFailure: { category: 'dispatch-guard' } } },
    { label: 'uncertain cleanup', overrides: { failure: 'cleanup-uncertain', workspaceRemoved: false } },
  ] as const)('keeps the reservation and refuses fallback after $label', async ({ overrides }) => {
    vi.mocked(codexAppServerAuthFile).mockResolvedValue('/fixture/auth.json');
    vi.spyOn(CodexAppServerRunner.prototype, 'run').mockResolvedValue({
      ...warmFailure(overrides), restartAfter: warmFailure({ dispatched: true }).receipt,
    });
    const provider = backend();
    try {
      await expect(provider.propose(request, signal())).rejects.toMatchObject({ reason: 'provider-refused', receipt: { reservedMicros: 1000, usage: null } });
      expect(runCodexCliProcess).not.toHaveBeenCalled();
    } finally { await provider.close?.(); }
  });

  it('keeps Stop ahead of an otherwise eligible fallback', async () => {
    const controller = new AbortController();
    vi.mocked(codexAppServerAuthFile).mockResolvedValue('/fixture/auth.json');
    const result = warmFailure();
    vi.spyOn(CodexAppServerRunner.prototype, 'run').mockImplementation(async () => {
      controller.abort();
      return { ...result, restartAfter: result.receipt };
    });
    const provider = backend();
    try {
      await expect(provider.propose(request, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
      expect(runCodexCliProcess).not.toHaveBeenCalled();
    } finally { await provider.close?.(); }
  });

  it.each([
    ['reconnecting 403', { serverError: 'responseStreamDisconnected', httpStatus: 403, serverWillRetry: true }, 'provider-unavailable'],
    ['terminal authorization 403', { serverError: 'responseStreamDisconnected', httpStatus: 403, serverWillRetry: false }, 'provider-auth'],
    ['upstream 503', { serverError: 'serverOverloaded', httpStatus: 503 }, 'provider-unavailable'],
    ['billing 402', { httpStatus: 402 }, 'provider-quota'],
  ] as const)('carries the closed app-server refusal cause for %s', async (_label, detail, refusalCause) => {
    vi.mocked(codexAppServerAuthFile).mockResolvedValue('/fixture/auth.json');
    vi.spyOn(CodexAppServerRunner.prototype, 'run').mockResolvedValue(warmFailure({
      dispatched: true, protocolFailure: { category: 'error', ...detail },
    }));
    const provider = backend({ executableProfile: CODEX_APP_SERVER_PROFILE });
    try {
      await expect(provider.propose(request, signal())).rejects.toMatchObject({
        reason: 'provider-refused', refusalCause, receipt: { taskId: request.taskId, usage: null },
      });
      expect(runCodexCliProcess).not.toHaveBeenCalled();
    } finally { await provider.close?.(); }
  });

  it.each([true, false])('aborts and waits for an active exec fallback on close (cleanup confirmed: %s)', async groupAbsent => {
    vi.mocked(codexAppServerAuthFile).mockResolvedValue('/fixture/auth.json');
    const result = warmFailure(), started = deferred<void>(), collected = deferred<CodexProcessResult>();
    const onAbort = vi.fn();
    vi.spyOn(CodexAppServerRunner.prototype, 'run').mockResolvedValue({ ...result, restartAfter: result.receipt });
    vi.mocked(runCodexCliProcess).mockImplementationOnce(async (_, activeSignal) => {
      activeSignal.addEventListener('abort', onAbort, { once: true });
      started.resolve();
      return collected.promise;
    });
    const provider = backend();
    const proposal = expect(provider.propose(request, signal())).rejects.toMatchObject({ name: 'AbortError' });
    await started.promise;
    const closed = vi.fn();
    const closing = provider.close!().then(() => closed(null), (error: unknown) => closed(error));
    await Promise.resolve();
    expect(onAbort).toHaveBeenCalledOnce();
    expect(closed).not.toHaveBeenCalled();
    collected.resolve({ ...success(), receipt: { ...processReceipt, groupAbsent } });
    await Promise.all([proposal, closing]);
    expect(closed).toHaveBeenCalledExactlyOnceWith(groupAbsent ? null : expect.objectContaining({ message: 'The Codex CLI process could not be collected.' }));
  });

  it('is admitted by the shared policy parser with Opus on every route and nominal ceilings', () => {
    expect(parseGeneralImageModelRoutingPolicy(policy)).toEqual(policy);
    expect(policy).toMatchObject({ plannerProvider: 'codex-cli', plannerAdapterRevision: 'codex-cli-exec-json-v1', maxInputTokens: 64_000, maxOutputTokens: 8192 });
    for (const route of ['routine', 'repair', 'critic', 'expert-critic'] as const) expect(policy[route]).toEqual({ model: MODEL, maxCostMicrosPerCall: 1000 });
    expect(parseGeneralImageModelRoutingPolicy({ ...policy, plannerAdapterRevision: 'gemini-generate-content-v1' })).toBeNull();
  });
  it('binds per-route model overrides into the policy identity and refuses unreviewed configuration', () => {
    const custom = createCodexCliRoutingPolicy({ routes: { critic: { model: 'gpt-fixture-critic' } } });
    expect(custom.critic.model).toBe('gpt-fixture-critic'); expect(custom.policyId).not.toBe(policy.policyId);
    expect(() => createCodexCliRoutingPolicy({ routes: { routine: { model: 'claude-bad' } } })).toThrow();
    expect(() => createCodexCliRoutingPolicy({ routes: { routine: { effort: 'max' as never } } })).toThrow();
    expect(() => backend({ executablePath: 'codex' })).toThrow('absolute');
  });
});

describe('Codex CLI planner/critic backend with injected process results', () => {
  it('reports the codex-cli provider and its policy once the pinned executable verifies', async () => {
    const status = await backend().status(signal());
    expect(status).toMatchObject({ runtime: 'ready', provider: 'codex-cli', model: MODEL, providerReady: true, imageService: null, modelRouting: policy });
    vi.mocked(verifyCodexExecutable).mockRejectedValueOnce(new Error('profile'));
    expect((await backend().status(signal())).providerReady).toBe(false);
  });
  it('returns the shared-validated proposal with a $0 receipt the shared parser admits and records the CLI cost as telemetry', async () => {
    const observer = vi.fn<(value: CodexCliTurnDiagnostic) => void>();
    const result = await backend({ onDiagnostic: observer }).propose(request, signal());
    expect(result.proposal).toEqual(finish.proposal);
    expect(result.receipt).toEqual({ taskId: 'task-1', intentEpoch: 0, policyId: policy.policyId, route: 'routine', model: MODEL, reservedMicros: 1000, usage: { inputTokens: 360, outputTokens: 10, cachedInputTokens: 300, cacheWriteTokens: 0, estimatedCostMicros: 0 } });
    expect(parseGeneralImageModelReceipt(result.receipt)).toEqual(result.receipt);
    expect(observer.mock.calls[0]![0]).toMatchObject({ stage: 'validated', delivery: 'pending', route: 'routine', effort: 'low', chargedMicros: 0 });
    expect(Object.isFrozen(observer.mock.calls[0]![0])).toBe(true);
    const call = vi.mocked(runCodexCliProcess).mock.calls[0]![0];
    expect(call).toMatchObject({ model: MODEL, effort: 'low', serviceTier: 'fast', executable: identity });
  });
  it('forwards explicit serviceTier default or fast to the process runner and refuses invalid tiers', async () => {
    await backend({ serviceTier: 'default' }).propose(request, signal());
    expect(vi.mocked(runCodexCliProcess).mock.calls[0]![0]).toMatchObject({ serviceTier: 'default' });
    await backend({ serviceTier: 'fast' }).propose(request, signal());
    expect(vi.mocked(runCodexCliProcess).mock.calls[1]![0]).toMatchObject({ serviceTier: 'fast' });
    expect(() => backend({ serviceTier: 'turbo' as never })).toThrow();
  });
  it('defaults planner and routine critic routes to low effort and expert-critic to medium, and honours per-route overrides', async () => {
    const provider = backend();
    await provider.propose(turn('planner', 'routine'), signal()).catch(() => null);
    await provider.propose(turn('planner', 'repair'), signal()).catch(() => null);
    await provider.propose(turn('critic', 'critic'), signal()).catch(() => null);
    await provider.propose(turn('critic', 'expert-critic'), signal()).catch(() => null);
    expect(vi.mocked(runCodexCliProcess).mock.calls.map(([input]) => [input.model, input.effort])).toEqual([[MODEL, 'low'], [MODEL, 'low'], [MODEL, 'low'], [MODEL, 'medium']]);
    vi.mocked(runCodexCliProcess).mockClear();
    const routes = { 'expert-critic': { model: 'gpt-fixture-expert', effort: 'high' } } as const;
    const custom = createCodexCliRoutingPolicy({ routes });
    vi.mocked(runCodexCliProcess).mockResolvedValueOnce(success(stream(finish, 'gpt-fixture-expert')));
    const result = await backend({ routes }).propose(turn('critic', 'expert-critic', { ...request, routingPolicyId: custom.policyId }), signal()).catch((error: unknown) => error);
    expect(vi.mocked(runCodexCliProcess).mock.calls[0]![0]).toMatchObject({ model: 'gpt-fixture-expert', effort: 'high' });
    // A planner-shaped answer on a critic route is the shared validator's repairable wrong-role, still carrying the turn receipt.
    expect(result).toBeInstanceOf(GeneralImageModelTurnError); expect((result as GeneralImageModelTurnError).reason).toBe('wrong-role');
    expect((result as GeneralImageModelTurnError).receipt).toMatchObject({ route: 'expert-critic', model: 'gpt-fixture-expert', usage: { estimatedCostMicros: 0 } });
  });
  it('changes effort only for the typed plan turn and leaves its legacy fallback at routine effort', async () => {
    const provider = backend({ operationPlanEffort: 'medium' });
    const size = { width: 1, height: 1 };
    const typed = { ...request, shareEvidence: true, planAllowed: false,
      operationScene: { native: size, working: size, backdrop: 'uncertain', subject: null, tilt: null,
        corners: [], logoReference: false, upscale: false } } satisfies GeneralImageModelRequest;
    vi.mocked(runCodexCliProcess).mockResolvedValueOnce(success(stream({ proposal: { kind: 'operation-cannot' } })));
    await provider.propose(typed, signal());
    await provider.propose(request, signal());
    expect(vi.mocked(runCodexCliProcess).mock.calls.map(([input]) => input.effort)).toEqual(['medium', 'low']);
  });
  it.each([
    ['another policy', { ...request, routingPolicyId: 'f'.repeat(64) }],
    ['a planner on a critic route', turn('planner', 'critic')],
    ['a critic on a planner route', turn('critic', 'routine')],
    ['a budget below the route ceiling', { ...request, maxModelCostMicros: 999 }],
  ])('refuses %s before any process starts', async (_name, value) => {
    await expect(backend().propose(value as GeneralImageModelRequest, signal())).rejects.toMatchObject({ reason: 'provider-refused' });
    expect(runCodexCliProcess).not.toHaveBeenCalled();
  });
  it('names an exhausted task allowance as the cause a person can act on', async () => {
    await expect(backend().propose({ ...request, maxModelCostMicros: 999 }, signal())).rejects.toMatchObject({ reason: 'provider-refused', refusalCause: 'allowance-exhausted' });
  });
  it('digests the executable once and leaves the per-dispatch identity recheck to the process owner', async () => {
    const provider = backend();
    await provider.status(signal()); await provider.propose(request, signal()); await provider.propose(request, signal());
    expect(verifyCodexExecutable).toHaveBeenCalledTimes(1); expect(runCodexCliProcess).toHaveBeenCalledTimes(2);
  });
  it('retries once on invalid-proposal with the exact validation error fed back to the planner', async () => {
    vi.mocked(runCodexCliProcess)
      .mockResolvedValueOnce(success(stream({ proposal: { ...finish.proposal, summary: '' } })))
      .mockResolvedValueOnce(success(stream(finish)));
    const result = await backend().propose(request, signal());
    expect(result.proposal).toEqual(finish.proposal);
    expect(result.receipt).toMatchObject({ proposalDiagnostics: [{ path: 'proposal', reason: 'invalid-structure' }] });
    expect(runCodexCliProcess).toHaveBeenCalledTimes(2);
    const firstPrompt = vi.mocked(runCodexCliProcess).mock.calls[0]![0].prompt;
    const retryPrompt = vi.mocked(runCodexCliProcess).mock.calls[1]![0].prompt;
    expect(vi.mocked(runCodexCliProcess).mock.calls[0]![0].baseInstructions).toContain('Do not run commands');
    expect(vi.mocked(runCodexCliProcess).mock.calls[1]![0].baseInstructions).toBe(vi.mocked(runCodexCliProcess).mock.calls[0]![0].baseInstructions);
    expect(firstPrompt).not.toContain('finish proposal does not parse');
    expect(retryPrompt).toContain('finish proposal does not parse');
  });
  it.each([
    {
      name: 'fixed square and subject with expansion',
      rejected: { width: 1000, height: 1000, square: true, margin: null, marginPixels: null,
        subject: { pick: 1 }, expand: { left: 128, top: 137, right: 134, bottom: 125 } },
      repaired: { width: 0, height: 0, square: true, margin: 0.12, marginPixels: 0, subject: { pick: 1 }, expand: null },
    },
    {
      name: 'square switch with explicit expansion',
      rejected: { width: 0, height: 0, square: true, margin: null, marginPixels: null,
        subject: null, expand: { left: 87, top: 82, right: 87, bottom: 92 } },
      repaired: { width: 0, height: 0, square: false, margin: null, marginPixels: null,
        subject: null, expand: { left: 87, top: 82, right: 87, bottom: 92 } },
    },
  ])('replays the captured first-turn frame conflict: $name', async ({ rejected, repaired }) => {
    const size = { width: 1000, height: 1000 };
    const frameRequest: GeneralImageModelRequest = {
      ...request, planAllowed: false, goal: 'Center the product in a square frame while retaining its logo.',
      assets: [{ ...request.assets[0]!, ...size }],
      layerProgram: { mode: 'plan', refusedRungs: [], scene: {
        native: size, working: size, backdrop: 'plain', subject: { x: 200, y: 50, width: 500, height: 850 },
        tilt: null, corners: ['bottom-right'], logoReference: false, upscale: false,
        parts: [{ pick: 1, id: 'subject', kind: 'product', label: 'Product', reliable: true,
          box: { left: 2000, top: 500, right: 7000, bottom: 9000 } }],
      } },
    };
    const plan = (frame: typeof rejected | typeof repaired) => ({ proposal: {
      kind: 'layer-program-plan', queries: [], pre: [], post: [], summary: frameRequest.goal,
      intent: [{ id: 'frame', layerId: 'reframe', say: frameRequest.goal }],
      reframe: { kind: 'frame', ...frame, padding: [255, 255, 255] },
    } });
    vi.mocked(runCodexCliProcess).mockResolvedValueOnce(success(stream(plan(rejected))))
      .mockResolvedValueOnce(success(stream(plan(repaired))));
    const result = await backend().propose(frameRequest, signal());
    expect(runCodexCliProcess).toHaveBeenCalledTimes(2);
    expect(vi.mocked(runCodexCliProcess).mock.calls[1]![0].prompt)
      .toContain('reframe.expand incompatible with subject, dimensions, square or margins');
    expect(result.proposal.kind).toBe('layer-program-plan');
    expect(result.receipt.proposalDiagnostics).toEqual([{ path: 'proposal.reframe.expand', reason: 'incompatible-fields' }]);
    expect(parseGeneralImageModelReceipt(result.receipt)).toEqual(result.receipt);
    expect(result.receipt.usage?.estimatedCostMicros).toBe(0);
  });

  it('asks the planner to move a rejected studio shadow before framing and admits that retry', async () => {
    const size = { width: 101, height: 107 };
    const studioRequest: GeneralImageModelRequest = {
      ...request, planAllowed: false, goal: 'Frame the product and ground it with a studio shadow.',
      assets: [{ ...request.assets[0]!, ...size }],
      layerProgram: { mode: 'plan', refusedRungs: [], scene: {
        native: size, working: size, backdrop: 'plain', subject: { x: 21, y: 22, width: 60, height: 51 },
        tilt: null, corners: [], logoReference: false, upscale: false,
        parts: [{ id: 'backdrop', kind: 'backdrop', label: 'Studio backdrop', reliable: true,
          box: { left: 0, top: 0, right: 10_000, bottom: 10_000 } }],
      } },
    };
    const shadow = { id: 'shadow', kind: 'patch', where: { part: 'backdrop' }, detail: 'none',
      source: { op: 'studio-shadow', params: { light: 'top-front', strength: 0.5 } } };
    const plan = {
      kind: 'layer-program-plan', queries: [], pre: [], post: [shadow], summary: studioRequest.goal,
      reframe: { kind: 'frame', width: 120, height: 120, square: true, margin: 0.1, marginPixels: null, padding: 'auto' },
      intent: [{ id: 'contact', layerId: shadow.id, say: 'Ground the product.' }],
    };
    const corrected = { ...plan, pre: [shadow], post: [] };
    vi.mocked(runCodexCliProcess)
      .mockResolvedValueOnce(success(stream({ proposal: plan })))
      .mockResolvedValueOnce(success(stream({ proposal: corrected })));
    await expect(backend().propose(studioRequest, signal())).resolves.toMatchObject({ proposal: corrected });
    expect(runCodexCliProcess).toHaveBeenCalledTimes(2);
    expect(vi.mocked(runCodexCliProcess).mock.calls[1]![0].prompt)
      .toMatch(/studio-shadow.*before reframe.*\bpre\b/);
  });
  it('retains the first rejection when its repair process fails before admission', async () => {
    vi.mocked(runCodexCliProcess)
      .mockResolvedValueOnce(success(stream({ proposal: { ...finish.proposal, summary: '' } })))
      .mockResolvedValueOnce({ stdout: new Uint8Array(), lastMessage: new Uint8Array(), receipt: { ...processReceipt, exitCode: 1 } });
    await expect(backend().propose(request, signal())).rejects.toMatchObject({ reason: 'provider-refused',
      receipt: { proposalDiagnostics: [{ path: 'proposal', reason: 'invalid-structure' }] } });
    expect(runCodexCliProcess).toHaveBeenCalledTimes(2);
  });

  it('returns a repairable shared-validator refusal with the turn receipt after the invalid-proposal retry also fails', async () => {
    const invalid = success(stream({ proposal: { ...finish.proposal, summary: '' } }));
    vi.mocked(runCodexCliProcess).mockResolvedValueOnce(invalid).mockResolvedValueOnce(invalid);
    const error = await backend().propose(request, signal()).catch((value: unknown) => value) as GeneralImageModelTurnError;
    expect(runCodexCliProcess).toHaveBeenCalledTimes(2);
    expect(error.reason).toBe('invalid-proposal'); expect(error.receipt?.usage?.inputTokens).toBe(360); expect(parseGeneralImageModelReceipt(error.receipt)).not.toBeNull();
  });
  it('feeds back capability-refusal details on invalid-proposal retry and skips retry when no deadline room remains', async () => {
    const disallowed = { proposal: { kind: 'inspect', views: [{ assetId: 'source', rect: { x: 0, y: 0, width: 1, height: 1 } }] } };
    vi.mocked(runCodexCliProcess)
      .mockResolvedValueOnce(success(stream(disallowed)))
      .mockResolvedValueOnce(success(stream(finish)));
    const recovered = await backend().propose(request, signal());
    expect(recovered.proposal).toEqual(finish.proposal);
    expect(vi.mocked(runCodexCliProcess).mock.calls[1]![0].prompt).toContain("inspect proposal is not allowed by this request's capabilities");
    vi.mocked(runCodexCliProcess).mockClear();
    vi.mocked(runCodexCliProcess).mockResolvedValueOnce(success(stream(disallowed)));
    await expect(backend().propose(request, signal(), Date.now() + 4_500)).rejects.toMatchObject({ reason: 'invalid-proposal' });
    expect(runCodexCliProcess).toHaveBeenCalledTimes(1);
  });
  it('feeds back the specific layer-program repair rejection on retry instead of the generic capability text', async () => {
    const size = { width: 120, height: 90 };
    const paint = { id: 'paint', kind: 'patch', source: { inpaint: 'lama' }, where: { pick: 1 }, detail: 'none' };
    const later = { ...paint, id: 'later', where: { pick: 2 } };
    const doubt = { layerId: 'paint', primitive: 'surface', about: 'what', box: null, from: 'review', gating: true, note: 'Disrupted texture.' };
    const repairRequest = {
      ...request, planAllowed: false, goal: 'Remove the marks.', assets: [{ ...request.assets[0]!, ...size }],
      layerProgram: { mode: 'repair', refusedRungs: [], scene: {
        native: size, working: size, backdrop: 'plain', subject: null, tilt: null, corners: [], logoReference: false, upscale: false,
        inpaintLamaAvailable: true,
        parts: [
          { pick: 1, id: 'door', kind: 'product', label: 'Door', reliable: true, box: { left: 0, top: 0, right: 5000, bottom: 10_000 } },
          { pick: 2, id: 'panel', kind: 'product', label: 'Panel', reliable: true, box: { left: 5000, top: 0, right: 10_000, bottom: 10_000 } },
        ],
      }, currentProgram: {
        programId: 'repair', sourceSha256: 'b'.repeat(64), steerEpoch: 0, attempts: [], reframe: null, post: [],
        intent: [{ id: 'remove', layerId: 'paint', say: 'Remove the mark.' }],
        queries: [{ id: 'shared', query: { kind: 'find', noun: 'Cabinet door', count: 'one' } }],
        pre: [paint, later],
      }, repair: {
        targetLayerId: 'paint', doubt, openFindingId: 'f1', triedRungs: [], frozenLayerIds: [], replayLayerIds: ['later'],
        openFindings: [{ findingId: 'f1', targetLayerId: 'paint', doubt }, { findingId: 'f2', targetLayerId: 'later', doubt: { ...doubt, layerId: 'later' } }],
      } },
    } as unknown as GeneralImageModelRequest;
    const cannot = { findingId: 'f1', decision: 'cannot', reason: 'The detail is missing.' };
    const operation = { reframe: null, replacementLayers: [{ ...later, source: { fill: 'match-ring' } }] };
    const changed = { kind: 'layer-program-repair-findings', summary: 'Repair the panel.', decisions: [cannot, {
      findingId: 'f2', decision: 'fix-with-operation',
      operation: { ...operation, queries: [{ id: 'shared', query: { kind: 'find', noun: 'Label', count: 'one' } }] },
    }] };
    const corrected = { ...changed, decisions: [cannot, { findingId: 'f2', decision: 'fix-with-operation', operation: { ...operation, queries: [] } }] };
    vi.mocked(runCodexCliProcess)
      .mockResolvedValueOnce(success(stream({ proposal: changed })))
      .mockResolvedValueOnce(success(stream({ proposal: corrected })));
    await expect(backend().propose(repairRequest, signal())).resolves.toMatchObject({ proposal: corrected });
    expect(runCodexCliProcess).toHaveBeenCalledTimes(2);
    const retryPrompt = vi.mocked(runCodexCliProcess).mock.calls[1]![0].prompt;
    expect(retryPrompt).toContain('changed existing query shared; use a fresh query id');
    expect(retryPrompt).not.toContain("is not allowed by this request's capabilities");
  });
  it('refuses a turn whose reported usage exceeds the policy token limits', async () => {
    vi.mocked(runCodexCliProcess).mockResolvedValueOnce(success(stream(finish, MODEL, { input_tokens: 64_001, output_tokens: 1 })));
    await expect(backend().propose(request, signal())).rejects.toMatchObject({ reason: 'provider-refused', receipt: { usage: null } });
  });
  it('says once that the CLI reached its usage limit when the CLI reports that, and nothing for another failure', async () => {
    const said = vi.fn();
    const failed = (usageLimited: boolean) => ({ stdout: new Uint8Array(), lastMessage: new Uint8Array(), receipt: { ...processReceipt, exitCode: 1 }, ...(usageLimited ? { usageLimited: true as const } : {}) });
    vi.mocked(runCodexCliProcess).mockResolvedValueOnce(failed(true)).mockResolvedValueOnce(failed(true)).mockResolvedValueOnce(failed(false));
    const provider = backend({ onUnavailable: said });
    for (const refusalCause of ['provider-quota', 'provider-quota', null]) await expect(provider.propose(request, signal())).rejects.toMatchObject({ reason: 'provider-refused', refusalCause });
    expect(said.mock.calls).toEqual([[CODEX_CLI_USAGE_LIMIT]]);
  });
  it('reports a used-up quota in status without changing readiness, and clears it after a clean turn', async () => {
    vi.mocked(runCodexCliProcess).mockResolvedValueOnce({ stdout: new Uint8Array(), lastMessage: new Uint8Array(), receipt: { ...processReceipt, exitCode: 1 }, usageLimited: true as const });
    const provider = backend();
    expect(await provider.status(signal())).not.toHaveProperty('providerState');
    await expect(provider.propose(request, signal())).rejects.toMatchObject({ refusalCause: 'provider-quota' });
    const limited = await provider.status(signal());
    expect(limited.providerState?.kind).toBe('quota');
    expect(limited.providerReady).toBe(true);
    await provider.propose(request, signal());
    expect(await provider.status(signal())).not.toHaveProperty('providerState');
  });
  it('names a used-up plan with the reset Codex gave, and drops it from the status at that time', async () => {
    const NOW = Date.UTC(2026, 11, 1), until = NOW + 3_600_000;
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    vi.mocked(codexAppServerAuthFile).mockResolvedValue('/fixture/auth.json');
    const limited = warmFailure({ dispatched: true, protocolFailure: { category: 'error', serverError: 'usageLimitExceeded' } });
    const run = vi.spyOn(CodexAppServerRunner.prototype, 'run').mockResolvedValue({ ...limited, usageLimited: true, quotaExhausted: true, quotaResetsAtMs: until });
    const provider = backend({ executableProfile: CODEX_APP_SERVER_PROFILE });
    try {
      await expect(provider.propose(request, signal())).rejects.toMatchObject({ refusalCause: 'provider-quota', problem: { kind: 'usage-limit', tool: 'codex-cli', until } });
      expect((await provider.status(signal())).providerState).toEqual({ kind: 'quota', since: NOW, until });
      vi.setSystemTime(until);
      expect(await provider.status(signal())).not.toHaveProperty('providerState');
      // The same notice after its time says nothing about when the plan comes back.
      const error = await provider.propose(request, signal()).catch((value: unknown) => value) as GeneralImageModelTurnError;
      expect(error.problem).toEqual({ kind: 'usage-limit', tool: 'codex-cli' });
      expect(run).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); await provider.close?.(); }
  });
  it('does not pair an earlier quota with a status made unready by a failed executable check', async () => {
    vi.mocked(runCodexCliProcess)
      .mockResolvedValueOnce({ stdout: new Uint8Array(), lastMessage: new Uint8Array(), receipt: { ...processReceipt, exitCode: 1 }, usageLimited: true as const })
      .mockResolvedValueOnce({ stdout: new Uint8Array(), lastMessage: new Uint8Array(), receipt: { ...processReceipt, pid: null, exitCode: 1, failure: 'spawn-error' } });
    const provider = backend();
    await expect(provider.propose(request, signal())).rejects.toMatchObject({ refusalCause: 'provider-quota' });
    await expect(provider.propose(request, signal())).rejects.toThrow();
    vi.mocked(verifyCodexExecutable).mockRejectedValueOnce(new Error('profile'));
    const unready = await provider.status(signal());
    expect(unready.providerReady).toBe(false);
    expect(unready).not.toHaveProperty('providerState');
  });
  it('reports a permanent halt with no end time', async () => {
    vi.mocked(verifyCodexExecutable).mockRejectedValueOnce(new CodexCliCleanupUncertainError());
    const before = Date.now();
    const status = await backend().status(signal());
    expect(status.providerReady).toBe(false);
    expect(status.providerState).toMatchObject({ kind: 'halted' });
    expect(status.providerState).not.toHaveProperty('until');
    expect(status.providerState!.since).toBeGreaterThanOrEqual(before);
  });
  it('maps a nonzero exit to a provider refusal', async () => {
    vi.mocked(runCodexCliProcess).mockResolvedValueOnce({ stdout: new Uint8Array(), lastMessage: new Uint8Array(), receipt: { ...processReceipt, exitCode: 1 } });
    await expect(backend().propose(request, signal())).rejects.toMatchObject({ reason: 'provider-refused', receipt: { usage: null } });
  });
  it('forwards the 120 s inactivity watchdog without lowering the overall turn timeout and retries once on inactivity', async () => {
    expect(CODEX_CLI_INACTIVITY_TIMEOUT_MS).toBe(120_000);
    const inactive: CodexProcessResult = { stdout: new Uint8Array(), lastMessage: new Uint8Array(), receipt: { ...processReceipt, exitCode: null, failure: 'inactivity' } };
    vi.mocked(runCodexCliProcess).mockResolvedValueOnce(inactive).mockResolvedValueOnce(success());
    const before = performance.now();
    const recovered = await backend({ turnTimeoutMs: 600_000 }).propose(request, signal());
    expect(recovered.proposal).toEqual(finish.proposal);
    expect(runCodexCliProcess).toHaveBeenCalledTimes(2);
    const firstCall = vi.mocked(runCodexCliProcess).mock.calls[0]![0];
    expect(firstCall.inactivityTimeoutMs).toBe(120_000);
    expect(firstCall.deadline - before).toBeGreaterThan(590_000);
    vi.mocked(runCodexCliProcess).mockClear();
    vi.mocked(runCodexCliProcess).mockResolvedValueOnce(inactive).mockResolvedValueOnce(inactive);
    await expect(backend({ inactivityTimeoutMs: 60_000 }).propose(request, signal())).rejects.toMatchObject({ reason: 'provider-refused', detail: 'codex-cli:process:inactivity' });
    expect(runCodexCliProcess).toHaveBeenCalledTimes(2);
    expect(vi.mocked(runCodexCliProcess).mock.calls[0]![0].inactivityTimeoutMs).toBe(60_000);
  });
  it('latches uncertain cleanup and refuses later proposals or readiness', async () => {
    vi.mocked(runCodexCliProcess).mockResolvedValueOnce({ ...success(), receipt: { ...processReceipt, failure: 'cleanup-uncertain', workspaceRemoved: false, retainedWorkspace: '/fixture/owned' } });
    const provider = backend();
    await expect(provider.propose(request, signal())).rejects.toThrow();
    await expect(provider.propose(request, signal())).rejects.toMatchObject({ reason: 'model-provider-unavailable' });
    expect((await provider.status(signal())).providerReady).toBe(false);
    expect(runCodexCliProcess).toHaveBeenCalledTimes(1);
  });
  it('halts after uncertain version process collection', async () => {
    vi.mocked(verifyCodexExecutable).mockRejectedValueOnce(new CodexCliCleanupUncertainError());
    const provider = backend();
    await expect(provider.propose(request, signal())).rejects.toMatchObject({ reason: 'model-provider-unavailable' });
    expect((await provider.status(signal())).providerReady).toBe(false);
    await expect(provider.propose(request, signal())).rejects.toMatchObject({ reason: 'model-provider-unavailable' });
    expect(verifyCodexExecutable).toHaveBeenCalledTimes(1);
  });
  it('halts after status verification cleanup is uncertain', async () => {
    vi.mocked(verifyCodexExecutable).mockRejectedValueOnce(new CodexCliCleanupUncertainError());
    const provider = backend(); expect((await provider.status(signal())).providerReady).toBe(false);
    await expect(provider.propose(request, signal())).rejects.toMatchObject({ reason: 'model-provider-unavailable' });
    expect(verifyCodexExecutable).toHaveBeenCalledTimes(1);
  });
  it('preserves the verification cleanup halt when Stop wins', async () => {
    const controller = new AbortController();
    vi.mocked(verifyCodexExecutable).mockImplementationOnce(async () => { controller.abort(); throw new CodexCliCleanupUncertainError(); });
    const provider = backend(); await expect(provider.propose(request, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    await expect(provider.propose(request, signal())).rejects.toMatchObject({ reason: 'model-provider-unavailable' });
  });
  it('honours Stop from the observer before the caller receives a proposal', async () => {
    const controller = new AbortController();
    await expect(backend({ onDiagnostic: () => controller.abort() }).propose(request, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });
  it('isolates observer rejection', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      await expect(backend({ onDiagnostic: () => Promise.reject(new Error('fixture-observer')) }).propose(request, signal())).resolves.toMatchObject({ proposal: { kind: 'finish' } });
      await new Promise(resolve => setTimeout(resolve, 20));
      expect(unhandled).not.toHaveBeenCalled();
    } finally { process.off('unhandledRejection', unhandled); }
  });
  it('refuses calls beyond the policy concurrency without starting another process', async () => {
    const operation = deferred<CodexProcessResult>(); vi.mocked(runCodexCliProcess).mockReturnValueOnce(operation.promise);
    const provider = backend({ maxConcurrentModelCalls: 1 }), single = createCodexCliRoutingPolicy({ maxConcurrentModelCalls: 1 });
    const first = provider.propose({ ...request, routingPolicyId: single.policyId }, signal());
    await vi.waitFor(() => expect(runCodexCliProcess).toHaveBeenCalledTimes(1));
    await expect(provider.propose({ ...request, routingPolicyId: single.policyId }, signal())).rejects.toMatchObject({ reason: 'provider-refused' });
    operation.resolve(success()); await first; expect(runCodexCliProcess).toHaveBeenCalledTimes(1);
  });
  it('caps the process deadline by the caller deadline and refuses an expired one', async () => {
    const before = performance.now();
    await backend().propose(request, signal(), Date.now() + 30_000);
    const deadline = vi.mocked(runCodexCliProcess).mock.calls[0]![0].deadline;
    expect(deadline - before).toBeLessThanOrEqual(30_100); expect(deadline - before).toBeGreaterThan(29_000);
    await expect(backend().propose(request, signal(), Date.now() - 1)).rejects.toMatchObject({ name: 'AbortError' });
  });
  it('turns a setup failure before any spawn into a provider refusal without a hold, never a plain Error', async () => {
    vi.mocked(runCodexCliProcess).mockRejectedValueOnce(new Error('The planner arguments exceed the bound.'));
    await expect(backend().propose(request, signal())).rejects.toMatchObject({ name: 'GeneralImageModelTurnError', reason: 'provider-refused', receipt: null });
  });
  it('refuses a turn whose deadline leaves no room for the digest without reporting the backend unavailable', async () => {
    vi.mocked(verifyCodexExecutable).mockRejectedValueOnce(new Error('The planner operation was cancelled.'));
    await expect(backend().propose(request, signal(), Date.now() + 3_000)).rejects.toMatchObject({ reason: 'provider-refused' });
    vi.mocked(verifyCodexExecutable).mockRejectedValueOnce(new Error('profile'));
    await expect(backend().propose(request, signal(), Date.now() + 60_000)).rejects.toMatchObject({ reason: 'model-provider-unavailable' });
  });
  it('projects the caller\'s own request object, so verified review contexts keyed by it survive', async () => {
    await backend().propose(request, signal());
    expect(vi.mocked(projectCodexRequest).mock.calls.at(-1)![0]).toBe(request);
    expect(vi.mocked(admitCodexStream).mock.calls.at(-1)![2]).toBe(request);
  });
  it('surfaces a strict-schema 400 with schema-rejected cause and its own diagnostic code', async () => {
    vi.mocked(runCodexCliProcess).mockResolvedValueOnce({
      stdout: new Uint8Array(),
      lastMessage: new Uint8Array(),
      receipt: { pid: 123, exitCode: 1, seconds: 0.2, stdoutBytes: 64, stderrBytes: 0, lastMessageBytes: 0, signalFailures: 0, groupAbsent: true, workspaceRemoved: true, retainedWorkspace: null, failure: null },
      providerHttpStatus: 400,
      schemaRejected: true,
    });
    const error = await backend().propose(request, signal()).catch((caught: unknown) => caught);
    expect(error).toMatchObject({
      reason: 'provider-refused',
      refusalCause: 'schema-rejected',
      detail: 'codex-cli:process:schema-rejected:400',
    });
  });

  it('refuses image edits like the Gemini text backend', async () => {
    await expect(backend().imageEdit({} as never, signal())).rejects.toThrow('unavailable');
  });
  it('defaults turnTimeoutMs to 300s and allows a 9-minute turn when configured with turnTimeoutMs=600s', async () => {
    vi.useFakeTimers();
    try {
      const startNow = performance.now();
      await backend().propose(request, signal(), Date.now() + 3_600_000);
      const defaultDeadline = vi.mocked(runCodexCliProcess).mock.calls[0]![0].deadline;
      expect(defaultDeadline - startNow).toBeGreaterThanOrEqual(299_000);
      expect(defaultDeadline - startNow).toBeLessThanOrEqual(301_000);

      vi.mocked(runCodexCliProcess).mockImplementationOnce(async input => {
        await new Promise<void>(resolve => setTimeout(resolve, 9 * 60_000));
        expect(performance.now()).toBeLessThan(input.deadline - 4000);
        return success();
      });
      const turnPromise = backend({ turnTimeoutMs: 600_000 }).propose(request, signal(), Date.now() + 3_600_000);
      await vi.advanceTimersByTimeAsync(9 * 60_000);
      await expect(turnPromise).resolves.toMatchObject({ proposal: { kind: 'finish' } });
    } finally {
      vi.useRealTimers();
    }
  });
});
