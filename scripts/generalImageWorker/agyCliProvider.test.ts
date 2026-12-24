import { Buffer } from 'node:buffer';
import { mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { isModelUsageWithinPolicy, parseGeneralImageModelReceipt, parseGeneralImageModelRoutingPolicy } from '@/lib/automation/generalImage/modelRouting';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageModelRoute } from '@/lib/automation/generalImage/types';
import {
  AGY_CLI_INACTIVITY_TIMEOUT_MS,
  AGY_CLI_NOT_SIGNED_IN,
  AGY_CLI_USAGE_LIMIT,
  createAgyCliGeneralImageProviderBackend,
  createAgyCliRoutingPolicy,
  resolveAgyCliRoutes,
  type AgyCliGeneralImageProviderOptions,
  type AgyCliTurnDiagnostic,
} from './agyCliProvider';
import {
  AGY_ACP_ID_INITIALIZE,
  AGY_ACP_ID_PROMPT,
  AGY_ACP_ID_SESSION_NEW,
  AGY_ACP_ID_SET_MODEL,
  admitAgyStream,
  projectAgyRequest,
} from './agyCliProtocol';
import {
  AgyCliCleanupUncertainError,
  createAgyAcpWarmRunner,
  runAgyCliProcess,
  verifyAgyExecutable,
  type AgyProcessResult,
  type VerifiedClaudeExecutable,
} from './agyCliProcess';
import { createGeneralImageMixedBackend } from './mixedBackend';
import { UnsentModelTurnError } from './unsentModelTurnError';

const warmCloseSpy = vi.hoisted(() => vi.fn(async () => undefined));
const warmCloseSessionSpy = vi.hoisted(() => vi.fn(async (_key: string) => undefined));

vi.mock('./agyCliProtocol', async importOriginal => {
  const actual = await importOriginal<typeof import('./agyCliProtocol')>();
  return { ...actual, projectAgyRequest: vi.fn(actual.projectAgyRequest), admitAgyStream: vi.fn(actual.admitAgyStream) };
});
vi.mock('./agyCliProcess', async importOriginal => {
  const actual = await importOriginal<typeof import('./agyCliProcess')>();
  const runTurn = vi.fn();
  return {
    ...actual,
    verifyAgyExecutable: vi.fn(),
    runAgyCliProcess: runTurn,
    createAgyAcpWarmRunner: vi.fn(() => ({ runTurn, closeSession: warmCloseSessionSpy, close: warmCloseSpy })),
  };
});

const MODEL = 'gemini-4-hydrogen-low';
const EXPERT_MODEL = 'gemini-4-hydrogen-low';
const policy = createAgyCliRoutingPolicy();
const identity: VerifiedClaudeExecutable = { path: '/fixture/agy', requestedPath: '/fixture/agy', identity: 'fixture' };
const request: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL,
  taskId: 'task-1',
  intentEpoch: 0,
  role: 'planner',
  routingPolicyId: policy.policyId,
  routing: { route: 'routine', reason: 'routine' },
  maxModelCostMicros: 210_000,
  planAllowed: true,
  goal: 'Recolor the chair',
  assets: [{ id: 'source', name: 'source', role: 'source', width: 1, height: 1 }],
  journal: [],
  previews: [],
  feedback: '',
  shareEvidence: false,
  remainingInspections: 4,
  observations: [],
  userDirections: [],
  previousProgram: null,
  remainingExperiments: 8,
  imageServicesAllowed: false,
  maxImageCostMicros: 0,
  requirements: [{ id: 'req-1', text: 'Recolor the chair.', status: 'open' }],
  step: 1,
};
const finish = { proposal: { kind: 'finish', outcome: 'partial', summary: 'Need more evidence.', unmet: ['chair detail'] } };

function stream(
  answer: unknown = finish,
  usage: Record<string, number> = { inputTokens: 60, outputTokens: 10, cachedReadTokens: 300, cachedWriteTokens: 0, totalTokens: 370 },
): Uint8Array {
  return Buffer.from([
    { jsonrpc: '2.0', id: AGY_ACP_ID_INITIALIZE, result: { protocolVersion: 1 } },
    { jsonrpc: '2.0', id: AGY_ACP_ID_SESSION_NEW, result: { sessionId: 'sess-1' } },
    { jsonrpc: '2.0', id: AGY_ACP_ID_SET_MODEL, result: {} },
    { jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'sess-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: JSON.stringify(answer) } } } },
    { jsonrpc: '2.0', id: AGY_ACP_ID_PROMPT, result: { stopReason: 'end_turn', usage } },
  ].map(frame => JSON.stringify(frame)).join('\n') + '\n');
}

const processReceipt = {
  pid: 7, exitCode: 0, seconds: 1, stdoutBytes: 1, stderrBytes: 0, signalFailures: 0,
  groupAbsent: true, workspaceRemoved: true, retainedWorkspace: null, permissionDenials: 0, failure: null,
} as const;
const success = (stdout: Uint8Array = stream()): AgyProcessResult => ({ stdout, receipt: processReceipt });
const backend = (options: Partial<AgyCliGeneralImageProviderOptions> = {}) =>
  createAgyCliGeneralImageProviderBackend({ executablePath: '/fixture/agy', workerId: 'worker', ...options });
const turn = (role: 'planner' | 'critic', route: GeneralImageModelRoute, value: GeneralImageModelRequest = request) =>
  ({ ...value, role, routing: { route, reason: route } }) as unknown as GeneralImageModelRequest;
const signal = () => new AbortController().signal;

beforeEach(() => {
  vi.mocked(verifyAgyExecutable).mockResolvedValue(identity);
  vi.mocked(runAgyCliProcess).mockResolvedValue(success());
  vi.mocked(createAgyAcpWarmRunner).mockImplementation(() => ({
    runTurn: runAgyCliProcess,
    closeSession: warmCloseSessionSpy,
    close: warmCloseSpy,
  }));
  warmCloseSpy.mockResolvedValue(undefined);
  warmCloseSessionSpy.mockResolvedValue(undefined);
});
afterEach(() => { vi.resetAllMocks(); });

describe('Agy CLI routing policy', () => {
  it('defaults every route to Gemini 4 Hydrogen low, applies family per-route efforts over model suffix unless explicit, and clamps models lacking low', () => {
    expect(parseGeneralImageModelRoutingPolicy(policy)).toEqual(policy);
    expect(policy).toMatchObject({ plannerProvider: 'agy-cli', plannerAdapterRevision: 'agy-cli-acp-v1', maxInputTokens: 1_048_576, maxOutputTokens: 65_536 });
    expect(policy.routine).toEqual({ model: MODEL, maxCostMicrosPerCall: 1000 });
    expect(policy.repair).toEqual({ model: MODEL, maxCostMicrosPerCall: 1000 });
    expect(policy.critic).toEqual({ model: MODEL, maxCostMicrosPerCall: 1000 });
    expect(policy['expert-critic']).toEqual({ model: EXPERT_MODEL, maxCostMicrosPerCall: 1000 });

    const defaults = resolveAgyCliRoutes();
    expect(defaults).toEqual({
      routine: { model: 'gemini-4-hydrogen-low', effort: 'low' },
      repair: { model: 'gemini-4-hydrogen-low', effort: 'low' },
      critic: { model: 'gemini-4-hydrogen-low', effort: 'low' },
      'expert-critic': { model: 'gemini-4-hydrogen-low', effort: 'low' },
    });

    // A suffixed --planner-model applies the family with per-route default efforts unless a route sets effort explicitly.
    const suffixed = resolveAgyCliRoutes({
      routine: { model: 'gemini-4-carbon-high' },
      repair: { model: 'gemini-4-carbon-high' },
      critic: { model: 'gemini-4-carbon-high', effort: 'high' },
      'expert-critic': { model: 'gemini-4-carbon-high' },
    });
    expect(suffixed).toEqual({
      routine: { model: 'gemini-4-carbon-low', effort: 'low' },
      repair: { model: 'gemini-4-carbon-low', effort: 'low' },
      critic: { model: 'gemini-4-carbon-high', effort: 'high' },
      'expert-critic': { model: 'gemini-4-carbon-low', effort: 'low' },
    });

    // Models lacking a low variant clamp to the lowest supported variant.
    const argon = resolveAgyCliRoutes({
      routine: { model: 'gemini-4-argon-high' },
      repair: { model: 'gemini-4-argon' },
      critic: { model: 'gemini-4-argon', effort: 'low' },
      'expert-critic': { model: 'gemini-4-argon', effort: 'high' },
    });
    expect(argon).toEqual({
      routine: { model: 'gemini-4-argon-medium', effort: 'medium' },
      repair: { model: 'gemini-4-argon-medium', effort: 'medium' },
      critic: { model: 'gemini-4-argon-medium', effort: 'medium' },
      'expert-critic': { model: 'gemini-4-argon-high', effort: 'high' },
    });

    const fixedMedium = resolveAgyCliRoutes({
      routine: { model: 'gpt-oss-120b-medium' },
      'expert-critic': { model: 'gpt-oss-120b', effort: 'high' },
    });
    expect(fixedMedium.routine).toEqual({ model: 'gpt-oss-120b-medium', effort: 'medium' });
    expect(fixedMedium['expert-critic']).toEqual({ model: 'gpt-oss-120b-medium', effort: 'medium' });

    const fixedOrchestrator = resolveAgyCliRoutes({ routine: { model: 'gemini-pro-orchestrator' } });
    expect(fixedOrchestrator.routine).toEqual({ model: 'gemini-pro-orchestrator', effort: 'low' });

    const explicitXhigh = resolveAgyCliRoutes({
      'expert-critic': { model: 'gemini-4-neon-high', effort: 'xhigh' },
    });
    expect(explicitXhigh['expert-critic']).toEqual({ model: 'gemini-4-neon-xhigh', effort: 'xhigh' });

    expect(() => createAgyCliRoutingPolicy({ routes: { routine: { model: 'INVALID MODEL' } } })).toThrow();
    expect(() => createAgyCliRoutingPolicy({ routes: { routine: { effort: 'turbo' as never } } })).toThrow();
    expect(() => backend({ executablePath: 'agy' })).toThrow('absolute');
  });
});

describe('Agy CLI planner/critic backend with injected process results', () => {
  it('reports agy-cli provider readiness once the pinned executable verifies', async () => {
    const status = await backend().status(signal());
    expect(status).toMatchObject({ runtime: 'ready', provider: 'agy-cli', model: MODEL, providerReady: true, imageService: null, modelRouting: policy });
    vi.mocked(verifyAgyExecutable).mockRejectedValueOnce(new Error('profile'));
    expect((await backend().status(signal())).providerReady).toBe(false);
  });

  it('returns the shared-validated proposal with a $0 receipt and preserves caller request identity', async () => {
    const observer = vi.fn<(value: AgyCliTurnDiagnostic) => void>();
    const result = await backend({ onDiagnostic: observer }).propose(request, signal());
    expect(result.proposal).toEqual(finish.proposal);
    expect(result.receipt).toEqual({
      taskId: 'task-1', intentEpoch: 0, policyId: policy.policyId, route: 'routine', model: MODEL, reservedMicros: 1000,
      usage: { inputTokens: 360, outputTokens: 10, cachedInputTokens: 300, cacheWriteTokens: 0, estimatedCostMicros: 0 },
    });
    expect(parseGeneralImageModelReceipt(result.receipt)).toEqual(result.receipt);
    expect(observer.mock.calls[0]![0]).toMatchObject({ stage: 'validated', delivery: 'pending', route: 'routine', effort: 'low', chargedMicros: 0 });
    expect(vi.mocked(projectAgyRequest).mock.calls.at(-1)![0]).toBe(request);
    expect(vi.mocked(admitAgyStream).mock.calls.at(-1)![1]).toBe(request);
  });

  it('admits long completed Carbon turns with real token counts and $0 receipts admitted by the shared policy and receipt parsers', async () => {
    vi.mocked(runAgyCliProcess).mockResolvedValueOnce(success(stream(finish, {
      inputTokens: 95_000,
      outputTokens: 22_400,
      cachedReadTokens: 48_000,
      cachedWriteTokens: 0,
      thoughtTokens: 14_000,
      totalTokens: 165_400,
    })));
    const longResult = await backend().propose(request, signal());
    expect(longResult.proposal).toEqual(finish.proposal);
    expect(longResult.receipt.usage).toEqual({
      inputTokens: 143_000,
      outputTokens: 22_400,
      cachedInputTokens: 48_000,
      cacheWriteTokens: 0,
      estimatedCostMicros: 0,
    });
    expect(parseGeneralImageModelReceipt(longResult.receipt)).toEqual(longResult.receipt);
    expect(isModelUsageWithinPolicy(longResult.receipt.usage!, policy)).toBe(true);

    // Even a completed turn exceeding 1M input / 64k output is recorded honestly and never refused for length.
    vi.mocked(runAgyCliProcess).mockResolvedValueOnce(success(stream(finish, {
      inputTokens: 1_120_000,
      outputTokens: 70_000,
      cachedReadTokens: 0,
      cachedWriteTokens: 0,
      totalTokens: 1_190_000,
    })));
    const extremeResult = await backend().propose(request, signal());
    expect(extremeResult.receipt.usage).toEqual({
      inputTokens: 1_120_000,
      outputTokens: 70_000,
      cachedInputTokens: 0,
      cacheWriteTokens: 0,
      estimatedCostMicros: 0,
    });
    expect(parseGeneralImageModelReceipt(extremeResult.receipt)).toEqual(extremeResult.receipt);
    expect(isModelUsageWithinPolicy(extremeResult.receipt.usage!, policy)).toBe(true);
  });

  it('reports auth and usage-limit failures once via onUnavailable and maps refusalCause', async () => {
    const said = vi.fn();
    vi.mocked(runAgyCliProcess)
      .mockResolvedValueOnce({ stdout: new Uint8Array(), receipt: { ...processReceipt, failure: 'protocol-error', exitCode: 1 }, notSignedIn: true })
      .mockResolvedValueOnce({ stdout: new Uint8Array(), receipt: { ...processReceipt, failure: 'protocol-error', exitCode: 1 }, usageLimited: true });
    const provider = backend({ onUnavailable: said });
    await expect(provider.propose(request, signal())).rejects.toMatchObject({ reason: 'provider-refused', refusalCause: 'provider-auth' });
    await expect(provider.propose(request, signal())).rejects.toMatchObject({ reason: 'provider-refused', refusalCause: 'provider-rate-limited' });
    expect(said.mock.calls).toEqual([[AGY_CLI_NOT_SIGNED_IN], [AGY_CLI_USAGE_LIMIT]]);
  });

  it('names a used-up quota apart from a rate limit and still reports the usage limit once', async () => {
    const said = vi.fn();
    vi.mocked(runAgyCliProcess)
      .mockResolvedValueOnce({ stdout: new Uint8Array(), receipt: { ...processReceipt, failure: 'protocol-error', exitCode: 1 }, usageLimited: true, quotaExhausted: true })
      .mockResolvedValueOnce({ stdout: new Uint8Array(), receipt: { ...processReceipt, failure: 'protocol-error', exitCode: 1 }, usageLimited: true });
    const provider = backend({ onUnavailable: said });
    await expect(provider.propose(request, signal())).rejects.toMatchObject({ reason: 'provider-refused', refusalCause: 'provider-quota' });
    await expect(provider.propose(request, signal())).rejects.toMatchObject({ reason: 'provider-refused', refusalCause: 'provider-rate-limited' });
    expect(said.mock.calls).toEqual([[AGY_CLI_USAGE_LIMIT]]);
  });

  it('reports a used-up quota in status until a clean turn, without changing readiness', async () => {
    vi.mocked(runAgyCliProcess)
      .mockResolvedValueOnce({ stdout: new Uint8Array(), receipt: { ...processReceipt, failure: 'protocol-error', exitCode: 1 }, usageLimited: true, quotaExhausted: true })
      .mockResolvedValueOnce(success(stream()));
    const provider = backend();
    expect(await provider.status(signal())).not.toHaveProperty('providerState');
    await expect(provider.propose(request, signal())).rejects.toMatchObject({ refusalCause: 'provider-quota' });
    const limited = await provider.status(signal());
    expect(limited.providerState?.kind).toBe('quota');
    expect(limited.providerReady).toBe(true);
    await provider.propose(request, signal());
    expect(await provider.status(signal())).not.toHaveProperty('providerState');
  });

  it('takes the end of a used-up quota only from the turn\u2019s own refusal, never from the server\u2019s shared error output', async () => {
    const NOW = Date.UTC(2026, 11, 1), HOUR = 3_600_000;
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    try {
      const refused = (own: string | null, over: Partial<AgyProcessResult['receipt']> = {}): AgyProcessResult => ({
        stdout: new Uint8Array(), usageLimited: true, quotaExhausted: true, ...(own === null ? {} : { ownPromptRefused: true, ownPromptError: own }),
        receipt: { ...processReceipt, failure: 'protocol-error', exitCode: 1, errorDetail: 'error: Individual quota reached for this model family. Resets in 4h27m19s AGY_ERROR: {"short_error":"RESOURCE_EXHAUSTED (code 429): Individual quota reached..."', ...over },
      });
      const own = (message: string) => JSON.stringify({ code: -32000, message });
      const provider = backend(), used = { kind: 'usage-limit', tool: 'agy-cli' };
      const failure = async (result: AgyProcessResult) => {
        vi.mocked(runAgyCliProcess).mockResolvedValueOnce(result);
        return await provider.propose(request, signal()).catch((value: unknown) => value) as GeneralImageModelTurnError;
      };
      const state = async () => (await provider.status(signal())).providerState;

      expect((await failure(refused(own('RESOURCE_EXHAUSTED: Individual quota reached. Resets in 1h0m0s')))).problem).toEqual({ ...used, until: NOW + HOUR });
      expect(await state()).toEqual({ kind: 'quota', since: NOW, until: NOW + HOUR });
      vi.setSystemTime(NOW + HOUR);
      expect(await state()).toBeUndefined();
      const notice = Buffer.from(stream().toString().trim().split('\n').map(line => JSON.parse(line) as Record<string, unknown>).map(frame => JSON.stringify(
        frame.method === 'session/update' ? { ...frame, params: { sessionId: 'sess-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '\u26A0 Individual quota reached. Resets in 2h0m0s.' } } } }
          : frame.id === AGY_ACP_ID_PROMPT ? { ...frame, result: { stopReason: 'end_turn' } } : frame)).join('\n'));
      expect((await failure(success(notice))).problem).toEqual({ ...used, until: NOW + 3 * HOUR });
      expect(await state()).toMatchObject({ kind: 'quota', until: NOW + 3 * HOUR });

      // The line above stays in the server's error output after the plan is back: later failures carry it, and it is not theirs.
      vi.setSystemTime(NOW + 5 * HOUR);
      expect((await failure(refused(null, { failure: 'deadline' }))).refusalCause).toBe('turn-deadline');
      for (const message of [null, own('internal failure'), own('internal failure. Resets in 1h0m0s'), own('RESOURCE_EXHAUSTED: rate limit reached. Resets in 0m9s')]) {
        expect((await failure(refused(message))).problem, String(message)).toEqual(used);
        expect(await state(), String(message)).toEqual({ kind: 'quota', since: NOW + 5 * HOUR });
      }
    } finally { vi.useRealTimers(); }
  });

  it('gives an unrelated failure on the same warm server no time from an earlier refusal\u2019s line', async () => {
    const root = await mkdtemp(join(await realpath(tmpdir()), 'gia-agy-limit-test-')), path = join(root, 'agy-stand-in');
    const line = (wait: string) => ({ stderr: `error: Individual quota reached for this model family. Resets in ${wait}`, notice: `\u26A0 Individual quota reached. Resets in ${wait}.` });
    // The real warm runner around a stand-in agy: each prompt takes the next step. The count outlives the process, because
    // an unrelated failure is tried once more on a fresh one.
    await writeFile(path, `#!${process.execPath}
      const steps = ${JSON.stringify([line('4h27m19s'), line('3h57m19s'), { error: 'internal failure' }])};
      const fs = require('node:fs'), log = ${JSON.stringify(join(root, 'prompts'))};
      let sessions = 0;
      const send = frame => console.log(JSON.stringify({ jsonrpc: '2.0', ...frame }));
      require('node:readline').createInterface({ input: process.stdin }).on('line', text => {
        const { id, method, params } = JSON.parse(text);
        if (method === 'initialize') return send({ id, result: { protocolVersion: 1 } });
        if (method === 'session/new') return send({ id, result: { sessionId: 's-' + ++sessions, configOptions: [] } });
        if (method !== 'session/prompt') { if (id !== undefined) send({ id, result: {} }); return; }
        fs.appendFileSync(log, '.');
        const step = steps[Math.min(fs.statSync(log).size, steps.length) - 1];
        if (step.error) return send({ id, error: { code: -32603, message: step.error } });
        process.stderr.write(step.stderr + '\\n', () => setTimeout(() => {
          send({ method: 'session/update', params: { sessionId: params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: step.notice } } } });
          send({ id, result: { stopReason: 'end_turn' } });
        }, 50));
      });
    `, { mode: 0o700 });
    const info = await stat(path);
    vi.mocked(verifyAgyExecutable).mockResolvedValue({ path, requestedPath: path, identity: [info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs, info.mode].join(':') });
    vi.mocked(createAgyAcpWarmRunner).mockImplementation((await vi.importActual<typeof import('./agyCliProcess')>('./agyCliProcess')).createAgyAcpWarmRunner);
    const NOW = Date.UTC(2026, 11, 1), HOUR = 3_600_000, until = NOW + 16_039_000;
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    const provider = backend({ executablePath: path });
    try {
      const failure = async () => await provider.propose(request, signal()).catch((value: unknown) => value) as GeneralImageModelTurnError;
      expect((await failure()).problem).toMatchObject({ kind: 'usage-limit', until });
      vi.setSystemTime(NOW + HOUR / 2);
      expect((await failure()).problem).toMatchObject({ kind: 'usage-limit', until });
      vi.setSystemTime(NOW + 5 * HOUR);
      const later = await failure();
      expect(later.detail).toContain('internal failure');
      expect(later.problem ?? null).toBeNull();
      expect(later.refusalCause ?? null).toBeNull();
      expect((await stat(join(root, 'prompts'))).size).toBe(4);
      expect((await provider.status(signal())).providerState?.until).toBeUndefined();
    } finally {
      vi.useRealTimers();
      await provider.close?.();
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);

  it('does not pair an earlier rate limit with a status made unready by a failed executable check', async () => {
    vi.mocked(runAgyCliProcess)
      .mockResolvedValueOnce({ stdout: new Uint8Array(), receipt: { ...processReceipt, failure: 'protocol-error', exitCode: 1 }, usageLimited: true })
      .mockResolvedValueOnce({ stdout: new Uint8Array(), receipt: { ...processReceipt, pid: null, failure: 'spawn-error', exitCode: 1 } });
    const provider = backend();
    await expect(provider.propose(request, signal())).rejects.toMatchObject({ refusalCause: 'provider-rate-limited' });
    await expect(provider.propose(request, signal())).rejects.toThrow();
    vi.mocked(verifyAgyExecutable).mockRejectedValueOnce(new Error('profile mismatch after an agy update'));
    const unready = await provider.status(signal());
    expect(unready.providerReady).toBe(false);
    expect(unready).not.toHaveProperty('providerState');
  });

  it('reports sign-out and lets a rate limit lapse after two minutes', async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(runAgyCliProcess)
        .mockResolvedValueOnce({ stdout: new Uint8Array(), receipt: { ...processReceipt, failure: 'protocol-error', exitCode: 1 }, notSignedIn: true })
        .mockResolvedValueOnce({ stdout: new Uint8Array(), receipt: { ...processReceipt, failure: 'protocol-error', exitCode: 1 }, usageLimited: true });
      const provider = backend();
      await expect(provider.propose(request, signal())).rejects.toMatchObject({ refusalCause: 'provider-auth' });
      expect((await provider.status(signal())).providerState?.kind).toBe('signed-out');
      await expect(provider.propose(request, signal())).rejects.toMatchObject({ refusalCause: 'provider-rate-limited' });
      expect((await provider.status(signal())).providerState?.kind).toBe('rate-limited');
      vi.advanceTimersByTime(119_000);
      expect((await provider.status(signal())).providerState?.kind).toBe('rate-limited');
      vi.advanceTimersByTime(1_000);
      expect(await provider.status(signal())).not.toHaveProperty('providerState');
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports an uncertain-cleanup halt with its end time while halted', async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(runAgyCliProcess).mockResolvedValueOnce({ stdout: stream(), receipt: { ...processReceipt, groupAbsent: false } });
      const provider = backend({ haltCooldownMs: 60_000 });
      const before = Date.now();
      await provider.propose(request, signal());
      vi.advanceTimersByTime(10_000);
      const halted = await provider.status(signal());
      expect(halted.providerReady).toBe(false);
      expect(halted.providerState).toEqual({ kind: 'halted', since: before, until: before + 60_000 });
      expect(halted.providerState!.until! - halted.providerState!.since).toBe(60_000);
      vi.advanceTimersByTime(50_000);
      expect(await provider.status(signal())).not.toHaveProperty('providerState');
    } finally {
      vi.useRealTimers();
    }
  });

  it('latches uncertain cleanup and refuses later turns or readiness', async () => {
    vi.mocked(verifyAgyExecutable).mockRejectedValueOnce(new AgyCliCleanupUncertainError());
    const provider = backend();
    await expect(provider.propose(request, signal())).rejects.toMatchObject({ reason: 'model-provider-unavailable' });
    expect((await provider.status(signal())).providerReady).toBe(false);
    expect(verifyAgyExecutable).toHaveBeenCalledTimes(1);
  });

  it('clears an uncertain-cleanup halt after the cooling-off period and verifies the executable again', async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(runAgyCliProcess).mockResolvedValueOnce({ stdout: stream(), receipt: { ...processReceipt, groupAbsent: false } });
      const provider = backend({ haltCooldownMs: 60_000 });
      await provider.propose(request, signal());
      expect(verifyAgyExecutable).toHaveBeenCalledTimes(1);
      // Halted: turns and readiness refuse without spawning or verifying.
      await expect(provider.propose(request, signal())).rejects.toMatchObject({ reason: 'model-provider-unavailable' });
      vi.advanceTimersByTime(59_000);
      expect((await provider.status(signal())).providerReady).toBe(false);
      expect(runAgyCliProcess).toHaveBeenCalledTimes(1);
      expect(verifyAgyExecutable).toHaveBeenCalledTimes(1);
      // After the cooling-off period the next status probe re-verifies and reports ready, and turns run again.
      vi.advanceTimersByTime(1_000);
      expect((await provider.status(signal())).providerReady).toBe(true);
      expect(verifyAgyExecutable).toHaveBeenCalledTimes(2);
      await expect(provider.propose(request, signal())).resolves.toMatchObject({ proposal: { kind: 'finish' } });
      expect(runAgyCliProcess).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('backs off a persistently leaking executable instead of re-spawning once per cooling-off forever', async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(verifyAgyExecutable).mockReset();
      vi.mocked(verifyAgyExecutable).mockRejectedValue(new AgyCliCleanupUncertainError());
      const provider = backend({ haltCooldownMs: 60_000 });
      for (let i = 0; i < 240; i += 1) {
        expect((await provider.status(signal())).providerReady).toBe(false);
        vi.advanceTimersByTime(15_000);
      }
      expect(vi.mocked(verifyAgyExecutable).mock.calls.length).toBeLessThanOrEqual(8);
    } finally { vi.useRealTimers(); }
  });

  it('backs off turns whose process group stays alive', async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(runAgyCliProcess).mockReset();
      vi.mocked(runAgyCliProcess).mockResolvedValue({ stdout: stream(), receipt: { ...processReceipt, groupAbsent: false } } as never);
      const provider = backend({ haltCooldownMs: 60_000 });
      for (let i = 0; i < 10; i += 1) { await provider.propose(request, signal()).catch(() => undefined); vi.advanceTimersByTime(60_000); }
      expect(vi.mocked(runAgyCliProcess).mock.calls.length).toBeLessThanOrEqual(5);
    } finally { vi.useRealTimers(); }
  });

  it('refuses a halt cooling-off outside its bounds', () => {
    expect(() => backend({ haltCooldownMs: 10 })).toThrow('Invalid Antigravity CLI routing configuration.');
  });

  it('refuses mismatched policy, wrong role/route, low budget, and imageEdit calls', async () => {
    const provider = backend();
    await expect(provider.propose({ ...request, routingPolicyId: 'f'.repeat(64) }, signal())).rejects.toMatchObject({ reason: 'provider-refused' });
    await expect(provider.propose(turn('planner', 'critic'), signal())).rejects.toMatchObject({ reason: 'provider-refused' });
    await expect(provider.propose({ ...request, maxModelCostMicros: 999 }, signal())).rejects.toMatchObject({ reason: 'provider-refused', refusalCause: 'allowance-exhausted' });
    await expect(provider.imageEdit({} as never, signal())).rejects.toThrow('unavailable');
    expect(runAgyCliProcess).not.toHaveBeenCalled();
  });

  it('defaults turnTimeoutMs to 300s and allows a 9-minute turn when configured with turnTimeoutMs=600s', async () => {
    vi.useFakeTimers();
    try {
      const startNow = performance.now();
      await backend().propose(request, signal(), Date.now() + 3_600_000);
      const defaultDeadline = vi.mocked(runAgyCliProcess).mock.calls[0]![0].deadline;
      expect(defaultDeadline - startNow).toBeGreaterThanOrEqual(299_000);
      expect(defaultDeadline - startNow).toBeLessThanOrEqual(301_000);

      vi.mocked(runAgyCliProcess).mockImplementationOnce(async input => {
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

  it('closes the warm ACP runner when backend.close() is called directly or through mixedBackend', async () => {
    const provider = backend();
    await provider.close?.();
    expect(warmCloseSpy).toHaveBeenCalledTimes(1);

    const mixed = createGeneralImageMixedBackend({
      planner: provider,
      imageService: {
        status: async () => { throw new Error('unused'); },
        imageEdit: async () => { throw new Error('unused'); },
      },
    });
    await mixed.close?.();
    expect(warmCloseSpy).toHaveBeenCalledTimes(2);
  });

  it('retries once on invalid-proposal with the exact validation error appended and skips retry when no deadline room remains', async () => {
    const invalidFinish = { proposal: { ...finish.proposal, summary: '' } };
    vi.mocked(runAgyCliProcess)
      .mockResolvedValueOnce(success(stream(invalidFinish)))
      .mockResolvedValueOnce(success(stream(finish)));
    const recovered = await backend().propose(request, signal());
    expect(recovered.proposal).toEqual(finish.proposal);
    expect(recovered.receipt).toMatchObject({ proposalDiagnostics: [{ path: 'proposal', reason: 'invalid-structure' }] });
    expect(runAgyCliProcess).toHaveBeenCalledTimes(2);
    const firstBlocks = vi.mocked(runAgyCliProcess).mock.calls[0]![0].promptBlocks;
    const retryBlocks = vi.mocked(runAgyCliProcess).mock.calls[1]![0].promptBlocks;
    expect(retryBlocks.slice(0, firstBlocks.length)).toEqual(firstBlocks);
    const feedbackBlock = retryBlocks.at(-1);
    expect(feedbackBlock?.type).toBe('text');
    expect((feedbackBlock as { text: string }).text).toContain('finish proposal does not parse');

    // Second consecutive invalid-proposal returns the repairable refusal with the receipt.
    vi.mocked(runAgyCliProcess).mockClear();
    vi.mocked(runAgyCliProcess)
      .mockResolvedValueOnce(success(stream(invalidFinish)))
      .mockResolvedValueOnce(success(stream(invalidFinish)));
    const err = await backend().propose(request, signal()).catch((value: unknown) => value) as GeneralImageModelTurnError;
    expect(runAgyCliProcess).toHaveBeenCalledTimes(2);
    expect(err.reason).toBe('invalid-proposal');
    expect(err.receipt?.usage?.inputTokens).toBe(360);
    expect(parseGeneralImageModelReceipt(err.receipt)).not.toBeNull();

    // Feeds back capability-refusal details and skips retry when < 5s remains before deadline.
    vi.mocked(runAgyCliProcess).mockClear();
    const disallowed = { proposal: { kind: 'inspect', views: [{ assetId: 'source', rect: { x: 0, y: 0, width: 1, height: 1 } }] } };
    vi.mocked(runAgyCliProcess).mockResolvedValueOnce(success(stream(disallowed)));
    await expect(backend().propose(request, signal(), Date.now() + 4_500)).rejects.toMatchObject({ reason: 'invalid-proposal' });
    expect(runAgyCliProcess).toHaveBeenCalledTimes(1);
  });

  it('forwards the 120 s inactivity watchdog without lowering turnTimeoutMs and retries once on inactivity', async () => {
    expect(AGY_CLI_INACTIVITY_TIMEOUT_MS).toBe(120_000);
    const inactive: AgyProcessResult = { stdout: new Uint8Array(), receipt: { ...processReceipt, exitCode: null, failure: 'inactivity' } };
    vi.mocked(runAgyCliProcess).mockResolvedValueOnce(inactive).mockResolvedValueOnce(success());
    const before = performance.now();
    const recovered = await backend({ turnTimeoutMs: 600_000 }).propose(request, signal());
    expect(recovered.proposal).toEqual(finish.proposal);
    expect(runAgyCliProcess).toHaveBeenCalledTimes(2);
    const firstCall = vi.mocked(runAgyCliProcess).mock.calls[0]![0];
    expect(firstCall.inactivityTimeoutMs).toBe(120_000);
    expect(firstCall.deadline - before).toBeGreaterThan(590_000);

    vi.mocked(runAgyCliProcess).mockClear();
    vi.mocked(runAgyCliProcess).mockResolvedValueOnce(inactive).mockResolvedValueOnce(inactive);
    await expect(backend({ inactivityTimeoutMs: 60_000 }).propose(request, signal())).rejects.toMatchObject({
      reason: 'provider-refused',
      detail: 'agy-cli:process:inactivity',
    });
    expect(runAgyCliProcess).toHaveBeenCalledTimes(2);
    expect(vi.mocked(runAgyCliProcess).mock.calls[0]![0].inactivityTimeoutMs).toBe(60_000);
  });

  it('retries once on a clean transient protocol-error without retrying auth, quota, or permission-denial failures and surfaces sanitized errorDetail', async () => {
    const transient: AgyProcessResult = {
      stdout: new Uint8Array(),
      receipt: { ...processReceipt, exitCode: 0, failure: 'protocol-error', errorDetail: 'session/prompt error: {"code":-32603,"message":"internal"}' },
    };
    vi.mocked(runAgyCliProcess).mockResolvedValueOnce(transient).mockResolvedValueOnce(success());
    const recovered = await backend().propose(request, signal());
    expect(recovered.proposal).toEqual(finish.proposal);
    expect(runAgyCliProcess).toHaveBeenCalledTimes(2);

    vi.mocked(runAgyCliProcess).mockClear();
    vi.mocked(runAgyCliProcess).mockResolvedValueOnce(transient).mockResolvedValueOnce(transient);
    await expect(backend().propose(request, signal())).rejects.toMatchObject({
      reason: 'provider-refused',
      detail: 'agy-cli:process:protocol-error (session/prompt error: {"code":-32603,"message":"internal"})',
    });
    expect(runAgyCliProcess).toHaveBeenCalledTimes(2);

    vi.mocked(runAgyCliProcess).mockClear();
    const denied: AgyProcessResult = {
      stdout: new Uint8Array(),
      receipt: { ...processReceipt, exitCode: 0, permissionDenials: 1, failure: 'protocol-error', errorDetail: 'denied' },
    };
    vi.mocked(runAgyCliProcess).mockResolvedValueOnce(denied);
    await expect(backend().propose(request, signal())).rejects.toMatchObject({
      reason: 'provider-refused',
      detail: 'agy-cli:process:protocol-error (denied)',
    });
    expect(runAgyCliProcess).toHaveBeenCalledTimes(1);
  });

  it('gives the hold back only while no attempt of the turn may have been sent', async () => {
    const attempt = (receipt: Partial<AgyProcessResult['receipt']>, extra: Partial<AgyProcessResult> = {}): AgyProcessResult =>
      ({ stdout: new Uint8Array(), receipt: { ...processReceipt, exitCode: null, failure: 'protocol-error', ...receipt }, ...extra });
    const neverSent = attempt({}, { promptNeverSent: true });
    const ends = async (...attempts: AgyProcessResult[]) => {
      vi.mocked(runAgyCliProcess).mockReset();
      for (const result of attempts) vi.mocked(runAgyCliProcess).mockResolvedValueOnce(result);
      const error: unknown = await backend().propose(request, signal()).catch((reason: unknown) => reason);
      expect(runAgyCliProcess).toHaveBeenCalledTimes(attempts.length);
      expect(error).toBeInstanceOf(GeneralImageModelTurnError);
      return error instanceof UnsentModelTurnError ? 'unsent' : 'uncertain';
    };
    expect(await ends(neverSent, neverSent)).toBe('unsent');
    // The first attempt's prompt may have reached agy: the second attempt's early refusal does not undo that.
    expect(await ends(attempt({}), neverSent)).toBe('uncertain');
    expect(await ends(attempt({ failure: 'inactivity' }), attempt({ failure: 'spawn-error', pid: null }))).toBe('uncertain');
    // Timeouts and an unproved cleanup stay uncertain, whatever the runner says of the prompt.
    expect(await ends(attempt({ failure: 'deadline' }, { promptNeverSent: true }))).toBe('uncertain');
    expect(await ends(attempt({ failure: 'cleanup-uncertain', groupAbsent: false }, { promptNeverSent: true }))).toBe('uncertain');

    // A runner that throws after naming its server may have written the prompt; one that throws before did not.
    for (const started of [true, false]) {
      vi.mocked(runAgyCliProcess).mockReset();
      vi.mocked(runAgyCliProcess).mockImplementationOnce(async input => { if (started) input.onStart?.(7); throw new Error('disk full'); });
      const error: unknown = await backend().propose(request, signal()).catch((reason: unknown) => reason);
      expect(error).toMatchObject({ detail: 'agy-cli:process:setup', receipt: null });
      expect(error instanceof UnsentModelTurnError).toBe(!started);
    }
  });

  it('caps agy-cli repair turns at 240s by default, respects a lower turnTimeoutMs override, and reports refusalCause turn-deadline on deadline failure', async () => {
    vi.useFakeTimers();
    try {
      const repairRequest = turn('planner', 'repair');
      const taskDeadline = Date.now() + 3_600_000;

      // Default (turnTimeoutMs=300s) and higher --planner-turn-timeout-sec=600s both cap repair turns at 240s.
      const t0 = performance.now();
      await backend({ turnTimeoutMs: 600_000 }).propose(repairRequest, signal(), taskDeadline);
      const repairDeadline600 = vi.mocked(runAgyCliProcess).mock.calls[0]![0].deadline;
      expect(repairDeadline600 - t0).toBeGreaterThanOrEqual(239_000);
      expect(repairDeadline600 - t0).toBeLessThanOrEqual(241_000);

      // Routine turns still get the full configured 600s turnTimeoutMs.
      vi.mocked(runAgyCliProcess).mockClear();
      const t1 = performance.now();
      await backend({ turnTimeoutMs: 600_000 }).propose(turn('planner', 'routine'), signal(), taskDeadline);
      const routineDeadline600 = vi.mocked(runAgyCliProcess).mock.calls[0]![0].deadline;
      expect(routineDeadline600 - t1).toBeGreaterThanOrEqual(599_000);
      expect(routineDeadline600 - t1).toBeLessThanOrEqual(601_000);

      // A lower --planner-turn-timeout-sec (e.g. 120s) overrides the 240s repair cap downward.
      vi.mocked(runAgyCliProcess).mockClear();
      const t2 = performance.now();
      await backend({ turnTimeoutMs: 120_000 }).propose(repairRequest, signal(), taskDeadline);
      const repairDeadline120 = vi.mocked(runAgyCliProcess).mock.calls[0]![0].deadline;
      expect(repairDeadline120 - t2).toBeGreaterThanOrEqual(119_000);
      expect(repairDeadline120 - t2).toBeLessThanOrEqual(121_000);

      // Process deadline failure surfaces refusalCause: 'turn-deadline'.
      vi.mocked(runAgyCliProcess).mockResolvedValueOnce({
        stdout: new Uint8Array(),
        receipt: { ...processReceipt, exitCode: null, failure: 'deadline' },
      });
      await expect(backend({ turnTimeoutMs: 600_000 }).propose(repairRequest, signal(), taskDeadline)).rejects.toMatchObject({
        reason: 'provider-refused',
        detail: 'agy-cli:process:deadline',
        refusalCause: 'turn-deadline',
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('executes every turn statelessly without warm session reuse and retries once on binding-refused invalid-json', async () => {
    const sourcePreview = { assetId: 'source', role: 'source' as const, width: 1, height: 1, dataUrl: 'data:image/png;base64,YWJj' };
    const planAnswer = { proposal: { kind: 'plan', requirements: ['Recolor the chair.'], methodRequirements: [], summary: 'Plan ready.', initialAction: null } };
    const provider = backend();

    vi.mocked(runAgyCliProcess)
      .mockResolvedValueOnce({ ...success(stream(planAnswer, { inputTokens: 25_000, outputTokens: 80, cachedReadTokens: 0, cachedWriteTokens: 0, totalTokens: 25_080 })), sessionId: 'sess-p1' })
      .mockResolvedValueOnce({ ...success(stream(finish, { inputTokens: 12_000, outputTokens: 60, cachedReadTokens: 0, cachedWriteTokens: 0, totalTokens: 12_060 })), sessionId: 'sess-p2' });

    const req1: GeneralImageModelRequest = { ...request, shareEvidence: true, previews: [sourcePreview], step: 1 };
    const res1 = await provider.propose(req1, signal());
    expect(res1.proposal.kind).toBe('plan');

    const req2: GeneralImageModelRequest = { ...req1, routing: { route: 'repair', reason: 'candidate-revision' }, planAllowed: false, step: 2, feedback: 'Clean rim.' };
    const res2 = await provider.propose(req2, signal());
    expect(res2.proposal.kind).toBe('finish');

    const call1 = vi.mocked(runAgyCliProcess).mock.calls[0]![0];
    const call2 = vi.mocked(runAgyCliProcess).mock.calls[1]![0];
    expect(call1.sessionKey).toBeUndefined();
    expect(call2.sessionKey).toBeUndefined();
    expect(call2.expectedSessionId).toBeUndefined();
    expect(call2.continuationPromptBlocks).toBeUndefined();
    expect(call2.promptBlocks.filter(b => b.type === 'image')).toHaveLength(1);

    // Tool-refused turns still fail closed immediately.
    const toolStream = Buffer.from([
      { jsonrpc: '2.0', id: AGY_ACP_ID_INITIALIZE, result: { protocolVersion: 1 } },
      { jsonrpc: '2.0', id: AGY_ACP_ID_SESSION_NEW, result: { sessionId: 'sess-tool' } },
      { jsonrpc: '2.0', id: AGY_ACP_ID_SET_MODEL, result: {} },
      { jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'sess-tool', update: { sessionUpdate: 'tool_call', name: 'run_command' } } },
      { jsonrpc: '2.0', id: AGY_ACP_ID_PROMPT, result: { stopReason: 'end_turn', usage: { inputTokens: 100, outputTokens: 10 } } },
    ].map(f => JSON.stringify(f)).join('\n') + '\n');
    vi.mocked(runAgyCliProcess).mockResolvedValueOnce({ ...success(toolStream), sessionId: 'sess-tool' });
    await expect(provider.propose(req1, signal())).rejects.toMatchObject({ reason: 'provider-refused', detail: 'agy-cli:tool-refused' });

    // Non-binding invalid-json (invalid UTF-8) fails closed immediately without retrying.
    vi.mocked(runAgyCliProcess).mockClear();
    vi.mocked(runAgyCliProcess).mockResolvedValueOnce({ ...success(Uint8Array.of(255)), sessionId: 'sess-utf8' });
    await expect(provider.propose(req2, signal())).rejects.toMatchObject({ reason: 'invalid-json', detail: 'agy-cli:invalid-utf8' });
    expect(runAgyCliProcess).toHaveBeenCalledTimes(1);
  });
});
