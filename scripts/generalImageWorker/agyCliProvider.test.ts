import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { isModelUsageWithinPolicy, parseGeneralImageModelReceipt, parseGeneralImageModelRoutingPolicy } from '@/lib/automation/generalImage/modelRouting';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageModelRoute } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, type GeneralImageQualityReviewContext } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import {
  AGY_CLI_INACTIVITY_TIMEOUT_MS,
  AGY_CLI_MAX_SESSION_CONTEXT_TOKENS,
  AGY_CLI_MAX_SUPERSEDED_SESSION_IMAGES,
  AGY_CLI_NOT_SIGNED_IN,
  AGY_CLI_USAGE_LIMIT,
  createAgyCliGeneralImageProviderBackend,
  createAgyCliRoutingPolicy,
  resolveAgyCliRoutes,
  resolveAgySessionKey,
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

const MODEL = 'gemini-4-neon-low';
const EXPERT_MODEL = 'gemini-4-neon-medium';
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
  it('defaults to low/low/low/medium, applies family per-route efforts over model suffix unless explicit, and clamps models lacking low', () => {
    expect(parseGeneralImageModelRoutingPolicy(policy)).toEqual(policy);
    expect(policy).toMatchObject({ plannerProvider: 'agy-cli', plannerAdapterRevision: 'agy-cli-acp-v1', maxInputTokens: 1_048_576, maxOutputTokens: 65_536 });
    expect(policy.routine).toEqual({ model: MODEL, maxCostMicrosPerCall: 1000 });
    expect(policy.repair).toEqual({ model: MODEL, maxCostMicrosPerCall: 1000 });
    expect(policy.critic).toEqual({ model: MODEL, maxCostMicrosPerCall: 1000 });
    expect(policy['expert-critic']).toEqual({ model: EXPERT_MODEL, maxCostMicrosPerCall: 1000 });

    const defaults = resolveAgyCliRoutes();
    expect(defaults).toEqual({
      routine: { model: 'gemini-4-neon-low', effort: 'low' },
      repair: { model: 'gemini-4-neon-low', effort: 'low' },
      critic: { model: 'gemini-4-neon-low', effort: 'low' },
      'expert-critic': { model: 'gemini-4-neon-medium', effort: 'medium' },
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
      'expert-critic': { model: 'gemini-4-carbon-medium', effort: 'medium' },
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

  it('latches uncertain cleanup and refuses later turns or readiness', async () => {
    vi.mocked(verifyAgyExecutable).mockRejectedValueOnce(new AgyCliCleanupUncertainError());
    const provider = backend();
    await expect(provider.propose(request, signal())).rejects.toMatchObject({ reason: 'model-provider-unavailable' });
    expect((await provider.status(signal())).providerReady).toBe(false);
    expect(verifyAgyExecutable).toHaveBeenCalledTimes(1);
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

  it('reuses one warm session across planner routine and repair turns, sends delta prompts, and closes on finish or tool-refused', async () => {
    const sourcePreview = { assetId: 'source', role: 'source' as const, width: 1, height: 1, dataUrl: 'data:image/png;base64,YWJj' };
    const planAnswer = { proposal: { kind: 'plan', requirements: ['Recolor the chair.'], methodRequirements: [], summary: 'Plan ready.', initialAction: null } };
    const observer = vi.fn<(value: AgyCliTurnDiagnostic) => void>();
    const provider = backend({ onDiagnostic: observer });

    vi.mocked(runAgyCliProcess)
      .mockResolvedValueOnce({ ...success(stream(planAnswer, { inputTokens: 25_000, outputTokens: 80, cachedReadTokens: 0, cachedWriteTokens: 0, totalTokens: 25_080 })), sessionId: 'sess-p1' })
      .mockResolvedValueOnce({ ...success(stream(finish, { inputTokens: 2_500, outputTokens: 60, cachedReadTokens: 25_100, cachedWriteTokens: 0, totalTokens: 27_660 })), sessionId: 'sess-p1', sessionReused: true });

    const req1: GeneralImageModelRequest = { ...request, shareEvidence: true, previews: [sourcePreview], step: 1 };
    const res1 = await provider.propose(req1, signal());
    expect(res1.proposal.kind).toBe('plan');
    expect(warmCloseSessionSpy).not.toHaveBeenCalled();

    const req2: GeneralImageModelRequest = { ...req1, routing: { route: 'repair', reason: 'candidate-revision' }, planAllowed: false, step: 2, feedback: 'Clean rim.' };
    const res2 = await provider.propose(req2, signal());
    expect(res2.proposal.kind).toBe('finish');
    expect(res2.receipt.usage).toMatchObject({ inputTokens: 27_600, cachedInputTokens: 25_100 });

    const call1 = vi.mocked(runAgyCliProcess).mock.calls[0]![0];
    const call2 = vi.mocked(runAgyCliProcess).mock.calls[1]![0];
    expect(call1.sessionKey).toBeTruthy();
    expect(call2.sessionKey).toBe(call1.sessionKey);
    expect(call2.expectedSessionId).toBe('sess-p1');
    expect(call2.continuationPromptBlocks).toBeDefined();
    // Unchanged source image is omitted in continuationPromptBlocks while kept in cold fallback promptBlocks.
    expect(call2.continuationPromptBlocks!.filter(b => b.type === 'image')).toEqual([]);
    expect(call2.promptBlocks.filter(b => b.type === 'image')).toHaveLength(1);
    expect(observer.mock.calls[1]![0]).toMatchObject({ sessionReused: true });
    // Planner finish closes the warm session immediately.
    expect(warmCloseSessionSpy).toHaveBeenCalledWith(call1.sessionKey);

    // Tool-refused turns also close the warm session immediately so a poisoned session is never reused.
    warmCloseSessionSpy.mockClear();
    const toolStream = Buffer.from([
      { jsonrpc: '2.0', id: AGY_ACP_ID_INITIALIZE, result: { protocolVersion: 1 } },
      { jsonrpc: '2.0', id: AGY_ACP_ID_SESSION_NEW, result: { sessionId: 'sess-tool' } },
      { jsonrpc: '2.0', id: AGY_ACP_ID_SET_MODEL, result: {} },
      { jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'sess-tool', update: { sessionUpdate: 'tool_call', name: 'run_command' } } },
      { jsonrpc: '2.0', id: AGY_ACP_ID_PROMPT, result: { stopReason: 'end_turn', usage: { inputTokens: 100, outputTokens: 10 } } },
    ].map(f => JSON.stringify(f)).join('\n') + '\n');
    vi.mocked(runAgyCliProcess).mockResolvedValueOnce({ ...success(toolStream), sessionId: 'sess-tool' });
    await expect(provider.propose(req1, signal())).rejects.toMatchObject({ reason: 'provider-refused', detail: 'agy-cli:tool-refused' });
    expect(warmCloseSessionSpy).toHaveBeenCalledWith(call1.sessionKey);
  });

  it('reuses a critic session across inspect -> critique of one candidate, closes immediately on verdict, and isolates distinct candidates', async () => {
    const sourcePreview = { assetId: 'source', role: 'source' as const, width: 100, height: 100, dataUrl: 'data:image/png;base64,c291cmNl' };
    const makeCriticReq = (candId: string, candSha: string, digest: string, extraPreviews: GeneralImageModelRequest['previews'] = []): GeneralImageModelRequest => {
      const qualityEvidence: GeneralImageQualityReviewContext = {
        version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA,
        taskId: 'task-1',
        intentEpoch: 0,
        reviewUnitId: candId,
        sourceSha256: 'a'.repeat(64),
        candidateSha256: candSha,
        sourceWidth: 200,
        sourceHeight: 200,
        detailAvailability: 'unavailable',
        viewSetDigest: digest,
        views: [
          { viewId: 'quality-view-0', previewIndex: 0, assetId: 'source', role: 'source', kind: 'individual-full', width: 100, height: 100, sourceRect: { x: 0, y: 0, width: 200, height: 200 }, scale: 'downsampled', previewSha256: 'd'.repeat(64) },
          { viewId: 'quality-view-1', previewIndex: 1, assetId: candId, role: 'candidate', kind: 'individual-full', width: 100, height: 100, sourceRect: { x: 0, y: 0, width: 200, height: 200 }, scale: 'downsampled', previewSha256: 'e'.repeat(64) },
        ],
      };
      return {
        ...request,
        role: 'critic',
        routing: { route: 'critic', reason: 'critic' },
        planAllowed: false,
        assets: [{ id: 'source', name: 'source', role: 'source', width: 200, height: 200 }],
        shareEvidence: true,
        previews: [
          sourcePreview,
          { assetId: candId, role: 'candidate', width: 100, height: 100, dataUrl: `data:image/png;base64,${Buffer.from(candId).toString('base64')}` },
          ...extraPreviews,
        ],
        qualityEvidence,
        remainingInspections: 2,
        step: 3,
      };
    };

    const inspectAnswer = { proposal: { kind: 'inspect', views: [{ assetId: 'source', rect: { x: 0, y: 0, width: 40, height: 40 } }] } };
    const critiqueAnswer = {
      proposal: {
        kind: 'critique',
        verdict: 'revise',
        uncertainReason: null,
        summary: 'Left edge still shows old colour.',
        issues: ['Residual stripe on left edge.'],
        metRequirementIds: [],
        unmetRequirementIds: ['req-1'],
        sourceComparison: {
          revision: 'source-comparison-v2',
          reviewScope: 'individual-item',
          edgeEvidence: 'sufficient',
          requirements: [{ requirementId: 'req-1', sourceObservation: 'Chair is red.', candidateObservation: 'Left edge stays red.', result: 'unmet' }],
          preservation: { sourceLandmarks: ['Chair legs'], candidateDifferences: ['Chair body partially recoloured'], result: 'preserved' },
          localizedEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: null, findings: [] },
        },
      },
    };

    const provider = backend();
    const cand1Turn1 = makeCriticReq('cand-1', '1'.repeat(64), 'a'.repeat(64));
    const cand1Turn2 = makeCriticReq('cand-1', '1'.repeat(64), 'b'.repeat(64));
    const cand2Turn1 = makeCriticReq('cand-2', '2'.repeat(64), 'c'.repeat(64));

    vi.mocked(runAgyCliProcess)
      .mockResolvedValueOnce({ ...success(stream(inspectAnswer, { inputTokens: 16_000, outputTokens: 40, cachedReadTokens: 0, cachedWriteTokens: 0, totalTokens: 16_040 })), sessionId: 'sess-c1' })
      .mockResolvedValueOnce({ ...success(stream(critiqueAnswer, { inputTokens: 1_800, outputTokens: 120, cachedReadTokens: 16_050, cachedWriteTokens: 0, totalTokens: 17_970 })), sessionId: 'sess-c1', sessionReused: true })
      .mockResolvedValueOnce({ ...success(stream(critiqueAnswer, { inputTokens: 16_100, outputTokens: 120, cachedReadTokens: 0, cachedWriteTokens: 0, totalTokens: 16_220 })), sessionId: 'sess-c2' });

    const r1 = await provider.propose(cand1Turn1, signal());
    expect(r1.proposal.kind).toBe('inspect');
    expect(warmCloseSessionSpy).not.toHaveBeenCalled();

    const r2 = await provider.propose(cand1Turn2, signal());
    expect(r2.proposal.kind).toBe('critique');
    const cCall1 = vi.mocked(runAgyCliProcess).mock.calls[0]![0];
    const cCall2 = vi.mocked(runAgyCliProcess).mock.calls[1]![0];
    expect(cCall2.sessionKey).toBe(cCall1.sessionKey);
    expect(cCall2.expectedSessionId).toBe('sess-c1');
    expect(cCall2.continuationPromptBlocks).toBeDefined();
    // Final critique verdict immediately closes Candidate 1's session so no later candidate can ever observe a prior verdict.
    expect(warmCloseSessionSpy).toHaveBeenCalledWith(cCall1.sessionKey);

    await provider.propose(cand2Turn1, signal());
    const cCall3 = vi.mocked(runAgyCliProcess).mock.calls[2]![0];
    expect(cCall3.sessionKey).not.toBe(cCall1.sessionKey);
    expect(cCall3.expectedSessionId).toBeUndefined();
    expect(cCall3.continuationPromptBlocks).toBeUndefined();
    expect(resolveAgySessionKey(cand1Turn1, MODEL, 'low', 'sys')).not.toBe(resolveAgySessionKey(cand2Turn1, MODEL, 'low', 'sys'));
  });

  it('retries once inside the same warm session on invalid-json (binding-refused) with a short format correction before dropping the session', async () => {
    const readFixture = (name: string) => readFileSync(new URL(`./__fixtures__/agy-cli/${name}.jsonl`, import.meta.url));
    const sourcePreview = { assetId: 'source', role: 'source' as const, width: 1, height: 1, dataUrl: 'data:image/png;base64,YWJj' };
    const inspectAnswer = { proposal: { kind: 'inspect', views: [{ assetId: 'source', rect: { x: 0, y: 0, width: 1, height: 1 } }] } };
    const bindingRefusedFixture = readFixture('warm-binding-refused');
    const warmExpectedIds = { initializeId: 1, sessionNewId: 2, setModelId: 3, setEffortId: null, promptId: 7 };
    const warmOkStream = Buffer.from([
      { jsonrpc: '2.0', id: 1, result: { protocolVersion: 1 } },
      { jsonrpc: '2.0', id: 2, result: { sessionId: 'fixture-warm-session-1' } },
      { jsonrpc: '2.0', id: 3, result: {} },
      { jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'fixture-warm-session-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: JSON.stringify(inspectAnswer) } } } },
      { jsonrpc: '2.0', id: 7, result: { stopReason: 'end_turn', usage: { inputTokens: 1200, outputTokens: 45, cachedReadTokens: 47_500, cachedWriteTokens: 0, totalTokens: 48_745 } } },
    ].map(frame => JSON.stringify(frame)).join('\n') + '\n');

    const provider = backend();
    const req1: GeneralImageModelRequest = { ...request, shareEvidence: true, planAllowed: false, previews: [sourcePreview], step: 1 };
    const req2: GeneralImageModelRequest = { ...req1, step: 2, feedback: 'Segment silver number plates.' };
    const req3: GeneralImageModelRequest = { ...req1, step: 3, feedback: 'Finish now.' };

    // Turn 1 establishes warm session; Turn 2 hits recorded binding-refused fixture -> retries once inside the SAME warm session -> succeeds -> Turn 3 stays warm!
    vi.mocked(runAgyCliProcess)
      .mockResolvedValueOnce({ ...success(stream(inspectAnswer, { inputTokens: 42_500, outputTokens: 40, cachedReadTokens: 0, cachedWriteTokens: 0, totalTokens: 42_540 })), sessionId: 'fixture-warm-session-1' })
      .mockResolvedValueOnce({ ...success(bindingRefusedFixture), sessionId: 'fixture-warm-session-1', sessionReused: true, expectedIds: warmExpectedIds })
      .mockResolvedValueOnce({ ...success(warmOkStream), sessionId: 'fixture-warm-session-1', sessionReused: true, expectedIds: warmExpectedIds })
      .mockResolvedValueOnce({ ...success(stream(finish, { inputTokens: 900, outputTokens: 40, cachedReadTokens: 48_700, cachedWriteTokens: 0, totalTokens: 49_640 })), sessionId: 'fixture-warm-session-1', sessionReused: true });

    const r1 = await provider.propose(req1, signal());
    expect(r1.proposal.kind).toBe('inspect');
    const r2 = await provider.propose(req2, signal());
    expect(r2.proposal.kind).toBe('inspect');
    expect(r2.receipt.usage?.cachedInputTokens).toBe(47_500);
    // Warm session was NOT dropped during the invalid-json retry!
    expect(warmCloseSessionSpy).not.toHaveBeenCalled();

    const turn2Call = vi.mocked(runAgyCliProcess).mock.calls[1]![0];
    const turn2RetryCall = vi.mocked(runAgyCliProcess).mock.calls[2]![0];
    expect(turn2RetryCall.sessionKey).toBe(turn2Call.sessionKey);
    expect(turn2RetryCall.expectedSessionId).toBe('fixture-warm-session-1');
    expect(turn2RetryCall.continuationPromptBlocks).toHaveLength(1);
    expect(turn2RetryCall.continuationPromptBlocks![0]!.type).toBe('text');
    expect((turn2RetryCall.continuationPromptBlocks![0] as { text: string }).text).toContain('could not be parsed as one raw JSON object');
    expect((turn2RetryCall.continuationPromptBlocks![0] as { text: string }).text).toContain('Allowed proposal shapes:');

    // Turn 3 still reuses the same warm session (and closes on finish).
    const r3 = await provider.propose(req3, signal());
    expect(r3.proposal.kind).toBe('finish');
    expect(vi.mocked(runAgyCliProcess).mock.calls[3]![0].expectedSessionId).toBe('fixture-warm-session-1');
    expect(warmCloseSessionSpy).toHaveBeenCalledWith(turn2Call.sessionKey);

    // Two consecutive invalid-json (binding-refused) replies retry once inside the session, then drop it and throw invalid-json.
    vi.mocked(runAgyCliProcess).mockClear();
    warmCloseSessionSpy.mockClear();
    vi.mocked(runAgyCliProcess)
      .mockResolvedValueOnce({ ...success(bindingRefusedFixture), sessionId: 'fixture-warm-session-1', expectedIds: warmExpectedIds })
      .mockResolvedValueOnce({ ...success(bindingRefusedFixture), sessionId: 'fixture-warm-session-1', sessionReused: true, expectedIds: warmExpectedIds });
    await expect(provider.propose(req2, signal())).rejects.toMatchObject({ reason: 'invalid-json', detail: 'agy-cli:binding-refused' });
    expect(runAgyCliProcess).toHaveBeenCalledTimes(2);
    expect(warmCloseSessionSpy).toHaveBeenCalledTimes(1);

    // Non-binding invalid-json (invalid UTF-8) fails closed immediately without retrying.
    vi.mocked(runAgyCliProcess).mockClear();
    warmCloseSessionSpy.mockClear();
    vi.mocked(runAgyCliProcess).mockResolvedValueOnce({ ...success(Uint8Array.of(255)), sessionId: 'sess-utf8' });
    await expect(provider.propose(req2, signal())).rejects.toMatchObject({ reason: 'invalid-json', detail: 'agy-cli:invalid-utf8' });
    expect(runAgyCliProcess).toHaveBeenCalledTimes(1);
    expect(warmCloseSessionSpy).toHaveBeenCalledTimes(1);
  });

  it('rotates warm planner sessions at the 90k context cap and prunes superseded preview images when compactSessionRotation is opted in, while keeping 250k default off', async () => {
    expect(AGY_CLI_MAX_SESSION_CONTEXT_TOKENS).toBe(90_000);
    expect(AGY_CLI_MAX_SUPERSEDED_SESSION_IMAGES).toBe(2);

    const src = { assetId: 'source', role: 'source' as const, width: 10, height: 10, dataUrl: 'data:image/png;base64,c291cmNl' };
    const cand1 = { assetId: 'previous-candidate', role: 'candidate' as const, width: 10, height: 10, dataUrl: 'data:image/png;base64,Y2FuZDE=' };
    const cand2 = { assetId: 'previous-candidate', role: 'candidate' as const, width: 10, height: 10, dataUrl: 'data:image/png;base64,Y2FuZDI=' };
    const cand3 = { assetId: 'previous-candidate', role: 'candidate' as const, width: 10, height: 10, dataUrl: 'data:image/png;base64,Y2FuZDM=' };
    const inspectAnswer = { proposal: { kind: 'inspect', views: [{ assetId: 'source', rect: { x: 0, y: 0, width: 5, height: 5 } }] } };
    const baseReq: GeneralImageModelRequest = { ...request, shareEvidence: true, planAllowed: false, previews: [src], step: 1 };

    // 0. Default off: warm planner sessions stay open past 90k tokens and 2 superseded images until the 250k baseline cap.
    const defaultProvider = backend();
    vi.mocked(runAgyCliProcess)
      .mockResolvedValueOnce({ ...success(stream(inspectAnswer, { inputTokens: 95_000, outputTokens: 40, cachedReadTokens: 0, cachedWriteTokens: 0, totalTokens: 95_040 })), sessionId: 'sess-default-1' })
      .mockResolvedValueOnce({ ...success(stream(inspectAnswer, { inputTokens: 12_000, outputTokens: 40, cachedReadTokens: 95_000, cachedWriteTokens: 0, totalTokens: 107_040 })), sessionId: 'sess-default-1', sessionReused: true })
      .mockResolvedValueOnce({ ...success(stream(finish, { inputTokens: 12_000, outputTokens: 40, cachedReadTokens: 107_000, cachedWriteTokens: 0, totalTokens: 119_040 })), sessionId: 'sess-default-1', sessionReused: true });
    await defaultProvider.propose({ ...baseReq, previews: [src, cand1], step: 1 }, signal());
    await defaultProvider.propose({ ...baseReq, previews: [src, cand2], step: 2 }, signal());
    await defaultProvider.propose({ ...baseReq, previews: [src, cand3], step: 3 }, signal());
    expect(vi.mocked(runAgyCliProcess).mock.calls[1]![0].expectedSessionId).toBe('sess-default-1');
    expect(vi.mocked(runAgyCliProcess).mock.calls[2]![0].expectedSessionId).toBe('sess-default-1');
    expect(warmCloseSessionSpy).toHaveBeenCalledTimes(1); // finish only

    // 1. Context-token cap (opt-in): once lastInputTokens reaches 90k, the next turn rotates to a fresh session.
    vi.mocked(runAgyCliProcess).mockClear();
    warmCloseSessionSpy.mockClear();
    const providerA = backend({ compactSessionRotation: true });
    vi.mocked(runAgyCliProcess)
      .mockResolvedValueOnce({ ...success(stream(inspectAnswer, { inputTokens: 89_999, outputTokens: 40, cachedReadTokens: 0, cachedWriteTokens: 0, totalTokens: 90_039 })), sessionId: 'sess-cap-1' })
      .mockResolvedValueOnce({ ...success(stream(inspectAnswer, { inputTokens: 1_500, outputTokens: 40, cachedReadTokens: 90_000, cachedWriteTokens: 0, totalTokens: 91_540 })), sessionId: 'sess-cap-1', sessionReused: true })
      .mockResolvedValueOnce({ ...success(stream(finish, { inputTokens: 42_000, outputTokens: 40, cachedReadTokens: 0, cachedWriteTokens: 0, totalTokens: 42_040 })), sessionId: 'sess-cap-2' });

    await providerA.propose(baseReq, signal());
    // Turn 2: prior lastInputTokens was 89,999 (< 90k), so session stays warm.
    await providerA.propose({ ...baseReq, step: 2 }, signal());
    expect(vi.mocked(runAgyCliProcess).mock.calls[1]![0].expectedSessionId).toBe('sess-cap-1');
    expect(warmCloseSessionSpy).not.toHaveBeenCalled();

    // Turn 3: prior lastInputTokens reached 91,500 (>= 90k), so session rotates before dispatch.
    await providerA.propose({ ...baseReq, step: 3 }, signal());
    expect(warmCloseSessionSpy).toHaveBeenCalledTimes(2); // 1 for rotation before turn 3 + 1 for finish
    expect(vi.mocked(runAgyCliProcess).mock.calls[2]![0].expectedSessionId).toBeUndefined();
    expect(vi.mocked(runAgyCliProcess).mock.calls[2]![0].continuationPromptBlocks).toBeUndefined();

    // 2. Superseded-image pruning (opt-in): 1 superseded candidate stays warm; 2 superseded candidates rotate the planner session.
    vi.mocked(runAgyCliProcess).mockClear();
    warmCloseSessionSpy.mockClear();
    const providerB = backend({ compactSessionRotation: true });
    vi.mocked(runAgyCliProcess)
      .mockResolvedValueOnce({ ...success(stream(inspectAnswer, { inputTokens: 42_000, outputTokens: 40, cachedReadTokens: 0, cachedWriteTokens: 0, totalTokens: 42_040 })), sessionId: 'sess-img-1' })
      .mockResolvedValueOnce({ ...success(stream(inspectAnswer, { inputTokens: 12_000, outputTokens: 40, cachedReadTokens: 42_000, cachedWriteTokens: 0, totalTokens: 54_040 })), sessionId: 'sess-img-1', sessionReused: true })
      .mockResolvedValueOnce({ ...success(stream(finish, { inputTokens: 44_000, outputTokens: 40, cachedReadTokens: 0, cachedWriteTokens: 0, totalTokens: 44_040 })), sessionId: 'sess-img-2' });

    // Turn 1: [src, cand1] (cold)
    await providerB.propose({ ...baseReq, previews: [src, cand1], step: 1 }, signal());
    // Turn 2: [src, cand2] -> 1 superseded image (cand1) -> still warm!
    await providerB.propose({ ...baseReq, previews: [src, cand2], step: 2 }, signal());
    expect(vi.mocked(runAgyCliProcess).mock.calls[1]![0].expectedSessionId).toBe('sess-img-1');
    expect(warmCloseSessionSpy).not.toHaveBeenCalled();

    // Turn 3: [src, cand3] -> 2 superseded images (cand1, cand2) -> rotates cleanly, cold prompt has ONLY [src, cand3]!
    await providerB.propose({ ...baseReq, previews: [src, cand3], step: 3 }, signal());
    const call3 = vi.mocked(runAgyCliProcess).mock.calls[2]![0];
    expect(call3.expectedSessionId).toBeUndefined();
    expect(call3.continuationPromptBlocks).toBeUndefined();
    expect(call3.promptBlocks.filter(block => block.type === 'image')).toEqual([
      { type: 'image', mimeType: 'image/png', data: 'c291cmNl' },
      { type: 'image', mimeType: 'image/png', data: 'Y2FuZDM=' },
    ]);
  });
});
