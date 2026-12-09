import { describe, expect, it, vi } from 'vitest';
import { createGeneralImageFollowupController, generalImageFollowups } from './generalImageFollowupController';
import { createGeneralImageTaskController } from './generalImageTaskController';
import { withSimulatedWholePhotoHoldYes } from '@/test/generalImageWholePhotoHoldTestHelper';

/**
 * For a test whose marked-area plan sends the whole photo: the controller, with the person's yes to the whole-photo
 * stop given after Start. Tests that never reach that stop use `createGeneralImageTaskController` itself.
 */
const createControllerWithWholePhotoYes: typeof createGeneralImageTaskController = (...args) => withSimulatedWholePhotoHoldYes(createGeneralImageTaskController(...args));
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

function makeHarness(status: GeneralImageWorkerStatus = geminiStatus()) {
  const source = solidAsset('source', 'warehouse.png', 'source', 8, 8, [100, 100, 100, 255]);
  const mask = partialMask(8, 8, false);
  const edited = solidAsset('edited', 'edited.png', 'source', 8, 8, [140, 130, 120, 255]);
  const plannerRequests: GeneralImageModelRequest[] = [];
  const imageRequests: GeneralImageServiceRequest[] = [];

  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => status),
    propose: vi.fn(async (request: GeneralImageModelRequest): Promise<GeneralImageModelTurnResult> => {
      plannerRequests.push(request);
      if (request.layerProgram?.mode === 'review') {
        return generalImageTestTurn(request, {
          kind: 'layer-program-review',
          findings: [],
          summary: 'The locker interior matches the lighting and material.',
        });
      }
      return generalImageTestTurn(request, {
        kind: 'layer-program-plan',
        intent: [{ id: 'int-1', say: 'Edit the marked locker glass area.', layerId: 'l-1' }],
        queries: [],
        pre: [{
          id: 'l-1',
          kind: 'patch',
          where: { part: 'whole-photo' },
          source: { generative: { prompt: 'Make the locker glass interior look real using the reference interior look, lighting, and materials.', refs: [] } },
          detail: 'none',
        }],
        reframe: null,
        post: [],
        summary: 'Edit the marked locker glass area.',
      });
    }),
    experiment: vi.fn(async () => { throw new Error('unused'); }),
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

  const createController = () => createControllerWithWholePhotoYes(worker, canvas);
  return { createController, controller: createController(), canvas, worker, source, mask, plannerRequests, imageRequests };
}

describe('GeneralImageTaskController approved reference photo consent & digest recording (ADR 0164)', () => {
  it('sends ZERO reference bytes to the image service when an attached reference is unticked, and ZERO reference previews to the planner when sharePreviews is off', async () => {
    const { controller, source, mask, plannerRequests, imageRequests } = makeHarness();
    const refA = solidAsset('ref-locker', 'lockers-see-through.png', 'reference', 4, 4, [20, 40, 80, 255]);

    await controller.start({
      goal: 'Use the image model to match the marked panel to the reference',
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

  it.each(['assignment continuation', 'fresh follow-up'] as const)('requires a fresh reference tick for a %s', async route => {
    const { createController, controller, canvas, source, mask, imageRequests } = makeHarness();
    const active = route === 'assignment continuation' ? controller : createGeneralImageFollowupController(createController, canvas, 0);
    if (active !== controller) controller.dispose();
    const binding = { documentId: 'doc-1', revision: 1, generation: 1 };
    const reference = solidAsset('ref-locker', 'lockers.png', 'reference', 4, 4, [20, 40, 80, 255]);
    vi.mocked(canvas.capture).mockResolvedValue({ asset: source, binding, sourceKey: 'doc-1' });
    try {
      await active.start({
        goal: 'Use the image model to match the marked panel to the reference',
        assets: [source, mask, reference],
        binding, sourceKey: 'doc-1', areaEdit: true, areaOrigin: 'person', sharePreviews: false,
        maxImageCostMicros: 4_000_000, maxModelCostMicros: 2_000_000,
        approvedImageReferences: [{ assetId: reference.id, purpose: GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE, disclosed: true }],
      });
      expect(imageRequests).toHaveLength(1);
      expect(imageRequests[0]?.approvedReference?.asset.rgbaBase64).toBe(reference.rgbaBase64);
      if (route === 'assignment continuation') {
        active.stop();
        await vi.waitFor(() => expect(active.getSnapshot().canContinue).toBe(true));
        await active.continueAssignment('Use the image model for a new edit on this area.');
      } else {
        await generalImageFollowups(active)!.send('Try again');
      }
      expect(imageRequests).toHaveLength(2);
      expect(imageRequests[1]!.taskId).not.toBe(imageRequests[0]!.taskId);
      expect(imageRequests[1]!.approvedReference).toBeUndefined();
      expect(imageRequests[1]!.approvedReferences).toBeUndefined();
      expect(imageRequests[1]!.approvedReferenceDigests).toBeUndefined();
      expect(JSON.stringify(imageRequests[1])).not.toContain(reference.rgbaBase64);
    } finally {
      active.dispose();
    }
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
