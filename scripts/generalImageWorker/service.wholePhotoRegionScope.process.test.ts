import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageRegionResult } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageModelTurnResult } from '@/lib/automation/generalImage/types';
import { SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID, SAM31_VERSION, type Sam31Request, type Sam31Response } from '@/lib/segmentation/sam31Protocol';
import { createGeneralImageWorkerService, type GeneralImageComputeRunner, type GeneralImageWorkerBackend, type GeneralImageWorkerService, type Sam31WorkerRunner } from './service';

const origin = 'http://127.0.0.1:38481';
const token = 'a'.repeat(64);
const policy = {
  policyId: 'b'.repeat(64),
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
const descriptor = { provider: 'fixture', model: 'fixture', maxCostMicrosPerCall: 100, executionRevision: 'fixture-v1' };

const W = 10;
const H = 10; // 100 pixels total so 89 px = 89%, 90 px = 90%, 50+50 = 100%

function makePhotoBytes(): Uint8Array {
  const rgba = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i += 1) {
    rgba[i * 4] = 80 + (i % 50);
    rgba[i * 4 + 1] = 100 + (i % 40);
    rgba[i * 4 + 2] = 120 + (i % 30);
    rgba[i * 4 + 3] = 255;
  }
  return rgba;
}

function makeCountMask(count: number, offset = 0): Uint8Array {
  const alpha = new Uint8Array(W * H);
  for (let i = 0; i < count; i += 1) alpha[offset + i] = 255;
  return alpha;
}

const sourceBytes = makePhotoBytes();
const source = { id: 'source', name: 'Photo', role: 'source' as const, ...encodeGeneralImagePixels(W, H, sourceBytes)! };
const fullUserMaskRgba = new Uint8Array(W * H * 4);
for (let i = 0; i < W * H; i += 1) fullUserMaskRgba[i * 4 + 3] = 255;
const fullUserMask = { id: 'mask', name: 'User full mask', role: 'mask' as const, ...encodeGeneralImagePixels(W, H, fullUserMaskRgba)! };

const leftHalf = makeCountMask(50, 0);
const rightHalf = makeCountMask(50, 50);
const region89 = makeCountMask(89, 0);
const region90 = makeCountMask(90, 0);

function samResponse(req: Sam31Request, masks: readonly Uint8Array[]): Sam31Response {
  return {
    version: SAM31_VERSION,
    requestId: req.requestId,
    sourceSha256: req.source.sha256,
    width: W,
    height: H,
    modelId: SAM31_MODEL_ID,
    checkpointSha256: SAM31_CHECKPOINT_SHA256,
    backend: 'mps',
    mode: req.mode,
    masks: masks.map(alpha => ({
      alpha8Base64: Buffer.from(alpha).toString('base64'),
      score: 0.94,
      scoreKind: req.mode === 'text' ? 'detector-confidence' as const : 'predicted-iou' as const,
    })),
    detectedCount: masks.length,
    hasMore: false,
    elapsedMs: { encode: 1, decode: 1 },
  };
}

let service: GeneralImageWorkerService | null = null;
afterEach(async () => {
  await service?.close();
  service = null;
  vi.restoreAllMocks();
});

async function startFixture() {
  const port = await new Promise<number>((resolve, reject) => {
    const listener = createServer();
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', () => {
      const address = listener.address();
      if (!address || typeof address === 'string') return reject(new Error('port-unavailable'));
      listener.close(() => resolve(address.port));
    });
  });

  const edited = sourceBytes.slice();
  for (let i = 0; i < edited.length; i += 4) edited[i] = Math.min(255, edited[i]! + 30);
  const editedPixels = encodeGeneralImagePixels(W, H, edited)!;

  const backend: GeneralImageWorkerBackend = {
    status: vi.fn(async () => ({
      version: GENERAL_IMAGE_PROTOCOL,
      workerId: 'worker-whole-region',
      runtime: 'ready' as const,
      provider: 'openai',
      model: 'routine',
      providerReady: true,
      modelRouting: policy,
      imageService: descriptor,
    })),
    propose: vi.fn<GeneralImageWorkerBackend['propose']>(async (req): Promise<GeneralImageModelTurnResult> => ({
      proposal: { kind: 'question', question: 'Ready?', options: [] },
      receipt: {
        taskId: req.taskId,
        intentEpoch: req.intentEpoch,
        policyId: policy.policyId,
        route: req.routing.route,
        model: policy[req.routing.route].model,
        reservedMicros: policy[req.routing.route].maxCostMicrosPerCall,
        usage: { inputTokens: 10, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 },
      },
    })),
    imageEdit: vi.fn<GeneralImageWorkerBackend['imageEdit']>(async () => ({
      pixels: editedPixels,
      summary: 'Edited',
      measurements: {},
      chargedMicros: 100,
      costStatus: 'upper-bound' as const,
    })),
  };

  const runner: GeneralImageComputeRunner = {
    available: vi.fn(async () => true),
    experiment: vi.fn(async () => ({ kind: 'observation' as const, report: { summary: 'ok', measurements: {} } })),
    cancel: vi.fn(async () => undefined),
  };

  const sam31: Sam31WorkerRunner = {
    status: vi.fn(async () => ({
      version: SAM31_VERSION,
      state: 'ready' as const,
      modelId: SAM31_MODEL_ID,
      checkpointSha256: SAM31_CHECKPOINT_SHA256,
      backend: 'mps' as const,
      capabilities: ['interactive' as const, 'text' as const],
    })),
    segment: vi.fn(async req => {
      if (req.mode === 'text' && req.text === 'person') return samResponse(req, []);
      if (req.mode === 'text' && req.text === 'left-half') return samResponse(req, [leftHalf]);
      if (req.mode === 'text' && req.text === 'right-half') return samResponse(req, [rightHalf]);
      if (req.mode === 'text' && req.text === 'area-89') return samResponse(req, [region89]);
      if (req.mode === 'text' && req.text === 'area-90') return samResponse(req, [region90]);
      return samResponse(req, []);
    }),
    close: vi.fn(async () => undefined),
  };

  service = createGeneralImageWorkerService({ port, origin, token, backend, runner, sam31 });
  await service.listen();

  const call = (path: string, body: unknown) => fetch(`http://127.0.0.1:${port}/v1/${path}`, {
    method: 'POST',
    headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  const openTask = async (taskId: string, withMask = false, maxImageCostMicros = 300) => {
    const assets = withMask ? [source, fullUserMask] : [source];
    const req: GeneralImageModelRequest = {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId,
      intentEpoch: 0,
      role: 'planner',
      routingPolicyId: policy.policyId,
      routing: { route: 'routine', reason: 'routine' },
      maxModelCostMicros: 1000,
      planAllowed: true,
      goal: 'Edit photo',
      assets: assets.map(({ id, name, role, width, height }) => ({ id, name, role, width, height })),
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
      requirements: [{ id: 'req-1', text: 'Edit photo', status: 'open' }],
      step: 1,
    };
    const res = await call('turn', req);
    expect(res.status).toBe(200);
  };

  return { call, openTask, backend, sam31 };
}

describe('worker whole-photo region scope rule (>= 90% engine region is whole-photo scope)', () => {
  it('reviewer reproduction (R2): union of two 50% engine regions returns 422 without whole-photo grant (nothing sent, nothing reserved), and 200 with grant', async () => {
    const f = await startFixture();
    const taskId = 'task-union-100';
    await f.openTask(taskId, false, 100); // exact budget for 1 call: proves refused call reserves 0

    const leftRes = await f.call('region', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId,
      intentEpoch: 0,
      assets: [source],
      operation: { kind: 'segment', sourceAssetId: 'source', modelId: SAM31_MODEL_ID, prompt: { kind: 'text', text: 'left-half', exemplarBox: null } },
    });
    expect(leftRes.status).toBe(200);
    const leftId = parseGeneralImageRegionResult(await leftRes.json())!.regions[0]!.id;

    const rightRes = await f.call('region', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId,
      intentEpoch: 0,
      assets: [source],
      operation: { kind: 'segment', sourceAssetId: 'source', modelId: SAM31_MODEL_ID, prompt: { kind: 'text', text: 'right-half', exemplarBox: null } },
    });
    expect(rightRes.status).toBe(200);
    const rightId = parseGeneralImageRegionResult(await rightRes.json())!.regions[0]!.id;

    const unionRes = await f.call('region', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId,
      intentEpoch: 0,
      assets: [source],
      operation: { kind: 'derive', operation: 'union', regionIds: [leftId, rightId] },
    });
    expect(unionRes.status).toBe(200);
    const unionRegion = parseGeneralImageRegionResult(await unionRes.json())!.regions[0]!;
    expect(unionRegion.coverage).toBe(1);

    // Without user whole-photo grant -> 422, nothing sent, nothing reserved!
    const refused = await f.call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId,
      intentEpoch: 0,
      prompt: 'Edit everything via union.',
      source,
      mask: null,
      targetRegionId: unionRegion.id,
      imageService: descriptor,
      maxCostMicros: 100,
    });
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({
      code: 'image-service-failed',
      kind: 'input',
      dispatch: 'notSent',
      reason: 'local-mask-required',
    });
    expect(f.backend.imageEdit).not.toHaveBeenCalled();

    // Grant whole-photo scope for this exact turn -> now admitted, and the 100-micro budget was untouched!
    expect((await f.call('edit-scope/whole-photo', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId,
      turnId: 0,
    })).status).toBe(200);

    const admitted = await f.call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId,
      intentEpoch: 0,
      prompt: 'Edit everything after click.',
      source,
      mask: null,
      targetRegionId: unionRegion.id,
      imageService: descriptor,
      maxCostMicros: 100,
    });
    expect(admitted.status).toBe(200);
    expect(f.backend.imageEdit).toHaveBeenCalledTimes(1);
  });

  it('89% engine region passes as an area without a whole-photo grant; 90% engine region requires the grant (422 without)', async () => {
    const f = await startFixture();
    const taskId = 'task-89-vs-90';
    await f.openTask(taskId, false, 300);

    const r89Res = await f.call('region', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId,
      intentEpoch: 0,
      assets: [source],
      operation: { kind: 'segment', sourceAssetId: 'source', modelId: SAM31_MODEL_ID, prompt: { kind: 'text', text: 'area-89', exemplarBox: null } },
    });
    expect(r89Res.status).toBe(200);
    const r89 = parseGeneralImageRegionResult(await r89Res.json())!.regions[0]!;
    expect(r89.coverage).toBeCloseTo(0.89, 5);

    const ok89 = await f.call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId,
      intentEpoch: 0,
      prompt: 'Edit 89% area.',
      source,
      mask: null,
      targetRegionId: r89.id,
      imageService: descriptor,
      maxCostMicros: 100,
    });
    expect(ok89.status).toBe(200);
    expect(f.backend.imageEdit).toHaveBeenCalledTimes(1);

    const r90Res = await f.call('region', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId,
      intentEpoch: 0,
      assets: [source],
      operation: { kind: 'segment', sourceAssetId: 'source', modelId: SAM31_MODEL_ID, prompt: { kind: 'text', text: 'area-90', exemplarBox: null } },
    });
    expect(r90Res.status).toBe(200);
    const r90 = parseGeneralImageRegionResult(await r90Res.json())!.regions[0]!;
    expect(r90.coverage).toBeCloseTo(0.9, 5);

    const refused90 = await f.call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId,
      intentEpoch: 0,
      prompt: 'Edit 90% area.',
      source,
      mask: null,
      targetRegionId: r90.id,
      imageService: descriptor,
      maxCostMicros: 100,
    });
    expect(refused90.status).toBe(422);
    expect(await refused90.json()).toMatchObject({ reason: 'local-mask-required', dispatch: 'notSent' });
    expect(f.backend.imageEdit).toHaveBeenCalledTimes(1);
  });

  it('a user-drawn mask covering 100% of the photo is the person’s own explicit area and is allowed without a whole-photo click', async () => {
    const f = await startFixture();
    const taskId = 'task-user-full-mask';
    await f.openTask(taskId, true, 300);

    const okUserFull = await f.call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId,
      intentEpoch: 0,
      prompt: 'Edit user-drawn full photo mask.',
      source,
      mask: fullUserMask,
      imageService: descriptor,
      maxCostMicros: 100,
    });
    expect(okUserFull.status).toBe(200);
    expect(f.backend.imageEdit).toHaveBeenCalledTimes(1);
  });
});
