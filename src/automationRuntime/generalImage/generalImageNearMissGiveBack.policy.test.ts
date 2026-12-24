import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GeneralImageImageServiceError } from '@/lib/automation/generalImage/errors';
import { describePendingPaidAction } from '@/lib/automation/generalImage/paidActionDisclosure';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageCanvasPort,
  type GeneralImageModelRequest,
  type GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import type { PaidRemovalZone } from '@/lib/automation/generalImage/paidMarkFootprint';
import {
  chooseNearMissResult,
  isNearMissSecondPaidSource,
  measureNearMissResidualDeparture,
} from '@/lib/automation/generalImage/sources/nearMissRefinement';
import { LIVE_TASK_NEAR_MISS, liveTaskOptions, liveTaskPaidShownBeforeStart } from '@/../scripts/generalImageWorker/liveTask';
import { createGeneralImageSpendLedger } from './generalImageSpendLedger';
import { withSimulatedWholePhotoHoldYes } from '@/test/generalImageWholePhotoHoldTestHelper';
import { createGeneralImageTaskController } from './generalImageTaskController';
import { initialGeneralImageTaskView } from './generalImageTaskView';

const WHOLE = 1_500_000;
const REGIONAL = 200_000;
const sourceAsset: GeneralImageAsset = {
  id: 'source',
  name: 'photo.webp',
  role: 'source',
  ...encodeGeneralImagePixels(4, 2, new Uint8Array(32).fill(120))!,
};
const maskBytes = new Uint8Array(32);
for (let i = 0; i < 4; i += 1) maskBytes.set([255, 255, 255, 255], i * 4);
const maskAsset: GeneralImageAsset = {
  id: 'mask',
  name: 'Mask',
  role: 'mask',
  ...encodeGeneralImagePixels(4, 2, maskBytes)!,
};

const emptyUsage = {
  textInputTokens: 126,
  imageInputTokens: 2240,
  cachedTextInputTokens: 0,
  cachedImageInputTokens: 0,
  imageOutputTokens: 0,
};

function makeWholePhotoController(nearMissSecondPaid?: 'auto' | 'off', graphic = false) {
  const calls: number[] = [];
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => ({
      version: GENERAL_IMAGE_PROTOCOL,
      workerId: 'worker-attack',
      runtime: 'ready' as const,
      provider: 'openai',
      model: 'planner',
      providerReady: true,
      modelRouting: GENERAL_IMAGE_TEST_POLICY,
      imageService: {
        provider: 'gemini',
        model: 'gemini-nano-banana-3',
        maxCostMicrosPerCall: WHOLE,
        executionRevision: 'gemini-image-jpeg-v4',
      } as const,
      generativeReview: {
        version: 'general-image-generative-review-v1' as const,
        executionRevision: 'direct-expert-generative-review-v1' as const,
        ready: true,
      },
    })),
    propose: vi.fn(async (request: GeneralImageModelRequest) =>
      request.layerProgram?.mode === 'review'
        ? generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Clean.' })
        : generalImageTestTurn(request, {
            kind: 'layer-program-plan',
            queries: [],
            reframe: null,
            post: [],
            summary: 'Whole-photo generative edit',
            intent: [{ id: 'int-1', say: 'Edit backdrop', layerId: 'l-1' }],
            pre: [{
              id: 'l-1',
              kind: 'patch',
              where: { part: 'whole-photo' },
              source: { generative: { prompt: 'Clean studio backdrop', refs: [] } },
              detail: 'none',
            }],
          })),
    experiment: vi.fn(),
    imageEdit: vi.fn(async request => {
      calls.push(request.maxCostMicros);
      if (calls.length === 1) {
        throw new GeneralImageImageServiceError(
          'invalid',
          'sent',
          { revision: 'general-image-response-diagnostic-v1', reason: 'response-envelope', finishReason: 'INCOMPLETE' },
          undefined,
          { chargedMicros: 250_000, costStatus: 'actual', reservedMicros: request.maxCostMicros, usage: emptyUsage },
        );
      }
      return {
        pixels: encodeGeneralImagePixels(4, 2, new Uint8Array(32).fill(180))!,
        summary: 'Recovered draft',
        measurements: {},
        chargedMicros: 1_500_000,
        costStatus: 'actual' as const,
        reservedMicros: request.maxCostMicros,
      };
    }),
    cancel: vi.fn(async () => undefined),
  };
  const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
  // The marked area's whole-photo call always asks first; the person says yes here.
  const controller = withSimulatedWholePhotoHoldYes(createGeneralImageTaskController(worker, canvas, {
    createTaskId: () => 'live-task',
    createPreview: async (pixels, assetId, role) => ({
      assetId,
      role,
      width: pixels.width,
      height: pixels.height,
      dataUrl: 'data:image/png;base64,AA==',
    }),
    ...(nearMissSecondPaid ? { nearMissSecondPaid } : {}),
    ...(graphic ? {} : { paidGraphicPrint: false }),
  }));
  return { controller, worker, calls };
}

describe('near-miss give-back stays inside what was disclosed (review round 2, agy-carbon)', () => {
  it('NOTHING-LEAVES & PAID-DEFAULT-OFF: CLI default allowance is 0, UI default controller declares no extra slots, and planner JSON cannot forge WeakSet near-miss mark', () => {
    const cliOpts = liveTaskOptions(['--allow-live', '--image', '/tmp/a.png', '--goal', 'Clean.', '--out', '/tmp/out']);
    expect(cliOpts.maxImageCostMicros).toBe(0);
    expect(liveTaskPaidShownBeforeStart(cliOpts, { imageCost: WHOLE }, { assets: [sourceAsset] }, null)).toBeNull();

    const forged = JSON.parse('{"generative":{"kind":"remove","prompt":"x","refs":[],"nearMiss":true}}') as object;
    expect(isNearMissSecondPaidSource(forged)).toBe(false);

    const { controller } = makeWholePhotoController(undefined);
    expect(controller.getSnapshot().paidStartExtraSlots).toBeUndefined();
    controller.dispose();
  });

  it('ROUND-1 MEDIUM WITNESS CHECK: flat fill scores strictly worse than ground truth on both symmetric (50/50) and asymmetric (40/60) coarse stripes', () => {
    const W = 80, H = 80;
    const make = (fill: (x: number, y: number) => number): Raster => {
      const data = new Uint8Array(W * H * 4);
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const v = fill(x, y);
          data.set([v, v, v, 255], (y * W + x) * 4);
        }
      }
      return { width: W, height: H, data } as Raster;
    };
    // Asymmetric 10px-period stripes: 4px dark (40) + 6px light (200) -> median is 200, 3x3 hpRing MAD is 0.
    const asymStripe = (x: number) => (x % 10 < 4 ? 40 : 200);
    const roi = { x: 30, y: 30, width: 20, height: 20 };
    const zone = { roi, zone: new Uint8Array(400).fill(1) } as unknown as PaidRemovalZone;
    const inRoi = (x: number, y: number) => x >= 30 && x < 50 && y >= 30 && y < 50;
    const truth = make(x => asymStripe(x));
    const flatMedian = make((x, y) => (inRoi(x, y) ? 200 : asymStripe(x)));
    const flatMean = make((x, y) => (inRoi(x, y) ? 136 : asymStripe(x)));
    const base = make((x, y) => (x >= 35 && x < 45 && y >= 35 && y < 45 ? 255 : asymStripe(x)));
    const before = make((x, y) => (inRoi(x, y) ? 10 : asymStripe(x)));
    const matte = { roi, alpha: new Uint8Array(400).fill(255), band: new Uint8Array(400), reliable: true } as never;

    expect(measureNearMissResidualDeparture(flatMedian, zone)).toBeGreaterThan(measureNearMissResidualDeparture(truth, zone));
    expect(measureNearMissResidualDeparture(flatMean, zone)).toBeGreaterThan(measureNearMissResidualDeparture(truth, zone));
    expect(chooseNearMissResult({ before, base, refined: flatMedian, matte, residual: zone }).keep).toBe('base');
  });

  it("ATTACK 1 (SPEND-CAP & CONSENT-FIRST, ledger): releaseTurnPaidCallSlot swaps the $0.20 near-miss slot for an unbounded $1.50 first-call slot, reserving $3.00 and settling $1.75 on a turn shown as 'Up to 2 tries · never more than $1.70'", async () => {
    let view = { ...initialGeneralImageTaskView(), assignmentId: 'a', taskId: 't' };
    let call = 0;
    const imageEdit = vi.fn(async (request: { maxCostMicros: number }) => {
      call += 1;
      if (call === 1) {
        throw new GeneralImageImageServiceError(
          'invalid',
          'sent',
          { revision: 'general-image-response-diagnostic-v1', reason: 'response-envelope', finishReason: 'INCOMPLETE' },
          undefined,
          { chargedMicros: 250_000, costStatus: 'actual', reservedMicros: request.maxCostMicros, usage: emptyUsage },
        );
      }
      return {
        pixels: encodeGeneralImagePixels(4, 2, new Uint8Array(32).fill(130))!,
        summary: 'Edited.',
        measurements: {},
        chargedMicros: 1_500_000,
        costStatus: 'actual' as const,
        reservedMicros: request.maxCostMicros,
      };
    });
    const spend = createGeneralImageSpendLedger({ imageEdit } as unknown as GeneralImageWorkerPort, {
      view: () => view,
      set: partial => { view = { ...view, ...partial, assignmentId: 'a', taskId: 't' }; },
      disposed: () => false,
      hasSharedAllowance: () => false,
      now: Date.now,
      journal: vi.fn(),
    });
    const dispatchWhole = () =>
      spend.dispatchImageEdit(
        {
          version: GENERAL_IMAGE_PROTOCOL,
          taskId: 't',
          intentEpoch: 0,
          prompt: 'Clean backdrop.',
          source: sourceAsset,
          maxCostMicros: WHOLE,
        } as never,
        { signal: new AbortController().signal, live: () => true, begin: vi.fn(), end: vi.fn(), onDelivered: result => result.pixels },
      );
    try {
      // Control: main's ordinary 2-try turn (['regional'], also shownHold = 1_700_000) refuses the second $1.50 call.
      spend.startAssignment(2_000_000, false, ['regional']);
      spend.planTurn(WHOLE, 2_000_000);
      await dispatchWhole().catch(() => undefined);
      expect(spend.releaseTurnPaidCallSlot()).toBe(false);
      await dispatchWhole().catch(() => undefined);
      expect(imageEdit.mock.calls.map(([req]) => req.maxCostMicros)).toEqual([WHOLE]);
      expect(spend.state.assignmentSettled).toBe(250_000);

      // Reset for ['near-miss'], which discloses the exact same 2-try / 1_700_000 line.
      imageEdit.mockClear();
      call = 0;
      spend.startAssignment(2_000_000, false, ['near-miss']);
      spend.planTurn(WHOLE, 2_000_000);
      const shown = spend.pendingPaidTurn();
      const shownHold = WHOLE + (shown.remainingExtraHolds ?? []).reduce((a, b) => a + b, 0);
      expect(shown).toEqual({ remainingImages: 2, pausedProposalImages: null, remainingExtraHolds: [REGIONAL] });
      expect(shownHold).toBe(1_700_000); // $1.50 first call + $0.20 regional near-miss slot = $1.70

      await dispatchWhole().catch(() => undefined); // Call 1: reserves $1.50, settles $0.25 verified-empty
      spend.releaseTurnPaidCallSlot();
      await dispatchWhole().catch(() => undefined); // Call 2: tries to reserve another $1.50 whole-photo call

      const reservedTotal = imageEdit.mock.calls.reduce((sum, [req]) => sum + req.maxCostMicros, 0);
      expect(imageEdit.mock.calls.length).toBeLessThanOrEqual(shown.remainingImages);
      expect(reservedTotal).toBeLessThanOrEqual(shownHold);
      expect(spend.state.assignmentSettled).toBeLessThanOrEqual(shownHold);
    } finally {
      spend.dispose();
    }
  });

  it("ATTACK 2 (SPEND-CAP & CONSENT-FIRST, end-to-end liveTask + TaskController): 'auto' Start turn shown as {tries: 2, heldMicros: 1_700_000} reserves 3_000_000 and settles 1_750_000 on a whole-photo empty-reply retry", async () => {
    const { controller, calls } = makeWholePhotoController(LIVE_TASK_NEAR_MISS);
    try {
      const startInput = {
        goal: 'Use the image model to generate realistic contents behind the glass.',
        assets: [sourceAsset, maskAsset],
        binding: { documentId: 'live-task', revision: 1, generation: 1 },
        sourceKey: null,
        sharePreviews: true,
        maxImageCostMicros: 2_000_000,
        maxModelCostMicros: 5_000_000,
      };
      const shownBeforeStart = liveTaskPaidShownBeforeStart(
        { maxImageCostMicros: 2_000_000, paidGraphicPrint: true, markedArea: false },
        { imageCost: WHOLE },
        startInput,
        controller.getSnapshot(),
      )!;
      const panelShown = describePendingPaidAction({
        entry: 'start',
        allowImageServices: true,
        perImageMicros: WHOLE,
        maxCallHoldMicros: WHOLE,
        view: controller.getSnapshot(),
        remainingAllowanceMicros: 2_000_000,
      });
      expect(shownBeforeStart).toEqual({ images: 1, heldMicros: 1_700_000, tries: 2 });
      expect(panelShown).toEqual({ images: 1, heldMicros: 1_700_000, tries: 2 });

      await controller.start(startInput);
      const endView = controller.getSnapshot();
      const reservedTotal = calls.reduce((a, b) => a + b, 0);

      expect(calls.length).toBeGreaterThan(0);
      expect(calls.length).toBeLessThanOrEqual(shownBeforeStart.tries!);
      expect(reservedTotal).toBeLessThanOrEqual(shownBeforeStart.heldMicros);
      expect(endView.imageCostMicros).toBeLessThanOrEqual(shownBeforeStart.heldMicros);
    } finally {
      controller.dispose();
    }
  });

  it("ATTACK 3 (CONSENT-FIRST & SPEND-CAP, short allowance on 'auto' Start turn): liveTaskPaidShownBeforeStart records {tries: 1, heldMicros: 1_500_000}, yet controller dispatches 2 calls reserving 3_000_000", async () => {
    const { controller, worker, calls } = makeWholePhotoController(LIVE_TASK_NEAR_MISS);
    // Lower Call 1's empty-reply charge to 15_077 so 1_600_000 - 15_077 >= 1_500_000 covers a second $1.50 hold.
    vi.mocked(worker.imageEdit).mockImplementation(async request => {
      calls.push(request.maxCostMicros);
      if (calls.length === 1) {
        throw new GeneralImageImageServiceError(
          'invalid',
          'sent',
          { revision: 'general-image-response-diagnostic-v1', reason: 'response-envelope', finishReason: 'INCOMPLETE' },
          undefined,
          { chargedMicros: 15_077, costStatus: 'actual', reservedMicros: request.maxCostMicros, usage: emptyUsage },
        );
      }
      return {
        pixels: encodeGeneralImagePixels(4, 2, new Uint8Array(32).fill(180))!,
        summary: 'Recovered draft',
        measurements: {},
        chargedMicros: 1_500_000,
        costStatus: 'actual' as const,
        reservedMicros: request.maxCostMicros,
      };
    });
    try {
      const startInput = {
        goal: 'Use the image model to generate realistic contents behind the glass.',
        assets: [sourceAsset, maskAsset],
        binding: { documentId: 'live-task', revision: 1, generation: 1 },
        sourceKey: null,
        sharePreviews: true,
        maxImageCostMicros: 1_600_000,
        maxModelCostMicros: 5_000_000,
      };
      const shownBeforeStart = liveTaskPaidShownBeforeStart(
        { maxImageCostMicros: 1_600_000, paidGraphicPrint: true, markedArea: false },
        { imageCost: WHOLE },
        startInput,
        controller.getSnapshot(),
      )!;
      // 1_500_000 + 200_000 > 1_600_000, so the near-miss slot is dropped and the line explicitly promises 1 try / $1.50!
      expect(shownBeforeStart).toEqual({ images: 1, heldMicros: 1_500_000, tries: 1 });

      await controller.start(startInput);
      const endView = controller.getSnapshot();
      const reservedTotal = calls.reduce((a, b) => a + b, 0);

      expect(calls.length).toBeGreaterThan(0);
      expect(calls.length).toBeLessThanOrEqual(shownBeforeStart.tries!);
      expect(reservedTotal).toBeLessThanOrEqual(shownBeforeStart.heldMicros);
      expect(endView.imageCostMicros).toBeLessThanOrEqual(shownBeforeStart.heldMicros);
    } finally {
      controller.dispose();
    }
  });
});

/** Class sweep (round 3): every other way a give-back could free, swap or re-plan a slot past what was shown. */
describe('empty-reply give-back: class sweep', () => {
  function ledger() {
    let view = { ...initialGeneralImageTaskView(), assignmentId: 'a', taskId: 't' };
    const imageEdit = vi.fn(async (request: { maxCostMicros: number }) => {
      throw new GeneralImageImageServiceError(
        'invalid',
        'sent',
        { revision: 'general-image-response-diagnostic-v1', reason: 'response-envelope', finishReason: 'INCOMPLETE' },
        undefined,
        { chargedMicros: 15_000, costStatus: 'actual', reservedMicros: request.maxCostMicros, usage: emptyUsage },
      );
    });
    const spend = createGeneralImageSpendLedger({ imageEdit } as unknown as GeneralImageWorkerPort, {
      view: () => view,
      set: partial => { view = { ...view, ...partial, assignmentId: 'a', taskId: 't' }; },
      disposed: () => false,
      hasSharedAllowance: () => false,
      now: Date.now,
      journal: vi.fn(),
    });
    const dispatch = (maxCostMicros: number, nearMiss = false) => spend.dispatchImageEdit(
      { version: GENERAL_IMAGE_PROTOCOL, taskId: 't', intentEpoch: 0, prompt: 'Edit.', source: sourceAsset, maxCostMicros } as never,
      { signal: new AbortController().signal, live: () => true, begin: vi.fn(), end: vi.fn(), onDelivered: result => result.pixels, ...(nearMiss ? { nearMiss: true } : {}) },
    ).catch((error: unknown) => error);
    return { spend, imageEdit, dispatch };
  }

  it('a turn worded in tries whose declared extra was dropped by the allowance ("1 try") gives nothing back', async () => {
    for (const declared of [['regional'], ['near-miss'], ['regional', 'near-miss']] as const) {
      const { spend, imageEdit, dispatch } = ledger();
      spend.startAssignment(1_600_000, false, declared);
      spend.planTurn(WHOLE, 1_600_000);
      expect(spend.pendingPaidTurn().remainingImages).toBe(1);
      await dispatch(WHOLE);
      expect(spend.releaseTurnPaidCallSlot()).toBe(false);
      await dispatch(WHOLE);
      expect(imageEdit).toHaveBeenCalledTimes(1);
      spend.dispose();
    }
  });

  it('a near-miss give-back is not undone by a later plan of the same turn, nor raised by a later hold agreement', async () => {
    const { spend, imageEdit, dispatch } = ledger();
    spend.startAssignment(10_000_000, false, ['near-miss']);
    spend.planTurn(REGIONAL, 10_000_000);
    await dispatch(REGIONAL);
    expect(spend.releaseTurnPaidCallSlot()).toBe(true);
    // The calls are back at 0, so a re-plan runs: it must not bring the near-miss slot (a third call) back.
    spend.planTurn(REGIONAL, 10_000_000);
    expect(spend.pendingPaidTurn()).toEqual({ remainingImages: 1, pausedProposalImages: null });
    // A later control agreeing the service hold must not lift the retry above the near-miss hold.
    spend.agreeFirstCallHold(WHOLE);
    await dispatch(WHOLE);
    expect(imageEdit).toHaveBeenCalledTimes(1);
    await dispatch(REGIONAL);
    await dispatch(REGIONAL, true);
    expect(imageEdit.mock.calls.map(([req]) => req.maxCostMicros)).toEqual([REGIONAL, REGIONAL]);
    spend.dispose();
  });

  it('a one-call turn (no declared extras) keeps main\'s single give-back', async () => {
    const { spend, imageEdit, dispatch } = ledger();
    spend.startAssignment(10_000_000, false);
    spend.planTurn(WHOLE, 10_000_000);
    await dispatch(WHOLE);
    expect(spend.releaseTurnPaidCallSlot()).toBe(true);
    await dispatch(WHOLE);
    expect(spend.releaseTurnPaidCallSlot()).toBe(false);
    expect(imageEdit).toHaveBeenCalledTimes(2);
    spend.dispose();
  });
});
