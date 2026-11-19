import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageServiceResult } from '@/lib/automation/generalImage/types';
import { createGeneralImageWorkerService, type GeneralImageWorkerBackend, type GeneralImageWorkerService } from './service';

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
const context: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL,
  taskId: 'task-stop',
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
  maxImageCostMicros: 2_000_000,
  requirements: [{ id: 'req-1', text: 'Make locker contents look real.', status: 'open' }],
  step: 1,
};
const edit = {
  version: GENERAL_IMAGE_PROTOCOL,
  taskId: 'task-stop',
  intentEpoch: 0,
  prompt: 'Make locker contents look real.',
  source,
  mask: null,
  imageService: descriptor,
  maxCostMicros: 1_500_000,
};

let service: GeneralImageWorkerService | null = null;
let tempDir: string | null = null;

afterEach(async () => {
  await service?.close();
  service = null;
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

async function startFixture(options?: Readonly<{ drainTimeoutMs?: number; ledgerPath?: string }>) {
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
  };
  service = createGeneralImageWorkerService({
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
    ...(options?.drainTimeoutMs !== undefined ? { imageCancelDrainTimeoutMs: options.drainTimeoutMs } : {}),
  });
  await service.listen();
  const call = (path: string, body: unknown = null) => fetch(`http://127.0.0.1:${port}/v1/${path}`, {
    method: body === null ? 'GET' : 'POST',
    headers: {
      Origin: origin,
      Authorization: `Bearer ${token}`,
      ...(body === null ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === null ? null : JSON.stringify(body),
  });
  expect((await call('turn', context)).status).toBe(200);
  expect((await call('edit-scope/whole-photo', { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-stop', turnId: 0 })).status).toBe(200);
  return { backend, call, ledgerPath, service };
}

describe('worker /v1/image-edit stop settlement and restart reservation recovery', () => {
  it('drains a late-reporting paid call on Stop, discards pixels, returns the usage receipt, and clears the reservation ledger', async () => {
    const f = await startFixture({ drainTimeoutMs: 2_000 });
    let entered!: () => void;
    let resolveEdit!: (result: GeneralImageServiceResult) => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    vi.mocked(f.backend.imageEdit).mockImplementationOnce(() => {
      entered();
      return new Promise(resolve => { resolveEdit = resolve; });
    });

    const editPending = f.call('image-edit', edit);
    await started;

    // While in flight, the reservation is recorded on disk.
    const duringRaw = JSON.parse(await readFile(f.ledgerPath, 'utf8')) as { active: readonly unknown[] };
    expect(duringRaw.active).toHaveLength(1);

    const cancelPending = f.call('cancel', { taskId: 'task-stop' });
    // Simulate upstream provider finishing 20ms later with $0.05 reported usage.
    await new Promise(resolve => setTimeout(resolve, 20));
    const usage = { textInputTokens: 120, imageInputTokens: 258, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 1120 };
    resolveEdit({
      pixels: { width: 1, height: 1, rgbaBase64: source.rgbaBase64 },
      summary: 'Late Gemini image',
      measurements: {},
      chargedMicros: 50_000,
      costStatus: 'actual',
      reservedMicros: 1_500_000,
      usage,
    });

    expect((await cancelPending).status).toBe(200);
    const editResponse = await editPending;
    expect(editResponse.status).toBe(422);
    const body = await editResponse.json() as Record<string, unknown>;
    expect(body).toMatchObject({
      code: 'image-service-failed',
      dispatch: 'sent',
      receipt: {
        chargedMicros: 50_000,
        costStatus: 'actual',
        reservedMicros: 1_500_000,
        usage,
      },
    });
    expect(body).not.toHaveProperty('pixels');

    const afterRaw = JSON.parse(await readFile(f.ledgerPath, 'utf8')) as { active: readonly unknown[] };
    expect(afterRaw.active).toEqual([]);
  });

  it('charges the held cap when a late-returning paid call reports no usage on Stop', async () => {
    const f = await startFixture({ drainTimeoutMs: 2_000 });
    let entered!: () => void;
    let resolveEdit!: (result: GeneralImageServiceResult) => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    vi.mocked(f.backend.imageEdit).mockImplementationOnce(() => {
      entered();
      return new Promise(resolve => { resolveEdit = resolve; });
    });

    const editPending = f.call('image-edit', edit);
    await started;

    const cancelPending = f.call('cancel', { taskId: 'task-stop' });
    await new Promise(resolve => setTimeout(resolve, 20));
    resolveEdit({
      pixels: { width: 1, height: 1, rgbaBase64: source.rgbaBase64 },
      summary: 'Late image without usage',
      measurements: {},
      chargedMicros: 1_500_000,
      costStatus: 'upper-bound',
      reservedMicros: 1_500_000,
    });

    expect((await cancelPending).status).toBe(200);
    const editResponse = await editPending;
    expect(editResponse.status).toBe(422);
    expect(await editResponse.json()).toMatchObject({
      code: 'image-service-failed',
      dispatch: 'sent',
      receipt: {
        chargedMicros: 1_500_000,
        costStatus: 'upper-bound',
        reservedMicros: 1_500_000,
      },
    });
    const afterRaw = JSON.parse(await readFile(f.ledgerPath, 'utf8')) as { active: readonly unknown[] };
    expect(afterRaw.active).toEqual([]);
  });

  it('releases the reservation after the drain timeout when the stub never returns on Stop', async () => {
    const f = await startFixture({ drainTimeoutMs: 50 });
    let entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    vi.mocked(f.backend.imageEdit).mockImplementationOnce(() => {
      entered();
      return new Promise(() => { /* intentionally never returns */ });
    });

    const editPending = f.call('image-edit', edit);
    await started;

    const cancelPending = f.call('cancel', { taskId: 'task-stop' });
    expect((await cancelPending).status).toBe(200);
    const editResponse = await editPending;
    expect(editResponse.status).toBe(422);
    expect(await editResponse.json()).toEqual({
      code: 'image-service-failed',
      kind: 'unknown',
      dispatch: 'unknown',
      reason: 'cancel-timeout',
    });

    const afterRaw = JSON.parse(await readFile(f.ledgerPath, 'utf8')) as { active: readonly unknown[] };
    expect(afterRaw.active).toEqual([]);
  });

  it('releases any stranded reservation on worker startup after a crash/restart', async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'gimpshop-spend-restart-'));
    const ledgerPath = join(tempDir, 'image-reservations.json');
    await writeFile(ledgerPath, JSON.stringify({
      version: 1,
      active: [{ reservationId: 'res-stranded-1', taskId: 'task-crashed', reservedMicros: 1_500_000, heldAt: 1_700_000_000_000 }],
    }), 'utf8');

    const f = await startFixture({ ledgerPath });
    expect(f.service.releasedStrandedReservations?.()).toEqual([
      expect.objectContaining({ reservationId: 'res-stranded-1', taskId: 'task-crashed', reservedMicros: 1_500_000 }),
    ]);

    const afterRaw = JSON.parse(await readFile(ledgerPath, 'utf8')) as { active: readonly unknown[] };
    expect(afterRaw.active).toEqual([]);
  });
});
