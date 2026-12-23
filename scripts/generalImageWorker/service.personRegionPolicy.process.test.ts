import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { GENERAL_IMAGE_METHOD_REGION_PREPARATION_MODEL_REVISION, type GeneralImageMethodRegionPreparationResult } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_MARKED_PHOTO_FEATURE, GENERAL_IMAGE_MARKED_PHOTO_HEADER, GENERAL_IMAGE_PROTOCOL, GENERAL_IMAGE_REGION_CHAIN_FEATURE, type GeneralImageModelRequest, type GeneralImageModelTurnResult, type GeneralImageProposal } from '@/lib/automation/generalImage/types';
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
  return { call, statusUrl: `http://127.0.0.1:${port}/v1/status`, sam31, backend, runner, setPersonQueryThrows: (value: boolean) => { personQueryShouldThrow = value; } };
}

describe('people in auto-derived vs person-class vs user-pointed/drawn regions', () => {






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



  it('structural guard: worker service contains no label-matching regex or inherited personClassRegionIds for person exception', () => {
    const serviceSource = readFileSync(fileURLToPath(new URL('./service.ts', import.meta.url)), 'utf8');
    expect(serviceSource).not.toContain('PERSON_REGION_CLASS_RE');
    expect(serviceSource).not.toContain('personClassRegionIds');
    expect(serviceSource).toContain('isRegionPersonByGeometry(');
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

  it('gives the image service the photo behind the marked share its page sent, and says that it can', async () => {
    const rgba = new Uint8Array(W * H * 4);
    cornerMask.forEach((alpha, index) => { rgba[index * 4 + 3] = alpha; });
    const mask = { id: 'mask', name: 'Drawn', role: 'mask' as const, ...encodeGeneralImagePixels(W, H, rgba)! };
    const { call, backend, statusUrl } = await startFixture({ extraAssets: [{ id: mask.id, name: mask.name, role: 'mask', width: W, height: H }] });
    expect((await fetch(statusUrl, { headers: { Origin: origin, Authorization: `Bearer ${token}` } })).headers.get(GENERAL_IMAGE_MARKED_PHOTO_HEADER)).toBe(GENERAL_IMAGE_MARKED_PHOTO_FEATURE);
    const result = await call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-people-policy', intentEpoch: 0, prompt: 'Edit the corner.', source, mask, maskOrigin: 'person', imageService, maxCostMicros: 100, markedPhotoShare: 0.5,
    });
    expect(result.status, await result.clone().text()).toBe(200);
    const outbound = vi.mocked(backend.imageEdit).mock.calls[0]![0];
    expect(outbound.markedPhoto).toMatchObject({ share: 0.5, transform: null, photo: { rgbaBase64: source.rgbaBase64 } });
    expect(outbound).not.toHaveProperty('markedPhotoShare');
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

  it.each(['Adjust the wall colour', 'Add a floor contact shadow'])('refuses retired ordinary /v1/experiment path for %s before any runner or image dispatch', async goal => {
    const { call, backend, runner } = await startFixture({ goal });
    const expRes = await call('experiment', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-people-policy',
      intentEpoch: 0,
      program: 'def edit(images, context): pass',
      assets: [source],
    });
    expect(expRes.status).toBe(410);
    expect(await expRes.json()).toEqual({ code: 'experiment-path-retired' });
    expect(runner.experiment).not.toHaveBeenCalled();
    expect(backend.imageEdit).not.toHaveBeenCalled();
  });
});
