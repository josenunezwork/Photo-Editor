import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_DELIVERY_GATE_INCLUDES_PERSON_COPY, GENERAL_IMAGE_DELIVERY_GATE_INCLUDES_PERSON_NOTE, GENERAL_IMAGE_DELIVERY_GATE_REGIONAL_PEOPLE_NOTE, generalImageDeliveryGateNoteCopy } from '@/lib/automation/generalImage/deliveryGateCopy';
import { GENERAL_IMAGE_DELIVERY_GATE_SCHEMA as gateV1, GENERAL_IMAGE_DELIVERY_GATE_SCHEMA_V2 as gateV2 } from '@/lib/automation/generalImage/deliveryGateTypes';
import { parseGeneralImageDeliveryGateEvaluateResult, parseGeneralImageDeliveryGatePrepareResult } from '@/lib/automation/generalImage/deliveryGateProtocol';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageRegionResult } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageModelTurnResult, type GeneralImageProposal } from '@/lib/automation/generalImage/types';
import { SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID, SAM31_VERSION, type Sam31Request, type Sam31Response } from '@/lib/segmentation/sam31Protocol';
import { SAM_SELECTION_VERSION } from '@/lib/segmentation/samSelectionProtocol';
import { createGeneralImageWorkerService, type GeneralImageComputeRunner, type GeneralImageWorkerBackend, type GeneralImageWorkerService, type Sam31WorkerRunner } from './service';

const origin = 'http://127.0.0.1:38481';
const token = 'a'.repeat(64);
const policy = {
  policyId: 'b'.repeat(64),
  plannerProvider: 'openai' as const,
  plannerAdapterRevision: 'openai-responses-v1' as const,
  routine: { model: 'routine', maxCostMicrosPerCall: 21000 },
  repair: { model: 'repair', maxCostMicrosPerCall: 210000 },
  critic: { model: 'critic', maxCostMicrosPerCall: 21000 },
  'expert-critic': { model: 'expert', maxCostMicrosPerCall: 210000 },
  maxRepairCallsPerTask: 8,
  maxConcurrentModelCalls: 4,
  maxInputTokens: 64000,
  maxOutputTokens: 8192,
} as const;
const imageService = { provider: 'fixture', model: 'fixture', maxCostMicrosPerCall: 100, executionRevision: 'fixture-v1' };

const W = 64;
const H = 64;

function makeRect(x0: number, y0: number, x1: number, y1: number): Uint8Array {
  const alpha = new Uint8Array(W * H);
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) alpha[y * W + x] = 255;
  }
  return alpha;
}

function makeSourceRgba(personRect: readonly [number, number, number, number]): Uint8Array {
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const i = (y * W + x) * 4;
      const inPerson = x >= personRect[0] && x < personRect[2] && y >= personRect[1] && y < personRect[3];
      if (inPerson) {
        rgba[i] = 212; rgba[i + 1] = 172; rgba[i + 2] = 144; rgba[i + 3] = 255;
      } else {
        rgba[i] = 120 + ((x * 3) % 40); rgba[i + 1] = 125 + ((y * 3) % 40); rgba[i + 2] = 132; rgba[i + 3] = 255;
      }
    }
  }
  return rgba;
}

function countOverlap(regionAlpha: Uint8Array, personAlpha: Uint8Array): number {
  let count = 0;
  for (let i = 0; i < regionAlpha.length; i += 1) {
    if (regionAlpha[i]! > 0 && personAlpha[i]! > 0) count += 1;
  }
  return count;
}

const PERSON_RECT = [24, 24, 34, 34] as const; // exactly 10 x 10 = 100 person pixels
const WALL_RECT = [8, 8, 56, 56] as const;     // large single region completely covering the 100 person pixels
const personMask = makeRect(...PERSON_RECT);
const wallMask = makeRect(...WALL_RECT);
const sourceBytes = makeSourceRgba(PERSON_RECT);
const source = { id: 'source', name: 'Photo', role: 'source' as const, ...encodeGeneralImagePixels(W, H, sourceBytes)! };

function samAnswer(request: Sam31Request, masks: readonly Uint8Array[]): Sam31Response {
  return {
    version: SAM31_VERSION,
    requestId: request.requestId,
    sourceSha256: request.source.sha256,
    width: W,
    height: H,
    modelId: SAM31_MODEL_ID,
    checkpointSha256: SAM31_CHECKPOINT_SHA256,
    backend: 'mps',
    mode: request.mode,
    masks: masks.map(alpha => ({
      alpha8Base64: Buffer.from(alpha).toString('base64'),
      score: 0.94,
      scoreKind: request.mode === 'text' ? 'detector-confidence' as const : 'predicted-iou' as const,
    })),
    detectedCount: masks.length,
    hasMore: false,
    elapsedMs: { encode: 1, decode: 1 },
  };
}

let service: GeneralImageWorkerService | null = null;
afterEach(async () => { await service?.close(); service = null; });

async function startFixture() {
  const port = await new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') return reject(new Error('port'));
      server.close(() => resolve(address.port));
    });
  });
  const turn = (request: GeneralImageModelRequest, proposal: GeneralImageProposal): GeneralImageModelTurnResult => ({
    proposal,
    receipt: { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: policy.policyId, route: request.routing.route, model: 'routine', reservedMicros: 1000, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } },
  });
  const backend: GeneralImageWorkerBackend = {
    status: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'fixture', runtime: 'ready' as const, provider: 'openai', model: 'routine', providerReady: true, modelRouting: policy, imageService })),
    propose: vi.fn(async request => turn(request, { kind: 'question', question: 'Proceed?', options: [] })),
    imageEdit: vi.fn(async request => {
      // Simulate a model that tries to paint over the entire photo including the person.
      const out = new Uint8Array(sourceBytes);
      for (let i = 0; i < out.length; i += 4) {
        out[i] = Math.min(255, out[i]! + 30);
        out[i + 1] = Math.max(0, out[i + 1]! - 20);
      }
      return { pixels: encodeGeneralImagePixels(request.source.width, request.source.height, out)!, summary: 'Edited', measurements: {}, chargedMicros: 100, costStatus: 'upper-bound' as const };
    }),
  };
  const runner: GeneralImageComputeRunner = {
    available: vi.fn(async () => true),
    experiment: vi.fn(async () => { throw new Error('unused'); }),
    cancel: vi.fn(async () => undefined),
  };
  const sam31: Sam31WorkerRunner = {
    status: vi.fn(async () => ({ version: SAM31_VERSION, state: 'ready' as const, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps' as const, capabilities: ['interactive', 'text'] as const })),
    segment: vi.fn(async request => {
      if (request.mode === 'interactive') return samAnswer(request, [wallMask]);
      if (request.text === 'person' || request.text === 'worker') return samAnswer(request, [personMask]);
      if (request.text === 'wall' || request.text === 'locker window') return samAnswer(request, [wallMask]);
      return samAnswer(request, []);
    }),
    close: vi.fn(async () => undefined),
  };
  service = createGeneralImageWorkerService({ backend, runner, sam31, port, origin, token });
  await service.listen();
  const call = (path: string, body: unknown) => fetch(`http://127.0.0.1:${port}/v1/${path}`, {
    method: 'POST',
    headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const baseTurn: GeneralImageModelRequest = {
    version: GENERAL_IMAGE_PROTOCOL,
    taskId: 'task-people-policy',
    intentEpoch: 0,
    role: 'planner',
    routingPolicyId: policy.policyId,
    routing: { route: 'routine', reason: 'routine' },
    maxModelCostMicros: 5_000_000,
    planAllowed: true,
    goal: 'Adjust the wall colour',
    assets: [{ id: source.id, name: source.name, role: source.role, width: W, height: H }],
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
    imageService,
    maxImageCostMicros: 500,
    requirements: [{ id: 'req-1', text: 'Adjust wall', status: 'open' }],
    step: 1,
  };
  expect((await call('turn', baseTurn)).status).toBe(200);
  return { call, sam31, backend };
}

describe('people in auto-derived vs person-class vs user-pointed/drawn regions', () => {
  it('Case 1 (engine-derived non-person single region): subtracts detected people so 0 of 100 overlapping person pixels are editable', async () => {
    expect(countOverlap(wallMask, personMask)).toBe(100);
    const { call } = await startFixture();

    const regionRes = await call('region', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-people-policy',
      intentEpoch: 0,
      assets: [source],
      operation: {
        kind: 'segment',
        sourceAssetId: 'source',
        modelId: SAM31_MODEL_ID,
        prompt: { kind: 'text', text: 'wall', exemplarBox: null },
      },
    });
    expect(regionRes.status).toBe(200);
    const parsed = parseGeneralImageRegionResult(await regionRes.json());
    expect(parsed?.regions).toHaveLength(1);
    const regionAlpha = new Uint8Array(Buffer.from(parsed!.regions[0]!.alpha8Base64, 'base64'));
    expect(countOverlap(regionAlpha, personMask)).toBe(0);

    // Engine geometric segmentation (non-person) also subtracts detected people.
    const geoRes = await call('region', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-people-policy',
      intentEpoch: 0,
      assets: [source],
      operation: {
        kind: 'segment',
        sourceAssetId: 'source',
        modelId: SAM31_MODEL_ID,
        prompt: { kind: 'geometric', foreground: [[0.2, 0.2]], background: [], box: [[0.1, 0.1], [0.9, 0.9]] },
      },
    });
    expect(geoRes.status).toBe(200);
    const parsedGeo = parseGeneralImageRegionResult(await geoRes.json());
    expect(parsedGeo?.regions).toHaveLength(1);
    const geoAlpha = new Uint8Array(Buffer.from(parsedGeo!.regions[0]!.alpha8Base64, 'base64'));
    expect(countOverlap(geoAlpha, personMask)).toBe(0);

    // Executing an image-edit against this engine region keeps every person pixel bit-identical.
    const editRes = await call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-people-policy',
      intentEpoch: 0,
      prompt: 'Tint the wall warm grey.',
      source,
      mask: null,
      targetRegionId: parsed!.regions[0]!.id,
      imageService,
      maxCostMicros: 100,
    });
    expect(editRes.status).toBe(200);
    const edited = decodeGeneralImagePixels((await editRes.json()).pixels)!;
    let changedPersonPixels = 0;
    for (let i = 0; i < personMask.length; i += 1) {
      if (!personMask[i]) continue;
      const off = i * 4;
      if (edited[off] !== sourceBytes[off] || edited[off + 1] !== sourceBytes[off + 1] || edited[off + 2] !== sourceBytes[off + 2]) {
        changedPersonPixels += 1;
      }
    }
    expect(changedPersonPixels).toBe(0);
  });

  it('Case 2 (engine-derived person-class region): region stands (100/100 person pixels preserved) and person check with its plain note applies', async () => {
    const { call } = await startFixture();

    const regionRes = await call('region', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-people-policy',
      intentEpoch: 0,
      assets: [source],
      operation: {
        kind: 'segment',
        sourceAssetId: 'source',
        modelId: SAM31_MODEL_ID,
        prompt: { kind: 'text', text: 'person', exemplarBox: null },
      },
    });
    expect(regionRes.status).toBe(200);
    const parsed = parseGeneralImageRegionResult(await regionRes.json());
    expect(parsed?.regions).toHaveLength(1);
    const regionAlpha = new Uint8Array(Buffer.from(parsed!.regions[0]!.alpha8Base64, 'base64'));
    expect(countOverlap(regionAlpha, personMask)).toBe(100);

    // Delivery gate person check runs on the person-class region and carries its plain note.
    const sourcePixels = { width: W, height: H, rgbaBase64: source.rgbaBase64 };
    const prepRes = await call('delivery-gate/prepare', {
      version: gateV1,
      taskId: 'task-people-policy',
      source: sourcePixels,
      productPrompts: [],
    });
    expect(prepRes.status).toBe(200);
    const prepared = parseGeneralImageDeliveryGatePrepareResult(await prepRes.json())!;
    // Mild exposure tweak inside the person region that passes safety thresholds still notes person inclusion.
    const gentleCand = new Uint8Array(sourceBytes);
    for (let i = 0; i < personMask.length; i += 1) {
      if (!personMask[i]) continue;
      const off = i * 4;
      gentleCand[off] = Math.min(255, gentleCand[off]! + 3);
      gentleCand[off + 1] = Math.min(255, gentleCand[off + 1]! + 3);
      gentleCand[off + 2] = Math.min(255, gentleCand[off + 2]! + 3);
    }
    const evalRes = await call('delivery-gate/evaluate', {
      version: gateV2,
      taskId: 'task-people-policy',
      sourceSha256: prepared.sourceSha256,
      promptsSha256: prepared.promptsSha256,
      candidate: encodeGeneralImagePixels(W, H, gentleCand)!,
      targetAlpha8Base64: parsed!.regions[0]!.alpha8Base64,
    });
    expect(evalRes.status).toBe(200);
    const evaluated = parseGeneralImageDeliveryGateEvaluateResult(await evalRes.json())!;
    expect(evaluated.measured).toContain('person-identity');
    expect(evaluated.notes?.some(n => n === GENERAL_IMAGE_DELIVERY_GATE_INCLUDES_PERSON_NOTE || n === GENERAL_IMAGE_DELIVERY_GATE_REGIONAL_PEOPLE_NOTE)).toBe(true);
    expect(generalImageDeliveryGateNoteCopy(GENERAL_IMAGE_DELIVERY_GATE_INCLUDES_PERSON_NOTE)).toBe(GENERAL_IMAGE_DELIVERY_GATE_INCLUDES_PERSON_COPY);
  });

  it('Case 3 (person-drawn / person-pointed region): NOT subtracted, and the result notes that it includes a person', async () => {
    const { call } = await startFixture();

    // Person points at the wall+person area via the interactive selection tool (/v1/sam/segment): NOT subtracted.
    const pointedRes = await call('sam/segment', {
      version: SAM_SELECTION_VERSION,
      requestId: 'user-point-1',
      source: { width: W, height: H, rgbaBase64: source.rgbaBase64, sha256: 'a'.repeat(64) },
      prompts: { foreground: [[0.5, 0.5]], background: [], box: null },
    });
    expect(pointedRes.status).toBe(200);
    const pointedBody = await pointedRes.json() as { masks: readonly { alpha8Base64: string }[] };
    const userPointedAlpha = new Uint8Array(Buffer.from(pointedBody.masks[0]!.alpha8Base64, 'base64'));
    expect(countOverlap(userPointedAlpha, personMask)).toBe(100);

    // When evaluated with the person-drawn/pointed region, the result notes that it includes a person.
    const sourcePixels = { width: W, height: H, rgbaBase64: source.rgbaBase64 };
    const prepRes = await call('delivery-gate/prepare', {
      version: gateV1,
      taskId: 'task-people-policy',
      source: sourcePixels,
      productPrompts: [],
    });
    expect(prepRes.status).toBe(200);
    const prepared = parseGeneralImageDeliveryGatePrepareResult(await prepRes.json())!;
    const evalRes = await call('delivery-gate/evaluate', {
      version: gateV2,
      taskId: 'task-people-policy',
      sourceSha256: prepared.sourceSha256,
      promptsSha256: prepared.promptsSha256,
      candidate: sourcePixels,
      targetAlpha8Base64: pointedBody.masks[0]!.alpha8Base64,
    });
    expect(evalRes.status).toBe(200);
    const evaluated = parseGeneralImageDeliveryGateEvaluateResult(await evalRes.json())!;
    expect(evaluated.pass).toBe(true);
    expect(evaluated.notes).toContain(GENERAL_IMAGE_DELIVERY_GATE_INCLUDES_PERSON_NOTE);
  });
});
