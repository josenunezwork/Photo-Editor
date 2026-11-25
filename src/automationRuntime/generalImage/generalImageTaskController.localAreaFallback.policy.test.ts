import { describe, expect, it, vi } from 'vitest';
import { candidateFixtureOutcomes, candidateFixtureResult, candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCanvasPort, type GeneralImageModelRequest, type GeneralImagePixels, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { createGeneralImageTaskController } from './generalImageTaskController';

function pixels(bytes: readonly number[], width = 2, height = 2): GeneralImagePixels {
  return { width, height, rgbaBase64: btoa(String.fromCharCode(...bytes)) };
}

function sourceAsset(): GeneralImageAsset {
  return {
    id: 'source',
    name: 'warehouse-lockers.png',
    role: 'source',
    ...pixels([
      40, 50, 60, 255, 70, 80, 90, 255,
      100, 110, 120, 255, 130, 140, 150, 255,
    ]),
  };
}

function fixture(taskIdPrefix = 'task-scope') {
  let seq = 0;
  const source = sourceAsset();
  const imageService = { provider: 'gemini' as const, model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 1_500_000 };
  const worker: GeneralImageWorkerPort = {
    status: vi.fn().mockResolvedValue({
      version: GENERAL_IMAGE_PROTOCOL,
      workerId: 'worker',
      runtime: 'ready',
      provider: 'openai',
      model: 'test-model',
      providerReady: true,
      modelRouting: GENERAL_IMAGE_TEST_POLICY,
      generativeReview: { version: 'general-image-generative-review-v1', executionRevision: 'direct-expert-generative-review-v1', ready: true },
      imageService,
      imageVariants: { maxVariants: 3, maxVariantRequestsPerTask: 1, humanSelection: true },
    }),
    propose: vi.fn(),
    experiment: vi.fn(),
    imageEdit: vi.fn(),
    imageVariants: vi.fn(),
    cancel: vi.fn().mockResolvedValue(undefined),
  };
  const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
  const controller = createGeneralImageTaskController(worker, canvas, {
    createTaskId: () => `${taskIdPrefix}-${++seq}`,
    createPreview: async (image, assetId, role) => ({ assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' }),
  });
  return { controller, worker, canvas, source };
}

describe('structural edit scope for image-model edits', () => {
  const REVIEWER_LOCAL_REQUESTS = [
    'blur the background',
    'make her dress red',
    'retouch the product bottle',
    'remove the tattoo',
    'change the hat to navy',
    'smooth the skin',
    'whiten the teeth',
    'remove the power line',
    'clean the stain on the shirt',
    'brighten the eyes',
    'soften the shadows on the face',
    'make what you see through the locker glass look real',
    'Make this photo look warmer.',
  ];

  it.each(REVIEWER_LOCAL_REQUESTS)('pauses before reservation for unmasked image-model edit: "%s"', async goal => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose).mockImplementationOnce(async request =>
      generalImageTestTurn(request, {
        kind: 'image-edit',
        prompt: `Edit request: ${goal}`,
        sourceAssetId: 'source',
        maskAssetId: null,
        explanation: 'Attempted unmasked image-model edit.',
      }),
    );

    await controller.start({
      goal,
      assets: [source],
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 2_000_000,
      maxModelCostMicros: 5_000_000,
    });

    expect(worker.imageEdit).not.toHaveBeenCalled();
    const snap = controller.getSnapshot();
    expect(snap.phase).toBe('needs-input');
    expect(snap.imageCostMicros).toBe(0);
    expect(snap.question).toMatchObject({
      text: PIXEL_LOCK_COPY.showAreaHeadline,
      needsArea: true,
      canAuthorizeWholePhoto: true,
      options: [],
    });
  });

  it('asks for edit scope before deferring an unmasked glass fallback on a relight-capable worker', async () => {
    const { controller, worker, source } = fixture();
    const status = await worker.status(new AbortController().signal);
    vi.mocked(worker.status).mockResolvedValue({ ...status, glassRelight: true });
    vi.mocked(worker.propose).mockImplementationOnce(async request => {
      expect(request.glassFallbackPending).toBe(true);
      return generalImageTestTurn(request, {
        kind: 'image-edit',
        prompt: 'Edit the glass contents.',
        sourceAssetId: 'source',
        maskAssetId: null,
        explanation: 'Attempted unmasked image-model edit.',
      });
    });
    const authorizeScope = vi.fn<NonNullable<GeneralImageWorkerPort['authorizeWholePhoto']>>(async request => ({
      ...request, grantedBy: 'user-click', expiresAt: Date.now() + 60_000,
    }));
    worker.authorizeWholePhoto = authorizeScope;
    vi.mocked(worker.imageEdit).mockResolvedValue({
      pixels: pixels([
        55, 55, 50, 255, 85, 85, 80, 255,
        115, 115, 110, 255, 145, 145, 140, 255,
      ]),
      summary: 'Relit the photo.',
      measurements: {},
      chargedMicros: 50_000,
      costStatus: 'actual',
    });
    vi.mocked(worker.propose).mockImplementation(async request =>
      generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Relit the photo.', issues: [] }));
    try {
      await controller.start({
        goal: 'Make what you see through the locker glass look real.',
        assets: [source],
        binding: { documentId: 'doc-1', revision: 1, generation: 1 },
        sourceKey: null,
        sharePreviews: true,
        maxImageCostMicros: 2_000_000,
        maxModelCostMicros: 5_000_000,
      });
      expect(worker.imageEdit).not.toHaveBeenCalled();
      expect(controller.getSnapshot()).toMatchObject({
        phase: 'needs-input',
        imageCostMicros: 0,
        imageHeldMicros: 0,
        question: { text: PIXEL_LOCK_COPY.showAreaHeadline, needsArea: true, canAuthorizeWholePhoto: true },
      });
      await controller.authorizeWholePhoto!();
      expect(authorizeScope).toHaveBeenCalledOnce();
      expect(worker.experiment).not.toHaveBeenCalled();
      expect(worker.imageEdit).toHaveBeenCalledOnce();
      const sent = vi.mocked(worker.imageEdit).mock.calls[0]![0];
      expect(sent.mask).toBeNull();
      expect(sent.singlePaneCrop).toBeUndefined();
    } finally {
      controller.dispose();
    }
  });

  it('never grants whole-photo scope from free text in the goal or in answer()', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose).mockImplementation(async request =>
      generalImageTestTurn(request, {
        kind: 'image-edit',
        prompt: 'Edit the photo.',
        sourceAssetId: 'source',
        maskAssetId: null,
        explanation: 'Unmasked attempt.',
      }),
    );

    await controller.start({
      goal: 'Do not edit the whole photo. Only fix the glass.',
      assets: [source],
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 2_000_000,
      maxModelCostMicros: 5_000_000,
    });
    expect(worker.imageEdit).not.toHaveBeenCalled();
    expect(controller.getSnapshot().phase).toBe('needs-input');

    // Negated or exact-button text typed into answer() must never set the whole-photo flag.
    await controller.answer('Do not edit the whole photo');
    expect(worker.imageEdit).not.toHaveBeenCalled();
    expect(controller.getSnapshot().phase).toBe('needs-input');

    await controller.answer(PIXEL_LOCK_COPY.showAreaWholePhotoOption);
    expect(worker.imageEdit).not.toHaveBeenCalled();
    expect(controller.getSnapshot().phase).toBe('needs-input');
    expect(controller.getSnapshot().imageCostMicros).toBe(0);
    expect(controller.getSnapshot().wholePhotoAuthorized).toBeUndefined();
  });

  it('grants whole-photo scope only via authorizeWholePhoto() for that task only', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request =>
        generalImageTestTurn(request, {
          kind: 'image-edit',
          prompt: 'Warm the overall photo.',
          sourceAssetId: 'source',
          maskAssetId: null,
          explanation: 'Warm the whole photo.',
        }),
      )
      .mockImplementationOnce(async request =>
        generalImageTestTurn(request, {
          kind: 'critique',
          verdict: 'accept',
          summary: 'Warmed the whole photo.',
          issues: [],
        }),
      )
      .mockImplementationOnce(async request =>
        generalImageTestTurn(request, {
          kind: 'image-edit',
          prompt: 'Second task edit.',
          sourceAssetId: 'source',
          maskAssetId: null,
          explanation: 'Second task unmasked edit.',
        }),
      );
    vi.mocked(worker.imageEdit).mockResolvedValue({
      pixels: pixels([
        55, 55, 50, 255, 85, 85, 80, 255,
        115, 115, 110, 255, 145, 145, 140, 255,
      ]),
      summary: 'Warmed whole photo.',
      measurements: {},
      chargedMicros: 50_000,
      costStatus: 'actual',
    });

    await controller.start({
      goal: 'Make this photo look warmer.',
      assets: [source],
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 2_000_000,
      maxModelCostMicros: 5_000_000,
    });
    expect(worker.imageEdit).not.toHaveBeenCalled();
    const pausedTaskId = controller.getSnapshot().taskId!;

    const authorizeGrant = vi.fn(async (req: { version: 'general-image-v13'; taskId: string; turnId: number }) => ({
      ...req,
      grantedBy: 'user-click' as const,
      expiresAt: Date.now() + 60_000,
    }));
    worker.authorizeWholePhoto = authorizeGrant;
    await controller.authorizeWholePhoto!();

    expect(authorizeGrant).toHaveBeenCalledTimes(1);
    expect(authorizeGrant).toHaveBeenCalledWith(
      { version: GENERAL_IMAGE_PROTOCOL, taskId: pausedTaskId, turnId: 0 },
      expect.any(AbortSignal),
    );
    expect(worker.imageEdit).toHaveBeenCalledTimes(1);
    const sent = vi.mocked(worker.imageEdit).mock.calls[0]![0];
    // Image-edit request carries NO whole-photo scope claim — the worker holds the grant.
    expect(sent.editScope).toBeUndefined();
    const readySnap = controller.getSnapshot();
    expect(readySnap.phase).toBe('ready');
    expect(readySnap.wholePhotoAuthorized).toEqual({
      taskId: pausedTaskId,
      turnId: 0,
      grantedBy: 'user-click',
    });
    expect(readySnap.candidates[0]?.editScope).toEqual({
      kind: 'whole-photo',
      taskId: pausedTaskId,
      turnId: 0,
      grantedBy: 'user-click',
    });

    // Starting a new task must clear the flag and pause again before any spend.
    await controller.start({
      goal: 'Another whole photo edit.',
      assets: [source],
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 2_000_000,
      maxModelCostMicros: 5_000_000,
    });
    expect(worker.imageEdit).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot().phase).toBe('needs-input');
    expect(controller.getSnapshot().imageCostMicros).toBe(0);
    expect(controller.getSnapshot().wholePhotoAuthorized).toBeUndefined();
  });

  it('pauses three-option variants before reservation when unmasked and sends editScope after user click', async () => {
    const source = sourceAsset();
    let planner!: GeneralImageModelRequest;
    const worker: GeneralImageWorkerPort = {
      status: vi.fn().mockResolvedValue(candidateFixtureStatus),
      propose: vi.fn(async request => {
        planner = request;
        return generalImageTestTurn(request, {
          kind: 'image-edit',
          prompt: 'Give three styling variations.',
          sourceAssetId: 'source',
          maskAssetId: null,
          explanation: 'Three options.',
        });
      }),
      experiment: vi.fn(),
      imageEdit: vi.fn(),
      imageVariants: vi.fn(async (request, _signal, onOutcome) => {
        const outcomes = await candidateFixtureOutcomes(request, planner);
        for (const arm of outcomes) await onOutcome?.(arm);
        return candidateFixtureResult(request, outcomes);
      }),
      selectImageVariants: vi.fn(),
      finishImageVariants: vi.fn(async request => ({ ...request, finished: true })),
      revokeImageVariants: vi.fn(),
      cancel: vi.fn().mockResolvedValue(undefined),
    };
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, {
      createTaskId: () => 'task-variants-1',
      createPreview: async (image, assetId, role) => ({ assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' }),
    });

    await controller.start({
      candidateCount: 3,
      goal: 'Make three warmer versions.',
      assets: [source],
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 500_000,
      maxModelCostMicros: 5_000_000,
    });
    expect(worker.imageVariants).not.toHaveBeenCalled();
    expect(controller.getSnapshot().phase).toBe('needs-input');
    expect(controller.getSnapshot().imageCostMicros).toBe(0);

    const authorizeGrant = vi.fn(async (req: { version: 'general-image-v13'; taskId: string; turnId: number }) => ({
      ...req,
      grantedBy: 'user-click' as const,
      expiresAt: Date.now() + 60_000,
    }));
    worker.authorizeWholePhoto = authorizeGrant;
    const taskId = controller.getSnapshot().taskId!;
    await controller.authorizeWholePhoto!();

    expect(authorizeGrant).toHaveBeenCalledTimes(1);
    expect(authorizeGrant).toHaveBeenCalledWith(
      { version: GENERAL_IMAGE_PROTOCOL, taskId, turnId: 0 },
      expect.any(AbortSignal),
    );
    expect(worker.imageVariants).toHaveBeenCalledTimes(1);
    const req = vi.mocked(worker.imageVariants!).mock.calls[0]![0];
    // Variant request carries NO whole-photo scope claim — the worker holds the grant.
    expect(req.editScope).toBeUndefined();
    expect(controller.getSnapshot().candidates.length).toBe(3);
  });

  it('does not affect requests the planner handles locally without the image model', async () => {
    const { controller, worker, source } = fixture('task-local-python');
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request =>
        generalImageTestTurn(request, {
          kind: 'experiment',
          program: 'result = source',
          explanation: 'Adjust exposure locally in Python.',
        }),
      )
      .mockImplementationOnce(async request =>
        generalImageTestTurn(request, {
          kind: 'critique',
          verdict: 'accept',
          summary: 'Local adjustment succeeded.',
          issues: [],
        }),
      );
    vi.mocked(worker.experiment).mockResolvedValue({
      kind: 'candidate',
      pixels: pixels([
        55, 65, 75, 255, 85, 95, 105, 255,
        115, 125, 135, 255, 145, 155, 165, 255,
      ]),
      report: {
        summary: 'Adjusted locally.',
        measurements: {},
      },
    });

    await controller.start({
      goal: 'Slightly brighten this photo.',
      assets: [source],
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 5_000_000,
    });

    expect(worker.experiment).toHaveBeenCalledTimes(1);
    expect(worker.imageEdit).not.toHaveBeenCalled();
    expect(controller.getSnapshot().phase).toBe('ready');
    expect(controller.getSnapshot().wholePhotoAuthorized).toBeUndefined();
  });
});
