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
import { createGeneralImageTaskController } from './generalImageTaskController';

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
  const controller = createGeneralImageTaskController(worker, canvas, {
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
  });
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
