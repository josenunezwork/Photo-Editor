import { describe, expect, it, vi } from 'vitest';
import { candidateFixtureResult, candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GeneralImageImageServiceError } from '@/lib/automation/generalImage/errors';
import { generalImageStopSettlementCopy } from '@/lib/automation/generalImage/imageSpend';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageCanvasPort,
  type GeneralImageModelRequest,
  type GeneralImagePace,
  type GeneralImageServiceResult,
  type GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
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
        expect(imageSignal.aborted).toBe(false);
        expect(f.controller.getSnapshot().phase).toBe('stopped');
        expect(f.controller.getSnapshot().stopSettlement).toMatchObject({
          status: 'settling',
          heldMicros: 1_500_000,
          totalSpentMicros: 0,
        });

        // 25 seconds later: hold is STILL open (NEVER released because a clock ran out!).
        await vi.advanceTimersByTimeAsync(25_000);
        expect(imageSignal.aborted).toBe(false);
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
      expect(copy).toContain('$0.795');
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
});
