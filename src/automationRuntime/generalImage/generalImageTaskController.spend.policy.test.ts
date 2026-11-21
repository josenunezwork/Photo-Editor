import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { candidateFixtureResult, candidateFixtureStatus, streamCandidateFixtureOutcomes } from '@/test/generalImageCandidateFixture';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GeneralImageImageServiceError, GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_PROVIDER_REFUSAL_COPY } from '@/lib/automation/generalImage/imageProviderRefusalCopy';
import { GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA } from '@/lib/automation/generalImage/imageVariantTypes';
import { generalImageStopSettlementCopy } from '@/lib/automation/generalImage/imageSpend';
import {
  GENERAL_IMAGE_PAID_ENTRY_POINTS,
  describePendingPaidAction,
  type GeneralImagePaidEntryPointId,
} from '@/lib/automation/generalImage/paidActionDisclosure';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageCanvasPort,
  type GeneralImageModelRequest,
  type GeneralImagePace,
  type GeneralImageServiceResult,
  type GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import { createGeneralImageFollowupController, generalImageFollowups } from './generalImageFollowupController';
import { createGeneralImageTaskController } from './generalImageTaskController';

const sourcePixels = encodeGeneralImagePixels(4, 2, new Uint8Array(4 * 2 * 4).fill(120))!;
const sourceAsset: GeneralImageAsset = { id: 'source', name: 'lockers.webp', role: 'source', ...sourcePixels };
const maskBytes = new Uint8Array(4 * 2 * 4);
for (let i = 0; i < 4; i += 1) maskBytes.set([255, 255, 255, 255], i * 4);
const personMask: GeneralImageAsset = { id: 'mask', name: 'Marked area', role: 'mask', ...encodeGeneralImagePixels(4, 2, maskBytes)! };

const geminiService = {
  provider: 'gemini',
  model: 'gemini-nano-banana-2.1',
  maxCostMicrosPerCall: 1_500_000,
  executionRevision: 'gemini-image-jpeg-v4',
} as const;

function editedPixels(delta: number) {
  const bytes = new Uint8Array(decodeGeneralImagePixels(sourceAsset)!);
  for (let i = 0; i < 4; i += 1) bytes[i * 4] = Math.min(255, bytes[i * 4]! + delta);
  return encodeGeneralImagePixels(4, 2, bytes)!;
}

function makeTaskFixture(options: Readonly<{
  criticVerdict: 'accept' | 'revise' | 'reject' | 'uncertain';
  pace?: GeneralImagePace;
  twoRequirements?: boolean;
}>) {
  let editIndex = 0;
  let plannerStep = 0;
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => ({
      version: GENERAL_IMAGE_PROTOCOL,
      workerId: 'worker-spend',
      runtime: 'ready' as const,
      provider: 'openai',
      model: 'planner',
      providerReady: true,
      modelRouting: GENERAL_IMAGE_TEST_POLICY,
      imageService: geminiService,
      generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
    })),
    propose: vi.fn(async (request: GeneralImageModelRequest) => {
      if (request.role === 'planner') {
        plannerStep += 1;
        if (options.twoRequirements && plannerStep === 1) {
          return generalImageTestTurn(request, { kind: 'plan', requirements: ['Fix locker contents.', 'Refine reflections.'], summary: 'Two requirements.' });
        }
        return generalImageTestTurn(request, {
          kind: 'image-edit',
          sourceAssetId: 'source',
          maskAssetId: 'mask',
          prompt: `Make locker glass contents realistic (attempt ${String(plannerStep)})`,
          explanation: `Paid image edit attempt ${String(plannerStep)}`,
          requirementIds: options.twoRequirements ? ['req-1'] : undefined,
        });
      }
      return generalImageTestTurn(request, {
        kind: 'critique',
        verdict: options.criticVerdict,
        summary: options.criticVerdict === 'accept'
          ? 'Locker contents look real.'
          : 'The white case still looks slightly pasted in; recommend trying again.',
        issues: options.criticVerdict === 'accept' ? [] : ['White case needs deeper shelf shadow.'],
        metRequirementIds: options.criticVerdict === 'accept' ? ['req-1'] : [],
        unmetRequirementIds: options.criticVerdict === 'accept'
          ? (options.twoRequirements ? ['req-2'] : [])
          : request.requirements.map(r => r.id),
      });
    }),
    experiment: vi.fn(),
    imageEdit: vi.fn(async () => {
      editIndex += 1;
      return {
        pixels: editedPixels(20 * editIndex),
        summary: `Gemini draft ${String(editIndex)}`,
        measurements: {},
        chargedMicros: 47_000,
        costStatus: 'actual' as const,
        reservedMicros: 1_500_000,
      };
    }),
    cancel: vi.fn(async () => undefined),
  };
  const canvas: GeneralImageCanvasPort = {
    capture: vi.fn(),
    publish: vi.fn(async () => ({
      status: 'published' as const,
      historyEntryId: 'h-1',
      layerId: 'l-1',
      form: 'overlay' as const,
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: 'src-1',
    })),
  };
  let seq = 0;
  const controller = createGeneralImageTaskController(worker, canvas, {
    createTaskId: () => `task-${++seq}`,
    createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
  });
  if (options.pace) controller.setPace(options.pace);
  const start = () => controller.start({
    goal: 'Make what you see through the locker glass look real.',
    assets: [sourceAsset, personMask],
    areaEdit: true,
    areaOrigin: 'person',
    binding: { documentId: 'doc-1', revision: 1, generation: 1 },
    sourceKey: 'src-1',
    sharePreviews: true,
    maxImageCostMicros: 10_000_000, // Plenty of budget for 6+ calls if the loop weren't capped!
    maxModelCostMicros: 5_000_000,
  });
  return { controller, worker, canvas, start };
}

describe('one paid draft per Start policy (no automatic paid repair loop)', () => {
  it.each(['accept', 'revise', 'reject', 'uncertain'] as const)(
    'makes at most one paid image call per Start under critic verdict "%s" (even with $10.00 allowance and until-accepted pace)',
    async verdict => {
      const f = makeTaskFixture({ criticVerdict: verdict, pace: 'until-accepted' });
      try {
        await f.start();
        expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);
        const view = f.controller.getSnapshot();
        expect(view.candidates).toHaveLength(1);
        expect(view.selectedCandidateId).toBe('candidate-1');
        expect(view.imageCostMicros).toBe(47_000);
        if (verdict === 'accept') {
          expect(view.phase).toBe('ready');
          expect(view.candidates[0]?.review).toBe('accepted');
        } else {
          expect(['partial', 'ready']).toContain(view.phase);
          expect(view.candidates[0]?.reviewSummary).toContain('recommend trying again');
          expect(view.candidates[0]?.review).toBe(verdict === 'revise' ? 'revise' : verdict === 'reject' ? 'rejected' : 'unreviewed');
        }
      } finally {
        f.controller.dispose();
      }
    },
  );

  it('prevents until-complete from automatically making a second paid call even when requirements remain open', async () => {
    const f = makeTaskFixture({ criticVerdict: 'accept', pace: 'until-complete', twoRequirements: true });
    try {
      await f.start();
      expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);
      expect(f.controller.getSnapshot().phase).toBe('ready');
    } finally {
      f.controller.dispose();
    }
  });

  it('never automatically retries a second paid image call after a dispatched paid call fails', async () => {
    const f = makeTaskFixture({ criticVerdict: 'accept', pace: 'until-accepted' });
    vi.mocked(f.worker.imageEdit).mockRejectedValue(new Error('provider returned 500 after dispatch'));
    vi.mocked(f.worker.propose).mockImplementation(async (request: GeneralImageModelRequest) => {
      if (request.role === 'planner' && request.imageServicesAllowed) {
        return generalImageTestTurn(request, {
          kind: 'image-edit',
          sourceAssetId: 'source',
          maskAssetId: 'mask',
          prompt: 'Make locker glass contents realistic',
          explanation: 'Attempt paid image edit',
        });
      }
      return generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Stopped after paid failure.', unmet: ['Locker glass'] });
    });
    try {
      await f.start();
      expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);
    } finally {
      f.controller.dispose();
    }
  });

  it('allows unpaid on-device experiments to keep iterating when the critic requests revision', async () => {
    let experimentCount = 0;
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'worker-local',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'planner',
        providerReady: true,
        modelRouting: GENERAL_IMAGE_TEST_POLICY,
        imageService: null,
      })),
      propose: vi.fn(async request => {
        if (request.role === 'planner') {
          return generalImageTestTurn(request, {
            kind: 'experiment',
            program: `def edit(images, context): return images['source'] # step ${String(experimentCount + 1)}`,
            explanation: `On-device attempt ${String(experimentCount + 1)}`,
          });
        }
        return generalImageTestTurn(request, experimentCount < 2
          ? { kind: 'critique', verdict: 'revise', summary: 'Try a bit stronger.', issues: ['Too subtle'], metRequirementIds: [], unmetRequirementIds: ['req-1'] }
          : { kind: 'critique', verdict: 'accept', summary: 'Looks right.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [] });
      }),
      experiment: vi.fn(async () => {
        experimentCount += 1;
        return { kind: 'candidate' as const, pixels: editedPixels(15 * experimentCount), report: { summary: `Local ${String(experimentCount)}`, measurements: {} } };
      }),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, {
      createTaskId: () => 'task-local',
      createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
    });
    try {
      await controller.start({
        goal: 'Adjust exposure locally.',
        assets: [sourceAsset, personMask],
        areaEdit: true,
        areaOrigin: 'person',
        binding: { documentId: 'doc-1', revision: 1, generation: 1 },
        sourceKey: 'src-1',
        sharePreviews: true,
        maxImageCostMicros: 0,
        maxModelCostMicros: 5_000_000,
      });
      expect(worker.experiment).toHaveBeenCalledTimes(2);
      expect(controller.getSnapshot().phase).toBe('ready');
    } finally {
      controller.dispose();
    }
  });
});

describe('Stop always settles in-flight paid reservations without timeout release (Rulings 1, 2, 3, 4, 5)', () => {
  it('aborts the edit transport before the first provider POST even if the cancel request is lost', async () => {
    const f = makeTaskFixture({ criticVerdict: 'accept' });
    let releaseRaster!: () => void;
    const raster = new Promise<void>(resolve => { releaseRaster = resolve; });
    const providerPost = vi.fn();
    vi.mocked(f.worker.cancel).mockRejectedValue(new Error('Cancel request was lost.'));
    vi.mocked(f.worker.imageEdit).mockImplementationOnce(async (_request, signal) => {
      await raster;
      if (signal.aborted) throw new GeneralImageImageServiceError('unknown', 'notSent');
      providerPost();
      return { pixels: editedPixels(30), summary: 'Late edit', measurements: {}, chargedMicros: 47_000, costStatus: 'actual' };
    });
    const pending = f.start();
    try {
      await vi.waitFor(() => expect(f.worker.imageEdit).toHaveBeenCalledOnce());
      f.controller.stop();
      releaseRaster();
      await pending;
      expect(providerPost).not.toHaveBeenCalled();
      expect(f.controller.getSnapshot()).toMatchObject({ phase: 'stopped', imageHeldMicros: 0, imageCostMicros: 0, candidates: [] });
    } finally {
      releaseRaster();
      f.controller.dispose();
      await pending;
    }
  });

  it('S3 (5s and 25s): settles reported $0.047 usage late after Stop without a 20s timeout release, discards pixels, and leaves $0 held', async () => {
    vi.useFakeTimers();
    try {
      const f = makeTaskFixture({ criticVerdict: 'accept', pace: 'until-accepted' });
      let resolveEdit!: (result: GeneralImageServiceResult) => void;
      let imageSignal!: AbortSignal;
      vi.mocked(f.worker.imageEdit).mockImplementationOnce((_req, signal) => {
        imageSignal = signal;
        return new Promise(resolve => { resolveEdit = resolve; });
      });
      try {
        const pending = f.start();
        await vi.waitFor(() => expect(f.worker.imageEdit).toHaveBeenCalledTimes(1));
        expect(f.controller.getSnapshot().imageHeldMicros).toBe(1_500_000);

        f.controller.stop();
        expect(f.worker.cancel).toHaveBeenCalledWith('task-1');
        expect(imageSignal.aborted).toBe(true);
        expect(f.controller.getSnapshot().phase).toBe('stopped');
        expect(f.controller.getSnapshot().stopSettlement).toMatchObject({
          status: 'settling',
          heldMicros: 1_500_000,
          totalSpentMicros: 0,
        });

        // 25 seconds later: hold is STILL open (NEVER released because a clock ran out!).
        await vi.advanceTimersByTimeAsync(25_000);
        expect(imageSignal.aborted).toBe(true);
        expect(f.controller.getSnapshot().imageHeldMicros).toBe(1_500_000);
        expect(f.controller.getSnapshot().stopSettlement?.status).toBe('settling');

        // Provider finishes at 25s and reports $0.047 usage late.
        resolveEdit({
          pixels: editedPixels(30),
          summary: 'Late Gemini draft',
          measurements: {},
          chargedMicros: 47_000,
          costStatus: 'actual',
          reservedMicros: 1_500_000,
        });
        await pending;

        const settled = f.controller.getSnapshot();
        expect(settled.phase).toBe('stopped');
        expect(settled.imageHeldMicros).toBe(0);
        expect(settled.imageUnconfirmedMicros ?? 0).toBe(0);
        expect(settled.imageCostMicros).toBe(47_000);
        expect(settled.candidates).toEqual([]);
        expect(settled.imageReceipts).toEqual([
          expect.objectContaining({ chargedMicros: 47_000, costStatus: 'actual', reservedMicros: 1_500_000 }),
        ]);
        expect(settled.stopSettlement).toMatchObject({
          status: 'settled',
          stoppedCallMicros: 47_000,
          totalSpentMicros: 47_000,
          heldMicros: 0,
          unconfirmedMicros: 0,
        });
        const sentence = generalImageStopSettlementCopy(settled.stopSettlement!);
        expect(sentence).not.toMatch(/^Stopped/);
        expect(sentence).toContain('$0.047');
        expect(sentence).toContain('nothing is held');
      } finally {
        f.controller.dispose();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('settles via worker 422 receipt error after Stop and labels a no-usage pricing-code figure as estimated', async () => {
    const f = makeTaskFixture({ criticVerdict: 'accept', pace: 'until-accepted' });
    let rejectEdit!: (error: Error) => void;
    vi.mocked(f.worker.imageEdit).mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectEdit = reject; }));
    try {
      const pending = f.start();
      await vi.waitFor(() => expect(f.worker.imageEdit).toHaveBeenCalledTimes(1));

      f.controller.stop();
      rejectEdit(new GeneralImageImageServiceError('unknown', 'sent', undefined, undefined, {
        chargedMicros: 795_456,
        costStatus: 'upper-bound',
        reservedMicros: 1_500_000,
      }));
      await pending;

      const settled = f.controller.getSnapshot();
      expect(settled.imageHeldMicros).toBe(0);
      expect(settled.imageCostMicros).toBe(795_456);
      expect(settled.stopSettlement).toMatchObject({
        status: 'settled-estimated',
        stoppedCallMicros: 795_456,
        totalSpentMicros: 795_456,
        estimated: true,
        heldMicros: 0,
      });
      const copy = generalImageStopSettlementCopy(settled.stopSettlement!);
      expect(copy).toContain('$0.796');
      expect(copy).toContain('estimated');
      expect(copy).toContain('did not report usage');
    } finally {
      f.controller.dispose();
    }
  });

  it('marks an unanswered stopped call as unconfirmed (counted at the held amount, never released to zero)', async () => {
    const f = makeTaskFixture({ criticVerdict: 'accept', pace: 'until-accepted' });
    let rejectEdit!: (error: Error) => void;
    vi.mocked(f.worker.imageEdit).mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectEdit = reject; }));
    try {
      const pending = f.start();
      await vi.waitFor(() => expect(f.worker.imageEdit).toHaveBeenCalledTimes(1));

      f.controller.stop();
      rejectEdit(new GeneralImageImageServiceError('unknown', 'unknown'));
      await pending;

      const unconfirmed = f.controller.getSnapshot();
      expect(unconfirmed.imageHeldMicros).toBe(0);
      expect(unconfirmed.imageUnconfirmedMicros).toBe(1_500_000);
      expect(unconfirmed.imageCostMicros).toBe(1_500_000);
      expect(unconfirmed.stopSettlement).toMatchObject({
        status: 'unconfirmed',
        totalSpentMicros: 0,
        heldMicros: 0,
        unconfirmedMicros: 1_500_000,
      });
      expect(generalImageStopSettlementCopy(unconfirmed.stopSettlement!)).toContain(
        '$1.50 is counted for an image the service has not confirmed.',
      );
    } finally {
      f.controller.dispose();
    }
  });

  it('S4: Start Again while an earlier call is still open on a $2.00 allowance dispatches zero extra paid calls (never $2.60)', async () => {
    const f = makeTaskFixture({ criticVerdict: 'accept', pace: 'until-accepted' });
    let resolveFirst!: (result: GeneralImageServiceResult) => void;
    vi.mocked(f.worker.imageEdit).mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve; }));
    vi.mocked(f.canvas.capture).mockResolvedValue({
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: 'src-1',
      asset: sourceAsset,
    });
    try {
      const pending = f.controller.start({
        goal: 'Make locker glass look real.',
        assets: [sourceAsset, personMask],
        areaEdit: true,
        areaOrigin: 'person',
        binding: { documentId: 'doc-1', revision: 1, generation: 1 },
        sourceKey: 'src-1',
        sharePreviews: true,
        maxImageCostMicros: 2_000_000,
        maxModelCostMicros: 5_000_000,
      });
      await vi.waitFor(() => expect(f.worker.imageEdit).toHaveBeenCalledTimes(1));
      f.controller.stop();

      // Call 1 is STILL open ($1.50 held of $2.00 -> $0.50 left < $1.50).
      // Pressing Start Again MUST NOT dispatch a second paid call!
      await f.controller.continueAssignment(null);
      expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);

      // Call 1 settles at $1.30 -> total spent is $1.30 <= $2.00.
      resolveFirst({
        pixels: editedPixels(30),
        summary: 'First late',
        measurements: {},
        chargedMicros: 1_300_000,
        costStatus: 'actual',
        reservedMicros: 1_500_000,
      });
      await pending;
      expect(f.controller.getSnapshot().imageCostMicros).toBe(1_300_000);
      expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);
    } finally {
      f.controller.dispose();
    }
  });

  it('S1: Start Again after a stopped 3-option run always dispatches ONE image, never inheriting 3', async () => {
    const f = makeTaskFixture({ criticVerdict: 'accept', pace: 'until-accepted' });
    let variantsCalls = 0;
    f.worker.status = vi.fn(async () => ({
      ...candidateFixtureStatus,
      workerId: 'worker-spend',
      modelRouting: GENERAL_IMAGE_TEST_POLICY,
      imageService: geminiService,
    }));
    f.worker.imageVariants = vi.fn<NonNullable<GeneralImageWorkerPort['imageVariants']>>(async req => {
      variantsCalls += 1;
      return candidateFixtureResult(req, req.variants.map((_v, ordinal) => ({
        kind: 'failed' as const,
        receipt: { taskId: req.taskId, intentEpoch: req.intentEpoch, batchId: 'batch', variantId: `v-${ordinal}`, ordinal, reservedMicros: 1_500_000, retainedMicros: 47_000, dispatch: 'sent' as const, dispatchedAt: 1, settledAt: 2, actual: { chargedMicros: 47_000, costStatus: 'actual' as const, reservedMicros: 1_500_000, usage: { textInputTokens: 1, imageInputTokens: 1, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 1 } } },
        failure: { code: 'image-service-failed' as const, kind: 'unknown' as const, dispatch: 'sent' as const },
      })));
    });
    f.worker.selectImageVariants = vi.fn();
    f.worker.finishImageVariants = vi.fn(async req => ({ ...req, finished: true as const }));
    f.worker.revokeImageVariants = vi.fn();
    vi.mocked(f.canvas.capture).mockResolvedValue({
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: 'src-1',
      asset: sourceAsset,
    });
    try {
      await f.controller.start({
        candidateCount: 3,
        goal: 'Make locker glass look real.',
        assets: [sourceAsset, personMask],
        areaEdit: true,
        areaOrigin: 'person',
        binding: { documentId: 'doc-1', revision: 1, generation: 1 },
        sourceKey: 'src-1',
        sharePreviews: true,
        maxImageCostMicros: 10_000_000,
        maxModelCostMicros: 5_000_000,
      });
      expect(variantsCalls).toBe(1);
      f.controller.stop();

      // Start Again (continueAssignment) MUST dispatch ONE single edit, NEVER another 3-option batch!
      await f.controller.continueAssignment(null);
      expect(variantsCalls).toBe(1);
      expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);
    } finally {
      f.controller.dispose();
    }
  });

  it('S1 + Ruling 4: continueWithThreeOptions is explicit, and correct() after 3 options dispatches at most 1 image', async () => {
    const f = makeTaskFixture({ criticVerdict: 'accept', pace: 'until-accepted' });
    let variantsCalls = 0;
    f.worker.status = vi.fn(async () => ({
      ...candidateFixtureStatus,
      workerId: 'worker-spend',
      modelRouting: GENERAL_IMAGE_TEST_POLICY,
      imageService: geminiService,
    }));
    f.worker.imageVariants = vi.fn<NonNullable<GeneralImageWorkerPort['imageVariants']>>(async req => {
      variantsCalls += 1;
      return candidateFixtureResult(req, req.variants.map((_v, ordinal) => ({
        kind: 'failed' as const,
        receipt: { taskId: req.taskId, intentEpoch: req.intentEpoch, batchId: 'batch', variantId: `v-${ordinal}`, ordinal, reservedMicros: 1_500_000, retainedMicros: 47_000, dispatch: 'sent' as const, dispatchedAt: 1, settledAt: 2, actual: { chargedMicros: 47_000, costStatus: 'actual' as const, reservedMicros: 1_500_000, usage: { textInputTokens: 1, imageInputTokens: 1, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 1 } } },
        failure: { code: 'image-service-failed' as const, kind: 'unknown' as const, dispatch: 'sent' as const },
      })));
    });
    f.worker.selectImageVariants = vi.fn();
    f.worker.finishImageVariants = vi.fn(async req => ({ ...req, finished: true as const }));
    f.worker.revokeImageVariants = vi.fn();
    vi.mocked(f.canvas.capture).mockResolvedValue({
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: 'src-1',
      asset: sourceAsset,
    });
    try {
      await f.controller.start({
        candidateCount: 3,
        goal: 'Make locker glass look real.',
        assets: [sourceAsset, personMask],
        areaEdit: true,
        areaOrigin: 'person',
        binding: { documentId: 'doc-1', revision: 1, generation: 1 },
        sourceKey: 'src-1',
        sharePreviews: true,
        maxImageCostMicros: 10_000_000,
        maxModelCostMicros: 20_000_000,
      });
      expect(variantsCalls).toBe(1);
      f.controller.stop();

      // Explicit continueWithThreeOptions dispatches a 3-option batch.
      await f.controller.continueWithThreeOptions!(null);
      expect(variantsCalls).toBe(2);
      expect(f.worker.imageEdit).toHaveBeenCalledTimes(0);

      // Stopping and calling continueAssignment (Start Again) still dispatches only 1 image.
      f.controller.stop();
      await f.controller.continueAssignment(null);
      expect(variantsCalls).toBe(2);
      expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);
    } finally {
      f.controller.dispose();
    }
  });

  it('S2 + Ruling 1 & 2: polls worker.spendLedger after stopping 3 in-flight variants and settles all 3 late + supports clearing unconfirmed holds', async () => {
    const f = makeTaskFixture({ criticVerdict: 'accept', pace: 'until-accepted' });
    let ledgerState: 'held' | 'settled' | 'unconfirmed' | 'cleared' = 'held';
    let lastAssignmentId = '';
    let lastTaskId = '';
    f.worker.status = vi.fn(async () => ({
      ...candidateFixtureStatus,
      workerId: 'worker-spend',
      modelRouting: GENERAL_IMAGE_TEST_POLICY,
      imageService: geminiService,
    }));
    let rejectVariants!: (err: Error) => void;
    f.worker.imageVariants = vi.fn<NonNullable<GeneralImageWorkerPort['imageVariants']>>((req, signal) => {
      lastTaskId = req.taskId;
      return new Promise((_resolve, reject) => {
        rejectVariants = reject;
        signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      });
    });
    f.worker.selectImageVariants = vi.fn();
    f.worker.finishImageVariants = vi.fn(async req => ({ ...req, finished: true as const }));
    f.worker.revokeImageVariants = vi.fn();
    const makeLedger = () => {
      const calls = [0, 1, 2].map(idx => {
        if (ledgerState === 'held') {
          return { reservationId: `res-${idx}`, assignmentId: lastAssignmentId, taskId: lastTaskId, status: 'held' as const, reservedMicros: 1_500_000, heldAt: 1 };
        }
        if (ledgerState === 'settled') {
          return { reservationId: `res-${idx}`, assignmentId: lastAssignmentId, taskId: lastTaskId, status: 'settled' as const, reservedMicros: 1_500_000, heldAt: 1, chargedMicros: 47_000, costStatus: 'actual' as const, overageMicros: 0, usage: { textInputTokens: 1, imageInputTokens: 1, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 1 }, settledAt: 2 };
        }
        if (ledgerState === 'unconfirmed') {
          return { reservationId: `res-${idx}`, assignmentId: lastAssignmentId, taskId: lastTaskId, status: 'unconfirmed' as const, reservedMicros: 1_500_000, heldAt: 1 };
        }
        return { reservationId: `res-${idx}`, assignmentId: lastAssignmentId, taskId: lastTaskId, status: 'cleared' as const, reservedMicros: 1_500_000, heldAt: 1, clearedAt: 3 };
      });
      const settledMicros = ledgerState === 'settled' ? 141_000 : 0;
      const heldMicros = ledgerState === 'held' ? 4_500_000 : 0;
      const unconfirmedMicros = ledgerState === 'unconfirmed' ? 4_500_000 : 0;
      return {
        assignmentId: lastAssignmentId,
        allowanceMicros: 10_000_000,
        settledMicros,
        heldMicros,
        unconfirmedMicros,
        remainingMicros: 10_000_000 - settledMicros - heldMicros - unconfirmedMicros,
        calls,
      };
    };
    f.worker.spendLedger = vi.fn(async assignmentId => {
      if (assignmentId) lastAssignmentId = assignmentId;
      const assignment = makeLedger();
      return { version: GENERAL_IMAGE_PROTOCOL, assignment, unconfirmed: assignment.calls.filter(c => c.status === 'unconfirmed') };
    });
    f.worker.clearUnconfirmedHold = vi.fn(async reservationId => {
      ledgerState = 'cleared';
      const assignment = makeLedger();
      return { version: GENERAL_IMAGE_PROTOCOL, cleared: true as const, reservationId, assignment, unconfirmed: assignment.calls.filter(c => c.status === 'unconfirmed') };
    });
    // Use a fast poll interval for test speed.
    const fastController = createGeneralImageTaskController(f.worker, f.canvas, {
      createTaskId: () => `fast-${Math.random().toString(36).slice(2, 8)}`,
      createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
      spendLedgerPollMs: 25,
    });
    try {
      const pending = fastController.start({
        candidateCount: 3,
        goal: 'Make locker glass look real.',
        assets: [sourceAsset, personMask],
        areaEdit: true,
        areaOrigin: 'person',
        binding: { documentId: 'doc-1', revision: 1, generation: 1 },
        sourceKey: 'src-1',
        sharePreviews: true,
        maxImageCostMicros: 10_000_000,
        maxModelCostMicros: 5_000_000,
      });
      await vi.waitFor(() => expect(f.worker.imageVariants).toHaveBeenCalledTimes(1));
      lastAssignmentId = fastController.getSnapshot().assignmentId!;

      fastController.stop();
      await pending;

      // Immediately after Stop, all 3 holds ($4.50) remain counted while settling in the worker.
      expect(fastController.getSnapshot().imageHeldMicros).toBe(4_500_000);
      expect(fastController.getSnapshot().stopSettlement?.status).toBe('settling');

      // Worker settles all 3 late at $0.047 each ($0.141 total) -> controller picks it up from ledger.
      ledgerState = 'settled';
      await vi.waitFor(() => expect(fastController.getSnapshot().stopSettlement?.status).toBe('settled'));
      expect(fastController.getSnapshot().imageHeldMicros).toBe(0);
      expect(fastController.getSnapshot().imageCostMicros).toBe(141_000);
      expect(fastController.getSnapshot().stopSettlement).toMatchObject({
        status: 'settled',
        totalSpentMicros: 141_000,
        stoppedCallMicros: 141_000,
        stoppedCallCount: 3,
      });

      // Also verify clearUnconfirmedHold updates the view from the worker's response.
      ledgerState = 'unconfirmed';
      await fastController.refreshSpendLedger!();
      expect(fastController.getSnapshot().imageUnconfirmedMicros).toBe(4_500_000);
      await fastController.clearUnconfirmedHold!('res-0');
      expect(fastController.getSnapshot().imageUnconfirmedMicros).toBe(0);
      expect(fastController.getSnapshot().imageCostMicros).toBe(0);
      void rejectVariants;
    } finally {
      fastController.dispose();
      f.controller.dispose();
    }
  });

  it('aborts and cancels cleanly when disposed while a paid call is in flight', async () => {
    const f = makeTaskFixture({ criticVerdict: 'accept', pace: 'until-accepted' });
    let imageSignal!: AbortSignal;
    let rejectEdit!: (error: Error) => void;
    vi.mocked(f.worker.imageEdit).mockImplementationOnce((_req, signal) => {
      imageSignal = signal;
      return new Promise((_resolve, reject) => { rejectEdit = reject; });
    });
    const pending = f.start();
    await vi.waitFor(() => expect(f.worker.imageEdit).toHaveBeenCalledTimes(1));

    f.controller.dispose();
    expect(f.worker.cancel).toHaveBeenCalledWith('task-1');
    expect(imageSignal.aborted).toBe(true);
    rejectEdit(new Error('aborted'));
    await pending;
  });

  it('Ruling 4: keeps polling while a hold is unconfirmed and updates the stopped card when a late receipt arrives after timeout', async () => {
    const f = makeTaskFixture({ criticVerdict: 'accept', pace: 'until-accepted' });
    let phase: 'idle' | 'held' | 'unconfirmed' | 'settled' = 'idle';
    let assignmentId = '';
    vi.mocked(f.worker.imageEdit).mockImplementationOnce(() => {
      phase = 'held';
      return new Promise(() => undefined);
    });
    f.worker.spendLedger = vi.fn(async requestedAssignment => {
      if (requestedAssignment) assignmentId = requestedAssignment;
      const calls = phase === 'idle'
        ? []
        : phase === 'held'
          ? [{
              reservationId: 'res-timeout',
              assignmentId: assignmentId || 'asg-1',
              taskId: 'fast-task-1',
              reservedMicros: 1_500_000,
              heldAt: 1000,
              status: 'held' as const,
            }]
          : phase === 'unconfirmed'
            ? [{
                reservationId: 'res-timeout',
                assignmentId: assignmentId || 'asg-1',
                taskId: 'fast-task-1',
                reservedMicros: 1_500_000,
                heldAt: 1000,
                status: 'unconfirmed' as const,
              }]
            : [{
                reservationId: 'res-timeout',
                assignmentId: assignmentId || 'asg-1',
                taskId: 'fast-task-1',
                reservedMicros: 1_500_000,
                heldAt: 1000,
                status: 'settled' as const,
                chargedMicros: 1_300_000,
                costStatus: 'actual' as const,
                estimated: false,
                usage: { textInputTokens: 40, imageInputTokens: 200, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 1120 },
                settledAt: 5000,
              }];
      const heldMicros = phase === 'held' ? 1_500_000 : 0;
      const unconfirmedMicros = phase === 'unconfirmed' ? 1_500_000 : 0;
      const settledMicros = phase === 'settled' ? 1_300_000 : 0;
      const assignment = {
        assignmentId: assignmentId || 'asg-1',
        allowanceMicros: 2_000_000,
        settledMicros,
        heldMicros,
        unconfirmedMicros,
        unmatchedMicros: 0,
        remainingMicros: 2_000_000 - settledMicros - heldMicros - unconfirmedMicros,
        calls,
        unmatched: [],
      };
      return {
        version: GENERAL_IMAGE_PROTOCOL,
        ledgerState: 'ready' as const,
        assignment,
        unconfirmed: calls.filter(c => c.status === 'unconfirmed'),
      };
    });

    const controller = createGeneralImageTaskController(f.worker, f.canvas, {
      createTaskId: () => 'fast-task-1',
      createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
      spendLedgerPollMs: 25,
    });
    try {
      const pending = controller.start({
        goal: 'Edit photo.',
        assets: [sourceAsset, personMask],
        areaEdit: true,
        areaOrigin: 'person',
        binding: { documentId: 'doc-1', revision: 1, generation: 1 },
        sourceKey: 'src-1',
        sharePreviews: true,
        maxImageCostMicros: 2_000_000,
        maxModelCostMicros: 5_000_000,
      });
      await vi.waitFor(() => expect(f.worker.imageEdit).toHaveBeenCalledTimes(1));
      controller.stop();
      await pending;

      // Provider times out -> worker marks hold unconfirmed (heldMicros drops to 0).
      phase = 'unconfirmed';
      await vi.waitFor(() => expect(controller.getSnapshot().stopSettlement?.status).toBe('unconfirmed'));
      expect(controller.getSnapshot().imageUnconfirmedMicros).toBe(1_500_000);

      // Late $1.30 receipt arrives after timeout -> controller polling updates the stopped card!
      phase = 'settled';
      await vi.waitFor(() => expect(controller.getSnapshot().stopSettlement?.status).toBe('settled'));
      expect(controller.getSnapshot().imageUnconfirmedMicros).toBe(0);
      expect(controller.getSnapshot().imageCostMicros).toBe(1_300_000);
      expect(controller.getSnapshot().stopSettlement).toMatchObject({
        status: 'settled',
        totalSpentMicros: 1_300_000,
        stoppedCallMicros: 1_300_000,
      });
    } finally {
      controller.dispose();
      f.controller.dispose();
    }
  });

  it('Ruling 5: fresh controller after restart & re-pair loads unconfirmed holds into view for Details, and source scan proves clearUnconfirmedHold has only one UI caller', async () => {
    const f = makeTaskFixture({ criticVerdict: 'accept', pace: 'until-accepted' });
    f.worker.spendLedger = vi.fn(async () => ({
      version: GENERAL_IMAGE_PROTOCOL,
      ledgerState: 'ready' as const,
      assignment: null,
      unconfirmed: [{
        reservationId: 'res-after-restart',
        assignmentId: 'asg-old',
        taskId: 'task-old',
        reservedMicros: 1_500_000,
        heldAt: 1000,
        status: 'unconfirmed' as const,
      }],
    }));
    f.worker.clearUnconfirmedHold = vi.fn(async (reservationId, assignmentId) => ({
      version: GENERAL_IMAGE_PROTOCOL,
      cleared: true as const,
      reservationId,
      assignmentId,
      assignment: null,
      unconfirmed: [],
    }));

    const fresh = createGeneralImageTaskController(f.worker, f.canvas, {
      createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
    });
    try {
      expect(fresh.getSnapshot().assignmentId).toBeNull();
      await fresh.refreshSpendLedger!();
      expect(fresh.getSnapshot().unconfirmedHolds).toEqual([
        expect.objectContaining({ reservationId: 'res-after-restart', assignmentId: 'asg-old', reservedMicros: 1_500_000 }),
      ]);
      expect(fresh.getSnapshot().imageUnconfirmedMicros).toBe(1_500_000);
      expect(await fresh.clearUnconfirmedHold!('res-after-restart', 'asg-old')).toBe(true);
      expect(f.worker.clearUnconfirmedHold).toHaveBeenCalledWith('res-after-restart', 'asg-old', expect.any(AbortSignal));
    } finally {
      fresh.dispose();
      f.controller.dispose();
    }

    // Source scan: verify clearUnconfirmedHold and resetUnreadableSpendLedger each have exactly one controller
    // method and one UI caller (the Details button handler), with no unauthorized callers anywhere in src/.
    const srcRoot = join(process.cwd(), 'src');
    const clearCallers: string[] = [];
    const resetCallers: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        const st = statSync(full);
        if (st.isDirectory()) {
          walk(full);
        } else if ((entry.endsWith('.ts') || entry.endsWith('.tsx')) && !entry.includes('.test.')) {
          const text = readFileSync(full, 'utf8');
          if (text.includes('clearUnconfirmedHold(') || text.includes('clearUnconfirmedHold?.(')) {
            clearCallers.push(relative(srcRoot, full).replace(/\\/g, '/'));
          }
          if (text.includes('resetUnreadableSpendLedger(') || text.includes('resetUnreadableSpendLedger?.(')) {
            resetCallers.push(relative(srcRoot, full).replace(/\\/g, '/'));
          }
        }
      }
    };
    walk(srcRoot);
    const expectedAllowed = [
      'automationRuntime/generalImage/generalImageFollowupController.ts',
      'automationRuntime/generalImage/generalImageTaskController.ts',
      'lib/automation/generalImage/client.ts',
      'ui/automation/agentRun/generalImage/GeneralImageTaskPanel.tsx',
    ];
    expect(clearCallers.sort()).toEqual(expectedAllowed);
    expect(resetCallers.sort()).toEqual(expectedAllowed);
    // Verify each Details button handler in GeneralImageTaskPanel.tsx is the sole invocation in UI.
    const panelSource = readFileSync(join(srcRoot, 'ui/automation/agentRun/generalImage/GeneralImageTaskPanel.tsx'), 'utf8');
    expect(panelSource.match(/controller\??\.clearUnconfirmedHold(?:\?\.)?\(/g)).toHaveLength(1);
    expect(panelSource.match(/controller\??\.resetUnreadableSpendLedger(?:\?\.)?\(/g)).toHaveLength(1);
  });

  it('Ruling 7 & 9: preserves estimated label after Stop on an already-settled no-usage reply and formats $2.100001 overage as $2.101', async () => {
    const f = makeTaskFixture({ criticVerdict: 'accept', pace: 'until-accepted' });
    let assignmentId = 'asg-est';
    let ledgerMode: 'estimated' | 'overage' = 'estimated';
    vi.mocked(f.worker.imageEdit).mockResolvedValueOnce({
      pixels: editedPixels(30),
      summary: 'Edited without usage',
      measurements: {},
      chargedMicros: 795_456,
      costStatus: 'upper-bound',
      reservedMicros: 1_500_000,
    });
    f.worker.spendLedger = vi.fn(async requestedAssignment => {
      if (requestedAssignment) assignmentId = requestedAssignment;
      const call = ledgerMode === 'estimated'
        ? {
            reservationId: 'res-est',
            assignmentId,
            taskId: 'task-est',
            reservedMicros: 1_500_000,
            heldAt: 1000,
            status: 'settled' as const,
            chargedMicros: 795_456,
            costStatus: 'upper-bound' as const,
            estimated: true,
            settledAt: 2000,
          }
        : {
            reservationId: 'res-over',
            assignmentId,
            taskId: 'task-est',
            reservedMicros: 1_500_000,
            heldAt: 1000,
            status: 'settled' as const,
            chargedMicros: 2_100_001,
            costStatus: 'actual' as const,
            estimated: false,
            overageMicros: 600_001,
            usage: { textInputTokens: 40, imageInputTokens: 200, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 1120 },
            settledAt: 2000,
          };
      return {
        version: GENERAL_IMAGE_PROTOCOL,
        ledgerState: 'ready' as const,
        assignment: {
          assignmentId,
          allowanceMicros: 2_000_000,
          settledMicros: call.chargedMicros,
          heldMicros: 0,
          unconfirmedMicros: 0,
          unmatchedMicros: 0,
          remainingMicros: Math.max(0, 2_000_000 - call.chargedMicros),
          calls: [call],
          unmatched: [],
        },
        unconfirmed: [],
      };
    });

    const controller = createGeneralImageTaskController(f.worker, f.canvas, {
      createTaskId: () => 'task-est',
      createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
      spendLedgerPollMs: 25,
    });
    try {
      await controller.start({
        assignmentId: 'asg-est',
        goal: 'Edit photo.',
        assets: [sourceAsset, personMask],
        areaEdit: true,
        areaOrigin: 'person',
        binding: { documentId: 'doc-1', revision: 1, generation: 1 },
        sourceKey: 'src-1',
        sharePreviews: true,
        maxImageCostMicros: 2_000_000,
        maxModelCostMicros: 5_000_000,
      });
      // Stop after the no-usage reply already settled!
      controller.stop();
      await controller.refreshSpendLedger!();
      const stoppedEst = controller.getSnapshot().stopSettlement!;
      expect(stoppedEst.estimated).toBe(true);
      const estCopy = generalImageStopSettlementCopy(stoppedEst);
      expect(estCopy).toContain('$0.796 estimated');
      expect(estCopy).not.toContain('$0.796 spent');

      // Overage display after Stop formats $2.100001 -> $2.101.
      ledgerMode = 'overage';
      await controller.refreshSpendLedger!();
      const stoppedOver = controller.getSnapshot().stopSettlement!;
      expect(stoppedOver.overage).toEqual({ reportedMicros: 2_100_001, heldMicros: 1_500_000 });
      expect(generalImageStopSettlementCopy(stoppedOver)).toContain('The service reported $2.101 for a $1.50 hold.');
    } finally {
      controller.dispose();
      f.controller.dispose();
    }
  });

  it('Ruling 8: stopped-card continueWithThreeOptions keeps earlier 3 results until a replacement arrives (stopping leaves all 3 intact)', async () => {
    const f = makeTaskFixture({ criticVerdict: 'accept', pace: 'until-accepted' });
    f.worker.status = vi.fn(async () => ({
      ...candidateFixtureStatus,
      workerId: 'worker-spend',
      modelRouting: GENERAL_IMAGE_TEST_POLICY,
      imageService: geminiService,
    }));
    f.worker.selectImageVariants = vi.fn();
    f.worker.finishImageVariants = vi.fn(async req => ({ ...req, finished: true as const }));
    f.worker.revokeImageVariants = vi.fn();
    vi.mocked(f.canvas.capture).mockResolvedValue({
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: 'src-1',
      asset: sourceAsset,
    });
    let lastPlannerRequest: GeneralImageModelRequest | null = null;
    const basePropose = f.worker.propose;
    f.worker.propose = vi.fn(async (req, signal) => {
      if (req.role === 'planner') lastPlannerRequest = req;
      return await basePropose(req, signal);
    });
    let variantBatchCall = 0;
    let rejectSecondBatch!: (error: Error) => void;
    f.worker.imageVariants = vi.fn<NonNullable<GeneralImageWorkerPort['imageVariants']>>(async (req, _signal, _onOutcome) => {
      variantBatchCall += 1;
      if (variantBatchCall === 1) {
        const raw = await streamCandidateFixtureOutcomes(req, lastPlannerRequest!);
        const maskedOutcomes = await Promise.all(raw.map(async (outcome, ordinal) => {
          if (outcome.kind !== 'candidate') return outcome;
          const pixels = editedPixels((ordinal + 1) * 25);
          const candidatePixelDigest = (await digestGeneralImagePixels(pixels))!;
          return {
            ...outcome,
            result: {
              ...outcome.result,
              pixels,
              workingOutput: { ...outcome.result.workingOutput!, candidatePixelDigest },
            },
          };
        }));
        return candidateFixtureResult(req, maskedOutcomes);
      }
      // Second batch hangs until stopped (no replacement arrives).
      return await new Promise((_, reject) => { rejectSecondBatch = reject; });
    });

    await f.controller.start({
      candidateCount: 3,
      goal: 'Make locker glass look real.',
      assets: [sourceAsset, personMask],
      areaEdit: true,
      areaOrigin: 'person',
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: 'src-1',
      sharePreviews: true,
      maxImageCostMicros: 10_000_000,
      maxModelCostMicros: 5_000_000,
    });
    expect(f.controller.getSnapshot().candidates).toHaveLength(3);
    const originalIds = f.controller.getSnapshot().candidates.map(c => c.id);

    // Stop, then trigger stopped-card Make 3 Options (continueWithThreeOptions).
    f.controller.stop();
    const secondRun = f.controller.continueWithThreeOptions!();
    await vi.waitFor(() => expect(f.worker.imageVariants).toHaveBeenCalledTimes(2));

    // Earlier 3 results MUST still be present while waiting for replacements!
    expect(f.controller.getSnapshot().candidates.map(c => c.id)).toEqual(originalIds);

    // Stopping before any replacement arrives leaves all 3 earlier results intact!
    f.controller.stop();
    rejectSecondBatch(new Error('stopped'));
    await secondRun;
    expect(f.controller.getSnapshot().candidates.map(c => c.id)).toEqual(originalIds);
    f.controller.dispose();
  });

  it('Ruling 9: follow-up Stop reads the shared worker ledger and shows $0.094 total with zero held', async () => {
    const f = makeTaskFixture({ criticVerdict: 'accept', pace: 'until-accepted' });
    let passCount = 0;
    let pass2Settled = false;
    let sharedAssignmentId = '';
    vi.mocked(f.worker.imageEdit).mockImplementation(async () => {
      passCount += 1;
      if (passCount === 1) {
        return {
          pixels: editedPixels(35),
          summary: 'Pass 1',
          measurements: {},
          chargedMicros: 47_000,
          costStatus: 'actual',
          reservedMicros: 1_500_000,
          usage: { textInputTokens: 40, imageInputTokens: 200, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 1120 },
        };
      }
      return await new Promise(() => undefined);
    });
    f.worker.spendLedger = vi.fn(async requestedAssignment => {
      if (requestedAssignment) sharedAssignmentId = requestedAssignment;
      const calls = [
        {
          reservationId: 'res-pass-1',
          assignmentId: sharedAssignmentId || 'asg-fu',
          taskId: 'fu-1',
          reservedMicros: 1_500_000,
          heldAt: 1000,
          status: 'settled' as const,
          chargedMicros: 47_000,
          costStatus: 'actual' as const,
          estimated: false,
          usage: { textInputTokens: 40, imageInputTokens: 200, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 1120 },
          settledAt: 2000,
        },
        ...(passCount >= 2 ? [{
          reservationId: 'res-pass-2',
          assignmentId: sharedAssignmentId || 'asg-fu',
          taskId: 'fu-2',
          reservedMicros: 1_500_000,
          heldAt: 3000,
          status: pass2Settled ? 'settled' as const : 'held' as const,
          ...(pass2Settled ? {
            chargedMicros: 47_000,
            costStatus: 'actual' as const,
            estimated: false,
            usage: { textInputTokens: 40, imageInputTokens: 200, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 1120 },
            settledAt: 5000,
          } : {}),
        }] : []),
      ];
      const settledMicros = calls.reduce((s, c) => s + (c.status === 'settled' ? c.chargedMicros! : 0), 0);
      const heldMicros = calls.reduce((s, c) => s + (c.status === 'held' ? c.reservedMicros : 0), 0);
      return {
        version: GENERAL_IMAGE_PROTOCOL,
        ledgerState: 'ready' as const,
        assignment: {
          assignmentId: sharedAssignmentId || 'asg-fu',
          allowanceMicros: 4_000_000,
          settledMicros,
          heldMicros,
          unconfirmedMicros: 0,
          unmatchedMicros: 0,
          remainingMicros: 4_000_000 - settledMicros - heldMicros,
          calls,
          unmatched: [],
        },
        unconfirmed: [],
      };
    });

    let seq = 0;
    const followup = createGeneralImageFollowupController(
      () => createGeneralImageTaskController(f.worker, f.canvas, {
        createTaskId: () => `fu-${++seq}`,
        createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
        spendLedgerPollMs: 25,
      }),
      f.canvas,
    );
    try {
      await followup.start({
        assignmentId: 'asg-fu',
        goal: 'Warm the light.',
        assets: [sourceAsset, personMask],
        areaEdit: true,
        areaOrigin: 'person',
        binding: { documentId: 'doc-1', revision: 1, generation: 1 },
        sourceKey: 'src-1',
        sharePreviews: true,
        maxImageCostMicros: 4_000_000,
        maxModelCostMicros: 5_000_000,
      });
      expect(followup.getSnapshot().phase).toBe('ready');
      expect(followup.getSnapshot().imageCostMicros).toBe(47_000);

      // Start follow-up pass 2 via continueAssignment/followup, stop while pass 2 is in flight, then settle pass 2 at $0.047.
      const pass2Promise = followup.continueAssignment('Make it cooler.');
      await vi.waitFor(() => expect(passCount).toBe(2));
      followup.stop();
      await pass2Promise;

      pass2Settled = true;
      await vi.waitFor(() => expect(followup.getSnapshot().stopSettlement?.status).toBe('settled'));
      const snap = followup.getSnapshot();
      expect(snap.phase).toBe('stopped');
      expect(snap.imageHeldMicros).toBe(0);
      expect(snap.imageCostMicros).toBe(94_000);
      expect(snap.stopSettlement).toMatchObject({
        status: 'settled',
        totalSpentMicros: 94_000,
        heldMicros: 0,
      });
    } finally {
      followup.dispose();
      f.controller.dispose();
    }
  });

  it('attributes Try Three More then Stop only to the second batch, keeps estimated per amount, and keeps polling after clear until a late receipt arrives', async () => {
    // 1. Try Three More then Stop: batch 1 ($0.141, 3 options) completes on same task, batch 2 ($0.141, 3 options) is stopped.
    {
      const f = makeTaskFixture({ criticVerdict: 'accept', pace: 'until-accepted' });
      const usage = { textInputTokens: 40, imageInputTokens: 200, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 1120 };
      let assignmentId = 'asg-ttm';
      let batchNumber = 0;
      let batch2Settled = false;
      let batch2Started!: () => void;
      const batch2InFlight = new Promise<void>(resolve => { batch2Started = resolve; });
      let rejectBatch2!: (err: Error) => void;
      let lastPlannerRequest: GeneralImageModelRequest | null = null;

      f.worker.status = vi.fn(async () => ({
        ...candidateFixtureStatus,
        workerId: 'worker-spend',
        modelRouting: GENERAL_IMAGE_TEST_POLICY,
        imageService: geminiService,
      }));
      f.worker.selectImageVariants = vi.fn();
      f.worker.finishImageVariants = vi.fn(async req => ({ ...req, finished: true as const }));
      f.worker.revokeImageVariants = vi.fn();

      const basePropose = f.worker.propose;
      f.worker.propose = vi.fn(async (req, signal) => {
        if (req.role === 'planner') lastPlannerRequest = req;
        return await basePropose(req, signal);
      });

      f.worker.imageVariants = vi.fn<NonNullable<GeneralImageWorkerPort['imageVariants']>>(async req => {
        batchNumber += 1;
        if (batchNumber === 1) {
          const raw = await streamCandidateFixtureOutcomes(req, lastPlannerRequest!);
          const maskedOutcomes = await Promise.all(raw.map(async (outcome, ordinal) => {
            if (outcome.kind !== 'candidate') return outcome;
            const pixels = editedPixels((ordinal + 1) * 25);
            const candidatePixelDigest = (await digestGeneralImagePixels(pixels))!;
            return {
              ...outcome,
              result: {
                ...outcome.result,
                pixels,
                workingOutput: { ...outcome.result.workingOutput!, candidatePixelDigest },
              },
            };
          }));
          return candidateFixtureResult(req, maskedOutcomes);
        }
        batch2Started();
        return await new Promise((_, reject) => { rejectBatch2 = reject; });
      });

      f.worker.spendLedger = vi.fn(async requestedAssignment => {
        if (requestedAssignment) assignmentId = requestedAssignment;
        const batch1Calls = batchNumber >= 1
          ? [0, 1, 2].map(i => ({
              reservationId: `res-b1-${String(i)}`,
              assignmentId,
              taskId: 'task-ttm',
              reservedMicros: 1_500_000,
              heldAt: 1000 + i,
              status: 'settled' as const,
              dispatched: true,
              chargedMicros: 47_000,
              costStatus: 'actual' as const,
              estimated: false,
              usage,
              settledAt: 1100 + i,
            }))
          : [];
        const batch2Calls = batchNumber >= 2
          ? [0, 1, 2].map(i => batch2Settled
              ? {
                  reservationId: `res-b2-${String(i)}`,
                  assignmentId,
                  taskId: 'task-ttm',
                  reservedMicros: 1_500_000,
                  heldAt: 2000 + i,
                  status: 'settled' as const,
                  dispatched: true,
                  chargedMicros: 47_000,
                  costStatus: 'actual' as const,
                  estimated: false,
                  usage,
                  settledAt: 2100 + i,
                }
              : {
                  reservationId: `res-b2-${String(i)}`,
                  assignmentId,
                  taskId: 'task-ttm',
                  reservedMicros: 1_500_000,
                  heldAt: 2000 + i,
                  status: 'held' as const,
                  dispatched: true,
                })
          : [];
        const settledMicros = (batchNumber >= 1 ? 141_000 : 0) + (batch2Settled ? 141_000 : 0);
        const heldMicros = batchNumber >= 2 && !batch2Settled ? 4_500_000 : 0;
        return {
          version: GENERAL_IMAGE_PROTOCOL,
          ledgerState: 'ready' as const,
          assignment: {
            assignmentId,
            allowanceMicros: 10_000_000,
            settledMicros,
            heldMicros,
            unconfirmedMicros: 0,
            unmatchedMicros: 0,
            remainingMicros: 10_000_000 - settledMicros - heldMicros,
            calls: [...batch1Calls, ...batch2Calls],
            unmatched: [],
          },
          unconfirmed: [],
        };
      });

      const controller = createGeneralImageTaskController(f.worker, f.canvas, {
        createTaskId: () => 'task-ttm',
        createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
        spendLedgerPollMs: 20,
      });
      try {
        await controller.start({
          assignmentId: 'asg-ttm',
          goal: 'Make three options.',
          assets: [sourceAsset, personMask],
          areaEdit: true,
          areaOrigin: 'person',
          binding: { documentId: 'doc-1', revision: 1, generation: 1 },
          sourceKey: 'src-1',
          sharePreviews: true,
          maxImageCostMicros: 10_000_000,
          maxModelCostMicros: 5_000_000,
          candidateCount: 3,
        });
        expect(controller.getSnapshot().candidates).toHaveLength(3);

        const tryMore = controller.tryThreeMore!();
        await batch2InFlight;
        controller.stop();
        batch2Settled = true;
        rejectBatch2(new Error('stopped'));
        await tryMore.catch(() => undefined);

        await vi.waitFor(() => {
          expect(controller.getSnapshot().stopSettlement?.status).toBe('settled');
          expect(controller.getSnapshot().stopSettlement?.totalSpentMicros).toBe(282_000);
        });
        const settlement = controller.getSnapshot().stopSettlement!;
        expect(settlement.stoppedCallCount).toBe(3);
        expect(settlement.stoppedCallMicros).toBe(141_000);
        const text = generalImageStopSettlementCopy(settlement);
        expect(text).toContain('$0.282 spent on this request ($0.141 for the 3 stopped images)');
        expect(text).not.toContain('6 stopped images');
      } finally {
        controller.dispose();
        f.controller.dispose();
      }
    }

    // 2. Per-amount estimated label: earlier $0.795456 estimated + stopped $0.047 verified -> $0.047 must NOT be labelled estimated.
    {
      const copy = generalImageStopSettlementCopy({
        status: 'settled',
        totalSpentMicros: 795_456 + 47_000,
        stoppedCallMicros: 47_000,
        stoppedCallCount: 1,
        estimated: true,
        stoppedCallEstimated: false,
        heldMicros: 0,
        unconfirmedMicros: 0,
      });
      expect(copy).toBe('$0.843 estimated on this request ($0.047 for the stopped image); nothing is held.');
      expect(copy).not.toContain('$0.047 estimated');
    }

    // 3. Post-clear polling: after clearing an unconfirmed hold, controller keeps refreshing until a late $1.30 receipt arrives.
    {
      const f = makeTaskFixture({ criticVerdict: 'accept', pace: 'until-accepted' });
      let assignmentId = 'asg-post-clear';
      let callPhase: 'none' | 'held' | 'unconfirmed' | 'cleared' | 'settled-late' = 'none';
      vi.mocked(f.worker.imageEdit).mockImplementationOnce(() => {
        callPhase = 'held';
        return new Promise((_resolve, reject) => {
          setTimeout(() => {
            callPhase = 'unconfirmed';
            reject(new GeneralImageImageServiceError('unknown', 'unknown'));
          }, 20);
        });
      });
      f.worker.spendLedger = vi.fn(async requestedAssignment => {
        if (requestedAssignment) assignmentId = requestedAssignment;
        if (callPhase === 'none') {
          return {
            version: GENERAL_IMAGE_PROTOCOL,
            ledgerState: 'ready' as const,
            assignment: null,
            unconfirmed: [],
          };
        }
        const call = callPhase === 'held'
          ? { reservationId: 'res-pc', assignmentId, taskId: 'task-pc', reservedMicros: 1_500_000, heldAt: 1000, status: 'held' as const, dispatched: true }
          : callPhase === 'unconfirmed'
            ? { reservationId: 'res-pc', assignmentId, taskId: 'task-pc', reservedMicros: 1_500_000, heldAt: 1000, status: 'unconfirmed' as const, dispatched: true }
            : callPhase === 'cleared'
              ? { reservationId: 'res-pc', assignmentId, taskId: 'task-pc', reservedMicros: 1_500_000, heldAt: 1000, status: 'cleared' as const, dispatched: true, clearedAt: 1500 }
              : {
                  reservationId: 'res-pc',
                  assignmentId,
                  taskId: 'task-pc',
                  reservedMicros: 1_500_000,
                  heldAt: 1000,
                  status: 'settled' as const,
                  dispatched: true,
                  chargedMicros: 1_300_000,
                  costStatus: 'actual' as const,
                  estimated: false,
                  clearedAt: 1500,
                  settledAt: 2000,
                  settledAfterClear: true,
                };
        return {
          version: GENERAL_IMAGE_PROTOCOL,
          ledgerState: 'ready' as const,
          assignment: {
            assignmentId,
            allowanceMicros: 2_000_000,
            settledMicros: callPhase === 'settled-late' ? 1_300_000 : 0,
            heldMicros: callPhase === 'held' ? 1_500_000 : 0,
            unconfirmedMicros: callPhase === 'unconfirmed' ? 1_500_000 : 0,
            unmatchedMicros: 0,
            remainingMicros: (callPhase === 'held' || callPhase === 'unconfirmed') ? 500_000 : callPhase === 'cleared' ? 2_000_000 : 700_000,
            calls: [call],
            unmatched: [],
          },
          unconfirmed: callPhase === 'unconfirmed' ? [call] : [],
        };
      });
      f.worker.clearUnconfirmedHold = vi.fn(async (reservationId, asg) => {
        callPhase = 'cleared';
        const resp = await f.worker.spendLedger!(asg, new AbortController().signal);
        return {
          version: GENERAL_IMAGE_PROTOCOL,
          cleared: true as const,
          reservationId,
          assignmentId: asg,
          ledgerState: 'ready' as const,
          assignment: resp.assignment,
          unconfirmed: resp.unconfirmed,
        };
      });

      const controller = createGeneralImageTaskController(f.worker, f.canvas, {
        createTaskId: () => 'task-pc',
        createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
        spendLedgerPollMs: 20,
      });
      try {
        const startPromise = controller.start({
          assignmentId: 'asg-post-clear',
          goal: 'Edit photo.',
          assets: [sourceAsset, personMask],
          areaEdit: true,
          areaOrigin: 'person',
          binding: { documentId: 'doc-1', revision: 1, generation: 1 },
          sourceKey: 'src-1',
          sharePreviews: true,
          maxImageCostMicros: 2_000_000,
          maxModelCostMicros: 5_000_000,
        });
        await vi.waitFor(() => expect(vi.mocked(f.worker.imageEdit)).toHaveBeenCalledTimes(1));
        controller.stop();
        await startPromise;
        await vi.waitFor(() => expect(controller.getSnapshot().imageUnconfirmedMicros).toBe(1_500_000));

        // Clear the unconfirmed hold -> card goes to $0, but controller MUST keep polling!
        expect(await controller.clearUnconfirmedHold!('res-pc', 'asg-post-clear')).toBe(true);
        expect(controller.getSnapshot().imageUnconfirmedMicros).toBe(0);
        expect(controller.getSnapshot().imageCostMicros).toBe(0);

        // Late $1.30 receipt arrives on disk -> polling picks it up automatically without manual refresh!
        callPhase = 'settled-late';
        await vi.waitFor(() => {
          expect(controller.getSnapshot().imageCostMicros).toBe(1_300_000);
          expect(controller.getSnapshot().stopSettlement?.totalSpentMicros).toBe(1_300_000);
          expect(controller.getSnapshot().stopSettlement?.status).toBe('settled');
        });
      } finally {
        controller.dispose();
        f.controller.dispose();
      }
    }
  });

  it('keeps at most one ledger poll in flight per assignment with 400ms replies and a 250ms interval (Stop settles to $1.30/$0 held and post-clear picks up late $1.30)', async () => {
    vi.useFakeTimers();
    try {
      // Part 1: Stop with 400ms spendLedger replies and 250ms poll interval -> must reach $1.30 spent, $0 held.
      {
        const f = makeTaskFixture({ criticVerdict: 'accept', pace: 'until-accepted' });
        let callState: 'none' | 'held' | 'settled' = 'none';
        let postStopReads = 0;
        let inFlight = 0;
        let maxInFlight = 0;
        let callEntered!: () => void;
        const entered = new Promise<void>(resolve => { callEntered = resolve; });
        let rejectEdit!: (error: Error) => void;
        vi.mocked(f.worker.imageEdit).mockImplementationOnce(() => {
          callState = 'held';
          callEntered();
          return new Promise((_resolve, reject) => { rejectEdit = reject; });
        });
        f.worker.spendLedger = vi.fn(async assignmentId => {
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          try {
            await new Promise<void>(resolve => { setTimeout(resolve, 400); });
            const asg = assignmentId ?? 'asg-slow-stop';
            if (callState === 'none') {
              return {
                version: GENERAL_IMAGE_PROTOCOL,
                ledgerState: 'ready' as const,
                assignment: null,
                unconfirmed: [],
              };
            }
            if (callState === 'settled') {
              postStopReads += 1;
              // Simulate one slow failing read after Stop: polling must schedule the next read after failure too.
              if (postStopReads === 1) {
                throw new Error('transient-read-failure');
              }
            }
            if (callState === 'held') {
              return {
                version: GENERAL_IMAGE_PROTOCOL,
                ledgerState: 'ready' as const,
                assignment: {
                  assignmentId: asg,
                  allowanceMicros: 2_000_000,
                  settledMicros: 0,
                  heldMicros: 1_500_000,
                  unconfirmedMicros: 0,
                  unmatchedMicros: 0,
                  remainingMicros: 500_000,
                  calls: [{
                    reservationId: 'res-slow-stop',
                    assignmentId: asg,
                    taskId: 'task-slow-stop',
                    reservedMicros: 1_500_000,
                    heldAt: 1000,
                    status: 'held' as const,
                    dispatched: true,
                  }],
                  unmatched: [],
                },
                unconfirmed: [],
              };
            }
            return {
              version: GENERAL_IMAGE_PROTOCOL,
              ledgerState: 'ready' as const,
              assignment: {
                assignmentId: asg,
                allowanceMicros: 2_000_000,
                settledMicros: 1_300_000,
                heldMicros: 0,
                unconfirmedMicros: 0,
                unmatchedMicros: 0,
                remainingMicros: 700_000,
                calls: [{
                  reservationId: 'res-slow-stop',
                  assignmentId: asg,
                  taskId: 'task-slow-stop',
                  reservedMicros: 1_500_000,
                  heldAt: 1000,
                  status: 'settled' as const,
                  dispatched: true,
                  chargedMicros: 1_300_000,
                  costStatus: 'actual' as const,
                  estimated: false,
                  settledAt: 2000,
                }],
                unmatched: [],
              },
              unconfirmed: [],
            };
          } finally {
            inFlight -= 1;
          }
        });

        const controller = createGeneralImageTaskController(f.worker, f.canvas, {
          createTaskId: () => 'task-slow-stop',
          createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
          spendLedgerPollMs: 250,
        });
        try {
          const startPromise = controller.start({
            assignmentId: 'asg-slow-stop',
            goal: 'Edit photo.',
            assets: [sourceAsset, personMask],
            areaEdit: true,
            areaOrigin: 'person',
            binding: { documentId: 'doc-1', revision: 1, generation: 1 },
            sourceKey: 'src-1',
            sharePreviews: true,
            maxImageCostMicros: 2_000_000,
            maxModelCostMicros: 5_000_000,
          });
          // Let initial start spendLedger (400ms) resolve and dispatch imageEdit.
          await vi.advanceTimersByTimeAsync(500);
          await entered;

          // Stop while in flight; worker then settles to $1.30 spent, $0 held.
          controller.stop();
          callState = 'settled';
          rejectEdit(new Error('aborted'));
          await startPromise.catch(() => undefined);

          // Advance across several slow 400ms reply + 250ms delay cycles.
          await vi.advanceTimersByTimeAsync(2_000);

          expect(maxInFlight).toBe(1);
          expect(controller.getSnapshot().imageCostMicros).toBe(1_300_000);
          expect(controller.getSnapshot().imageHeldMicros).toBe(0);
          expect(controller.getSnapshot().stopSettlement).toMatchObject({
            status: 'settled',
            totalSpentMicros: 1_300_000,
            heldMicros: 0,
          });
        } finally {
          controller.dispose();
          f.controller.dispose();
        }
      }

      // Part 2: Post-clear polling with 400ms replies and 250ms interval -> shows late $1.30 after clear.
      {
        const f = makeTaskFixture({ criticVerdict: 'accept', pace: 'until-accepted' });
        let phase: 'none' | 'unconfirmed' | 'cleared' | 'settled-late' = 'none';
        let inFlight = 0;
        let maxInFlight = 0;
        vi.mocked(f.worker.imageEdit).mockImplementationOnce(() => new Promise((_resolve, reject) => {
          setTimeout(() => {
            phase = 'unconfirmed';
            reject(new GeneralImageImageServiceError('unknown', 'unknown'));
          }, 50);
        }));
        const buildResp = (asg: string) => {
          if (phase === 'none') {
            return {
              version: GENERAL_IMAGE_PROTOCOL,
              ledgerState: 'ready' as const,
              assignment: null,
              unconfirmed: [],
            };
          }
          const call = phase === 'unconfirmed'
            ? { reservationId: 'res-slow-clear', assignmentId: asg, taskId: 'task-slow-clear', reservedMicros: 1_500_000, heldAt: 1000, status: 'unconfirmed' as const, dispatched: true }
            : phase === 'cleared'
              ? { reservationId: 'res-slow-clear', assignmentId: asg, taskId: 'task-slow-clear', reservedMicros: 1_500_000, heldAt: 1000, status: 'cleared' as const, dispatched: true, clearedAt: 1500 }
              : {
                  reservationId: 'res-slow-clear',
                  assignmentId: asg,
                  taskId: 'task-slow-clear',
                  reservedMicros: 1_500_000,
                  heldAt: 1000,
                  status: 'settled' as const,
                  dispatched: true,
                  chargedMicros: 1_300_000,
                  costStatus: 'actual' as const,
                  estimated: false,
                  clearedAt: 1500,
                  settledAt: 2000,
                  settledAfterClear: true,
                };
          return {
            version: GENERAL_IMAGE_PROTOCOL,
            ledgerState: 'ready' as const,
            assignment: {
              assignmentId: asg,
              allowanceMicros: 2_000_000,
              settledMicros: phase === 'settled-late' ? 1_300_000 : 0,
              heldMicros: 0,
              unconfirmedMicros: phase === 'unconfirmed' ? 1_500_000 : 0,
              unmatchedMicros: 0,
              remainingMicros: phase === 'unconfirmed' ? 500_000 : phase === 'cleared' ? 2_000_000 : 700_000,
              calls: [call],
              unmatched: [],
            },
            unconfirmed: phase === 'unconfirmed' ? [call] : [],
          };
        };
        f.worker.spendLedger = vi.fn(async assignmentId => {
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          try {
            await new Promise<void>(resolve => { setTimeout(resolve, 400); });
            return buildResp(assignmentId ?? 'asg-slow-clear');
          } finally {
            inFlight -= 1;
          }
        });
        f.worker.clearUnconfirmedHold = vi.fn(async (reservationId, asg) => {
          phase = 'cleared';
          const resp = buildResp(asg);
          return {
            version: GENERAL_IMAGE_PROTOCOL,
            cleared: true as const,
            reservationId,
            assignmentId: asg,
            ledgerState: 'ready' as const,
            assignment: resp.assignment,
            unconfirmed: resp.unconfirmed,
          };
        });

        const controller = createGeneralImageTaskController(f.worker, f.canvas, {
          createTaskId: () => 'task-slow-clear',
          createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
          spendLedgerPollMs: 250,
        });
        try {
          const startPromise = controller.start({
            assignmentId: 'asg-slow-clear',
            goal: 'Edit photo.',
            assets: [sourceAsset, personMask],
            areaEdit: true,
            areaOrigin: 'person',
            binding: { documentId: 'doc-1', revision: 1, generation: 1 },
            sourceKey: 'src-1',
            sharePreviews: true,
            maxImageCostMicros: 2_000_000,
            maxModelCostMicros: 5_000_000,
          });
          await vi.advanceTimersByTimeAsync(500);
          controller.stop();
          await vi.advanceTimersByTimeAsync(1_200);
          await startPromise.catch(() => undefined);
          expect(controller.getSnapshot().imageUnconfirmedMicros).toBe(1_500_000);

          expect(await controller.clearUnconfirmedHold!('res-slow-clear', 'asg-slow-clear')).toBe(true);
          expect(controller.getSnapshot().imageUnconfirmedMicros).toBe(0);
          expect(controller.getSnapshot().imageCostMicros).toBe(0);

          // Late $1.30 receipt arrives; slow 400ms replies with 250ms poll interval must deliver it!
          phase = 'settled-late';
          await vi.advanceTimersByTimeAsync(2_000);

          expect(maxInFlight).toBe(1);
          expect(controller.getSnapshot().imageCostMicros).toBe(1_300_000);
          expect(controller.getSnapshot().imageHeldMicros).toBe(0);
          expect(controller.getSnapshot().stopSettlement).toMatchObject({
            status: 'settled',
            totalSpentMicros: 1_300_000,
            heldMicros: 0,
          });
        } finally {
          controller.dispose();
          f.controller.dispose();
        }
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('controller-level registry proof: every paid entry point dispatches the exact images and hold returned by describePendingPaidAction just before the click', async () => {
    const perImage = geminiService.maxCostMicrosPerCall; // 1_500_000
    const covered = new Set<GeneralImagePaidEntryPointId>();

    type DispatchRecord = Readonly<{ images: number; heldMicros: number }>;
    function makeRegistryFixture(options?: Readonly<{
      askQuestionFirst?: boolean;
      twoRequirements?: boolean;
      failSecondOptionOnce?: boolean;
      noMask?: boolean;
      omitQualityEvidence?: boolean;
    }>) {
      const dispatches: DispatchRecord[] = [];
      let editCounter = 0;
      let questionAsked = false;
      let failedOnce = false;
      let plannerStep = 0;

      let lastPlannerRequest: GeneralImageModelRequest | null = null;

      const worker: GeneralImageWorkerPort = {
        status: vi.fn(async () => ({
          ...candidateFixtureStatus,
          ...(options?.twoRequirements || options?.omitQualityEvidence ? { qualityEvidence: undefined } : {}),
          workerId: 'worker-registry',
          provider: 'openai',
          model: 'planner',
          modelRouting: GENERAL_IMAGE_TEST_POLICY,
          imageService: geminiService,
        })),
        propose: vi.fn(async (request: GeneralImageModelRequest) => {
          if (request.role === 'planner') {
            lastPlannerRequest = request;
            plannerStep += 1;
            if (request.criteriaRevision) {
              return generalImageTestTurn(request, {
                kind: 'reconcile-requirements',
                intentEpoch: request.criteriaRevision.intentEpoch,
                baseCriteriaDigest: request.criteriaRevision.baseCriteriaDigest,
                directionDigest: request.criteriaRevision.directionDigest,
                updates: [],
                summary: 'Reconciled criteria.',
              });
            }
            if (options?.twoRequirements && plannerStep === 1) {
              return generalImageTestTurn(request, {
                kind: 'plan',
                requirements: ['Fix glass.', 'Refine edge.'],
                summary: 'Two requirements.',
              });
            }
            if (options?.askQuestionFirst && !questionAsked) {
              questionAsked = true;
              return generalImageTestTurn(request, {
                kind: 'question',
                question: 'Warm or cool lighting?',
                options: ['Warm', 'Cool'],
              });
            }
            if (request.imageVariants && request.imageVariants.maxVariantsNow >= 3) {
              return generalImageTestTurn(request, {
                kind: 'image-edit-variants',
                sourceAssetId: 'source',
                maskAssetId: options?.noMask ? null : 'mask',
                explanation: 'Three options.',
                variants: [
                  { prompt: 'Option 1', explanation: 'Opt 1' },
                  { prompt: 'Option 2', explanation: 'Opt 2' },
                  { prompt: 'Option 3', explanation: 'Opt 3' },
                ],
              });
            }
            return generalImageTestTurn(request, {
              kind: 'image-edit',
              sourceAssetId: 'source',
              maskAssetId: options?.noMask ? null : 'mask',
              prompt: 'Edit photo.',
              explanation: 'One image.',
              ...(options?.twoRequirements && request.requirements[0] ? { requirementIds: [request.requirements[0].id] } : {}),
            });
          }
          return generalImageTestTurn(request, {
            kind: 'critique',
            verdict: 'accept',
            summary: 'Looks good.',
            issues: [],
            metRequirementIds: options?.twoRequirements
              ? request.requirements.slice(0, 1).map(r => r.id)
              : request.requirements.map(r => r.id),
            unmetRequirementIds: options?.twoRequirements
              ? request.requirements.slice(1).map(r => r.id)
              : [],
          });
        }),
        experiment: vi.fn(),
        imageEdit: vi.fn(async request => {
          dispatches.push({ images: 1, heldMicros: request.maxCostMicros });
          editCounter += 1;
          return {
            pixels: editedPixels(20 * editCounter),
            summary: `Single edit ${String(editCounter)}`,
            measurements: {},
            chargedMicros: 47_000,
            costStatus: 'actual' as const,
            reservedMicros: perImage,
          };
        }),
        imageVariants: vi.fn<NonNullable<GeneralImageWorkerPort['imageVariants']>>(async request => {
          dispatches.push({
            images: request.variants.length,
            heldMicros: request.variants.length * request.maxCostMicrosPerCall,
          });
          const failSecond = Boolean(options?.failSecondOptionOnce && !failedOnce && request.variants.length === 3);
          if (failSecond) failedOnce = true;
          const raw = await streamCandidateFixtureOutcomes(request, lastPlannerRequest!);
          const outcomes = await Promise.all(raw.map(async (outcome, ordinal) => {
            if (failSecond && ordinal === 1) {
              const { actual: _omitActual, ...baseReceipt } = outcome.receipt;
              return {
                kind: 'failed' as const,
                receipt: {
                  ...baseReceipt,
                  dispatchedAt: null,
                  retainedMicros: 0,
                  dispatch: 'notSent' as const,
                },
                failure: { code: 'image-service-failed' as const, kind: 'unknown' as const, dispatch: 'notSent' as const },
              };
            }
            if (outcome.kind !== 'candidate') return outcome;
            const pixels = editedPixels((++editCounter) * 20);
            const candidatePixelDigest = (await digestGeneralImagePixels(pixels))!;
            return {
              ...outcome,
              result: {
                ...outcome.result,
                pixels,
                workingOutput: { ...outcome.result.workingOutput!, candidatePixelDigest },
              },
            };
          }));
          return candidateFixtureResult(request, outcomes);
        }),
        selectImageVariants: vi.fn(),
        finishImageVariants: vi.fn(async request => ({ ...request, finished: true as const })),
        revokeImageVariants: vi.fn(async request => ({
          version: GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA,
          taskId: request.taskId,
          intentEpoch: request.intentEpoch,
          requestId: request.requestId,
          revoked: true as const,
          drained: true as const,
          generationAdmitted: true,
          imageReceipts: [],
          drainedAt: Date.now(),
        })),
        authorizeWholePhoto: vi.fn(async request => ({
          version: GENERAL_IMAGE_PROTOCOL,
          taskId: request.taskId,
          turnId: request.turnId,
          grantedBy: 'user-click' as const,
          expiresAt: Date.now() + 60_000,
        })),
        cancel: vi.fn(async () => undefined),
      };
      const canvas: GeneralImageCanvasPort = {
        capture: vi.fn(async () => ({
          binding: { documentId: 'doc-1', revision: 1, generation: 1 },
          sourceKey: 'src-1',
          asset: sourceAsset,
        })),
        publish: vi.fn(async () => ({
          status: 'published' as const,
          historyEntryId: 'h-reg',
          layerId: 'l-reg',
          form: 'overlay' as const,
          binding: { documentId: 'doc-1', revision: 1, generation: 1 },
          sourceKey: 'src-1',
        })),
      };
      let seq = 0;
      const controller = createGeneralImageTaskController(worker, canvas, {
        createTaskId: () => `task-reg-${++seq}`,
        createPreview: async (pixels, assetId, role) => ({
          assetId,
          role,
          width: pixels.width,
          height: pixels.height,
          dataUrl: 'data:image/png;base64,AA==',
        }),
      });
      const sumDispatches = (): DispatchRecord => dispatches.reduce(
        (acc, item) => ({ images: acc.images + item.images, heldMicros: acc.heldMicros + item.heldMicros }),
        { images: 0, heldMicros: 0 },
      );
      const baseStart = (candidateCount: 1 | 3 = 1) => ({
        goal: 'Make the photo look real.',
        assets: options?.noMask ? [sourceAsset] : [sourceAsset, personMask],
        ...(options?.noMask ? {} : { areaEdit: true, areaOrigin: 'person' as const }),
        binding: { documentId: 'doc-1', revision: 1, generation: 1 },
        sourceKey: 'src-1',
        sharePreviews: true,
        maxImageCostMicros: 15_000_000,
        maxModelCostMicros: 5_000_000,
        candidateCount,
      });
      return { controller, worker, dispatches, sumDispatches, baseStart };
    }

    // 1. Selected-count start entry points (start, send-card, retry, failure-retry, let-it-see) at both 1 and 3 options.
    for (const entryId of ['start', 'send-card', 'retry', 'failure-retry', 'let-it-see'] as const) {
      for (const count of [1, 3] as const) {
        const f = makeRegistryFixture();
        try {
          const expected = describePendingPaidAction({
            entry: entryId,
            allowImageServices: true,
            perImageMicros: perImage,
            selectedCandidateCount: count,
            view: f.controller.getSnapshot(),
          });
          f.dispatches.length = 0;
          await f.controller.start(f.baseStart(count));
          expect(f.sumDispatches()).toEqual(expected);
          covered.add(entryId);
        } finally {
          f.controller.dispose();
        }
      }
    }

    // 2. whole-photo-confirm (Three Options with previews & no mask -> 3 images / $4.50; and 1-image -> 1 image / $1.50).
    for (const count of [1, 3] as const) {
      const f = makeRegistryFixture({ noMask: true });
      try {
        await f.controller.start(f.baseStart(count));
        expect(f.controller.getSnapshot().phase).toBe('needs-input');
        expect(f.controller.getSnapshot().question?.canAuthorizeWholePhoto).toBe(true);
        expect(f.dispatches).toHaveLength(0);

        const expected = describePendingPaidAction({
          entry: 'whole-photo-confirm',
          allowImageServices: true,
          perImageMicros: perImage,
          selectedCandidateCount: count,
          view: f.controller.getSnapshot(),
        });
        expect(expected).toEqual({ images: count, heldMicros: count * perImage });
        f.dispatches.length = 0;
        await f.controller.authorizeWholePhoto!();
        expect(f.sumDispatches()).toEqual(expected);
        covered.add('whole-photo-confirm');
      } finally {
        f.controller.dispose();
      }
    }

    // 3. answer & question-answer (derived from turn's remaining paid calls: 1 image vs 3 images).
    for (const entryId of ['answer', 'question-answer'] as const) {
      for (const count of [1, 3] as const) {
        const f = makeRegistryFixture({ askQuestionFirst: true });
        try {
          await f.controller.start(f.baseStart(count));
          expect(f.controller.getSnapshot().phase).toBe('needs-input');
          expect(f.dispatches).toHaveLength(0);

          const expected = describePendingPaidAction({
            entry: entryId,
            allowImageServices: true,
            perImageMicros: perImage,
            selectedCandidateCount: count,
            view: f.controller.getSnapshot(),
          });
          expect(expected).toEqual({ images: count, heldMicros: count * perImage });
          f.dispatches.length = 0;
          await f.controller.answer('Warm');
          expect(f.sumDispatches()).toEqual(expected);
          covered.add(entryId);
        } finally {
          f.controller.dispose();
        }
      }
    }

    // 4. start-again, continue, make-three (from stopped state after a 3-option run).
    for (const entryId of ['start-again', 'continue', 'make-three'] as const) {
      const f = makeRegistryFixture();
      try {
        await f.controller.start(f.baseStart(3));
        f.controller.stop();
        expect(f.controller.getSnapshot().phase).toBe('stopped');
        expect(f.controller.getSnapshot().canContinue).toBe(true);

        const expected = describePendingPaidAction({
          entry: entryId,
          allowImageServices: true,
          perImageMicros: perImage,
          selectedCandidateCount: 3,
          view: f.controller.getSnapshot(),
        });
        f.dispatches.length = 0;
        if (entryId === 'make-three') {
          await f.controller.continueWithThreeOptions!();
        } else {
          await f.controller.continueAssignment(null);
        }
        expect(f.sumDispatches()).toEqual(expected);
        covered.add(entryId);
      } finally {
        f.controller.dispose();
      }
    }

    // 5. try-more and retry-option (from a 3-option run where option 2 failed).
    {
      const f = makeRegistryFixture({ failSecondOptionOnce: true });
      try {
        await f.controller.start(f.baseStart(3));
        expect(f.controller.getSnapshot().humanCandidateBatch?.failures).toHaveLength(1);

        const expectedRetry = describePendingPaidAction({
          entry: 'retry-option',
          allowImageServices: true,
          perImageMicros: perImage,
          selectedCandidateCount: 3,
          view: f.controller.getSnapshot(),
        });
        f.dispatches.length = 0;
        await f.controller.retryFailedOption!(2);
        expect(f.sumDispatches()).toEqual(expectedRetry);
        covered.add('retry-option');

        const expectedTryMore = describePendingPaidAction({
          entry: 'try-more',
          allowImageServices: true,
          perImageMicros: perImage,
          selectedCandidateCount: 3,
          view: f.controller.getSnapshot(),
        });
        f.dispatches.length = 0;
        await f.controller.tryThreeMore!();
        expect(f.sumDispatches()).toEqual(expectedTryMore);
        covered.add('try-more');
      } finally {
        f.controller.dispose();
      }
    }

    // 6. proceed (two requirements, one met -> Keep Going dispatches 1 image).
    {
      const f = makeRegistryFixture({ twoRequirements: true });
      try {
        await f.controller.start(f.baseStart(1));
        expect(f.controller.getSnapshot().canProceed).toBe(true);
        const expected = describePendingPaidAction({
          entry: 'proceed',
          allowImageServices: true,
          perImageMicros: perImage,
          selectedCandidateCount: 1,
          view: f.controller.getSnapshot(),
        });
        f.dispatches.length = 0;
        await f.controller.proceed();
        expect(f.sumDispatches()).toEqual(expected);
        covered.add('proceed');
      } finally {
        f.controller.dispose();
      }
    }

    // 7. send & canvas-correction (correct() on a ready result dispatches 1 image, even after a 3-option run).
    for (const entryId of ['send', 'canvas-correction'] as const) {
      const f = makeRegistryFixture();
      try {
        await f.controller.start(f.baseStart(3));
        expect(f.controller.getSnapshot().phase).toBe('ready');
        const expected = describePendingPaidAction({
          entry: entryId,
          allowImageServices: true,
          perImageMicros: perImage,
          selectedCandidateCount: 3,
          view: f.controller.getSnapshot(),
        });
        f.dispatches.length = 0;
        await f.controller.correct('Make the shadows softer.');
        expect(f.sumDispatches()).toEqual(expected);
        covered.add(entryId);
      } finally {
        f.controller.dispose();
      }
    }

    // 8. followup-chips (followups.send dispatches 1 image).
    {
      const f = makeRegistryFixture({ omitQualityEvidence: true });
      let fuSeq = 0;
      const fuCanvas: GeneralImageCanvasPort = {
        capture: vi.fn(async () => ({
          binding: { documentId: 'doc-1', revision: 1, generation: 1 },
          sourceKey: 'src-1',
          asset: sourceAsset,
        })),
        publish: vi.fn(async () => ({
          status: 'published' as const,
          historyEntryId: 'h-fu',
          layerId: 'l-fu',
          form: 'overlay' as const,
          binding: { documentId: 'doc-1', revision: 1, generation: 1 },
          sourceKey: 'src-1',
        })),
      };
      const followup = createGeneralImageFollowupController(
        () => createGeneralImageTaskController(f.worker, fuCanvas, {
          createTaskId: () => `task-fu-${++fuSeq}`,
          createPreview: async (pixels, assetId, role) => ({
            assetId,
            role,
            width: pixels.width,
            height: pixels.height,
            dataUrl: 'data:image/png;base64,AA==',
          }),
        }),
        fuCanvas,
      );
      try {
        await followup.start(f.baseStart(1));
        expect(followup.getSnapshot().phase).toBe('ready');
        const session = generalImageFollowups(followup);
        expect(session).not.toBeNull();
        const expected = describePendingPaidAction({
          entry: 'followup-chips',
          allowImageServices: true,
          perImageMicros: perImage,
          selectedCandidateCount: 1,
          view: followup.getSnapshot(),
        });
        f.dispatches.length = 0;
        await session!.send('Try softer lighting');
        expect(f.sumDispatches()).toEqual(expected);
        covered.add('followup-chips');
      } finally {
        followup.dispose();
        f.controller.dispose();
      }
    }

    // Every single entry point declared in GENERAL_IMAGE_PAID_ENTRY_POINTS MUST be covered!
    const allIds = GENERAL_IMAGE_PAID_ENTRY_POINTS.map(entry => entry.id);
    expect([...covered].sort()).toEqual([...allIds].sort());
  });

  it('retrying the same assignment via start() after $1.30 usage on $2.00 preserves spent balance and refuses a $1.50 dispatch', async () => {
    const f = makeTaskFixture({ criticVerdict: 'accept' });
    let proposeCalls = 0;
    let imageDispatches = 0;
    const assignments = new Map<string, { allowanceMicros: number; settledMicros: number }>();
    const taskAssignments = new Map<string, string>();
    f.worker.propose = vi.fn(async req => {
      if (req.assignmentId) taskAssignments.set(req.taskId, req.assignmentId);
      proposeCalls += 1;
      if (proposeCalls === 1) {
        return generalImageTestTurn(req, {
          kind: 'image-edit',
          sourceAssetId: 'source',
          maskAssetId: 'mask',
          prompt: 'Edit photo.',
          explanation: 'First attempt.',
        });
      }
      if (proposeCalls === 2) {
        throw new GeneralImageModelTurnError('provider-refused', null, null, 'provider-rate-limited');
      }
      // On retry, the planner tries to dispatch another image edit; the controller must refuse because only $0.70 remains.
      return generalImageTestTurn(req, {
        kind: 'image-edit',
        sourceAssetId: 'source',
        maskAssetId: 'mask',
        prompt: 'Retry edit.',
        explanation: 'Retry attempt.',
      });
    });
    f.worker.imageEdit = vi.fn(async req => {
      imageDispatches += 1;
      const asg = taskAssignments.get(req.taskId) ?? '';
      const entry = assignments.get(asg);
      if (entry) entry.settledMicros += 1_300_000;
      throw new GeneralImageImageServiceError('unknown', 'sent', undefined, undefined, {
        chargedMicros: 1_300_000,
        costStatus: 'actual',
        reservedMicros: 1_500_000,
      });
    });
    f.worker.spendLedger = vi.fn(async assignmentId => {
      const entry = assignmentId ? assignments.get(assignmentId) : undefined;
      const settledMicros = entry?.settledMicros ?? 0;
      const allowanceMicros = entry?.allowanceMicros ?? 0;
      return {
        version: GENERAL_IMAGE_PROTOCOL,
        ledgerState: 'ready' as const,
        assignment: entry && assignmentId ? {
          assignmentId,
          allowanceMicros,
          settledMicros,
          heldMicros: 0,
          unconfirmedMicros: 0,
          unmatchedMicros: 0,
          remainingMicros: Math.max(0, allowanceMicros - settledMicros),
          calls: settledMicros > 0 ? [{
            reservationId: 'res-retry-1',
            assignmentId,
            taskId: 'task-1',
            reservedMicros: 1_500_000,
            heldAt: 1,
            status: 'settled' as const,
            dispatched: true,
            chargedMicros: settledMicros,
            costStatus: 'actual' as const,
            estimated: false,
            settledAt: 2,
          }] : [],
          unmatched: [],
        } : null,
        unconfirmed: [],
      };
    });
    f.worker.setSpendAllowance = vi.fn(async (assignmentId, allowanceMicros) => {
      const existing = assignments.get(assignmentId) ?? { allowanceMicros, settledMicros: 0 };
      existing.allowanceMicros = allowanceMicros;
      assignments.set(assignmentId, existing);
      return {
        version: GENERAL_IMAGE_PROTOCOL,
        assignment: {
          assignmentId,
          allowanceMicros: existing.allowanceMicros,
          settledMicros: existing.settledMicros,
          heldMicros: 0,
          unconfirmedMicros: 0,
          unmatchedMicros: 0,
          remainingMicros: Math.max(0, existing.allowanceMicros - existing.settledMicros),
          calls: [],
          unmatched: [],
        },
        unconfirmed: [],
      };
    });

    const controller = createGeneralImageTaskController(f.worker, f.canvas, {
      createTaskId: (() => { let n = 0; return () => `retry-id-${++n}`; })(),
      createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
    });
    try {
      await controller.start({
        goal: 'Edit photo.',
        assets: [sourceAsset, personMask],
        areaEdit: true,
        areaOrigin: 'person',
        binding: { documentId: 'doc-1', revision: 1, generation: 1 },
        sourceKey: 'src-1',
        sharePreviews: true,
        maxImageCostMicros: 2_000_000,
        maxModelCostMicros: 5_000_000,
      });
      const firstView = controller.getSnapshot();
      expect(['failed', 'partial']).toContain(firstView.phase);
      expect(firstView.modelRefusalCause).toBe('provider-rate-limited');
      expect(firstView.imageCostMicros).toBe(1_300_000);
      expect(imageDispatches).toBe(1);
      const originalAssignmentId = firstView.assignmentId!;

      // Retrying the same assignment with the original $2.00 figure must keep the $1.30 spent and refuse a $1.50 dispatch.
      await controller.start({
        assignmentId: originalAssignmentId,
        assignmentAllowanceMicros: 2_000_000,
        goal: 'Edit photo.',
        assets: [sourceAsset, personMask],
        areaEdit: true,
        areaOrigin: 'person',
        binding: { documentId: 'doc-1', revision: 1, generation: 1 },
        sourceKey: 'src-1',
        sharePreviews: true,
        maxImageCostMicros: 2_000_000,
        maxModelCostMicros: 5_000_000,
      });
      const retryView = controller.getSnapshot();
      expect(retryView.assignmentId).toBe(originalAssignmentId);
      expect(retryView.imageCostMicros).toBe(1_300_000);
      expect(assignments.size).toBe(1);
      expect(imageDispatches).toBe(1);
      // The planner on the retry turn must receive maxImageCostMicros <= $0.70 left, never $2.00.
      const retryProposeCalls = vi.mocked(f.worker.propose).mock.calls.slice(2);
      expect(retryProposeCalls.length).toBeGreaterThan(0);
      for (const [req] of retryProposeCalls) {
        expect(req.maxImageCostMicros).toBe(700_000);
        expect(req.assignmentId).toBe(originalAssignmentId);
      }
    } finally {
      controller.dispose();
    }
  });
});

describe('automatic single retry on pre-image upstream image-edit failure', () => {
  const notBilled500 = () => new GeneralImageImageServiceError('unknown', 'sent', undefined, undefined, {
    chargedMicros: 0,
    costStatus: 'reported',
    reservedMicros: 1_500_000,
    usageStatus: 'not-billed-provider-docs',
  });
  const estimatedNoImage = () => new GeneralImageImageServiceError('invalid', 'sent', { revision: 'general-image-response-diagnostic-v1', reason: 'response-envelope' }, undefined, {
    chargedMicros: 33_600,
    costStatus: 'upper-bound',
    reservedMicros: 1_500_000,
    usageStatus: 'estimated-failed-no-image',
  });

  it('settles a documented unbilled refusal without a retry when the provider is cooling down', async () => {
    const f = makeTaskFixture({ criticVerdict: 'accept' });
    const refusal = { provider: 'gemini', reason: 'not-billed' } as const;
    vi.mocked(f.worker.imageEdit).mockRejectedValueOnce(new GeneralImageImageServiceError('unknown', 'sent', undefined, undefined, notBilled500().receipt, refusal));
    try {
      await f.controller.start({
        goal: 'Remove the red promotional text.',
        assets: [sourceAsset, personMask],
        areaEdit: true,
        areaOrigin: 'person',
        binding: { documentId: 'doc-1', revision: 1, generation: 1 },
        sourceKey: 'src-1',
        sharePreviews: true,
        maxImageCostMicros: 1_500_000,
        maxModelCostMicros: 5_000_000,
      });
      const snap = f.controller.getSnapshot();
      expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);
      expect(snap.imageCostMicros).toBe(0);
      expect(snap.imageReceipts).toEqual([notBilled500().receipt]);
      expect(snap.notice).toEqual({ kind: 'image-provider-refused', text: `${GENERAL_IMAGE_PROVIDER_REFUSAL_COPY.declined(refusal)} ${GENERAL_IMAGE_PROVIDER_REFUSAL_COPY.newRequest}` });
      expect(snap.journal.some(entry => entry.summary.includes(GENERAL_IMAGE_PROVIDER_REFUSAL_COPY.declined(refusal)))).toBe(true);
    } finally {
      f.controller.dispose();
    }
  });

  it('retries once automatically on HTTP 5xx / no-usage failure when allowance covers it and stays within the same paid-call cap', async () => {
    const f = makeTaskFixture({ criticVerdict: 'accept' });
    let calls = 0;
    vi.mocked(f.worker.imageEdit).mockImplementation(async () => {
      calls += 1;
      if (calls === 1) throw notBilled500();
      return {
        pixels: editedPixels(25),
        summary: 'Recovered draft',
        measurements: {},
        chargedMicros: 47_000,
        costStatus: 'actual' as const,
        reservedMicros: 1_500_000,
      };
    });
    try {
      await f.controller.start({
        goal: 'Remove the red promotional text.',
        assets: [sourceAsset, personMask],
        areaEdit: true,
        areaOrigin: 'person',
        binding: { documentId: 'doc-1', revision: 1, generation: 1 },
        sourceKey: 'src-1',
        sharePreviews: true,
        maxImageCostMicros: 1_500_000,
        maxModelCostMicros: 5_000_000,
      });
      const snap = f.controller.getSnapshot();
      expect(snap.phase).toBe('ready');
      expect(f.worker.imageEdit).toHaveBeenCalledTimes(2);
      expect(snap.imageCostMicros).toBe(47_000);
      expect(snap.candidates).toHaveLength(1);
      expect(snap.journal.some(entry => entry.summary.includes('Retrying once automatically'))).toBe(true);
    } finally {
      f.controller.dispose();
    }
  });

  it('retries at most once when the automatic retry also fails upstream and tells the planner plainly', async () => {
    const f = makeTaskFixture({ criticVerdict: 'accept' });
    let plannerTurns = 0;
    vi.mocked(f.worker.propose).mockImplementation(async request => {
      plannerTurns += 1;
      if (plannerTurns === 1) {
        return generalImageTestTurn(request, {
          kind: 'image-edit',
          sourceAssetId: 'source',
          maskAssetId: 'mask',
          prompt: 'LOCAL EDIT: remove the red promotional text.',
          explanation: 'Remove red text.',
        });
      }
      return generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Stopped after retry failed.', unmet: ['req-1'] });
    });
    vi.mocked(f.worker.imageEdit).mockRejectedValue(notBilled500());
    try {
      await f.controller.start({
        goal: 'Remove the red promotional text.',
        assets: [sourceAsset, personMask],
        areaEdit: true,
        areaOrigin: 'person',
        binding: { documentId: 'doc-1', revision: 1, generation: 1 },
        sourceKey: 'src-1',
        sharePreviews: true,
        maxImageCostMicros: 10_000_000,
        maxModelCostMicros: 5_000_000,
      });
      expect(f.worker.imageEdit).toHaveBeenCalledTimes(2);
      const secondFeedback = vi.mocked(f.worker.propose).mock.calls[1]?.[0].feedback ?? '';
      expect(secondFeedback).toContain('automatic retry');
    } finally {
      f.controller.dispose();
    }
  });

  it('does NOT retry when the remaining allowance no longer covers another call and tells the planner plainly', async () => {
    const f = makeTaskFixture({ criticVerdict: 'accept' });
    let plannerTurns = 0;
    vi.mocked(f.worker.propose).mockImplementation(async request => {
      plannerTurns += 1;
      if (plannerTurns === 1) {
        return generalImageTestTurn(request, {
          kind: 'image-edit',
          sourceAssetId: 'source',
          maskAssetId: 'mask',
          prompt: 'LOCAL EDIT: remove the red promotional text.',
          explanation: 'Remove red text.',
        });
      }
      return generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Stopped on allowance.', unmet: ['req-1'] });
    });
    vi.mocked(f.worker.imageEdit).mockRejectedValue(estimatedNoImage());
    try {
      // $1.50 allowance minus $0.0336 estimated failure leaves $1.4664 < $1.50 ceiling -> MUST NOT retry!
      await f.controller.start({
        goal: 'Remove the red promotional text.',
        assets: [sourceAsset, personMask],
        areaEdit: true,
        areaOrigin: 'person',
        binding: { documentId: 'doc-1', revision: 1, generation: 1 },
        sourceKey: 'src-1',
        sharePreviews: true,
        maxImageCostMicros: 1_500_000,
        maxModelCostMicros: 5_000_000,
      });
      expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);
      expect(f.controller.getSnapshot().imageCostMicros).toBe(33_600);
      const secondFeedback = vi.mocked(f.worker.propose).mock.calls[1]?.[0].feedback ?? '';
      expect(secondFeedback).toContain('not retried automatically');
      expect(secondFeedback).toContain('spending allowance');
    } finally {
      f.controller.dispose();
    }
  });

  it('retries once after an estimated no-image failure when allowance covers the second hold, and never retries post-image or usage-bearing failures', async () => {
    // 1. $3.00 allowance minus $0.0336 leaves $2.9664 >= $1.50 -> retries once and succeeds.
    {
      const f = makeTaskFixture({ criticVerdict: 'accept' });
      let calls = 0;
      vi.mocked(f.worker.imageEdit).mockImplementation(async () => {
        calls += 1;
        if (calls === 1) throw estimatedNoImage();
        return {
          pixels: editedPixels(25),
          summary: 'Recovered draft',
          measurements: {},
          chargedMicros: 47_000,
          costStatus: 'actual' as const,
          reservedMicros: 1_500_000,
        };
      });
      try {
        await f.controller.start({
          goal: 'Remove the red promotional text.',
          assets: [sourceAsset, personMask],
          areaEdit: true,
          areaOrigin: 'person',
          binding: { documentId: 'doc-1', revision: 1, generation: 1 },
          sourceKey: 'src-1',
          sharePreviews: true,
          maxImageCostMicros: 3_000_000,
          maxModelCostMicros: 5_000_000,
        });
        expect(f.worker.imageEdit).toHaveBeenCalledTimes(2);
        expect(f.controller.getSnapshot().phase).toBe('ready');
        expect(f.controller.getSnapshot().imageCostMicros).toBe(33_600 + 47_000);
      } finally {
        f.controller.dispose();
      }
    }

    // 2. Post-image misalignment failure must NEVER auto-retry even with ample allowance.
    {
      const f = makeTaskFixture({ criticVerdict: 'accept' });
      let plannerTurns = 0;
      vi.mocked(f.worker.propose).mockImplementation(async request => {
        plannerTurns += 1;
        if (plannerTurns === 1) {
          return generalImageTestTurn(request, {
            kind: 'image-edit',
            sourceAssetId: 'source',
            maskAssetId: 'mask',
            prompt: 'LOCAL EDIT: remove the red promotional text.',
            explanation: 'Remove red text.',
          });
        }
        return generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Stopped.', unmet: ['req-1'] });
      });
      vi.mocked(f.worker.imageEdit).mockRejectedValue(new GeneralImageImageServiceError('invalid', 'sent', undefined, 'misaligned-candidate', {
        chargedMicros: 47_000,
        costStatus: 'actual',
        reservedMicros: 1_500_000,
        usage: { textInputTokens: 100, imageInputTokens: 200, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 1_120 },
      }));
      try {
        await f.controller.start({
          goal: 'Remove the red promotional text.',
          assets: [sourceAsset, personMask],
          areaEdit: true,
          areaOrigin: 'person',
          binding: { documentId: 'doc-1', revision: 1, generation: 1 },
          sourceKey: 'src-1',
          sharePreviews: true,
          maxImageCostMicros: 10_000_000,
          maxModelCostMicros: 5_000_000,
        });
        expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);
      } finally {
        f.controller.dispose();
      }
    }
  });

  it('retries a chain image-edit once on a transient not-billed pre-image upstream failure (HTTP 5xx / rate) but never auto-retries HTTP 400 input/invalid prompts identically', async () => {
    for (const kind of ['unknown', 'rate', 'input', 'invalid'] as const) {
      const f = makeTaskFixture({ criticVerdict: 'accept' });
      const checkpointSha256 = 'c'.repeat(64);
      const regionCapabilities = [{
        modelId: 'sam-3.1',
        name: 'SAM 3.1',
        checkpointSha256,
        promptKinds: ['text', 'geometric'] as const,
        scoreModes: [{ promptKind: 'text' as const, scoreKind: 'detector-confidence' as const }],
      }];
      vi.mocked(f.worker.status).mockResolvedValue({
        ...(await f.worker.status(new AbortController().signal)),
        regionCapabilities,
      });
      const sha256Hex = async (bytes: Uint8Array) => {
        const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
        return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
      };
      const sourceSha = await sha256Hex(decodeGeneralImagePixels(sourceAsset)!);
      const alpha = new Uint8Array(sourceAsset.width * sourceAsset.height);
      alpha.fill(255, 0, sourceAsset.width);
      const alpha8Base64 = btoa(String.fromCharCode(...alpha));
      const maskSha = await sha256Hex(alpha);
      f.worker.region = vi.fn();
      f.worker.regionChain = vi.fn(async (req) => ({
        attemptedSteps: 1,
        regions: [{
          version: 1,
          id: 'region_1_1',
          taskId: req.taskId,
          intentEpoch: req.intentEpoch,
          sourceAssetId: 'source',
          sourceSha256: sourceSha,
          width: sourceAsset.width,
          height: sourceAsset.height,
          bounds: { x: 0, y: 0, width: sourceAsset.width, height: 1 },
          coverage: 0.5,
          parentIds: [],
          overlayPreviewId: null,
          modelId: 'sam-3.1',
          checkpointSha256,
          score: 0.9,
          scoreKind: 'detector-confidence' as const,
          provenance: 'model' as const,
          maskSha256: maskSha,
          alpha8Base64,
        }],
        evictedRegionIds: [],
        targetRegionId: 'region_1_1',
        feedback: 'Region chain completed.',
      }));
      let plannerCalls = 0;
      vi.mocked(f.worker.propose).mockImplementation(async request => {
        if (request.role === 'critic') {
          return generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Clean.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [] });
        }
        plannerCalls += 1;
        if (plannerCalls > 1) {
          return generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Stop after non-retryable 400.', unmet: ['req-1'] });
        }
        return generalImageTestTurn(request, {
          kind: 'chain',
          steps: [{
            id: '$1',
            operation: { kind: 'segment', modelId: 'sam-3.1', sourceAssetId: 'source', prompt: { kind: 'text', text: 'red promotional text', exemplarBox: null } },
            minCoverage: 0.01,
            maxCoverage: 0.5,
            minScore: 0.3,
            scoreKind: 'detector-confidence',
          }],
          edit: { stepId: '$1', prompt: 'LOCAL EDIT: Remove the red promotional text.', requirementIds: ['req-1'] },
          explanation: 'Segment overlay text and remove it in one chain.',
        });
      });
      let calls = 0;
      vi.mocked(f.worker.imageEdit).mockImplementation(async req => {
        expect(req.targetRegionId).toBe('region_1_1');
        calls += 1;
        if (calls === 1) {
          throw new GeneralImageImageServiceError(kind, 'sent', undefined, undefined, {
            chargedMicros: 0,
            costStatus: 'reported',
            reservedMicros: 1_500_000,
            usageStatus: 'not-billed-provider-docs',
          });
        }
        return {
          pixels: editedPixels(25),
          summary: 'Recovered chain draft',
          measurements: {},
          chargedMicros: 49_000,
          costStatus: 'actual' as const,
          reservedMicros: 1_500_000,
        };
      });
      try {
        await f.controller.start({
          goal: 'Remove the red promotional text.',
          assets: [sourceAsset],
          binding: { documentId: 'doc-1', revision: 1, generation: 1 },
          sourceKey: 'src-1',
          sharePreviews: true,
          maxImageCostMicros: 4_500_000,
          maxModelCostMicros: 5_000_000,
        });
        const snap = f.controller.getSnapshot();
        if (kind === 'unknown' || kind === 'rate') {
          expect(snap.phase).toBe('ready');
          expect(f.worker.imageEdit).toHaveBeenCalledTimes(2);
          expect(snap.imageCostMicros).toBe(49_000);
          expect(snap.journal.some(entry => entry.summary.includes('Retrying once automatically'))).toBe(true);
        } else {
          expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);
          expect(snap.journal.some(entry => entry.summary.includes('Retrying once automatically'))).toBe(false);
        }
      } finally {
        f.controller.dispose();
      }
    }
  });

  it('never auto-retries a safety or policy block with the same prompt, returns the reason directly to the planner, and preserves the turn paid-call limit when not billed', async () => {
    const f = makeTaskFixture({ criticVerdict: 'accept' });
    const maskBytes = new Uint8Array(sourceAsset.width * sourceAsset.height * 4);
    for (let i = 0; i < sourceAsset.width; i += 1) maskBytes.set([255, 255, 255, 255], i * 4);
    const maskAsset = { id: 'mask', name: 'Mask', role: 'mask' as const, ...encodeGeneralImagePixels(sourceAsset.width, sourceAsset.height, maskBytes)! };
    const plannerRequests: GeneralImageModelRequest[] = [];
    vi.mocked(f.worker.propose).mockImplementation(async request => {
      if (request.role === 'planner') {
        plannerRequests.push(request);
        if (plannerRequests.length === 1) {
          return generalImageTestTurn(request, {
            kind: 'image-edit',
            prompt: 'Remove the red promotional text printed over this product photo.',
            sourceAssetId: 'source',
            maskAssetId: 'mask',
            explanation: 'Attempt image edit.',
            requirementIds: ['req-1'],
          });
        }
        return generalImageTestTurn(request, {
          kind: 'finish',
          outcome: 'partial',
          summary: 'Stopping after inspecting upstream refusal.',
          unmet: ['req-1'],
        });
      }
      return generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'ok', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [] });
    });
    const upstreamFailure = {
      httpStatus: 400,
      message: 'Image generation blocked due to safety violations. Please modify your input and retry.',
    };
    vi.mocked(f.worker.imageEdit).mockRejectedValue(new GeneralImageImageServiceError('input', 'sent', undefined, undefined, {
      chargedMicros: 0,
      costStatus: 'reported',
      reservedMicros: 1_500_000,
      usageStatus: 'not-billed-provider-docs',
      upstreamFailure,
    }));
    try {
      await f.controller.start({
        goal: 'Remove the red promotional text.',
        assets: [sourceAsset, maskAsset],
        areaOrigin: 'person',
        binding: { documentId: 'doc-1', revision: 1, generation: 1 },
        sourceKey: 'src-1',
        sharePreviews: true,
        maxImageCostMicros: 4_500_000,
        maxModelCostMicros: 5_000_000,
      });
      const snap = f.controller.getSnapshot();
      // Safety/policy block must NOT be retried automatically with the identical prompt.
      expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);
      expect(snap.journal.some(entry => entry.summary.includes('Retrying once automatically'))).toBe(false);
      expect(snap.imageCostMicros).toBe(0);
      expect(snap.imageReceipts?.at(-1)?.upstreamFailure).toEqual(upstreamFailure);
      // Unbilled safety/policy block must NOT consume the turn's paid-call limit.
      expect(snap.pendingPaidTurn?.remainingImages).toBe(1);
      expect(plannerRequests).toHaveLength(2);
      const feedback = plannerRequests[1]?.feedback ?? '';
      expect(feedback).toContain('HTTP 400');
      expect(feedback).toContain('Image generation blocked due to safety violations. Please modify your input and retry.');
      expect(feedback).toContain('was not retried automatically with the same prompt');
      expect(feedback).toContain('unmix_overlay_text');
      expect(feedback).toContain('Image-service availability: available.');
      expect(feedback).not.toContain('call-limit');
    } finally {
      f.controller.dispose();
    }
  });

  it('never auto-retries a blockReason IMAGE_SAFETY refusal and still consumes the turn paid-call slot if a policy failure was billed', async () => {
    // 1. Unbilled IMAGE_SAFETY refusal: no automatic retry, goes straight back with full fields, turn slot stays available.
    {
      const f = makeTaskFixture({ criticVerdict: 'accept' });
      const plannerFeedbacks: string[] = [];
      vi.mocked(f.worker.propose).mockImplementation(async request => {
        if (request.role === 'planner') {
          plannerFeedbacks.push(request.feedback);
          if (plannerFeedbacks.length === 1) {
            return generalImageTestTurn(request, {
              kind: 'image-edit',
              prompt: 'Remove the red promotional text.',
              sourceAssetId: 'source',
              maskAssetId: 'mask',
              explanation: 'Attempt image edit.',
              requirementIds: ['req-1'],
            });
          }
          return generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Stopped after refusal.', unmet: ['req-1'] });
        }
        return generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'ok', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [] });
      });
      const upstreamFailure = {
        httpStatus: 400,
        finishReason: 'CUSTOM',
        blockReason: 'IMAGE_SAFETY',
        message: 'Edit blocked due to safety policy.',
      };
      vi.mocked(f.worker.imageEdit).mockRejectedValue(new GeneralImageImageServiceError('input', 'sent', undefined, undefined, {
        chargedMicros: 0,
        costStatus: 'reported',
        reservedMicros: 1_500_000,
        usageStatus: 'not-billed-provider-docs',
        upstreamFailure,
      }));
      try {
        await f.controller.start({
          goal: 'Remove the red promotional text.',
          assets: [sourceAsset, personMask],
          areaEdit: true,
          areaOrigin: 'person',
          binding: { documentId: 'doc-1', revision: 1, generation: 1 },
          sourceKey: 'src-1',
          sharePreviews: true,
          maxImageCostMicros: 4_500_000,
          maxModelCostMicros: 5_000_000,
        });
        expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);
        expect(f.controller.getSnapshot().pendingPaidTurn?.remainingImages).toBe(1);
        expect(plannerFeedbacks[1]).toContain('finishReason=CUSTOM');
        expect(plannerFeedbacks[1]).toContain('blockReason=IMAGE_SAFETY');
        expect(plannerFeedbacks[1]).toContain('Edit blocked due to safety policy.');
      } finally {
        f.controller.dispose();
      }
    }

    // 2. Billed content refusal (non-zero charge, not not-billed-provider-docs): still no auto-retry, AND turn paid-call limit IS counted (fail-closed).
    {
      const f = makeTaskFixture({ criticVerdict: 'accept' });
      const plannerRequests: GeneralImageModelRequest[] = [];
      vi.mocked(f.worker.propose).mockImplementation(async request => {
        if (request.role === 'planner') {
          plannerRequests.push(request);
          if (plannerRequests.length === 1) {
            return generalImageTestTurn(request, {
              kind: 'image-edit',
              prompt: 'Remove the red promotional text.',
              sourceAssetId: 'source',
              maskAssetId: 'mask',
              explanation: 'Attempt image edit.',
              requirementIds: ['req-1'],
            });
          }
          return generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Stopped after billed content refusal.', unmet: ['req-1'] });
        }
        return generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'ok', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [] });
      });
      vi.mocked(f.worker.imageEdit).mockRejectedValue(new GeneralImageImageServiceError('content', 'sent', undefined, undefined, {
        chargedMicros: 33_600,
        costStatus: 'upper-bound',
        reservedMicros: 1_500_000,
        usageStatus: 'estimated-failed-no-image',
      }));
      try {
        await f.controller.start({
          goal: 'Remove the red promotional text.',
          assets: [sourceAsset, personMask],
          areaEdit: true,
          areaOrigin: 'person',
          binding: { documentId: 'doc-1', revision: 1, generation: 1 },
          sourceKey: 'src-1',
          sharePreviews: true,
          maxImageCostMicros: 4_500_000,
          maxModelCostMicros: 5_000_000,
        });
        expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);
        expect(f.controller.getSnapshot().imageCostMicros).toBe(33_600);
        expect(f.controller.getSnapshot().pendingPaidTurn?.remainingImages).toBe(0);
        expect(plannerRequests[1]?.feedback).toContain('Image-service availability: call-limit.');
      } finally {
        f.controller.dispose();
      }
    }
  });

  it('still retries identical prompts once automatically for transient 5xx and timeout failures with upstreamFailure recorded', async () => {
    const transientCases = [
      {
        label: '503 unavailable',
        upstreamFailure: { httpStatus: 503, blockReason: 'UNAVAILABLE', message: 'The service is currently unavailable.' },
      },
      {
        label: '504 timeout',
        upstreamFailure: { httpStatus: 504, blockReason: 'DEADLINE_EXCEEDED', message: 'Request timed out.' },
      },
    ];
    for (const entry of transientCases) {
      const f = makeTaskFixture({ criticVerdict: 'accept' });
      let calls = 0;
      const prompts: string[] = [];
      vi.mocked(f.worker.imageEdit).mockImplementation(async req => {
        calls += 1;
        prompts.push(req.prompt);
        if (calls === 1) {
          throw new GeneralImageImageServiceError('unknown', 'sent', undefined, undefined, {
            chargedMicros: 0,
            costStatus: 'reported',
            reservedMicros: 1_500_000,
            usageStatus: 'not-billed-provider-docs',
            upstreamFailure: entry.upstreamFailure,
          });
        }
        return {
          pixels: editedPixels(25),
          summary: `Recovered after ${entry.label}`,
          measurements: {},
          chargedMicros: 47_000,
          costStatus: 'actual' as const,
          reservedMicros: 1_500_000,
        };
      });
      try {
        await f.controller.start({
          goal: 'Remove the red promotional text.',
          assets: [sourceAsset, personMask],
          areaEdit: true,
          areaOrigin: 'person',
          binding: { documentId: 'doc-1', revision: 1, generation: 1 },
          sourceKey: 'src-1',
          sharePreviews: true,
          maxImageCostMicros: 1_500_000,
          maxModelCostMicros: 5_000_000,
        });
        const snap = f.controller.getSnapshot();
        expect(snap.phase).toBe('ready');
        expect(f.worker.imageEdit).toHaveBeenCalledTimes(2);
        expect(prompts[0]).toBe(prompts[1]);
        expect(snap.imageCostMicros).toBe(47_000);
        expect(snap.journal.some(j => j.summary.includes('Retrying once automatically'))).toBe(true);
      } finally {
        f.controller.dispose();
      }
    }
  });
});
