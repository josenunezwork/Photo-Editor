/**
 * Review round 1 of g-nearmissui (agy-carbon), made permanent: with the screens' routes on, the spend ledger's record
 * of what each turn showed covers what the panel showed after a continuation or a one-call pass (finding 1), and a
 * marked-area Start (Quick-Ask's $0.50 handoff) is planned as its Send card showed it, keeping the empty-reply retry
 * (finding 2). Controllers are built exactly as GeneralImageTaskHost builds them (`screenControllerPaidOptions`).
 */
import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GeneralImageImageServiceError } from '@/lib/automation/generalImage/errors';
import {
  GENERAL_IMAGE_SCREEN_PAID_ROUTES,
  describePendingPaidAction,
  paidTurnExtraSlots,
  screenControllerPaidOptions,
  type GeneralImagePaidEntryPointId,
} from '@/lib/automation/generalImage/paidActionDisclosure';
import { resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { analyzePartSurface, buildScenePartBounds, buildTier0SceneModel } from '@/lib/automation/generalImage/sceneModel';
import { createScenePartMaskHandle } from '@/lib/automation/generalImage/sceneModelBuilder';
import type { GeneralImageSpendCallEntry } from '@/lib/automation/generalImage/spendLedgerProtocol';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageCanvasPort,
  type GeneralImageModelRequest,
  type GeneralImageTaskView,
  type GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import { regionalImageDisclosedHoldMicros } from './imageRouteAvailability';
import { createGeneralImageTaskController } from './generalImageTaskController';
import {
  createGeneralImageFollowupController,
  generalImageFollowups,
  type GeneralImageFollowupPassTurn,
} from './generalImageFollowupController';

const WHOLE = 1_500_000;
const QUICK_ASK_REGIONAL_ALLOWANCE = 500_000;

const sourceRgba = new Uint8Array(4 * 2 * 4).fill(120);
const sourceAsset: GeneralImageAsset = {
  id: 'source',
  name: 'photo.webp',
  role: 'source',
  ...encodeGeneralImagePixels(4, 2, sourceRgba)!,
};
const maskBytes = new Uint8Array(4 * 2 * 4);
for (let i = 0; i < 4; i += 1) maskBytes.set([255, 255, 255, 255], i * 4);
const maskAsset: GeneralImageAsset = {
  id: 'mask',
  name: 'Marked area',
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

/**
 * Mirrors GeneralImageTaskPanel.holdSummaryFor when mounted by GeneralImageTaskHost
 * (`paidRoutes = GENERAL_IMAGE_SCREEN_PAID_ROUTES`, `startExtraSlots = paidTurnExtraSlots(form, paidRoutes, true)`).
 */
function panelShown(
  entry: GeneralImagePaidEntryPointId,
  view: GeneralImageTaskView | null,
  remainingAllowanceMicros: number,
  perImageMicros = WHOLE,
  assets: readonly GeneralImageAsset[] = [sourceAsset, maskAsset],
) {
  return describePendingPaidAction({
    entry,
    allowImageServices: true,
    perImageMicros,
    maxCallHoldMicros: WHOLE,
    view,
    remainingAllowanceMicros,
    startExtraSlots: paidTurnExtraSlots({ assets, approvedImageReferences: [] }, GENERAL_IMAGE_SCREEN_PAID_ROUTES, true),
    routes: GENERAL_IMAGE_SCREEN_PAID_ROUTES,
    regionalFirstCallHoldMicros: regionalImageDisclosedHoldMicros({ provider: 'gemini', model: 'gemini-nano-banana-3', maxCostMicrosPerCall: WHOLE, executionRevision: 'gemini-image-jpeg-v4' }),
  });
}

function makeScreenHostFixture(
  allowanceMicros: number,
  firstEmptyChargeMicros: number,
  shouldPlanPaid: () => boolean,
) {
  const calls: number[] = [];
  let seq = 0;
  let publishedPixels = sourceAsset;
  let publishedRevision = 1;
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => ({
      version: GENERAL_IMAGE_PROTOCOL,
      workerId: 'worker-screen',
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
        return generalImageTestTurn(request, {
          kind: 'layer-program-diff',
          queries: [],
          removeLayerIds: ['l-1'],
          reframe: null,
          keepReframe: true,
          upsertPost: [],
          summary: 'Whole-photo generative edit',
          intent: [{ id: 'int-2', say: 'Clean studio backdrop', layerId: 'l-2' }],
          upsertPre: [{
            id: 'l-2',
            kind: 'patch',
            where: { part: 'whole-photo' },
            source: { generative: { prompt: 'Clean studio backdrop', refs: [] } },
            detail: 'none',
          }],
        });
      }
      if (!shouldPlanPaid()) {
        return generalImageTestTurn(request, {
          kind: 'layer-program-plan',
          queries: [],
          reframe: null,
          post: [],
          summary: 'Local exposure',
          intent: [{ id: 'int-1', say: 'Brighten', layerId: 'l-1' }],
          pre: [{
            id: 'l-1',
            kind: 'adjust',
            where: { part: 'whole-photo' },
            node: { type: 'exposure', params: { exposure: 0.25 }, opacity: 1 },
          }],
        });
      }
      return generalImageTestTurn(request, {
        kind: 'layer-program-plan',
        queries: [],
        reframe: null,
        post: [],
        summary: 'Whole-photo generative edit',
        intent: [{ id: 'int-1', say: 'Clean studio backdrop', layerId: 'l-1' }],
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
        chargedMicros: WHOLE,
        costStatus: 'actual' as const,
        reservedMicros: request.maxCostMicros,
      };
    }),
    cancel: vi.fn(async () => undefined),
  };

  const canvas: GeneralImageCanvasPort = {
    capture: vi.fn(async () => ({
      asset: publishedPixels,
      binding: { documentId: 'doc-screen', revision: publishedRevision, generation: 1 },
      sourceKey: `src-${String(publishedRevision)}`,
    })),
    publish: vi.fn(async req => {
      publishedRevision += 1;
      publishedPixels = {
        id: 'source',
        name: 'photo.webp',
        role: 'source',
        width: req.pixels.width,
        height: req.pixels.height,
        rgbaBase64: req.pixels.rgbaBase64,
      };
      return {
        status: 'published' as const,
        layerId: `layer-${String(publishedRevision)}`,
        sourceKey: `src-${String(publishedRevision)}`,
        binding: { documentId: 'doc-screen', revision: publishedRevision, generation: 1 },
      };
    }),
  };

  // As GeneralImageTaskHost builds its controllers.
  const createController = (turn?: GeneralImageFollowupPassTurn) =>
    createGeneralImageTaskController(worker, canvas, {
      createTaskId: () => `task-${String(++seq)}`,
      createPreview: async (pixels, assetId, role) => ({
        assetId,
        role,
        width: pixels.width,
        height: pixels.height,
        dataUrl: 'data:image/png;base64,AA==',
      }),
      ...screenControllerPaidOptions(turn),
    });

  const controller = createGeneralImageFollowupController(createController, canvas);
  const startInput = {
    candidateCount: 1 as const,
    goal: 'Use the image model to clean the backdrop.',
    assets: [sourceAsset, maskAsset],
    binding: { documentId: 'doc-screen', revision: 1, generation: 1 },
    sourceKey: 'src-1',
    sharePreviews: true,
    maxImageCostMicros: allowanceMicros,
    maxModelCostMicros: 5_000_000,
  };

  return { controller, worker, canvas, calls, startInput };
}

describe('g-nearmissui review round 1 (agy-carbon): shown covers planned with the screen routes', () => {
  it('INVARIANT 1 & 4 CONTROL (NOTHING-LEAVES / PAID-DEFAULT-OFF): screen routes send 0 imageEdit calls at $0 allowance, and default non-screen controllers stay off', async () => {
    const { controller, calls, startInput } = makeScreenHostFixture(0, 15_077, () => true);
    try {
      await controller.start({ ...startInput, maxImageCostMicros: 0 });
      expect(calls).toEqual([]);
    } finally {
      controller.dispose();
    }

    const plain = createGeneralImageTaskController(
      { status: vi.fn(), propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn() } as unknown as GeneralImageWorkerPort,
      { capture: vi.fn(), publish: vi.fn() },
    );
    expect(plain.getSnapshot().paidStartExtraSlots).toBeUndefined();
    plain.dispose();
  });

  for (const [allowance, emptyCharge, expectedShown] of [
    [1_600_000, 15_077, { images: 1, tries: 1, heldMicros: 1_500_000 }],
    [2_000_000, 250_000, { images: 1, tries: 2, heldMicros: 1_700_000 }],
  ] as const) {
    it(`FINDING 1A (CONSENT-FIRST & SPEND-CAP — after Ask-composer one-call pass, ${String(allowance)} allowance): followup-chips / send / canvas-correction disclose ${JSON.stringify(expectedShown)}, yet oneCall controller left paidStartExtraSlots=undefined so active.correct dispatches 2 whole-photo calls`, async () => {
      let paid = false;
      const f = makeScreenHostFixture(allowance, emptyCharge, () => paid);
      try {
        // 1. Task 1 delivers a local draft.
        await f.controller.start(f.startInput);
        expect(f.controller.getSnapshot().phase).toBe('ready');

        // 2. A one-call follow-up pass (`send(text, true)`, as triggered by Ask's composer) builds `active` via `create({ oneCall: true })`.
        const followups = generalImageFollowups(f.controller)!;
        await followups.send('try again', true);
        const afterOneCall = f.controller.getSnapshot();
        expect(afterOneCall.phase).toBe('ready');
        expect(afterOneCall.paidStartExtraSlots).toBeUndefined();
        expect(f.calls).toEqual([]);

        // 3. The panel is open on that draft with `paidRoutes = GENERAL_IMAGE_SCREEN_PAID_ROUTES`.
        const remaining = allowance - afterOneCall.imageCostMicros;
        const shownChip = panelShown('followup-chips', afterOneCall, remaining);
        const shownSend = panelShown('send', afterOneCall, remaining);
        const shownCorrection = panelShown('canvas-correction', afterOneCall, remaining);
        // The three follow-up controls word the same turn; the panel never shows fewer tries or less hold than the
        // reviewer's reading of it (it plans the follow-up pass beside the regional first hold, which can only add).
        expect(shownSend).toEqual(shownChip);
        expect(shownCorrection).toEqual(shownChip);
        expect(shownChip.tries!).toBeGreaterThanOrEqual(expectedShown.tries);
        expect(shownChip.heldMicros).toBeGreaterThanOrEqual(expectedShown.heldMicros);

        // 4. Person clicks a follow-up chip or presses Send with a refinement (`canLayerProgramDiff` -> `active.correct`),
        //    and answers the whole-photo re-ask if shown (which itself discloses `{ images: 1, heldMicros: 1_500_000 }`).
        paid = true;
        await followups.send('Use the image model to clean the studio backdrop');
        const mid = f.controller.getSnapshot();
        if (mid.phase === 'needs-input' && mid.question?.text === PIXEL_LOCK_COPY.wholePhotoHoldHeadline) {
          const shownReask = panelShown('question-answer', mid, allowance - mid.imageCostMicros);
          expect(shownReask).toEqual({ images: 1, heldMicros: WHOLE });
          await f.controller.answer(PIXEL_LOCK_COPY.wholePhotoHoldOption);
        }

        const endView = f.controller.getSnapshot();
        const turnReserved = f.calls.reduce((sum, hold) => sum + hold, 0);
        const turnSettled = endView.imageCostMicros - afterOneCall.imageCostMicros;

        expect(f.calls.length).toBeGreaterThan(0);
        expect(f.calls.length).toBeLessThanOrEqual(shownSend.tries!);
        expect(turnReserved).toBeLessThanOrEqual(shownSend.heldMicros);
        expect(turnSettled).toBeLessThanOrEqual(shownSend.heldMicros);
      } finally {
        f.controller.dispose();
      }
    });

    it(`FINDING 1B (CONSENT-FIRST & SPEND-CAP — normal screen task without Ask composer: Stop -> Continue #1 -> followup-chips / send / canvas-correction, ${String(allowance)} allowance): Continuation #1 wipes view.paidStartExtraSlots, so active.correct exceeds ${JSON.stringify(expectedShown)}`, async () => {
      let paid = false;
      const f = makeScreenHostFixture(allowance, emptyCharge, () => paid);
      try {
        // 1. Task 1 starts and is stopped by the person.
        await f.controller.start(f.startInput);
        f.controller.stop();
        expect(f.controller.getSnapshot().canContinue).toBe(true);

        // 2. Person clicks Continue (Continuation #1), which delivers a local draft AND wipes `view.paidStartExtraSlots` to undefined.
        await f.controller.continueAssignment('First continuation');
        const readyAfterCont1 = f.controller.getSnapshot();
        expect(readyAfterCont1.phase).toBe('ready');
        expect(f.calls).toEqual([]);

        // 3. Before clicking `followup-chips`, `send`, or `canvas-correction`, GeneralImageTaskPanel renders `followupTurn()` from `paidRoutes`.
        const remaining = allowance - readyAfterCont1.imageCostMicros;
        const shownChip = panelShown('followup-chips', readyAfterCont1, remaining);
        const shownSend = panelShown('send', readyAfterCont1, remaining);
        const shownCorrection = panelShown('canvas-correction', readyAfterCont1, remaining);
        // The three follow-up controls word the same turn; the panel never shows fewer tries or less hold than the
        // reviewer's reading of it (it plans the follow-up pass beside the regional first hold, which can only add).
        expect(shownSend).toEqual(shownChip);
        expect(shownCorrection).toEqual(shownChip);
        expect(shownChip.tries!).toBeGreaterThanOrEqual(expectedShown.tries);
        expect(shownChip.heldMicros).toBeGreaterThanOrEqual(expectedShown.heldMicros);

        // 4. Person clicks a follow-up chip or presses Send with a refinement (`canLayerProgramDiff` -> `active.correct`).
        paid = true;
        await generalImageFollowups(f.controller)!.send('Use the image model to clean the studio backdrop');

        const afterRefine = f.controller.getSnapshot();
        const turnReserved = f.calls.reduce((sum, hold) => sum + hold, 0);
        const turnSettled = afterRefine.imageCostMicros - readyAfterCont1.imageCostMicros;

        expect(f.calls.length).toBeGreaterThan(0);
        expect(f.calls.length).toBeLessThanOrEqual(shownSend.tries!);
        expect(turnReserved).toBeLessThanOrEqual(shownSend.heldMicros);
        expect(turnSettled).toBeLessThanOrEqual(shownSend.heldMicros);
      } finally {
        f.controller.dispose();
      }
    });

    it(`FINDING 1C (CONSENT-FIRST & SPEND-CAP — normal screen task without Ask composer: Stop -> Continue #1 -> Stop -> Continue #2, ${String(allowance)} allowance): Continuation #1 wipes view.paidStartExtraSlots, so Continuation #2 exceeds ${JSON.stringify(expectedShown)}`, async () => {
      let paid = false;
      const f = makeScreenHostFixture(allowance, emptyCharge, () => paid);
      try {
        await f.controller.start(f.startInput);
        f.controller.stop();
        await f.controller.continueAssignment('First continuation');
        f.controller.stop();
        const stoppedAfterCont1 = f.controller.getSnapshot();
        expect(stoppedAfterCont1.canContinue).toBe(true);
        expect(f.calls).toEqual([]);

        const remaining = allowance - stoppedAfterCont1.imageCostMicros;
        const shownContinue = panelShown('continue', stoppedAfterCont1, remaining);
        expect(shownContinue.tries!).toBeGreaterThanOrEqual(expectedShown.tries);
        expect(shownContinue.heldMicros).toBeGreaterThanOrEqual(expectedShown.heldMicros);

        paid = true;
        await f.controller.continueAssignment('Use the image model to clean the studio backdrop');

        const endView = f.controller.getSnapshot();
        const turnReserved = f.calls.reduce((sum, hold) => sum + hold, 0);
        const turnSettled = endView.imageCostMicros - stoppedAfterCont1.imageCostMicros;

        expect(f.calls.length).toBeGreaterThan(0);
        expect(f.calls.length).toBeLessThanOrEqual(shownContinue.tries!);
        expect(turnReserved).toBeLessThanOrEqual(shownContinue.heldMicros);
        expect(turnSettled).toBeLessThanOrEqual(shownContinue.heldMicros);
      } finally {
        f.controller.dispose();
      }
    });
  }

  it('FINDING 2 (CONSENT-FIRST / SPEND-CAP / shown==planned — Quick-Ask $0.50 marked-area removal on $1.50 Gemini worker): Send card discloses {tries: 2, heldMicros: 400_000}, yet planTurn plans 0 extra slots against $1.50 and kills the verified-empty retry from spend.policy.test.ts:2433', async () => {
    const geminiService = {
      provider: 'gemini' as const,
      model: 'gemini-nano-banana-3',
      maxCostMicrosPerCall: WHOLE,
      executionRevision: 'gemini-image-jpeg-full-frame-auto-v4',
    };
    const regionalHold = regionalImageDisclosedHoldMicros(geminiService);

    // Exact 180x180 person-mask crop retry fixture from generalImageTaskController.spend.policy.test.ts:2445-2535 at cap = 500_000 ($0.50).
    const size = { width: 180, height: 180 };
    const rgba = new Uint8Array(180 * 180 * 4);
    const mask = new Uint8Array(rgba.length);
    const alpha = new Uint8Array(180 * 180);
    for (let y = 0; y < 180; y++) {
      for (let x = 0; x < 180; x++) {
        const i = y * 180 + x;
        const inside = x >= 62 && x < 118 && y >= 66 && y < 108;
        const tone = y % 10 < 4 ? 48 : 196;
        rgba.set(inside ? [170, 38, 22, 255] : [tone, tone, tone, 255], i * 4);
        if (inside) {
          alpha[i] = 255;
          mask.fill(255, i * 4, i * 4 + 4);
        }
      }
    }
    const source = { id: 'source', name: 'Panel', role: 'source' as const, ...encodeGeneralImagePixels(180, 180, rgba)! };
    const marked = { id: 'mask', name: 'Marked panel', role: 'mask' as const, ...encodeGeneralImagePixels(180, 180, mask)! };

    const runPersonMaskCropTurn = async (withScreenRoutes: boolean) => {
      const sceneModel = buildTier0SceneModel({ pixels: source, nativeSize: size, documentRevision: 'retry', tools: { segmentText: async () => [] } })!;
      const box = { x: 62, y: 66, width: 56, height: 42 };
      sceneModel.registerPart({
        name: 'mark', kind: 'mark', label: 'Mark', tier: 1, confidence: 0.95,
        scoreKind: 'predicted-iou', provenance: 'tier1-mark-stroke', coverage: (56 * 42) / alpha.length,
        bounds: buildScenePartBounds(box, size, size), surface: analyzePartSurface({ ...size, data: rgba }, alpha, box),
        markCore: alpha, mask: createScenePartMaskHandle({ working: size, native: size, workingAlpha: alpha }),
      });
      let settled = 0;
      let assignmentId = '';
      const ledgerCalls: GeneralImageSpendCallEntry[] = [];
      let midTurnExtraHolds: readonly number[] | undefined;
      const imageEdit = vi.fn<GeneralImageWorkerPort['imageEdit']>(async request => {
        if (imageEdit.mock.calls.length === 1) {
          midTurnExtraHolds = controller.getSnapshot().pendingPaidTurn?.remainingExtraHolds;
        }
        ledgerCalls.push({
          reservationId: `call-${String(imageEdit.mock.calls.length)}`, assignmentId, taskId: request.taskId, heldAt: 0, settledAt: 1,
          status: 'settled', reservedMicros: request.maxCostMicros, chargedMicros: imageEdit.mock.calls.length === 1 ? 15_077 : 47_000, costStatus: 'actual',
        });
        if (imageEdit.mock.calls.length === 1) {
          settled += 15_077;
          throw new GeneralImageImageServiceError(
            'invalid', 'sent',
            { revision: 'general-image-response-diagnostic-v1', reason: 'response-envelope', finishReason: 'INCOMPLETE' },
            undefined,
            { chargedMicros: 15_077, costStatus: 'actual', reservedMicros: 150_000, usage: emptyUsage },
          );
        }
        settled += 47_000;
        const pixels = decodeGeneralImagePixels(request.source)!.slice();
        for (let i = 0; i < alpha.length; i++) if (alpha[i]) pixels.set([130, 130, 130, 255], i * 4);
        return {
          pixels: encodeGeneralImagePixels(180, 180, pixels)!, summary: 'Clean panel', measurements: {},
          chargedMicros: 47_000, costStatus: 'actual', reservedMicros: 150_000,
        };
      });
      const worker: GeneralImageWorkerPort = {
        status: async () => ({
          version: GENERAL_IMAGE_PROTOCOL, workerId: 'offline', runtime: 'ready', provider: 'openai',
          model: 'planner', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: geminiService,
          layerSources: ['remove-mark'], layerProgram: true,
        }),
        propose: async request => generalImageTestTurn(request, request.layerProgram?.mode === 'plan' ? {
          kind: 'layer-program-plan', intent: [{ id: 'edit', layerId: 'mark', say: 'Remove the mark' }], queries: [],
          pre: [{
            id: 'mark', kind: 'patch', where: { part: 'mark' }, detail: 'none',
            source: { op: 'remove-mark', params: { left: 3444, top: 3667, right: 6556, bottom: 6000 } },
          }],
          reframe: null, post: [], summary: 'Remove the mark',
        } : { kind: 'layer-program-review', findings: [], summary: 'Reviewed' }),
        imageEdit, experiment: vi.fn(), cancel: vi.fn(),
        runLayerSource: vi.fn<NonNullable<GeneralImageWorkerPort['runLayerSource']>>(async request => {
          const bytes = decodeGeneralImagePixels(request.crop)!;
          const permitted = Buffer.from(request.alpha8Base64, 'base64');
          for (let i = 0; i < permitted.length; i++) if (permitted[i]) bytes.set([130, 130, 130, 255], i * 4);
          return { kind: 'pixels', pixels: encodeGeneralImagePixels(request.crop.width, request.crop.height, bytes)!, summary: 'Local draft', measurements: {} };
        }),
        spendLedger: vi.fn(async id => ({
          version: GENERAL_IMAGE_PROTOCOL,
          assignment: assignmentId && id === assignmentId
            ? { assignmentId, allowanceMicros: QUICK_ASK_REGIONAL_ALLOWANCE, settledMicros: settled, heldMicros: 0, unconfirmedMicros: 0, calls: ledgerCalls, remainingMicros: QUICK_ASK_REGIONAL_ALLOWANCE - settled }
            : null,
          unconfirmed: [],
        })),
        setSpendAllowance: vi.fn(async id => {
          assignmentId = id;
          return {
            version: GENERAL_IMAGE_PROTOCOL,
            assignment: { assignmentId, allowanceMicros: QUICK_ASK_REGIONAL_ALLOWANCE, settledMicros: settled, heldMicros: 0, unconfirmedMicros: 0, calls: ledgerCalls, remainingMicros: QUICK_ASK_REGIONAL_ALLOWANCE - settled },
            unconfirmed: [],
          };
        }),
      };
      const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, {
        ...(withScreenRoutes ? GENERAL_IMAGE_SCREEN_PAID_ROUTES : {}),
        layerProgramHooks: {
          buildSceneAndAtlas: () => ({
            atlas: sceneModel.toPartAtlas(), sceneModel,
            scene: {
              working: size, native: size, backdrop: 'plain', subject: null, tilt: null, corners: [],
              logoReference: false, upscale: false, generativeEditAvailable: true, markRemoval: true,
              parts: [{ id: 'mark', pick: 1, label: 'Mark', kind: 'mark', reliable: true, box: { left: 3444, top: 3667, right: 6556, bottom: 6000 } }],
            },
          }),
          resolveMatte: (where, protect, atlas, grid, context) => resolveMatte(where, protect, atlas, grid, { ...context, confirmedQuery: true }),
        },
      });
      try {
        await controller.start({
          goal: 'Remove the mark', assets: [source, marked], areaOrigin: 'person', areaEdit: true,
          binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: 'source', sharePreviews: true,
          requireInitialPlan: true, maxImageCostMicros: QUICK_ASK_REGIONAL_ALLOWANCE, maxModelCostMicros: 5_000_000,
        });
        return { calls: imageEdit.mock.calls.map(([r]) => r.maxCostMicros), midTurnExtraHolds, view: controller.getSnapshot() };
      } finally {
        controller.dispose();
      }
    };

    // Control (main before g-nearmissui): verified-empty first reply retries once and succeeds (2 calls: [150_000, 150_000]).
    const baseline = await runPersonMaskCropTurn(false);
    expect(baseline.calls).toEqual([150_000, 150_000]);

    // Screen default (g-nearmissui): Send card / Start discloses "Up to 2 tries · never more than $0.40".
    const shownSendCard = panelShown('send-card', null, QUICK_ASK_REGIONAL_ALLOWANCE, regionalHold, [source, marked]);
    expect(shownSendCard).toEqual({ images: 1, tries: 2, heldMicros: regionalHold + 200_000 });

    // Yet on 63ede351db31, spend.planTurn checks 1_500_000 + 200_000 <= 500_000 (false), so it plans 0 extra slots
    // (`midTurnExtraHolds` is undefined) AND `releaseTurnPaidCallSlot()` refuses the retry (`calls` stops at [150_000]).
    const screenRun = await runPersonMaskCropTurn(true);
    expect(screenRun.midTurnExtraHolds).toEqual([200_000]);
    expect(screenRun.calls).toEqual([150_000, 150_000]);
  });
});
