import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageWorkerService, type GeneralImageWorkerService } from './service';
import { WorkingInputRegistry } from './workingInputRegistry';
import { createPlannerRoutingPolicy } from './policyIdentity';
import { encodeGeneralImagePixels, decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageExperimentBatchResult, type GeneralImageExperimentRequest, type GeneralImageModelRequest, type GeneralImageModelRoutingPolicy } from '@/lib/automation/generalImage/types';

function makePixels(width: number, height: number, fill: readonly [number, number, number, number]) {
  const bytes = new Uint8Array(width * height * 4);
  for (let i = 0; i < bytes.length; i += 4) {
    bytes[i] = fill[0];
    bytes[i + 1] = fill[1];
    bytes[i + 2] = fill[2];
    bytes[i + 3] = fill[3];
  }
  return encodeGeneralImagePixels(width, height, bytes);
}

function makeLeftHalfMask(width: number, height: number) {
  const bytes = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const off = (y * width + x) * 4;
      bytes[off + 3] = x < width / 2 ? 255 : 0;
    }
  }
  return encodeGeneralImagePixels(width, height, bytes);
}

const ORIGIN = 'http://127.0.0.1:38489';
const TOKEN = 'c'.repeat(64);
const ROUTING_POLICY: GeneralImageModelRoutingPolicy = createPlannerRoutingPolicy({
  plannerProvider: 'openai',
  plannerAdapterRevision: 'openai-responses-v1',
  routine: { model: 'gpt-5', maxCostMicrosPerCall: 1000 },
  repair: { model: 'gpt-5', maxCostMicrosPerCall: 1000 },
  critic: { model: 'gpt-5', maxCostMicrosPerCall: 1000 },
  'expert-critic': { model: 'gpt-5', maxCostMicrosPerCall: 1000 },
  maxRepairCallsPerTask: 8,
  maxConcurrentModelCalls: 4,
  maxInputTokens: 64_000,
  maxOutputTokens: 8_192,
});

const freePort = () => new Promise<number>((resolve, reject) => {
  const server = createServer();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const address = server.address();
    if (!address || typeof address === 'string') return reject(Error('port'));
    server.close(() => resolve(address.port));
  });
});

let service: GeneralImageWorkerService | null = null;

afterEach(async () => {
  await service?.close();
  service = null;
});

describe('worker /v1/experiment-batch parallel execution and per-branch pixel lock', () => {
  it('runs 3 Python branches concurrently in a bounded pool and clamps every branch to the approved mask', async () => {
    const source = { id: 'source', name: 'Source', role: 'source' as const, ...makePixels(4, 4, [20, 40, 60, 255]) };
    const mask = { id: 'mask', name: 'Mask', role: 'mask' as const, ...makeLeftHalfMask(4, 4) };
    let active = 0;
    let peak = 0;
    const resolvers: Array<() => void> = [];

    const runner = {
      available: vi.fn(async () => true),
      experiment: vi.fn(async (req: GeneralImageExperimentRequest) => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise<void>(resolve => {
          resolvers.push(resolve);
          if (resolvers.length === 3) {
            for (const release of resolvers.splice(0)) release();
          }
        });
        active -= 1;
        // Every branch deliberately writes the WHOLE image (including outside the approved mask).
        const color: readonly [number, number, number, number] = req.program.includes('branch_a')
          ? [200, 10, 10, 255]
          : req.program.includes('branch_b')
            ? [10, 200, 10, 255]
            : [10, 10, 200, 255];
        return {
          kind: 'candidate' as const,
          pixels: makePixels(4, 4, color),
          report: { summary: `Ran ${req.program.slice(0, 16)}`, measurements: {} },
        };
      }),
      cancel: vi.fn(async () => undefined),
      drain: vi.fn(async () => undefined),
    };

    const backend = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'worker-batch-test',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'gpt-5',
        providerReady: true,
        modelRouting: ROUTING_POLICY,
        imageService: null,
      })),
      propose: vi.fn(async (req: { taskId: string; intentEpoch: number }) => ({
        proposal: { kind: 'finish' as const, outcome: 'partial' as const, summary: 'Done.', unmet: [] },
        receipt: {
          taskId: req.taskId,
          intentEpoch: req.intentEpoch,
          policyId: ROUTING_POLICY.policyId,
          route: 'routine' as const,
          model: 'gpt-5',
          reservedMicros: 1000,
          usage: { inputTokens: 100, outputTokens: 20, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 100 },
        },
      })),
      imageEdit: vi.fn(),
    };

    const port = await freePort();
    service = createGeneralImageWorkerService({ port, origin: ORIGIN, token: TOKEN, runner, backend });
    await service.listen();

    const post = (path: string, body: unknown) => fetch(`http://127.0.0.1:${port}/v1/${path}`, {
      method: 'POST',
      headers: { Origin: ORIGIN, Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    // Seed task grant via one planner turn.
    const turnRes = await post('turn', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-batch-1',
      intentEpoch: 0,
      role: 'planner',
      routingPolicyId: ROUTING_POLICY.policyId,
      routing: { route: 'routine', reason: 'routine' },
      maxModelCostMicros: 100_000,
      planAllowed: true,
      goal: 'Make what you see through the locker glass look real.',
      assets: [
        { id: 'source', name: 'Source', role: 'source', width: 4, height: 4 },
        { id: 'mask', name: 'Mask', role: 'mask', width: 4, height: 4 },
      ],
      journal: [],
      previews: [],
      feedback: '',
      previousProgram: null,
      shareEvidence: true,
      remainingExperiments: 10,
      remainingInspections: 4,
      observations: [],
      userDirections: [],
      imageServicesAllowed: false,
      maxImageCostMicros: 0,
      requirements: [{ id: 'req-1', text: 'Realistic glass.', status: 'open' }],
      step: 1,
    });
    expect(turnRes.status).toBe(200);

    const batchRes = await post('experiment-batch', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-batch-1',
      intentEpoch: 0,
      experiments: [
        { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-batch-1', intentEpoch: 0, program: '# branch_a\ndef edit(images, context): pass', assets: [source, mask] },
        { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-batch-1', intentEpoch: 0, program: '# branch_b\ndef edit(images, context): pass', assets: [source, mask] },
        { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-batch-1', intentEpoch: 0, program: '# branch_c\ndef edit(images, context): pass', assets: [source, mask] },
      ],
    });
    expect(batchRes.status).toBe(200);
    const batchResult = await batchRes.json() as GeneralImageExperimentBatchResult;

    expect(peak).toBe(3);
    expect(batchResult.outcomes).toHaveLength(3);
    // Verify per-branch pixel lock: right half (x >= 2, outside mask) stays bit-exact to source [20, 40, 60, 255] on ALL 3 branches.
    for (const outcome of batchResult.outcomes) {
      expect(outcome.kind).toBe('candidate');
      if (outcome.kind !== 'candidate') continue;
      const bytes = decodeGeneralImagePixels(outcome.pixels)!;
      const outsideOff = (1 * 4 + 3) * 4;
      expect(Array.from(bytes.subarray(outsideOff, outsideOff + 4))).toEqual([20, 40, 60, 255]);
      const insideOff = (1 * 4 + 0) * 4;
      expect(Array.from(bytes.subarray(insideOff, insideOff + 4))).not.toEqual([20, 40, 60, 255]);
    }
  });

  it('concurrent branch working-input initialization never invalidates a sibling generation so every branch returns a workingOutput proof', async () => {
    const source = { id: 'source', name: 'Source', role: 'source' as const, ...makePixels(4, 4, [20, 40, 60, 255]) };
    const mask = { id: 'mask', name: 'Mask', role: 'mask' as const, ...makeLeftHalfMask(4, 4) };
    const imageService = { provider: 'openai', model: 'gpt-image-1.5', maxCostMicrosPerCall: 50_000, executionRevision: 'openai-v1' };

    // 1) Direct WorkingInputRegistry concurrent useContext test.
    const directRegistry = new WorkingInputRegistry({
      taskId: 'task-direct-race',
      source,
      mask,
      imageService,
      policy: ROUTING_POLICY,
      expiresAt: Date.now() + 60_000,
      isCurrent: () => true,
    });
    const plannerReq: GeneralImageModelRequest = {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-direct-race',
      intentEpoch: 0,
      role: 'planner',
      routingPolicyId: ROUTING_POLICY.policyId,
      routing: { route: 'routine', reason: 'routine' },
      maxModelCostMicros: 100_000,
      planAllowed: true,
      goal: 'Make glass look real.',
      assets: [
        { id: 'source', name: 'Source', role: 'source', width: 4, height: 4 },
        { id: 'mask', name: 'Mask', role: 'mask', width: 4, height: 4 },
      ],
      journal: [],
      previews: [],
      feedback: '',
      previousProgram: null,
      shareEvidence: true,
      remainingExperiments: 10,
      remainingInspections: 4,
      observations: [],
      userDirections: [],
      imageServicesAllowed: true,
      imageService,
      maxImageCostMicros: 100_000,
      requirements: [{ id: 'req-1', text: 'Realistic glass.', status: 'open' }],
      step: 1,
    };
    const digests = await Promise.all([
      directRegistry.useContext(plannerReq),
      directRegistry.useContext(plannerReq),
      directRegistry.useContext(plannerReq),
    ]);
    expect(digests.every(d => typeof d === 'string' && d.length === 64)).toBe(true);
    expect(new Set(digests).size).toBe(1);

    // 2) Full worker /v1/experiment-batch test: all 3 branches initialize and register workingOutput concurrently.
    const resolvers: Array<() => void> = [];
    const runner = {
      available: vi.fn(async () => true),
      experiment: vi.fn(async (req: GeneralImageExperimentRequest) => {
        await new Promise<void>(resolve => {
          resolvers.push(resolve);
          if (resolvers.length === 3) for (const r of resolvers.splice(0)) r();
        });
        const color: readonly [number, number, number, number] = req.program.includes('branch_a')
          ? [180, 40, 40, 255]
          : req.program.includes('branch_b')
            ? [40, 180, 40, 255]
            : [40, 40, 180, 255];
        return {
          kind: 'candidate' as const,
          pixels: makePixels(4, 4, color),
          report: { summary: 'Ran branch.', measurements: {} },
        };
      }),
      cancel: vi.fn(async () => undefined),
      drain: vi.fn(async () => undefined),
    };
    const backend = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'worker-batch-race',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'gpt-5',
        providerReady: true,
        modelRouting: ROUTING_POLICY,
        imageService,
      })),
      propose: vi.fn(async (req: { taskId: string; intentEpoch: number }) => ({
        proposal: { kind: 'finish' as const, outcome: 'partial' as const, summary: 'Done.', unmet: [] },
        receipt: {
          taskId: req.taskId,
          intentEpoch: req.intentEpoch,
          policyId: ROUTING_POLICY.policyId,
          route: 'routine' as const,
          model: 'gpt-5',
          reservedMicros: 1000,
          usage: { inputTokens: 100, outputTokens: 20, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 100 },
        },
      })),
      imageEdit: vi.fn(),
    };
    const port = await freePort();
    service = createGeneralImageWorkerService({ port, origin: ORIGIN, token: TOKEN, runner, backend });
    await service.listen();
    const post = (path: string, body: unknown) => fetch(`http://127.0.0.1:${port}/v1/${path}`, {
      method: 'POST',
      headers: { Origin: ORIGIN, Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    const turnRes = await post('turn', { ...plannerReq, taskId: 'task-batch-race' });
    expect(turnRes.status).toBe(200);

    const batchRes = await post('experiment-batch', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-batch-race',
      intentEpoch: 0,
      experiments: [
        { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-batch-race', intentEpoch: 0, program: '# branch_a\ndef edit(images, context): pass', assets: [source, mask] },
        { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-batch-race', intentEpoch: 0, program: '# branch_b\ndef edit(images, context): pass', assets: [source, mask] },
        { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-batch-race', intentEpoch: 0, program: '# branch_c\ndef edit(images, context): pass', assets: [source, mask] },
      ],
    });
    expect(batchRes.status).toBe(200);
    const batchResult = await batchRes.json() as GeneralImageExperimentBatchResult;
    expect(batchResult.outcomes).toHaveLength(3);
    for (const outcome of batchResult.outcomes) {
      expect(outcome.kind).toBe('candidate');
      if (outcome.kind === 'candidate') {
        expect(outcome.workingOutput).toBeDefined();
        expect(outcome.workingOutput?.kind).toBe('python');
      }
    }
  });

  it('aborts and tears down all sibling branches when one branch throws, and Cancel waits for all branches to stop with zero orphans', async () => {
    const source = { id: 'source', name: 'Source', role: 'source' as const, ...makePixels(4, 4, [20, 40, 60, 255]) };
    const mask = { id: 'mask', name: 'Mask', role: 'mask' as const, ...makeLeftHalfMask(4, 4) };

    // Part A: Branch A throws -> siblings B and C receive abort signal and fully tear down before batch returns.
    let activeSiblings = 0;
    let siblingAborts = 0;
    let entered = 0;
    let allEntered!: () => void;
    const allEnteredPromise = new Promise<void>(resolve => { allEntered = resolve; });
    const runnerFail = {
      available: vi.fn(async () => true),
      experiment: vi.fn(async (req: GeneralImageExperimentRequest, signal: AbortSignal) => {
        entered += 1;
        if (entered === 3) allEntered();
        if (req.program.includes('branch_a')) {
          await allEnteredPromise;
          throw new Error('branch-a-boom');
        }
        activeSiblings += 1;
        try {
          await new Promise<void>((_resolve, reject) => {
            const onAbort = () => {
              siblingAborts += 1;
              setTimeout(() => reject(new Error('sibling-aborted')), 25);
            };
            if (signal.aborted) onAbort();
            else signal.addEventListener('abort', onAbort, { once: true });
          });
          return { kind: 'candidate' as const, pixels: makePixels(4, 4, [1, 2, 3, 255]), report: { summary: 'never', measurements: {} } };
        } finally {
          activeSiblings -= 1;
        }
      }),
      cancel: vi.fn(async () => undefined),
      drain: vi.fn(async () => undefined),
    };
    const backend = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'worker-batch-teardown',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'gpt-5',
        providerReady: true,
        modelRouting: ROUTING_POLICY,
        imageService: null,
      })),
      propose: vi.fn(async (req: { taskId: string; intentEpoch: number }) => ({
        proposal: { kind: 'finish' as const, outcome: 'partial' as const, summary: 'Done.', unmet: [] },
        receipt: {
          taskId: req.taskId,
          intentEpoch: req.intentEpoch,
          policyId: ROUTING_POLICY.policyId,
          route: 'routine' as const,
          model: 'gpt-5',
          reservedMicros: 1000,
          usage: { inputTokens: 100, outputTokens: 20, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 100 },
        },
      })),
      imageEdit: vi.fn(),
    };
    const port1 = await freePort();
    service = createGeneralImageWorkerService({ port: port1, origin: ORIGIN, token: TOKEN, runner: runnerFail, backend });
    await service.listen();
    const post1 = (path: string, body: unknown) => fetch(`http://127.0.0.1:${port1}/v1/${path}`, {
      method: 'POST',
      headers: { Origin: ORIGIN, Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const seed = (post: typeof post1, taskId: string) => post('turn', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId,
      intentEpoch: 0,
      role: 'planner',
      routingPolicyId: ROUTING_POLICY.policyId,
      routing: { route: 'routine', reason: 'routine' },
      maxModelCostMicros: 100_000,
      planAllowed: true,
      goal: 'Make glass look real.',
      assets: [
        { id: 'source', name: 'Source', role: 'source', width: 4, height: 4 },
        { id: 'mask', name: 'Mask', role: 'mask', width: 4, height: 4 },
      ],
      journal: [],
      previews: [],
      feedback: '',
      previousProgram: null,
      shareEvidence: true,
      remainingExperiments: 10,
      remainingInspections: 4,
      observations: [],
      userDirections: [],
      imageServicesAllowed: false,
      maxImageCostMicros: 0,
      requirements: [{ id: 'req-1', text: 'Realistic glass.', status: 'open' }],
      step: 1,
    });
    expect((await seed(post1, 'task-fail-teardown')).status).toBe(200);
    const failRes = await post1('experiment-batch', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-fail-teardown',
      intentEpoch: 0,
      experiments: [
        { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-fail-teardown', intentEpoch: 0, program: '# branch_a\ndef edit(images, context): pass', assets: [source, mask] },
        { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-fail-teardown', intentEpoch: 0, program: '# branch_b\ndef edit(images, context): pass', assets: [source, mask] },
        { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-fail-teardown', intentEpoch: 0, program: '# branch_c\ndef edit(images, context): pass', assets: [source, mask] },
      ],
    });
    expect(failRes.status).toBe(502);
    // Siblings MUST have been aborted, runner.cancel invoked, and zero siblings still active!
    expect(siblingAborts).toBe(2);
    expect(activeSiblings).toBe(0);
    expect(runnerFail.cancel).toHaveBeenCalledWith('task-fail-teardown');

    await service.close();
    service = null;

    // Part B: Cancel waits for ALL 3 branches to finish stopping before acknowledging.
    let activeCancelBranches = 0;
    let enteredCancel = 0;
    let allCancelEntered!: () => void;
    const allCancelEnteredPromise = new Promise<void>(resolve => { allCancelEntered = resolve; });
    const runnerCancel = {
      available: vi.fn(async () => true),
      experiment: vi.fn(async (_req: GeneralImageExperimentRequest, signal: AbortSignal) => {
        activeCancelBranches += 1;
        enteredCancel += 1;
        if (enteredCancel === 3) allCancelEntered();
        try {
          await new Promise<void>((_resolve, reject) => {
            const onAbort = () => setTimeout(() => reject(new Error('cancelled')), 35);
            if (signal.aborted) onAbort();
            else signal.addEventListener('abort', onAbort, { once: true });
          });
          return { kind: 'candidate' as const, pixels: makePixels(4, 4, [1, 2, 3, 255]), report: { summary: 'never', measurements: {} } };
        } finally {
          activeCancelBranches -= 1;
        }
      }),
      cancel: vi.fn(async () => undefined),
      drain: vi.fn(async () => undefined),
    };
    const port2 = await freePort();
    service = createGeneralImageWorkerService({ port: port2, origin: ORIGIN, token: TOKEN, runner: runnerCancel, backend });
    await service.listen();
    const post2 = (path: string, body: unknown) => fetch(`http://127.0.0.1:${port2}/v1/${path}`, {
      method: 'POST',
      headers: { Origin: ORIGIN, Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    expect((await seed(post2, 'task-cancel-wait')).status).toBe(200);
    const batchInFlight = post2('experiment-batch', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-cancel-wait',
      intentEpoch: 0,
      experiments: [
        { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-cancel-wait', intentEpoch: 0, program: '# branch_a\ndef edit(images, context): pass', assets: [source, mask] },
        { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-cancel-wait', intentEpoch: 0, program: '# branch_b\ndef edit(images, context): pass', assets: [source, mask] },
        { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-cancel-wait', intentEpoch: 0, program: '# branch_c\ndef edit(images, context): pass', assets: [source, mask] },
      ],
    });
    await allCancelEnteredPromise;
    const cancelRes = await post2('cancel', { taskId: 'task-cancel-wait' });
    expect(cancelRes.status).toBe(200);
    // Cancel MUST NOT acknowledge until ALL 3 branches have stopped (zero active orphan branches)!
    expect(activeCancelBranches).toBe(0);
    expect(runnerCancel.cancel).toHaveBeenCalledWith('task-cancel-wait');
    const batchResp = await batchInFlight;
    expect(batchResp.status).toBe(409);
  });
});
