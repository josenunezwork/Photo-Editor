import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImagePartialPreview, type GeneralImageServiceResult, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { withSimulatedWholePhotoClick } from '@/test/generalImageWholePhotoTestHelper';
import { createGeneralImageTaskController } from './generalImageTaskController';

const source: GeneralImageAsset = { id: 'source', name: 'Original', role: 'source', width: 1, height: 1, rgbaBase64: btoa(String.fromCharCode(1, 2, 3, 255)) };
const partial0: GeneralImagePartialPreview = { index: 0, total: 2, pixels: { width: 1, height: 1, rgbaBase64: btoa(String.fromCharCode(90, 40, 40, 255)) } };
const partial1: GeneralImagePartialPreview = { index: 1, total: 2, pixels: { width: 1, height: 1, rgbaBase64: btoa(String.fromCharCode(180, 40, 40, 255)) } };
const finalResult: GeneralImageServiceResult = { pixels: { width: 1, height: 1, rgbaBase64: btoa(String.fromCharCode(230, 50, 50, 255)) }, summary: 'Added red balloon.', measurements: {}, chargedMicros: 10, costStatus: 'upper-bound' };

afterEach(() => {
  localStorage.clear();
});

describe('partial image previews in GeneralImageTaskController', () => {
  it('exposes partials as transient display-only state that is never keepable, never a candidate, and never stored', async () => {
    let emitPartial!: (partial: GeneralImagePartialPreview) => void;
    let finishImage!: (result: GeneralImageServiceResult) => void;
    const publish = vi.fn();
    const worker: GeneralImageWorkerPort = {
      status: vi.fn<GeneralImageWorkerPort['status']>(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'worker',
        runtime: 'ready',
        provider: 'openai',
        model: 'planner',
        providerReady: true,
        modelRouting: GENERAL_IMAGE_TEST_POLICY,
        imageService: { provider: 'openai', model: 'gpt-image-2.5-sunburst', maxCostMicrosPerCall: 10, executionRevision: 'openai-image-png-v4' },
        workingInput: { version: 'general-image-working-input-v1', ready: true },
        generativeReview: { version: 'general-image-generative-review-v1', executionRevision: 'direct-expert-generative-review-v1', ready: true },
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => generalImageTestTurn(
        request,
        request.role === 'planner'
          ? { kind: 'image-edit', prompt: 'Add a red balloon', sourceAssetId: 'source', maskAssetId: null, explanation: 'Paint balloon' }
          : { kind: 'critique', verdict: 'accept', summary: 'Checked', issues: [] },
      )),
      experiment: vi.fn(),
      imageEdit: vi.fn<GeneralImageWorkerPort['imageEdit']>((_request, _signal, onPartial) => new Promise(resolve => {
        emitPartial = partial => onPartial?.(partial);
        finishImage = resolve;
      })),
      cancel: vi.fn(async () => undefined),
    };
    const controller = withSimulatedWholePhotoClick(createGeneralImageTaskController(worker, { capture: vi.fn(), publish }, {
      createTaskId: () => 'task-partial',
      createPreview: async (image, assetId, role) => ({ assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' }),
    }));
    const running = controller.start({
      goal: 'Add a red balloon',
      assets: [source],
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 10,
      maxModelCostMicros: 5_000_000,
    });

    await vi.waitFor(() => expect(worker.imageEdit).toHaveBeenCalledOnce());
    expect(controller.getSnapshot().partialPreview).toBeNull();

    emitPartial(partial0);
    expect(controller.getSnapshot().partialPreview).toEqual(partial0);
    expect(controller.getSnapshot().candidates).toHaveLength(0);
    expect(controller.getSnapshot().selectedCandidateId).toBeNull();
    expect(controller.getSnapshot().steps).toHaveLength(0);
    expect(localStorage.length).toBe(0);

    // Partials must never be keepable, neither via model acceptance nor via human review override.
    expect(await controller.keep()).toEqual({ status: 'invalid' });
    expect(await controller.keep('human')).toEqual({ status: 'invalid' });
    expect(publish).not.toHaveBeenCalled();

    emitPartial(partial1);
    expect(controller.getSnapshot().partialPreview).toEqual(partial1);
    expect(controller.getSnapshot().candidates).toHaveLength(0);
    expect(localStorage.length).toBe(0);

    finishImage(finalResult);
    await running;

    const settled = controller.getSnapshot();
    expect(settled.partialPreview).toBeNull();
    expect(settled.phase).toBe('ready');
    expect(settled.candidates).toHaveLength(1);
    expect(settled.candidates[0]?.pixels).toEqual(finalResult.pixels);
    expect(settled.steps).toHaveLength(0);
    expect(localStorage.length).toBe(0);
    controller.dispose();
  });

  it('clears an in-flight partial preview immediately when the task stops', async () => {
    let emitPartial!: (partial: GeneralImagePartialPreview) => void;
    const worker: GeneralImageWorkerPort = {
      status: vi.fn<GeneralImageWorkerPort['status']>(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'worker',
        runtime: 'ready',
        provider: 'openai',
        model: 'planner',
        providerReady: true,
        modelRouting: GENERAL_IMAGE_TEST_POLICY,
        imageService: { provider: 'openai', model: 'gpt-image-2.5-sunburst', maxCostMicrosPerCall: 10, executionRevision: 'openai-image-png-v4' },
        workingInput: { version: 'general-image-working-input-v1', ready: true },
        generativeReview: { version: 'general-image-generative-review-v1', executionRevision: 'direct-expert-generative-review-v1', ready: true },
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => generalImageTestTurn(request, { kind: 'image-edit', prompt: 'Add balloon', sourceAssetId: 'source', maskAssetId: null, explanation: 'Paint balloon' })),
      experiment: vi.fn(),
      imageEdit: vi.fn<GeneralImageWorkerPort['imageEdit']>((_request, signal, onPartial) => new Promise((_resolve, reject) => {
        emitPartial = partial => onPartial?.(partial);
        signal.addEventListener('abort', () => reject(signal.reason ?? new DOMException('Aborted', 'AbortError')), { once: true });
      })),
      cancel: vi.fn(async () => undefined),
    };
    const controller = withSimulatedWholePhotoClick(createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, {
      createTaskId: () => 'task-stop',
      createPreview: async (image, assetId, role) => ({ assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' }),
    }));
    const running = controller.start({
      goal: 'Add balloon',
      assets: [source],
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 10,
      maxModelCostMicros: 5_000_000,
    });
    await vi.waitFor(() => expect(worker.imageEdit).toHaveBeenCalledOnce());
    emitPartial(partial0);
    expect(controller.getSnapshot().partialPreview).toEqual(partial0);

    controller.stop();
    await running;
    expect(controller.getSnapshot().partialPreview).toBeNull();
    expect(controller.getSnapshot().candidates).toHaveLength(0);
    controller.dispose();
  });
});
