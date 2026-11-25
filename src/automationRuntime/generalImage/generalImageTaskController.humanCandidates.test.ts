import { GENERAL_IMAGE_TRANSPORT_MISMATCH_MESSAGE, GeneralImageUnsentModelRequestError } from '@/lib/automation/generalImage/errors';
import { parseGeneralImageModelRequest } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_VARIANTS_COPY } from './generalImageVariantsCopy';
import { describe, expect, it, vi } from 'vitest';
import { candidateFixtureOutcomes, candidateFixtureResult, candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestReconciliation, generalImageTestTurn } from '@/test/generalImageModelFixture';
import type { GeneralImageAsset, GeneralImageCandidate, GeneralImageCanvasPort, GeneralImageModelRequest, GeneralImagePartialPreview, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { createGeneralImageFollowupController, generalImageFollowups } from './generalImageFollowupController';
import { withSimulatedWholePhotoClick } from '@/test/generalImageWholePhotoTestHelper';
import { createGeneralImageTaskController, type GeneralImageTaskControllerOptions } from './generalImageTaskController';

function fixture(deliveryPolicy?: GeneralImageTaskControllerOptions['deliveryPolicy']) {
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
  const controller = withSimulatedWholePhotoClick(createGeneralImageTaskController(worker, canvas, { deliveryPolicy, createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }) }));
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

  it('keeps the options whose required photo checks pass after the images arrive', async () => {
    let release!: () => void;
    const wait = new Promise<void>(resolve => { release = resolve; });
    const gate = vi.fn(async (candidate: GeneralImageCandidate) => {
      await wait;
      const pass = candidate.humanOptionNumber !== 1;
      return { pass, failures: pass ? [] : ['product-hue'], measured: ['product-hue'] };
    });
    const f = fixture({ gateVetoesAccept: true, gate });
    const started = f.controller.start(f.input);
    try {
      await vi.waitFor(() => expect(gate).toHaveBeenCalledTimes(3));
      expect(f.controller.getSnapshot()).toMatchObject({ selectedCandidateId: 'candidate-1', selectedKeepCheck: 'pending' });
      expect(f.canvas.publish).not.toHaveBeenCalled();
      release();
      await started;
      const snapshot = f.controller.getSnapshot();
      expect(snapshot.candidates.map(candidate => candidate.humanOptionNumber)).toEqual([2, 3]);
      expect(snapshot).toMatchObject({ selectedCandidateId: 'candidate-2', humanCandidateBatch: { ready: 2 } });
      await expect(f.controller.keep('human')).resolves.toMatchObject({ status: 'published' });
      expect(f.canvas.publish).toHaveBeenCalledOnce();
    } finally { release(); f.controller.dispose(); await started; }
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

  it('S5: starting Try 3 more never clears earlier results until a replacement arrives, so stopping keeps them', async () => {
    const f = fixture();
    try {
      await f.controller.start({ ...f.input, maxImageCostMicros: 600_000 });
      const firstSet = f.controller.getSnapshot().candidates;
      expect(firstSet).toHaveLength(3);

      let startedSecond!: () => void;
      const secondStarted = new Promise<void>(resolve => { startedSecond = resolve; });
      vi.mocked(f.worker.imageVariants!).mockImplementationOnce(() => {
        startedSecond();
        return new Promise(() => { /* stopped before any replacement arrives */ });
      });

      const retrying = f.controller.tryThreeMore!();
      await secondStarted;
      // While the new set is running and before any replacement arrives, earlier 3 options STAY intact!
      expect(f.controller.getSnapshot().candidates).toEqual(firstSet);

      f.controller.stop();
      // Stopping leaves all 3 earlier results in place.
      expect(f.controller.getSnapshot().phase).toBe('stopped');
      expect(f.controller.getSnapshot().candidates).toHaveLength(3);
      expect(f.controller.getSnapshot().candidates.map(c => c.id)).toEqual(firstSet.map(c => c.id));
      void retrying;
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

  it('streams display-only partial previews during a three-option request without making partials keepable, then clears them on arrival', async () => {
    const f = fixture();
    let emitPartial!: (partial: GeneralImagePartialPreview) => void;
    let releaseFirst!: () => void;
    const gate = new Promise<void>(resolve => { releaseFirst = resolve; });
    const original = vi.mocked(f.worker.imageVariants!).getMockImplementation()!;
    vi.mocked(f.worker.imageVariants!).mockImplementation(async (request, signal, onOutcome, onPartial) => {
      emitPartial = partial => onPartial?.(partial);
      await gate;
      return original(request, signal, onOutcome, onPartial);
    });
    const partial0: GeneralImagePartialPreview = { index: 0, total: 2, pixels: { width: 1, height: 1, rgbaBase64: btoa(String.fromCharCode(90, 60, 40, 255)) } };
    const started = f.controller.start(f.input);
    try {
      await vi.waitFor(() => expect(f.worker.imageVariants).toHaveBeenCalledOnce());
      emitPartial(partial0);
      expect(f.controller.getSnapshot().partialPreview).toEqual(partial0);
      expect(f.controller.getSnapshot().candidates).toHaveLength(0);
      expect(await f.controller.keep()).toEqual({ status: 'invalid' });
      expect(await f.controller.keep('human')).toEqual({ status: 'invalid' });
      expect(f.canvas.publish).not.toHaveBeenCalled();

      releaseFirst();
      await started;
      expect(f.controller.getSnapshot().partialPreview).toBeNull();
      expect(f.controller.getSnapshot().candidates).toHaveLength(3);
    } finally { releaseFirst(); f.controller.dispose(); }
  });

  it('preserves all three options, local strength blending, Try 3 More and early Keep through the follow-up controller', async () => {
    const source: GeneralImageAsset = { id: 'source', name: 'Photo', role: 'source', width: 1, height: 1, rgbaBase64: btoa(String.fromCharCode(10, 20, 30, 255)) };
    let planner: GeneralImageModelRequest;
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => candidateFixtureStatus),
      propose: vi.fn(async request => { planner = request; return generalImageTestTurn(request, { kind: 'image-edit', sourceAssetId: 'source', maskAssetId: null, prompt: 'Warm the photo', explanation: 'Warm the photo' }); }),
      imageEdit: vi.fn(), experiment: vi.fn(), cancel: vi.fn(async () => undefined),
      imageVariants: vi.fn(async (request, _signal, onOutcome) => { const outcomes = await candidateFixtureOutcomes(request, planner); for (const arm of outcomes) await onOutcome?.(arm); return candidateFixtureResult(request, outcomes); }),
      selectImageVariants: vi.fn(), finishImageVariants: vi.fn(async request => ({ ...request, finished: true })), revokeImageVariants: vi.fn(),
    };
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn(async () => ({ status: 'published' as const, historyEntryId: 'history-1', layerId: 'layer-1', form: 'overlay' as const, binding: { documentId: 'doc', revision: 2, generation: 1 }, sourceKey: 'key-2' })) };
    const controller = createGeneralImageFollowupController(
      () => withSimulatedWholePhotoClick(createGeneralImageTaskController(worker, canvas, { createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }) })),
      canvas,
      1,
    );
    const session = generalImageFollowups(controller)!;
    try {
      await controller.start({ candidateCount: 3, goal: 'Warm the photo', assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: 'key-1', sharePreviews: true, maxImageCostMicros: 600_000, maxModelCostMicros: 2_000_000 });
      expect(controller.getSnapshot().humanCandidates).toBe(true);
      expect(controller.getSnapshot().candidates).toHaveLength(3);

      const secondOption = controller.getSnapshot().candidates[1]!;
      controller.selectCandidate(secondOption.id);
      expect(controller.getSnapshot().selectedCandidateId).toBe(secondOption.id);
      expect(controller.getSnapshot().candidates).toHaveLength(3);
      expect(session.preview()?.rgbaBase64).toBe(secondOption.pixels.rgbaBase64);

      session.strength(0.5);
      expect(session.snapshot().strength).toBe(0.5);
      expect(session.preview()?.rgbaBase64).not.toBe(secondOption.pixels.rgbaBase64);
      expect(session.preview()?.rgbaBase64).not.toBe(source.rgbaBase64);

      await controller.tryThreeMore!();
      expect(worker.imageVariants).toHaveBeenCalledTimes(2);
      expect(controller.getSnapshot().candidates).toHaveLength(3);

      const chosenAfterRetry = controller.getSnapshot().candidates[2]!;
      controller.selectCandidate(chosenAfterRetry.id);
      session.strength(0.5);
      await expect(controller.keep('human')).resolves.toMatchObject({ status: 'published' });
      expect(canvas.publish).toHaveBeenCalledOnce();
    } finally { controller.dispose(); }
  });

});

it.each([0, 1, 2, 3])('records the settled option count and distinguishes complete batches (%s)', async ready => {
  const f = fixture();
  const original = vi.mocked(f.worker.imageVariants!).getMockImplementation()!;
  vi.mocked(f.worker.imageVariants!).mockImplementation(async (request, signal, onOutcome) => {
    const result = await original(request, signal);
    const outcomes = result.outcomes.map((arm, index) => index < ready ? arm : { kind: 'failed' as const, receipt: arm.receipt, failure: { code: 'image-service-failed' as const, kind: 'unknown' as const, dispatch: arm.receipt.dispatch } });
    for (const arm of outcomes) await onOutcome?.(arm);
    return { ...result, outcomes };
  });
  try {
    await f.controller.start(f.input);
    expect(f.controller.getSnapshot().humanCandidateBatch).toMatchObject({ requested: 3, ready });
    expect(f.controller.getSnapshot().phase).toBe(ready === 3 ? 'ready' : 'partial');
  } finally { f.controller.dispose(); }
});
it.each([false, true])('omits image variants when image sharing is disabled (previews %s)', async sharePreviews => {
  const f = fixture();
  vi.mocked(f.worker.propose).mockImplementation(async request => {
    return generalImageTestTurn(request, { kind: 'question', question: 'What edit would you like?', options: [] });
  });
  try {
    await f.controller.start({ ...f.input, sharePreviews, maxImageCostMicros: 0 });
    expect(f.worker.propose).toHaveBeenCalledOnce();
    const request = vi.mocked(f.worker.propose).mock.calls[0]![0];
    expect(request.imageServicesAllowed).toBe(false);
    expect(request.imageVariants).toBeUndefined();
    expect(parseGeneralImageModelRequest(request)).not.toBeNull();
    expect(f.worker.imageVariants).not.toHaveBeenCalled();
  } finally { f.controller.dispose(); }
});
it('releases the model allowance and call count after a local validation refusal', async () => {
  const f = fixture();
  vi.mocked(f.worker.propose).mockRejectedValue(new GeneralImageUnsentModelRequestError());
  try {
    await f.controller.start(f.input);
    expect(f.worker.propose).toHaveBeenCalledOnce();
    expect(f.controller.getSnapshot()).toMatchObject({ modelCalls: 0, modelCostMicros: 0, modelReceipts: [] });
  } finally { f.controller.dispose(); }
});

it('releases the model allowance and call count when the worker refuses the image packet version', async () => {
  const f = fixture();
  vi.mocked(f.worker.propose).mockRejectedValue(new GeneralImageUnsentModelRequestError('transport-mismatch'));
  try {
    await f.controller.start(f.input);
    expect(f.worker.propose).toHaveBeenCalledOnce();
    expect(f.controller.getSnapshot()).toMatchObject({ modelCalls: 0, modelCostMicros: 0, modelReceipts: [] });
    expect(JSON.stringify(f.controller.getSnapshot())).toContain(GENERAL_IMAGE_TRANSPORT_MISMATCH_MESSAGE);
  } finally { f.controller.dispose(); }
});

it('settles a human batch to its computed price bounds and carries that bound to the retry price', async () => {
  const f = fixture(), original = vi.mocked(f.worker.imageVariants!).getMockImplementation()!;
  vi.mocked(f.worker.imageVariants!).mockImplementation(async (request, signal, onOutcome) => {
    const result = await original(request, signal);
    const outcomes = result.outcomes.map(arm => arm.kind === 'candidate' ? { ...arm, receipt: { ...arm.receipt, reservedMicros: 40_000, retainedMicros: 40_000 }, result: { ...arm.result, chargedMicros: 40_000 } } : arm);
    for (const arm of outcomes) await onOutcome?.(arm);
    return { ...result, outcomes };
  });
  try {
    await f.controller.start(f.input);
    expect(f.controller.getSnapshot().imageCostMicros).toBe(120_000);
    expect(f.controller.getSnapshot().candidates).toHaveLength(3);
    expect(f.controller.getSnapshot().humanCandidateBatch).toEqual({ requested: 3, ready: 3, failures: [], imageBoundMicros: 40_000 });
  } finally { f.controller.dispose(); }
});


it('names a failed option and retries only it without replacing the ready options or rerunning the planner', async () => {
  const f = fixture(), original = vi.mocked(f.worker.imageVariants!).getMockImplementation()!;
  vi.mocked(f.worker.imageVariants!).mockImplementationOnce(async (request, signal, onOutcome) => {
    const result = await original(request, signal);
    const outcomes = result.outcomes.map((arm, index) => index === 1 ? { kind: 'failed' as const, receipt: { ...arm.receipt, dispatch: 'notSent' as const, dispatchedAt: null, retainedMicros: 0 }, failure: { code: 'image-service-failed' as const, kind: 'rate' as const, dispatch: 'notSent' as const } } : arm);
    for (const arm of outcomes) await onOutcome?.(arm);
    return { ...result, outcomes };
  });
  try {
    await f.controller.start(f.input);
    const previous = f.controller.getSnapshot().candidates;
    expect(f.controller.getSnapshot().humanCandidateBatch).toMatchObject({ requested: 3, ready: 2, failures: [{ option: 2, kind: 'rate', dispatch: 'notSent' }] });
    await f.controller.retryFailedOption?.(2);
    expect(f.worker.propose).toHaveBeenCalledOnce();
    expect(f.worker.imageVariants).toHaveBeenCalledTimes(2);
    expect(vi.mocked(f.worker.imageVariants!).mock.calls[1]![0].variants).toHaveLength(1);
    expect(f.controller.getSnapshot().candidates).toHaveLength(3);
    expect(f.controller.getSnapshot().candidates).toEqual(expect.arrayContaining([...previous]));
    expect(f.controller.getSnapshot().candidates.map(candidate => candidate.humanOptionNumber).sort()).toEqual([1, 2, 3]);
    expect(f.controller.getSnapshot().humanCandidateBatch).toMatchObject({ requested: 3, ready: 3, failures: [] });
    expect(f.controller.getSnapshot().imageCostMicros).toBe(300_000);
    await f.controller.retryFailedOption?.(2);
    expect(f.worker.imageVariants).toHaveBeenCalledTimes(2);
    expect(f.canvas.publish).not.toHaveBeenCalled();
  } finally { f.controller.dispose(); }
});


it('keeps sent failures charged and refuses a retry that cannot fit the remaining allowance', async () => {
  const f = fixture(), original = vi.mocked(f.worker.imageVariants!).getMockImplementation()!;
  vi.mocked(f.worker.imageVariants!).mockImplementation(async (request, signal, onOutcome) => {
    const result = await original(request, signal);
    const outcomes = result.outcomes.map((arm, index) => index === 1 ? { kind: 'failed' as const, receipt: arm.receipt, failure: { code: 'image-service-failed' as const, kind: 'unknown' as const, dispatch: 'sent' as const } } : arm);
    for (const arm of outcomes) await onOutcome?.(arm);
    return { ...result, outcomes };
  });
  try {
    await f.controller.start(f.input);
    const ready = f.controller.getSnapshot().candidates;
    expect(f.controller.getSnapshot().imageCostMicros).toBe(300_000);
    await f.controller.retryFailedOption?.(2);
    expect(f.worker.imageVariants).toHaveBeenCalledOnce();
    expect(f.controller.getSnapshot().candidates).toEqual(ready);
    expect(f.controller.getSnapshot().summary).toBe(GENERAL_IMAGE_VARIANTS_COPY.spendingLimit);
  } finally { f.controller.dispose(); }
});


it('omits variants when previews are withheld even with an image allowance', async () => {
  const f = fixture();
  vi.mocked(f.worker.propose).mockImplementation(async request => generalImageTestTurn(request, { kind: 'question', question: 'Which change?', options: [] }));
  try {
    await f.controller.start({ ...f.input, sharePreviews: false });
    const sent = vi.mocked(f.worker.propose).mock.calls[0]![0];
    expect(sent.imageVariants).toBeUndefined();
    expect(sent.previews).toEqual([]);
    expect(parseGeneralImageModelRequest(sent)).not.toBeNull();
    expect(f.controller.getSnapshot().phase).toBe('needs-input');
  } finally { f.controller.dispose(); }
});


it('reports an uncertain retry separately from the released original attempt while retaining ready options', async () => {
  const f = fixture(), original = vi.mocked(f.worker.imageVariants!).getMockImplementation()!;
  vi.mocked(f.worker.imageVariants!).mockImplementationOnce(async (request, signal, onOutcome) => {
    const result = await original(request, signal);
    const outcomes = result.outcomes.map((arm, index) => index === 1 ? { kind: 'failed' as const, receipt: { ...arm.receipt, dispatch: 'notSent' as const, dispatchedAt: null, retainedMicros: 0 }, failure: { code: 'image-service-failed' as const, kind: 'rate' as const, dispatch: 'notSent' as const } } : arm);
    for (const arm of outcomes) await onOutcome?.(arm);
    return { ...result, outcomes };
  }).mockRejectedValueOnce(new Error('Disconnected'));
  try {
    await f.controller.start(f.input);
    const ready = f.controller.getSnapshot().candidates;
    await f.controller.retryFailedOption?.(2);
    expect(f.controller.getSnapshot().humanCandidateBatch).toMatchObject({ requested: 3, ready: 2, failures: [{ option: 2, kind: 'unknown', dispatch: 'unknown' }] });
    expect(f.controller.getSnapshot().imageCostMicros).toBe(300_000);
    expect(f.controller.getSnapshot().candidates).toEqual(ready);
  } finally { f.controller.dispose(); }
});

it('ends a deterministic input-failed image batch without paying for planner repair', async () => {
  const f = fixture();
  const original = vi.mocked(f.worker.imageVariants!).getMockImplementation()!;
  vi.mocked(f.worker.imageVariants!).mockImplementationOnce(async (request, signal) => {
    const result = await original(request, signal);
    const outcomes = result.outcomes.map(arm => ({ kind: 'failed' as const, receipt: { ...arm.receipt, dispatch: 'notSent' as const, dispatchedAt: null, retainedMicros: 0 }, failure: { code: 'image-service-failed' as const, kind: 'input' as const, dispatch: 'notSent' as const, reason: 'token-count-rejected' as const } }));
    return { ...result, outcomes };
  });
  try {
    await f.controller.start(f.input);
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'failed', imageServiceFailure: 'token-count-rejected', imageCostMicros: 0 });
    expect(f.worker.propose).toHaveBeenCalledOnce();
    expect(f.canvas.publish).not.toHaveBeenCalled();
  } finally { f.controller.dispose(); }
});
