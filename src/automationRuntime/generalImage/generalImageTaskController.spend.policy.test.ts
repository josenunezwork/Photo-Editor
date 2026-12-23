import { resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import * as removalFloor from '@/lib/automation/generalImage/sources/removalFloorTrigger';
import { analyzePartSurface, buildScenePartBounds, buildTier0SceneModel } from '@/lib/automation/generalImage/sceneModel';
import { createScenePartMaskHandle } from '@/lib/automation/generalImage/sceneModelBuilder';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import { GeneralImageImageServiceError, GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_PROVIDER_REFUSAL_COPY } from '@/lib/automation/generalImage/imageProviderRefusalCopy';
import { generalImageStopSettlementCopy } from '@/lib/automation/generalImage/imageSpend';
import {
  describePendingPaidAction,
  type GeneralImagePaidEntryPointId,
} from '@/lib/automation/generalImage/paidActionDisclosure';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageCanvasPort,
  type GeneralImageModelRequest,
  type GeneralImagePace,
  type GeneralImageServiceResult,
  type GeneralImageSpendCallEntry,
  type GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { createGeneralImageModelTurns } from './generalImageModelTurns';
import { createGeneralImageFollowupController, generalImageFollowups } from './generalImageFollowupController';
import { createGeneralImageTaskController } from './generalImageTaskController';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { withSimulatedWholePhotoHoldYes } from '@/test/generalImageWholePhotoHoldTestHelper';

/**
 * For a test whose marked-area plan sends the whole photo: the controller, with the person's yes to the whole-photo
 * stop given after Start. Tests that never reach that stop use `createGeneralImageTaskController` itself.
 */
const createControllerWithWholePhotoYes: typeof createGeneralImageTaskController = (...args) => withSimulatedWholePhotoHoldYes(createGeneralImageTaskController(...args));
import { createGeneralImageSpendLedger } from './generalImageSpendLedger';

function makeGenerativeLayerProgramReply(prompt: string, summary = prompt) {
  return {
    kind: 'layer-program-plan' as const,
    intent: [{ id: 'int-1', say: prompt, layerId: 'l-1' }],
    queries: [],
    pre: [{
      id: 'l-1',
      kind: 'patch' as const,
      where: { part: 'whole-photo' },
      source: { generative: { prompt, refs: [] } },
      detail: 'none' as const,
    }],
    reframe: null,
    post: [],
    summary,
  };
}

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
      if (request.layerProgram?.mode === 'review') {
        if (options.criticVerdict === 'accept') {
          return generalImageTestTurn(request, {
            kind: 'layer-program-review',
            findings: [],
            summary: 'Locker contents look real.',
          });
        }
        return generalImageTestTurn(request, {
          kind: 'layer-program-review',
          findings: [{
            layerId: 'l-1',
            primitive: 'edit-effect',
            about: 'what',
            result: options.criticVerdict === 'uncertain' ? 'unclear' : 'fail',
            box: null,
            preExisting: false,
            matchesControl: false,
            note: 'The white case still looks slightly pasted in; recommend trying again.',
          }],
          summary: 'The white case still looks slightly pasted in; recommend trying again.',
        });
      }
      if (request.layerProgram?.mode === 'repair') {
        return generalImageTestTurn(request, {
          kind: 'layer-program-cannot-meet',
          layerId: 'l-1',
          reason: 'One paid draft per request was produced; recommend trying again.',
          deliverBestDraft: true,
          summary: 'The white case still looks slightly pasted in; recommend trying again.',
        });
      }
      if (request.layerProgram?.mode === 'diff') {
        plannerStep += 1;
        const prompt = `Refine locker edit (attempt ${String(plannerStep)})`;
        return generalImageTestTurn(request, {
          kind: 'layer-program-diff',
          intent: [
            ...(request.layerProgram.currentProgram?.intent ?? []),
            { id: `int-${String(plannerStep)}`, say: prompt, layerId: 'l-1' },
          ],
          queries: [],
          removeLayerIds: [],
          upsertPre: [{
            id: 'l-1',
            kind: 'patch',
            where: { part: 'whole-photo' },
            source: { generative: { prompt, refs: [] } },
            detail: 'none',
          }],
          reframe: null,
          keepReframe: true,
          upsertPost: [],
          summary: `Paid image edit attempt ${String(plannerStep)}`,
        });
      }
      plannerStep += 1;
      return generalImageTestTurn(
        request,
        makeGenerativeLayerProgramReply(
          `Make locker glass contents realistic (attempt ${String(plannerStep)})`,
          `Paid image edit attempt ${String(plannerStep)}`,
        ),
      );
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
  // Every Start of this fixture marks an area and plans a whole-photo call, so each one passes the whole-photo stop on
  // the person's yes; "stops at the whole-photo question" below pins what happens without it.
  const controller = createControllerWithWholePhotoYes(worker, canvas, {
    createTaskId: () => `task-${++seq}`,
    createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
  });
  if (options.pace) controller.setPace(options.pace);
  const start = (candidateCount: 1 | 3 = 1) => controller.start({
    candidateCount,
    goal: 'Generate realistic contents behind the locker glass.',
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

it('stops at the whole-photo question, with nothing reserved or sent, when the yes is not given', async () => {
  const f = makeTaskFixture({ criticVerdict: 'accept' });
  f.controller.dispose();
  // The same worker and marked-area Start, on a controller nobody answers for.
  const controller = createGeneralImageTaskController(f.worker, f.canvas, {
    createTaskId: () => 'task-no-yes',
    createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
  });
  try {
    await controller.start({
      candidateCount: 1, goal: 'Generate realistic contents behind the locker glass.', assets: [sourceAsset, personMask], areaEdit: true, areaOrigin: 'person',
      binding: { documentId: 'doc-1', revision: 1, generation: 1 }, sourceKey: 'src-1', sharePreviews: true, maxImageCostMicros: 10_000_000, maxModelCostMicros: 5_000_000,
    });
    const view = controller.getSnapshot();
    expect(view).toMatchObject({ phase: 'needs-input', imageCostMicros: 0, imageHeldMicros: 0 });
    expect(view.question).toMatchObject({ text: PIXEL_LOCK_COPY.wholePhotoHoldHeadline,
      options: [PIXEL_LOCK_COPY.wholePhotoHoldOption, PIXEL_LOCK_COPY.wholePhotoHoldLeaveOption] });
    expect(f.worker.imageEdit).not.toHaveBeenCalled();
    await controller.answer(PIXEL_LOCK_COPY.wholePhotoHoldLeaveOption);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'unsupported', summary: PIXEL_LOCK_COPY.wholePhotoHoldLeftNote, imageHeldMicros: 0 });
    expect(f.worker.imageEdit).not.toHaveBeenCalled();
  } finally {
    controller.dispose();
  }
});

it('caps a legacy three-option input at the single-turn paid image limit', async () => {
  const f = makeTaskFixture({ criticVerdict: 'accept' });
  const observed = new Set<number>();
  const dispose = f.controller.subscribe(() => {
    const count = f.controller.getSnapshot().pendingPaidTurn?.remainingImages;
    if (count !== undefined) observed.add(count);
  });
  try {
    await f.start(3);
    expect(Math.max(...observed)).toBe(1);
    expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);
  } finally {
    dispose();
    f.controller.dispose();
  }
});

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
          expect(['revise', 'rejected', 'unreviewed', 'pending']).toContain(view.candidates[0]?.review);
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
      if (request.layerProgram?.mode === 'plan') {
        return generalImageTestTurn(request, makeGenerativeLayerProgramReply('Make locker glass contents realistic', 'Attempt paid image edit'));
      }
      return generalImageTestTurn(request, {
        kind: 'layer-program-cannot-meet',
        layerId: 'l-1',
        reason: 'Stopped after paid failure.',
        deliverBestDraft: false,
        summary: 'Stopped after paid failure.',
      });
    });
    try {
      await f.start();
      expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);
    } finally {
      f.controller.dispose();
    }
  });

  it('allows unpaid on-device LayerPrograms to repair when review reports a doubt', async () => {
    let reviewCount = 0;
    let repairCount = 0;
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
        if (request.layerProgram?.mode === 'review') {
          reviewCount += 1;
          return generalImageTestTurn(request, reviewCount === 1
            ? {
                kind: 'layer-program-review',
                findings: [{
                  layerId: 'l-1',
                  primitive: 'intent',
                  about: 'intent',
                  result: 'fail',
                  box: null,
                  preExisting: false,
                  matchesControl: false,
                  note: 'Try a bit stronger.',
                }],
                summary: 'Try a bit stronger.',
              }
            : { kind: 'layer-program-review', findings: [], summary: 'Looks right.' });
        }
        if (request.layerProgram?.mode === 'repair') {
          repairCount += 1;
          return generalImageTestTurn(request, {
            kind: 'layer-program-repair',
            targetLayerId: 'l-1',
            queries: [],
            replacementLayers: [{
              id: 'l-1',
              kind: 'adjust',
              where: { part: 'whole-photo' },
              node: { type: 'exposure', params: { exposure: 1.5 }, opacity: 1 },
            }],
            reframe: null,
            summary: 'Stronger exposure.',
          });
        }
        return generalImageTestTurn(request, {
          kind: 'layer-program-plan',
          intent: [{ id: 'int-1', say: 'Adjust locally.', layerId: 'l-1' }],
          queries: [],
          pre: [{
            id: 'l-1',
            kind: 'patch',
            where: { part: 'whole-photo' },
            source: { fill: [180, 60, 40] },
            detail: 'none',
          }],
          reframe: null,
          post: [],
          summary: 'On-device attempt 1',
        });
      }),
      experiment: vi.fn(),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, {
      createTaskId: () => 'task-local',
      createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
      layerProgramHooks: {
        review: async () => {
          reviewCount += 1;
          if (reviewCount === 1) {
            return {
              state: 'look',
              doubts: [{
                layerId: 'l-1',
                primitive: 'intent',
                about: 'intent',
                box: null,
                from: 'review',
                gating: true,
                note: 'Try a bit stronger.',
              }],
            };
          }
          return { state: 'clean', doubts: [] };
        },
      },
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
      expect(repairCount).toBe(1);
      expect(worker.imageEdit).not.toHaveBeenCalled();
      expect(controller.getSnapshot().phase).toBe('ready');
    } finally {
      controller.dispose();
    }
  });
});

it('releases the full hold and restores the turn slot for an oversized unsent framed request', async () => {
  const f = makeTaskFixture({ criticVerdict: 'accept' });
  const fetcher = vi.fn<typeof fetch>();
  vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
  vi.stubGlobal('fetch', fetcher);
  try {
    const worker = createGeneralImageWorkerClient(`http://127.0.0.1:48732#${'a'.repeat(64)}`);
    let view = f.controller.getSnapshot();
    const spend = createGeneralImageSpendLedger({ ...f.worker, imageEdit: worker.imageEdit }, {
      view: () => view,
      set: partial => { view = { ...view, ...partial }; },
      disposed: () => false,
      hasSharedAllowance: () => false,
      now: Date.now,
      journal: vi.fn(),
    });
    const source = { width: 1930, height: 1448 }, output = { width: 2453, height: 1709 };
    const largeAsset = (size: typeof source, role: 'source' | 'mask') => ({
      id: role, name: role, role,
      ...encodeGeneralImagePixels(size.width, size.height, new Uint8Array(size.width * size.height * 4).fill(255))!,
    });
    await expect(spend.dispatchImageEdit({
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'overflow', intentEpoch: 0, prompt: 'Extend the photo.',
      source: largeAsset(source, 'source'), mask: largeAsset(output, 'mask'), maskOrigin: 'person',
      maxCostMicros: 500_000,
      imageService: { ...geminiService, maxCostMicrosPerCall: 500_000 },
      framedInput: {
        transform: { source, output, centerX: 1038.5, centerY: 724, scale: 1.18025, rotation: 0 },
        padding: [128, 128, 128], expandsCanvas: true, permission: largeAsset(source, 'mask'),
      },
    }, {
      signal: new AbortController().signal, live: () => true, begin: vi.fn(), end: vi.fn(), onDelivered: vi.fn(),
    })).rejects.toMatchObject({ kind: 'input', dispatch: 'notSent' });
    expect(fetcher).not.toHaveBeenCalled();
    expect(view).toMatchObject({ imageCostMicros: 0, imageHeldMicros: 0, pendingPaidTurn: { remainingImages: 1 } });
    expect(view.imageReceipts ?? []).toEqual([]);
  } finally {
    f.controller.dispose();
    vi.unstubAllGlobals();
  }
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
        goal: 'Generate realistic contents behind the locker glass.',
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

    const controller = createControllerWithWholePhotoYes(f.worker, f.canvas, {
      createTaskId: () => 'fast-task-1',
      createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
      spendLedgerPollMs: 25,
    });
    try {
      const pending = controller.start({
        goal: 'Use the image model to edit the photo.',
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
      'automationRuntime/generalImage/generalImageSpendLedger.ts',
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
        goal: 'Use the image model to edit the photo.',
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

  it('Ruling 9: follow-up Stop reads the shared worker ledger and shows $0.094 total with zero held', async () => {
    const f = makeTaskFixture({ criticVerdict: 'accept', pace: 'until-accepted' });
    let passCount = 0;
    let pass2Settled = false;
    let pass2TaskId = 'fu-2';
    let sharedAssignmentId = '';
    vi.mocked(f.worker.imageEdit).mockImplementation(async req => {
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
      pass2TaskId = req.taskId;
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
          taskId: pass2TaskId,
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
      () => createControllerWithWholePhotoYes(f.worker, f.canvas, {
        createTaskId: () => `fu-${++seq}`,
        createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
        spendLedgerPollMs: 25,
      }),
      f.canvas,
    );
    try {
      await followup.start({
        assignmentId: 'asg-fu',
        goal: 'Use the image model to warm the light.',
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
      const pass2Promise = followup.continueAssignment('Use the image model to cool the light.');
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

  it('keeps estimated per amount and keeps polling after clear until a late receipt arrives', async () => {
    // 1. Per-amount estimated label: earlier $0.795456 estimated + stopped $0.047 verified -> $0.047 must NOT be labelled estimated.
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

      const controller = createControllerWithWholePhotoYes(f.worker, f.canvas, {
        createTaskId: () => 'task-pc',
        createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
        spendLedgerPollMs: 20,
      });
      try {
        const startPromise = controller.start({
          assignmentId: 'asg-post-clear',
          goal: 'Use the image model to edit the photo.',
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

        const controller = createControllerWithWholePhotoYes(f.worker, f.canvas, {
          createTaskId: () => 'task-slow-stop',
          createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
          spendLedgerPollMs: 250,
        });
        try {
          const startPromise = controller.start({
            assignmentId: 'asg-slow-stop',
            goal: 'Use the image model to edit the photo.',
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
        let markEntered!: () => void;
        const entered = new Promise<void>(resolve => { markEntered = resolve; });
        vi.mocked(f.worker.imageEdit).mockImplementationOnce(() => {
          markEntered();
          return new Promise((_resolve, reject) => {
            setTimeout(() => {
              phase = 'unconfirmed';
              reject(new GeneralImageImageServiceError('unknown', 'unknown'));
            }, 50);
          });
        });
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

        const controller = createControllerWithWholePhotoYes(f.worker, f.canvas, {
          createTaskId: () => 'task-slow-clear',
          createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
          spendLedgerPollMs: 250,
        });
        try {
          const startPromise = controller.start({
            assignmentId: 'asg-slow-clear',
            goal: 'Use the image model to edit the photo.',
            assets: [sourceAsset, personMask],
            areaEdit: true,
            areaOrigin: 'person',
            binding: { documentId: 'doc-1', revision: 1, generation: 1 },
            sourceKey: 'src-1',
            sharePreviews: true,
            maxImageCostMicros: 2_000_000,
            maxModelCostMicros: 5_000_000,
          });
          await vi.advanceTimersByTimeAsync(450);
          await entered;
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

  it('controller-level registry proof: every active paid entry point dispatches the exact images and hold returned by describePendingPaidAction just before the click', async () => {
    const perImage = geminiService.maxCostMicrosPerCall; // 1_500_000
    const covered = new Set<GeneralImagePaidEntryPointId>();

    type DispatchRecord = Readonly<{ images: number; heldMicros: number }>;
    function makeRegistryFixture(options?: Readonly<{
      askQuestionFirst?: boolean;
      noMask?: boolean;
    }>) {
      const dispatches: DispatchRecord[] = [];
      let editCounter = 0;
      let questionAsked = false;

      const worker: GeneralImageWorkerPort = {
        status: vi.fn(async () => ({
          version: GENERAL_IMAGE_PROTOCOL,
          workerId: 'worker-registry',
          runtime: 'ready' as const,
          provider: 'openai',
          model: 'planner',
          providerReady: true,
          modelRouting: GENERAL_IMAGE_TEST_POLICY,
          imageService: geminiService,
        })),
        propose: vi.fn(async (request: GeneralImageModelRequest) => {
          if (request.layerProgram?.mode === 'review') {
            return generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Looks good.' });
          }
          if (request.layerProgram?.mode === 'diff') {
            return generalImageTestTurn(request, {
              kind: 'layer-program-diff',
              intent: [{ id: 'int-1', say: request.layerProgram.steer?.direction ?? 'Refine.', layerId: 'l-1' }],
              queries: [],
              removeLayerIds: [],
              upsertPre: [{
                id: 'l-1',
                kind: 'patch',
                where: { part: 'whole-photo' },
                source: { generative: { prompt: request.layerProgram.steer?.direction ?? 'Refine.', refs: [] } },
                detail: 'none',
              }],
              reframe: null,
              keepReframe: true,
              upsertPost: [],
              summary: 'Refined image.',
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
          return generalImageTestTurn(request, makeGenerativeLayerProgramReply('Edit photo.', 'One image.'));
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
      const controller = createControllerWithWholePhotoYes(worker, canvas, {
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
      const baseStart = () => ({
        goal: 'Use the image model to make the photo look real.',
        assets: options?.noMask ? [sourceAsset] : [sourceAsset, personMask],
        ...(options?.noMask ? {} : { areaEdit: true, areaOrigin: 'person' as const }),
        binding: { documentId: 'doc-1', revision: 1, generation: 1 },
        sourceKey: 'src-1',
        sharePreviews: true,
        maxImageCostMicros: 15_000_000,
        maxModelCostMicros: 5_000_000,
      });
      return { controller, worker, dispatches, sumDispatches, baseStart };
    }

    // 1. Start entry points (start, send-card, retry, failure-retry, let-it-see).
    for (const entryId of ['start', 'send-card', 'retry', 'failure-retry', 'let-it-see'] as const) {
      const f = makeRegistryFixture();
      try {
        const expected = describePendingPaidAction({
          entry: entryId,
          allowImageServices: true,
          perImageMicros: perImage,
          selectedCandidateCount: 1,
          view: f.controller.getSnapshot(),
        });
        f.dispatches.length = 0;
        await f.controller.start(f.baseStart());
        expect(f.sumDispatches()).toEqual(expected);
        covered.add(entryId);
      } finally {
        f.controller.dispose();
      }
    }

    // 2. whole-photo-confirm (1 image / $1.50).
    {
      const f = makeRegistryFixture({ noMask: true });
      try {
        await f.controller.start(f.baseStart());
        expect(f.controller.getSnapshot().phase).toBe('needs-input');
        expect(f.controller.getSnapshot().question?.canAuthorizeWholePhoto).toBe(true);
        expect(f.dispatches).toHaveLength(0);

        const expected = describePendingPaidAction({
          entry: 'whole-photo-confirm',
          allowImageServices: true,
          perImageMicros: perImage,
          selectedCandidateCount: 1,
          view: f.controller.getSnapshot(),
        });
        expect(expected).toEqual({ images: 1, heldMicros: perImage });
        f.dispatches.length = 0;
        await f.controller.authorizeWholePhoto!();
        expect(f.sumDispatches()).toEqual(expected);
        covered.add('whole-photo-confirm');
      } finally {
        f.controller.dispose();
      }
    }

    // 3. answer & question-answer.
    for (const entryId of ['answer', 'question-answer'] as const) {
      const f = makeRegistryFixture({ askQuestionFirst: true });
      try {
        await f.controller.start(f.baseStart());
        expect(f.controller.getSnapshot().phase).toBe('needs-input');
        expect(f.dispatches).toHaveLength(0);

        const expected = describePendingPaidAction({
          entry: entryId,
          allowImageServices: true,
          perImageMicros: perImage,
          selectedCandidateCount: 1,
          view: f.controller.getSnapshot(),
        });
        expect(expected).toEqual({ images: 1, heldMicros: perImage });
        f.dispatches.length = 0;
        await f.controller.answer('Warm');
        expect(f.sumDispatches()).toEqual(expected);
        covered.add(entryId);
      } finally {
        f.controller.dispose();
      }
    }

    // 4. start-again & continue (from stopped state).
    for (const entryId of ['start-again', 'continue'] as const) {
      const f = makeRegistryFixture();
      try {
        await f.controller.start(f.baseStart());
        f.controller.stop();
        expect(f.controller.getSnapshot().phase).toBe('stopped');
        expect(f.controller.getSnapshot().canContinue).toBe(true);

        const expected = describePendingPaidAction({
          entry: entryId,
          allowImageServices: true,
          perImageMicros: perImage,
          selectedCandidateCount: 1,
          view: f.controller.getSnapshot(),
        });
        f.dispatches.length = 0;
        await f.controller.continueAssignment(null);
        expect(f.sumDispatches()).toEqual(expected);
        covered.add(entryId);
      } finally {
        f.controller.dispose();
      }
    }

    // 5. send & canvas-correction (correct() on a ready result dispatches 1 image).
    for (const entryId of ['send', 'canvas-correction'] as const) {
      const f = makeRegistryFixture();
      try {
        await f.controller.start(f.baseStart());
        expect(f.controller.getSnapshot().phase).toBe('ready');
        const expected = describePendingPaidAction({
          entry: entryId,
          allowImageServices: true,
          perImageMicros: perImage,
          selectedCandidateCount: 1,
          view: f.controller.getSnapshot(),
        });
        f.dispatches.length = 0;
        await f.controller.correct('Use the image model to soften the shadows.');
        expect(f.sumDispatches()).toEqual(expected);
        covered.add(entryId);
      } finally {
        f.controller.dispose();
      }
    }

    // 6. followup-chips (followups.send dispatches 1 image).
    {
      const f = makeRegistryFixture();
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
        () => createControllerWithWholePhotoYes(f.worker, fuCanvas, {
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
        await followup.start(f.baseStart());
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
        await session!.send('Use the image model to soften the lighting.');
        expect(f.sumDispatches()).toEqual(expected);
        covered.add('followup-chips');
      } finally {
        followup.dispose();
        f.controller.dispose();
      }
    }

    expect([...covered].sort()).toEqual([
      'answer',
      'canvas-correction',
      'continue',
      'failure-retry',
      'followup-chips',
      'let-it-see',
      'question-answer',
      'retry',
      'send',
      'send-card',
      'start',
      'start-again',
      'whole-photo-confirm',
    ]);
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
        return generalImageTestTurn(req, makeGenerativeLayerProgramReply('Edit photo.', 'First attempt.'));
      }
      if (proposeCalls === 2) {
        throw new GeneralImageModelTurnError('provider-refused', null, null, 'provider-rate-limited');
      }
      // On retry, the planner tries to dispatch another image edit; the controller must refuse because only $0.70 remains.
      return generalImageTestTurn(req, makeGenerativeLayerProgramReply('Retry edit.', 'Retry attempt.'));
    });
    f.worker.imageEdit = vi.fn(async req => {
      imageDispatches += 1;
      const asg = taskAssignments.get(req.taskId) ?? '';
      const entry = assignments.get(asg);
      if (entry) entry.settledMicros += 1_300_000;
      return {
        pixels: editedPixels(20),
        summary: 'First edit.',
        measurements: {},
        chargedMicros: 1_300_000,
        costStatus: 'actual' as const,
        reservedMicros: 1_500_000,
      };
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

    const controller = createControllerWithWholePhotoYes(f.worker, f.canvas, {
      createTaskId: (() => { let n = 0; return () => `retry-id-${++n}`; })(),
      createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
    });
    try {
      await controller.start({
        goal: 'Use the image model to edit the photo.',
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
        goal: 'Use the image model to edit the photo.',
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
        goal: 'Use the image model to remove the red promotional text.',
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
        goal: 'Use the image model to remove the red promotional text.',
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

  it('retries at most once when the automatic retry also fails upstream', async () => {
    const f = makeTaskFixture({ criticVerdict: 'accept' });
    vi.mocked(f.worker.imageEdit).mockRejectedValue(notBilled500());
    try {
      await f.controller.start({
        goal: 'Use the image model to remove the red promotional text.',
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
      expect(f.controller.getSnapshot().journal.some(entry => entry.summary.includes('Retrying once automatically'))).toBe(true);
    } finally {
      f.controller.dispose();
    }
  });

  it('does NOT retry when the remaining allowance no longer covers another call', async () => {
    const f = makeTaskFixture({ criticVerdict: 'accept' });
    vi.mocked(f.worker.imageEdit).mockRejectedValue(estimatedNoImage());
    try {
      // $1.50 allowance minus $0.0336 estimated failure leaves $1.4664 < $1.50 ceiling -> MUST NOT retry!
      await f.controller.start({
        goal: 'Use the image model to remove the red promotional text.',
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
    } finally {
      f.controller.dispose();
    }
  });

  it('keeps a settled no-image failure terminal even when the allowance covers a second hold', async () => {
    // The remaining allowance covers a new hold, but only an explicit action may use it.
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
          goal: 'Use the image model to remove the red promotional text.',
          assets: [sourceAsset, personMask],
          areaEdit: true,
          areaOrigin: 'person',
          binding: { documentId: 'doc-1', revision: 1, generation: 1 },
          sourceKey: 'src-1',
          sharePreviews: true,
          maxImageCostMicros: 3_000_000,
          maxModelCostMicros: 5_000_000,
        });
        expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);
        expect(f.controller.getSnapshot().imageCostMicros).toBe(33_600);
        expect(f.controller.getSnapshot().imageReceipts).toEqual([estimatedNoImage().receipt]);
        expect(f.controller.getSnapshot().journal.some(entry => entry.summary.includes('Retrying once automatically'))).toBe(false);
      } finally {
        f.controller.dispose();
      }
    }

    // 2. Post-image misalignment failure must NEVER auto-retry even with ample allowance.
    {
      const f = makeTaskFixture({ criticVerdict: 'accept' });
      vi.mocked(f.worker.imageEdit).mockRejectedValue(new GeneralImageImageServiceError('invalid', 'sent', undefined, 'misaligned-candidate', {
        chargedMicros: 47_000,
        costStatus: 'actual',
        reservedMicros: 1_500_000,
        usage: { textInputTokens: 100, imageInputTokens: 200, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 1_120 },
      }));
      try {
        await f.controller.start({
          goal: 'Use the image model to remove the red promotional text.',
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

  it('never auto-retries a safety or policy block with the same prompt, records upstreamFailure, and preserves the turn paid-call limit when not billed', async () => {
    const f = makeTaskFixture({ criticVerdict: 'accept' });
    const maskBytes = new Uint8Array(sourceAsset.width * sourceAsset.height * 4);
    for (let i = 0; i < sourceAsset.width; i += 1) maskBytes.set([255, 255, 255, 255], i * 4);
    const maskAsset = { id: 'mask', name: 'Mask', role: 'mask' as const, ...encodeGeneralImagePixels(sourceAsset.width, sourceAsset.height, maskBytes)! };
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
        goal: 'Use the image model to remove the red promotional text.',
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
    } finally {
      f.controller.dispose();
    }
  });

  it('never auto-retries a blockReason IMAGE_SAFETY refusal and still consumes the turn paid-call slot if a policy failure was billed', async () => {
    // 1. Unbilled IMAGE_SAFETY refusal: no automatic retry, turn slot stays available.
    {
      const f = makeTaskFixture({ criticVerdict: 'accept' });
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
          goal: 'Use the image model to remove the red promotional text.',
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
        expect(f.controller.getSnapshot().imageReceipts?.at(-1)?.upstreamFailure).toEqual(upstreamFailure);
      } finally {
        f.controller.dispose();
      }
    }

    // 2. Billed content refusal (non-zero charge, not not-billed-provider-docs): still no auto-retry, AND turn paid-call limit IS counted (fail-closed).
    {
      const f = makeTaskFixture({ criticVerdict: 'accept' });
      vi.mocked(f.worker.imageEdit).mockRejectedValue(new GeneralImageImageServiceError('content', 'sent', undefined, undefined, {
        chargedMicros: 33_600,
        costStatus: 'upper-bound',
        reservedMicros: 1_500_000,
        usageStatus: 'estimated-failed-no-image',
      }));
      try {
        await f.controller.start({
          goal: 'Use the image model to remove the red promotional text.',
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
          goal: 'Use the image model to remove the red promotional text.',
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

it.each([false, true])('keeps paid disclosure in the task receipt after ledger sync (failure=%s)', async failure => {
  const f = makeTaskFixture({ criticVerdict: 'accept' });
  const assignmentId = 'disclosure-assignment', taskId = 'disclosure-task';
  const maxCostMicros = 250_000, chargedMicros = failure ? 0 : 47_000;
  const disclosure = { scope: 'crop' as const, cropRect: { x: 3, y: 7, width: 72, height: 90 }, referenceCount: 0, outboundBytes: 21_345 };
  const receipt = { chargedMicros, costStatus: 'reported' as const, reservedMicros: maxCostMicros, disclosure };
  const imageEdit = vi.fn<GeneralImageWorkerPort['imageEdit']>(async () => {
    if (failure) throw new GeneralImageImageServiceError('invalid', 'sent', undefined, undefined, receipt);
    return { pixels: editedPixels(15), measurements: {}, summary: 'Edited.', ...receipt };
  });
  let view = { ...f.controller.getSnapshot(), assignmentId, taskId };
  const spend = createGeneralImageSpendLedger({ ...f.worker, imageEdit }, {
    view: () => view,
    set: partial => { view = { ...view, ...partial, assignmentId, taskId }; },
    disposed: () => false,
    hasSharedAllowance: () => false,
    now: Date.now,
    journal: vi.fn(),
  });
  try {
    spend.startAssignment(maxCostMicros, false, 1);
    const dispatched = spend.dispatchImageEdit({
      version: GENERAL_IMAGE_PROTOCOL, taskId, intentEpoch: 0, prompt: 'Remove the mark.',
      source: sourceAsset, mask: personMask, maxCostMicros, cropOnly: true, quality: 'low',
    }, {
      signal: new AbortController().signal, live: () => true, begin: vi.fn(), end: vi.fn(), onDelivered: result => result.pixels,
    });
    if (failure) await expect(dispatched).rejects.toMatchObject({ sourceKind: 'source:generative' });
    else await expect(dispatched).resolves.toEqual(editedPixels(15));
    expect(imageEdit).toHaveBeenCalledOnce();
    expect(view.imageReceipts).toEqual([receipt]);
    spend.applyWorkerLedger({
      assignmentId, allowanceMicros: maxCostMicros, settledMicros: chargedMicros, heldMicros: 0,
      unconfirmedMicros: 0, remainingMicros: maxCostMicros - chargedMicros, unmatched: [],
      calls: [{ reservationId: 'disclosed', assignmentId, taskId, status: 'settled', heldAt: 100, estimated: false, ...receipt }],
    });
    expect(view.imageReceipts).toEqual([receipt]);
  } finally {
    spend.dispose();
    f.controller.dispose();
  }
});

describe('single bounded verified-empty retry through the real controller', () => {
  const receipt = {
    chargedMicros: 15_077, costStatus: 'actual' as const, reservedMicros: 150_000,
    usage: { textInputTokens: 126, imageInputTokens: 2240, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 0 },
  };
  it.each([
    ['empty then success', 3_000_000, false, false, false, 2],
    ['two empties', 3_000_000, true, false, false, 2],
    ['full-frame cap', 1_500_000, false, false, false, 1],
    ['safety', 3_000_000, false, true, false, 1],
    ['worker allowance short', 3_000_000, false, false, true, 1],
  ] as const)('%s', async (_name, cap, twice, safety, lower, expectedCalls) => {
    const f = makeTaskFixture({ criticVerdict: 'accept' });
    let settled = 0;
    let calls = 0;
    let assignmentId = '';
    let ledgerReadsAfterFirst = 0;
    const ledgerCalls: GeneralImageSpendCallEntry[] = [];
    const snapshot = () => ({ assignmentId, allowanceMicros: cap, settledMicros: settled, heldMicros: 0,
      unconfirmedMicros: 0, remainingMicros: lower && calls > 0 ? 100_000 : cap - settled, calls: ledgerCalls });
    f.worker.spendLedger = vi.fn<NonNullable<GeneralImageWorkerPort['spendLedger']>>(async id => {
      if (calls === 1) ledgerReadsAfterFirst++;
      return { version: GENERAL_IMAGE_PROTOCOL, assignment: assignmentId && id === assignmentId ? snapshot() : null, unconfirmed: [] };
    });
    f.worker.setSpendAllowance = vi.fn<NonNullable<GeneralImageWorkerPort['setSpendAllowance']>>(async (id) => {
      assignmentId = id;
      return { version: GENERAL_IMAGE_PROTOCOL, assignment: snapshot(), unconfirmed: [] };
    });
    vi.mocked(f.worker.imageEdit).mockImplementation(async request => {
      calls++;
      expect(request.maxCostMicros).toBe(1_500_000);
      if (calls === 2) expect(ledgerReadsAfterFirst).toBeGreaterThan(0);
      const chargedMicros = calls === 1 || twice ? 15_077 : 47_000;
      ledgerCalls.push({ reservationId: `call-${calls}`, assignmentId, taskId: request.taskId, heldAt: 0, settledAt: 1,
        status: 'settled', reservedMicros: request.maxCostMicros, chargedMicros, costStatus: 'actual',
        ...(calls === 1 || twice ? { usage: receipt.usage } : {}) });
      if (calls === 1 || twice) {
        settled += receipt.chargedMicros;
        throw new GeneralImageImageServiceError('invalid', 'sent', { revision: 'general-image-response-diagnostic-v1',
          reason: 'response-envelope', finishReason: safety ? 'IMAGE_SAFETY' : 'INCOMPLETE' }, undefined,
        { ...receipt, reservedMicros: request.maxCostMicros });
      }
      settled += 47_000;
      return { pixels: editedPixels(25), summary: 'Recovered draft', measurements: {}, chargedMicros: 47_000,
        costStatus: 'actual', reservedMicros: request.maxCostMicros };
    });
    try {
      await f.controller.start({ goal: 'Use the image model to remove the red promotional text.', assets: [sourceAsset, personMask],
        areaEdit: true, areaOrigin: 'person', binding: { documentId: 'doc-1', revision: 1, generation: 1 },
        sourceKey: 'src-1', sharePreviews: true, maxImageCostMicros: cap, maxModelCostMicros: 5_000_000 });
      const view = f.controller.getSnapshot();
      expect(calls, JSON.stringify(view.journal.map(e => e.summary))).toBe(expectedCalls);
      expect(view.imageCostMicros).toBe(expectedCalls === 1 ? 15_077 : twice ? 30_154 : 62_077);
      expect(view.imageReceipts).toHaveLength(expectedCalls);
      expect(view.pendingPaidTurn?.remainingImages).toBe(0);
      expect(view.journal.filter(e => e.summary === 'Retrying once after an empty provider reply.')).toHaveLength(expectedCalls - 1);
      expect(f.canvas.publish).not.toHaveBeenCalled();
      if (expectedCalls === 2 && !twice) expect(view.phase).toBe('ready');
    } finally { f.controller.dispose(); }
  });
});

it.each([
  ['empty then success', 500_000, false, false, 'ready', 2],
  ['two empties', 500_000, true, false, 'ready', 2],
  ['allowance short', 160_000, false, false, 'ready', 1],
  ['safety', 500_000, false, true, 'ready', 1],
  ['worker short', 500_000, false, false, 'short', 1],
  ['worker blocked', 500_000, false, false, 'blocked', 1],
  ['worker unreachable', 500_000, false, false, 'unreachable', 1],
  ['shared remaining short', 500_000, false, false, 'shared-short', 1],
  ['shared image bucket short', 500_000, false, false, 'shared-image-short', 1],
  ['task cap short', 160_000, false, false, 'shared-task-cap', 1],
] as const)('real person-mask crop retry: %s', async (_name, cap, twice, safety, ledgerMode, expectedCalls) => {
  const observedFloor = vi.spyOn(removalFloor, 'evaluateRemovalFloorTrigger');
  const size = { width: 180, height: 180 };
  const rgba = new Uint8Array(180 * 180 * 4);
  const mask = new Uint8Array(rgba.length);
  const alpha = new Uint8Array(180 * 180);
  for (let y = 0; y < 180; y++) for (let x = 0; x < 180; x++) {
    const i = y * 180 + x; const inside = x >= 62 && x < 118 && y >= 66 && y < 108;
    const tone = y % 10 < 4 ? 48 : 196;
    rgba.set(inside ? [170, 38, 22, 255] : [tone, tone, tone, 255], i * 4);
    if (inside) { alpha[i] = 255; mask.fill(255, i * 4, i * 4 + 4); }
  }
  const source = { id: 'source', name: 'Panel', role: 'source' as const, ...encodeGeneralImagePixels(180, 180, rgba)! };
  const marked = { id: 'mask', name: 'Marked panel', role: 'mask' as const, ...encodeGeneralImagePixels(180, 180, mask)! };
  const sceneModel = buildTier0SceneModel({ pixels: source, nativeSize: size, documentRevision: 'retry', tools: { segmentText: async () => [] } })!;
  const box = { x: 62, y: 66, width: 56, height: 42 };
  sceneModel.registerPart({ name: 'mark', kind: 'mark', label: 'Mark', tier: 1, confidence: 0.95,
    scoreKind: 'predicted-iou', provenance: 'tier1-mark-stroke', coverage: 56 * 42 / alpha.length,
    bounds: buildScenePartBounds(box, size, size), surface: analyzePartSurface({ ...size, data: rgba }, alpha, box),
    markCore: alpha, mask: createScenePartMaskHandle({ working: size, native: size, workingAlpha: alpha }) });
  let settled = 0;
  let assignmentId = ledgerMode.startsWith('shared') ? 'shared-retry' : '';
  let ledgerReadsAfterFirst = 0;
  const ledgerCalls: GeneralImageSpendCallEntry[] = [];
  const imageEdit = vi.fn<GeneralImageWorkerPort['imageEdit']>(async request => {
    expect(request).toMatchObject({ cropOnly: true, maxCostMicros: 150_000 });
    if (imageEdit.mock.calls.length === 2) expect(ledgerReadsAfterFirst).toBeGreaterThan(0);
    ledgerCalls.push({ reservationId: `call-${imageEdit.mock.calls.length}`, assignmentId, taskId: request.taskId, heldAt: 0, settledAt: 1,
      status: 'settled', reservedMicros: request.maxCostMicros, chargedMicros: imageEdit.mock.calls.length === 1 || twice ? 15_077 : 47_000, costStatus: 'actual' });
    if (imageEdit.mock.calls.length === 1 || twice) {
      settled += 15_077;
      throw new GeneralImageImageServiceError('invalid', 'sent', {
      revision: 'general-image-response-diagnostic-v1', reason: 'response-envelope', finishReason: safety ? 'IMAGE_SAFETY' : 'INCOMPLETE',
    }, undefined, { chargedMicros: 15_077, costStatus: 'actual', reservedMicros: 150_000,
      usage: { textInputTokens: 126, imageInputTokens: 2240, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 0 } });
    }
    settled += 47_000;
    const pixels = decodeGeneralImagePixels(request.source)!.slice();
    for (let i = 0; i < alpha.length; i++) if (alpha[i]) pixels.set([130, 130, 130, 255], i * 4);
    return { pixels: encodeGeneralImagePixels(180, 180, pixels)!, summary: 'Clean panel', measurements: {},
      chargedMicros: 47_000, costStatus: 'actual', reservedMicros: 150_000 };
  });
  const worker: GeneralImageWorkerPort = {
    status: async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'offline', runtime: 'ready', provider: 'openai',
      model: 'planner', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: { ...geminiService, executionRevision: 'gemini-image-jpeg-full-frame-auto-v4' },
      layerSources: ['remove-mark'], layerProgram: true }),
    propose: async request => generalImageTestTurn(request, request.layerProgram?.mode === 'plan' ? {
      kind: 'layer-program-plan', intent: [{ id: 'edit', layerId: 'mark', say: 'Remove the mark' }], queries: [],
      pre: [{ id: 'mark', kind: 'patch', where: { part: 'mark' }, detail: 'none',
        source: { op: 'remove-mark', params: { left: 3444, top: 3667, right: 6556, bottom: 6000 } } }],
      reframe: null, post: [], summary: 'Remove the mark',
    } : { kind: 'layer-program-review', findings: [], summary: 'Reviewed' }),
    imageEdit, experiment: vi.fn(), cancel: vi.fn(),
    runLayerSource: vi.fn<NonNullable<GeneralImageWorkerPort['runLayerSource']>>(async request => {
      if (request.kind !== 'remove-mark') throw new Error('Expected removal');
      const bytes = decodeGeneralImagePixels(request.crop)!;
      const permitted = Buffer.from(request.alpha8Base64, 'base64');
      for (let i = 0; i < permitted.length; i++) if (permitted[i]) bytes.set([130, 130, 130, 255], i * 4);
      return { kind: 'pixels', pixels: encodeGeneralImagePixels(request.crop.width, request.crop.height, bytes)!, summary: 'Local draft', measurements: {} };
    }),
  };
  const ledgerSnapshot = () => ({ assignmentId, allowanceMicros: cap, settledMicros: settled,
    heldMicros: 0, unconfirmedMicros: 0, calls: ledgerCalls, remainingMicros: settled && (ledgerMode === 'short' || ledgerMode === 'shared-short') ? 100_000
      : ledgerMode === 'shared-task-cap' ? 500_000 - settled : cap - settled,
    remainingImageMicros: settled && ledgerMode === 'shared-image-short' ? 100_000
      : ledgerMode === 'shared-task-cap' ? 500_000 - settled : cap - settled,
    ...(settled && ledgerMode === 'blocked' ? { blocked: true as const } : {}) });
  worker.spendLedger = vi.fn<NonNullable<GeneralImageWorkerPort['spendLedger']>>(async id => {
    if (imageEdit.mock.calls.length === 1) ledgerReadsAfterFirst++;
    if (settled && ledgerMode === 'unreachable') throw new Error('Offline ledger');
    return { version: GENERAL_IMAGE_PROTOCOL, assignment: assignmentId && id === assignmentId ? ledgerSnapshot() : null, unconfirmed: [] };
  });
  worker.setSpendAllowance = vi.fn<NonNullable<GeneralImageWorkerPort['setSpendAllowance']>>(async id => {
    assignmentId = id;
    return { version: GENERAL_IMAGE_PROTOCOL, assignment: ledgerSnapshot(), unconfirmed: [] };
  });
  const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, {
    layerProgramHooks: { buildSceneAndAtlas: () => ({
      atlas: sceneModel.toPartAtlas(), sceneModel,
      scene: { working: size, native: size, backdrop: 'plain', subject: null, tilt: null, corners: [],
        logoReference: false, upscale: false, generativeEditAvailable: true, markRemoval: true,
        parts: [{ id: 'mark', pick: 1, label: 'Mark', kind: 'mark', reliable: true,
          box: { left: 3444, top: 3667, right: 6556, bottom: 6000 } }] },
    }), resolveMatte: (where, protect, atlas, grid, context) =>
      resolveMatte(where, protect, atlas, grid, { ...context, confirmedQuery: true }) },
  });
  try {
    await controller.start({ goal: 'Remove the mark', assets: [source, marked], areaOrigin: 'person', areaEdit: true,
      binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: 'source', sharePreviews: true,
      ...(ledgerMode.startsWith('shared') ? { assignmentId: 'shared-retry', assignmentAllowanceMicros: cap,
        assignmentModelAllowanceMicros: 5_000_000, assignmentTotalAllowanceMicros: 5_500_000 } : {}),
      requireInitialPlan: true, maxImageCostMicros: cap, maxModelCostMicros: 5_000_000 });
    const view = controller.getSnapshot();
    expect(imageEdit.mock.calls.length, JSON.stringify({ summary: view.summary, journal: view.journal, error: view.error, attempts: view.layerProgram?.attempts, notice: view.notice, floors: observedFloor.mock.results })).toBe(expectedCalls);
    expect(view.imageCostMicros).toBe(expectedCalls === 1 ? 15_077 : twice ? 30_154 : 62_077);
    expect(view.imageReceipts).toHaveLength(expectedCalls);
    expect(view.pendingPaidTurn?.remainingImages).toBe(0);
    expect(observedFloor).toHaveBeenCalled();
    console.info(`Empty-reply ${_name}: floor=${observedFloor.mock.calls.length} dispatches=${imageEdit.mock.calls.length} ledgerReadsAfterFirst=${ledgerReadsAfterFirst}`);
    expect(view.journal.filter(e => e.summary === 'Retrying once after an empty provider reply.')).toHaveLength(expectedCalls - 1);
  } finally { controller.dispose(); observedFloor.mockRestore(); }
});

describe('a turn the worker did not admit', () => {
  async function refuse(error: GeneralImageModelTurnError) {
    const view = { modelCalls: 0, modelCostMicros: 0, intentRevision: 1, assignmentId: 'a', taskId: 't', tasks: [] as unknown[], modelReceipts: [] as unknown[] };
    const signal = new AbortController().signal;
    const turns = createGeneralImageModelTurns(24, {
      view: () => view as never, set: next => { Object.assign(view, next); },
      status: () => ({ ...candidateFixtureStatus, modelRouting: GENERAL_IMAGE_TEST_POLICY }) as never,
      input: () => ({ maxModelCostMicros: 1_000_000 }) as never,
      disposed: () => false, live: () => true, signal: () => signal,
      beginRequest: () => 0, endRequest: () => {}, applyWorkerLedger: () => {}, fail: () => {},
      propose: async () => { throw error; },
    });
    turns.startAssignment(1_000_000, false);
    await expect(turns.propose(1, { version: GENERAL_IMAGE_PROTOCOL, taskId: 't', intentEpoch: 1, routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId,
      role: 'planner', routing: { route: 'routine', reason: 'routine' }, previews: [] } as unknown as GeneralImageModelRequest)).rejects.toMatchObject({ reason: 'provider-unavailable' });
    return { calls: view.modelCalls, held: turns.reserved };
  }
  const unavailable = (problem?: ConstructorParameters<typeof GeneralImageModelTurnError>[5]) => new GeneralImageModelTurnError('model-provider-unavailable', null, null, null, undefined, problem);

  it.each(['sandbox-recovering', 'sandbox-down'] as const)('releases the hold when a %s pause refused it before any model call', async kind => {
    expect(await refuse(unavailable({ kind, checked: true }))).toEqual({ calls: 0, held: 0 });
  });

  it.each([
    ['no reason given', unavailable()],
    ['a planner problem', unavailable({ kind: 'cli-missing', checked: true })],
    ['a refusal by the model', new GeneralImageModelTurnError('provider-refused', null, null, null, undefined, { kind: 'sandbox-down', checked: true })],
  ])('keeps the hold when it is not certain that nothing was sent: %s', async (_name, error) => {
    const { calls, held } = await refuse(error);
    expect(calls).toBe(1);
    expect(held).toBeGreaterThan(0);
  });
});
