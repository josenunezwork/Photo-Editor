import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageWorkerService, type GeneralImageWorkerService, type Sam31WorkerRunner } from './service';
import { WorkerComputePool } from './computePool';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import { WorkingInputRegistry } from './workingInputRegistry';
import { createPlannerRoutingPolicy } from './policyIdentity';
import { encodeGeneralImagePixels, decodeGeneralImagePixels, createGeneralImagePreview } from '@/lib/automation/generalImage/pixels';
import { SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID, SAM31_VERSION } from '@/lib/segmentation/sam31Protocol';
import { GENERAL_IMAGE_CURRENT_REGION_INPUT_PURPOSE } from '@/lib/automation/generalImage/currentRegionInputTypes';
import { GENERAL_IMAGE_BATCH_REVIEW_SCHEMA } from '@/lib/automation/generalImage/multiPlanTypes';
import { GENERAL_IMAGE_REPAIR_INPUT_PURPOSE, GENERAL_IMAGE_REPAIR_INPUT_SCHEMA } from '@/lib/automation/generalImage/repairInputTypes';
import { GENERAL_IMAGE_LOCAL_REPAIR_INPUT_PURPOSE } from '@/lib/automation/generalImage/localRepairInputTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageExperimentBatchResult, type GeneralImageExperimentRequest, type GeneralImageModelRequest, type GeneralImageModelRoutingPolicy, type GeneralImageModelTurnResult } from '@/lib/automation/generalImage/types';
import type { GeneralImageWorkingAcceptedReview, GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';

import { decodeBatchSubjectExclusions } from '@/lib/automation/generalImage/multiPlanPolicy';
import { GENERAL_IMAGE_MAX_WIRE_BYTES, packGeneralImageExperimentBatchRequest } from '@/lib/automation/generalImage/protocol';

function makePixels(width: number, height: number, fill: readonly [number, number, number, number]) {
  const bytes = new Uint8Array(width * height * 4);
  for (let i = 0; i < bytes.length; i += 4) {
    bytes[i] = fill[0];
    bytes[i + 1] = fill[1];
    bytes[i + 2] = fill[2];
    bytes[i + 3] = fill[3];
  }
  return encodeGeneralImagePixels(width, height, bytes)!;
}

function makeLeftHalfMask(width: number, height: number) {
  const bytes = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const off = (y * width + x) * 4;
      bytes[off + 3] = x < width / 2 ? 255 : 0;
    }
  }
  return encodeGeneralImagePixels(width, height, bytes)!;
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

const noProtectedSubjects = (): Sam31WorkerRunner => ({
  status: async () => ({ version: SAM31_VERSION, state: 'ready', modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', capabilities: ['text', 'interactive'] }),
  segment: async req => ({
    version: SAM31_VERSION, requestId: req.requestId, sourceSha256: req.source.sha256,
    width: req.source.width, height: req.source.height, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256,
    backend: 'mps', mode: req.mode, masks: [], detectedCount: 0, hasMore: false, elapsedMs: { encode: 1, decode: 1 },
  }),
  close: async () => undefined,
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
let computePool: WorkerComputePool | undefined;

afterEach(async () => {
  await service?.close();
  service = null;
  computePool?.close();
  computePool = undefined;
});

describe('worker /v1/experiment-batch parallel execution and per-branch pixel lock', () => {
  it('streams a finished branch, admits its critic immediately, and confirms sibling process exit before acknowledging stop', async () => {
    const source = { id: 'source', name: 'Source', role: 'source' as const, ...makePixels(4, 4, [20, 40, 60, 255]) };
    const mask = { id: 'mask', name: 'Mask', role: 'mask' as const, ...makeLeftHalfMask(4, 4) };
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    const exited = once(child, 'exit');
    const signal = new AbortController();
    const turn = {
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-stream', intentEpoch: 0, role: 'planner' as const, routingPolicyId: ROUTING_POLICY.policyId,
      routing: { route: 'routine' as const, reason: 'routine' as const }, maxModelCostMicros: 100_000, planAllowed: true,
      goal: 'Make the locker glass look real.', assets: [source, mask].map(({ rgbaBase64: _, ...asset }) => asset),
      journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 10,
      remainingInspections: 0, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0,
      requirements: [{ id: 'req-1', text: 'Realistic glass.', status: 'open' as const }], step: 1,
    };
    const result = { kind: 'candidate' as const, pixels: makePixels(4, 4, [70, 80, 90, 255]), report: { summary: 'Finished.', measurements: {} } };
    const runner = {
      available: async () => true,
      experiment: vi.fn(async (req: GeneralImageExperimentRequest, branchSignal: AbortSignal) => {
        if (req.program.startsWith('# fast')) return result;
        branchSignal.addEventListener('abort', () => child.kill(), { once: true });
        await exited;
        return result;
      }),
      cancel: vi.fn(async () => undefined),
    };
    const backend = {
      status: async () => ({
        version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker-batch-test', runtime: 'ready' as const,
        provider: 'openai', model: 'gpt-5', providerReady: true, modelRouting: ROUTING_POLICY, imageService: null,
      }),
      propose: vi.fn(async (req: GeneralImageModelRequest): Promise<GeneralImageModelTurnResult> => ({
        proposal: req.role === 'planner' ? { kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] }
          : { kind: 'critique', verdict: 'accept', summary: 'Reviewed.', issues: [], metRequirementIds: ['req-1'] },
        receipt: { taskId: req.taskId, intentEpoch: req.intentEpoch, policyId: ROUTING_POLICY.policyId,
          route: req.routing.route, model: 'gpt-5', reservedMicros: 1000, usage: null },
      })),
      imageEdit: vi.fn(),
    };
    const originalFetch = globalThis.fetch;
    try {
      const port = await freePort();
      computePool = new WorkerComputePool({ slots: 2 });
      service = createGeneralImageWorkerService({ port, origin: ORIGIN, token: TOKEN, runner, backend, sam31: noProtectedSubjects(), computePool });
      await service.listen();
      vi.stubGlobal('fetch', (input: string, init?: RequestInit) => {
        const url = new URL(input);
        url.port = String(port);
        return originalFetch(url, { ...init, headers: { ...init?.headers, Origin: ORIGIN } });
      });
      const client = createGeneralImageWorkerClient(`http://127.0.0.1:48732/#${TOKEN}`);
      await client.propose(turn, signal.signal);
      const seen: number[] = [];
      let resolveFirst!: (stop: () => Promise<void>) => void;
      const first = new Promise<() => Promise<void>>(resolve => { resolveFirst = resolve; });
      const batch = client.experimentBatch!({
        version: GENERAL_IMAGE_PROTOCOL, taskId: turn.taskId, intentEpoch: 0,
        experiments: ['fast', 'slow'].map(name => ({
          version: GENERAL_IMAGE_PROTOCOL, taskId: turn.taskId, intentEpoch: 0,
          program: `# ${name}\ndef edit(images, context): pass`, assets: [source, mask],
        })),
      }, signal.signal, (index, outcome, _exclusions, stop) => {
        if (outcome.kind === 'candidate') seen.push(index);
        resolveFirst(stop);
      });
      void batch.catch(() => undefined);
      const stop = await Promise.race([first, batch.then(() => { throw new Error('The batch joined before the first event.'); })]);
      expect(child.signalCode).toBe(null);
      expect(runner.experiment).toHaveBeenCalledTimes(2);
      expect(computePool.status()).toMatchObject({ inUse: 1, queued: 0 });
      const previews = [
        await createGeneralImagePreview(source, 'source', 'source'),
        await createGeneralImagePreview(result.pixels, 'candidate-1', 'candidate'),
      ];
      await client.propose({ ...turn, role: 'critic', routing: { route: 'critic', reason: 'critic' },
        planAllowed: false, requirements: turn.requirements.map(({ id, text }) => ({ id, text })), previews }, signal.signal);
      expect(child.signalCode).toBe(null);
      const stale = await originalFetch(`http://127.0.0.1:${port}/v1/experiment-batch/stop`, {
        method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskId: turn.taskId, intentEpoch: 0, batchId: 'another-run' }),
      });
      expect(stale.status).toBe(409);
      expect(child.signalCode).toBe(null);
      let stopTimer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([stop(), new Promise<never>((_, reject) => {
          stopTimer = setTimeout(() => reject(new Error('The stopped batch did not confirm process exit.')), 3_000);
        })]);
      } finally { clearTimeout(stopTimer); }
      expect(child.signalCode).toBe('SIGTERM');
      expect(computePool.status()).toMatchObject({ inUse: 0, queued: 0 });
      expect((await batch).outcomes).toEqual([]);
      expect(seen).toEqual([0]);
      expect(backend.imageEdit).not.toHaveBeenCalled();
      expect(backend.propose).toHaveBeenCalledTimes(2);
      expect(runner.cancel).toHaveBeenCalledTimes(1);
    } finally {
      signal.abort();
      child.kill();
      await exited;
      vi.unstubAllGlobals();
    }
  });

  it('shares three sandbox slots with ordinary experiments and clamps every branch to the approved mask', async () => {
    const source = { id: 'source', name: 'Source', role: 'source' as const, ...makePixels(4, 4, [20, 40, 60, 255]) };
    const mask = { id: 'mask', name: 'Mask', role: 'mask' as const, ...makeLeftHalfMask(4, 4) };
    let active = 0;
    let peak = 0;
    let releaseRuns!: () => void;
    const holdRuns = new Promise<void>(resolve => { releaseRuns = resolve; });

    const runner = {
      available: vi.fn(async () => true),
      experiment: vi.fn(async (req: GeneralImageExperimentRequest) => {
        active += 1;
        peak = Math.max(peak, active);
        await holdRuns;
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
    computePool = new WorkerComputePool({ slots: 4 });
    service = createGeneralImageWorkerService({ port, origin: ORIGIN, token: TOKEN, runner, backend, sam31: noProtectedSubjects(), computePool });
    await service.listen();

    const post = (path: string, body: unknown) => fetch(`http://127.0.0.1:${port}/v1/${path}`, {
      method: 'POST',
      headers: { Origin: ORIGIN, Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    const turn = {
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
    };
    expect((await post('turn', turn)).status).toBe(200);
    const ordinaryTask = 'task-ordinary';
    expect((await post('turn', { ...turn, taskId: ordinaryTask })).status).toBe(200);

    const ordinary = post('experiment', {
      version: GENERAL_IMAGE_PROTOCOL, taskId: ordinaryTask, intentEpoch: 0,
      program: 'def edit(images, context): pass', assets: [source, mask],
    });
    let batch: Promise<Response> | undefined;
    try {
      await vi.waitFor(() => expect(active).toBe(1));
      batch = post('experiment-batch', {
        version: GENERAL_IMAGE_PROTOCOL,
        taskId: 'task-batch-1',
        intentEpoch: 0,
        experiments: [
          { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-batch-1', intentEpoch: 0, program: '# branch_a\ndef edit(images, context): pass', assets: [source, mask] },
          { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-batch-1', intentEpoch: 0, program: '# branch_b\ndef edit(images, context): pass', assets: [source, mask] },
          { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-batch-1', intentEpoch: 0, program: '# branch_c\ndef edit(images, context): pass', assets: [source, mask] },
        ],
      });
      await vi.waitFor(() => expect(active).toBe(3));
    } finally {
      releaseRuns();
      await Promise.allSettled([ordinary, batch]);
    }
    expect((await ordinary).status).toBe(200);
    const batchRes = await batch;
    expect(batchRes?.status).toBe(200);
    const batchResult = await batchRes!.json() as GeneralImageExperimentBatchResult;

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

  it.each([1, 3])('registers a working output for every branch with %i shared compute slots', async slots => {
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

    const resolvers: Array<() => void> = [];
    let active = 0;
    let peak = 0;
    const runner = {
      available: vi.fn(async () => true),
      experiment: vi.fn(async (req: GeneralImageExperimentRequest) => {
        peak = Math.max(peak, ++active);
        await new Promise<void>(resolve => {
          resolvers.push(resolve);
          if (resolvers.length === slots) for (const release of resolvers.splice(0)) release();
        });
        active -= 1;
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
    computePool = new WorkerComputePool({ slots });
    service = createGeneralImageWorkerService({ port, origin: ORIGIN, token: TOKEN, runner, backend, sam31: noProtectedSubjects(), computePool });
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
    expect(peak).toBe(slots);
    expect(computePool.status()).toMatchObject({ inUse: 0, queued: 0 });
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
    service = createGeneralImageWorkerService({ port: port1, origin: ORIGIN, token: TOKEN, runner: runnerFail, backend, sam31: noProtectedSubjects() });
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
    service = createGeneralImageWorkerService({ port: port2, origin: ORIGIN, token: TOKEN, runner: runnerCancel, backend, sam31: noProtectedSubjects() });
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

  it('refuses a valid CURRENT witness in a parallel batch before any branch executes', async () => {
    const source = { id: 'source', name: 'Source', role: 'source' as const, ...makePixels(4, 4, [20, 40, 60, 255]) };
    const mask = { id: 'mask', name: 'Mask', role: 'mask' as const, ...makeLeftHalfMask(4, 4) };
    const imageService = { provider: 'openai', model: 'gpt-image-1.5', maxCostMicrosPerCall: 50_000, executionRevision: 'openai-v1' };

    // Left-half edited CURRENT pixels: [80, 90, 100, 255] for x < 2, source [20, 40, 60, 255] for x >= 2.
    const currentBytes = new Uint8Array(4 * 4 * 4);
    for (let y = 0; y < 4; y += 1) {
      for (let x = 0; x < 4; x += 1) {
        const off = (y * 4 + x) * 4;
        const c = x < 2 ? [80, 90, 100, 255] : [20, 40, 60, 255];
        currentBytes.set(c, off);
      }
    }
    const currentPixels = encodeGeneralImagePixels(4, 4, currentBytes)!;

    // Top-left quadrant region mask (x < 2 && y < 2) segmented on CURRENT.
    const topLeftAlpha = new Uint8Array(4 * 4);
    for (let y = 0; y < 2; y += 1) {
      for (let x = 0; x < 2; x += 1) {
        topLeftAlpha[y * 4 + x] = 255;
      }
    }
    const sam31: Sam31WorkerRunner = {
      status: vi.fn(async () => ({
        version: SAM31_VERSION,
        state: 'ready' as const,
        modelId: SAM31_MODEL_ID,
        checkpointSha256: SAM31_CHECKPOINT_SHA256,
        backend: 'mps' as const,
        capabilities: ['text' as const, 'interactive' as const],
      })),
      segment: vi.fn(async req => {
        if (req.mode === 'text' && ['person', 'animal'].includes(req.text)) {
          return {
            version: SAM31_VERSION,
            requestId: req.requestId,
            sourceSha256: req.source.sha256,
            width: 4,
            height: 4,
            modelId: SAM31_MODEL_ID,
            checkpointSha256: SAM31_CHECKPOINT_SHA256,
            backend: 'mps' as const,
            mode: 'text' as const,
            masks: [],
            detectedCount: 0,
            hasMore: false,
            elapsedMs: { encode: 1, decode: 1 },
          };
        }
        return {
          version: SAM31_VERSION,
          requestId: req.requestId,
          sourceSha256: req.source.sha256,
          width: 4,
          height: 4,
          modelId: SAM31_MODEL_ID,
          checkpointSha256: SAM31_CHECKPOINT_SHA256,
          backend: 'mps' as const,
          mode: req.mode,
          masks: [{ alpha8Base64: Buffer.from(topLeftAlpha).toString('base64'), score: 0.95, scoreKind: 'predicted-iou' as const }],
          detectedCount: 1,
          hasMore: false,
          elapsedMs: { encode: 1, decode: 1 },
        };
      }),
      close: vi.fn(async () => undefined),
    };

    const runnerInputs: GeneralImageExperimentRequest[] = [];
    const runner = {
      available: vi.fn(async () => true),
      experiment: vi.fn(async (req: GeneralImageExperimentRequest) => {
        runnerInputs.push(req);
        if (req.program.includes('seed_current')) {
          return { kind: 'candidate' as const, pixels: currentPixels, report: { summary: 'Seeded CURRENT.', measurements: {} } };
        }
        // Malicious/broad branch tries to overwrite the ENTIRE 4x4 frame (including bottom-left y>=2 outside the CURRENT region!).
        return { kind: 'candidate' as const, pixels: makePixels(4, 4, [220, 10, 10, 255]), report: { summary: 'Broad write.', measurements: {} } };
      }),
      cancel: vi.fn(async () => undefined),
      drain: vi.fn(async () => undefined),
    };

    const backend = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'worker-batch-current',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'gpt-5',
        providerReady: true,
        modelRouting: ROUTING_POLICY,
        imageService,
      })),
      propose: vi.fn(async (req: GeneralImageModelRequest) => ({
        proposal: req.role === 'critic'
          ? { kind: 'critique' as const, verdict: 'accept' as const, summary: 'Accepted CURRENT.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [] }
          : { kind: 'finish' as const, outcome: 'partial' as const, summary: 'Planned.', unmet: [] },
        receipt: {
          taskId: req.taskId,
          intentEpoch: req.intentEpoch,
          policyId: ROUTING_POLICY.policyId,
          route: req.routing.route,
          model: 'gpt-5',
          reservedMicros: 1000,
          usage: { inputTokens: 100, outputTokens: 20, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 100 },
        },
      })),
      imageEdit: vi.fn(),
    };

    const port = await freePort();
    service = createGeneralImageWorkerService({ port, origin: ORIGIN, token: TOKEN, runner, backend, sam31 });
    await service.listen();
    const post = (path: string, body: unknown) => fetch(`http://127.0.0.1:${port}/v1/${path}`, {
      method: 'POST',
      headers: { Origin: ORIGIN, Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    const plannerReq: GeneralImageModelRequest = {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-batch-current',
      intentEpoch: 0,
      role: 'planner',
      routingPolicyId: ROUTING_POLICY.policyId,
      routing: { route: 'routine', reason: 'routine' },
      maxModelCostMicros: 100_000,
      planAllowed: true,
      goal: 'Refine top-left on CURRENT.',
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
      requirements: [{ id: 'req-1', text: 'Refine top-left.', status: 'open' }],
      step: 1,
    };
    expect((await post('turn', plannerReq)).status).toBe(200);

    // 1. Produce an output via /v1/experiment and accept it as CURRENT.
    const seedExpRes = await post('experiment', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-batch-current',
      intentEpoch: 0,
      program: '# seed_current\ndef edit(images, context): pass',
      assets: [source, mask],
    });
    expect(seedExpRes.status).toBe(200);
    const seedOut = await seedExpRes.json() as { workingOutput: GeneralImageWorkingOutputProof };
    expect(seedOut.workingOutput).toBeDefined();

    const criticRes = await post('turn', {
      ...plannerReq,
      role: 'critic',
      routing: { route: 'critic', reason: 'critic' },
      planAllowed: false,
      previews: [
        await createGeneralImagePreview(source, 'source', 'source'),
        await createGeneralImagePreview(currentPixels, 'candidate-1', 'candidate'),
      ],
      requirements: [{ id: 'req-1', text: 'Refine top-left.' }],
      workingReview: { outputId: seedOut.workingOutput.outputId, scopeDigest: seedOut.workingOutput.scopeDigest, candidate: currentPixels },
    });
    expect(criticRes.status).toBe(200);
    const criticBody = await criticRes.json() as { workingAcceptedReview: GeneralImageWorkingAcceptedReview };
    expect(criticBody.workingAcceptedReview).toBeDefined();

    const currentRegionInput = {
      purpose: GENERAL_IMAGE_CURRENT_REGION_INPUT_PURPOSE,
      outputId: seedOut.workingOutput.outputId,
      acceptedReviewId: criticBody.workingAcceptedReview.acceptedReviewId,
      selectionRevision: 1,
      scopeDigest: seedOut.workingOutput.scopeDigest,
      pixels: currentPixels,
    };

    // 2. Segment top-left region on CURRENT.
    const regRes = await post('region', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-batch-current',
      intentEpoch: 0,
      assets: [source, mask],
      currentRegionInput,
      operation: {
        kind: 'segment',
        sourceAssetId: 'CURRENT',
        modelId: SAM31_MODEL_ID,
        prompt: { kind: 'geometric', foreground: [[0.1, 0.1]], background: [], box: null },
      },
    });
    expect(regRes.status).toBe(200);
    const regBody = await regRes.json() as { regions: Array<{ id: string }> };
    const currentTargetRegionId = regBody.regions[0]!.id;

    const ordinary = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-batch-current', intentEpoch: 0, program: 'ordinary', assets: [source, mask] };
    for (const continuation of [
      { ...ordinary, targetRegionId: currentTargetRegionId, currentRegionInput },
      { ...ordinary, targetRegionId: currentTargetRegionId },
    ]) {
      const batchRes = await post('experiment-batch', {
        version: GENERAL_IMAGE_PROTOCOL,
        taskId: ordinary.taskId,
        intentEpoch: 0,
        experiments: [ordinary, continuation],
      });
      if ('currentRegionInput' in continuation) {
        expect(batchRes.status).toBe(409);
      } else {
        expect(batchRes.status).toBe(200);
        const result = await batchRes.json() as GeneralImageExperimentBatchResult;
        expect(result.outcomes.map(outcome => outcome.kind)).toEqual(['candidate', 'refused']);
      }
    }
    expect(runnerInputs.map(input => input.program)).toEqual(['# seed_current\ndef edit(images, context): pass', 'ordinary']);
  });

  it.each(['task-mask', 'target-region'] as const)('protects people and animals and refuses unbounded runs (%s)', async area => {
    const source = { id: 'source', name: 'Source', role: 'source' as const, ...makePixels(8, 8, [20, 40, 60, 255]) };
    const originalMask = decodeGeneralImagePixels(makeLeftHalfMask(8, 8)!)!;
    originalMask[(4 * 8) * 4 + 3] = 63;
    const mask = { id: 'mask', name: 'Mask', role: 'mask' as const, ...encodeGeneralImagePixels(8, 8, originalMask)! };
    const targetAlpha = new Uint8Array(8 * 8).map((_, index) => index % 8 < 4 ? 255 : 0);
    const adjacentAlpha = targetAlpha.map(alpha => 255 - alpha);
    const personAlpha = new Uint8Array(8 * 8);
    const animalAlpha = new Uint8Array(8 * 8);
    personAlpha[0] = 255;
    animalAlpha[7 * 8] = 255;

    const sam31: Sam31WorkerRunner = {
      status: vi.fn(async () => ({
        version: SAM31_VERSION,
        state: 'ready' as const,
        modelId: SAM31_MODEL_ID,
        checkpointSha256: SAM31_CHECKPOINT_SHA256,
        backend: 'mps' as const,
        capabilities: ['text' as const, 'interactive' as const],
      })),
      segment: vi.fn(async req => ({
        version: SAM31_VERSION,
        requestId: req.requestId,
        sourceSha256: req.source.sha256,
        width: 8,
        height: 8,
        modelId: SAM31_MODEL_ID,
        checkpointSha256: SAM31_CHECKPOINT_SHA256,
        backend: 'mps' as const,
        mode: req.mode,
        masks: req.mode === 'text' && ['person', 'animal', 'backdrop', 'adjacent'].includes(req.text)
          ? [{ alpha8Base64: Buffer.from(req.text === 'person' ? personAlpha : req.text === 'animal' ? animalAlpha : req.text === 'adjacent' ? adjacentAlpha : targetAlpha).toString('base64'), score: 0.96, scoreKind: 'detector-confidence' as const }]
          : [],
        detectedCount: req.mode === 'text' && ['person', 'animal', 'backdrop', 'adjacent'].includes(req.text) ? 1 : 0,
        hasMore: false,
        elapsedMs: { encode: 1, decode: 1 },
      })),
      close: vi.fn(async () => undefined),
    };

    const runner = {
      available: vi.fn(async () => true),
      experiment: vi.fn(async (_request: GeneralImageExperimentRequest) => ({
        kind: 'candidate' as const,
        pixels: makePixels(8, 8, [220, 30, 30, 255]),
        report: { summary: 'Painted whole frame.', measurements: {} },
      })),
      cancel: vi.fn(async () => undefined),
      drain: vi.fn(async () => undefined),
    };
    const backend = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'worker-batch-people',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'gpt-5',
        providerReady: true,
        modelRouting: ROUTING_POLICY,
        imageService: null,
      })),
      propose: vi.fn(async (req: GeneralImageModelRequest) => ({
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
    service = createGeneralImageWorkerService({ port, origin: ORIGIN, token: TOKEN, runner, backend, sam31 });
    await service.listen();
    const post = (path: string, body: unknown) => fetch(`http://127.0.0.1:${port}/v1/${path}`, {
      method: 'POST',
      headers: { Origin: ORIGIN, Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    const seedTurn = (taskId: string) => post('turn', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId,
      intentEpoch: 0,
      role: 'planner',
      routingPolicyId: ROUTING_POLICY.policyId,
      routing: { route: 'routine', reason: 'routine' },
      maxModelCostMicros: 100_000,
      planAllowed: true,
      goal: 'Edit background area.',
      assets: (area === 'task-mask' ? [source, mask] : [source]).map(({ id, name, role, width, height }) => ({ id, name, role, width, height })),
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
      requirements: [{ id: 'req-1', text: 'Edit background.', status: 'open' }],
      step: 1,
    });
    expect((await seedTurn('task-batch-people')).status).toBe(200);

    const batchRequest = (taskId: string, assets: readonly GeneralImageExperimentRequest['assets'][number][], targetRegionId?: string, auxiliaryRegionId?: string) => ({
      version: GENERAL_IMAGE_PROTOCOL,
      taskId,
      intentEpoch: 0,
      experiments: ['first', 'second'].map(program => ({
        version: GENERAL_IMAGE_PROTOCOL,
        taskId,
        intentEpoch: 0,
        program,
        assets,
        ...(targetRegionId === undefined ? {} : { targetRegionId }),
        ...(auxiliaryRegionId === undefined ? {} : { maskRegionIds: [auxiliaryRegionId] }),
      })),
    });
    const task = 'task-batch-people';
    expect((await post('experiment-batch', batchRequest(task, [source]))).status).toBe(409);
    expect(runner.experiment).not.toHaveBeenCalled();

    let targetRegionId: string | undefined;
    let auxiliaryRegionId: string | undefined;
    if (area === 'target-region') {
      const segment = async (text: string) => {
        const region = await post('region', {
          version: GENERAL_IMAGE_PROTOCOL, taskId: task, intentEpoch: 0, assets: [source],
          operation: { kind: 'segment', sourceAssetId: 'source', modelId: SAM31_MODEL_ID, prompt: { kind: 'text', text, exemplarBox: null } },
        });
        expect(region.status).toBe(200);
        const id = (await region.json() as { regions: Array<{ id: string }> }).regions[0]?.id;
        if (!id) throw new Error('Expected a registered region.');
        return id;
      };
      targetRegionId = await segment('backdrop');
      auxiliaryRegionId = await segment('adjacent');
      expect((await post('experiment-batch', batchRequest(task, [source], undefined, auxiliaryRegionId))).status).toBe(409);
      expect(runner.experiment).not.toHaveBeenCalled();
    } else {
      // An engine-size footprint cannot acquire whole-photo scope by subtracting a subject first.
      const wholeMask = { ...mask, ...makePixels(8, 8, [255, 255, 255, 255]) };
      expect((await seedTurn('task-whole-mask')).status).toBe(200);
      const whole = await post('experiment-batch', batchRequest('task-whole-mask', [source, wholeMask]));
      expect(whole.status).toBe(200);
      expect((await whole.json() as GeneralImageExperimentBatchResult).outcomes.map(outcome => outcome.kind)).toEqual(['refused', 'refused']);
      expect(runner.experiment).not.toHaveBeenCalled();
    }
    const request = batchRequest(task, area === 'task-mask' ? [source, mask] : [source], targetRegionId, auxiliaryRegionId);
    const batchRes = await post('experiment-batch', packGeneralImageExperimentBatchRequest(request));
    expect(batchRes.status).toBe(200);
    const batchOut = await batchRes.json() as GeneralImageExperimentBatchResult;
    const exclusionMap = decodeBatchSubjectExclusions(batchOut.subjectExclusions!, 64)!;
    expect(exclusionMap[0]! & 1).toBe(1);
    expect(exclusionMap[7]! & 1).toBe(1);
    expect(batchOut.outcomes.map(outcome => outcome.kind)).toEqual(['candidate', 'candidate']);
    if (auxiliaryRegionId) {
      expect(runner.experiment.mock.calls.map(([branch]) => branch.assets.find(asset => asset.id === auxiliaryRegionId)?.role))
        .toEqual(['reference', 'reference']);
    }
    for (const outcome of batchOut.outcomes) {
      if (outcome.kind !== 'candidate') throw new Error('Expected candidate.');
      const bytes = decodeGeneralImagePixels(outcome.pixels)!;
      const pixel = (x: number, y: number) => [...bytes.slice((y * 8 + x) * 4, (y * 8 + x) * 4 + 4)];
      expect(pixel(0, 0)).toEqual([20, 40, 60, 255]);
      expect(pixel(0, 7)).toEqual([20, 40, 60, 255]);
      expect(pixel(7, 7)).toEqual([20, 40, 60, 255]);
      expect(pixel(0, 4)).toEqual([220, 30, 30, 255]);
    }

    if (area === 'target-region') return;

    await service.close();
    service = null;

    // Without SAM available, an engine-origin mask without targetRegionId MUST fail closed with 422 people-check-failed!
    const runnerNoSam = { ...runner, experiment: vi.fn(runner.experiment) };
    const port2 = await freePort();
    service = createGeneralImageWorkerService({ port: port2, origin: ORIGIN, token: TOKEN, runner: runnerNoSam, backend });
    await service.listen();
    const post2 = (path: string, body: unknown) => fetch(`http://127.0.0.1:${port2}/v1/${path}`, {
      method: 'POST',
      headers: { Origin: ORIGIN, Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    expect((await post2('turn', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-batch-nosam',
      intentEpoch: 0,
      role: 'planner',
      routingPolicyId: ROUTING_POLICY.policyId,
      routing: { route: 'routine', reason: 'routine' },
      maxModelCostMicros: 100_000,
      planAllowed: true,
      goal: 'Edit background area.',
      assets: [
        { id: 'source', name: 'Source', role: 'source', width: 8, height: 8 },
        { id: 'mask', name: 'Mask', role: 'mask', width: 8, height: 8 },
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
      requirements: [{ id: 'req-1', text: 'Edit background.', status: 'open' }],
      step: 1,
    })).status).toBe(200);
    const failClosedRes = await post2('experiment-batch', batchRequest('task-batch-nosam', [source, mask]));
    expect(failClosedRes.status).toBe(422);
    expect(await failClosedRes.json()).toMatchObject({ code: 'people-check-failed' });
    expect(runnerNoSam.experiment).not.toHaveBeenCalled();
  });

  it.each([4, 2048])('reviews %i px branch results using digest-only accepted and repair receipts', async side => {
    const source = { id: 'source', name: 'Source', role: 'source' as const, ...makePixels(side, side, [20, 40, 60, 255]) };
    const mask = { id: 'mask', name: 'Mask', role: 'mask' as const, ...makeLeftHalfMask(side, side) };
    const imageService = { provider: 'openai', model: 'gpt-image-1.5', maxCostMicrosPerCall: 50_000, executionRevision: 'openai-v1' };
    const seenBackendRequests: GeneralImageModelRequest[] = [];
    let omitRequirement = false;

    const runner = {
      available: vi.fn(async () => true),
      experiment: vi.fn(async (req: GeneralImageExperimentRequest) => ({
        kind: 'candidate' as const,
        pixels: req.program.includes('branch_a')
          ? makePixels(side, side, [180, 40, 40, 255])
          : makePixels(side, side, [40, 180, 40, 255]),
        report: { summary: 'Ran branch.', measurements: {} },
      })),
      cancel: vi.fn(async () => undefined),
      drain: vi.fn(async () => undefined),
    };
    const backend = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'worker-batch-receipts',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'gpt-5',
        providerReady: true,
        modelRouting: ROUTING_POLICY,
        imageService,
      })),
      propose: vi.fn(async (req: GeneralImageModelRequest) => {
        seenBackendRequests.push(req);
        if (req.role === 'planner') {
          return {
            proposal: { kind: 'finish' as const, outcome: 'partial' as const, summary: 'Seeded.', unmet: [] },
            receipt: {
              taskId: req.taskId,
              intentEpoch: req.intentEpoch,
              policyId: ROUTING_POLICY.policyId,
              route: 'routine' as const,
              model: 'gpt-5',
              reservedMicros: 1000,
              usage: { inputTokens: 100, outputTokens: 20, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 100 },
            },
          };
        }
        return {
          proposal: {
            kind: 'batch-critique' as const,
            ranking: ['A', 'B'] as const,
            winnerLabel: 'A' as const,
            summary: 'A satisfies req-1; B needs repair on both requirements.',
            candidates: [
              { label: 'A' as const, verdict: 'accept' as const, summary: 'A met req-1.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: omitRequirement ? [] : ['req-2'], findings: [] },
              { label: 'B' as const, verdict: 'revise' as const, summary: 'B needs seam repair.', issues: ['Visible seam'], metRequirementIds: [], unmetRequirementIds: ['req-1', 'req-2'], findings: [] },
            ],
          },
          receipt: {
            taskId: req.taskId,
            intentEpoch: req.intentEpoch,
            policyId: ROUTING_POLICY.policyId,
            route: req.routing.route,
            model: 'gpt-5',
            reservedMicros: 1000,
            usage: { inputTokens: 100, outputTokens: 20, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 100 },
          },
        };
      }),
      imageEdit: vi.fn(),
    };

    const port = await freePort();
    service = createGeneralImageWorkerService({ port, origin: ORIGIN, token: TOKEN, runner, backend, sam31: noProtectedSubjects() });
    await service.listen();
    const post = (path: string, body: unknown) => fetch(`http://127.0.0.1:${port}/v1/${path}`, {
      method: 'POST',
      headers: { Origin: ORIGIN, Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    const requirements = [
      { id: 'req-1', text: 'Realistic glass.', status: 'open' as const },
      { id: 'req-2', text: 'Clean border seam.', status: 'open' as const },
    ];
    expect((await post('turn', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-batch-receipts',
      intentEpoch: 0,
      role: 'planner',
      routingPolicyId: ROUTING_POLICY.policyId,
      routing: { route: 'routine', reason: 'routine' },
      maxModelCostMicros: 100_000,
      planAllowed: true,
      goal: 'Make glass look real.',
      assets: [
        { id: 'source', name: 'Source', role: 'source', width: side, height: side },
        { id: 'mask', name: 'Mask', role: 'mask', width: side, height: side },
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
      requirements,
      step: 1,
    })).status).toBe(200);

    const batchRequest = {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-batch-receipts',
      intentEpoch: 0,
      experiments: [
        { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-batch-receipts', intentEpoch: 0, program: '# branch_a\ndef edit(images, context): pass', assets: [source, mask] },
        { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-batch-receipts', intentEpoch: 0, program: '# branch_b\ndef edit(images, context): pass', assets: [source, mask] },
      ],
    } as const;
    const packed = packGeneralImageExperimentBatchRequest(batchRequest);
    expect(Buffer.byteLength(JSON.stringify(packed))).toBeLessThan(GENERAL_IMAGE_MAX_WIRE_BYTES);
    if (side === 2048) expect(Buffer.byteLength(JSON.stringify(batchRequest))).toBeGreaterThan(GENERAL_IMAGE_MAX_WIRE_BYTES);
    const batchRes = await post('experiment-batch', packed);
    expect(batchRes.status).toBe(200);
    const batchResult = await batchRes.json() as GeneralImageExperimentBatchResult;
    const outA = batchResult.outcomes[0]!;
    const outB = batchResult.outcomes[1]!;
    expect(outA.kind).toBe('candidate');
    expect(outB.kind).toBe('candidate');
    if (outA.kind !== 'candidate' || outB.kind !== 'candidate') return;
    const proofA = outA.workingOutput!;
    const proofB = outB.workingOutput!;
    expect(proofA).toBeDefined();
    expect(proofB).toBeDefined();

    const [sourcePreview, previewA, previewB] = await Promise.all([
      createGeneralImagePreview(source, 'source', 'source'),
      createGeneralImagePreview(outA.pixels, 'candidate-1', 'candidate'),
      createGeneralImagePreview(outB.pixels, 'candidate-2', 'candidate'),
    ]);

    const reviewRequest = {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-batch-receipts',
      intentEpoch: 0,
      role: 'critic',
      routingPolicyId: ROUTING_POLICY.policyId,
      routing: { route: 'critic', reason: 'critic' },
      maxModelCostMicros: 100_000,
      planAllowed: false,
      goal: 'Make glass look real.',
      assets: [
        { id: 'source', name: 'Source', role: 'source', width: side, height: side },
        { id: 'mask', name: 'Mask', role: 'mask', width: side, height: side },
      ],
      journal: [],
      previews: [sourcePreview, previewA, previewB],
      feedback: 'Compare A and B.',
      previousProgram: null,
      shareEvidence: true,
      remainingExperiments: 8,
      remainingInspections: 0,
      observations: [],
      userDirections: [],
      imageServicesAllowed: false,
      imageService,
      maxImageCostMicros: 100_000,
      requirements: requirements.map(({ id, text }) => ({ id, text })),
      step: 1,
      browserMeasurement: null,
      batchReview: {
        version: GENERAL_IMAGE_BATCH_REVIEW_SCHEMA,
        candidates: [
          { label: 'A', candidateId: 'candidate-1', strategy: 'glass-recess', base: 'source', helpers: ['glass_recess'], changedPixels: 8, meanAbsoluteDelta: 20, maxOutsideMaskDelta: 0, gateSummary: 'PASS' },
          { label: 'B', candidateId: 'candidate-2', strategy: 'harmonize', base: 'source', helpers: ['harmonize_subject_to_scene'], changedPixels: 8, meanAbsoluteDelta: 20, maxOutsideMaskDelta: 0, gateSummary: 'PASS' },
        ],
        maxCropCandidates: 2,
      },
      batchWorkingReviews: [
        { label: 'A', candidateId: 'candidate-1', outputId: proofA.outputId, scopeDigest: proofA.scopeDigest, candidatePixelDigest: proofA.candidatePixelDigest },
        { label: 'B', candidateId: 'candidate-2', outputId: proofB.outputId, scopeDigest: proofB.scopeDigest, candidatePixelDigest: proofB.candidatePixelDigest },
      ],
      repairReviewVersion: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA,
    };
    expect(Buffer.byteLength(JSON.stringify(reviewRequest))).toBeLessThan(128 * 1024);
    expect(JSON.stringify(reviewRequest.batchWorkingReviews)).not.toContain('rgbaBase64');
    if (side === 4) {
      const forged = { ...reviewRequest, batchWorkingReviews: [{ ...reviewRequest.batchWorkingReviews[0], candidatePixelDigest: proofB.candidatePixelDigest }] };
      expect((await post('turn', forged)).status).toBe(409);
      expect(seenBackendRequests.filter(request => request.role === 'critic')).toHaveLength(0);
      omitRequirement = true;
      const incomplete = await post('turn', reviewRequest);
      expect(incomplete.status).toBe(422);
      expect(await incomplete.json()).toMatchObject({ reason: 'invalid-proposal', receipt: { reservedMicros: 1000 } });
      omitRequirement = false;
    }
    const criticRes = await post('turn', reviewRequest);
    expect(criticRes.status).toBe(200);
    const criticTurn = await criticRes.json() as GeneralImageModelTurnResult;
    // Provider request MUST strip batchWorkingReviews (no full candidate pixels leaked to provider metadata).
    const backendCriticReq = seenBackendRequests.find(r => r.role === 'critic');
    expect(backendCriticReq).toBeDefined();
    expect((backendCriticReq as unknown as Record<string, unknown>).batchWorkingReviews).toBeUndefined();

    // Worker MUST mint bound accepted receipt for A and bound repair receipt for B!
    expect(criticTurn.batchWorkingAcceptedReviews).toHaveLength(1);
    const acceptedA = criticTurn.batchWorkingAcceptedReviews![0]!;
    expect(acceptedA.outputId).toBe(proofA.outputId);
    expect(acceptedA.metRequirementIds).toEqual(['req-1']);
    expect(acceptedA.unmetRequirementIds).toEqual(['req-2']);

    expect(criticTurn.batchWorkingRepairReviews).toHaveLength(1);
    const repairB = criticTurn.batchWorkingRepairReviews![0]!;
    expect(repairB.outputId).toBe(proofB.outputId);
    expect(repairB.summary).toBe('B needs seam repair.');
    expect(repairB.issues).toEqual(['Visible seam']);

    if (side === 2048) return;

    // Accepted winner A can activate for a later CURRENT action.
    const activateCurrent = await post('working-input/activate', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-batch-receipts',
      intentEpoch: 0,
      width: side,
      height: side,
      sourceSha256: proofA.sourceSha256,
      protectionMaskSha256: proofA.protectionMaskSha256,
      serviceContextDigest: proofA.serviceContextDigest,
      goal: 'Make glass look real.',
      userDirections: [],
      requirements: requirements.map(({ id, text }) => ({ id, text })),
      outputId: proofA.outputId,
      acceptedReviewId: acceptedA.acceptedReviewId,
      selectionRevision: 1,
      scopeDigest: proofA.scopeDigest,
    });
    expect(activateCurrent.status).toBe(200);

    // Revised candidate B can activate as REPAIR and local-repair input!
    const activateRepair = await post('repair-input/activate', {
      version: GENERAL_IMAGE_PROTOCOL,
      purpose: GENERAL_IMAGE_REPAIR_INPUT_PURPOSE,
      taskId: 'task-batch-receipts',
      intentEpoch: 0,
      width: side,
      height: side,
      sourceSha256: proofB.sourceSha256,
      protectionMaskSha256: proofB.protectionMaskSha256,
      serviceContextDigest: proofB.serviceContextDigest,
      goal: 'Make glass look real.',
      userDirections: [],
      requirements: requirements.map(({ id, text }) => ({ id, text })),
      outputId: proofB.outputId,
      reviseReviewId: repairB.reviseReviewId,
      reviewSequence: repairB.reviewSequence,
      selectionRevision: 1,
      scopeDigest: proofB.scopeDigest,
      effectiveMaskSha256: proofB.effectiveMaskSha256,
    });
    expect(activateRepair.status).toBe(200);

    const activateLocalRepair = await post('repair-input/local-activate', {
      version: GENERAL_IMAGE_PROTOCOL,
      purpose: GENERAL_IMAGE_LOCAL_REPAIR_INPUT_PURPOSE,
      taskId: 'task-batch-receipts',
      intentEpoch: 0,
      width: side,
      height: side,
      sourceSha256: proofB.sourceSha256,
      protectionMaskSha256: proofB.protectionMaskSha256,
      serviceContextDigest: proofB.serviceContextDigest,
      goal: 'Make glass look real.',
      userDirections: [],
      requirements: requirements.map(({ id, text }) => ({ id, text })),
      outputId: proofB.outputId,
      reviseReviewId: repairB.reviseReviewId,
      reviewSequence: repairB.reviewSequence,
      selectionRevision: 2,
      scopeDigest: proofB.scopeDigest,
      effectiveMaskSha256: proofB.effectiveMaskSha256,
    });
    expect(activateLocalRepair.status).toBe(200);
  });

  it('always releases donor reference tokens when /v1/experiment fails and preserves generative donor lineage', async () => {
    const source = { id: 'source', name: 'Source', role: 'source' as const, ...makePixels(4, 4, [20, 40, 60, 255]) };
    const mask = { id: 'mask', name: 'Mask', role: 'mask' as const, ...makeLeftHalfMask(4, 4) };
    const imageService = { provider: 'openai', model: 'gpt-image-1.5', maxCostMicrosPerCall: 50_000, executionRevision: 'openai-v1' };
    const makeMasked = (inside: readonly [number, number, number, number]) => {
      const bytes = new Uint8Array(4 * 4 * 4);
      for (let y = 0; y < 4; y += 1) {
        for (let x = 0; x < 4; x += 1) {
          const off = (y * 4 + x) * 4;
          const c = x < 2 ? inside : [20, 40, 60, 255];
          bytes[off] = c[0]!;
          bytes[off + 1] = c[1]!;
          bytes[off + 2] = c[2]!;
          bytes[off + 3] = c[3]!;
        }
      }
      return encodeGeneralImagePixels(4, 4, bytes)!;
    };
    const pyPixels = makeMasked([180, 40, 40, 255]);
    const paidPixels = makeMasked([40, 180, 40, 255]);
    const mergedPixels = makeMasked([120, 120, 40, 255]);
    let shouldThrow = false;

    const runner = {
      available: vi.fn(async () => true),
      experiment: vi.fn(async (req: GeneralImageExperimentRequest) => {
        if (shouldThrow) throw new Error('sandbox-boom');
        return {
          kind: 'candidate' as const,
          pixels: req.program.includes('merge') ? mergedPixels : pyPixels,
          report: { summary: 'Ran.', measurements: {} },
        };
      }),
      cancel: vi.fn(async () => undefined),
      drain: vi.fn(async () => undefined),
    };
    const backend = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'worker-donor-cleanup',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'gpt-5',
        providerReady: true,
        modelRouting: ROUTING_POLICY,
        imageService,
      })),
      propose: vi.fn(async (req: GeneralImageModelRequest) => ({
        proposal: req.role === 'planner'
          ? { kind: 'finish' as const, outcome: 'partial' as const, summary: 'Seeded.', unmet: [] }
          : {
              kind: 'batch-critique' as const,
              ranking: ['A', 'B'] as const,
              winnerLabel: 'A' as const,
              summary: 'Reviewed.',
              candidates: [
                { label: 'A' as const, verdict: 'accept' as const, summary: 'Good.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [], findings: [] },
                { label: 'B' as const, verdict: 'revise' as const, summary: 'Rough.', issues: ['Rough'], metRequirementIds: [], unmetRequirementIds: ['req-1'], findings: [] },
              ],
            },
        receipt: {
          taskId: req.taskId,
          intentEpoch: req.intentEpoch,
          policyId: ROUTING_POLICY.policyId,
          route: req.routing.route,
          model: 'gpt-5',
          reservedMicros: 1000,
          usage: { inputTokens: 100, outputTokens: 20, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 100 },
        },
      })),
      imageEdit: vi.fn(async () => ({
        pixels: paidPixels,
        summary: 'Paid edit.',
        measurements: {},
        chargedMicros: 50_000,
        costStatus: 'upper-bound' as const,
      })),
    };

    const port = await freePort();
    service = createGeneralImageWorkerService({ port, origin: ORIGIN, token: TOKEN, runner, backend });
    await service.listen();
    const post = (path: string, body: unknown) => fetch(`http://127.0.0.1:${port}/v1/${path}`, {
      method: 'POST',
      headers: { Origin: ORIGIN, Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    // Seed task with planner turn.
    expect((await post('turn', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-donor-leak',
      intentEpoch: 0,
      role: 'planner',
      routingPolicyId: ROUTING_POLICY.policyId,
      routing: { route: 'routine', reason: 'routine' },
      maxModelCostMicros: 100_000,
      planAllowed: true,
      goal: 'Merge Python and paid candidates.',
      assets: [
        { id: 'source', name: 'Source', role: 'source', width: 4, height: 4 },
        { id: 'mask', name: 'Mask', role: 'mask', width: 4, height: 4 },
      ],
      journal: [],
      previews: [],
      feedback: '',
      previousProgram: null,
      shareEvidence: true,
      remainingExperiments: 16,
      remainingInspections: 4,
      observations: [],
      userDirections: [],
      imageServicesAllowed: true,
      imageService,
      maxImageCostMicros: 100_000,
      requirements: [{ id: 'req-1', text: 'Realistic composite.', status: 'open' }],
      step: 1,
    })).status).toBe(200);

    // Register 1 Python primary + 1 paid donor.
    const pyRes = await post('experiment', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-donor-leak',
      intentEpoch: 0,
      program: '# primary\ndef edit(images, context): pass',
      assets: [source, mask],
    });
    expect(pyRes.status).toBe(200);
    const pyOut = await pyRes.json() as { kind: 'candidate'; pixels: typeof pyPixels; workingOutput: GeneralImageWorkingOutputProof };
    expect(pyOut.workingOutput?.kind).toBe('python');

    const paidRes = await post('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-donor-leak',
      intentEpoch: 0,
      prompt: 'LOCAL EDIT: Ground composite.',
      source,
      mask,
      maskOrigin: 'person',
      maxCostMicros: 50_000,
      imageService,
      editScope: { kind: 'region' },
    });
    expect(paidRes.status).toBe(200);
    const paidOut = await paidRes.json() as { pixels: typeof paidPixels; workingOutput: GeneralImageWorkingOutputProof };
    expect(paidOut.workingOutput?.kind).toBe('image-service');

    // Now fail 14 merge experiments that attach BOTH previous-candidate and donor-candidate.
    // If donor tokens leaked on throw, #pythonReferences would fill (cap 16) and the subsequent merge would lose its workingOutput!
    const primaryAsset = { id: 'previous-candidate', name: 'Previous candidate', role: 'reference' as const, ...pyOut.pixels };
    const donorAsset = { id: 'donor-candidate', name: 'Donor candidate', role: 'reference' as const, ...paidOut.pixels };
    shouldThrow = true;
    for (let i = 0; i < 14; i += 1) {
      const failed = await post('experiment', {
        version: GENERAL_IMAGE_PROTOCOL,
        taskId: 'task-donor-leak',
        intentEpoch: 0,
        program: '# merge_fail\ndef edit(images, context): pass',
        assets: [source, mask, primaryAsset, donorAsset],
        });
      expect(failed.status).toBe(502);
    }

    // 15th experiment succeeds: MUST still validate both references and register workingOutput!
    shouldThrow = false;
    const mergeRes = await post('experiment', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-donor-leak',
      intentEpoch: 0,
      program: '# merge_ok\ndef edit(images, context): pass',
      assets: [source, mask, primaryAsset, donorAsset],
    });
    expect(mergeRes.status).toBe(200);
    const mergeOut = await mergeRes.json() as { kind: 'candidate'; pixels: typeof mergedPixels; workingOutput?: GeneralImageWorkingOutputProof };
    expect(mergeOut.workingOutput).toBeDefined();

    // Verify generative donor lineage is enforced: batch review on route 'critic' (non-expert) MUST be refused (409),
    // while 'expert-critic' with reason 'generative-review' MUST succeed (200)!
    const [srcPrev, mergePrev, pyPrev] = await Promise.all([
      createGeneralImagePreview(source, 'source', 'source'),
      createGeneralImagePreview(mergeOut.pixels, 'candidate-merge', 'candidate'),
      createGeneralImagePreview(pyOut.pixels, 'candidate-py', 'candidate'),
    ]);
    const makeReviewBody = (route: 'critic' | 'expert-critic') => ({
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-donor-leak',
      intentEpoch: 0,
      role: 'critic',
      routingPolicyId: ROUTING_POLICY.policyId,
      routing: route === 'expert-critic' ? { route, reason: 'generative-review' } : { route, reason: 'critic' },
      maxModelCostMicros: 100_000,
      planAllowed: false,
      goal: 'Merge Python and paid candidates.',
      assets: [
        { id: 'source', name: 'Source', role: 'source', width: 4, height: 4 },
        { id: 'mask', name: 'Mask', role: 'mask', width: 4, height: 4 },
      ],
      journal: [],
      previews: [srcPrev, mergePrev, pyPrev],
      feedback: 'Compare.',
      previousProgram: null,
      shareEvidence: true,
      remainingExperiments: 0,
      remainingInspections: 0,
      observations: [],
      userDirections: [],
      imageServicesAllowed: false,
      imageService,
      maxImageCostMicros: 100_000,
      requirements: [{ id: 'req-1', text: 'Realistic composite.' }],
      step: 1,
      browserMeasurement: null,
      batchReview: {
        version: GENERAL_IMAGE_BATCH_REVIEW_SCHEMA,
        candidates: [
          { label: 'A', candidateId: 'candidate-merge', strategy: 'merge', base: 'source', helpers: ['merge_candidate_regions'], changedPixels: 8, meanAbsoluteDelta: 20, maxOutsideMaskDelta: 0, gateSummary: 'PASS' },
          { label: 'B', candidateId: 'candidate-py', strategy: 'py', base: 'source', helpers: [], changedPixels: 8, meanAbsoluteDelta: 20, maxOutsideMaskDelta: 0, gateSummary: 'PASS' },
        ],
        maxCropCandidates: 2,
      },
      batchWorkingReviews: [
        { label: 'A', candidateId: 'candidate-merge', outputId: mergeOut.workingOutput!.outputId, scopeDigest: mergeOut.workingOutput!.scopeDigest, candidatePixelDigest: mergeOut.workingOutput!.candidatePixelDigest },
        { label: 'B', candidateId: 'candidate-py', outputId: pyOut.workingOutput.outputId, scopeDigest: pyOut.workingOutput.scopeDigest, candidatePixelDigest: pyOut.workingOutput.candidatePixelDigest },
      ],
    });
    expect((await post('turn', makeReviewBody('critic'))).status).toBe(409);
    expect((await post('turn', makeReviewBody('expert-critic'))).status).toBe(200);
  });
});
