/**
 * Review round 2 attacks on the near-miss call (kept as policy): who can take which slot, (the CLI's recorded shown line
 * is pinned in scripts/generalImageWorker/liveTask.test.ts), a turn never sending more calls than shown, and a flat fill never scoring cleaner
 * than the true textured surface.
 */
import { describe, expect, it, vi } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageWorkerPort,
  type GeneralImageCanvasPort,
  type GeneralImageModelRequest,
} from '@/lib/automation/generalImage/types';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import type { PaidRemovalZone } from '@/lib/automation/generalImage/paidMarkFootprint';
import { chooseNearMissResult, measureNearMissResidualDeparture } from '@/lib/automation/generalImage/sources/nearMissRefinement';
import { createGeneralImageSpendLedger } from './generalImageSpendLedger';
import { initialGeneralImageTaskView } from './generalImageTaskView';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GeneralImageImageServiceError } from '@/lib/automation/generalImage/errors';
import { describePendingPaidAction } from '@/lib/automation/generalImage/paidActionDisclosure';
import { withSimulatedWholePhotoHoldYes } from '@/test/generalImageWholePhotoHoldTestHelper';
import { createGeneralImageTaskController } from './generalImageTaskController';

const WHOLE = 1_500_000, REGIONAL = 200_000, CHARGE = 47_000;
const sourceAsset: GeneralImageAsset = { id: 'source', name: 'photo.webp', role: 'source', ...encodeGeneralImagePixels(4, 2, new Uint8Array(32).fill(120))! };
const maskAsset: GeneralImageAsset = { id: 'mask', name: 'Marked area', role: 'mask', ...encodeGeneralImagePixels(4, 2, new Uint8Array(32).fill(255))! };

function ledger() {
  let view = { ...initialGeneralImageTaskView(), assignmentId: 'a', taskId: 't' };
  const imageEdit = vi.fn(async (request: { maxCostMicros: number }) => ({ pixels: encodeGeneralImagePixels(4, 2, new Uint8Array(32).fill(130))!, summary: 'Edited.', measurements: {},
    chargedMicros: CHARGE, costStatus: 'actual' as const, reservedMicros: request.maxCostMicros }));
  const spend = createGeneralImageSpendLedger({ imageEdit } as unknown as GeneralImageWorkerPort, {
    view: () => view, set: partial => { view = { ...view, ...partial, assignmentId: 'a', taskId: 't' }; },
    disposed: () => false, hasSharedAllowance: () => false, now: Date.now, journal: vi.fn(),
  });
  const dispatch = (maxCostMicros: number, nearMiss = false, cropOnly = true) => spend.dispatchImageEdit({
    version: GENERAL_IMAGE_PROTOCOL, taskId: 't', intentEpoch: 0, prompt: 'Remove.', source: sourceAsset, mask: maskAsset, maxCostMicros, ...(cropOnly ? { cropOnly: true } : {}),
  } as never, { signal: new AbortController().signal, live: () => true, begin: vi.fn(), end: vi.fn(), onDelivered: result => result.pixels, ...(nearMiss ? { nearMiss: true } : {}) });
  const reserved = () => imageEdit.mock.calls.reduce((sum, [request]) => sum + request.maxCostMicros, 0);
  return { spend, dispatch, imageEdit, reserved };
}
const refused = { sourceKind: 'source:generative' };

describe('review 2: who can take which slot', () => {
  it('beside a print slot: the near-miss call takes only its own slot, the print slot only ordinary calls', async () => {
    const { spend, dispatch, imageEdit } = ledger();
    spend.startAssignment(10_000_000, false, ['regional', 'near-miss']);
    spend.planTurn(REGIONAL, 10_000_000);
    await expect(dispatch(REGIONAL, true)).rejects.toMatchObject(refused);
    await dispatch(REGIONAL);
    await dispatch(REGIONAL, true);
    await expect(dispatch(REGIONAL, true)).rejects.toMatchObject(refused); // never the print slot
    await dispatch(REGIONAL);
    await expect(dispatch(REGIONAL)).rejects.toMatchObject(refused);
    await expect(dispatch(REGIONAL, true)).rejects.toMatchObject(refused);
    expect(imageEdit).toHaveBeenCalledTimes(3);
    spend.dispose();
  });
  it('order reversed: print retry first, then ordinary calls still cannot reach the near-miss slot; a larger near-miss hold is refused', async () => {
    const { spend, dispatch, imageEdit } = ledger();
    spend.startAssignment(10_000_000, false, ['regional', 'near-miss']);
    spend.planTurn(WHOLE, 10_000_000);
    await dispatch(WHOLE, false, false);
    await dispatch(REGIONAL);
    await expect(dispatch(REGIONAL)).rejects.toMatchObject(refused);
    await expect(dispatch(1, false)).rejects.toMatchObject(refused);
    await expect(dispatch(REGIONAL + 1, true)).rejects.toMatchObject(refused);
    await expect(dispatch(WHOLE, true, false)).rejects.toMatchObject(refused);
    await dispatch(REGIONAL, true);
    expect(imageEdit).toHaveBeenCalledTimes(3);
    spend.dispose();
  });
  it('a replan, a new turn and a short allowance never leave a near-miss slot that was not shown', async () => {
    const short = ledger();
    short.spend.startAssignment(10_000_000, false, ['near-miss']);
    short.spend.planTurn(WHOLE, WHOLE + REGIONAL - 1);
    expect(short.spend.pendingPaidTurn()).toEqual({ remainingImages: 1, pausedProposalImages: null });
    await short.dispatch(REGIONAL);
    await expect(short.dispatch(REGIONAL, true)).rejects.toMatchObject(refused);
    short.spend.dispose();
    const next = ledger();
    next.spend.startAssignment(10_000_000, false, ['near-miss']);
    next.spend.planTurn(REGIONAL, 10_000_000);
    next.spend.planTurn(REGIONAL, REGIONAL); // replan with less: slot dropped
    next.spend.planTurn(REGIONAL, 10_000_000); // and it never comes back
    await next.dispatch(REGIONAL);
    await expect(next.dispatch(REGIONAL, true)).rejects.toMatchObject(refused);
    next.spend.startTurn(1); // a correction turn
    next.spend.planTurn(REGIONAL, 10_000_000);
    await next.dispatch(REGIONAL);
    await expect(next.dispatch(REGIONAL, true)).rejects.toMatchObject(refused);
    next.spend.startTask([]); // a continuation
    next.spend.planTurn(REGIONAL, 10_000_000);
    await next.dispatch(REGIONAL);
    await expect(next.dispatch(REGIONAL, true)).rejects.toMatchObject(refused);
    next.spend.dispose();
  });
  it("ATTACK: a turn shown as 'up to 2 tries' (near-miss slot) never sends more calls than were shown", async () => {
    const { spend, dispatch, imageEdit, reserved } = ledger();
    spend.startAssignment(10_000_000, false, ['near-miss']);
    spend.planTurn(REGIONAL, 10_000_000);
    const shown = spend.pendingPaidTurn();
    const shownHold = REGIONAL + (shown.remainingExtraHolds ?? []).reduce((a, b) => a + b, 0);
    await dispatch(REGIONAL);
    spend.releaseTurnPaidCallSlot(); // the first reply was a charged empty one
    await dispatch(REGIONAL).catch(() => undefined);
    await dispatch(REGIONAL, true).catch(() => undefined);
    expect(imageEdit.mock.calls.length).toBeLessThanOrEqual(shown.remainingImages);
    expect(reserved()).toBeLessThanOrEqual(shownHold);
    spend.dispose();
  });
});

describe('review 2: round-1 medium finding (flat smudge)', () => {
  it('ATTACK: a flat grey fill does not score cleaner than the true striped surface', () => {
    const W = 64, H = 64;
    const make = (fill: (x: number, y: number) => number): Raster => {
      const data = new Uint8Array(W * H * 4);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = fill(x, y); data.set([v, v, v, 255], (y * W + x) * 4); }
      return { width: W, height: H, data } as Raster;
    };
    const stripe = (x: number) => (Math.floor(x / 4) % 2 ? 140 : 100);
    const roi = { x: 24, y: 24, width: 16, height: 16 };
    const zone = { roi, zone: new Uint8Array(16 * 16).fill(1) } as unknown as PaidRemovalZone;
    const inRoi = (x: number, y: number) => x >= 24 && x < 40 && y >= 24 && y < 40;
    const truth = make(x => stripe(x));
    const base = make((x, y) => (x >= 28 && x < 36 && y >= 28 && y < 36 ? 240 : stripe(x)));
    const flat = make((x, y) => (inRoi(x, y) ? 120 : stripe(x)));
    const scores = { base: measureNearMissResidualDeparture(base, zone), truth: measureNearMissResidualDeparture(truth, zone), flat: measureNearMissResidualDeparture(flat, zone) };
    const before = make((x, y) => (inRoi(x, y) ? 30 : stripe(x)));
    const matte = { roi, alpha: new Uint8Array(256).fill(255), band: new Uint8Array(256), reliable: true } as never;
    const choice = chooseNearMissResult({ before, base, refined: flat, matte, residual: zone });
    const truthChoice = chooseNearMissResult({ before, base, refined: truth, matte, residual: zone });
    expect(scores.flat).toBeGreaterThan(scores.truth);
    expect(choice.keep).toBe('base');
    // The true surface still reads as the cleaner fix.
    expect(truthChoice.keep).toBe('refined');
  });
});

describe('generalImageNearMissContinuation.policy', () => {
const WHOLE = 1_500_000;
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

function makeContinuationFixture(
  allowanceMicros: number,
  firstEmptyChargeMicros: number,
  hooks: { readonly localPlan?: () => boolean; readonly onReplan?: () => void } = {},
) {
  const calls: number[] = [];
  let taskNum = 0;
  const localPlan = hooks.localPlan ?? (() => taskNum === 1);
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => ({
      version: GENERAL_IMAGE_PROTOCOL,
      workerId: 'worker-cont',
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
    propose: vi.fn(async (request: GeneralImageModelRequest) => {
      if (request.layerProgram?.mode === 'review') {
        return generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Clean.' });
      }
      if (request.layerProgram?.mode === 'diff') {
        hooks.onReplan?.();
        return generalImageTestTurn(request, {
          kind: 'layer-program-diff',
          queries: [],
          removeLayerIds: ['l-1'],
          reframe: null,
          keepReframe: true,
          upsertPost: [],
          summary: 'Whole-photo generative edit',
          intent: [{ id: 'int-2', say: 'Edit backdrop', layerId: 'l-2' }],
          upsertPre: [{
            id: 'l-2',
            kind: 'patch',
            where: { part: 'whole-photo' },
            source: { generative: { prompt: 'Clean studio backdrop', refs: [] } },
            detail: 'none',
          }],
        });
      }
      if (localPlan()) {
        return generalImageTestTurn(request, {
          kind: 'layer-program-plan',
          queries: [],
          reframe: null,
          post: [],
          summary: 'Local exposure',
          intent: [{ id: 'int-1', say: 'Brighten', layerId: 'l-1' }],
          pre: [{ id: 'l-1', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 0.2 }, opacity: 1 } }],
        });
      }
      return generalImageTestTurn(request, {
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
      });
    }),
    experiment: vi.fn(),
    imageEdit: vi.fn(async request => {
      calls.push(request.maxCostMicros);
      if (calls.length === 1) {
        throw new GeneralImageImageServiceError(
          'invalid',
          'sent',
          { revision: 'general-image-response-diagnostic-v1', reason: 'response-envelope', finishReason: 'INCOMPLETE' },
          undefined,
          { chargedMicros: firstEmptyChargeMicros, costStatus: 'actual', reservedMicros: request.maxCostMicros, usage: emptyUsage },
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
  const canvas: GeneralImageCanvasPort = {
    capture: vi.fn(async () => ({
      asset: sourceAsset,
      binding: { documentId: 'doc-cont', revision: 2, generation: 1 },
      sourceKey: 'src-cont',
    })),
    publish: vi.fn(),
  };
  // The marked area's whole-photo call always asks first; the person says yes here.
  const controller = withSimulatedWholePhotoHoldYes(createGeneralImageTaskController(worker, canvas, {
    createTaskId: () => `task-${String(++taskNum)}`,
    createPreview: async (pixels, assetId, role) => ({
      assetId,
      role,
      width: pixels.width,
      height: pixels.height,
      dataUrl: 'data:image/png;base64,AA==',
    }),
    nearMissSecondPaid: 'auto',
    paidGraphicPrint: false,
  }));
  const startFirstTask = () => controller.start({
      goal: 'Use the image model to clean the backdrop.',
      assets: [sourceAsset, maskAsset],
      binding: { documentId: 'doc-cont', revision: 1, generation: 1 },
      sourceKey: 'src-cont',
      sharePreviews: true,
      maxImageCostMicros: allowanceMicros,
      maxModelCostMicros: 5_000_000,
    });
  const startAndStopFirstTask = async () => {
    await startFirstTask();
    controller.stop();
    return controller.getSnapshot();
  };
  return { controller, calls, startFirstTask, startAndStopFirstTask };
}

type View = ReturnType<ReturnType<typeof createGeneralImageTaskController>['getSnapshot']>;
const shownFor = (entry: 'continue' | 'start-again' | 'answer', view: View, remainingAllowanceMicros: number) => describePendingPaidAction({
  entry,
  allowImageServices: true,
  perImageMicros: WHOLE,
  maxCallHoldMicros: WHOLE,
  view,
  remainingAllowanceMicros,
});

/**
 * Review round 2 (agy-carbon, db47e84ed603): a continuation turn of an 'auto' controller is worded in tries by its
 * Continue / Start again control (the stopped task's `paidStartExtraSlots`), yet declares no near-miss slot of its
 * own. Its empty-reply give-back must follow that wording (the ledger's disclosure record), never the turn's own
 * planning state. Each turn is held to its own control's line; earlier turns' spend is already in the view.
 */
describe('continuation give-back follows what its control disclosed (review round 2, agy-carbon)', () => {
  for (const [allowance, shownTries, shownHeld] of [[1_600_000, 1, 1_500_000], [2_000_000, 2, 1_700_000]] as const) {
    it(`a continuation shown as ${String(shownTries)} ${shownTries === 1 ? 'try' : 'tries'} (${String(allowance)} allowance) sends and holds no more than shown after an empty reply`, async () => {
      let continuing = false;
      const { controller, calls, startAndStopFirstTask } = makeContinuationFixture(allowance, 15_077, { localPlan: () => !continuing });
      try {
        const stoppedView = await startAndStopFirstTask();
        expect(stoppedView.canContinue).toBe(true);
        expect(calls).toEqual([]);
        const remaining = allowance - stoppedView.imageCostMicros;
        const shownOnContinue = shownFor('continue', stoppedView, remaining);
        expect(shownOnContinue).toEqual({ images: 1, tries: shownTries, heldMicros: shownHeld });
        expect(shownFor('start-again', stoppedView, remaining)).toEqual(shownOnContinue);
        continuing = true;
        await controller.continueAssignment('Use the image model to clean the studio backdrop.');
        expect(calls.length).toBeGreaterThan(0);
        expect(calls.length).toBeLessThanOrEqual(shownOnContinue.tries!);
        expect(calls.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(shownOnContinue.heldMicros);
        expect(controller.getSnapshot().imageCostMicros - stoppedView.imageCostMicros).toBeLessThanOrEqual(shownOnContinue.heldMicros);
      } finally {
        controller.dispose();
      }
    });
  }

  for (const [allowance, firstEmptyCharge] of [[1_600_000, 15_077], [2_000_000, 250_000]] as const) {
    it(`reviewer's repro (${String(allowance)} allowance): the empty call is the Start turn's, and the continuation turn stays inside its own line`, async () => {
      const { controller, calls, startAndStopFirstTask } = makeContinuationFixture(allowance, firstEmptyCharge);
      try {
        const stoppedView = await startAndStopFirstTask();
        expect(stoppedView.canContinue).toBe(true);
        // The Start turn sent one call (the empty reply) and gave nothing back: it was worded in tries.
        expect(calls).toEqual([WHOLE]);
        const shownOnContinue = shownFor('continue', stoppedView, allowance - stoppedView.imageCostMicros);
        await controller.continueAssignment('Use the image model to clean the studio backdrop.');
        const turnCalls = calls.slice(1);
        expect(turnCalls.length).toBeGreaterThan(0);
        expect(turnCalls.length).toBeLessThanOrEqual(shownOnContinue.tries!);
        expect(turnCalls.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(shownOnContinue.heldMicros);
        expect(controller.getSnapshot().imageCostMicros - stoppedView.imageCostMicros).toBeLessThanOrEqual(shownOnContinue.heldMicros);
        expect(controller.getSnapshot().imageCostMicros).toBeLessThanOrEqual(allowance);
      } finally {
        controller.dispose();
      }
    });
  }

  it('sweep: a correction turn that its in-turn controls word in tries ("1 try") never sends a second call after an empty reply', async () => {
    let corrected = false;
    let midTurn = null as View | null;
    const { controller, calls, startFirstTask } = makeContinuationFixture(10_000_000, 15_077, {
      localPlan: () => !corrected,
      onReplan: () => { midTurn = controller.getSnapshot(); },
    });
    try {
      await startFirstTask();
      expect(['ready', 'partial']).toContain(controller.getSnapshot().phase);
      expect(calls).toEqual([]);
      corrected = true;
      await controller.correct('Use the image model to clean the studio backdrop.');
      expect(midTurn).not.toBeNull();
      // What Answer / Send show while the correction is planned, before its first call.
      const shownMidTurn = shownFor('answer', midTurn!, 10_000_000 - midTurn!.imageCostMicros);
      expect(shownMidTurn.tries).toBe(1);
      expect(calls.length).toBeGreaterThan(0);
      expect(calls.length).toBeLessThanOrEqual(shownMidTurn.tries!);
      expect(calls.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(shownMidTurn.heldMicros);
    } finally {
      controller.dispose();
    }
  });
});
});
