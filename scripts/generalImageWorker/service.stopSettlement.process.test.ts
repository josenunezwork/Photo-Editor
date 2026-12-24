import { spawn } from 'node:child_process';
import { chmod, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest, type GeneralImageServiceResult } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA } from '@/lib/automation/generalImage/imageVariantTypes';
import { GENERAL_IMAGE_WORKER_ORIGIN, createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import { generalImageStopSettlementCopy } from '@/lib/automation/generalImage/imageSpend';
import { parseGeneralImageWorkerSpendLedgerResponse, SPEND_LEDGER_LOCKED_MESSAGE, SPEND_LEDGER_UNREADABLE_MESSAGE, SPEND_RECORD_BLOCKED } from '@/lib/automation/generalImage/spendLedgerProtocol';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { withSimulatedWholePhotoHoldYes } from '@/test/generalImageWholePhotoHoldTestHelper';
import { deriveSpendLedgerLockPort, isSpendRecordDiskError, openImageReservationLedger, resolveSpendLedgerRealPath } from './imageReservationLedger';
import { attachAdapterSettlementEvidence } from './paidImageCall';
import { createGeneralImageWorkerService, WORKER_SHUTDOWN_SETTLEMENT_DRAIN_MS, type GeneralImageWorkerBackend, type GeneralImageWorkerService } from './service';
import { RESTART_QUIET_MS } from './restartHold';
import { admitImageRequest } from './postedImageRequests';
import { ImageServiceFailure } from './imageServiceFailure';

const origin = 'http://127.0.0.1:38482';
const token = 'c'.repeat(64);
const policy = {
  policyId: 'd'.repeat(64),
  plannerProvider: 'openai' as const,
  plannerAdapterRevision: 'openai-responses-v1' as const,
  routine: { model: 'routine', maxCostMicrosPerCall: 10 },
  repair: { model: 'repair', maxCostMicrosPerCall: 20 },
  critic: { model: 'critic', maxCostMicrosPerCall: 10 },
  'expert-critic': { model: 'expert', maxCostMicrosPerCall: 20 },
  maxRepairCallsPerTask: 8,
  maxConcurrentModelCalls: 4,
  maxInputTokens: 64000,
  maxOutputTokens: 8192,
};
const descriptor = { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 1_500_000, executionRevision: 'gemini-v4' };
const source = { id: 'source', name: 'Source', role: 'source' as const, width: 1, height: 1, rgbaBase64: 'AQID/w==' };

function makeContext(taskId: string, assignmentId: string, maxImageCostMicros = 2_000_000, assignmentAllowanceMicros = maxImageCostMicros): GeneralImageModelRequest {
  return {
    version: GENERAL_IMAGE_PROTOCOL,
    taskId,
    assignmentId,
    assignmentAllowanceMicros,
    intentEpoch: 0,
    role: 'planner',
    routingPolicyId: policy.policyId,
    routing: { route: 'routine', reason: 'routine' },
    maxModelCostMicros: 1000,
    planAllowed: true,
    goal: 'Warm the overall lighting in the room.',
    assets: [{ id: source.id, name: source.name, role: source.role, width: source.width, height: source.height }],
    journal: [],
    previews: [],
    feedback: '',
    previousProgram: null,
    shareEvidence: true,
    remainingExperiments: 8,
    remainingInspections: 4,
    observations: [],
    userDirections: [],
    imageServicesAllowed: true,
    imageService: descriptor,
    maxImageCostMicros,
    requirements: [{ id: 'req-1', text: 'Warm the overall lighting in the room.', status: 'open' }],
    step: 1,
  };
}

function makeEdit(taskId: string) {
  return {
    version: GENERAL_IMAGE_PROTOCOL,
    taskId,
    intentEpoch: 0,
    prompt: 'Warm the overall lighting in the room.',
    source,
    mask: null,
    imageService: descriptor,
    maxCostMicros: 1_500_000,
  };
}

const services: GeneralImageWorkerService[] = [];
let tempDir: string | null = null;

afterEach(async () => {
  while (services.length > 0) {
    await services.pop()?.close();
  }
  if (tempDir) {
    await rm(tempDir, { recursive: true, force: true });
    tempDir = null;
  }
});

async function freePort(): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') return reject(new Error('Port unavailable.'));
      server.close(() => resolve(address.port));
    });
  });
}

async function startFixture(options?: Readonly<{
  providerTimeoutMs?: number;
  shutdownDrainTimeoutMs?: number;
  ledgerPath?: string;
  taskId?: string;
  assignmentId?: string;
  allowanceMicros?: number;
  skipInitialTask?: boolean;
}>) {
  tempDir ??= await mkdtemp(join(tmpdir(), 'gimpshop-spend-ledger-'));
  const ledgerPath = options?.ledgerPath ?? join(tempDir, 'image-reservations.json');
  const port = await freePort();
  const backend: GeneralImageWorkerBackend = {
    status: async () => ({
      version: GENERAL_IMAGE_PROTOCOL,
      workerId: 'worker-stop',
      runtime: 'ready',
      provider: 'openai',
      model: 'routine',
      providerReady: true,
      modelRouting: policy,
      imageService: descriptor,
    }),
    propose: vi.fn<GeneralImageWorkerBackend['propose']>(async request => ({
      proposal: { kind: 'question', question: 'Ready?', options: [] },
      receipt: {
        taskId: request.taskId,
        intentEpoch: request.intentEpoch,
        policyId: policy.policyId,
        route: request.routing.route,
        model: policy[request.routing.route].model,
        reservedMicros: 10,
        usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 },
      },
    })),
    imageEdit: vi.fn(),
  };
  const service = createGeneralImageWorkerService({
    backend,
    runner: {
      available: async () => true,
      experiment: async () => ({ kind: 'candidate', pixels: { width: 1, height: 1, rgbaBase64: source.rgbaBase64 }, report: { summary: 'ok', measurements: {} } }),
      cancel: async () => {},
    },
    origin,
    token,
    port,
    reservationLedgerPath: ledgerPath,
    ...(options?.providerTimeoutMs !== undefined ? { imageProviderTimeoutMs: options.providerTimeoutMs } : {}),
    ...(options?.shutdownDrainTimeoutMs !== undefined ? { shutdownDrainTimeoutMs: options.shutdownDrainTimeoutMs } : {}),
  });
  services.push(service);
  await service.listen();
  const call = (path: string, body: unknown = null, signal?: AbortSignal, accept?: string) => fetch(`http://127.0.0.1:${port}/v1/${path}`, {
    method: body === null ? 'GET' : 'POST',
    headers: {
      Origin: origin,
      Authorization: `Bearer ${token}`,
      ...(body === null ? {} : { 'Content-Type': 'application/json' }),
      ...(accept ? { Accept: accept } : {}),
    },
    body: body === null ? null : JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });
  const admitTask = async (taskId: string, assignmentId: string, maxImageCostMicros: number, assignmentAllowanceMicros = maxImageCostMicros) => {
    expect((await call('turn', makeContext(taskId, assignmentId, maxImageCostMicros, assignmentAllowanceMicros))).status).toBe(200);
    expect((await call('edit-scope/whole-photo', { version: GENERAL_IMAGE_PROTOCOL, taskId, turnId: 0 })).status).toBe(200);
  };
  if (!options?.skipInitialTask) {
    await admitTask(options?.taskId ?? 'task-stop', options?.assignmentId ?? 'asg-stop', options?.allowanceMicros ?? 2_000_000);
  }
  return { backend, call, admitTask, ledgerPath, service };
}

describe('worker single settlement path across edits, variants, stop, disconnect, restart, and allowance (Rulings 1, 2, 3)', () => {
  it('cancels worker preparation on edit transport close without a separate cancel request', async () => {
    const f = await startFixture();
    const transport = new AbortController();
    let notifyStarted!: (signal: AbortSignal) => void;
    let finishRaster!: () => void;
    const started = new Promise<AbortSignal>(resolve => { notifyStarted = resolve; });
    const raster = new Promise<void>(resolve => { finishRaster = resolve; });
    const providerPost = vi.fn();
    vi.mocked(f.backend.imageEdit).mockImplementationOnce(async (_request, signal) => {
      notifyStarted(signal);
      await raster;
      if (signal.aborted) throw new ImageServiceFailure('unknown', 'notSent');
      providerPost();
      throw new ImageServiceFailure('unknown', 'sent');
    });
    const edit = f.call('image-edit', makeEdit('task-stop'), transport.signal);
    try {
      const workerSignal = await started;
      transport.abort();
      await expect(edit).rejects.toMatchObject({ name: 'AbortError' });
      await vi.waitFor(() => expect(workerSignal.aborted).toBe(true));
      finishRaster();
      await vi.waitFor(() => {
        expect(f.service.spendLedgerSnapshot!('asg-stop')).toMatchObject({ heldMicros: 0, settledMicros: 0, unconfirmedMicros: 0 });
      });
      expect(providerPost).not.toHaveBeenCalled();
    } finally {
      transport.abort();
      finishRaster();
      await edit.catch(() => undefined);
    }
  });

  it('refuses an automatic second try that repeats a posted body in the same run, keeps memory per run and turn, and stays inside the spending limit across restart', async () => {
    const f = await startFixture({ allowanceMicros: 1_690_000 });
    const post = vi.fn();
    const replyFor = async (request: { prompt: string }) => {
      const markPosted = await admitImageRequest('https://image.example', request.prompt);
      markPosted();
      post();
      return { pixels: { width: 1, height: 1, rgbaBase64: source.rgbaBase64 }, summary: 'Edited', measurements: {}, chargedMicros: 40_000, costStatus: 'actual' as const, reservedMicros: 1_500_000,
        usage: { textInputTokens: 120, imageInputTokens: 258, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 1120 } };
    };
    vi.mocked(f.backend.imageEdit).mockImplementation(replyFor);
    const secondTry = 'application/json; repeats=refused';
    const editA = makeEdit('task-stop');
    const editB = { ...editA, prompt: 'Remove the sticker.' };
    expect((await f.call('image-edit', editA)).status).toBe(200);
    // Ordinary repeat of edit B (no run id: older client) never clears edit A; edit A's automatic second try is still refused.
    expect((await f.call('image-edit', editB)).status).toBe(200);
    expect((await f.call('image-edit', editB)).status).toBe(200);
    const refused = await f.call('image-edit', editA, undefined, secondTry);
    expect(refused.status).toBe(422);
    expect(await refused.json()).toEqual({ code: 'image-service-failed', kind: 'input', dispatch: 'notSent', reason: 'repeated-request' });
    expect(post).toHaveBeenCalledTimes(3);
    expect(f.service.spendLedgerSnapshot!('asg-stop')).toMatchObject({ heldMicros: 0, settledMicros: 120_000, unconfirmedMicros: 0 });
    // Explicit Try Again (new run id) starts a fresh run; a new turn (advanceIntent) clears prior turns.
    expect((await f.call('image-edit', editA, undefined, 'application/json; repeats=refused; run=try-2')).status).toBe(200);
    expect((await f.call('image-edit', editA, undefined, 'application/json; repeats=refused; run=try-2')).status).toBe(422);
    expect((await f.call('turn', { ...makeContext('task-stop', 'asg-stop', 1_690_000, 1_690_000), intentEpoch: 1 })).status).toBe(200);
    expect((await f.call('edit-scope/whole-photo', { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-stop', turnId: 1 })).status).toBe(200);
    expect((await f.call('image-edit', { ...editA, intentEpoch: 1 }, undefined, secondTry)).status).toBe(200);
    expect(post).toHaveBeenCalledTimes(5);
    // Engine restart between two calls: in-memory hashes are gone, old task is 409, and on a re-admitted task the repeat
    // goes out while the on-disk spending limit still refuses calls once remaining allowance falls below the hold.
    await f.service.close();
    services.pop();
    const restarted = await startFixture({ ledgerPath: f.ledgerPath, skipInitialTask: true });
    vi.mocked(restarted.backend.imageEdit).mockImplementation(replyFor);
    expect((await restarted.call('image-edit', editA, undefined, secondTry)).status).toBe(409);
    expect(post).toHaveBeenCalledTimes(5);
    // Allowance $1.69 - $0.20 already settled = $1.49 < $1.50 hold -> disk spending limit refuses even though nothing is remembered.
    await restarted.admitTask('task-after-restart-cap', 'asg-stop', 1_690_000, 1_690_000);
    expect((await restarted.call('image-edit', makeEdit('task-after-restart-cap'), undefined, secondTry)).status).toBe(409);
    expect(post).toHaveBeenCalledTimes(5);
    // With room in the allowance, nothing is remembered across restart so the same body is sent once, then refused in that run.
    await restarted.admitTask('task-after-restart-room', 'asg-room', 1_600_000, 1_600_000);
    expect((await restarted.call('image-edit', makeEdit('task-after-restart-room'), undefined, secondTry)).status).toBe(200);
    expect((await restarted.call('image-edit', makeEdit('task-after-restart-room'), undefined, secondTry)).status).toBe(422);
    expect(post).toHaveBeenCalledTimes(6);
  });

  it('a sent picture nobody waits for any more still keeps the engine from being restarted, until its cost is known', async () => {
    const f = await startFixture();
    const real = Date.now;
    let ahead = 0;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => real() + ahead);
    const hold = async () => { ahead += RESTART_QUIET_MS + 1; return (await f.call('restart-hold', {})).status; };
    let resolveEdit!: (result: GeneralImageServiceResult) => void;
    const started = new Promise<void>(entered => {
      vi.mocked(f.backend.imageEdit).mockImplementationOnce(() => { entered(); return new Promise(resolve => { resolveEdit = resolve; }); });
    });
    const transport = new AbortController();
    const edit = f.call('image-edit', makeEdit('task-stop'), transport.signal).catch(() => null);
    try {
      await started;
      transport.abort();
      await edit;
      expect((await f.call('cancel', { taskId: 'task-stop' })).status).toBe(200);
      expect(await hold()).toBe(409);
      resolveEdit({ pixels: { width: 1, height: 1, rgbaBase64: source.rgbaBase64 }, summary: 'Late', measurements: {}, chargedMicros: 47_000, costStatus: 'actual', reservedMicros: 1_500_000,
        usage: { textInputTokens: 120, imageInputTokens: 258, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 1120 } });
      await vi.waitFor(async () => { expect(await hold()).toBe(200); });
    } finally { clock.mockRestore(); }
  });

  it('settles a late-reporting single edit after Stop, discards pixels, and updates the disk ledger', async () => {
    const f = await startFixture();
    let entered!: () => void;
    let resolveEdit!: (result: GeneralImageServiceResult) => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    vi.mocked(f.backend.imageEdit).mockImplementationOnce(() => {
      entered();
      return new Promise(resolve => { resolveEdit = resolve; });
    });

    const editPending = f.call('image-edit', makeEdit('task-stop'));
    await started;

    // While in flight, the hold is recorded on disk and exposed by GET /v1/spend/ledger.
    const duringLedger = await (await f.call('spend/ledger?assignmentId=asg-stop')).json() as { assignment: { heldMicros: number; settledMicros: number; remainingMicros: number } };
    expect(duringLedger.assignment).toMatchObject({ heldMicros: 1_500_000, settledMicros: 0, remainingMicros: 500_000 });

    // Cancel acknowledges promptly while the upstream call keeps settling in the background.
    expect((await f.call('cancel', { taskId: 'task-stop' })).status).toBe(200);

    // Hold is STILL counted until the provider replies!
    const afterCancel = await (await f.call('spend/ledger?assignmentId=asg-stop')).json() as { assignment: { heldMicros: number; remainingMicros: number } };
    expect(afterCancel.assignment).toMatchObject({ heldMicros: 1_500_000, remainingMicros: 500_000 });

    const usage = { textInputTokens: 120, imageInputTokens: 258, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 1120 };
    resolveEdit({
      pixels: { width: 1, height: 1, rgbaBase64: source.rgbaBase64 },
      summary: 'Late Gemini image',
      measurements: {},
      chargedMicros: 47_000,
      costStatus: 'actual',
      reservedMicros: 1_500_000,
      usage,
    });

    const editResponse = await editPending;
    expect(editResponse.status).toBe(422);
    const body = await editResponse.json() as Record<string, unknown>;
    expect(body).toMatchObject({
      code: 'image-service-failed',
      dispatch: 'sent',
      receipt: { chargedMicros: 47_000, costStatus: 'actual', reservedMicros: 1_500_000, usage },
    });
    expect(body).not.toHaveProperty('pixels');

    const settledLedger = await (await f.call('spend/ledger?assignmentId=asg-stop')).json() as { assignment: { heldMicros: number; settledMicros: number; unconfirmedMicros: number; remainingMicros: number } };
    expect(settledLedger.assignment).toMatchObject({
      heldMicros: 0,
      settledMicros: 47_000,
      unconfirmedMicros: 0,
      remainingMicros: 1_953_000,
    });
  });

  it('S2: settles three stopped in-flight tasks through the same assignment ledger and acknowledges cancel promptly', async () => {
    const f = await startFixture({ allowanceMicros: 5_000_000 });
    let startedCount = 0;
    let allStarted!: () => void;
    const allDispatched = new Promise<void>(resolve => { allStarted = resolve; });
    const resolvers: ((result: GeneralImageServiceResult) => void)[] = [];
    vi.mocked(f.backend.imageEdit).mockImplementation(() => {
      startedCount += 1;
      if (startedCount === 3) allStarted();
      return new Promise(resolve => { resolvers.push(resolve); });
    });

    const tasks = ['task-stop', 'task-stop-2', 'task-stop-3'];
    for (const task of tasks.slice(1)) await f.admitTask(task, 'asg-stop', 5_000_000, 5_000_000);
    const pending = tasks.map(task => f.call('image-edit', makeEdit(task)));
    await allDispatched;

    const heldLedger = await (await f.call('spend/ledger?assignmentId=asg-stop')).json() as { assignment: { heldMicros: number; remainingMicros: number } };
    expect(heldLedger.assignment).toMatchObject({ heldMicros: 4_500_000, remainingMicros: 500_000 });

    const cancels = await Promise.all(tasks.map(taskId => f.call('cancel', { taskId })));
    expect(cancels.map(response => response.status)).toEqual([200, 200, 200]);

    // Resolve all three upstream calls late at 47,000 each.
    const usage = { textInputTokens: 40, imageInputTokens: 200, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 1120 };
    for (const resolve of resolvers) {
      resolve({
        pixels: { width: 1, height: 1, rgbaBase64: source.rgbaBase64 },
        summary: 'Late edit',
        measurements: {},
        chargedMicros: 47_000,
        costStatus: 'actual',
        reservedMicros: 1_500_000,
        usage,
      });
    }
    for (const response of await Promise.all(pending)) {
      expect(response.status).toBe(422);
      expect(await response.json()).not.toHaveProperty('pixels');
    }

    await vi.waitFor(async () => {
      const ledger = await (await f.call('spend/ledger?assignmentId=asg-stop')).json() as {
        assignment: { heldMicros: number; settledMicros: number; unconfirmedMicros: number; remainingMicros: number; calls: readonly { status: string; chargedMicros?: number }[] };
      };
      expect(ledger.assignment.heldMicros).toBe(0);
      expect(ledger.assignment.settledMicros).toBe(141_000);
      expect(ledger.assignment.unconfirmedMicros).toBe(0);
      expect(ledger.assignment.remainingMicros).toBe(4_859_000);
      expect(ledger.assignment.calls.filter(c => c.status === 'settled')).toHaveLength(3);
    });
  });

  it('S3 (leaving): settles late usage into the on-disk ledger even after the browser disconnects', async () => {
    const f = await startFixture();
    let entered!: () => void;
    let resolveEdit!: (result: GeneralImageServiceResult) => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    vi.mocked(f.backend.imageEdit).mockImplementationOnce(() => {
      entered();
      return new Promise(resolve => { resolveEdit = resolve; });
    });

    const browserAbort = new AbortController();
    const editPending = f.call('image-edit', makeEdit('task-stop'), browserAbort.signal).catch(() => null);
    await started;
    // Simulate user leaving the panel / closing tab mid-call.
    browserAbort.abort();
    await editPending;

    // Late receipt arrives after browser disconnected.
    const leaveUsage = { textInputTokens: 40, imageInputTokens: 200, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 1120 };
    resolveEdit({
      pixels: { width: 1, height: 1, rgbaBase64: source.rgbaBase64 },
      summary: 'After leave',
      measurements: {},
      chargedMicros: 47_123,
      costStatus: 'actual',
      reservedMicros: 1_500_000,
      usage: leaveUsage,
    });

    await vi.waitFor(async () => {
      const ledger = await (await f.call('spend/ledger?assignmentId=asg-stop')).json() as { assignment: { settledMicros: number; heldMicros: number } };
      expect(ledger.assignment).toMatchObject({ settledMicros: 47_123, heldMicros: 0 });
    });
  });

  it('marks an unanswered upstream call unconfirmed (never released on timeout), preserves it across restart, and clears only on explicit click', async () => {
    const f = await startFixture({ providerTimeoutMs: 50 });
    let entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    vi.mocked(f.backend.imageEdit).mockImplementationOnce(() => {
      entered();
      return new Promise(() => { /* upstream never replies */ });
    });

    const editPending = f.call('image-edit', makeEdit('task-stop'));
    await started;
    expect((await f.call('cancel', { taskId: 'task-stop' })).status).toBe(200);
    await editPending;

    // After provider request timeout with no reply, hold becomes UNCONFIRMED and stays counted!
    const unconfirmedLedger = await (await f.call('spend/ledger?assignmentId=asg-stop')).json() as {
      assignment: { heldMicros: number; unconfirmedMicros: number; remainingMicros: number };
      unconfirmed: readonly { reservationId: string; reservedMicros: number; status: string }[];
    };
    expect(unconfirmedLedger.assignment).toMatchObject({ heldMicros: 0, unconfirmedMicros: 1_500_000, remainingMicros: 500_000 });
    expect(unconfirmedLedger.unconfirmed).toHaveLength(1);
    const reservationId = unconfirmedLedger.unconfirmed[0]!.reservationId;

    // Restart worker from the same disk ledger path: unconfirmed hold MUST stay counted!
    await f.service.close();
    services.pop();
    const restarted = await startFixture({ ledgerPath: f.ledgerPath, skipInitialTask: true });
    expect(restarted.service.unconfirmedOnStartup?.()).toEqual([
      expect.objectContaining({ reservationId, reservedMicros: 1_500_000, status: 'unconfirmed' }),
    ]);

    // A continuation task under the SAME assignment MUST be refused while the unconfirmed hold counts!
    await restarted.admitTask('task-after-restart', 'asg-stop', 2_000_000, 2_000_000);
    expect((await restarted.call('image-edit', makeEdit('task-after-restart'))).status).toBe(409);
    expect(restarted.backend.imageEdit).not.toHaveBeenCalled();

    // Person's explicit "I checked my provider account: clear this" click clears the unconfirmed hold.
    const cleared = await restarted.call('spend/clear-unconfirmed', {
      version: GENERAL_IMAGE_PROTOCOL,
      reservationId,
      assignmentId: 'asg-stop',
    });
    expect(cleared.status).toBe(200);
    expect(await cleared.json()).toMatchObject({
      cleared: true,
      reservationId,
      assignment: { unconfirmedMicros: 0, remainingMicros: 2_000_000 },
      unconfirmed: [],
    });

    // Now the continuation call is admitted!
    const validUsage = { textInputTokens: 40, imageInputTokens: 200, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 1120 };
    vi.mocked(restarted.backend.imageEdit).mockResolvedValueOnce({
      pixels: { width: 1, height: 1, rgbaBase64: source.rgbaBase64 },
      summary: 'After clear',
      measurements: {},
      chargedMicros: 47_000,
      costStatus: 'actual',
      reservedMicros: 1_500_000,
      usage: validUsage,
    });
    expect((await restarted.call('image-edit', makeEdit('task-after-restart'))).status).toBe(200);
  });

  it('S4: enforces assignment allowance across Start Again while call 1 is still open ($2.00 refuses, $4.00 admits)', async () => {
    // 1. $2.00 allowance: call 1 holds $1.50 -> Stop -> task 2 under SAME assignmentId MUST be refused!
    const f = await startFixture({ allowanceMicros: 2_000_000 });
    let entered!: () => void;
    let resolveFirst!: (result: GeneralImageServiceResult) => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    vi.mocked(f.backend.imageEdit).mockImplementationOnce(() => {
      entered();
      return new Promise(resolve => { resolveFirst = resolve; });
    });

    const firstPending = f.call('image-edit', makeEdit('task-stop'));
    await started;
    expect((await f.call('cancel', { taskId: 'task-stop' })).status).toBe(200);

    // Start Again opens task-2 under the SAME assignmentId while call 1 is still open.
    await f.admitTask('task-2', 'asg-stop', 2_000_000, 2_000_000);
    const refused = await f.call('image-edit', makeEdit('task-2'));
    expect(refused.status).toBe(409);
    expect(f.backend.imageEdit).toHaveBeenCalledTimes(1);

    // Even when call 1 later settles at $1.30, remainder is $0.70 < $1.50 so task-2 is STILL refused!
    const usageFirst = { textInputTokens: 40, imageInputTokens: 200, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 1120 };
    resolveFirst({
      pixels: { width: 1, height: 1, rgbaBase64: source.rgbaBase64 },
      summary: 'Late first',
      measurements: {},
      chargedMicros: 1_300_000,
      costStatus: 'actual',
      reservedMicros: 1_500_000,
      usage: usageFirst,
    });
    await firstPending;
    expect((await f.call('image-edit', makeEdit('task-2'))).status).toBe(409);
    expect(f.backend.imageEdit).toHaveBeenCalledTimes(1);

    // 2. $4.00 allowance: call 1 holds $1.50 -> Stop -> remainder $2.50 >= $1.50 -> task 2 IS admitted!
    await f.admitTask('task-big-1', 'asg-big', 4_000_000, 4_000_000);
    let enteredBig!: () => void;
    let resolveBig1!: (result: GeneralImageServiceResult) => void;
    const startedBig = new Promise<void>(resolve => { enteredBig = resolve; });
    vi.mocked(f.backend.imageEdit).mockImplementationOnce(() => {
      enteredBig();
      return new Promise(resolve => { resolveBig1 = resolve; });
    });
    const big1Pending = f.call('image-edit', makeEdit('task-big-1'));
    await startedBig;
    expect((await f.call('cancel', { taskId: 'task-big-1' })).status).toBe(200);

    await f.admitTask('task-big-2', 'asg-big', 2_500_000, 4_000_000);
    const validUsage = { textInputTokens: 40, imageInputTokens: 200, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 1120 };
    vi.mocked(f.backend.imageEdit).mockResolvedValueOnce({
      pixels: { width: 1, height: 1, rgbaBase64: source.rgbaBase64 },
      summary: 'Second while first open',
      measurements: {},
      chargedMicros: 47_000,
      costStatus: 'actual',
      reservedMicros: 1_500_000,
      usage: validUsage,
    });
    expect((await f.call('image-edit', makeEdit('task-big-2'))).status).toBe(200);
    resolveBig1({
      pixels: { width: 1, height: 1, rgbaBase64: source.rgbaBase64 },
      summary: 'First late',
      measurements: {},
      chargedMicros: 1_300_000,
      costStatus: 'actual',
      reservedMicros: 1_500_000,
      usage: validUsage,
    });
    await big1Pending;
    const bigLedger = await (await f.call('spend/ledger?assignmentId=asg-big')).json() as { assignment: { settledMicros: number; heldMicros: number; remainingMicros: number } };
    expect(bigLedger.assignment).toMatchObject({ settledMicros: 1_347_000, heldMicros: 0, remainingMicros: 2_653_000 });
  });

  it('settles provider error carrying usage (Gemini HTTP 500 case) and records overages in full', async () => {
    const f = await startFixture({ allowanceMicros: 2_000_000 });
    const errUsage = { textInputTokens: 41, imageInputTokens: 1120, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 1120 };
    vi.mocked(f.backend.imageEdit).mockRejectedValueOnce(new ImageServiceFailure('unknown', 'sent', 'HTTP 500 with usage', undefined, undefined, {
      chargedMicros: 41_942,
      costStatus: 'actual',
      reservedMicros: 1_500_000,
      usage: errUsage,
    }));
    const errResponse = await f.call('image-edit', makeEdit('task-stop'));
    expect(errResponse.status).toBe(422);
    expect(await errResponse.json()).toMatchObject({
      code: 'image-service-failed',
      dispatch: 'sent',
      receipt: { chargedMicros: 41_942, costStatus: 'actual', reservedMicros: 1_500_000 },
    });
    const afterErr = await (await f.call('spend/ledger?assignmentId=asg-stop')).json() as { assignment: { settledMicros: number; heldMicros: number } };
    expect(afterErr.assignment).toMatchObject({ settledMicros: 41_942, heldMicros: 0 });

    // Overage ($2.10 on $1.50 hold) is recorded in full.
    const overUsage = { textInputTokens: 40, imageInputTokens: 200, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 1120 };
    await f.admitTask('task-over', 'asg-over', 2_000_000, 2_000_000);
    vi.mocked(f.backend.imageEdit).mockResolvedValueOnce({
      pixels: { width: 1, height: 1, rgbaBase64: source.rgbaBase64 },
      summary: 'Overage edit',
      measurements: {},
      chargedMicros: 2_100_000,
      costStatus: 'actual',
      reservedMicros: 1_500_000,
      usage: overUsage,
    });
    expect((await f.call('image-edit', makeEdit('task-over'))).status).toBe(200);
    const overLedger = await (await f.call('spend/ledger?assignmentId=asg-over')).json() as {
      assignment: { settledMicros: number; remainingMicros: number; calls: readonly { overageMicros?: number }[] };
    };
    expect(overLedger.assignment).toMatchObject({ settledMicros: 2_100_000, remainingMicros: 0 });
    expect(overLedger.assignment.calls[0]?.overageMicros).toBe(600_000);
  });

  it('migrates v1 active holds on disk to unconfirmed on worker startup instead of releasing them', async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'gimpshop-spend-restart-'));
    const ledgerPath = join(tempDir, 'image-reservations.json');
    await writeFile(ledgerPath, JSON.stringify({
      version: 1,
      active: [{ reservationId: 'res-stranded-1', taskId: 'task-crashed', reservedMicros: 1_500_000, heldAt: 1_700_000_000_000 }],
    }), 'utf8');

    const f = await startFixture({ ledgerPath, skipInitialTask: true });
    expect(f.service.unconfirmedOnStartup?.()).toEqual([
      expect.objectContaining({ reservationId: 'res-stranded-1', taskId: 'task-crashed', reservedMicros: 1_500_000, status: 'unconfirmed' }),
    ]);

    const afterRaw = JSON.parse(await readFile(ledgerPath, 'utf8')) as { version: number; records: readonly { reservationId: string; status: string }[] };
    expect(afterRaw.version).toBe(2);
    expect(afterRaw.records).toContainEqual(expect.objectContaining({ reservationId: 'res-stranded-1', status: 'unconfirmed' }));

    await f.admitTask('task-after-migration', 'asg-after-migration', 2_000_000);
    const afterModel = JSON.parse(await readFile(ledgerPath, 'utf8')) as typeof afterRaw;
    expect(afterModel.version).toBe(5);
    expect(afterModel.records).toContainEqual(expect.objectContaining({ reservationId: 'res-stranded-1', status: 'unconfirmed' }));
  });

  it('Ruling 1 & 4: refuses paid calls on a corrupt ledger until explicit reset-unreadable, and parses actual usage snapshots through the shared parser', async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'gimpshop-spend-r1-'));
    const ledgerPath = join(tempDir, 'image-reservations.json');

    // First worker settles $1.30 with actual usage tokens and verifies shared browser parser accepts the wire response!
    const w1 = await startFixture({ ledgerPath, allowanceMicros: 2_000_000 });
    const usage = { textInputTokens: 40, imageInputTokens: 200, cachedTextInputTokens: 10, cachedImageInputTokens: 20, imageOutputTokens: 1120 };
    vi.mocked(w1.backend.imageEdit).mockResolvedValueOnce({
      pixels: { width: 1, height: 1, rgbaBase64: source.rgbaBase64 },
      summary: 'Settled',
      measurements: {},
      chargedMicros: 1_300_000,
      costStatus: 'actual',
      reservedMicros: 1_500_000,
      usage,
    });
    expect((await w1.call('image-edit', makeEdit('task-stop'))).status).toBe(200);
    const rawSnap = await (await w1.call('spend/ledger?assignmentId=asg-stop')).json() as unknown;
    const parsedSnap = parseGeneralImageWorkerSpendLedgerResponse(rawSnap);
    expect(parsedSnap).not.toBeNull();
    expect(parsedSnap?.assignment).toMatchObject({ settledMicros: 1_300_000, heldMicros: 0, remainingMicros: 700_000 });
    expect(parsedSnap?.assignment?.calls[0]?.usage).toEqual(usage);
    await w1.service.close();
    services.pop();

    // Corrupt the ledger by truncating it, then restart worker.
    const intact = await readFile(ledgerPath, 'utf8');
    await writeFile(ledgerPath, intact.slice(0, 20), 'utf8');
    const w2 = await startFixture({ ledgerPath, skipInitialTask: true });

    const snap2 = parseGeneralImageWorkerSpendLedgerResponse(await (await w2.call('spend/ledger?assignmentId=asg-stop')).json());
    expect(snap2?.ledgerState).toBe('unreadable');
    expect(snap2?.ledgerMessage).toBe(SPEND_LEDGER_UNREADABLE_MESSAGE);

    // Start request with imageServicesAllowed MUST be refused with spend-ledger-unreadable.
    const refusedTurn = await w2.call('turn', makeContext('task-corrupt', 'asg-stop', 2_000_000, 2_000_000));
    expect(refusedTurn.status).toBe(409);
    expect(await refusedTurn.json()).toMatchObject({ code: 'spend-ledger-unreadable', message: SPEND_LEDGER_UNREADABLE_MESSAGE });
    expect(w2.backend.imageEdit).not.toHaveBeenCalled();

    // Explicit reset renames the corrupt file aside and restores ready with priorSpendUnknown: true.
    const resetRes = await w2.call('spend/reset-unreadable', { version: GENERAL_IMAGE_PROTOCOL });
    expect(resetRes.status).toBe(200);
    const resetBody = await resetRes.json() as { reset: boolean; archivedPath?: string; priorSpendUnknown: boolean; ledgerState: string };
    expect(resetBody).toMatchObject({ reset: true, priorSpendUnknown: true, ledgerState: 'ready' });
    expect(resetBody.archivedPath).toContain('.unreadable-');
    expect(await readFile(resetBody.archivedPath!, 'utf8')).toBe(intact.slice(0, 20));
  });

  it('Ruling 2: second worker on the same ledger path opens locked, refuses paid calls, and retries only on a new paid action', async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'gimpshop-spend-r2-'));
    const ledgerPath = join(tempDir, 'image-reservations.json');

    const w1 = await startFixture({ ledgerPath, allowanceMicros: 2_000_000 });
    const w2 = await startFixture({ ledgerPath, skipInitialTask: true });

    const snap2 = parseGeneralImageWorkerSpendLedgerResponse(await (await w2.call('spend/ledger?assignmentId=asg-stop')).json());
    expect(snap2?.ledgerState).toBe('locked');
    expect(snap2?.ledgerMessage).toBe('The spending record is in use or its lock port is taken by another program.');

    const refusedTurn = await w2.call('turn', makeContext('task-w2', 'asg-stop', 2_000_000, 2_000_000));
    expect(refusedTurn.status).toBe(409);
    expect(await refusedTurn.json()).toMatchObject({
      code: 'spend-ledger-locked',
      message: SPEND_LEDGER_LOCKED_MESSAGE,
    });
    expect(w2.backend.imageEdit).not.toHaveBeenCalled();
    expect(w1.backend.imageEdit).not.toHaveBeenCalled();

    // After w1 exits cleanly, read-only ledger polling on w2 does NOT retry the bind,
    // while a new paid action on w2 retries, acquires the lock, and proceeds.
    await w1.service.close();
    services.splice(services.indexOf(w1.service), 1);
    const stillLockedOnRead = parseGeneralImageWorkerSpendLedgerResponse(await (await w2.call('spend/ledger?assignmentId=asg-stop')).json());
    expect(stillLockedOnRead?.ledgerState).toBe('locked');

    const admittedAfterExit = await w2.call('turn', makeContext('task-w2-retry', 'asg-stop', 2_000_000, 2_000_000));
    expect(admittedAfterExit.status).toBe(200);
    const readySnap = parseGeneralImageWorkerSpendLedgerResponse(await (await w2.call('spend/ledger?assignmentId=asg-stop')).json());
    expect(readySnap?.ledgerState).toBe('ready');
  });

  it('acquires the loopback lock immediately after a SIGKILLed holder exits, ignores leftover lock files, and refuses when a foreign program holds the port', async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'gimpshop-spend-sigkill-'));
    const ledgerPath = join(tempDir, 'image-reservations.json');
    const realPath = await resolveSpendLedgerRealPath(ledgerPath);
    const lockPort = deriveSpendLedgerLockPort(realPath);

    // 1. Spawn a separate child process holding the ledger's loopback lock port with a live $1.50 hold on disk.
    await writeFile(ledgerPath, JSON.stringify({
      version: 2,
      assignments: [{ assignmentId: 'asg-crash', allowanceMicros: 2_000_000 }],
      records: [{
        reservationId: 'res-in-flight',
        assignmentId: 'asg-crash',
        taskId: 'task-crashed',
        reservedMicros: 1_500_000,
        heldAt: Date.now(),
        status: 'held',
        dispatched: true,
      }],
    }), 'utf8');
    await writeFile(`${ledgerPath}.initialized`, JSON.stringify({ version: 1, createdAt: Date.now() }), 'utf8');
    // Also plant an empty leftover .lock file from the old scheme.
    await writeFile(`${ledgerPath}.lock`, '', 'utf8');

    const holder = spawn(process.execPath, [
      '-e',
      `const net = require('node:net');
       const s = net.createServer(c => c.destroy());
       s.listen({ host: '127.0.0.1', port: ${String(lockPort)}, exclusive: true }, () => {
         process.stdout.write('LOCKED\\n');
       });
       setInterval(() => {}, 60_000);`,
    ], { stdio: ['ignore', 'pipe', 'pipe'] });

    try {
      await new Promise<void>((resolveReady, rejectReady) => {
        let out = '';
        holder.stdout.on('data', chunk => {
          out += String(chunk);
          if (out.includes('LOCKED')) resolveReady();
        });
        holder.once('exit', code => rejectReady(new Error(`Lock holder exited early with ${String(code)}`)));
      });

      // While the foreign/holder process owns that port, a worker fails closed and refuses paid calls.
      const blocked = await startFixture({ ledgerPath, skipInitialTask: true });
      const blockedTurn = await blocked.call('turn', makeContext('task-blocked', 'asg-crash', 2_000_000, 2_000_000));
      expect(blockedTurn.status).toBe(409);
      expect(await blockedTurn.json()).toMatchObject({
        code: 'spend-ledger-locked',
        message: 'The spending record is in use or its lock port is taken by another program.',
      });
      await blocked.service.close();
      services.splice(services.indexOf(blocked.service), 1);

      // SIGKILL the holder abruptly: the OS kernel releases the loopback listener immediately.
      const exited = new Promise<void>(resolveExit => holder.once('exit', () => resolveExit()));
      holder.kill('SIGKILL');
      await exited;
    } finally {
      if (holder.exitCode === null && holder.signalCode === null) {
        holder.kill('SIGKILL');
      }
    }

    // Next worker starts immediately, acquires the lock at once, cleans up the empty leftover .lock file,
    // and transitions the crashed worker's open $1.50 hold to unconfirmed.
    const recovered = await startFixture({ ledgerPath, skipInitialTask: true });
    const files = await readdir(tempDir);
    expect(files.some(name => name.endsWith('.lock'))).toBe(false);
    const snap = parseGeneralImageWorkerSpendLedgerResponse(await (await recovered.call('spend/ledger?assignmentId=asg-crash')).json());
    expect(snap?.ledgerState).toBe('ready');
    expect(snap?.assignment).toMatchObject({
      allowanceMicros: 2_000_000,
      heldMicros: 0,
      unconfirmedMicros: 1_500_000,
      remainingMicros: 500_000,
    });
  });

  it('graceful shutdown keeps the ledger lock while draining in-flight upstream settlement up to a bounded deadline (120s default)', async () => {
    expect(WORKER_SHUTDOWN_SETTLEMENT_DRAIN_MS).toBe(120_000);

    // 1. Definite $2.10 reply arriving during graceful shutdown settles into the ledger before close() returns.
    {
      tempDir = await mkdtemp(join(tmpdir(), 'gimpshop-spend-drain-ok-'));
      const ledgerPath = join(tempDir, 'image-reservations.json');
      const f = await startFixture({ ledgerPath, allowanceMicros: 2_000_000, shutdownDrainTimeoutMs: 5_000 });

      let entered!: () => void;
      const started = new Promise<void>(resolve => { entered = resolve; });
      let resolveEdit!: (result: GeneralImageServiceResult) => void;
      vi.mocked(f.backend.imageEdit).mockImplementationOnce(() => {
        entered();
        return new Promise<GeneralImageServiceResult>(resolve => { resolveEdit = resolve; });
      });

      const editPending = f.call('image-edit', makeEdit('task-stop'));
      await started;

      // Begin graceful shutdown while the upstream call is still in flight.
      const closePromise = f.service.close();
      services.splice(services.indexOf(f.service), 1);

      // Give close() a tick to enter drain; the worker MUST still hold the loopback lock!
      await new Promise(resolve => setTimeout(resolve, 20));
      const contender = await startFixture({ ledgerPath, skipInitialTask: true });
      const contenderSnap = parseGeneralImageWorkerSpendLedgerResponse(await (await contender.call('spend/ledger?assignmentId=asg-stop')).json());
      expect(contenderSnap?.ledgerState).toBe('locked');
      await contender.service.close();
      services.splice(services.indexOf(contender.service), 1);

      // Deliver the definite $2.10 reply while draining: shutdown must record it before releasing the lock.
      const usage = { textInputTokens: 120, imageInputTokens: 258, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 1120 };
      resolveEdit({
        pixels: { width: 1, height: 1, rgbaBase64: source.rgbaBase64 },
        summary: 'Settled during shutdown',
        measurements: {},
        chargedMicros: 2_100_000,
        costStatus: 'actual',
        reservedMicros: 1_500_000,
        usage,
      });
      await closePromise;
      await editPending.catch(() => undefined);

      // Restarting after graceful shutdown sees $2.10 settled, $0 held, $0 unconfirmed.
      const restarted = await startFixture({ ledgerPath, skipInitialTask: true });
      const snap = parseGeneralImageWorkerSpendLedgerResponse(await (await restarted.call('spend/ledger?assignmentId=asg-stop')).json());
      expect(snap?.ledgerState).toBe('ready');
      expect(snap?.assignment).toMatchObject({
        settledMicros: 2_100_000,
        heldMicros: 0,
        unconfirmedMicros: 0,
        remainingMicros: 0,
      });
      await restarted.service.close();
      services.splice(services.indexOf(restarted.service), 1);
    }

    // 2. Upstream call still open past the drain deadline exits at the deadline and leaves the hold unconfirmed.
    {
      const drainDir = await mkdtemp(join(tmpdir(), 'gimpshop-spend-drain-timeout-'));
      try {
        const ledgerPath = join(drainDir, 'image-reservations.json');
        const f = await startFixture({ ledgerPath, allowanceMicros: 2_000_000, shutdownDrainTimeoutMs: 60 });

        let entered!: () => void;
        const started = new Promise<void>(resolve => { entered = resolve; });
        vi.mocked(f.backend.imageEdit).mockImplementationOnce(() => {
          entered();
          return new Promise<GeneralImageServiceResult>(() => { /* never replies */ });
        });

        const editPending = f.call('image-edit', makeEdit('task-stop'));
        await started;

        const t0 = Date.now();
        await f.service.close();
        services.splice(services.indexOf(f.service), 1);
        const elapsed = Date.now() - t0;
        expect(elapsed).toBeGreaterThanOrEqual(45);
        expect(elapsed).toBeLessThan(2_000);
        await editPending.catch(() => undefined);

        const restarted = await startFixture({ ledgerPath, skipInitialTask: true });
        const snap = parseGeneralImageWorkerSpendLedgerResponse(await (await restarted.call('spend/ledger?assignmentId=asg-stop')).json());
        expect(snap?.ledgerState).toBe('ready');
        expect(snap?.assignment).toMatchObject({
          settledMicros: 0,
          heldMicros: 0,
          unconfirmedMicros: 1_500_000,
          remainingMicros: 500_000,
        });
        await restarted.service.close();
        services.splice(services.indexOf(restarted.service), 1);
      } finally {
        await rm(drainDir, { recursive: true, force: true });
      }
    }
  });


  it('Ruling 5 & 6: requires exact assignmentId on clear-unconfirmed, refuses mismatched start allowances, and applies explicit allowance lowering immediately', async () => {
    const f = await startFixture({ allowanceMicros: 4_000_000, taskId: 'task-a', assignmentId: 'asg-auth', providerTimeoutMs: 60 });

    // Start request with a different allowance ($1.00 vs stored $4.00) is refused with 409 allowance-mismatch + refresh!
    const mismatchRes = await f.call('turn', makeContext('task-b', 'asg-auth', 1_000_000, 1_000_000));
    expect(mismatchRes.status).toBe(409);
    expect(await mismatchRes.json()).toMatchObject({
      code: 'allowance-mismatch',
      assignment: { assignmentId: 'asg-auth', allowanceMicros: 4_000_000 },
    });

    // Hold $1.50 and let it time out to unconfirmed.
    vi.mocked(f.backend.imageEdit).mockImplementationOnce(() => new Promise(() => undefined));
    const timedOut = await f.call('image-edit', makeEdit('task-a'));
    expect(timedOut.status).toBe(422);
    const snapUnconfirmed = parseGeneralImageWorkerSpendLedgerResponse(await (await f.call('spend/ledger?assignmentId=asg-auth')).json());
    const holdId = snapUnconfirmed?.unconfirmed[0]?.reservationId;
    expect(holdId).toBeTruthy();

    // Clear without assignmentId -> 400; clear with wrong assignmentId -> 409!
    expect((await f.call('spend/clear-unconfirmed', { version: GENERAL_IMAGE_PROTOCOL, reservationId: holdId })).status).toBe(400);
    expect((await f.call('spend/clear-unconfirmed', { version: GENERAL_IMAGE_PROTOCOL, assignmentId: 'other-asg', reservationId: holdId })).status).toBe(409);

    // Lower allowance via explicit /v1/spend/allowance to $1.00 (below the $1.50 unconfirmed hold) -> takes effect immediately!
    const lowerRes = await f.call('spend/allowance', { version: GENERAL_IMAGE_PROTOCOL, assignmentId: 'asg-auth', allowanceMicros: 1_000_000 });
    expect(lowerRes.status).toBe(200);
    expect(await lowerRes.json()).toMatchObject({
      assignment: { assignmentId: 'asg-auth', allowanceMicros: 1_000_000, unconfirmedMicros: 1_500_000, remainingMicros: 0 },
    });

    // A second tab still using old $4.00 allowance is refused with 409 allowance-mismatch showing $1.00!
    const staleTab = await f.call('turn', makeContext('task-c', 'asg-auth', 4_000_000, 4_000_000));
    expect(staleTab.status).toBe(409);
    expect(await staleTab.json()).toMatchObject({
      code: 'allowance-mismatch',
      assignment: { assignmentId: 'asg-auth', allowanceMicros: 1_000_000 },
    });

    // Exact assignmentId + holdId clears the unconfirmed hold.
    const clearedRes = await f.call('spend/clear-unconfirmed', { version: GENERAL_IMAGE_PROTOCOL, assignmentId: 'asg-auth', reservationId: holdId });
    expect(clearedRes.status).toBe(200);
    expect(await clearedRes.json()).toMatchObject({ cleared: true, reservationId: holdId, assignmentId: 'asg-auth', unconfirmed: [] });
  });

  it('Ruling 4 & 9 end-to-end over real HTTP client + worker + controller: actual usage, overage after Stop, post-timeout late receipt, and restart re-pair all update the controller snapshot', async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'gimpshop-spend-e2e-wire-'));
    const ledgerPath = join(tempDir, 'image-reservations.json');
    const ledger = await openImageReservationLedger(ledgerPath);
    try {
      const caps = { sessionMicros: 6_000_000, dailyMicros: 6_000_000 };
      const asked = await ledger.setSpendCaps(caps);
      expect(await ledger.setSpendCaps(caps, asked?.code === 'confirmation-required' ? asked.confirmation : null)).toBeNull();
    } finally {
      await ledger.close();
    }
    const f = await startFixture({ ledgerPath, allowanceMicros: 6_000_000, providerTimeoutMs: 60, skipInitialTask: true });
    const usage = { textInputTokens: 40, imageInputTokens: 200, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 1120 };

    let activeWorkerOrigin = new URL(f.service.pairUri).origin;
    const realFetch = globalThis.fetch;
    const prevAgentic = (globalThis as Record<string, unknown>).__AGENTIC_PROVIDERS__;
    (globalThis as Record<string, unknown>).__AGENTIC_PROVIDERS__ = true;
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const routedUrl = rawUrl.startsWith(GENERAL_IMAGE_WORKER_ORIGIN)
        ? `${activeWorkerOrigin}${rawUrl.slice(GENERAL_IMAGE_WORKER_ORIGIN.length)}`
        : rawUrl;
      const headers = new Headers(init?.headers);
      if (!headers.has('Origin')) headers.set('Origin', origin);
      return realFetch(routedUrl, { ...init, headers });
    });

    const canvas = {
      capture: vi.fn(async () => ({ binding: { documentId: 'doc-1', revision: 1, generation: 1 }, sourceKey: 'src-1', asset: source })),
      publish: vi.fn(async () => ({ status: 'cancelled' as const })),
    };

    try {
      const client = createGeneralImageWorkerClient(`${GENERAL_IMAGE_WORKER_ORIGIN}/#${token}`);

      // 1. Worker settles three image edits with actual usage tokens on disk;
      //    real client.spendLedger() parses every entry (including usage tokens!) without rejecting.
      await f.admitTask('task-3opt', 'asg-3opt', 6_000_000, 6_000_000);
      vi.mocked(f.backend.imageEdit).mockResolvedValue({
        pixels: { width: 1, height: 1, rgbaBase64: source.rgbaBase64 },
        summary: 'Opt',
        measurements: {},
        chargedMicros: 47_000,
        costStatus: 'actual',
        reservedMicros: 1_500_000,
        usage,
      });
      for (let i = 0; i < 3; i++) {
        const response = await f.call('image-edit', makeEdit('task-3opt'));
        expect(response.status).toBe(200);
        await response.arrayBuffer();
      }

      const threeOptResp = await client.spendLedger!('asg-3opt', new AbortController().signal);
      expect(threeOptResp.assignment).toMatchObject({ settledMicros: 141_000, heldMicros: 0, unconfirmedMicros: 0 });
      expect(threeOptResp.assignment?.calls).toHaveLength(3);
      expect(threeOptResp.assignment?.calls[0]?.usage).toEqual(usage);

      // 2. Overage ($2.100001 with usage tokens) parses through real client and formats as $2.101.
      await f.admitTask('task-over', 'asg-over', 2_000_000, 2_000_000);
      vi.mocked(f.backend.imageEdit).mockResolvedValueOnce({
        pixels: { width: 1, height: 1, rgbaBase64: source.rgbaBase64 },
        summary: 'Over',
        measurements: {},
        chargedMicros: 2_100_001,
        costStatus: 'actual',
        reservedMicros: 1_500_000,
        usage,
      });
      expect((await f.call('image-edit', makeEdit('task-over'))).status).toBe(200);
      const overResp = await client.spendLedger!('asg-over', new AbortController().signal);
      expect(overResp.assignment).toMatchObject({ settledMicros: 2_100_001, heldMicros: 0 });
      expect(generalImageStopSettlementCopy({
        status: 'settled',
        totalSpentMicros: overResp.assignment!.settledMicros,
        stoppedCallMicros: overResp.assignment!.settledMicros,
        heldMicros: 0,
        unconfirmedMicros: 0,
        overage: { reportedMicros: 2_100_001, heldMicros: 1_500_000 },
      })).toContain('The service reported $2.101 for a $1.50 hold.');

      // 3. Timeout -> unconfirmed -> late $1.30 receipt after timeout -> real client + controller updates!
      await f.admitTask('task-late', 'asg-late', 2_000_000, 2_000_000);
      let resolveLate!: (result: GeneralImageServiceResult) => void;
      vi.mocked(f.backend.imageEdit).mockImplementationOnce(() => new Promise(resolve => { resolveLate = resolve; }));
      expect((await f.call('image-edit', makeEdit('task-late'))).status).toBe(422);

      const ctrl = createGeneralImageTaskController(client, canvas, {
        createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
        spendLedgerPollMs: 25,
      });
      try {
        await ctrl.refreshSpendLedger!('asg-late');
        expect(ctrl.getSnapshot().imageUnconfirmedMicros).toBe(1_500_000);
        expect(ctrl.getSnapshot().unconfirmedHolds).toHaveLength(1);

        // Late $1.30 receipt arrives AFTER provider timeout -> controller polling updates automatically!
        resolveLate({
          pixels: { width: 1, height: 1, rgbaBase64: source.rgbaBase64 },
          summary: 'Late after timeout',
          measurements: {},
          chargedMicros: 1_300_000,
          costStatus: 'actual',
          reservedMicros: 1_500_000,
          usage,
        });
        await vi.waitFor(() => expect(ctrl.getSnapshot().imageUnconfirmedMicros).toBe(0));
        expect(ctrl.getSnapshot().imageCostMicros).toBe(1_300_000);
        expect(ctrl.getSnapshot().spendSnapshot?.settledMicros).toBe(1_300_000);
      } finally {
        ctrl.dispose();
      }

      // 4. Restart & re-pair: unconfirmed hold persists across worker restart and fresh controller exposes it for Details!
      await f.admitTask('task-crash', 'asg-crash', 2_000_000, 2_000_000);
      vi.mocked(f.backend.imageEdit).mockImplementationOnce(() => new Promise(() => undefined));
      expect((await f.call('image-edit', makeEdit('task-crash'))).status).toBe(422);
      await f.service.close();
      services.pop();

      const f2 = await startFixture({ ledgerPath, skipInitialTask: true });
      activeWorkerOrigin = new URL(f2.service.pairUri).origin;
      const client2 = createGeneralImageWorkerClient(`${GENERAL_IMAGE_WORKER_ORIGIN}/#${token}`);
      const freshCtrl = createGeneralImageTaskController(client2, canvas, {
        createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
      });
      try {
        await freshCtrl.refreshSpendLedger!();
        expect(freshCtrl.getSnapshot().unconfirmedHolds).toEqual([
          expect.objectContaining({ assignmentId: 'asg-crash', reservedMicros: 1_500_000, status: 'unconfirmed' }),
        ]);
      } finally {
        freshCtrl.dispose();
      }
    } finally {
      vi.unstubAllGlobals();
      (globalThis as Record<string, unknown>).__AGENTIC_PROVIDERS__ = prevAgentic;
    }
  });

  it('Fresh Start registers chosen allowance, unknown assignment returns null, stale tab Start refuses with refreshed amount, and live allowance keeps task ceiling separate', async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'gimpshop-spend-item-a-'));
    const ledgerPath = join(tempDir, 'image-reservations.json');
    const f = await startFixture({ ledgerPath, allowanceMicros: 4_000_000, skipInitialTask: true });

    // 1. Unknown assignment returns assignment: null (never a synthetic $0.00 snapshot).
    const unknownSnap = parseGeneralImageWorkerSpendLedgerResponse(
      await (await f.call('spend/ledger?assignmentId=does-not-exist')).json(),
    );
    expect(unknownSnap).not.toBeNull();
    expect(unknownSnap?.ledgerState).toBe('ready');
    expect(unknownSnap?.assignment).toBeNull();

    // 2. Lowering assignment allowance ($4.00 -> $3.00) does NOT break an already-admitted task whose own ceiling is $2.00.
    await f.admitTask('task-sep', 'asg-sep', 2_000_000, 4_000_000);
    expect((await f.call('spend/allowance', {
      version: GENERAL_IMAGE_PROTOCOL,
      assignmentId: 'asg-sep',
      allowanceMicros: 3_000_000,
    })).status).toBe(200);
    const followTurn = await f.call('turn', makeContext('task-sep', 'asg-sep', 2_000_000, 3_000_000));
    expect(followTurn.status).toBe(200);

    // 3. Fresh controller + fresh worker over real HTTP: $2.00 chosen -> Start -> registers $2.00 and dispatches 1 image with $1.50 held.
    const activeWorkerOrigin = new URL(f.service.pairUri).origin;
    const realFetch = globalThis.fetch;
    const prevAgentic = (globalThis as Record<string, unknown>).__AGENTIC_PROVIDERS__;
    (globalThis as Record<string, unknown>).__AGENTIC_PROVIDERS__ = true;
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const routedUrl = rawUrl.startsWith(GENERAL_IMAGE_WORKER_ORIGIN)
        ? `${activeWorkerOrigin}${rawUrl.slice(GENERAL_IMAGE_WORKER_ORIGIN.length)}`
        : rawUrl;
      const headers = new Headers(init?.headers);
      if (!headers.has('Origin')) headers.set('Origin', origin);
      return realFetch(routedUrl, { ...init, headers });
    });

    const maskPixels = new Uint8Array([0, 0, 0, 255]);
    const maskAsset: GeneralImageAsset = {
      id: 'mask',
      name: 'Mask',
      role: 'mask',
      width: 1,
      height: 1,
      rgbaBase64: Buffer.from(maskPixels).toString('base64'),
    };
    const canvas = {
      capture: vi.fn(async () => ({ binding: { documentId: 'doc-a', revision: 1, generation: 1 }, sourceKey: 'src-a', asset: source })),
      publish: vi.fn(async () => ({ status: 'cancelled' as const })),
    };

    let dispatched = 0;
    let resolveInFlight!: (result: GeneralImageServiceResult) => void;
    let notifyDispatched!: () => void;
    const imageDispatched = new Promise<void>(resolve => { notifyDispatched = resolve; });
    vi.mocked(f.backend.propose).mockImplementation(async req => ({
      proposal: req.layerProgram?.mode === 'review'
        ? { kind: 'layer-program-review' as const, findings: [], summary: 'Looks good.' }
        : {
            kind: 'layer-program-plan' as const,
            intent: [{ id: 'int-1', say: 'Warm the selected area.', layerId: 'l-warm' }],
            queries: [],
            pre: [{ id: 'l-warm', kind: 'patch' as const, where: { pick: 1 }, source: { generative: { prompt: 'Make it warmer', refs: [] } }, detail: 'none' as const }],
            reframe: null,
            post: [],
            summary: 'Warm the selected area.',
          },
      receipt: {
        taskId: req.taskId,
        intentEpoch: req.intentEpoch,
        policyId: policy.policyId,
        route: req.routing.route,
        model: policy[req.routing.route].model,
        reservedMicros: 10,
        usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 },
      },
    }));
    vi.mocked(f.backend.imageEdit).mockImplementation(async () => {
      dispatched += 1;
      notifyDispatched();
      return await new Promise<GeneralImageServiceResult>(resolve => { resolveInFlight = resolve; });
    });

    const client = createGeneralImageWorkerClient(`${GENERAL_IMAGE_WORKER_ORIGIN}/#${token}`);
    // The area Start plans a whole-photo call, so it answers the whole-photo hold re-ask (ADR draft-paidturns3).
    const ctrl1 = withSimulatedWholePhotoHoldYes(createGeneralImageTaskController(client, canvas, {
      createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
      spendLedgerPollMs: 25,
    }));
    const ctrl2 = createGeneralImageTaskController(client, canvas, {
      createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
      spendLedgerPollMs: 25,
    });
    try {
      const start1 = ctrl1.start({
        assignmentId: 'asg-fresh-start',
        assignmentAllowanceMicros: 2_000_000,
        goal: 'Use the image model to make it warmer',
        assets: [source, maskAsset],
        binding: { documentId: 'doc-a', revision: 1, generation: 1 },
        sourceKey: 'src-a',
        areaEdit: true,
        areaOrigin: 'person',
        sharePreviews: true,
        maxImageCostMicros: 2_000_000,
        maxModelCostMicros: 200,
      });
      await Promise.race([
        imageDispatched,
        start1.then(() => { throw new Error(`start1 exited early: phase=${ctrl1.getSnapshot().phase} error=${String(ctrl1.getSnapshot().error)} summary=${ctrl1.getSnapshot().summary}`); }),
      ]);
      expect(dispatched).toBe(1);

      const duringSnap = await client.spendLedger!('asg-fresh-start', new AbortController().signal);
      expect(duringSnap.assignment).toMatchObject({
        assignmentId: 'asg-fresh-start',
        allowanceMicros: 2_000_000,
        heldMicros: 1_500_000,
        remainingMicros: 500_000,
      });

      // 4. Stale tab tries to Start on the same assignment with $4.00 instead of $2.00 -> refused, zero extra dispatches, refreshed $2.00 shown.
      await ctrl2.start({
        assignmentId: 'asg-fresh-start',
        assignmentAllowanceMicros: 4_000_000,
        goal: 'Use the image model to make it warmer',
        assets: [source, maskAsset],
        binding: { documentId: 'doc-a', revision: 1, generation: 1 },
        sourceKey: 'src-a',
        areaEdit: true,
        areaOrigin: 'person',
        sharePreviews: true,
        maxImageCostMicros: 4_000_000,
        maxModelCostMicros: 200,
      });
      expect(dispatched).toBe(1);
      expect(ctrl2.getSnapshot().phase).toBe('failed');
      expect(ctrl2.getSnapshot().spendSnapshot?.allowanceMicros).toBe(2_000_000);
      expect(ctrl2.getSnapshot().error).toContain('$2.00');

      const usage = { textInputTokens: 40, imageInputTokens: 200, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 1120 };
      ctrl1.stop();
      resolveInFlight({
        pixels: { width: 1, height: 1, rgbaBase64: source.rgbaBase64 },
        summary: 'Warm',
        measurements: {},
        chargedMicros: 47_000,
        costStatus: 'actual',
        reservedMicros: 1_500_000,
        usage,
      });
      await start1;
    } finally {
      ctrl1.dispose();
      ctrl2.dispose();
      vi.unstubAllGlobals();
      (globalThis as Record<string, unknown>).__AGENTIC_PROVIDERS__ = prevAgentic;
    }
  });

  it('preserves adapter invalidUsageFlag through scoped image-edit pixel clamping', async () => {
    const f = await startFixture({ allowanceMicros: 10_000_000, skipInitialTask: true });
    const mask: GeneralImageAsset = { id: 'mask', name: 'Mask', role: 'mask', width: 1, height: 1, rgbaBase64: '/////w==' };
    const ctx = makeContext('task-flag', 'asg-flag', 10_000_000, 10_000_000);
    expect((await f.call('turn', {
      ...ctx,
      assets: [
        ...ctx.assets,
        { id: mask.id, name: mask.name, role: mask.role, width: mask.width, height: mask.height },
      ],
    })).status).toBe(200);
    const makeFlaggedResult = (summary: string): GeneralImageServiceResult => attachAdapterSettlementEvidence(
      {
        pixels: { width: 1, height: 1, rgbaBase64: 'AQID/w==' },
        summary,
        measurements: {},
        chargedMicros: 221_435,
        costStatus: 'upper-bound',
        reservedMicros: 1_500_000,
      },
      {
        quoteMicros: 221_435,
        invalidUsageFlag: true,
      },
    );

    vi.mocked(f.backend.imageEdit).mockResolvedValueOnce(makeFlaggedResult('Reported usage unavailable'));
    const response = await f.call('image-edit', { ...makeEdit('task-flag'), mask, maskOrigin: 'person' });
    expect(response.status).toBe(200);
    await response.arrayBuffer();

    const snap = parseGeneralImageWorkerSpendLedgerResponse(await (await f.call('spend/ledger?assignmentId=asg-flag')).json());
    expect(snap?.assignment?.calls).toHaveLength(1);
    for (const call of snap?.assignment?.calls ?? []) {
      expect(call.status).toBe('settled');
      expect(call.chargedMicros).toBe(221_435);
      expect(call.estimated).toBe(true);
      expect(call.invalidUsageFlag).toBe(true);
    }
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('says what to do when the spending record cannot be saved, at a reset and at the start', async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'gimpshop-spend-disk-'));
    const ledgerPath = join(tempDir, 'image-reservations.json');
    await writeFile(ledgerPath, '{');
    const f = await startFixture({ ledgerPath, skipInitialTask: true });
    const workerOrigin = new URL(f.service.pairUri).origin;
    const realFetch = globalThis.fetch;
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      headers.set('Origin', origin);
      return realFetch(String(input).replace(GENERAL_IMAGE_WORKER_ORIGIN, workerOrigin), { ...init, headers });
    });
    const controller = createGeneralImageTaskController(createGeneralImageWorkerClient(`${GENERAL_IMAGE_WORKER_ORIGIN}/#${token}`), {} as never, { createPreview: async () => { throw new Error('unused'); } });
    try {
      await controller.refreshSpendLedger!();
      await chmod(tempDir, 0o500);
      expect(await controller.resetUnreadableSpendLedger!()).toBe(false);
      expect(controller.getSnapshot()).toMatchObject({ ledgerState: 'unreadable', ledgerMessage: SPEND_RECORD_BLOCKED.disk });
      await services.pop()!.close();
      expect(await controller.resetUnreadableSpendLedger!()).toBe(false);
      expect(controller.getSnapshot().ledgerMessage).toBe(SPEND_RECORD_BLOCKED.other);

      const failure = await startFixture({ ledgerPath: join(tempDir, 'first.json'), skipInitialTask: true }).catch((error: unknown) => error);
      expect(isSpendRecordDiskError(failure)).toBe(true);
      await services.pop()!.close();
    } finally {
      await chmod(tempDir, 0o700);
      controller.dispose();
      vi.unstubAllGlobals();
    }
  });
});

// Ensure unused import lint stays clean if schema constant is used.
void GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA;
