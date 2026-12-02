import { createHash } from 'node:crypto';
import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageWorkerService, type GeneralImageComputeRunner, type GeneralImageWorkerBackend, type GeneralImageWorkerService } from './service';
import {
  extractSamePhotoCropRgba,
  GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE,
} from '@/lib/automation/generalImage/approvedReferences';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageModelRequest,
  type GeneralImageServiceRequest,
} from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';

const ORIGIN = 'http://127.0.0.1:38481';
const TOKEN = 'a'.repeat(64);
const descriptor = {
  provider: 'gemini',
  model: 'gemini-nano-banana-2.1',
  maxCostMicrosPerCall: 1_500_000,
  executionRevision: 'gemini-image-jpeg-full-frame-auto-v4',
} as const;

function solid(id: string, role: 'source' | 'mask' | 'reference', rgba: readonly [number, number, number, number]): GeneralImageAsset {
  const bytes = new Uint8Array(4 * 4 * 4);
  for (let i = 0; i < bytes.length; i += 4) {
    bytes[i] = rgba[0];
    bytes[i + 1] = rgba[1];
    bytes[i + 2] = rgba[2];
    bytes[i + 3] = rgba[3];
  }
  return { id, name: `${id}.png`, role, ...encodeGeneralImagePixels(4, 4, bytes)! };
}

function sha256OfSolid(rgba: readonly [number, number, number, number]): string {
  const bytes = new Uint8Array(4 * 4 * 4);
  for (let i = 0; i < bytes.length; i += 4) {
    bytes[i] = rgba[0];
    bytes[i + 1] = rgba[1];
    bytes[i + 2] = rgba[2];
    bytes[i + 3] = rgba[3];
  }
  return createHash('sha256').update(bytes).digest('hex');
}

const services: GeneralImageWorkerService[] = [];
afterEach(async () => {
  while (services.length) {
    await services.pop()!.close();
  }
});

describe('generalImageWorker /v1/image-edit approvedReference verification (ADR 0164)', () => {
  it('forwards disclosed approvedReference with verified digest through service -> backend and refuses undisclosed or tampered digests fail-closed', async () => {
    const source = solid('source', 'source', [80, 80, 80, 255]);
    const maskBytes = new Uint8Array(4 * 4 * 4);
    for (let i = 0; i < 8; i += 1) {
      maskBytes[i * 4] = 255;
      maskBytes[i * 4 + 1] = 255;
      maskBytes[i * 4 + 2] = 255;
      maskBytes[i * 4 + 3] = 255;
    }
    const mask: GeneralImageAsset = { id: 'mask', name: 'Mask', role: 'mask', ...encodeGeneralImagePixels(4, 4, maskBytes)! };
    const refRgba: readonly [number, number, number, number] = [25, 50, 75, 255];
    const refAsset = solid('ref-locker', 'reference', refRgba);
    const refDigest = sha256OfSolid(refRgba);
    const edited = solid('edited', 'source', [120, 120, 120, 255]);
    const received: GeneralImageServiceRequest[] = [];

    const backend: GeneralImageWorkerBackend = {
      status: vi.fn<GeneralImageWorkerBackend['status']>(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'worker-approved-ref-svc',
        runtime: 'ready',
        provider: 'openai',
        model: GENERAL_IMAGE_TEST_POLICY.routine.model,
        providerReady: true,
        modelRouting: GENERAL_IMAGE_TEST_POLICY,
        imageService: descriptor,
      })),
      propose: vi.fn<GeneralImageWorkerBackend['propose']>(async req => ({
        ...generalImageTestTurn(req, req.imageServicesAllowed ? {
          kind: 'image-edit',
          prompt: 'Make glass look real.',
          sourceAssetId: 'source',
          maskAssetId: 'mask',
          explanation: 'Edit glass.',
        } : { kind: 'experiment', program: 'def edit(images, context):\n    return images["source"]', explanation: 'Try the local relight.' }),
        receipt: {
          taskId: req.taskId,
          intentEpoch: req.intentEpoch,
          policyId: GENERAL_IMAGE_TEST_POLICY.policyId,
          route: req.routing.route,
          model: GENERAL_IMAGE_TEST_POLICY[req.routing.route].model,
          reservedMicros: GENERAL_IMAGE_TEST_POLICY[req.routing.route].maxCostMicrosPerCall,
          usage: { inputTokens: 10, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 },
        },
      })),
      imageEdit: vi.fn(async req => {
        received.push(req);
        return {
          pixels: { width: edited.width, height: edited.height, rgbaBase64: edited.rgbaBase64 },
          summary: 'Updated glass.',
          measurements: {},
          chargedMicros: descriptor.maxCostMicrosPerCall,
          costStatus: 'upper-bound' as const,
        };
      }),
    };
    const runner: GeneralImageComputeRunner = {
      available: async () => true,
      experiment: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };

    const port = await new Promise<number>((resolve, reject) => {
      const probe = createServer();
      probe.once('error', reject);
      probe.listen(0, '127.0.0.1', () => {
        const address = probe.address();
        if (!address || typeof address === 'string') return reject(new Error('Port unavailable.'));
        probe.close(() => resolve(address.port));
      });
    });
    const service = createGeneralImageWorkerService({ backend, runner, origin: ORIGIN, token: TOKEN, port });
    services.push(service);
    await service.listen();

    const call = (path: string, body: unknown = null) => fetch(`http://127.0.0.1:${port}/v1/${path}`, {
      method: body === null ? 'GET' : 'POST',
      headers: {
        Origin: ORIGIN,
        Authorization: `Bearer ${TOKEN}`,
        ...(body === null ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === null ? null : JSON.stringify(body),
    });

    // Open a task grant via /v1/turn first.
    const modelRequest = {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-ref-1',
      intentEpoch: 0,
      role: 'planner',
      routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId,
      routing: { route: 'routine', reason: 'routine' },
      maxModelCostMicros: 1_500_000,
      planAllowed: false,
      goal: 'Make glass look real',
      assets: [
        { id: 'source', name: 'source.png', role: 'source', width: 4, height: 4 },
        { id: 'mask', name: 'Mask', role: 'mask', width: 4, height: 4 },
        { id: refAsset.id, name: refAsset.name, role: 'reference', width: 4, height: 4 },
      ],
      journal: [],
      previews: [],
      feedback: '',
      previousProgram: null,
      shareEvidence: false,
      remainingExperiments: 4,
      remainingInspections: 2,
      observations: [],
      userDirections: [],
      imageServicesAllowed: true,
      imageService: descriptor,
      maxImageCostMicros: 4_500_000,
      requirements: [{ id: 'req-1', text: 'Make glass look real', status: 'open' }],
      step: 1,
    } satisfies GeneralImageModelRequest;
    expect((await call('turn', modelRequest)).status).toBe(200);
    expect(vi.mocked(backend.propose).mock.calls.at(-1)?.[0].imageServicesAllowed).toBe(true);

    // 1. Disclosed approvedReference with matching digest succeeds and reaches backend intact.
    const okRes = await call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-ref-1',
      intentEpoch: 0,
      prompt: 'Make glass look real.',
      source,
      mask,
      maskOrigin: 'person',
      imageService: descriptor,
      maxCostMicros: 1_500_000,
      approvedReference: {
        asset: refAsset,
        purpose: GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE,
        disclosed: true,
        pixelSha256: refDigest,
      },
      approvedReferenceDigests: [refDigest],
    });
    expect(okRes.status).toBe(200);
    expect(received).toHaveLength(1);
    expect(received[0]!.approvedReference?.disclosed).toBe(true);
    expect(received[0]!.approvedReference?.asset.id).toBe(refAsset.id);
    expect(received[0]!.approvedReferenceDigests).toEqual([refDigest]);

    // 2. Undisclosed approvedReference (disclosed: false) fails closed before backend.imageEdit.
    const undisclosedRes = await call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-ref-1',
      intentEpoch: 0,
      prompt: 'Make glass look real.',
      source,
      mask,
      maskOrigin: 'person',
      imageService: descriptor,
      maxCostMicros: 1_500_000,
      approvedReference: {
        asset: refAsset,
        purpose: GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE,
        disclosed: false,
        pixelSha256: refDigest,
      },
      approvedReferenceDigests: [refDigest],
    });
    expect(undisclosedRes.status).toBe(409);
    expect(received).toHaveLength(1);

    // 3. Tampered digest fails closed on the worker before backend.imageEdit is called.
    const wrongDigest = 'f'.repeat(64);
    const tamperedRes = await call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-ref-1',
      intentEpoch: 0,
      prompt: 'Make glass look real.',
      source,
      mask,
      maskOrigin: 'person',
      imageService: descriptor,
      maxCostMicros: 1_500_000,
      approvedReference: {
        asset: refAsset,
        purpose: GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE,
        disclosed: true,
        pixelSha256: wrongDigest,
      },
      approvedReferenceDigests: [wrongDigest],
    });
    expect(tamperedRes.status).toBe(422);
    expect(await tamperedRes.json()).toMatchObject({ kind: 'input', dispatch: 'notSent' });
    expect(received).toHaveLength(1);
  });

  it('forwards host-verified samePhotoReference on cropOnly: true through service -> backend and rejects cross-photo or tampered digests fail-closed', async () => {
    const sourceBytes = new Uint8Array(8 * 8 * 4);
    const maskBytes = new Uint8Array(8 * 8 * 4);
    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < 8; x += 1) {
        const off = (y * 8 + x) * 4;
        sourceBytes.set([40 + x * 12, 60 + y * 10, 90, 255], off);
        if (x >= 4 && y >= 4) maskBytes.set([255, 255, 255, 255], off);
      }
    }
    const source: GeneralImageAsset = { id: 'source', name: 'source.png', role: 'source', ...encodeGeneralImagePixels(8, 8, sourceBytes)! };
    const mask: GeneralImageAsset = { id: 'mask', name: 'Mask', role: 'mask', ...encodeGeneralImagePixels(8, 8, maskBytes)! };
    const rect = { x: 0, y: 0, width: 4, height: 4 };
    const extracted = extractSamePhotoCropRgba(sourceBytes, 8, 8, rect)!;
    const samePhotoAsset: GeneralImageAsset = {
      id: 'same-photo-crop',
      name: 'same-photo-crop.png',
      role: 'reference',
      ...encodeGeneralImagePixels(extracted.width, extracted.height, extracted.data)!,
    };
    const sourceDigest = createHash('sha256').update(sourceBytes).digest('hex');
    const cropDigest = createHash('sha256').update(extracted.data).digest('hex');
    const foreignBytes = new Uint8Array(4 * 4 * 4).fill(200);
    for (let i = 3; i < foreignBytes.length; i += 4) foreignBytes[i] = 255;
    const foreignAsset: GeneralImageAsset = {
      id: 'foreign-crop',
      name: 'foreign.png',
      role: 'reference',
      ...encodeGeneralImagePixels(4, 4, foreignBytes)!,
    };
    const foreignDigest = createHash('sha256').update(foreignBytes).digest('hex');
    const received: GeneralImageServiceRequest[] = [];

    const backend: GeneralImageWorkerBackend = {
      status: vi.fn<GeneralImageWorkerBackend['status']>(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'worker-same-photo-ref-svc',
        runtime: 'ready',
        provider: 'openai',
        model: GENERAL_IMAGE_TEST_POLICY.routine.model,
        providerReady: true,
        modelRouting: GENERAL_IMAGE_TEST_POLICY,
        imageService: descriptor,
      })),
      propose: vi.fn<GeneralImageWorkerBackend['propose']>(async req => ({
        ...generalImageTestTurn(req, {
          kind: 'image-edit',
          prompt: 'Reconstruct the panel surface.',
          sourceAssetId: 'source',
          maskAssetId: 'mask',
          explanation: 'Clean plate.',
        }),
        receipt: {
          taskId: req.taskId,
          intentEpoch: req.intentEpoch,
          policyId: GENERAL_IMAGE_TEST_POLICY.policyId,
          route: req.routing.route,
          model: GENERAL_IMAGE_TEST_POLICY[req.routing.route].model,
          reservedMicros: GENERAL_IMAGE_TEST_POLICY[req.routing.route].maxCostMicrosPerCall,
          usage: { inputTokens: 10, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 },
        },
      })),
      imageEdit: vi.fn(async req => {
        received.push(req);
        return {
          pixels: { width: source.width, height: source.height, rgbaBase64: source.rgbaBase64 },
          summary: 'Clean plate received.',
          measurements: {},
          chargedMicros: 150_000,
          costStatus: 'upper-bound' as const,
        };
      }),
    };
    const runner: GeneralImageComputeRunner = {
      available: async () => true,
      experiment: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    const port = await new Promise<number>((resolve, reject) => {
      const probe = createServer();
      probe.once('error', reject);
      probe.listen(0, '127.0.0.1', () => {
        const address = probe.address();
        if (!address || typeof address === 'string') return reject(new Error('Port unavailable.'));
        probe.close(() => resolve(address.port));
      });
    });
    const service = createGeneralImageWorkerService({ backend, runner, origin: ORIGIN, token: TOKEN, port });
    services.push(service);
    await service.listen();

    const call = (path: string, body: unknown = null) => fetch(`http://127.0.0.1:${port}/v1/${path}`, {
      method: body === null ? 'GET' : 'POST',
      headers: {
        Origin: ORIGIN,
        Authorization: `Bearer ${TOKEN}`,
        ...(body === null ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === null ? null : JSON.stringify(body),
    });

    const modelRequest = {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-same-photo-1',
      intentEpoch: 0,
      role: 'planner',
      routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId,
      routing: { route: 'routine', reason: 'routine' },
      maxModelCostMicros: 1_500_000,
      planAllowed: false,
      goal: 'Reconstruct panel surface',
      assets: [
        { id: 'source', name: 'source.png', role: 'source', width: 8, height: 8 },
        { id: 'mask', name: 'Mask', role: 'mask', width: 8, height: 8 },
      ],
      journal: [],
      previews: [],
      feedback: '',
      previousProgram: null,
      shareEvidence: false,
      remainingExperiments: 4,
      remainingInspections: 2,
      observations: [],
      userDirections: [],
      imageServicesAllowed: true,
      imageService: descriptor,
      maxImageCostMicros: 1_500_000,
      requirements: [{ id: 'req-1', text: 'Reconstruct panel surface', status: 'open' }],
      step: 1,
    } satisfies GeneralImageModelRequest;
    expect((await call('turn', modelRequest)).status).toBe(200);

    const baseBody = {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-same-photo-1',
      intentEpoch: 0,
      prompt: 'Reconstruct panel surface.',
      source,
      mask,
      maskOrigin: 'person' as const,
      imageService: descriptor,
      cropOnly: true as const,
      quality: 'low' as const,
      patchKind: 'remove' as const,
      maxCostMicros: 150_000,
    };

    // 1. Valid same-photo crop passes service verification and reaches backend intact.
    const okRes = await call('image-edit', {
      ...baseBody,
      samePhotoReference: {
        rect,
        asset: samePhotoAsset,
        sourcePixelSha256: sourceDigest,
        pixelSha256: cropDigest,
      },
    });
    expect(okRes.status).toBe(200);
    expect(received).toHaveLength(1);
    expect(received[0]!.cropOnly).toBe(true);
    expect(received[0]!.samePhotoReference?.pixelSha256).toBe(cropDigest);
    expect(received[0]!.samePhotoReference?.sourcePixelSha256).toBe(sourceDigest);

    // 2. Cross-photo pixels fail closed at HTTP 422 before backend.imageEdit.
    const crossPhotoRes = await call('image-edit', {
      ...baseBody,
      samePhotoReference: {
        rect,
        asset: foreignAsset,
        sourcePixelSha256: sourceDigest,
        pixelSha256: foreignDigest,
      },
    });
    expect(crossPhotoRes.status).toBe(422);
    expect(await crossPhotoRes.json()).toMatchObject({ kind: 'input', dispatch: 'notSent' });
    expect(received).toHaveLength(1);

    // 3. Mismatched sourcePixelSha256 fails closed at HTTP 422 before backend.imageEdit.
    const badSourceRes = await call('image-edit', {
      ...baseBody,
      samePhotoReference: {
        rect,
        asset: samePhotoAsset,
        sourcePixelSha256: 'e'.repeat(64),
        pixelSha256: cropDigest,
      },
    });
    expect(badSourceRes.status).toBe(422);
    expect(await badSourceRes.json()).toMatchObject({ kind: 'input', dispatch: 'notSent' });
    expect(received).toHaveLength(1);

    // 4. Cross-photo approvedReference on cropOnly: true is still refused before backend.imageEdit.
    const approvedOnCropRes = await call('image-edit', {
      ...baseBody,
      approvedReference: {
        asset: foreignAsset,
        purpose: GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE,
        disclosed: true,
        pixelSha256: foreignDigest,
      },
    });
    expect(approvedOnCropRes.status).toBe(409);
    expect(received).toHaveLength(1);
  });
});
