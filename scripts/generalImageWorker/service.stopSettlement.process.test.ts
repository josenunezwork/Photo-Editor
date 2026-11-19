import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageServiceResult } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA } from '@/lib/automation/generalImage/imageVariantTypes';
import { createGeneralImageWorkerService, type GeneralImageWorkerBackend, type GeneralImageWorkerService } from './service';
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
    goal: 'Make locker contents look real.',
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
    requirements: [{ id: 'req-1', text: 'Make locker contents look real.', status: 'open' }],
    step: 1,
  };
}

function makeEdit(taskId: string) {
  return {
    version: GENERAL_IMAGE_PROTOCOL,
    taskId,
    intentEpoch: 0,
    prompt: 'Make locker contents look real.',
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
    propose: async request => ({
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
    }),
    imageEdit: vi.fn(),
    selectImageVariant: vi.fn(),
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
  });
  services.push(service);
  await service.listen();
  const call = (path: string, body: unknown = null, signal?: AbortSignal) => fetch(`http://127.0.0.1:${port}/v1/${path}`, {
    method: body === null ? 'GET' : 'POST',
    headers: {
      Origin: origin,
      Authorization: `Bearer ${token}`,
      ...(body === null ? {} : { 'Content-Type': 'application/json' }),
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

  it('S2: settles all three stopped in-flight variants through the same reservation ledger and acknowledges cancel promptly', async () => {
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

    const variantsPending = f.call('image-variants', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-stop',
      intentEpoch: 0,
      requestId: 'req-variants-1',
      humanSelection: true,
      source,
      mask: null,
      variants: [
        { prompt: 'Option 1', explanation: 'Opt 1' },
        { prompt: 'Option 2', explanation: 'Opt 2' },
        { prompt: 'Option 3', explanation: 'Opt 3' },
      ],
      imageService: descriptor,
      maxCostMicrosPerCall: 1_500_000,
      reviewCeilingMicros: 20,
      selectorCeilingMicros: 20,
    }).catch(() => null);
    await allDispatched;

    const heldLedger = await (await f.call('spend/ledger?assignmentId=asg-stop')).json() as { assignment: { heldMicros: number; remainingMicros: number } };
    expect(heldLedger.assignment).toMatchObject({ heldMicros: 4_500_000, remainingMicros: 500_000 });

    // Stop acknowledges immediately without stranding the 3 reservations.
    expect((await f.call('cancel', { taskId: 'task-stop' })).status).toBe(200);

    // Resolve all three upstream calls late at 47,000 each.
    const usage = { textInputTokens: 40, imageInputTokens: 200, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 1120 };
    for (const resolve of resolvers) {
      resolve({
        pixels: { width: 1, height: 1, rgbaBase64: source.rgbaBase64 },
        summary: 'Late variant',
        measurements: {},
        chargedMicros: 47_000,
        costStatus: 'actual',
        reservedMicros: 1_500_000,
        usage,
      });
    }
    await variantsPending;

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

    const f = await startFixture({ ledgerPath });
    expect(f.service.unconfirmedOnStartup?.()).toEqual([
      expect.objectContaining({ reservationId: 'res-stranded-1', taskId: 'task-crashed', reservedMicros: 1_500_000, status: 'unconfirmed' }),
    ]);

    const afterRaw = JSON.parse(await readFile(ledgerPath, 'utf8')) as { version: number; records: readonly { reservationId: string; status: string }[] };
    expect(afterRaw.version).toBe(2);
    expect(afterRaw.records).toContainEqual(expect.objectContaining({ reservationId: 'res-stranded-1', status: 'unconfirmed' }));
  });
});

// Ensure unused import lint stays clean if schema constant is used.
void GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA;
