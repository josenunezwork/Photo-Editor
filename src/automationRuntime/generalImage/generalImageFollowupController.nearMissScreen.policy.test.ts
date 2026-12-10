/**
 * The product screens build every task controller with the near-miss second call on (GENERAL_IMAGE_SCREEN_PAID_ROUTES,
 * GeneralImageTaskHost) and word every paid control with the same routes (GeneralImageTaskPanel). These pin, with that
 * default: every control that can begin a turn shows the slots the turn is planned with, and no turn sends more calls
 * or holds more than its control showed (review round 1 and 2 repros, g-nearmiss, made permanent for the new default).
 */
import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GeneralImageImageServiceError } from '@/lib/automation/generalImage/errors';
import {
  GENERAL_IMAGE_SCREEN_PAID_ROUTES,
  describePendingPaidAction,
  followupPassExtraSlots,
  paidTurnExtraSlots,
  screenControllerPaidOptions,
  type GeneralImagePaidEntryPointId,
} from '@/lib/automation/generalImage/paidActionDisclosure';
import { plannedExtraSlotHolds } from '@/lib/automation/generalImage/paidTurnCalls';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageCanvasPort,
  type GeneralImageModelRequest,
  type GeneralImageTaskView,
  type GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import { createGeneralImageTaskController } from './generalImageTaskController';
import { createGeneralImageFollowupController, generalImageFollowups, type GeneralImageFollowupPassTurn } from './generalImageFollowupController';

const emptyUsage = { textInputTokens: 126, imageInputTokens: 2240, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 0 };

/**
 * A route with a reason to ask again, as the graphic retry and a second removal draft have, made greedy: after
 * every reply it asks for another draft, four times in all, and stops only when the paid port refuses.
 */
vi.mock('@/lib/automation/generalImage/sources/generativeSource', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/sources/generativeSource')>();
  const { SourceUnavailableError } = await import('@/lib/automation/generalImage/sources/types');
  const execute: typeof actual.generativeSourcePlugin.execute = async (...args) => {
    let draft = await actual.generativeSourcePlugin.execute(...args);
    for (let ask = 1; ask < 4; ask += 1) {
      try {
        draft = await actual.generativeSourcePlugin.execute(...args);
      } catch (error) {
        if (!(error instanceof SourceUnavailableError)) throw error;
        break;
      }
    }
    return draft;
  };
  return { ...actual, generativeSourcePlugin: Object.freeze({ ...actual.generativeSourcePlugin, execute }) };
});

const WHOLE = 1_500_000;
const REGIONAL = 200_000;
const CHARGE = 47_000;
const PROMPT = 'Make locker glass contents realistic';
const sourceAsset: GeneralImageAsset = { id: 'source', name: 'photo.webp', role: 'source', ...encodeGeneralImagePixels(4, 2, new Uint8Array(4 * 2 * 4).fill(120))! };
const maskBytes = new Uint8Array(4 * 2 * 4);
for (let i = 0; i < 4; i += 1) maskBytes.set([255, 255, 255, 255], i * 4);
const personMask: GeneralImageAsset = { id: 'mask', name: 'Marked area', role: 'mask', ...encodeGeneralImagePixels(4, 2, maskBytes)! };
const draft = (shade: number) => {
  const bytes = new Uint8Array(4 * 2 * 4).fill(120);
  for (let i = 0; i < 4; i += 1) bytes[i * 4] = shade;
  return encodeGeneralImagePixels(4, 2, bytes)!;
};

/**
 * A task whose one generative layer is run by the greedy route above. Its calls are whole-photo calls at the
 * service hold `hold`: with a $0.20 service they fit a regional slot, with a $1.50 service they do not. The critic
 * accepts whatever comes back, so only the turn rule decides how many paid calls leave.
 */
/** What the control beside a marked area shows for a regional call; a test may lower it to stand for a call that outgrew it. */
const shownRegional = { override: null as number | null };
vi.mock('./imageRouteAvailability', async importOriginal => {
  const actual = await importOriginal<typeof import('./imageRouteAvailability')>();
  const regionalImageDisclosedHoldMicros: typeof actual.regionalImageDisclosedHoldMicros = service => shownRegional.override ?? actual.regionalImageDisclosedHoldMicros(service);
  return { ...actual, regionalImageDisclosedHoldMicros };
});

/**
 * A recipient whose whole-photo minimum the browser does not know (lite-first routing), so a fixture ceiling below the
 * usual $1.50 minimum still plans whole-photo calls; a plain Gemini recipient that low is never offered one.
 */
const LOW_CEILING_REVISION = 'gemini-image-jpeg-v4-route-lite-first-v1';
/** `area`: the person marked an area. `removal`: the plan asks for a crop-only removal call instead of a whole-photo one. */
function makeFixture(maxImageCostMicros: number, hold = REGIONAL, area = true, revision = hold < WHOLE ? LOW_CEILING_REVISION : 'gemini-image-jpeg-v4', removal = true, draftFirst = false) {
  /** Set by a test: the next paid call is a charged reply with no image, which may retry once. */
  const empty = { next: false };
  const oneCallPasses: number[] = [];
  let passes = 0;
  let edits = 0;
  const heldAtSend: number[] = [];
  let snapshot = (): { imageHeldMicros?: number } => ({});
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => ({
      version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker-turns', runtime: 'ready' as const, provider: 'openai', model: 'planner',
      providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY,
      imageService: { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: hold, executionRevision: revision } as const,
      generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
    })),
    propose: vi.fn(async (request: GeneralImageModelRequest) => draftFirst
      // `draftFirst`: an on-device draft comes first, its review asks for more, and the repair asks for a whole-photo call.
      ? request.layerProgram?.mode === 'review'
        ? generalImageTestTurn(request, { kind: 'layer-program-review', summary: 'Too flat.', findings: [{
          layerId: 'l-1', primitive: 'surface', about: 'what', result: 'fail', box: null, preExisting: false, matchesControl: false, note: 'The contents still look flat.' }] })
        : request.layerProgram?.mode === 'repair'
          ? generalImageTestTurn(request, {
            kind: 'layer-program-repair', targetLayerId: 'l-1', queries: [], reframe: null, summary: 'Use the image model.',
            replacementLayers: [{ id: 'l-1', kind: 'patch', where: { part: 'whole-photo' }, source: { generative: { prompt: PROMPT, refs: [] } }, detail: 'none' }],
          })
          : generalImageTestTurn(request, {
            kind: 'layer-program-plan', queries: [], reframe: null, post: [], summary: 'Brighten', intent: [{ id: 'int-1', say: PROMPT, layerId: 'l-1' }],
            pre: [{ id: 'l-1', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 1.0 }, opacity: 1 } }],
          })
      : request.layerProgram?.mode === 'review'
      ? generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Looks real.' })
      : generalImageTestTurn(request, {
        kind: 'layer-program-plan', queries: [], reframe: null, post: [], summary: 'Paid edit',
        intent: [{ id: 'int-1', say: PROMPT, layerId: 'l-1' }],
        pre: [{ id: 'l-1', kind: 'patch', where: { part: 'whole-photo' }, source: { generative: { prompt: PROMPT, refs: [], ...(removal ? { kind: 'remove' as const } : {}) } }, detail: 'none' }],
      })),
    experiment: vi.fn(),
    imageEdit: vi.fn(async request => {
      edits += 1;
      // What the ledger held at the moment this call left: its own hold must already be in it.
      heldAtSend.push(snapshot().imageHeldMicros ?? 0);
      if (empty.next) {
        empty.next = false;
        throw new GeneralImageImageServiceError('invalid', 'sent',
          { revision: 'general-image-response-diagnostic-v1', reason: 'response-envelope', finishReason: 'INCOMPLETE' }, undefined,
          { chargedMicros: CHARGE, costStatus: 'actual', reservedMicros: request.maxCostMicros, usage: emptyUsage });
      }
      return { pixels: draft(120 + 20 * edits), summary: `Draft ${String(edits)}`, measurements: {}, chargedMicros: CHARGE, costStatus: 'actual' as const, reservedMicros: request.maxCostMicros };
    }),
    cancel: vi.fn(async () => undefined),
  };
  const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
  let seq = 0;
  // As GeneralImageTaskHost builds them (the screen routes; a one-call Start for a one-call pass).
  const create = (turn?: GeneralImageFollowupPassTurn) => {
    passes += 1;
    if (turn?.oneCall) oneCallPasses.push(passes);
    return createGeneralImageTaskController(worker, canvas, {
      createTaskId: () => `task-${String(++seq)}`,
      createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
      ...screenControllerPaidOptions(turn),
    });
  };
  const controller = createGeneralImageFollowupController(create, canvas);
  snapshot = () => controller.getSnapshot();
  /** What the paid control beside Start shows just before the click. */
  const shown = () => describePendingPaidAction({
    entry: 'start', allowImageServices: true, perImageMicros: hold, maxCallHoldMicros: hold, selectedCandidateCount: 1,
    view: controller.getSnapshot(), remainingAllowanceMicros: maxImageCostMicros,
  });
  const input = {
    candidateCount: 1 as const, goal: 'Generate realistic contents behind the locker glass.', assets: area ? [sourceAsset, personMask] : [sourceAsset], ...(area ? { areaEdit: true, areaOrigin: 'person' as const } : {}),
    binding: { documentId: 'doc-1', revision: 1, generation: 1 }, sourceKey: 'src-1', sharePreviews: true,
    maxImageCostMicros, maxModelCostMicros: 5_000_000,
  };
  /** What the re-ask's own paid control showed each time a marked-area turn stopped to ask for the whole photo. */
  const reasks: ReturnType<typeof describePendingPaidAction>[] = [];
  // Start, then the person's yes to the whole-photo re-ask when the marked-area turn stops for it.
  const start = async (consent = true, shared: Partial<Parameters<typeof controller.start>[0]> = {}) => {
    await controller.start({ ...input, ...shared });
    const view = controller.getSnapshot();
    if (view.phase !== 'needs-input' || view.question?.text !== PIXEL_LOCK_COPY.wholePhotoHoldHeadline) return;
    reasks.push(describePendingPaidAction({ entry: 'question-answer', allowImageServices: true, perImageMicros: hold, maxCallHoldMicros: hold, view, remainingAllowanceMicros: maxImageCostMicros }));
    if (consent) await controller.answer(PIXEL_LOCK_COPY.wholePhotoHoldOption);
  };
  const reserved = () => vi.mocked(worker.imageEdit).mock.calls.reduce((sum, [request]) => sum + request.maxCostMicros, 0);
  const calls = () => vi.mocked(worker.imageEdit).mock.calls.map(([request]) => request.maxCostMicros);
  return { controller, worker, heldAtSend, shown, start, input, reserved, reasks, calls, empty, oneCallPasses, passes: () => passes };
}




/** What GeneralImageTaskPanel shows beside a control, with the routes it words every control with. */
const shown = (entry: GeneralImagePaidEntryPointId, view: GeneralImageTaskView, remainingAllowanceMicros: number) => describePendingPaidAction({
  entry, allowImageServices: true, perImageMicros: REGIONAL, maxCallHoldMicros: REGIONAL, view, remainingAllowanceMicros,
  startExtraSlots: paidTurnExtraSlots({ assets: [sourceAsset, personMask] }, GENERAL_IMAGE_SCREEN_PAID_ROUTES, true),
  routes: GENERAL_IMAGE_SCREEN_PAID_ROUTES,
});

describe('screens with the near-miss call on: shown equals planned', () => {
  it('the screen routes turn the near-miss call on, and the panel and the controller declare one set of slots', () => {
    expect(GENERAL_IMAGE_SCREEN_PAID_ROUTES.nearMissSecondPaid).toBe('auto');
    expect(paidTurnExtraSlots({ assets: [sourceAsset] }, GENERAL_IMAGE_SCREEN_PAID_ROUTES, true)).toEqual(['near-miss']);
    expect(paidTurnExtraSlots({ assets: [sourceAsset] }, GENERAL_IMAGE_SCREEN_PAID_ROUTES, false)).toEqual([]);
    expect(followupPassExtraSlots(GENERAL_IMAGE_SCREEN_PAID_ROUTES)).toEqual(['near-miss']);
    // 'off' stays reachable, and absent routes mean off.
    expect(followupPassExtraSlots({ nearMissSecondPaid: 'off' })).toEqual([]);
    expect(followupPassExtraSlots(null)).toEqual([]);
    const controller = createGeneralImageTaskController({ status: vi.fn() } as unknown as GeneralImageWorkerPort, {} as never, { ...GENERAL_IMAGE_SCREEN_PAID_ROUTES });
    expect(controller.getSnapshot().paidStartExtraSlots).toEqual(paidTurnExtraSlots(null, GENERAL_IMAGE_SCREEN_PAID_ROUTES, true));
    controller.dispose();
  });

  for (const allowance of [10_000_000, 1_000_000] as const) {
    it(`Start, then a follow-up pass: each control shows the slots its turn plans (${String(allowance)} allowance)`, async () => {
      const f = makeFixture(allowance);
      try {
        const start = shown('start', f.controller.getSnapshot(), allowance);
        await f.start();
        const view = f.controller.getSnapshot();
        expect(['ready', 'partial']).toContain(view.phase);
        // The Start turn declared the panel's slots, and the Start line counted their plan.
        expect(view.paidStartExtraSlots ?? []).toEqual(paidTurnExtraSlots(f.input, GENERAL_IMAGE_SCREEN_PAID_ROUTES, true));
        const startPlanned = plannedExtraSlotHolds({ declared: view.paidStartExtraSlots, firstCallHoldMicros: REGIONAL, maxCallHoldMicros: REGIONAL, headroomMicros: allowance });
        expect(start.tries).toBe(1 + startPlanned.length);
        expect(f.calls().length).toBeGreaterThan(0);
        expect(f.calls().length).toBeLessThanOrEqual(start.tries! + f.reasks.length);
        const remaining = allowance - view.imageCostMicros;
        const chip = shown('followup-chips', view, remaining);
        expect(shown('send', view, remaining)).toEqual(chip);
        expect(shown('canvas-correction', view, remaining)).toEqual(chip);
        const followups = generalImageFollowups(f.controller)!;
        expect(followups.snapshot().count).toBeGreaterThan(0);
        const callsBefore = f.calls().length;
        await followups.send('try again');
        const pass = f.controller.getSnapshot();
        // The follow-up pass declared what the follow-up controls counted, and planned what they showed.
        expect(pass.paidStartExtraSlots ?? []).toEqual(followupPassExtraSlots(GENERAL_IMAGE_SCREEN_PAID_ROUTES));
        const planned = plannedExtraSlotHolds({ declared: pass.paidStartExtraSlots, firstCallHoldMicros: REGIONAL, maxCallHoldMicros: REGIONAL, headroomMicros: remaining });
        expect(chip).toEqual({ images: 1, tries: 1 + planned.length, heldMicros: REGIONAL + planned.reduce((sum, hold) => sum + hold, 0) });
        const passCalls = f.calls().slice(callsBefore);
        expect(passCalls.length).toBeGreaterThan(0);
        expect(passCalls.length).toBeLessThanOrEqual(chip.tries!);
        expect(passCalls.reduce((sum, hold) => sum + hold, 0)).toBeLessThanOrEqual(chip.heldMicros);
      } finally {
        f.controller.dispose();
      }
    });
  }
});

describe('controls whose turn scope is unknown plan beside the regional first hold (review round 1, agy-carbon)', () => {
  it('a follow-up control on a $1.50 service with $0.50 left shows the slot the ledger plans for a marked-area pass', () => {
    const service = 1_500_000, regional = 200_000, remaining = 500_000;
    // What spend.planTurn plans for a follow-up pass beside a marked area: extras beside the regional first hold.
    const ledgerPlan = plannedExtraSlotHolds({ declared: followupPassExtraSlots(GENERAL_IMAGE_SCREEN_PAID_ROUTES), firstCallHoldMicros: regional, maxCallHoldMicros: service, headroomMicros: remaining });
    expect(ledgerPlan).toEqual([200_000]);
    for (const entry of ['followup-chips', 'canvas-correction', 'send', 'retry', 'start-again'] as const) {
      const line = describePendingPaidAction({
        entry, allowImageServices: true, perImageMicros: service, maxCallHoldMicros: service, view: null, remainingAllowanceMicros: remaining,
        startExtraSlots: paidTurnExtraSlots({ assets: [sourceAsset] }, GENERAL_IMAGE_SCREEN_PAID_ROUTES, true),
        routes: GENERAL_IMAGE_SCREEN_PAID_ROUTES, regionalFirstCallHoldMicros: regional,
      });
      expect(line.tries).toBeGreaterThanOrEqual(1 + ledgerPlan.length);
      expect(line.heldMicros).toBeGreaterThanOrEqual(regional + ledgerPlan.reduce((sum, hold) => sum + hold, 0));
    }
    // Start and the Send card know their scope and stay exact: a whole-photo Start plans beside the service hold.
    expect(describePendingPaidAction({
      entry: 'start', allowImageServices: true, perImageMicros: service, maxCallHoldMicros: service, view: null, remainingAllowanceMicros: remaining,
      startExtraSlots: ['near-miss'], routes: GENERAL_IMAGE_SCREEN_PAID_ROUTES, regionalFirstCallHoldMicros: regional,
    })).toEqual({ images: 1, tries: 1, heldMicros: service });
  });
});

describe('screens with the near-miss call on: no turn sends more than its control showed (g-nearmiss review repros)', () => {
  it('review 1 (fable): a follow-up "try again" whose first reply is empty sends and holds no more than the chip showed', async () => {
    const f = makeFixture(10_000_000);
    try {
      await f.start();
      const view = f.controller.getSnapshot();
      expect(['ready', 'partial']).toContain(view.phase);
      const remaining = 10_000_000 - view.imageCostMicros;
      const chip = shown('followup-chips', view, remaining);
      const send = shown('send', view, remaining);
      const callsBefore = f.calls().length;
      f.empty.next = true;
      await generalImageFollowups(f.controller)!.send('try again');
      const passCalls = f.calls().slice(callsBefore);
      const reserved = passCalls.reduce((sum, hold) => sum + hold, 0);
      console.log('follow-up chip', chip, 'pass calls', passCalls);
      // The empty reply's retry takes the near-miss place: two calls, both inside the two tries shown.
      expect(passCalls.length).toBe(2);
      expect(passCalls.length).toBeLessThanOrEqual(chip.tries ?? chip.images);
      expect(reserved).toBeLessThanOrEqual(chip.heldMicros);
      expect(reserved).toBeLessThanOrEqual(send.heldMicros);
    } finally {
      f.controller.dispose();
    }
  });

  it("Ask's composer after a Keep (no paid line of its own) begins a one-call pass with no near-miss slot", async () => {
    const f = makeFixture(10_000_000);
    try {
      await f.start();
      const callsBefore = f.calls().length;
      await generalImageFollowups(f.controller)!.send('try again', true);
      expect(f.oneCallPasses).toEqual([f.passes()]);
      expect(f.controller.getSnapshot().paidStartExtraSlots ?? []).toEqual([]);
      expect(f.calls().length - callsBefore).toBe(1);
    } finally {
      f.controller.dispose();
    }
  });
});
