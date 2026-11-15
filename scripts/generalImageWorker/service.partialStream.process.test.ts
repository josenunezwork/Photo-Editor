import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageModelRequest,
  type GeneralImageModelTurnResult,
  type GeneralImagePartialPreview,
} from '@/lib/automation/generalImage/types';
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
      imageService: descriptor,
      maxCostMicros: 250_000,
    }, new AbortController().signal);
    expect(plain.pixels).toEqual(rawFinal);
  });
});
