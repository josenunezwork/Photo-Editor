import { GENERAL_IMAGE_VARIANTS_COPY } from './generalImageVariantsCopy';
import { describe, expect, it, vi } from 'vitest';
import { candidateFixtureOutcomes, candidateFixtureResult, candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestReconciliation, generalImageTestTurn } from '@/test/generalImageModelFixture';
import type { GeneralImageAsset, GeneralImageCanvasPort, GeneralImageModelRequest, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { createGeneralImageTaskController } from './generalImageTaskController';

function fixture() {
  const source: GeneralImageAsset = { id: 'source', name: 'Photo', role: 'source', width: 1, height: 1, rgbaBase64: btoa(String.fromCharCode(10, 20, 30, 255)) };
  let planner: GeneralImageModelRequest;
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => candidateFixtureStatus),
    propose: vi.fn(async request => { planner = request; return generalImageTestTurn(request, { kind: 'image-edit', sourceAssetId: 'source', maskAssetId: null, prompt: 'Warm the photo', explanation: 'Warm the photo' }); }),
    imageEdit: vi.fn(), experiment: vi.fn(), cancel: vi.fn(async () => undefined),
    imageVariants: vi.fn(async (request, _signal, onOutcome) => { const outcomes = await candidateFixtureOutcomes(request, planner); for (const arm of outcomes) await onOutcome?.(arm); return candidateFixtureResult(request, outcomes); }),
    selectImageVariants: vi.fn(), finishImageVariants: vi.fn(async request => ({ ...request, finished: true })), revokeImageVariants: vi.fn(),
  };
  const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn(async () => ({ status: 'published' as const, historyEntryId: 'history-1', layerId: 'layer-1', form: 'replacement' as const, binding: { documentId: 'doc', revision: 2, generation: 1 }, sourceKey: null })) };
  const controller = createGeneralImageTaskController(worker, canvas, { createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }) });
  const input = { candidateCount: 3 as const, goal: 'Warm the photo', assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 300_000, maxModelCostMicros: 2_000_000 };
  return { controller, worker, canvas, input };
}

describe('human image candidates', () => {
  it('refuses the multiplied cost before sending an image request', async () => {
    const f = fixture();
    try {
      await f.controller.start({ ...f.input, maxImageCostMicros: 299_999 });
      expect(f.worker.imageVariants).not.toHaveBeenCalled();
      expect(f.worker.imageEdit).not.toHaveBeenCalled();
      expect(f.controller.getSnapshot().candidates).toHaveLength(0);
      expect(f.controller.getSnapshot().phase).toBe('partial');
      expect(f.controller.getSnapshot().summary).toBe(GENERAL_IMAGE_VARIANTS_COPY.multipliedLimit);
      expect(f.worker.propose).toHaveBeenCalledOnce();
    } finally { f.controller.dispose(); }
  });

  it('lets the person choose, publishes exactly one result and drops the alternatives', async () => {
    const f = fixture();
    try {
      await f.controller.start(f.input);
      expect(f.controller.getSnapshot().candidates, JSON.stringify(f.controller.getSnapshot())).toHaveLength(3);
      expect(f.canvas.publish).not.toHaveBeenCalled();
      expect(f.worker.selectImageVariants).not.toHaveBeenCalled();
      const chosen = f.controller.getSnapshot().candidates[1]!;
      f.controller.selectCandidate(chosen.id);
      expect(f.controller.getSnapshot().selectedCandidateId).toBe(chosen.id);
      await expect(f.controller.keep('human')).resolves.toMatchObject({ status: 'published' });
      expect(f.canvas.publish).toHaveBeenCalledOnce();
      expect(vi.mocked(f.canvas.publish).mock.calls[0]![0].pixels).toEqual(chosen.pixels);
      expect(f.controller.getSnapshot().steps).toHaveLength(1);
      expect(f.controller.getSnapshot().candidates).toEqual([chosen]);
    } finally { f.controller.dispose(); }
  });

  it('keeps an arriving option while the remaining generation is pending', async () => {
    const f = fixture();
    let release!: () => void;
    const remaining = new Promise<void>(resolve => { release = resolve; });
    const original = vi.mocked(f.worker.imageVariants!).getMockImplementation()!;
    vi.mocked(f.worker.imageVariants!).mockImplementation(async (request, signal, onOutcome) => {
      return original(request, signal, async arm => { await onOutcome?.(arm); await remaining; });
    });
    const started = f.controller.start(f.input);
    try {
      await vi.waitFor(() => expect(f.controller.getSnapshot().selectedCandidateId).not.toBeNull());
      await expect(f.controller.keep('human')).resolves.toMatchObject({ status: 'published' });
      expect(f.canvas.publish).toHaveBeenCalledOnce();
      expect(f.worker.cancel).toHaveBeenCalledOnce();
      release(); await started;
      expect(f.controller.getSnapshot().phase).toBe('published');
      expect(f.controller.getSnapshot().candidates).toHaveLength(1);
    } finally { release(); f.controller.dispose(); }
  });
  it('does not expose or keep an option whose scope proof fails admission', async () => {
    const f = fixture();
    const original = vi.mocked(f.worker.imageVariants!).getMockImplementation()!;
    const exposed = new Set<string>();
    const unsubscribe = f.controller.subscribe(() => { for (const candidate of f.controller.getSnapshot().candidates) exposed.add(candidate.pixels.rgbaBase64); });
    let invalidPixels = '';
    vi.mocked(f.worker.imageVariants!).mockImplementation(async (request, signal, onOutcome) => original(request, signal, async arm => {
      if (arm.kind === 'candidate' && arm.receipt.ordinal === 1) {
        invalidPixels = arm.result.pixels.rgbaBase64;
        await onOutcome?.({ ...arm, result: { ...arm.result, workingOutput: { ...arm.result.workingOutput!, scopeDigest: '0'.repeat(64) } } });
      } else await onOutcome?.(arm);
    }));
    try {
      await f.controller.start(f.input);
      expect(exposed.has(invalidPixels)).toBe(false);
      expect(f.controller.getSnapshot().candidates).toHaveLength(2);
      expect(f.canvas.publish).not.toHaveBeenCalled();
    } finally { unsubscribe(); f.controller.dispose(); }
  });

  it('tries three more within the original allowance without another planner or deleting results on refusal', async () => {
    const f = fixture();
    try {
      await f.controller.start({ ...f.input, maxImageCostMicros: 600_000 });
      await f.controller.tryThreeMore!();
      expect(f.worker.imageVariants).toHaveBeenCalledTimes(2);
      expect(f.worker.propose).toHaveBeenCalledOnce();
      expect(f.controller.getSnapshot().candidates).toHaveLength(3);
      expect(f.controller.getSnapshot().imageCostMicros).toBe(600_000);
      const previous = f.controller.getSnapshot().candidates;
      await f.controller.tryThreeMore!();
      expect(f.worker.imageVariants).toHaveBeenCalledTimes(2);
      expect(f.controller.getSnapshot().candidates).toEqual(previous);
    } finally { f.controller.dispose(); }
  });

  it('does not replay the old image prompt after a new direction ends without an image batch', async () => {
    const f = fixture();
    try {
      await f.controller.start({ ...f.input, maxImageCostMicros: 900_000 });
      vi.mocked(f.worker.propose).mockImplementation(async request => generalImageTestTurn(request, request.criteriaRevision ? generalImageTestReconciliation(request) : { kind: 'finish', outcome: 'partial', summary: 'The new direction needs another tool.', unmet: [] }));
      await f.controller.correct('Use a cooler look instead');
      expect(f.controller.getSnapshot().intentRevision).toBe(1);
      await f.controller.tryThreeMore!();
      expect(f.worker.imageVariants).toHaveBeenCalledOnce();
    } finally { f.controller.dispose(); }
  });

});
