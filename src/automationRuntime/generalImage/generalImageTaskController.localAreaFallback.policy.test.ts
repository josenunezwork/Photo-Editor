import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCanvasPort, type GeneralImagePixels, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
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

function fixture() {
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
    }),
    propose: vi.fn(),
    experiment: vi.fn(),
    imageEdit: vi.fn(),
    cancel: vi.fn().mockResolvedValue(undefined),
  };
  const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
  const controller = createGeneralImageTaskController(worker, canvas, {
    createTaskId: () => 'task-local-fallback',
    createPreview: async (image, assetId, role) => ({ assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' }),
  });
  return { controller, worker, canvas, source };
}

describe('no silent unmasked fallback for local requests', () => {
  it('pauses with "Show me the area to edit" and sends zero paid image calls when a local request has no mask or region', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose).mockImplementationOnce(async request =>
      generalImageTestTurn(request, {
        kind: 'image-edit',
        prompt: 'LOCAL EDIT: Retouch only the views through the locker windows across the full bank.',
        sourceAssetId: 'source',
        maskAssetId: null,
        explanation: 'Could not isolate all panes; sending the whole photo unmasked.',
      }),
    );

    await controller.start({
      goal: 'The things inside the lockers look pasted in. Make what you see through the locker glass look real. Don\'t change the people or the room.',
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
      options: [PIXEL_LOCK_COPY.showAreaWholePhotoOption],
    });
  });

  it('still allows unmasked image edits for whole-photo requests', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request =>
        generalImageTestTurn(request, {
          kind: 'image-edit',
          prompt: 'TONE EDIT: Make the whole photo slightly warmer.',
          sourceAssetId: 'source',
          maskAssetId: null,
          explanation: 'Warm the overall photo tone.',
        }),
      )
      .mockImplementationOnce(async request =>
        generalImageTestTurn(request, {
          kind: 'critique',
          verdict: 'accept',
          summary: 'Warmed the whole photo.',
          issues: [],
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

    expect(worker.imageEdit).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot().phase).toBe('ready');
  });

  it('allows whole-photo editing only after the person explicitly chooses Edit Whole Photo Instead', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request =>
        generalImageTestTurn(request, {
          kind: 'image-edit',
          prompt: 'LOCAL EDIT: Retouch only the locker windows.',
          sourceAssetId: 'source',
          maskAssetId: null,
          explanation: 'Dropped mask.',
        }),
      )
      .mockImplementationOnce(async request =>
        generalImageTestTurn(request, {
          kind: 'image-edit',
          prompt: 'Edit the photo as requested.',
          sourceAssetId: 'source',
          maskAssetId: null,
          explanation: 'User chose whole-photo edit.',
        }),
      )
      .mockImplementationOnce(async request =>
        generalImageTestTurn(request, {
          kind: 'critique',
          verdict: 'accept',
          summary: 'Edited after whole-photo confirmation.',
          issues: [],
        }),
      );
    vi.mocked(worker.imageEdit).mockResolvedValue({
      pixels: pixels([
        55, 55, 50, 255, 85, 85, 80, 255,
        115, 115, 110, 255, 145, 145, 140, 255,
      ]),
      summary: 'Edited photo.',
      measurements: {},
      chargedMicros: 50_000,
      costStatus: 'actual',
    });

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
    expect(controller.getSnapshot().phase).toBe('needs-input');

    await controller.answer(PIXEL_LOCK_COPY.showAreaWholePhotoOption);
    expect(worker.imageEdit).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot().phase).toBe('ready');
  });
});
