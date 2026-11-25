import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_DELIVERY_GATE_INCLUDES_PERSON_COPY, GENERAL_IMAGE_DELIVERY_GATE_INCLUDES_PERSON_NOTE, GENERAL_IMAGE_DELIVERY_GATE_REGIONAL_PEOPLE_NOTE, generalImageDeliveryGateNoteCopy } from '@/lib/automation/generalImage/deliveryGateCopy';
import { GENERAL_IMAGE_DELIVERY_GATE_SCHEMA as gateV1, GENERAL_IMAGE_DELIVERY_GATE_SCHEMA_V2 as gateV2 } from '@/lib/automation/generalImage/deliveryGateTypes';
import { parseGeneralImageDeliveryGateEvaluateResult, parseGeneralImageDeliveryGatePrepareResult } from '@/lib/automation/generalImage/deliveryGateProtocol';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { GENERAL_IMAGE_METHOD_REGION_PREPARATION_MODEL_REVISION, type GeneralImageMethodRegionPreparationResult } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { createGeneralImagePreview, decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, type GeneralImageRepairActivationRequest, type GeneralImageRepairReviewReceipt } from '@/lib/automation/generalImage/repairInputTypes';
import type { GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import { parseGeneralImageRegionChainResult, parseGeneralImageRegionResult } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_PROTOCOL, GENERAL_IMAGE_REGION_CHAIN_FEATURE, type GeneralImageModelRequest, type GeneralImageModelTurnResult, type GeneralImageProposal, type GeneralImageRegionChainProposal } from '@/lib/automation/generalImage/types';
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
const HALF_WALL_HALF_PERSON_RECT = [14, 24, 34, 34] as const; // 20 x 10 = 200 pixels: 100 wall + 100 person (50% person < 80%)
const MOSTLY_PERSON_RECT = [22, 24, 34, 34] as const; // 12 x 10 = 120 pixels: 100 person + 20 wall (83.3% >= 80%)
const ADJACENT_WALL_RECT = [12, 24, 24, 34] as const; // touches left edge of PERSON_RECT so dilate grows into person
const CORNER_RECT = [0, 0, 16, 16] as const;   // disjoint from person so outside (invert) covers all 100 person pixels
const personMask = makeRect(...PERSON_RECT);
const wallMask = makeRect(...WALL_RECT);
const halfWallHalfPersonMask = makeRect(...HALF_WALL_HALF_PERSON_RECT);
const mostlyPersonMask = makeRect(...MOSTLY_PERSON_RECT);
const adjacentWallMask = makeRect(...ADJACENT_WALL_RECT);
const cornerMask = makeRect(...CORNER_RECT);
const sourceBytes = makeSourceRgba(PERSON_RECT);
const source = { id: 'source', name: 'Photo', role: 'source' as const, ...encodeGeneralImagePixels(W, H, sourceBytes)! };

function countChangedPersonPixels(editedRgba: Uint8Array): number {
  let changed = 0;
  for (let i = 0; i < personMask.length; i += 1) {
    if (!personMask[i]) continue;
    const off = i * 4;
    if (editedRgba[off] !== sourceBytes[off] || editedRgba[off + 1] !== sourceBytes[off + 1] || editedRgba[off + 2] !== sourceBytes[off + 2]) {
      changed += 1;
    }
  }
  return changed;
}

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
const closeService = async () => { await service?.close(); service = null; };
afterEach(closeService);

async function startFixture(options?: {
  readonly proposal?: GeneralImageProposal;
  readonly goal?: string;
  readonly chainFeature?: boolean;
  readonly personQueryMode?: 'ok' | 'throw' | 'timeout' | 'unavailable-status' | 'no-text-capability';
  readonly extraAssets?: readonly { id: string; name: string; role: 'mask'; width: number; height: number }[];
  readonly lockerMask?: Uint8Array;
}) {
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
    propose: vi.fn(async request => turn(request, options?.proposal ?? { kind: 'question', question: 'Proceed?', options: [] })),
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
  let personQueryShouldThrow = options?.personQueryMode === 'throw';
  const sam31: Sam31WorkerRunner = {
    status: vi.fn(async () => ({
      version: SAM31_VERSION,
      state: options?.personQueryMode === 'unavailable-status' ? 'unavailable' as const : 'ready' as const,
      modelId: SAM31_MODEL_ID,
      checkpointSha256: SAM31_CHECKPOINT_SHA256,
      backend: options?.personQueryMode === 'unavailable-status' ? null : 'mps' as const,
      capabilities: options?.personQueryMode === 'no-text-capability' ? ['interactive'] as const : ['interactive', 'text'] as const,
    })),
    segment: vi.fn(async request => {
      if (request.mode === 'interactive') return samAnswer(request, [wallMask]);
      if (request.text === 'person') {
        if (personQueryShouldThrow) throw new Error('person-detector-crashed');
        if (options?.personQueryMode === 'timeout') {
          const timeoutError = new Error('person-detector-timeout');
          timeoutError.name = 'TimeoutError';
          throw timeoutError;
        }
        return samAnswer(request, [personMask]);
      }
      if (request.text === 'worker' || request.text === 'foreground target') return samAnswer(request, [personMask]);
      if (request.text === 'locker' && options?.lockerMask) return samAnswer(request, [options.lockerMask]);
      if (request.text === 'wall' || request.text === 'locker window' || request.text === 'wall behind the person') return samAnswer(request, [wallMask]);
      if (request.text === 'half wall half person' || request.text === 'person with wall') return samAnswer(request, [halfWallHalfPersonMask]);
      if (request.text === 'mostly person') return samAnswer(request, [mostlyPersonMask]);
      if (request.text === 'adjacent wall') return samAnswer(request, [adjacentWallMask]);
      if (request.text === 'corner') return samAnswer(request, [cornerMask]);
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
    goal: options?.goal ?? 'Adjust the wall colour',
    assets: [{ id: source.id, name: source.name, role: source.role, width: W, height: H }, ...(options?.extraAssets ?? [])],
    journal: [],
    previews: [],
    feedback: '',
    previousProgram: null,
    shareEvidence: true,
    remainingExperiments: 8,
    remainingInspections: 4,
    remainingRegionOperations: 8,
    observations: [],
    userDirections: [],
    imageServicesAllowed: true,
    imageService,
    maxImageCostMicros: 500,
    requirements: [{ id: 'req-1', text: 'Adjust wall', status: 'open' }],
    step: 1,
    regionCapabilities: [{ modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, scoreModes: [{ promptKind: 'text', scoreKind: 'detector-confidence' }] }],
  };
  const turnPath = options?.chainFeature ? `turn?features=${GENERAL_IMAGE_REGION_CHAIN_FEATURE}` : 'turn';
  expect((await call(turnPath, baseTurn)).status).toBe(200);
  return { call, sam31, backend, runner, setPersonQueryThrows: (value: boolean) => { personQueryShouldThrow = value; } };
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

  it('Final-step subtraction on invert: inverting an engine-derived wall (or person) region still leaves 0/100 person pixels editable', async () => {
    const { call } = await startFixture();

    const wallRes = await call('region', {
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
    expect(wallRes.status).toBe(200);
    const wallId = parseGeneralImageRegionResult(await wallRes.json())!.regions[0]!.id;

    // Inverting wall puts the subtracted person hole back unless subtraction runs on the final derived region.
    const invertRes = await call('region', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-people-policy',
      intentEpoch: 0,
      assets: [source],
      operation: { kind: 'derive', operation: 'invert', regionIds: [wallId] },
    });
    expect(invertRes.status).toBe(200);
    const inverted = parseGeneralImageRegionResult(await invertRes.json())!.regions[0]!;
    const invertedAlpha = new Uint8Array(Buffer.from(inverted.alpha8Base64, 'base64'));
    expect(countOverlap(invertedAlpha, personMask)).toBe(0);

    const editRes = await call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-people-policy',
      intentEpoch: 0,
      prompt: 'Darken everything outside the wall.',
      source,
      mask: null,
      targetRegionId: inverted.id,
      imageService,
      maxCostMicros: 100,
    });
    expect(editRes.status).toBe(200);
    expect(countChangedPersonPixels(decodeGeneralImagePixels((await editRes.json()).pixels)!)).toBe(0);

    // Inverting a person-class region yields background, not a person-class region, so people stay protected.
    const personRes = await call('region', {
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
    expect(personRes.status).toBe(200);
    const personId = parseGeneralImageRegionResult(await personRes.json())!.regions[0]!.id;
    const invPersonRes = await call('region', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-people-policy',
      intentEpoch: 0,
      assets: [source],
      operation: { kind: 'derive', operation: 'invert', regionIds: [personId] },
    });
    expect(invPersonRes.status).toBe(200);
    const invPersonAlpha = new Uint8Array(Buffer.from(parseGeneralImageRegionResult(await invPersonRes.json())!.regions[0]!.alpha8Base64, 'base64'));
    expect(countOverlap(invPersonAlpha, personMask)).toBe(0);
  });

  it('Final-step subtraction on union and grow (dilate): non-person union and dilation subtract people while all-person union keeps the person-class exception', async () => {
    const { call } = await startFixture();

    const seg = async (text: string) => {
      const res = await call('region', {
        version: GENERAL_IMAGE_PROTOCOL,
        taskId: 'task-people-policy',
        intentEpoch: 0,
        assets: [source],
        operation: { kind: 'segment', sourceAssetId: 'source', modelId: SAM31_MODEL_ID, prompt: { kind: 'text', text, exemplarBox: null } },
      });
      expect(res.status).toBe(200);
      return parseGeneralImageRegionResult(await res.json())!.regions[0]!;
    };

    const personRegion = await seg('person');
    const workerRegion = await seg('worker');
    const wallRegion = await seg('wall');
    const adjacentRegion = await seg('adjacent wall');

    // Mixed union (person + wall) is not a person-class region: people must be subtracted from the final union.
    const mixedUnionRes = await call('region', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-people-policy',
      intentEpoch: 0,
      assets: [source],
      operation: { kind: 'derive', operation: 'union', regionIds: [personRegion.id, wallRegion.id] },
    });
    expect(mixedUnionRes.status).toBe(200);
    const mixedUnionAlpha = new Uint8Array(Buffer.from(parseGeneralImageRegionResult(await mixedUnionRes.json())!.regions[0]!.alpha8Base64, 'base64'));
    expect(countOverlap(mixedUnionAlpha, personMask)).toBe(0);

    // Growing (dilating) an adjacent non-person wall over the person must still leave 0/100 person pixels editable.
    const dilateRes = await call('region', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-people-policy',
      intentEpoch: 0,
      assets: [source],
      operation: { kind: 'derive', operation: 'dilate', regionIds: [adjacentRegion.id], radiusPx: 8 },
    });
    expect(dilateRes.status).toBe(200);
    const dilateAlpha = new Uint8Array(Buffer.from(parseGeneralImageRegionResult(await dilateRes.json())!.regions[0]!.alpha8Base64, 'base64'));
    expect(countOverlap(dilateAlpha, personMask)).toBe(0);

    // All-person union preserves the person-class exception (100/100 person pixels).
    const personUnionRes = await call('region', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-people-policy',
      intentEpoch: 0,
      assets: [source],
      operation: { kind: 'derive', operation: 'union', regionIds: [personRegion.id, workerRegion.id] },
    });
    expect(personUnionRes.status).toBe(200);
    const personUnionAlpha = new Uint8Array(Buffer.from(parseGeneralImageRegionResult(await personUnionRes.json())!.regions[0]!.alpha8Base64, 'base64'));
    expect(countOverlap(personUnionAlpha, personMask)).toBe(100);
  });

  it('Final-step subtraction on region-chain: segment wall -> invert -> edit subtracts people from the final target region', async () => {
    const chainProposal: GeneralImageRegionChainProposal = {
      kind: 'chain',
      steps: [
        { id: '$1', operation: { kind: 'segment', sourceAssetId: 'source', modelId: SAM31_MODEL_ID, prompt: { kind: 'text', text: 'wall', exemplarBox: null } }, minCoverage: 0.4, maxCoverage: 0.7, minScore: 0.8, scoreKind: 'detector-confidence' },
        { id: '$2', operation: { kind: 'derive', operation: 'invert', regionIds: ['$1'] }, minCoverage: 0.3, maxCoverage: 0.6, minScore: null, scoreKind: null },
      ],
      edit: { stepId: '$2', prompt: 'Darken the border outside the wall.' },
      explanation: 'Invert wall region to edit border.',
    };
    const { call } = await startFixture({ proposal: chainProposal, chainFeature: true });

    const chainRes = await call('region-chain', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-people-policy',
      intentEpoch: 0,
      assets: [source],
    });
    expect(chainRes.status).toBe(200);
    const chain = parseGeneralImageRegionChainResult(await chainRes.json())!;
    expect(chain.targetRegionId).toBeTruthy();
    const targetRegion = chain.regions.find(r => r.id === chain.targetRegionId)!;
    expect(targetRegion).toBeDefined();
    expect(countOverlap(new Uint8Array(Buffer.from(targetRegion.alpha8Base64, 'base64')), personMask)).toBe(0);

    const editRes = await call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-people-policy',
      intentEpoch: 0,
      prompt: 'Darken the border outside the wall.',
      source,
      mask: null,
      targetRegionId: chain.targetRegionId,
      imageService,
      maxCostMicros: 100,
    });
    expect(editRes.status).toBe(200);
    expect(countChangedPersonPixels(decodeGeneralImagePixels((await editRes.json()).pixels)!)).toBe(0);
  });

  it('Final-step subtraction on method region-prepare (V3 inside, V3 outside, V5 support-set outside) while keeping V3 person-class exception', async () => {
    const { call } = await startFixture();
    const invocation = { parameters: [], referenceBindings: [] };
    const invocationDigest = await digestGeneralImageMethodInvocation(invocation);
    const serviceContextDigest = await digestGeneralImageImageServiceContext(imageService);

    const runPrepare = async (definition: GeneralImageMethodDefinition, intentEpoch: number) => {
      const contentDigest = await digestGeneralImageMethodDefinition(definition);
      const method = { methodId: `m-${intentEpoch}`, version: 1, contentDigest, parentDigest: null, definition, provenance: { model: 'sol', route: 'repair' as const } };
      const prepRes = await call('method/region-prepare', {
        version: GENERAL_IMAGE_PROTOCOL,
        taskId: 'task-people-policy',
        intentEpoch,
        source,
        protectionMask: null,
        method,
        invocation,
        invocationDigest,
      });
      expect(prepRes.status).toBe(200);
      const prepared = await prepRes.json() as GeneralImageMethodRegionPreparationResult;
      const editRes = await call('image-edit', {
        version: GENERAL_IMAGE_PROTOCOL,
        taskId: 'task-people-policy',
        intentEpoch,
        prompt: 'Adjust region.',
        source,
        mask: null,
        targetRegionId: prepared.invocation.targetRegionId,
        imageService,
        maxCostMicros: 100,
        method: {
          definition,
          contentDigest,
          invocation: prepared.invocation,
          invocationDigest: prepared.receipt.resolvedInvocationDigest,
          serviceContextDigest,
          preparation: prepared.receipt,
        },
      });
      expect(editRes.status).toBe(200);
      const edited = decodeGeneralImagePixels((await editRes.json()).pixels)!;
      return { prepared, edited };
    };

    const model = { modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, executionRevision: GENERAL_IMAGE_METHOD_REGION_PREPARATION_MODEL_REVISION };

    // V3 inside ('wall' overlaps person): 0/100 person pixels editable or changed.
    const v3Inside = await runPrepare({
      schema: 'general-image-method-v3', name: 'Wall', purpose: 'Adjust wall', appliesWhen: 'Wall', excludes: '', guidance: '',
      parameters: [], referenceSlots: [],
      artifact: { kind: 'image-service', target: 'region-required', promptParts: [{ kind: 'literal', text: 'Adjust region.' }] },
      regionPreparation: { kind: 'sam-text', model, queryParts: [{ kind: 'literal', text: 'wall' }], matches: 'exactly-one', target: 'inside' },
    }, 0);
    expect(countOverlap(new Uint8Array(Buffer.from(v3Inside.prepared.region.alpha8Base64, 'base64')), personMask)).toBe(0);
    expect(countChangedPersonPixels(v3Inside.edited)).toBe(0);

    // V3 outside ('corner' is disjoint from person, so inverting puts all 100 person pixels inside): 0/100 editable or changed.
    const v3Outside = await runPrepare({
      schema: 'general-image-method-v3', name: 'Outside corner', purpose: 'Adjust outside corner', appliesWhen: 'Corner', excludes: '', guidance: '',
      parameters: [], referenceSlots: [],
      artifact: { kind: 'image-service', target: 'region-required', promptParts: [{ kind: 'literal', text: 'Adjust region.' }] },
      regionPreparation: { kind: 'sam-text', model, queryParts: [{ kind: 'literal', text: 'corner' }], matches: 'exactly-one', target: 'outside' },
    }, 1);
    expect(countOverlap(new Uint8Array(Buffer.from(v3Outside.prepared.region.alpha8Base64, 'base64')), personMask)).toBe(0);
    expect(countChangedPersonPixels(v3Outside.edited)).toBe(0);

    // V5 support-set outside ('corner' group inverted): 0/100 person pixels editable or changed.
    const v5Outside = await runPrepare({
      schema: 'general-image-method-v5', name: 'Support outside corner', purpose: 'Adjust outside corner', appliesWhen: 'Corner', excludes: '', guidance: '',
      parameters: [], referenceSlots: [],
      artifact: { kind: 'image-service', target: 'region-required', promptParts: [{ kind: 'literal', text: 'Adjust region.' }] },
      regionPreparation: { kind: 'sam-support-set', model, groups: [{ name: 'corner', queryParts: [{ kind: 'literal', text: 'corner' }], matches: 'all-complete' }], target: 'outside' },
    }, 2);
    expect(countOverlap(new Uint8Array(Buffer.from(v5Outside.prepared.region.alpha8Base64, 'base64')), personMask)).toBe(0);
    expect(countChangedPersonPixels(v5Outside.edited)).toBe(0);

    // V3 person-class inside ('person'): exception stands, 100/100 person pixels preserved.
    const v3Person = await runPrepare({
      schema: 'general-image-method-v3', name: 'Person', purpose: 'Adjust person', appliesWhen: 'Person', excludes: '', guidance: '',
      parameters: [], referenceSlots: [],
      artifact: { kind: 'image-service', target: 'region-required', promptParts: [{ kind: 'literal', text: 'Adjust region.' }] },
      regionPreparation: { kind: 'sam-text', model, queryParts: [{ kind: 'literal', text: 'person' }], matches: 'exactly-one', target: 'inside' },
    }, 3);
    expect(countOverlap(new Uint8Array(Buffer.from(v3Person.prepared.region.alpha8Base64, 'base64')), personMask)).toBe(100);
  });

  it('Geometry-only person exception (reviewer reproduction): "wall behind the person" unioned with "person" subtracts people (0/100 editable, 0/100 changed)', async () => {
    const { call } = await startFixture();

    const wallBehindRes = await call('region', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-people-policy',
      intentEpoch: 0,
      assets: [source],
      operation: { kind: 'segment', sourceAssetId: source.id, modelId: SAM31_MODEL_ID, prompt: { kind: 'text', text: 'wall behind the person', exemplarBox: null } },
    });
    expect(wallBehindRes.status).toBe(200);
    const wallBehind = parseGeneralImageRegionResult(await wallBehindRes.json())!.regions[0]!;
    // Label contains "person" but only 100/2304 (~4.3%) of its pixels lie on detected people -> subtracted!
    expect(countOverlap(new Uint8Array(Buffer.from(wallBehind.alpha8Base64, 'base64')), personMask)).toBe(0);

    const personRes = await call('region', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-people-policy',
      intentEpoch: 0,
      assets: [source],
      operation: { kind: 'segment', sourceAssetId: source.id, modelId: SAM31_MODEL_ID, prompt: { kind: 'text', text: 'person', exemplarBox: null } },
    });
    expect(personRes.status).toBe(200);
    const personReg = parseGeneralImageRegionResult(await personRes.json())!.regions[0]!;
    expect(countOverlap(new Uint8Array(Buffer.from(personReg.alpha8Base64, 'base64')), personMask)).toBe(100);

    // Union of "wall behind the person" + "person" has only ~4.3% person overlap -> recomputed geometry < 80% -> people subtracted!
    const unionRes = await call('region', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-people-policy',
      intentEpoch: 0,
      assets: [source],
      operation: { kind: 'derive', operation: 'union', regionIds: [wallBehind.id, personReg.id] },
    });
    expect(unionRes.status).toBe(200);
    const unionReg = parseGeneralImageRegionResult(await unionRes.json())!.regions[0]!;
    expect(countOverlap(new Uint8Array(Buffer.from(unionReg.alpha8Base64, 'base64')), personMask)).toBe(0);

    const editRes = await call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-people-policy',
      intentEpoch: 0,
      prompt: 'Repaint the wall.',
      source,
      mask: null,
      targetRegionId: unionReg.id,
      imageService,
      maxCostMicros: 100,
    });
    expect(editRes.status).toBe(200);
    expect(countChangedPersonPixels(decodeGeneralImagePixels((await editRes.json()).pixels)!)).toBe(0);
  });

  it('Geometry-only person exception: half wall / half person (50% < 80%) subtracts people even with a person-worded label, while >= 80% person geometry stands regardless of label', async () => {
    const { call } = await startFixture();

    // 50% wall / 50% person (even when label says "person with wall") -> < 80% -> people subtracted!
    const halfRes = await call('region', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-people-policy',
      intentEpoch: 0,
      assets: [source],
      operation: { kind: 'segment', sourceAssetId: source.id, modelId: SAM31_MODEL_ID, prompt: { kind: 'text', text: 'person with wall', exemplarBox: null } },
    });
    expect(halfRes.status).toBe(200);
    const halfReg = parseGeneralImageRegionResult(await halfRes.json())!.regions[0]!;
    expect(countOverlap(new Uint8Array(Buffer.from(halfReg.alpha8Base64, 'base64')), personMask)).toBe(0);

    // Non-person label ('foreground target') whose geometry is 100% on detected people (>= 80%) -> person-class exception applies!
    const geoPersonRes = await call('region', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-people-policy',
      intentEpoch: 0,
      assets: [source],
      operation: { kind: 'segment', sourceAssetId: source.id, modelId: SAM31_MODEL_ID, prompt: { kind: 'text', text: 'foreground target', exemplarBox: null } },
    });
    expect(geoPersonRes.status).toBe(200);
    const geoPersonReg = parseGeneralImageRegionResult(await geoPersonRes.json())!.regions[0]!;
    expect(countOverlap(new Uint8Array(Buffer.from(geoPersonReg.alpha8Base64, 'base64')), personMask)).toBe(100);

    // 83.3% on detected people (>= 80%) -> person-class exception applies!
    const mostlyRes = await call('region', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-people-policy',
      intentEpoch: 0,
      assets: [source],
      operation: { kind: 'segment', sourceAssetId: source.id, modelId: SAM31_MODEL_ID, prompt: { kind: 'text', text: 'mostly person', exemplarBox: null } },
    });
    expect(mostlyRes.status).toBe(200);
    const mostlyReg = parseGeneralImageRegionResult(await mostlyRes.json())!.regions[0]!;
    expect(countOverlap(new Uint8Array(Buffer.from(mostlyReg.alpha8Base64, 'base64')), personMask)).toBe(100);

    // Person check note still applies via delivery gate when editing the person region.
    const editRes = await call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-people-policy',
      intentEpoch: 0,
      prompt: 'Brighten subject.',
      source,
      mask: null,
      targetRegionId: geoPersonReg.id,
      imageService,
      maxCostMicros: 100,
    });
    expect(editRes.status).toBe(200);
    const editedPixels = (await editRes.json()).pixels;
    expect(countChangedPersonPixels(decodeGeneralImagePixels(editedPixels)!)).toBe(100);
    const prepRes = await call('delivery-gate/prepare', {
      version: gateV1,
      taskId: 'task-people-policy',
      source: { width: W, height: H, rgbaBase64: source.rgbaBase64 },
      productPrompts: [],
    });
    const prepared = parseGeneralImageDeliveryGatePrepareResult(await prepRes.json())!;
    const evalRes = await call('delivery-gate/evaluate', {
      version: gateV2,
      taskId: 'task-people-policy',
      sourceSha256: prepared.sourceSha256,
      promptsSha256: prepared.promptsSha256,
      candidate: editedPixels,
      targetAlpha8Base64: geoPersonReg.alpha8Base64,
    });
    expect(evalRes.status).toBe(200);
    const evaluated = parseGeneralImageDeliveryGateEvaluateResult(await evalRes.json())!;
    expect(evaluated.notes).toContain(GENERAL_IMAGE_DELIVERY_GATE_INCLUDES_PERSON_NOTE);
    expect(generalImageDeliveryGateNoteCopy(GENERAL_IMAGE_DELIVERY_GATE_INCLUDES_PERSON_NOTE)).toBe(GENERAL_IMAGE_DELIVERY_GATE_INCLUDES_PERSON_COPY);
  });

  it('structural guard: worker service contains no label-matching regex or inherited personClassRegionIds for person exception', () => {
    const serviceSource = readFileSync(fileURLToPath(new URL('./service.ts', import.meta.url)), 'utf8');
    expect(serviceSource).not.toContain('PERSON_REGION_CLASS_RE');
    expect(serviceSource).not.toContain('personClassRegionIds');
    expect(serviceSource).toContain('isRegionPersonByGeometry(');
  });

  it('Fail-closed person check (reviewer reproduction): throwing, timed-out, or unavailable person detection returns 422 with exact message, 0 dispatch, 0 reservation', async () => {
    const expectedMessage = "Couldn't check this photo for people, so nothing was sent.";

    // 1) Auxiliary person query throws during /v1/region (wall) -> 422, nothing finalized or dispatched.
    {
      const { call, backend } = await startFixture({ personQueryMode: 'throw' });
      const wallRes = await call('region', {
        version: GENERAL_IMAGE_PROTOCOL,
        taskId: 'task-people-policy',
        intentEpoch: 0,
        assets: [source],
        operation: { kind: 'segment', sourceAssetId: source.id, modelId: SAM31_MODEL_ID, prompt: { kind: 'text', text: 'wall', exemplarBox: null } },
      });
      expect(wallRes.status).toBe(422);
      expect(await wallRes.json()).toMatchObject({
        code: 'people-check-failed',
        dispatch: 'notSent',
        message: expectedMessage,
      });
      expect(backend.imageEdit).not.toHaveBeenCalled();
      await closeService();
    }

    // 2) Auxiliary person query throws on union (wall + corner) via /v1/region-chain -> 422, nothing sent.
    {
      const chainProposal: GeneralImageRegionChainProposal = {
        kind: 'chain',
        explanation: 'Segment wall and corner, then union.',
        steps: [
          {
            id: '$1',
            operation: { kind: 'segment', sourceAssetId: source.id, modelId: SAM31_MODEL_ID, prompt: { kind: 'text', text: 'wall', exemplarBox: null } },
            minCoverage: 0.01, maxCoverage: 0.99, minScore: 0.5, scoreKind: 'detector-confidence',
          },
          {
            id: '$2',
            operation: { kind: 'segment', sourceAssetId: source.id, modelId: SAM31_MODEL_ID, prompt: { kind: 'text', text: 'corner', exemplarBox: null } },
            minCoverage: 0.01, maxCoverage: 0.99, minScore: 0.5, scoreKind: 'detector-confidence',
          },
          {
            id: '$3',
            operation: { kind: 'derive', operation: 'union', regionIds: ['$1', '$2'] },
            minCoverage: 0.01, maxCoverage: 0.99, minScore: null, scoreKind: null,
          },
        ],
        edit: { stepId: '$3', prompt: 'Edit union.' },
      };
      const { call, backend } = await startFixture({ proposal: chainProposal, chainFeature: true, personQueryMode: 'throw' });
      const chainRes = await call('region-chain', {
        version: GENERAL_IMAGE_PROTOCOL,
        taskId: 'task-people-policy',
        intentEpoch: 0,
        assets: [source],
      });
      expect(chainRes.status).toBe(422);
      expect(await chainRes.json()).toMatchObject({
        code: 'people-check-failed',
        dispatch: 'notSent',
        message: expectedMessage,
      });
      expect(backend.imageEdit).not.toHaveBeenCalled();
      await closeService();
    }

    // 3) Timed-out person detection -> 422 with exact message.
    {
      const { call, backend } = await startFixture({ personQueryMode: 'timeout' });
      const res = await call('region', {
        version: GENERAL_IMAGE_PROTOCOL,
        taskId: 'task-people-policy',
        intentEpoch: 0,
        assets: [source],
        operation: { kind: 'segment', sourceAssetId: source.id, modelId: SAM31_MODEL_ID, prompt: { kind: 'text', text: 'wall', exemplarBox: null } },
      });
      expect(res.status).toBe(422);
      expect(await res.json()).toMatchObject({
        code: 'people-check-failed',
        dispatch: 'notSent',
        message: expectedMessage,
      });
      expect(backend.imageEdit).not.toHaveBeenCalled();
      await closeService();
    }

    // 4) Unavailable person detection (text capability missing or SAM3.1 unavailable) -> 422 with exact message.
    for (const mode of ['unavailable-status', 'no-text-capability'] as const) {
      const { call, backend } = await startFixture({ personQueryMode: mode });
      const res = await call('region', {
        version: GENERAL_IMAGE_PROTOCOL,
        taskId: 'task-people-policy',
        intentEpoch: 0,
        assets: [source],
        operation: { kind: 'segment', sourceAssetId: source.id, modelId: SAM31_MODEL_ID, prompt: { kind: 'text', text: 'wall', exemplarBox: null } },
      });
      expect(res.status).toBe(422);
      expect(await res.json()).toMatchObject({
        code: 'people-check-failed',
        dispatch: 'notSent',
        message: expectedMessage,
      });
      expect(backend.imageEdit).not.toHaveBeenCalled();
      await closeService();
    }
  });

  it('Fail-closed person check: user-drawn mask and user-pointed (/v1/sam/segment) exceptions still succeed when person detection fails', async () => {
    const userMaskRgba = new Uint8Array(W * H * 4);
    for (let i = 0; i < wallMask.length; i += 1) userMaskRgba[i * 4 + 3] = wallMask[i]!;
    const userMask = { id: 'mask', name: 'Drawn', role: 'mask' as const, ...encodeGeneralImagePixels(W, H, userMaskRgba)! };
    const { call, backend } = await startFixture({
      personQueryMode: 'throw',
      extraAssets: [{ id: userMask.id, name: userMask.name, role: 'mask', width: W, height: H }],
    });

    // 1) User-pointed region via /v1/sam/segment needs no auxiliary person detection -> 200.
    const pointedRes = await call('sam/segment', {
      version: SAM_SELECTION_VERSION,
      requestId: 'user-point-failclosed',
      source: { width: W, height: H, rgbaBase64: source.rgbaBase64, sha256: 'a'.repeat(64) },
      prompts: { foreground: [[0.5, 0.5]], background: [], box: null },
    });
    expect(pointedRes.status).toBe(200);

    // 2) User-drawn mask on /v1/image-edit with explicit maskOrigin: 'person' needs no auxiliary person detection -> 200.
    const editRes = await call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-people-policy',
      intentEpoch: 0,
      prompt: 'Edit user-drawn area.',
      source,
      mask: userMask,
      maskOrigin: 'person',
      imageService,
      maxCostMicros: 100,
    });
    expect(editRes.status).toBe(200);
    expect(backend.imageEdit).toHaveBeenCalledTimes(1);
  });

  it.each(['detected', 'missing', 'covers mark'] as const)('keeps a protected locker foot off the paid mark even when the locker mask is %s', async quality => {
    const mark = makeRect(27, 28, 49, 48);
    const rgba = new Uint8Array(W * H * 4);
    mark.forEach((alpha, index) => { rgba[index * 4 + 3] = alpha; });
    const mask = { id: 'mask', name: 'Drawn', role: 'mask' as const, ...encodeGeneralImagePixels(W, H, rgba)! };
    const goal = 'Use the image service to replace the small corner logo in the marked bottom-right area with a small red five-point star. Leave the locker and the rest unchanged.';
    const { call, backend } = await startFixture({
      goal, lockerMask: quality === 'covers mark' ? wallMask : quality === 'detected' ? personMask : undefined,
      extraAssets: [{ id: mask.id, name: mask.name, role: mask.role, width: W, height: H }],
    });
    const result = await call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-people-policy', intentEpoch: 0,
      prompt: 'Replace the corner logo with a red star.',
      source, mask, maskOrigin: 'person', imageService, maxCostMicros: 100,
    });
    if (quality !== 'detected') {
      expect(result.status).toBe(422);
      expect(await result.json()).toMatchObject({ dispatch: 'notSent', reason: 'protected-product-check-failed' });
      expect(backend.imageEdit).not.toHaveBeenCalled();
      return;
    }
    expect(result.status, await result.clone().text()).toBe(200);
    const output = decodeGeneralImagePixels((await result.json()).pixels)!;
    const overlap = (30 * W + 30) * 4;
    expect(output.slice(overlap, overlap + 4)).toEqual(sourceBytes.slice(overlap, overlap + 4));
    const outbound = vi.mocked(backend.imageEdit).mock.calls[0]![0];
    const outboundMask = decodeGeneralImagePixels(outbound.mask!)!;
    expect(outboundMask[overlap + 3]).toBe(0);
    expect(outboundMask[(30 * W + 34) * 4 + 3]).toBe(0);
    const logo = (40 * W + 40) * 4;
    expect(outboundMask[logo + 3]).toBe(255);
    expect(output[logo]).not.toBe(sourceBytes[logo]);
    for (let index = 0; index < mark.length; index++) {
      expect(output[index * 4 + 3]).toBe(sourceBytes[index * 4 + 3]);
      if (!mark[index] || personMask[index]) {
        const start = index * 4;
        expect(output.subarray(start, start + 4)).toEqual(sourceBytes.subarray(start, start + 4));
      }
    }
  });

  it.each(['Adjust the wall colour', 'Add a floor contact shadow'])('keeps finding-scoped repairs off people for %s and fails closed when person detection fails', async goal => {
    const { call, backend, runner, setPersonQueryThrows } = await startFixture({ goal });
    // Segment adjacent wall (x=12..24, y=24..34), touching left edge of PERSON_RECT (x=24..34, y=24..34).
    const segRes = await call('region', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-people-policy',
      intentEpoch: 0,
      assets: [source],
      operation: { kind: 'segment', sourceAssetId: 'source', modelId: SAM31_MODEL_ID, prompt: { kind: 'text', text: 'adjacent wall', exemplarBox: null } },
    });
    expect(segRes.status).toBe(200);
    const adjRegion = parseGeneralImageRegionResult(await segRes.json())!.regions[0]!;
    const adjAlpha = new Uint8Array(Buffer.from(adjRegion.alpha8Base64, 'base64'));
    const adjMaskRgba = new Uint8Array(W * H * 4);
    for (let i = 0; i < adjAlpha.length; i += 1) if (adjAlpha[i]) adjMaskRgba[i * 4 + 3] = 255;
    const adjMaskPixels = encodeGeneralImagePixels(W, H, adjMaskRgba)!;

    // Produce a Python parent candidate inside adjRegion.
    const parentBytes = new Uint8Array(sourceBytes);
    for (let i = 0; i < adjAlpha.length; i += 1) {
      if (!adjAlpha[i]) continue;
      parentBytes[i * 4] = Math.min(255, parentBytes[i * 4]! + 15);
    }
    const parentPixels = encodeGeneralImagePixels(W, H, parentBytes)!;
    vi.mocked(runner.experiment).mockResolvedValueOnce({ kind: 'candidate', pixels: parentPixels, report: { summary: 'Draft', measurements: {} } });
    const expRes = await call('experiment', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-people-policy',
      intentEpoch: 0,
      program: 'def edit(images, context): pass',
      assets: [source],
      targetRegionId: adjRegion.id,
    });
    expect(expRes.status).toBe(200);
    const workingOutput = (await expRes.json()).workingOutput as GeneralImageWorkingOutputProof;

    // Critic returns revise so repair-input/activate issues a finding-scoped repair activation.
    vi.mocked(backend.propose).mockImplementationOnce(async req => ({
      proposal: { kind: 'critique', verdict: 'revise', summary: 'Seam needs shadow', issues: ['Extend seam'], metRequirementIds: [], unmetRequirementIds: ['req-1'] },
      receipt: { taskId: req.taskId, intentEpoch: req.intentEpoch, policyId: policy.policyId, route: 'critic', model: 'critic', reservedMicros: 100, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } },
    }));
    const revRes = await call('turn', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-people-policy',
      intentEpoch: 0,
      role: 'critic',
      routingPolicyId: policy.policyId,
      routing: { route: 'critic', reason: 'critic' },
      maxModelCostMicros: 5_000_000,
      planAllowed: false,
      goal,
      assets: [{ id: source.id, name: source.name, role: source.role, width: W, height: H }],
      journal: [],
      previews: [await createGeneralImagePreview(source, 'source', 'source'), await createGeneralImagePreview(parentPixels, 'candidate', 'candidate')],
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
      requirements: [{ id: 'req-1', text: 'Adjust wall' }],
      step: 2,
      workingReview: { outputId: workingOutput.outputId, scopeDigest: workingOutput.scopeDigest, candidate: parentPixels },
      repairReviewVersion: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA,
    });
    expect(revRes.status).toBe(200);
    const receipt = (await revRes.json()).workingRepairReview as GeneralImageRepairReviewReceipt;
    const actReq: GeneralImageRepairActivationRequest = {
      version: GENERAL_IMAGE_PROTOCOL,
      purpose: 'reviewed-repair',
      taskId: 'task-people-policy',
      intentEpoch: 0,
      outputId: workingOutput.outputId,
      reviseReviewId: receipt.reviseReviewId,
      reviewSequence: receipt.reviewSequence,
      selectionRevision: 1,
      scopeDigest: workingOutput.scopeDigest,
      sourceSha256: workingOutput.sourceSha256,
      protectionMaskSha256: workingOutput.protectionMaskSha256,
      serviceContextDigest: workingOutput.serviceContextDigest!,
      effectiveMaskSha256: workingOutput.effectiveMaskSha256,
      width: W,
      height: H,
      goal,
      userDirections: [],
      requirements: [{ id: 'req-1', text: 'Adjust wall' }],
    };
    const actRes = await call('repair-input/activate', actReq);
    expect(actRes.status).toBe(200);
    const { activationId } = await actRes.json() as { activationId: string };

    // Expanded seam box overlaps PERSON_RECT (x=24..34, y=24..34) and outwardPx=10 dilates adjMask right over the person.
    const overlappingBox = { x: 14, y: 24, width: 16, height: 10 };
    const repairEditRes = await call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-people-policy',
      intentEpoch: 0,
      prompt: 'Extend the wall seam shadow.',
      source,
      mask: null,
      imageService,
      maxCostMicros: 100,
      targetRects: [overlappingBox],
      repairInput: {
        purpose: 'reviewed-repair',
        activationId,
        selectionRevision: 1,
        scopeDigest: workingOutput.scopeDigest,
        pixels: parentPixels,
        footprint: {
          kind: 'finding-scoped',
          base: { kind: 'retained-mask', pixels: adjMaskPixels },
          boxes: [overlappingBox],
          outwardPx: 10,
        },
      },
    });
    expect(repairEditRes.status).toBe(200);
    const repairBody = await repairEditRes.json() as { pixels: { width: number; height: number; rgbaBase64: string } };
    expect(backend.imageEdit).toHaveBeenCalledTimes(1);
    const dispatched = vi.mocked(backend.imageEdit).mock.calls[0]![0];
    // Dispatched mask must exclude PERSON_RECT (x=24..34, y=24..34) plus 4 px margin (x=20..37, y=20..37).
    const dispatchedMask = decodeGeneralImagePixels(dispatched.mask!)!;
    for (let y = 20; y < 38; y += 1) {
      for (let x = 20; x < 38; x += 1) {
        expect(dispatchedMask[(y * W + x) * 4 + 3], `dispatched repair mask (${x},${y})`).toBe(0);
      }
    }
    // Dispatched targetRects must be trimmed clear of PERSON_RECT + 4 px margin (x < 20).
    for (const rect of dispatched.targetRects ?? []) {
      expect(rect.x + rect.width).toBeLessThanOrEqual(20);
    }
    // Returned pixels keep every person pixel bit-identical.
    const repaired = decodeGeneralImagePixels(repairBody.pixels)!;
    expect(countChangedPersonPixels(repaired)).toBe(0);
    const outsidePersonMargin = (29 * W + 19) * 4;
    expect(dispatchedMask[outsidePersonMargin + 3]).toBe(255);
    const red = repaired[outsidePersonMargin]!;
    if (goal === 'Add a floor contact shadow') {
      expect(Math.abs(red - parentBytes[outsidePersonMargin]!)).toBeLessThanOrEqual(3);
    } else {
      expect(red).toBe(sourceBytes[outsidePersonMargin]! + 30);
    }

    // Fail-closed check: if person detection fails during a finding-scoped repair (no cached person mask), return 422 people-check-failed with 0 dispatch.
    await closeService();
    const f2 = await startFixture({ goal, personQueryMode: 'throw' });
    vi.mocked(f2.runner.experiment).mockResolvedValueOnce({ kind: 'candidate', pixels: parentPixels, report: { summary: 'Draft', measurements: {} } });
    const exp2 = await f2.call('experiment', { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-people-policy', intentEpoch: 0, program: 'def edit(images, context): pass', assets: [source] });
    expect(exp2.status).toBe(200);
    const out2 = (await exp2.json()).workingOutput as GeneralImageWorkingOutputProof;
    vi.mocked(f2.backend.propose).mockImplementationOnce(async req => ({
      proposal: { kind: 'critique', verdict: 'revise', summary: 'Seam needs shadow', issues: ['Extend seam'], metRequirementIds: [], unmetRequirementIds: ['req-1'] },
      receipt: { taskId: req.taskId, intentEpoch: req.intentEpoch, policyId: policy.policyId, route: 'critic', model: 'critic', reservedMicros: 100, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } },
    }));
    const rev2 = await f2.call('turn', {
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-people-policy', intentEpoch: 0, role: 'critic', routingPolicyId: policy.policyId,
      routing: { route: 'critic', reason: 'critic' }, maxModelCostMicros: 5_000_000, planAllowed: false, goal,
      assets: [{ id: source.id, name: source.name, role: source.role, width: W, height: H }], journal: [],
      previews: [await createGeneralImagePreview(source, 'source', 'source'), await createGeneralImagePreview(parentPixels, 'candidate', 'candidate')],
      feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 8, remainingInspections: 4,
      observations: [], userDirections: [], imageServicesAllowed: true, imageService, maxImageCostMicros: 500,
      requirements: [{ id: 'req-1', text: 'Adjust wall' }], step: 2,
      workingReview: { outputId: out2.outputId, scopeDigest: out2.scopeDigest, candidate: parentPixels },
      repairReviewVersion: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA,
    });
    expect(rev2.status).toBe(200);
    const receipt2 = (await rev2.json()).workingRepairReview as GeneralImageRepairReviewReceipt;
    const act2 = await f2.call('repair-input/activate', { ...actReq, outputId: out2.outputId, reviseReviewId: receipt2.reviseReviewId, reviewSequence: receipt2.reviewSequence, scopeDigest: out2.scopeDigest, effectiveMaskSha256: out2.effectiveMaskSha256 });
    expect(act2.status).toBe(200);
    const { activationId: activationId2 } = await act2.json() as { activationId: string };
    const failClosedRes = await f2.call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-people-policy',
      intentEpoch: 0,
      prompt: 'Extend the wall seam shadow.',
      source,
      mask: null,
      imageService,
      maxCostMicros: 100,
      targetRects: [overlappingBox],
      repairInput: {
        purpose: 'reviewed-repair',
        activationId: activationId2,
        selectionRevision: 1,
        scopeDigest: out2.scopeDigest,
        pixels: parentPixels,
        footprint: {
          kind: 'finding-scoped',
          base: { kind: 'task-permission' },
          boxes: [overlappingBox],
          outwardPx: 6,
        },
      },
    });
    expect(failClosedRes.status).toBe(422);
    expect(await failClosedRes.json()).toMatchObject({ reason: 'people-check-failed', dispatch: 'notSent' });
    expect(f2.backend.imageEdit).not.toHaveBeenCalled();
    void setPersonQueryThrows;
  });
});
