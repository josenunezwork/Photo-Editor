import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { chooseWholePhotoIfAsked, withSimulatedWholePhotoHoldYes } from '@/test/generalImageWholePhotoHoldTestHelper';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageModelRequest,
  type GeneralImageModelTurnResult,
  type GeneralImagePartialPreview,
} from '@/lib/automation/generalImage/types';
import { PARTIAL_STREAM_CAP, PARTIAL_STREAM_GOAL, partialStreamFixture } from './partialStreamFixture';
import { ImageServiceFailure } from './imageServiceFailure';
import { attachAdapterSettlementEvidence } from './paidImageCall';
import {
  createGeneralImageWorkerService,
  type GeneralImageComputeRunner,
  type GeneralImageWorkerBackend,
  type GeneralImageWorkerService,
} from './service';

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
  maxInputTokens: 64_000,
  maxOutputTokens: 8_192,
};
const descriptor = { provider: 'openai', model: 'gpt-image-2.5-sunburst', maxCostMicrosPerCall: 250_000, executionRevision: 'openai-image-png-v4' };
const pixels = (values: number[]) => encodeGeneralImagePixels(values.length / 4, 1, Uint8Array.from(values))!;
const source = { id: 'source', name: 'Source', role: 'source' as const, ...pixels([10, 20, 30, 255, 40, 50, 60, 255]) };
const mask = { id: 'mask', name: 'Mask', role: 'mask' as const, ...pixels([0, 0, 0, 255, 0, 0, 0, 0]) };
const rawPartial = pixels([200, 30, 30, 255, 210, 220, 230, 255]);
const rawFinal = pixels([250, 20, 20, 255, 40, 50, 60, 255]);

let service: GeneralImageWorkerService | null = null;
afterEach(async () => {
  await service?.close();
  service = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        reject(new Error('Port unavailable.'));
        return;
      }
      server.close(() => resolve(address.port));
    });
  });
}

function turnResult(request: GeneralImageModelRequest): GeneralImageModelTurnResult {
  return {
    proposal: { kind: 'image-edit', prompt: 'Add red balloon', sourceAssetId: 'source', maskAssetId: 'mask', explanation: 'Paint balloon' },
    receipt: {
      taskId: request.taskId,
      intentEpoch: request.intentEpoch,
      policyId: policy.policyId,
      route: request.routing.route,
      model: policy[request.routing.route].model,
      reservedMicros: policy[request.routing.route].maxCostMicrosPerCall,
      usage: { inputTokens: 10, outputTokens: 2, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 },
    },
  };
}

describe('worker service /v1/image-edit NDJSON partial streaming', () => {
  it('settles a billed no-image failure once and makes an explicit retry take a new hold', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const port = await freePort();
    const realFetch = globalThis.fetch;
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      url.port = String(port);
      const headers = new Headers(init?.headers);
      headers.set('Origin', origin);
      return realFetch(url, { ...init, headers });
    });
    const price = 33_600;
    const chargedTasks: string[] = [];
    const { backend } = partialStreamFixture(() => undefined, mask.id);
    const imageEdit: GeneralImageWorkerBackend['imageEdit'] = async request => {
      chargedTasks.push(request.taskId);
      throw attachAdapterSettlementEvidence(new ImageServiceFailure('invalid', 'sent'), {
        quoteMicros: PARTIAL_STREAM_CAP,
        failedWithoutImage: true,
        failedNoImageEstimateMicros: price,
      });
    };
    service = createGeneralImageWorkerService({
      backend: { ...backend, imageEdit }, runner: { available: async () => true, experiment: vi.fn(), cancel: async () => undefined },
      origin, token, port,
    });
    await service.listen();

    const client = createGeneralImageWorkerClient(`http://127.0.0.1:48732#${token}`);
    const controller = withSimulatedWholePhotoHoldYes(createGeneralImageTaskController(client, { capture: vi.fn(), publish: vi.fn() }));
    const input = {
      goal: PARTIAL_STREAM_GOAL, assets: [source, mask], areaOrigin: 'person' as const,
      binding: { documentId: 'doc-1', revision: 1, generation: 1 }, sourceKey: null,
      sharePreviews: false, maxImageCostMicros: PARTIAL_STREAM_CAP * 3, maxModelCostMicros: 500_000,
    };
    try {
      await controller.start(input);
      const first = controller.getSnapshot();
      expect(chargedTasks).toEqual([first.taskId]);
      expect(first.imageReceipts).toEqual([expect.objectContaining({ chargedMicros: price, usageStatus: 'estimated-failed-no-image' })]);
      expect(first.journal.some(entry => entry.summary.includes('Retrying once automatically'))).toBe(false);
      const assignmentId = first.assignmentId!;
      const firstSpend = service.spendLedgerSnapshot!(assignmentId);
      expect(firstSpend).toMatchObject({ settledMicros: price, heldMicros: 0 });
      expect(firstSpend.calls).toHaveLength(1);

      await controller.start({ ...input, assignmentId, assignmentAllowanceMicros: input.maxImageCostMicros });
      const second = controller.getSnapshot();
      expect(chargedTasks).toEqual([first.taskId, second.taskId]);
      const spend = service.spendLedgerSnapshot!(assignmentId);
      expect(spend).toMatchObject({ settledMicros: price * 2, heldMicros: 0 });
      expect(spend.calls).toHaveLength(2);
      expect(spend.calls[1]!.reservationId).not.toBe(firstSpend.calls[0]!.reservationId);
    } finally {
      controller.dispose();
    }
  });

  it('delivers SSE partials through the loopback worker to the controller before the completed image', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const started = performance.now();
    const log = (stage: string) => console.info(`[image stream +${Math.round(performance.now() - started)} ms] ${stage}`);
    const fixture = partialStreamFixture(log, mask.id);
    const port = await freePort();
    const realFetch = globalThis.fetch;
    const workerResponses: string[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      url.port = String(port);
      const headers = new Headers(init?.headers);
      headers.set('Origin', origin);
      const response = await realFetch(url, { ...init, headers });
      if (url.pathname === '/v1/image-edit') {
        const contentType = response.headers.get('Content-Type') ?? '';
        workerResponses.push(contentType);
        log(`Worker HTTP ${response.status} ${contentType} (request ${headers.get('Content-Type')})`);
      }
      return response;
    });
    service = createGeneralImageWorkerService({
      backend: fixture.backend, runner: { available: async () => true, experiment: vi.fn(), cancel: async () => undefined },
      origin, token, port,
    });
    await service.listen();

    const client = createGeneralImageWorkerClient(`http://127.0.0.1:48732#${token}`);
    const publish = vi.fn();
    const controller = createGeneralImageTaskController({
      ...client,
      imageEdit: (request, signal, onPartial) => client.imageEdit(request, signal, partial => {
        log(`Client parsed partial ${partial.index}`);
        onPartial?.(partial);
        log(`Controller snapshot partial ${controller.getSnapshot().partialPreview?.index}`);
      }),
    }, { capture: vi.fn(), publish });
    const running = controller.start({
      goal: PARTIAL_STREAM_GOAL, assets: [source, mask], areaOrigin: 'person',
      binding: { documentId: 'doc-1', revision: 1, generation: 1 }, sourceKey: null,
      sharePreviews: false, maxImageCostMicros: PARTIAL_STREAM_CAP, maxModelCostMicros: 5_000_000,
    }).then(() => chooseWholePhotoIfAsked(controller));
    try {
      await vi.waitFor(() => expect(fixture.requested, controller.getSnapshot().summary).toBe(true));
      fixture.partial(0);
      const sawFirstBeforeMoreBytes = await vi.waitFor(() => expect(controller.getSnapshot().partialPreview?.index).toBe(0),
        { timeout: 2_000 }).then(() => true, () => false);
      log(`Controller saw partial 0 before more provider bytes: ${sawFirstBeforeMoreBytes}`);
      if (!sawFirstBeforeMoreBytes) {
        fixture.heartbeat();
        await vi.waitFor(() => expect(controller.getSnapshot().partialPreview?.index).toBe(0));
      }
      expect(workerResponses).toEqual(['application/x-ndjson; charset=utf-8']);
      expect(decodeGeneralImagePixels(controller.getSnapshot().partialPreview!.pixels)).toEqual(Uint8Array.from([96, 25, 36, 255, 40, 50, 60, 255]));
      expect(controller.getSnapshot().candidates).toHaveLength(0);
      expect(await controller.keep()).toEqual({ status: 'invalid' });
      expect(publish).not.toHaveBeenCalled();

      fixture.partial(1);
      await vi.waitFor(() => expect(controller.getSnapshot().partialPreview?.index).toBe(1));
      fixture.complete();
      await running;
      const settled = controller.getSnapshot();
      log(`Controller settled ${settled.phase} with ${settled.candidates.length} candidate`);
      expect(settled.phase, settled.summary).toBe('ready');
      expect(settled.partialPreview).toBeNull();
      expect(settled.candidates).toHaveLength(1);
      expect(decodeGeneralImagePixels(settled.candidates[0]!.pixels)).toEqual(Uint8Array.from([135, 25, 36, 255, 40, 50, 60, 255]));
      expect(sawFirstBeforeMoreBytes, 'The blank line split across reads must release partial 0 without a later event.').toBe(true);
    } finally {
      fixture.close();
      controller.dispose();
      await running;
    }
  });

  it('streams mask-enforced partial frames over NDJSON when requested and plain JSON otherwise', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const port = await freePort();
    const realFetch = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn<typeof fetch>((input, init) => {
      const target = String(input).replace('http://127.0.0.1:48732/', `http://127.0.0.1:${port}/`);
      return realFetch(target, {
        ...init,
        headers: { ...(init?.headers as Record<string, string> | undefined), Origin: origin },
      });
    }));
    const backend: GeneralImageWorkerBackend = {
      status: vi.fn<GeneralImageWorkerBackend['status']>(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'worker',
        runtime: 'ready',
        provider: 'openai',
        model: 'routine',
        providerReady: true,
        modelRouting: policy,
        imageService: descriptor,
      })),
      propose: vi.fn<GeneralImageWorkerBackend['propose']>(async request => turnResult(request)),
      imageEdit: vi.fn<GeneralImageWorkerBackend['imageEdit']>(async (_request, _signal, onPartial) => {
        onPartial?.({ index: 0, total: 1, pixels: rawPartial });
        return { pixels: rawFinal, summary: 'Edited image', measurements: {}, chargedMicros: 250_000, costStatus: 'upper-bound' };
      }),
    };
    const runner: GeneralImageComputeRunner = {
      available: vi.fn(async () => true),
      experiment: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    service = createGeneralImageWorkerService({ backend, runner, origin, token, port });
    await service.listen();

    const turnRequest: GeneralImageModelRequest = {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-ndjson',
      intentEpoch: 0,
      role: 'planner',
      routingPolicyId: policy.policyId,
      routing: { route: 'routine', reason: 'routine' },
      maxModelCostMicros: 1_000,
      planAllowed: true,
      goal: 'Add red balloon',
      assets: [source, mask].map(({ id, name, role, width, height }) => ({ id, name, role, width, height })),
      journal: [],
      previews: [],
      feedback: '',
      previousProgram: null,
      shareEvidence: true,
      remainingExperiments: 4,
      remainingInspections: 2,
      observations: [],
      userDirections: [],
      imageServicesAllowed: true,
      imageService: descriptor,
      maxImageCostMicros: 500_000,
      requirements: [{ id: 'req-1', text: 'Add red balloon', status: 'open' }],
      step: 1,
    };

    const client = createGeneralImageWorkerClient(`http://127.0.0.1:48732#${token}`);
    await client.propose(turnRequest, new AbortController().signal);

    const partials: GeneralImagePartialPreview[] = [];
    const streamed = await client.imageEdit({
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-ndjson',
      intentEpoch: 0,
      prompt: 'Add red balloon',
      source,
      mask,
      maskOrigin: 'person',
      imageService: descriptor,
      maxCostMicros: 250_000,
    }, new AbortController().signal, partial => partials.push(partial));

    expect(partials).toHaveLength(1);
    // Pixel 0 is inside the mask (edited to 200,30,30); pixel 1 is outside the mask and restored to source (40,50,60).
    expect(Array.from(decodeGeneralImagePixels(partials[0]!.pixels)!)).toEqual([200, 30, 30, 255, 40, 50, 60, 255]);
    expect(streamed.pixels).toEqual(rawFinal);

    // Calling without onPartial uses plain JSON without invoking streaming framing.
    const plain = await client.imageEdit({
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-ndjson',
      intentEpoch: 0,
      prompt: 'Add red balloon',
      source,
      mask,
      maskOrigin: 'person',
      imageService: descriptor,
      maxCostMicros: 250_000,
    }, new AbortController().signal);
    expect(plain.pixels).toEqual(rawFinal);
  });
});
