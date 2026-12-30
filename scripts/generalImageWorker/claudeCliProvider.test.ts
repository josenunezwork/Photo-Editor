import { Buffer } from 'node:buffer';
import { mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { parseGeneralImageModelReceipt, parseGeneralImageModelRoutingPolicy } from '@/lib/automation/generalImage/modelRouting';
import { formatGeneralImageProviderStateHeader } from '@/lib/automation/generalImage/providerState';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageModelRoute } from '@/lib/automation/generalImage/types';
import { CLAUDE_CLI_NOT_SIGNED_IN, CLAUDE_CLI_TOO_OLD, CLAUDE_CLI_UNKNOWN_ANSWER, CLAUDE_CLI_USAGE_LIMIT, createClaudeCliGeneralImageProviderBackend, createClaudeCliRoutingPolicy, type ClaudeCliGeneralImageProviderOptions, type ClaudeCliTurnDiagnostic } from './claudeCliProvider';
import { diagnoseClaudeFailureStream, projectClaudeRequest } from './claudeCliProtocol';
import { executableIdentity, PlannerExecutableChangedError, PlannerExecutableProfileError, recheckClaudeExecutable, runClaudeCliProcess, verifyClaudeExecutable, type ClaudeProcessResult, type VerifiedClaudeExecutable } from './claudeCliProcess';
import { UnsentModelTurnError } from './unsentModelTurnError';

vi.mock('./claudeCliProtocol', async importOriginal => { const actual = await importOriginal<typeof import('./claudeCliProtocol')>(); return { ...actual, projectClaudeRequest: vi.fn(actual.projectClaudeRequest) }; });
vi.mock('./claudeCliProcess', async importOriginal => ({ ...await importOriginal<typeof import('./claudeCliProcess')>(), verifyClaudeExecutable: vi.fn(), recheckClaudeExecutable: vi.fn(), runClaudeCliProcess: vi.fn() }));

const MODEL = 'claude-fable-5-2';
const policy = createClaudeCliRoutingPolicy();
const identity: VerifiedClaudeExecutable = { path: '/fixture/claude', requestedPath: '/fixture/claude', identity: 'fixture' };
const request: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: 'planner', routingPolicyId: policy.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 210_000, planAllowed: true,
  goal: 'Recolor the chair', assets: [{ id: 'source', name: 'source', role: 'source', width: 1, height: 1 }], journal: [], previews: [], feedback: '', shareEvidence: false, remainingInspections: 4, observations: [], userDirections: [], previousProgram: null, remainingExperiments: 8, imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Recolor the chair.', status: 'open' }], step: 1,
};
const finish = { proposal: { kind: 'finish', outcome: 'partial', summary: 'Need more evidence.', unmet: ['chair detail'] } };
function stream(answer: unknown = finish, model = MODEL, usage: Record<string, number> = { inputTokens: 20, outputTokens: 10, cacheReadInputTokens: 300, cacheCreationInputTokens: 40 }): Uint8Array {
  return Buffer.from([
    { type: 'system', subtype: 'init' },
    { type: 'assistant', message: { role: 'assistant', model, content: [{ type: 'tool_use', name: 'StructuredOutput', id: 'fixture-id', input: answer }] }, wire_tool_inputs: { 'fixture-id': answer } },
    { type: 'user', tool_use_result: 'Structured output provided successfully', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'fixture-id', content: 'Structured output provided successfully' }] } },
    { type: 'result', subtype: 'success', is_error: false, num_turns: 2, stop_reason: 'tool_use', terminal_reason: 'completed', permission_denials: [], subagent_stats: { spawned: 0 }, modelUsage: { [model]: usage }, total_cost_usd: 0.0375, structured_output: answer },
  ].map(frame => JSON.stringify(frame)).join('\n'));
}
const processReceipt = { pid: 7, exitCode: 0, seconds: 1, stdoutBytes: 1, stderrBytes: 0, signalFailures: 0, groupAbsent: true, workspaceRemoved: true, retainedWorkspace: null, failure: null } as const;
const success = (stdout: Uint8Array = stream()): ClaudeProcessResult => ({ stdout, receipt: processReceipt });
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
const backend = (options: Partial<ClaudeCliGeneralImageProviderOptions> = {}) => createClaudeCliGeneralImageProviderBackend({ executablePath: '/fixture/claude', workerId: 'worker', signature: null, ...options });
const turn = (role: 'planner' | 'critic', route: GeneralImageModelRoute, value: GeneralImageModelRequest = request) => ({ ...value, role, routing: { route, reason: route } }) as unknown as GeneralImageModelRequest;
const signal = () => new AbortController().signal;
beforeEach(() => { vi.mocked(verifyClaudeExecutable).mockResolvedValue(identity); vi.mocked(runClaudeCliProcess).mockResolvedValue(success()); });
afterEach(() => { vi.resetAllMocks(); });

describe('Claude CLI process', () => {
  it('starts with the folder it was checked in first, so an npm copy finds its own node, and with no provider key', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'gia-claude-path-')));
    try {
      const seen = join(root, 'env.json'), real = join(root, 'lib/claude'), asked = join(root, 'bin/claude');
      await mkdir(join(root, 'lib'), { mode: 0o755 }); await mkdir(join(root, 'bin'), { mode: 0o755 });
      await writeFile(real, `#!${process.execPath}\nrequire('node:fs').writeFileSync(${JSON.stringify(seen)}, JSON.stringify(process.env));`, { mode: 0o755 });
      await symlink(real, asked);
      vi.stubEnv('PATH', '/usr/bin:/bin'); vi.stubEnv('ANTHROPIC_API_KEY', 'fixture-only'); vi.stubEnv('CODEX_HOME', '/fixture');
      const { runClaudeCliProcess: run } = await vi.importActual<typeof import('./claudeCliProcess')>('./claudeCliProcess');
      const result = await run({ executable: { path: real, requestedPath: asked, identity: executableIdentity(await stat(real)) }, model: MODEL, effort: 'low', maxOutputTokens: 100,
        maxBudgetUsd: 1, system: 'fixture', schemaText: '{}', input: '', deadline: performance.now() + 9000 }, signal());
      expect(result.receipt).toMatchObject({ exitCode: 0, failure: null });
      const env = JSON.parse(await readFile(seen, 'utf8')) as Record<string, string | undefined>;
      expect(env.PATH).toBe(`${join(root, 'bin')}:/usr/bin:/bin`);
      expect([env.ANTHROPIC_API_KEY, env.CODEX_HOME, env.MAX_STRUCTURED_OUTPUT_RETRIES]).toEqual([undefined, undefined, '3']);
    } finally { vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }); }
  });
});

describe('Claude CLI routing policy', () => {
  it('is admitted by the shared policy parser with Opus on every route and nominal ceilings', () => {
    expect(parseGeneralImageModelRoutingPolicy(policy)).toEqual(policy);
    expect(policy).toMatchObject({ plannerProvider: 'claude-cli', plannerAdapterRevision: 'claude-cli-stream-json-v1', maxInputTokens: 64_000, maxOutputTokens: 8192 });
    for (const route of ['routine', 'repair', 'critic', 'expert-critic'] as const) expect(policy[route]).toEqual({ model: MODEL, maxCostMicrosPerCall: 1000 });
    expect(parseGeneralImageModelRoutingPolicy({ ...policy, plannerAdapterRevision: 'gemini-generate-content-v1' })).toBeNull();
  });
  it('binds per-route model overrides into the policy identity and refuses unreviewed configuration', () => {
    const custom = createClaudeCliRoutingPolicy({ routes: { critic: { model: 'claude-fixture-critic' } } });
    expect(custom.critic.model).toBe('claude-fixture-critic'); expect(custom.policyId).not.toBe(policy.policyId);
    expect(() => createClaudeCliRoutingPolicy({ routes: { routine: { model: 'gpt-5' } } })).toThrow();
    expect(() => createClaudeCliRoutingPolicy({ routes: { routine: { effort: 'max' as never } } })).toThrow();
    expect(() => backend({ executablePath: 'claude' })).toThrow('absolute');
  });
});

describe('Claude CLI planner/critic backend with injected process results', () => {
  it('reports the claude-cli provider and its policy once the pinned executable verifies', async () => {
    const status = await backend().status(signal());
    expect(status).toMatchObject({ runtime: 'ready', provider: 'claude-cli', model: MODEL, providerReady: true, imageService: null, modelRouting: policy });
    vi.mocked(verifyClaudeExecutable).mockRejectedValueOnce(new Error('profile'));
    expect((await backend().status(signal())).providerReady).toBe(false);
  });
  it('returns the shared-validated proposal with a $0 receipt the shared parser admits and records the CLI cost as telemetry', async () => {
    const observer = vi.fn<(value: ClaudeCliTurnDiagnostic) => void>();
    const result = await backend({ onDiagnostic: observer }).propose(request, signal());
    expect(result.proposal).toEqual(finish.proposal);
    expect(result.receipt).toEqual({ taskId: 'task-1', intentEpoch: 0, policyId: policy.policyId, route: 'routine', model: MODEL, reservedMicros: 1000, usage: { inputTokens: 360, outputTokens: 10, cachedInputTokens: 300, cacheWriteTokens: 40, estimatedCostMicros: 0 } });
    expect(parseGeneralImageModelReceipt(result.receipt)).toEqual(result.receipt);
    expect(observer.mock.calls[0]![0]).toMatchObject({ stage: 'validated', delivery: 'pending', route: 'routine', effort: 'low', reportedCostUsd: 0.0375, chargedMicros: 0 });
    expect(Object.isFrozen(observer.mock.calls[0]![0])).toBe(true);
    const call = vi.mocked(runClaudeCliProcess).mock.calls[0]![0];
    expect(call).toMatchObject({ model: MODEL, effort: 'low', maxOutputTokens: 8192, maxBudgetUsd: 2, executable: identity, captureFailureDiagnostic: true });
  });
  it('defaults planner and routine critic routes to low effort and expert-critic to medium, and honours per-route overrides', async () => {
    const provider = backend();
    await provider.propose(turn('planner', 'routine'), signal()).catch(() => null);
    await provider.propose(turn('planner', 'repair'), signal()).catch(() => null);
    await provider.propose(turn('critic', 'critic'), signal()).catch(() => null);
    await provider.propose(turn('critic', 'expert-critic'), signal()).catch(() => null);
    expect(vi.mocked(runClaudeCliProcess).mock.calls.map(([input]) => [input.model, input.effort])).toEqual([[MODEL, 'low'], [MODEL, 'low'], [MODEL, 'low'], [MODEL, 'medium']]);
    vi.mocked(runClaudeCliProcess).mockClear();
    const routes = { 'expert-critic': { model: 'claude-fixture-expert', effort: 'high' } } as const;
    const custom = createClaudeCliRoutingPolicy({ routes });
    vi.mocked(runClaudeCliProcess).mockResolvedValueOnce(success(stream(finish, 'claude-fixture-expert')));
    const result = await backend({ routes }).propose(turn('critic', 'expert-critic', { ...request, routingPolicyId: custom.policyId }), signal()).catch((error: unknown) => error);
    expect(vi.mocked(runClaudeCliProcess).mock.calls[0]![0]).toMatchObject({ model: 'claude-fixture-expert', effort: 'high' });
    expect(result).toBeInstanceOf(GeneralImageModelTurnError); expect((result as GeneralImageModelTurnError).reason).toBe('wrong-role');
    expect((result as GeneralImageModelTurnError).receipt).toMatchObject({ route: 'expert-critic', model: 'claude-fixture-expert', usage: { estimatedCostMicros: 0 } });
  });
  it.each([
    ['another policy', { ...request, routingPolicyId: 'f'.repeat(64) }],
    ['a planner on a critic route', turn('planner', 'critic')],
    ['a critic on a planner route', turn('critic', 'routine')],
    ['a budget below the route ceiling', { ...request, maxModelCostMicros: 999 }],
  ])('refuses %s before any process starts', async (_name, value) => {
    await expect(backend().propose(value as GeneralImageModelRequest, signal())).rejects.toMatchObject({ reason: 'provider-refused' });
    expect(runClaudeCliProcess).not.toHaveBeenCalled();
  });
  it('digests the executable once and leaves the per-dispatch identity recheck to the process owner', async () => {
    const provider = backend();
    await provider.status(signal()); await provider.propose(request, signal()); await provider.propose(request, signal());
    expect(verifyClaudeExecutable).toHaveBeenCalledTimes(1); expect(runClaudeCliProcess).toHaveBeenCalledTimes(2);
  });
  it('returns a repairable shared-validator refusal with the turn receipt', async () => {
    vi.mocked(runClaudeCliProcess).mockResolvedValueOnce(success(stream({ proposal: { ...finish.proposal, summary: '' } })));
    const error = await backend().propose(request, signal()).catch((value: unknown) => value) as GeneralImageModelTurnError;
    expect(error.reason).toBe('invalid-proposal'); expect(error.receipt?.usage?.inputTokens).toBe(360); expect(parseGeneralImageModelReceipt(error.receipt)).not.toBeNull();
  });
  it('refuses a turn whose reported usage exceeds the policy token limits', async () => {
    vi.mocked(runClaudeCliProcess).mockResolvedValueOnce(success(stream(finish, MODEL, { inputTokens: 64_001, outputTokens: 1 })));
    await expect(backend().propose(request, signal())).rejects.toMatchObject({ reason: 'provider-refused', receipt: { usage: null } });
  });
  it('maps a nonzero exit to a provider refusal and keeps the CLI cost in telemetry', async () => {
    const observer = vi.fn();
    vi.mocked(runClaudeCliProcess).mockResolvedValueOnce({ stdout: new Uint8Array(), receipt: { ...processReceipt, exitCode: 1 }, failureDiagnostic: { version: 1, category: 'single-terminal', terminalSubtype: 'error_max_budget_usd', isError: true, modelTurns: 1, terminalModel: 'requested', usageModel: 'requested-only', aggregateUsage: null, reportedCostUsd: 2.1, inputTokens: 1, outputTokens: 1, cacheReadInputTokens: null, cacheCreationInputTokens: null } });
    await expect(backend({ onDiagnostic: observer }).propose(request, signal())).rejects.toMatchObject({ reason: 'provider-refused', receipt: { usage: null } });
    expect(observer.mock.calls[0]![0]).toMatchObject({ stage: 'process', delivery: 'refused', reportedCostUsd: 2.1, chargedMicros: 0, failure: { terminalSubtype: 'error_max_budget_usd' } });
  });
  it('says once that the CLI is not signed in when the CLI reports that', async () => {
    const said = vi.fn();
    const failed = () => ({ stdout: new Uint8Array(), receipt: { ...processReceipt, exitCode: 1 }, failureDiagnostic: { version: 1 as const, category: 'single-terminal' as const, terminalSubtype: 'success' as const, isError: true, modelTurns: 1, terminalModel: 'missing' as const, usageModel: 'missing' as const, aggregateUsage: null, reportedCostUsd: 0, inputTokens: null, outputTokens: null, cacheReadInputTokens: null, cacheCreationInputTokens: null, cliCause: 'not-signed-in' as const } });
    vi.mocked(runClaudeCliProcess).mockResolvedValueOnce(failed()).mockResolvedValueOnce(failed());
    const provider = backend({ onUnavailable: said });
    await expect(provider.propose(request, signal())).rejects.toMatchObject({ reason: 'provider-refused', refusalCause: 'provider-auth' });
    await expect(provider.propose(request, signal())).rejects.toMatchObject({ reason: 'provider-refused', refusalCause: 'provider-auth' });
    expect(said.mock.calls).toEqual([[CLAUDE_CLI_NOT_SIGNED_IN]]);
    vi.mocked(runClaudeCliProcess).mockResolvedValueOnce({ stdout: new Uint8Array(), receipt: { ...processReceipt, exitCode: 1 } });
    await expect(provider.propose(request, signal())).rejects.toMatchObject({ reason: 'provider-refused', refusalCause: null });
    await expect(provider.propose({ ...request, maxModelCostMicros: 999 }, signal())).rejects.toMatchObject({ reason: 'provider-refused', refusalCause: 'allowance-exhausted' });
  });
  describe('when the plan is used up', () => {
    const NOW = Date.UTC(2026, 11, 1), HOUR = 3_600_000;
    const refused = (resetsAt: number) => Buffer.from([
      { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt, isUsingOverage: false } },
      { type: 'result', subtype: 'success', is_error: true, terminal_reason: 'api_error', num_turns: 1, modelUsage: {}, result: 'You\u2019ve hit your limit' },
    ].map(frame => JSON.stringify(frame)).join('\n'));
    const atExit1 = (stdout: Uint8Array): ClaudeProcessResult => ({ stdout: new Uint8Array(), receipt: { ...processReceipt, exitCode: 1 }, failureDiagnostic: diagnoseClaudeFailureStream(stdout, MODEL) });
    beforeEach(() => { vi.useFakeTimers({ now: NOW, toFake: ['Date'] }); });
    afterEach(() => { vi.useRealTimers(); });

    it.each([['exit 1', atExit1], ['exit 0', success]] as const)('names it with its reset at %s, says so once, and drops it from the status at that time', async (_name, ended) => {
      const told = vi.fn(), provider = backend({ onUnavailable: told }), until = NOW + 3 * HOUR;
      vi.mocked(runClaudeCliProcess).mockResolvedValue(ended(refused(until / 1000)));
      for (let turn = 0; turn < 2; turn += 1) {
        await expect(provider.propose(request, signal())).rejects.toMatchObject({ reason: 'provider-refused', refusalCause: 'provider-quota', receipt: { usage: null }, problem: { kind: 'usage-limit', tool: 'claude-cli', until } });
      }
      expect(told.mock.calls).toEqual([[CLAUDE_CLI_USAGE_LIMIT]]);
      expect(await provider.status(signal())).toMatchObject({ providerReady: true, providerState: { kind: 'quota', since: NOW, until } });
      vi.setSystemTime(until);
      expect(await provider.status(signal())).not.toHaveProperty('providerState');
    });
    it('gives no time when the tool\u2019s is past, too far off or in another unit, and never one the status cannot carry', async () => {
      const provider = backend();
      const named = async (resetsAt: number) => {
        vi.mocked(runClaudeCliProcess).mockResolvedValueOnce(atExit1(refused(resetsAt)));
        const error = await provider.propose(request, signal()).catch((value: unknown) => value) as GeneralImageModelTurnError;
        expect(() => formatGeneralImageProviderStateHeader({ kind: 'quota', since: NOW, until: error.problem?.until })).not.toThrow();
        return error.problem;
      };
      for (const resetsAt of [NOW / 1000 - 60, NOW + HOUR, NOW / 1000 + 9 * 86_400, 0]) expect(await named(resetsAt), String(resetsAt)).toEqual({ kind: 'usage-limit', tool: 'claude-cli' });
      expect((await named(NOW / 1000 + 60.0004))?.until).toBe(NOW + 60_000);
    });
  });
  it('names a CLI too old for this engine once, and leaves the next Send open', async () => {
    const told = vi.fn(), provider = backend({ onUnavailable: told });
    vi.mocked(runClaudeCliProcess).mockResolvedValue({ stdout: new Uint8Array(), receipt: { ...processReceipt, exitCode: 1 }, failureDiagnostic: { ...diagnoseClaudeFailureStream(new Uint8Array(), MODEL), cliCause: 'too-old' } });
    for (let turn = 0; turn < 2; turn += 1) {
      await expect(provider.propose(request, signal())).rejects.toMatchObject({ reason: 'provider-refused', refusalCause: null, problem: { kind: 'cli-not-accepted', tool: 'claude-cli' } });
    }
    expect(told.mock.calls).toEqual([[CLAUDE_CLI_TOO_OLD]]);
    const status = await provider.status(signal());
    expect(status.providerReady).toBe(true); expect(status).not.toHaveProperty('engineProblem'); expect(status).not.toHaveProperty('providerState');
  });
  describe('approved by signature', () => {
    // Any file will do: the signature is the port's word, and the identity recheck is mocked.
    const executablePath = process.execPath, launched = { version: 'approved at launch', bytes: 1, sha256: '0'.repeat(64) };
    const signed = (version = '9.0.0', good = true) => ({ signedByAnthropic: vi.fn(async () => good), versionLine: vi.fn(async () => `${version} (Claude Code)\n`) });
    const changed = () => vi.mocked(recheckClaudeExecutable).mockRejectedValueOnce(new PlannerExecutableChangedError());

    it('checks one unchanged file once, and takes an update within the same turn', async () => {
      const signature = signed(), provider = backend({ executablePath, signature });
      await provider.status(signal()); await provider.propose(request, signal());
      expect(signature.signedByAnthropic).toHaveBeenCalledTimes(1);
      changed();
      await expect(provider.propose(request, signal())).resolves.toMatchObject({ proposal: finish.proposal });
      expect(signature.signedByAnthropic).toHaveBeenCalledTimes(2); expect(verifyClaudeExecutable).not.toHaveBeenCalled();
    });
    it.each([['not from Anthropic', signed('9.0.0', false), 'cli-not-signed'], ['too old', signed('2.1.339'), 'cli-not-accepted']] as const)('names a Claude that is %s before anything is sent', async (_name, signature, kind) => {
      const provider = backend({ executablePath, signature });
      expect(await provider.status(signal())).toMatchObject({ providerReady: false, engineProblem: { kind, tool: 'claude-cli' } });
      await expect(provider.propose(request, signal())).rejects.toMatchObject({ reason: 'model-provider-unavailable', receipt: null, problem: { kind } });
      expect(runClaudeCliProcess).not.toHaveBeenCalled();
    });
    it('asks no signature of a build passed at launch, and keeps an unsigned one that was installed at launch only while it is that build', async () => {
      const signature = signed('9.0.0', false);
      expect((await backend({ executablePath, signature, executableProfile: launched }).status(signal())).providerReady).toBe(true);
      expect(signature.signedByAnthropic).not.toHaveBeenCalled();
      const provider = backend({ executablePath, signature, executableProfile: launched, profileFollowsInstall: true });
      expect((await provider.status(signal())).providerReady).toBe(true);
      changed(); vi.mocked(verifyClaudeExecutable).mockRejectedValueOnce(new PlannerExecutableProfileError('Different.', executablePath, 2, null));
      expect(await provider.status(signal())).toMatchObject({ providerReady: false, engineProblem: { kind: 'cli-not-signed' } });
    });
    const frames = (change: (frame: Record<string, unknown>) => unknown) => Buffer.from(Buffer.from(stream()).toString().split('\n').map(line => JSON.stringify(change(JSON.parse(line) as Record<string, unknown>))).join('\n'));
    const renamed = frames(frame => frame.type === 'result' ? { ...frame, type: 'final' } : frame);
    const reworded = frames(frame => frame.type === 'result' ? { ...frame, is_error: undefined } : frame);
    it.each([['a renamed last frame', renamed], ['a missing field', reworded], ['no JSON', Buffer.from('Here is your answer')], ['nothing', Buffer.alloc(0)]])('refuses %s from a newer version as an unknown form, once and without asking again', async (_name, stdout) => {
      const told = vi.fn(), provider = backend({ executablePath, signature: signed(), onUnavailable: told });
      vi.mocked(runClaudeCliProcess).mockResolvedValueOnce(success(stdout));
      // Only this reason ends the request; a malformed answer would be asked for again.
      await expect(provider.propose(request, signal())).rejects.toMatchObject({ reason: 'provider-refused', problem: { kind: 'cli-answer-unknown', tool: 'claude-cli' } });
      expect(runClaudeCliProcess).toHaveBeenCalledTimes(1); expect(told.mock.calls).toEqual([[CLAUDE_CLI_UNKNOWN_ANSWER]]);
      expect((await provider.status(signal())).providerReady).toBe(true);
    });
    it('names an option a newer version dropped the same way, and leaves the model\u2019s own failure and a known version as they were', async () => {
      const provider = backend({ executablePath, signature: signed() });
      vi.mocked(runClaudeCliProcess).mockResolvedValueOnce({ stdout: new Uint8Array(), receipt: { ...processReceipt, exitCode: 1 }, failureDiagnostic: { ...diagnoseClaudeFailureStream(new Uint8Array(), MODEL), cliCause: 'too-old' } });
      await expect(provider.propose(request, signal())).rejects.toMatchObject({ problem: { kind: 'cli-answer-unknown' } });
      vi.mocked(runClaudeCliProcess).mockResolvedValueOnce(success(frames(frame => frame.type === 'result' ? { ...frame, is_error: true, subtype: 'error_max_turns' } : frame)));
      await expect(provider.propose(request, signal())).rejects.toMatchObject({ reason: 'output-incomplete', problem: null });
      vi.mocked(runClaudeCliProcess).mockResolvedValueOnce(success(reworded));
      await expect(backend({ executablePath, signature: signed('2.1.340') }).propose(request, signal())).rejects.toMatchObject({ reason: 'output-incomplete', problem: null });
    });
  });
  it('latches uncertain cleanup and refuses later proposals or readiness', async () => {
    vi.mocked(runClaudeCliProcess).mockResolvedValueOnce({ ...success(), receipt: { ...processReceipt, failure: 'cleanup-uncertain', workspaceRemoved: false, retainedWorkspace: '/fixture/owned' } });
    const provider = backend();
    await expect(provider.propose(request, signal())).rejects.toThrow();
    await expect(provider.propose(request, signal())).rejects.toMatchObject({ reason: 'model-provider-unavailable' });
    expect((await provider.status(signal())).providerReady).toBe(false);
    expect(runClaudeCliProcess).toHaveBeenCalledTimes(1);
  });
  it('honours Stop from the observer before the caller receives a proposal', async () => {
    const controller = new AbortController();
    await expect(backend({ onDiagnostic: () => controller.abort() }).propose(request, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });
  it('isolates observer rejection', async () => {
    await expect(backend({ onDiagnostic: () => Promise.reject(new Error('fixture-observer')) }).propose(request, signal())).resolves.toMatchObject({ proposal: { kind: 'finish' } });
  });
  it('refuses calls beyond the policy concurrency without starting another process', async () => {
    const operation = deferred<ClaudeProcessResult>(); vi.mocked(runClaudeCliProcess).mockReturnValueOnce(operation.promise);
    const provider = backend({ maxConcurrentModelCalls: 1 }), single = createClaudeCliRoutingPolicy({ maxConcurrentModelCalls: 1 });
    const first = provider.propose({ ...request, routingPolicyId: single.policyId }, signal());
    await vi.waitFor(() => expect(runClaudeCliProcess).toHaveBeenCalledTimes(1));
    await expect(provider.propose({ ...request, routingPolicyId: single.policyId }, signal())).rejects.toMatchObject({ reason: 'provider-refused' });
    operation.resolve(success()); await first; expect(runClaudeCliProcess).toHaveBeenCalledTimes(1);
  });
  it('caps the process deadline by the caller deadline and refuses an expired one', async () => {
    const before = performance.now();
    await backend().propose(request, signal(), Date.now() + 30_000);
    const deadline = vi.mocked(runClaudeCliProcess).mock.calls[0]![0].deadline;
    expect(deadline - before).toBeLessThanOrEqual(30_100); expect(deadline - before).toBeGreaterThan(29_000);
    await expect(backend().propose(request, signal(), Date.now() - 1)).rejects.toMatchObject({ name: 'AbortError' });
  });
  it('gives the hold back only when no CLI process ever started', async () => {
    const failed = (receipt: Partial<ClaudeProcessResult['receipt']>): ClaudeProcessResult => ({ stdout: new Uint8Array(), receipt: { ...processReceipt, exitCode: null, ...receipt } });
    const end = async () => await backend().propose(request, signal()).then(() => 'answered', (error: unknown) => error instanceof UnsentModelTurnError ? 'unsent' : 'uncertain');
    vi.mocked(runClaudeCliProcess).mockResolvedValueOnce(failed({ pid: null, failure: 'spawn-error' }));
    expect(await end()).toBe('unsent');
    for (const receipt of [{ failure: 'spawn-error' }, { failure: 'deadline' }, { pid: null, failure: 'deadline' }, { exitCode: 1, failure: null }] as const) {
      vi.mocked(runClaudeCliProcess).mockResolvedValueOnce(failed(receipt));
      expect(await end(), JSON.stringify(receipt)).toBe('uncertain');
    }
    vi.mocked(runClaudeCliProcess).mockImplementationOnce(async input => { input.onStart?.(7); throw new Error('late'); });
    expect(await end()).toBe('uncertain');
  });
  it('turns a setup failure before any spawn into a provider refusal without a hold, never a plain Error', async () => {
    vi.mocked(runClaudeCliProcess).mockRejectedValueOnce(new Error('The planner arguments exceed the bound.'));
    await expect(backend().propose(request, signal())).rejects.toMatchObject({ name: 'GeneralImageModelTurnError', reason: 'provider-refused', receipt: null });
  });
  it('refuses a turn whose deadline leaves no room for the digest without reporting the backend unavailable', async () => {
    vi.mocked(verifyClaudeExecutable).mockRejectedValueOnce(new Error('The planner operation was cancelled.'));
    await expect(backend().propose(request, signal(), Date.now() + 3_000)).rejects.toMatchObject({ reason: 'provider-refused' });
    vi.mocked(verifyClaudeExecutable).mockRejectedValueOnce(new Error('profile'));
    await expect(backend().propose(request, signal(), Date.now() + 60_000)).rejects.toMatchObject({ reason: 'model-provider-unavailable' });
  });
  it('projects the caller\'s own request object, so verified review contexts keyed by it survive', async () => {
    await backend().propose(request, signal());
    expect(vi.mocked(projectClaudeRequest).mock.calls.at(-1)![0]).toBe(request);
  });
  it('refuses image edits like the Gemini text backend', async () => {
    await expect(backend().imageEdit({} as never, signal())).rejects.toThrow('unavailable');
  });
  it('defaults turnTimeoutMs to 300s and allows a 9-minute turn when configured with turnTimeoutMs=600s', async () => {
    vi.useFakeTimers();
    try {
      const startNow = performance.now();
      await backend().propose(request, signal(), Date.now() + 3_600_000);
      const defaultDeadline = vi.mocked(runClaudeCliProcess).mock.calls[0]![0].deadline;
      expect(defaultDeadline - startNow).toBeGreaterThanOrEqual(299_000);
      expect(defaultDeadline - startNow).toBeLessThanOrEqual(301_000);

      vi.mocked(runClaudeCliProcess).mockImplementationOnce(async input => {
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
