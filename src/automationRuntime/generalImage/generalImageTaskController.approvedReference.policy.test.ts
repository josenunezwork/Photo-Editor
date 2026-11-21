import { describe, expect, it, vi } from 'vitest';
import { createGeneralImageTaskController } from './generalImageTaskController';
import { GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE } from '@/lib/automation/generalImage/approvedReferences';
import { createGeneralImageWorkerClient, GENERAL_IMAGE_UNSENDABLE_REQUEST_MESSAGE } from '@/lib/automation/generalImage/client';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageServiceRequest } from '@/lib/automation/generalImage/protocol';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageCanvasPort,
  type GeneralImageModelRequest,
  type GeneralImageModelTurnResult,
  type GeneralImageServiceRequest,
  type GeneralImageServiceResult,
  type GeneralImageWorkerPort,
  type GeneralImageWorkerStatus,
} from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';

function solidAsset(
  id: string,
  name: string,
  role: 'source' | 'mask' | 'reference',
  width: number,
  height: number,
  rgba: readonly [number, number, number, number],
): GeneralImageAsset {
  const bytes = new Uint8Array(width * height * 4);
  for (let offset = 0; offset < bytes.length; offset += 4) {
    bytes[offset] = rgba[0];
    bytes[offset + 1] = rgba[1];
    bytes[offset + 2] = rgba[2];
    bytes[offset + 3] = rgba[3];
  }
  return { id, name, role, ...encodeGeneralImagePixels(width, height, bytes)! };
}

function partialMask(width: number, height: number, singlePane = false): GeneralImageAsset {
  const bytes = new Uint8Array(width * height * 4);
  const maskHeight = singlePane ? Math.floor(height / 2) : height;
  for (let y = 0; y < maskHeight; y += 1) {
    for (let x = 0; x < Math.max(1, Math.floor(width / 2)); x += 1) {
      const off = (y * width + x) * 4;
      bytes[off] = 255;
      bytes[off + 1] = 255;
      bytes[off + 2] = 255;
      bytes[off + 3] = 255;
    }
  }
  return { id: 'mask', name: 'Mask', role: 'mask', ...encodeGeneralImagePixels(width, height, bytes)! };
}

function geminiStatus(): GeneralImageWorkerStatus {
  return {
    version: GENERAL_IMAGE_PROTOCOL,
    workerId: 'worker-approved-ref',
    runtime: 'ready',
    provider: 'codex-cli',
    model: 'gpt-6.2-sol',
    providerReady: true,
    modelRouting: {
      ...GENERAL_IMAGE_TEST_POLICY,
      plannerProvider: 'codex-cli',
      plannerAdapterRevision: 'codex-cli-exec-json-v1',
    },
    imageService: {
      provider: 'gemini',
      model: 'gemini-nano-banana-2.1',
      maxCostMicrosPerCall: 1_500_000,
      executionRevision: 'gemini-image-jpeg-full-frame-auto-v4',
    },
  };
}

function makeHarness(status: GeneralImageWorkerStatus = geminiStatus(), tryGlassLocally = false) {
  const source = solidAsset('source', 'warehouse.png', 'source', 8, 8, [100, 100, 100, 255]);
  const mask = partialMask(8, 8, tryGlassLocally);
  const edited = solidAsset('edited', 'edited.png', 'source', 8, 8, [140, 130, 120, 255]);
  const plannerRequests: GeneralImageModelRequest[] = [];
  const imageRequests: GeneralImageServiceRequest[] = [];
  let plannerTurns = 0;

  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => status),
    propose: vi.fn(async (request: GeneralImageModelRequest): Promise<GeneralImageModelTurnResult> => {
      plannerRequests.push(request);
      if (request.role === 'critic') {
        return generalImageTestTurn(request, {
          kind: 'critique',
          verdict: 'accept',
          summary: 'The locker interior matches the lighting and material.',
          issues: [],
          metRequirementIds: request.requirements.map(r => r.id),
          unmetRequirementIds: [],
        });
      }
      plannerTurns += 1;
      if (tryGlassLocally && plannerTurns <= 2) {
        return generalImageTestTurn(request, {
          kind: 'experiment',
          program: `def edit(images, context):\n    return glass_recess(images["source"], images["mask"][..., 3], mode="contents", depth_strength=${plannerTurns / 3})`,
          explanation: 'Relight the cubby on device.',
        });
      }
      if (plannerTurns === (tryGlassLocally ? 3 : 1)) {
        return generalImageTestTurn(request, {
          kind: 'image-edit',
          prompt: 'Make the locker glass interior look real using the reference interior look, lighting, and materials.',
          sourceAssetId: 'source',
          maskAssetId: 'mask',
          explanation: 'Edit the marked locker glass area.',
        });
      }
      return generalImageTestTurn(request, {
        kind: 'finish',
        outcome: 'complete',
        summary: 'Done.',
        unmet: [],
      });
    }),
    experiment: vi.fn(async () => { throw new Error('Local relighting failed.'); }),
    imageEdit: vi.fn(async request => {
      imageRequests.push(request);
      return {
        pixels: { width: edited.width, height: edited.height, rgbaBase64: edited.rgbaBase64 },
        summary: 'Updated the marked locker glass.',
        measurements: {},
        chargedMicros: 50_000,
        costStatus: 'actual' as const,
      };
    }),
    cancel: vi.fn(async () => undefined),
  };

  const canvas: GeneralImageCanvasPort = {
    capture: vi.fn(async () => null),
    publish: vi.fn(async () => ({ status: 'cancelled' as const })),
  };

  const controller = createGeneralImageTaskController(worker, canvas);
  return { controller, worker, source, mask, plannerRequests, imageRequests };
}

describe('GeneralImageTaskController approved reference photo consent & digest recording (ADR 0164)', () => {
  it('asks for a single cubby when the glass planner proposes a mask spanning two panes', async () => {
    const { controller, worker, source, plannerRequests } = makeHarness({ ...geminiStatus(), glassRelight: true }, true);
    const bytes = new Uint8Array(8 * 8 * 4);
    for (let y = 1; y <= 3; y += 1) {
      for (const x of [1, 2, 3, 5, 6, 7]) bytes[(y * 8 + x) * 4 + 3] = 255;
    }
    const mask: GeneralImageAsset = {
      id: 'mask', name: 'Locker panes', role: 'mask', ...encodeGeneralImagePixels(8, 8, bytes)!,
    };
    try {
      await controller.start({
        goal: 'Make the locker glass contents look real.',
        assets: [source, mask],
        binding: { documentId: 'doc-glass', revision: 1, generation: 1 },
        sourceKey: 'doc-glass',
        areaOrigin: 'person',
        sharePreviews: false,
        maxImageCostMicros: 2_000_000,
        maxModelCostMicros: 1_500_000,
      });
      expect(worker.experiment).toHaveBeenCalledTimes(2);
      expect(worker.imageEdit).not.toHaveBeenCalled();
      expect(plannerRequests.at(-1)?.feedback).toContain('one original-source cubby');
      expect(controller.getSnapshot()).toMatchObject({ imageHeldMicros: 0, imageCostMicros: 0 });
    } finally {
      controller.dispose();
    }
  });

  it('opens the single-cubby fallback only after two distinct local glass attempts fail', async () => {
    const { controller, worker, source, mask, plannerRequests, imageRequests } = makeHarness({ ...geminiStatus(), glassRelight: true }, true);
    await controller.start({
      goal: 'Make the locker glass contents look real.',
      assets: [source, mask],
      binding: { documentId: 'doc-glass', revision: 1, generation: 1 },
      sourceKey: 'doc-glass',
      areaOrigin: 'person',
      sharePreviews: false,
      maxImageCostMicros: 2_000_000,
      maxModelCostMicros: 1_500_000,
    });

    expect(worker.experiment).toHaveBeenCalledTimes(2);
    expect(plannerRequests.filter(request => request.role === 'planner').slice(0, 3).map(request => request.glassFallbackPending))
      .toEqual([true, true, undefined]);
    expect(plannerRequests[0]?.imageServicesAllowed).toBe(true);
    expect(imageRequests).toHaveLength(1);
    expect(imageRequests[0]).toMatchObject({ singlePaneCrop: true, source, mask });
    controller.dispose();
  });

  it.each([0, 1])('reserves no paid image call when the glass planner proposes one after %i local failures', async localFailures => {
    const { controller, worker, source, mask, plannerRequests } = makeHarness({ ...geminiStatus(), glassRelight: true });
    if (localFailures === 1) {
      vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, {
        kind: 'experiment',
        program: 'def edit(images, context):\n    return glass_recess(images["source"], images["mask"][..., 3], mode="contents")',
        explanation: 'Relight the cubby on device.',
      }));
    }
    try {
      await controller.start({
        goal: 'Make what you see through the locker glass look real.',
        assets: [source, mask],
        binding: { documentId: 'doc-glass', revision: 1, generation: 1 },
        sourceKey: 'doc-glass',
        areaOrigin: 'person',
        sharePreviews: false,
        maxImageCostMicros: 2_000_000,
        maxModelCostMicros: 1_500_000,
      });
      expect(worker.experiment).toHaveBeenCalledTimes(localFailures);
      expect(plannerRequests[0]).toMatchObject({ imageServicesAllowed: true, glassFallbackPending: true });
      expect(worker.imageEdit).not.toHaveBeenCalled();
      expect(controller.getSnapshot()).toMatchObject({ imageHeldMicros: 0, imageCostMicros: 0 });
    } finally {
      controller.dispose();
    }
  });

  it('settles a dispatched glass crop after Stop and drops the late draft', async () => {
    const { controller, worker, source, mask } = makeHarness({ ...geminiStatus(), glassRelight: true }, true);
    let settle!: (result: GeneralImageServiceResult) => void;
    vi.mocked(worker.imageEdit).mockImplementationOnce(() => new Promise(resolve => { settle = resolve; }));
    try {
      const running = controller.start({
        goal: 'Make the locker glass contents look real.',
        assets: [source, mask],
        binding: { documentId: 'doc-glass', revision: 1, generation: 1 },
        sourceKey: 'doc-glass',
        areaOrigin: 'person',
        sharePreviews: false,
        maxImageCostMicros: 2_000_000,
        maxModelCostMicros: 1_500_000,
      });
      await vi.waitFor(() => expect(worker.imageEdit).toHaveBeenCalledOnce());
      expect(controller.getSnapshot().imageHeldMicros).toBe(1_500_000);
      controller.stop();
      expect(controller.getSnapshot()).toMatchObject({ phase: 'stopped', imageHeldMicros: 1_500_000 });
      settle({ pixels: source, summary: 'Late result', measurements: {}, chargedMicros: 47_000, costStatus: 'actual' });
      await running;
      await vi.waitFor(() => expect(controller.getSnapshot()).toMatchObject({
        phase: 'stopped', imageHeldMicros: 0, imageCostMicros: 47_000, candidates: [],
      }));
    } finally {
      controller.dispose();
    }
  });

  it('sends ZERO reference bytes to the image service when an attached reference is unticked, and ZERO reference previews to the planner when sharePreviews is off', async () => {
    const { controller, source, mask, plannerRequests, imageRequests } = makeHarness();
    const refA = solidAsset('ref-locker', 'lockers-see-through.png', 'reference', 4, 4, [20, 40, 80, 255]);

    await controller.start({
      goal: 'Match the marked panel to the reference',
      assets: [source, mask, refA],
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: 'doc-1',
      areaOrigin: 'person',
      sharePreviews: false,
      maxImageCostMicros: 2_000_000,
      maxModelCostMicros: 1_500_000,
      // Intentionally omitted approvedImageReferences (unticked on Send card).
    });

    expect(imageRequests).toHaveLength(1);
    const sent = imageRequests[0]!;
    expect(sent.approvedReference).toBeUndefined();
    expect(sent.approvedReferences).toBeUndefined();
    expect(sent.approvedReferenceDigests).toBeUndefined();
    expect(JSON.stringify(sent)).not.toContain(refA.rgbaBase64);

    // Planner previews must contain zero reference previews when sharePreviews is off.
    expect(plannerRequests.length).toBeGreaterThan(0);
    expect(plannerRequests.every(req => req.previews.length === 0)).toBe(true);

    const view = controller.getSnapshot();
    expect(view.sentApprovedReferenceDigests).toBeUndefined();
    expect(view.attempts.every(attempt => attempt.approvedReferenceDigests === undefined)).toBe(true);
    controller.dispose();
  });

  it('wires 1 ticked reference to approvedReference with disclosed: true and records its exact SHA-256 digest on the request, view, and attempt', async () => {
    const { controller, source, mask, imageRequests } = makeHarness();
    const refA = solidAsset('ref-locker', 'lockers-see-through.png', 'reference', 4, 4, [20, 40, 80, 255]);
    const expectedDigest = await digestGeneralImagePixels(refA);

    await controller.start({
      goal: 'Match the marked panel to the reference',
      assets: [source, mask, refA],
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: 'doc-1',
      areaOrigin: 'person',
      sharePreviews: false,
      maxImageCostMicros: 2_000_000,
      maxModelCostMicros: 1_500_000,
      approvedImageReferences: [
        { assetId: refA.id, purpose: GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE, disclosed: true },
      ],
    });

    expect(imageRequests).toHaveLength(1);
    const sent = imageRequests[0]!;
    expect(sent.approvedReference).toMatchObject({
      disclosed: true,
      purpose: GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE,
      pixelSha256: expectedDigest,
      asset: { id: refA.id, name: refA.name, role: 'reference', width: 4, height: 4, rgbaBase64: refA.rgbaBase64 },
    });
    expect(sent.approvedReferences).toBeUndefined();
    expect(sent.approvedReferenceDigests).toEqual([expectedDigest]);
    // Wire protocol admits the exact request produced by the controller.
    expect(parseGeneralImageServiceRequest(sent)).not.toBeNull();

    const view = controller.getSnapshot();
    expect(view.sentApprovedReferenceDigests).toEqual([expectedDigest]);
    expect(view.attempts.some(attempt => attempt.approvedReferenceDigests?.includes(expectedDigest))).toBe(true);
    controller.dispose();
  });

  it('wires multiple ticked references to approvedReferences with disclosed: true and records every digest', async () => {
    const { controller, source, mask, imageRequests } = makeHarness();
    const refA = solidAsset('ref-locker-a', 'locker-a.png', 'reference', 4, 4, [20, 40, 80, 255]);
    const refB = solidAsset('ref-locker-b', 'locker-b.png', 'reference', 4, 4, [90, 60, 30, 255]);
    const refUnticked = solidAsset('ref-unticked', 'unticked.png', 'reference', 4, 4, [200, 10, 200, 255]);
    const digestA = await digestGeneralImagePixels(refA);
    const digestB = await digestGeneralImagePixels(refB);

    await controller.start({
      goal: 'Match the marked panel to the reference',
      assets: [source, mask, refA, refB, refUnticked],
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: 'doc-1',
      areaOrigin: 'person',
      sharePreviews: false,
      maxImageCostMicros: 2_000_000,
      maxModelCostMicros: 1_500_000,
      approvedImageReferences: [
        { assetId: refA.id, purpose: GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE, disclosed: true },
        { assetId: refB.id, purpose: GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE, disclosed: true },
      ],
    });

    expect(imageRequests).toHaveLength(1);
    const sent = imageRequests[0]!;
    expect(sent.approvedReference).toBeUndefined();
    expect(sent.approvedReferences).toHaveLength(2);
    expect(sent.approvedReferences?.every(entry => entry.disclosed === true)).toBe(true);
    expect(sent.approvedReferenceDigests).toEqual([digestA, digestB]);
    expect(JSON.stringify(sent)).not.toContain(refUnticked.rgbaBase64);
    expect(parseGeneralImageServiceRequest(sent)).not.toBeNull();

    const view = controller.getSnapshot();
    expect(view.sentApprovedReferenceDigests).toEqual([digestA, digestB]);
    controller.dispose();
  });

  it('releases the hold without sending an approved photo when Stop lands at dispatch', async () => {
    const { controller, worker, source, mask } = makeHarness();
    const reference = solidAsset('ref-locker', 'lockers.png', 'reference', 4, 4, [20, 40, 80, 255]);
    let stopped: ReturnType<typeof controller.getSnapshot> | undefined;
    const unsubscribe = controller.subscribe(() => {
      const view = controller.getSnapshot();
      if (view.phase === 'experimenting' && view.sentApprovedReferenceDigests?.length) {
        controller.stop();
        stopped = controller.getSnapshot();
      }
    });
    try {
      await controller.start({
        goal: 'Match the marked panel to the reference',
        assets: [source, mask, reference],
        binding: { documentId: 'doc-1', revision: 1, generation: 1 },
        sourceKey: 'doc-1',
        areaOrigin: 'person',
        sharePreviews: false,
        maxImageCostMicros: 2_000_000,
        maxModelCostMicros: 1_500_000,
        approvedImageReferences: [{ assetId: reference.id, purpose: GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE, disclosed: true }],
      });
      expect(worker.imageEdit).not.toHaveBeenCalled();
      expect(stopped?.phase).toBe('stopped');
      expect(controller.getSnapshot().journal.slice(stopped?.journal.length)).toMatchObject([
        { summary: expect.stringContaining('Nothing was sent') },
      ]);
      expect(controller.getSnapshot()).toMatchObject({
        phase: 'stopped', imageCostMicros: 0, imageHeldMicros: 0, attempts: [],
        stopSettlement: { status: 'released-not-sent' },
      });
    } finally {
      unsubscribe();
      controller.dispose();
    }
  });

  it('keeps the settled charge and stops writing result activity when Stop lands on the draft notification', async () => {
    const { controller, worker, source, mask } = makeHarness();
    const reference = solidAsset('ref-locker', 'lockers.png', 'reference', 4, 4, [20, 40, 80, 255]);
    let stopped: ReturnType<typeof controller.getSnapshot> | undefined;
    const unsubscribe = controller.subscribe(() => {
      const view = controller.getSnapshot();
      if (view.phase === 'experimenting' && view.candidates.length > 0) {
        controller.stop();
        stopped = controller.getSnapshot();
      }
    });
    try {
      await controller.start({
        goal: 'Match the marked panel to the reference',
        assets: [source, mask, reference],
        binding: { documentId: 'doc-1', revision: 1, generation: 1 },
        sourceKey: 'doc-1',
        areaOrigin: 'person',
        sharePreviews: false,
        maxImageCostMicros: 2_000_000,
        maxModelCostMicros: 1_500_000,
        approvedImageReferences: [{ assetId: reference.id, purpose: GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE, disclosed: true }],
      });
      expect(worker.imageEdit).toHaveBeenCalledOnce();
      expect(stopped).toMatchObject({ phase: 'stopped', imageCostMicros: 50_000, imageHeldMicros: 0 });
      expect(controller.getSnapshot()).toMatchObject({ journal: stopped?.journal, attempts: stopped?.attempts });
    } finally {
      unsubscribe();
      controller.dispose();
    }
  });

  it('fails closed at start when approvedImageReferences has disclosed !== true or unknown assetId, with zero worker calls', async () => {
    const { controller, worker, source, mask } = makeHarness();
    const refA = solidAsset('ref-locker', 'lockers.png', 'reference', 4, 4, [20, 40, 80, 255]);

    await controller.start({
      goal: 'Match the marked panel to the reference',
      assets: [source, mask, refA],
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: 'doc-1',
      areaOrigin: 'person',
      sharePreviews: false,
      maxImageCostMicros: 2_000_000,
      maxModelCostMicros: 1_500_000,
      approvedImageReferences: [
        { assetId: refA.id, purpose: GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE, disclosed: false as unknown as true },
      ],
    });

    expect(controller.getSnapshot().phase).toBe('failed');
    expect(worker.propose).not.toHaveBeenCalled();
    expect(worker.imageEdit).not.toHaveBeenCalled();
    controller.dispose();
  });

  it('refuses an undisclosed approvedReference at the worker client boundary before fetch is called', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const source = solidAsset('source', 'warehouse.png', 'source', 4, 4, [100, 100, 100, 255]);
    const refA = solidAsset('ref-locker', 'lockers.png', 'reference', 4, 4, [20, 40, 80, 255]);
    const client = createGeneralImageWorkerClient(`http://127.0.0.1:48732#${'a'.repeat(64)}`);

    try {
      await expect(client.imageEdit({
        version: GENERAL_IMAGE_PROTOCOL,
        taskId: 'task-1',
        intentEpoch: 0,
        prompt: 'Make the locker glass look real.',
        source,
        mask: null,
        maxCostMicros: 1_500_000,
        approvedReference: {
          asset: refA,
          purpose: GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE,
          disclosed: false as unknown as true,
        },
      }, new AbortController().signal)).rejects.toThrow(GENERAL_IMAGE_UNSENDABLE_REQUEST_MESSAGE);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
