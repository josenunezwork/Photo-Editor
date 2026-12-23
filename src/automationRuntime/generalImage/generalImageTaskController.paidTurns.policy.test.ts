/**
 * Pins the rule for more than one paid image call in a turn: nothing is sent that was not reserved first, a call
 * after the first must fit an extra slot the paid control showed, a turn never sends more calls or holds more than
 * was shown, and a one-call turn reads as it always did.
 */
import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GeneralImageImageServiceError } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE } from '@/lib/automation/generalImage/approvedReferences';
import { describePendingPaidAction } from '@/lib/automation/generalImage/paidActionDisclosure';
import { declaredExtraPaidSlots, turnMaySendGraphicPrint } from '@/lib/automation/generalImage/paidTurnCalls';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  GENERAL_IMAGE_LIMITS,
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageCanvasPort,
  type GeneralImageModelRequest,
  type GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import { createGeneralImageSpendLedger } from './generalImageSpendLedger';
import { wholePhotoHoldStopChoice } from './generalImageProgramTask';
import { regionalImageDisclosedHoldMicros, wholePhotoMinimumHoldMicros, wholePhotoRoute } from './imageRouteAvailability';
import { createGeneralImageTaskController } from './generalImageTaskController';
import type { GeneralImageTaskControllerOptions } from './generalImageTaskOptions';

/**
 * A route with a reason to ask again, as the graphic retry and a second removal draft have, made greedy: after
 * every reply it asks for another draft, four times in all, and stops only when the paid port refuses.
 */
vi.mock('@/lib/automation/generalImage/sources/generativeSource', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/sources/generativeSource')>();
  const { SourceUnavailableError } = await import('@/lib/automation/generalImage/sources/types');
  const execute: typeof actual.generativeSourcePlugin.execute = async (...args) => {
    printOffered.seen.push(args[4].allowGraphicPrint);
    let draft = await actual.generativeSourcePlugin.execute(...args);
    for (let ask = 1; ask < greedy.asks; ask += 1) {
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

/** Whether each source run of a task was told it may offer a placed graphic to the paid print, as the program task set it. */
const printOffered = { seen: [] as (true | undefined)[] };
/** How often the greedy route above asks in all; 1 leaves the route as it is. */
const greedy = { asks: 4 };
const WHOLE = 1_500_000;
const REGIONAL = 200_000;
const CHARGE = 47_000;
const PROMPT = 'Make locker glass contents realistic';
const sourceAsset: GeneralImageAsset = { id: 'source', name: 'photo.webp', role: 'source', ...encodeGeneralImagePixels(4, 2, new Uint8Array(4 * 2 * 4).fill(120))! };
const maskBytes = new Uint8Array(4 * 2 * 4);
for (let i = 0; i < 4; i += 1) maskBytes.set([255, 255, 255, 255], i * 4);
const personMask: GeneralImageAsset = { id: 'mask', name: 'Marked area', role: 'mask', ...encodeGeneralImagePixels(4, 2, maskBytes)! };
/** The person's graphic, attached and ticked for sending: what makes a turn able to reach the paid print. */
const graphicAsset: GeneralImageAsset = { id: 'graphic-1', name: 'logo.png', role: 'reference', ...encodeGeneralImagePixels(4, 2, new Uint8Array(4 * 2 * 4).fill(200))! };
const approvedGraphic = { assetId: graphicAsset.id, purpose: GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE, disclosed: true as const };
/** A default controller whose turn carries no graphic: a one-call turn. */
const ONE: GeneralImageTaskControllerOptions = {};
/** A default controller (nothing switched on) whose turn carries an approved graphic: it declares the print's retry. */
const RETRY: GeneralImageTaskControllerOptions = {};
/** The same turn as RETRY on a controller with the print switched off. */
const OFF: GeneralImageTaskControllerOptions = { paidGraphicPrint: false };
const carriesGraphic = new WeakSet<object>([RETRY, OFF]);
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
function makeFixture(options: GeneralImageTaskControllerOptions, maxImageCostMicros: number, hold = REGIONAL, area = true, revision = hold < WHOLE ? LOW_CEILING_REVISION : 'gemini-image-jpeg-v4', removal = false, draftFirst = false) {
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
      return { pixels: draft(120 + 20 * edits), summary: `Draft ${String(edits)}`, measurements: {}, chargedMicros: CHARGE, costStatus: 'actual' as const, reservedMicros: request.maxCostMicros };
    }),
    cancel: vi.fn(async () => undefined),
  };
  const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
  let seq = 0;
  const controller = createGeneralImageTaskController(worker, canvas, {
    createTaskId: () => `task-${String(++seq)}`,
    createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
    ...options,
  });
  snapshot = () => controller.getSnapshot();
  const graphic = carriesGraphic.has(options);
  const input = {
    candidateCount: 1 as const, goal: 'Generate realistic contents behind the locker glass.',
    assets: [sourceAsset, ...(area ? [personMask] : []), ...(graphic ? [graphicAsset] : [])], ...(area ? { areaEdit: true, areaOrigin: 'person' as const } : {}),
    ...(graphic ? { approvedImageReferences: [approvedGraphic] } : {}),
    binding: { documentId: 'doc-1', revision: 1, generation: 1 }, sourceKey: 'src-1', sharePreviews: true,
    maxImageCostMicros, maxModelCostMicros: 5_000_000,
  };
  /** What the paid control beside Start shows just before the click: it asks the same question of the input Start sends as the panel does. */
  const shown = () => describePendingPaidAction({
    entry: 'start', allowImageServices: true, perImageMicros: hold, maxCallHoldMicros: hold, selectedCandidateCount: 1,
    view: controller.getSnapshot(), remainingAllowanceMicros: maxImageCostMicros,
    startExtraSlots: declaredExtraPaidSlots({ graphicPrintRetry: turnMaySendGraphicPrint(input) }),
  });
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
  return { controller, worker, heldAtSend, shown, start, input, reserved, reasks };
}


describe('more than one paid image call in a turn', () => {
  it('two paid calls in one turn each reserve their own hold before sending and settle from reported usage', async () => {
    const f = makeFixture(RETRY, 2 * REGIONAL);
    try {
      expect(f.shown()).toEqual({ images: 1, heldMicros: 2 * REGIONAL, tries: 2 });
      await f.start();
      // The route asked four times; the turn sent the two calls that were shown and refused the rest unsent.
      expect(f.worker.imageEdit).toHaveBeenCalledTimes(2);
      expect(f.heldAtSend).toEqual([REGIONAL, REGIONAL]);
      const view = f.controller.getSnapshot();
      expect(view.imageReceipts).toHaveLength(2);
      for (const receipt of view.imageReceipts ?? []) expect(receipt).toMatchObject({ chargedMicros: CHARGE, costStatus: 'actual', reservedMicros: REGIONAL });
      // Unused reservation is released: only the two reported charges remain, nothing is held.
      expect(view.imageCostMicros).toBe(2 * CHARGE);
      expect(view.imageHeldMicros).toBe(0);
      expect(view.pendingPaidTurn).toEqual({ remainingImages: 0, pausedProposalImages: null });
    } finally {
      f.controller.dispose();
    }
  });

  it('plans no extra slot, and refuses the second call unsent, when the allowance cannot cover both holds', async () => {
    const f = makeFixture(RETRY, 2 * REGIONAL - 1);
    try {
      // The route still declares a retry; the allowance covers one try, and the control says so.
      expect(f.shown()).toEqual({ images: 1, heldMicros: REGIONAL, tries: 1 });
      await f.start();
      expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);
      expect(f.controller.getSnapshot()).toMatchObject({ imageCostMicros: CHARGE, imageHeldMicros: 0 });
      expect(f.controller.getSnapshot().imageReceipts).toHaveLength(1);
    } finally {
      f.controller.dispose();
    }
  });

  it('refuses a whole-photo call that tries to use a regional slot, inside the default $2.00 allowance', async () => {
    const f = makeFixture(RETRY, 2_000_000, WHOLE);
    try {
      // Shown: a whole-photo first call and one regional retry, the sum of the two holds.
      expect(f.shown()).toEqual({ images: 1, heldMicros: WHOLE + REGIONAL, tries: 2 });
      const remaining: unknown[] = [];
      const dispose = f.controller.subscribe(() => { remaining.push(f.controller.getSnapshot().pendingPaidTurn); });
      await f.start();
      dispose();
      // The slot was planned and offered while the first call was out.
      expect(remaining).toContainEqual({ remainingImages: 1, pausedProposalImages: null, remainingExtraHolds: [REGIONAL] });
      // The greedy route's second call is another whole-photo call: $1.50 does not fit the $0.20 slot.
      expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);
      expect(f.reserved()).toBe(WHOLE);
      expect(f.controller.getSnapshot()).toMatchObject({ imageCostMicros: CHARGE, imageHeldMicros: 0 });
    } finally {
      f.controller.dispose();
    }
  });

  it.each([
    ['no declared slot', ONE, REGIONAL, 10_000_000],
    ['a regional retry slot', RETRY, REGIONAL, 10_000_000],
    ['a regional retry slot, whole-photo service, default allowance', RETRY, WHOLE, 2_000_000],
  ] as const)('never sends more calls or reserves more than the control showed before Start (%s)', async (_name, options, hold, allowance) => {
    const f = makeFixture(options, allowance, hold);
    try {
      const shown = f.shown();
      if (options === ONE) expect(shown).toEqual({ images: 1, heldMicros: hold });
      await f.start();
      const calls = vi.mocked(f.worker.imageEdit).mock.calls.length;
      expect(calls).toBeGreaterThan(0);
      expect(calls).toBeLessThanOrEqual(shown.tries ?? shown.images);
      expect(f.reserved()).toBeLessThanOrEqual(shown.heldMicros);
    } finally {
      f.controller.dispose();
    }
  });

  it('a charged empty reply does not buy an extra call in a turn shown as "up to 2 tries"', async () => {
    const f = makeFixture(RETRY, 10_000_000);
    const usage = { textInputTokens: 126, imageInputTokens: 2240, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 0 };
    let calls = 0;
    vi.mocked(f.worker.imageEdit).mockImplementation(async request => {
      calls += 1;
      // Every other reply is charged and carries no image: the one case that used to give its place back.
      if (calls % 2 === 1) {
        throw new GeneralImageImageServiceError('invalid', 'sent', { revision: 'general-image-response-diagnostic-v1', reason: 'response-envelope', finishReason: 'INCOMPLETE' },
          undefined, { chargedMicros: 15_077, costStatus: 'actual', reservedMicros: request.maxCostMicros, usage });
      }
      return { pixels: draft(160), summary: 'Recovered draft', measurements: {}, chargedMicros: CHARGE, costStatus: 'actual', reservedMicros: request.maxCostMicros };
    });
    try {
      const shown = f.shown();
      expect(shown).toMatchObject({ images: 1, tries: 2 });
      await f.start();
      // Empty, then its retry in the second shown slot. Without the rule the greedy route gets empty, retry, empty, retry.
      expect(calls).toBe(2);
      expect(f.reserved()).toBeLessThanOrEqual(shown.heldMicros);
      const view = f.controller.getSnapshot();
      expect(view.imageReceipts).toHaveLength(2);
      expect(view.imageCostMicros).toBe(15_077 + CHARGE);
      expect(view.pendingPaidTurn?.remainingImages).toBe(0);
    } finally {
      f.controller.dispose();
    }
  });

  it('plans extra calls on a shared allowance from the worker ledger, not from this task alone', async () => {
    for (const [sharedRemaining, expectedCalls] of [[2 * REGIONAL, 2], [2 * REGIONAL - 1, 1]] as const) {
      const f = makeFixture(RETRY, 10_000_000);
      // Other tasks of the same assignment already spent most of it; only the worker's ledger knows.
      f.worker.spendLedger = vi.fn<NonNullable<GeneralImageWorkerPort['spendLedger']>>(async id => ({
        version: GENERAL_IMAGE_PROTOCOL, unconfirmed: [],
        assignment: { assignmentId: id!, allowanceMicros: 10_000_000, settledMicros: 10_000_000 - sharedRemaining, heldMicros: 0, unconfirmedMicros: 0, remainingMicros: sharedRemaining, calls: [] },
      }));
      try {
        await f.start(true, { assignmentId: 'shared-1', assignmentAllowanceMicros: 10_000_000, assignmentModelAllowanceMicros: 5_000_000, assignmentTotalAllowanceMicros: 15_000_000 });
        expect(f.worker.imageEdit).toHaveBeenCalledTimes(expectedCalls);
      } finally {
        f.controller.dispose();
      }
    }
  });

  it('shows the sum of the slot holds, and a correction as one image', async () => {
    const f = makeFixture(RETRY, 10_000_000, WHOLE);
    try {
      // Before the first Start the controller has declared nothing: the line beside Start reads the form.
      expect(Object.hasOwn(f.controller.getSnapshot(), 'paidStartExtraSlots')).toBe(false);
      const formSlots = ['regional'] as const;
      const shown = (entry: 'send-card' | 'continue' | 'canvas-correction', remainingAllowanceMicros: number | null, perImageMicros = WHOLE, startExtraSlots: readonly 'regional'[] | undefined = formSlots) => describePendingPaidAction({
        entry, allowImageServices: true, perImageMicros, maxCallHoldMicros: WHOLE, view: f.controller.getSnapshot(), remainingAllowanceMicros, ...(startExtraSlots ? { startExtraSlots } : {}),
      });
      expect(shown('send-card', 2_000_000)).toEqual({ images: 1, heldMicros: WHOLE + REGIONAL, tries: 2 });
      expect(shown('send-card', WHOLE + REGIONAL - 1)).toEqual({ images: 1, heldMicros: WHOLE, tries: 1 });
      // A marked area lowers the first call's hold, not the slot's.
      expect(shown('send-card', 2_000_000, 150_000)).toEqual({ images: 1, heldMicros: 150_000 + REGIONAL, tries: 2 });
      // The same form with the graphic taken out is a one-call turn.
      expect(shown('send-card', 2_000_000, WHOLE, [])).toEqual({ images: 1, heldMicros: WHOLE });
      await f.start();
      // The started task carries what its own turn declared; the lines of that task read it without the form.
      expect(f.controller.getSnapshot().paidStartExtraSlots).toEqual(['regional']);
      expect(shown('continue', 2_000_000, WHOLE, undefined)).toEqual({ images: 1, heldMicros: WHOLE + REGIONAL, tries: 2 });
      // A line that begins a turn from the task never shows fewer tries than the task declared, whatever the form says now.
      expect(shown('continue', 2_000_000, WHOLE, [])).toEqual({ images: 1, heldMicros: WHOLE + REGIONAL, tries: 2 });
      // Start itself is begun with the form: without the graphic it is a one-call turn again.
      expect(shown('send-card', 2_000_000, WHOLE, [])).toEqual({ images: 1, heldMicros: WHOLE });
      expect(shown('canvas-correction', 2_000_000)).toEqual({ images: 1, heldMicros: WHOLE });
    } finally {
      f.controller.dispose();
    }
  });

  it('declares the retry only for a turn that carries an approved graphic, and never when the print is switched off', async () => {
    // Default controller, graphic attached but not ticked for sending: the print cannot be sent, so no retry is declared.
    const unticked = makeFixture(ONE, 10_000_000);
    try {
      await unticked.start(true, { assets: [...unticked.input.assets, graphicAsset] });
      expect(unticked.worker.imageEdit).toHaveBeenCalledTimes(1);
      expect(Object.hasOwn(unticked.controller.getSnapshot(), 'paidStartExtraSlots')).toBe(false);
    } finally {
      unticked.controller.dispose();
    }
    // Print switched off, approved graphic: one call, no declared slot.
    const off = makeFixture(OFF, 10_000_000);
    try {
      await off.start();
      expect(off.worker.imageEdit).toHaveBeenCalledTimes(1);
      expect(Object.hasOwn(off.controller.getSnapshot(), 'paidStartExtraSlots')).toBe(false);
    } finally {
      off.controller.dispose();
    }
    // A graphic turn followed by a turn without one on the same controller: the second is a one-call turn again.
    const both = makeFixture(RETRY, 10_000_000);
    try {
      await both.start();
      expect(both.worker.imageEdit).toHaveBeenCalledTimes(2);
      await both.start(true, { approvedImageReferences: [], assets: both.input.assets.filter(asset => asset.role !== 'reference') });
      expect(Object.hasOwn(both.controller.getSnapshot(), 'paidStartExtraSlots')).toBe(false);
      expect(both.worker.imageEdit).toHaveBeenCalledTimes(3);
    } finally {
      both.controller.dispose();
    }
  });

  it('offers the print to a task\'s sources unless the controller was created with it switched off', async () => {
    // The declared retry and the print itself read the same option; a task that declared "up to 2 tries" while its
    // sources were never offered the print would show a try it cannot make.
    for (const [options, offered] of [[RETRY, true], [ONE, true], [OFF, undefined]] as const) {
      printOffered.seen = [];
      const f = makeFixture(options, 10_000_000);
      try {
        await f.start();
        expect(printOffered.seen.length).toBeGreaterThan(0);
        expect(new Set(printOffered.seen)).toEqual(new Set([offered]));
      } finally {
        f.controller.dispose();
      }
    }
    // Asked for by name it is on, as absent is.
    printOffered.seen = [];
    const named = makeFixture({ paidGraphicPrint: true }, 10_000_000);
    try {
      await named.start();
      expect(new Set(printOffered.seen)).toEqual(new Set([true]));
    } finally {
      named.controller.dispose();
    }
  });

  it('shows the 2K regional hold wherever a regional call may reserve it', () => {
    const service = (executionRevision: string, maxCostMicrosPerCall = WHOLE) => ({ provider: 'gemini', model: 'm', maxCostMicrosPerCall, executionRevision });
    // Fixed 1K: $0.15. Fixed 2K, and automatic size (a long crop steps up and reserves $0.20): $0.20.
    expect(regionalImageDisclosedHoldMicros(service('gemini-image-jpeg-v4'))).toBe(150_000);
    expect(regionalImageDisclosedHoldMicros(service('gemini-image-2k-v4'))).toBe(200_000);
    expect(regionalImageDisclosedHoldMicros(service('gemini-image-jpeg-full-frame-auto-v4'))).toBe(200_000);
    expect(regionalImageDisclosedHoldMicros(service('gemini-image-jpeg-full-frame-auto-v4-nb3-v1-mask-v1'))).toBe(200_000);
    expect(regionalImageDisclosedHoldMicros(service('gemini-image-jpeg-full-frame-auto-v4', 120_000))).toBe(120_000);
    expect(regionalImageDisclosedHoldMicros({ ...service('gemini-image-jpeg-full-frame-auto-v4'), provider: 'openai' })).toBe(150_000);
  });

  it('a marked-area turn that needs the whole photo stops and asks under the true line, and sends only on a yes', async () => {
    // Start beside the marked area showed $0.15; the plan's whole-photo call would reserve $1.50.
    const f = makeFixture(ONE, 2_000_000, WHOLE);
    try {
      await f.start(false);
      const paused = f.controller.getSnapshot();
      expect(f.worker.imageEdit).not.toHaveBeenCalled();
      expect(paused).toMatchObject({ phase: 'needs-input', imageCostMicros: 0, imageHeldMicros: 0 });
      // Two choices: the yes, and, with no draft made yet, leaving the photo.
      expect(paused.question).toEqual({ text: PIXEL_LOCK_COPY.wholePhotoHoldHeadline, detail: PIXEL_LOCK_COPY.wholePhotoHoldBody,
        options: [PIXEL_LOCK_COPY.wholePhotoHoldOption, PIXEL_LOCK_COPY.wholePhotoHoldLeaveOption] });
      expect(paused.error).toBeNull();
      // The re-ask's own control shows the true line: one image at the service's hold.
      expect(f.reasks).toEqual([{ images: 1, heldMicros: WHOLE }]);
      // A choice the stop did not offer does nothing.
      await f.controller.answer(PIXEL_LOCK_COPY.wholePhotoHoldKeepOption);
      expect(f.controller.getSnapshot().question).toEqual(paused.question);
      await f.controller.answer(PIXEL_LOCK_COPY.wholePhotoHoldOption);
      expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);
      expect(f.reserved()).toBe(WHOLE);
      expect(f.controller.getSnapshot()).toMatchObject({ imageCostMicros: CHARGE, imageHeldMicros: 0 });
      // A new Start is shown the marked-area line again, so it asks again.
      await f.controller.start(f.input);
      expect(f.controller.getSnapshot().question?.text).toBe(PIXEL_LOCK_COPY.wholePhotoHoldHeadline);
      expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);
    } finally {
      f.controller.dispose();
    }
  });

  it('a Send or Resume the controller refuses is not a yes to the larger hold', async () => {
    const f = makeFixture(ONE, 2_000_000, WHOLE);
    const plan = vi.mocked(f.worker.propose).getMockImplementation()!;
    let release!: () => void;
    const planning = new Promise<void>(resolve => { release = resolve; });
    let reached!: () => void;
    const planReached = new Promise<void>(resolve => { reached = resolve; });
    vi.mocked(f.worker.propose).mockImplementationOnce(async (request, signal) => { reached(); await planning; return plan(request, signal); });
    try {
      const turn = f.start(false);
      await planReached;
      // While the planner works: a direction too long to accept, and a Resume with nothing held.
      expect(f.controller.steer('x'.repeat(GENERAL_IMAGE_LIMITS.maxGoalCharacters + 1))).toBe('refused');
      await f.controller.resume();
      release();
      await turn;
      expect(f.controller.getSnapshot().question?.text).toBe(PIXEL_LOCK_COPY.wholePhotoHoldHeadline);
      expect(f.worker.imageEdit).not.toHaveBeenCalled();
    } finally {
      release();
      f.controller.dispose();
    }
  });

  it('a Gemini recipient whose per-image ceiling is below the whole-photo minimum is never asked for one: no stop, nothing reserved or sent', async () => {
    const service = (executionRevision: string, provider = 'gemini') => ({ provider, model: 'm', maxCostMicrosPerCall: 500_000, executionRevision });
    expect(wholePhotoMinimumHoldMicros(service('gemini-image-jpeg-v4-nb3-v2'))).toBe(1_500_000);
    expect(wholePhotoMinimumHoldMicros(service('gemini-image-jpeg-v4-lite-v1'))).toBe(300_000);
    expect(wholePhotoMinimumHoldMicros(service('gemini-image-jpeg-v4-route-lite-first-v1'))).toBeNull();
    expect(wholePhotoMinimumHoldMicros(service('x', 'openai'))).toBeNull();
    const f = makeFixture(ONE, 2_000_000, 500_000, true, 'gemini-image-jpeg-v4');
    try {
      await f.start(false);
      const ended = f.controller.getSnapshot();
      expect(ended.question).toBeNull();
      expect(ended).toMatchObject({ imageCostMicros: 0, imageHeldMicros: 0 });
      expect(['unsupported', 'failed', 'partial']).toContain(ended.phase);
      expect(f.worker.imageEdit).not.toHaveBeenCalled();
    } finally {
      f.controller.dispose();
    }
  });

  it('leaving the photo at the whole-photo stop ends the turn cleanly, sends nothing and agrees to no larger hold', async () => {
    const f = makeFixture(ONE, 2_000_000, WHOLE);
    try {
      await f.start(false);
      await f.controller.answer(PIXEL_LOCK_COPY.wholePhotoHoldLeaveOption);
      const ended = f.controller.getSnapshot();
      expect(ended).toMatchObject({ phase: 'unsupported', question: null, error: null, summary: PIXEL_LOCK_COPY.wholePhotoHoldLeftNote, imageCostMicros: 0, imageHeldMicros: 0 });
      expect(f.worker.imageEdit).not.toHaveBeenCalled();
      // The no is not a yes: the next Start beside the marked area stops again.
      await f.controller.start(f.input);
      expect(f.controller.getSnapshot().question?.text).toBe(PIXEL_LOCK_COPY.wholePhotoHoldHeadline);
      expect(f.worker.imageEdit).not.toHaveBeenCalled();
    } finally {
      f.controller.dispose();
    }
  });

  it('a correction after leaving the photo stops again: the no agreed to no larger hold', async () => {
    const f = makeFixture(ONE, 2_000_000, WHOLE);
    try {
      await f.start(false);
      await f.controller.answer(PIXEL_LOCK_COPY.wholePhotoHoldLeaveOption);
      expect(f.controller.getSnapshot().phase).toBe('unsupported');
      // Same task, same marked area: only the stop's own yes lets the whole photo go.
      const plan = vi.mocked(f.worker.propose).getMockImplementation()!;
      vi.mocked(f.worker.propose).mockImplementation(async (request, signal) => request.layerProgram?.mode !== 'diff' ? plan(request, signal)
        : generalImageTestTurn(request, {
          kind: 'layer-program-diff', queries: [], removeLayerIds: ['l-1'], reframe: null, keepReframe: true, upsertPost: [], summary: 'Paid edit, redder',
          intent: [{ id: 'int-2', say: PROMPT, layerId: 'l-2' }],
          upsertPre: [{ id: 'l-2', kind: 'patch', where: { part: 'whole-photo' }, source: { generative: { prompt: `${PROMPT} Deeper red.`, refs: [] } }, detail: 'none' }],
        }));
      expect(f.controller.steer('Generate a deeper red apple here')).toBe('started');
      await vi.waitFor(() => expect(f.controller.getSnapshot().phase).toBe('needs-input'));
      expect(f.controller.getSnapshot().question?.text).toBe(PIXEL_LOCK_COPY.wholePhotoHoldHeadline);
      expect(f.controller.getSnapshot()).toMatchObject({ imageCostMicros: 0, imageHeldMicros: 0 });
      expect(f.worker.imageEdit).not.toHaveBeenCalled();
    } finally {
      f.controller.dispose();
    }
  });

  it('nothing typed answers the whole-photo stop: only its own choices do', async () => {
    const f = makeFixture(ONE, 2_000_000, WHOLE);
    try {
      await f.start(false);
      const stopped = f.controller.getSnapshot();
      for (const typed of ['yes', 'Send it', PIXEL_LOCK_COPY.wholePhotoHoldOption.toLowerCase(), PIXEL_LOCK_COPY.wholePhotoHoldKeepOption]) {
        await f.controller.answer(typed);
        expect(f.controller.getSnapshot()).toMatchObject({ phase: 'needs-input', question: stopped.question, imageHeldMicros: 0 });
      }
      expect(f.worker.imageEdit).not.toHaveBeenCalled();
      // The stop is still live: its own yes sends.
      await f.controller.answer(PIXEL_LOCK_COPY.wholePhotoHoldOption);
      expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);
    } finally {
      f.controller.dispose();
    }
  });

  describe('the second choice at the whole-photo stop', () => {
    // No natural turn of the fixture reaches the stop holding a draft (see the next test), so the choice is built directly.
    it('keeps the held draft by its id and does not end the turn as left', async () => {
      const deliver = vi.fn(async () => true), leave = vi.fn();
      const choice = wholePhotoHoldStopChoice('candidate-7', { current: () => true, deliver, leave });
      expect(choice.options).toEqual([PIXEL_LOCK_COPY.wholePhotoHoldOption, PIXEL_LOCK_COPY.wholePhotoHoldKeepOption]);
      await choice.end();
      expect(deliver).toHaveBeenCalledExactlyOnceWith('candidate-7', PIXEL_LOCK_COPY.wholePhotoHoldKeptNote);
      expect(leave).not.toHaveBeenCalled();
    });
    it('falls through to leaving the photo when the draft cannot be delivered', async () => {
      const deliver = vi.fn(async () => false), leave = vi.fn();
      await wholePhotoHoldStopChoice('candidate-7', { current: () => true, deliver, leave }).end();
      expect(deliver).toHaveBeenCalledTimes(1);
      expect(leave).toHaveBeenCalledExactlyOnceWith(PIXEL_LOCK_COPY.wholePhotoHoldLeftNote);
    });
    it('offers Leave, and delivers nothing, when no draft is held; a superseded run does neither', async () => {
      const deliver = vi.fn(async () => true), leave = vi.fn();
      const none = wholePhotoHoldStopChoice(null, { current: () => true, deliver, leave });
      expect(none.options).toEqual([PIXEL_LOCK_COPY.wholePhotoHoldOption, PIXEL_LOCK_COPY.wholePhotoHoldLeaveOption]);
      await none.end();
      expect(deliver).not.toHaveBeenCalled();
      expect(leave).toHaveBeenCalledExactlyOnceWith(PIXEL_LOCK_COPY.wholePhotoHoldLeftNote);
      leave.mockClear();
      await wholePhotoHoldStopChoice('candidate-7', { current: () => false, deliver, leave }).end();
      expect(deliver).not.toHaveBeenCalled();
      expect(leave).not.toHaveBeenCalled();
    });
  });

  it('a turn that drafted on device and whose repair asks for the whole photo keeps its draft: no stop, nothing sent', async () => {
    // Automatic repairs never send a paid call, so this turn does not reach the whole-photo stop; its draft is delivered.
    const f = makeFixture(ONE, 2_000_000, WHOLE, true, 'gemini-image-jpeg-v4', false, true);
    try {
      await f.start(false);
      const ended = f.controller.getSnapshot();
      expect(vi.mocked(f.worker.propose).mock.calls.map(([request]) => request.layerProgram?.mode)).toContain('repair');
      expect(ended).toMatchObject({ phase: 'partial', question: null, imageCostMicros: 0, imageHeldMicros: 0 });
      expect(ended.candidates.length).toBeGreaterThan(0);
      expect(ended.selectedCandidateId).not.toBeNull();
      expect(ended.delivery).not.toBeNull();
      expect(f.reasks).toEqual([]);
      expect(f.worker.imageEdit).not.toHaveBeenCalled();
    } finally {
      f.controller.dispose();
    }
  });

  it('holds a regional first call to the amount the control beside a marked area showed', async () => {
    // The service holds $1.50 for a whole photo; a crop-only call to this fixed-1K recipient reserves $0.15, as shown.
    const sent = async () => {
      const f = makeFixture(ONE, 2_000_000, WHOLE, true, 'gemini-image-jpeg-v4', true);
      try {
        await f.start();
        const calls = vi.mocked(f.worker.imageEdit).mock.calls.map(([request]) => [request.cropOnly, request.maxCostMicros]);
        return { calls, view: f.controller.getSnapshot() };
      } finally {
        f.controller.dispose();
      }
    };
    expect((await sent()).calls).toEqual([[true, 150_000]]);
    // Had the control shown a cent less than the call reserves, the call is refused unsent and nothing is held.
    shownRegional.override = 149_999;
    try {
      const refusedTurn = await sent();
      expect(refusedTurn.calls).toEqual([]);
      expect(refusedTurn.view).toMatchObject({ imageCostMicros: 0, imageHeldMicros: 0, pendingPaidTurn: { remainingImages: 1, pausedProposalImages: null } });
    } finally {
      shownRegional.override = null;
    }
  });

  it('a controller with no declared slot carries no new view field, so its paid control is unchanged', async () => {
    const f = makeFixture(ONE, 10_000_000, WHOLE);
    try {
      expect(Object.hasOwn(f.controller.getSnapshot(), 'paidStartExtraSlots')).toBe(false);
      for (const remainingAllowanceMicros of [0, WHOLE - 1, WHOLE, 10 * WHOLE, null]) {
        expect(describePendingPaidAction({ entry: 'start', allowImageServices: true, perImageMicros: WHOLE, maxCallHoldMicros: WHOLE, view: f.controller.getSnapshot(), remainingAllowanceMicros }))
          .toEqual({ images: 1, heldMicros: WHOLE });
      }
      await f.start();
      expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);
      expect(f.controller.getSnapshot().pendingPaidTurn).toEqual({ remainingImages: 0, pausedProposalImages: null });
      expect(Object.hasOwn(f.controller.getSnapshot(), 'paidStartExtraSlots')).toBe(false);
    } finally {
      f.controller.dispose();
    }
  });
});

describe('the reservation point', () => {
  function makeLedger() {
    const imageEdit = vi.fn(async (request: { maxCostMicros: number }) => ({
      pixels: draft(130), summary: 'Edited.', measurements: {}, chargedMicros: CHARGE, costStatus: 'actual' as const, reservedMicros: request.maxCostMicros,
    }));
    const f = makeFixture(ONE, 10_000_000);
    let view = { ...f.controller.getSnapshot(), assignmentId: 'assignment-1', taskId: 'task-1' };
    const spend = createGeneralImageSpendLedger({ ...f.worker, imageEdit }, {
      view: () => view,
      set: partial => { view = { ...view, ...partial, assignmentId: 'assignment-1', taskId: 'task-1' }; },
      disposed: () => false, hasSharedAllowance: () => false, now: Date.now, journal: vi.fn(),
    });
    const dispatch = (maxCostMicros: number, cropOnly = false) => spend.dispatchImageEdit({
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, prompt: 'Edit.', source: sourceAsset, mask: personMask, maxCostMicros, ...(cropOnly ? { cropOnly } : {}),
    }, { signal: new AbortController().signal, live: () => true, begin: vi.fn(), end: vi.fn(), onDelivered: result => result.pixels });
    const dispose = () => { spend.dispose(); f.controller.dispose(); };
    return { spend, imageEdit, dispatch, dispose };
  }
  const refused = { sourceKind: 'source:generative' };

  it('refuses, unsent and unreserved, a later call that fits no free slot even when no route asked first', async () => {
    const l = makeLedger();
    try {
      l.spend.startAssignment(10_000_000, false, ['regional']);
      l.spend.planTurn(WHOLE, 2_000_000);
      expect(l.spend.pendingPaidTurn()).toEqual({ remainingImages: 2, pausedProposalImages: null, remainingExtraHolds: [REGIONAL] });
      await l.dispatch(WHOLE);
      // A second whole-photo call does not fit the regional slot; a regional one does; then nothing is left.
      await expect(l.dispatch(WHOLE)).rejects.toMatchObject(refused);
      await expect(l.dispatch(REGIONAL + 1)).rejects.toMatchObject(refused);
      expect(l.spend.state).toMatchObject({ imageHeldMicros: 0, assignmentSettled: CHARGE, turnPaidImageCalls: 1, taskImageCalls: 1 });
      await l.dispatch(150_000);
      await expect(l.dispatch(150_000)).rejects.toMatchObject(refused);
      expect(l.imageEdit.mock.calls.map(([request]) => request.maxCostMicros)).toEqual([WHOLE, 150_000]);
      expect(l.spend.pendingPaidTurn()).toEqual({ remainingImages: 0, pausedProposalImages: null });
    } finally {
      l.dispose();
    }
  });

  it('marks a refusal that follows a charged reply, and no other refusal', async () => {
    const l = makeLedger();
    try {
      l.spend.startAssignment(10_000_000, false, ['regional']);
      l.spend.planTurn(REGIONAL, 2_000_000);
      // A reply came back, was charged, and the service refused it (a print larger than its outline).
      l.imageEdit.mockImplementationOnce(async request => {
        throw new GeneralImageImageServiceError('invalid', 'sent', undefined, 'boundary-spill-rejected', { chargedMicros: CHARGE, costStatus: 'actual', reservedMicros: request.maxCostMicros });
      });
      const charged = await l.dispatch(150_000, true).catch((error: unknown) => error) as { sourceKind: string; replyCharged?: true; replyRefusal?: string };
      expect(charged).toMatchObject(refused);
      expect(charged.replyCharged).toBe(true);
      // The service's reason rides along, so the print can tell an outgrown outline from any other refusal.
      expect(charged.replyRefusal).toBe('boundary-spill-rejected');
      expect(Object.keys(charged)).toEqual(expect.not.arrayContaining(['replyCharged', 'replyRefusal']));
      expect(l.spend.state.assignmentSettled).toBe(CHARGE);
      // The retry slot is still there for the one further try; after it nothing is, and that refusal was never sent.
      // Another reason is passed on as it is; it is the print, not the ledger, that decides what earns a retry.
      l.imageEdit.mockImplementationOnce(async request => {
        throw new GeneralImageImageServiceError('invalid', 'sent', undefined, 'overlay-structure-changed', { chargedMicros: CHARGE, costStatus: 'actual', reservedMicros: request.maxCostMicros });
      });
      const other = await l.dispatch(150_000, true).catch((error: unknown) => error) as { replyCharged?: true; replyRefusal?: string };
      expect(other.replyCharged).toBe(true);
      expect(other.replyRefusal).toBe('overlay-structure-changed');
      const unsent = await l.dispatch(150_000, true).catch((error: unknown) => error) as { sourceKind: string; replyCharged?: true };
      expect(unsent).toMatchObject(refused);
      expect(unsent.replyCharged).toBeUndefined();
      expect(l.imageEdit).toHaveBeenCalledTimes(2);
    } finally {
      l.dispose();
    }
  });

  it('keeps a declared slot unusable until it is planned, and never adds one afterwards', async () => {
    const l = makeLedger();
    try {
      l.spend.startAssignment(10_000_000, false, ['regional', 'regional']);
      expect(l.spend.pendingPaidTurn()).toEqual({ remainingImages: 1, pausedProposalImages: null });
      l.spend.planTurn(null, 10_000_000);
      expect(l.spend.state.turnPaidImageCallLimit).toBe(1);
      l.spend.planTurn(WHOLE, WHOLE + REGIONAL);
      expect(l.spend.state.turnFreeExtraHolds).toEqual([REGIONAL]);
      // More room later does not bring the dropped slot back; less room drops what is left.
      l.spend.planTurn(WHOLE, 10_000_000);
      expect(l.spend.state.turnFreeExtraHolds).toEqual([REGIONAL]);
      await l.dispatch(WHOLE);
      l.spend.planTurn(WHOLE, 0);
      l.spend.planTurn(WHOLE, 10_000_000);
      expect(l.spend.state.turnFreeExtraHolds).toEqual([REGIONAL]);
      await l.dispatch(REGIONAL);
      await expect(l.dispatch(1)).rejects.toMatchObject(refused);
      expect(l.imageEdit).toHaveBeenCalledTimes(2);
      // A one-call turn (a correction, a repair) has no slot to plan.
      l.spend.startTurn(1);
      l.spend.planTurn(WHOLE, 10_000_000);
      expect(l.spend.pendingPaidTurn()).toEqual({ remainingImages: 1, pausedProposalImages: null });
    } finally {
      l.dispose();
    }
  });

  it('refuses, unsent and unreserved, a first call that would hold more than was shown for it', async () => {
    const l = makeLedger();
    try {
      l.spend.startAssignment(10_000_000, false, ['regional']);
      // Shown beside a marked area: a first call at $0.15 and a $0.20 retry; the service holds $1.50 for a whole photo.
      l.spend.planTurn(WHOLE, 2_000_000, 150_000);
      expect(l.spend.turnSlots()).toEqual({ firstFree: true, freeExtraHolds: [REGIONAL], firstHoldMicros: 150_000 });
      // A whole-photo call, and a crop that stepped up to $0.20, take neither the first place nor the retry's.
      await expect(l.dispatch(WHOLE)).rejects.toMatchObject(refused);
      await expect(l.dispatch(REGIONAL, true)).rejects.toMatchObject(refused);
      await expect(l.dispatch(150_001, true)).rejects.toMatchObject(refused);
      expect(l.imageEdit).not.toHaveBeenCalled();
      expect(l.spend.state).toMatchObject({ imageHeldMicros: 0, taskImageCeilings: 0, turnPaidImageCalls: 0, taskImageCalls: 0 });
      expect(l.spend.pendingPaidTurn()).toEqual({ remainingImages: 2, pausedProposalImages: null, remainingExtraHolds: [REGIONAL] });
      await l.dispatch(150_000, true);
      await l.dispatch(REGIONAL, true);
      expect(l.imageEdit.mock.calls.map(([request]) => request.maxCostMicros)).toEqual([150_000, REGIONAL]);
      // A later plan never raises what the first call may hold; only the person's consent to a larger line does.
      l.spend.startTurn(1);
      expect(l.spend.turnSlots().firstHoldMicros).toBeNull();
      l.spend.planTurn(WHOLE, 2_000_000, 150_000);
      l.spend.planTurn(WHOLE, 2_000_000, REGIONAL);
      expect(l.spend.turnSlots().firstHoldMicros).toBe(150_000);
      await expect(l.dispatch(WHOLE)).rejects.toMatchObject(refused);
      l.spend.agreeFirstCallHold(WHOLE);
      await l.dispatch(WHOLE);
      // Consent given after the first call is out changes nothing: later calls fit an extra slot or are refused.
      l.spend.agreeFirstCallHold(10 * WHOLE);
      await expect(l.dispatch(150_000, true)).rejects.toMatchObject(refused);
    } finally {
      l.dispose();
    }
  });

  it('a turn shown the service\'s own hold is never stopped by a hold the service raised between two runs', async () => {
    const l = makeLedger();
    try {
      l.spend.startAssignment(10_000_000, false);
      // No marked area: the control showed the service's hold, so no smaller amount is recorded.
      l.spend.planTurn(REGIONAL, 2_000_000);
      expect(l.spend.turnSlots().firstHoldMicros).toBeNull();
      // The same turn runs again after the service's per-call hold rose.
      l.spend.planTurn(WHOLE, 2_000_000);
      expect(l.spend.turnSlots().firstHoldMicros).toBeNull();
      await l.dispatch(WHOLE);
      // A turn that was shown a smaller amount keeps it when a later run passes none.
      l.spend.startTurn(1);
      l.spend.planTurn(WHOLE, 2_000_000, 150_000);
      l.spend.planTurn(WHOLE, 2_000_000);
      expect(l.spend.turnSlots().firstHoldMicros).toBe(150_000);
    } finally {
      l.dispose();
    }
  });

  it('a never-sent call answered after the next turn began frees nothing in that turn', async () => {
    const l = makeLedger();
    try {
      l.spend.startAssignment(10_000_000, false, ['regional']);
      l.spend.planTurn(WHOLE, 2_000_000);
      await l.dispatch(WHOLE);
      // The retry is refused unsent, but only after a correction has started a one-call turn.
      l.imageEdit.mockImplementationOnce(async () => {
        l.spend.startTurn(1);
        throw new GeneralImageImageServiceError('unknown', 'notSent');
      });
      await expect(l.dispatch(150_000)).rejects.toBeInstanceOf(GeneralImageImageServiceError);
      expect(l.spend.pendingPaidTurn()).toEqual({ remainingImages: 1, pausedProposalImages: null });
      expect(l.spend.turnSlots()).toEqual({ firstFree: true, freeExtraHolds: [], firstHoldMicros: null });
      await l.dispatch(WHOLE);
      await expect(l.dispatch(150_000)).rejects.toMatchObject(refused);
    } finally {
      l.dispose();
    }
  });

  it('gives an empty reply\'s place back once, and only in a one-call turn', async () => {
    const l = makeLedger();
    try {
      l.spend.startAssignment(10_000_000, false, ['regional']);
      l.spend.planTurn(WHOLE, 2_000_000);
      await l.dispatch(WHOLE);
      expect(l.spend.releaseTurnPaidCallSlot()).toBe(false);
      expect(l.spend.state.turnPaidImageCalls).toBe(1);
      l.spend.startTurn(1);
      await l.dispatch(WHOLE);
      expect(l.spend.releaseTurnPaidCallSlot()).toBe(true);
      await l.dispatch(WHOLE);
      expect(l.spend.releaseTurnPaidCallSlot()).toBe(false);
      await expect(l.dispatch(WHOLE)).rejects.toMatchObject(refused);
      expect(l.imageEdit).toHaveBeenCalledTimes(3);
    } finally {
      l.dispose();
    }
  });
});

describe('the Send card’s separate-click sentence', () => {
  const CAPS = [500_000, 200_001, 200_000, 180_000, 150_001, 150_000, 100_000];
  it.each(CAPS)('is promised only when no call of a marked-area turn can send the whole photo unasked (cap %i)', async cap => {
    // A turn whose first call is already the whole photo, and one that sends a crop first, then the whole photo, and has
    // the second call place a ticked reference adds.
    const outcomes: { asked: boolean; wholeSent: boolean }[] = [];
    for (const cropFirst of [false, true]) {
      const f = makeFixture(cropFirst ? RETRY : ONE, 2_000_000, cap);
      if (cropFirst) {
        greedy.asks = 1;
        vi.mocked(f.worker.propose).mockImplementation(async request => request.layerProgram?.mode === 'review'
          ? generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Done.' })
          : generalImageTestTurn(request, {
            kind: 'layer-program-plan', queries: [], reframe: null, post: [], summary: 'Crop, then whole',
            intent: [{ id: 'int-1', say: PROMPT, layerId: 'l-2' }],
            pre: [
              { id: 'l-1', kind: 'patch', where: { part: 'whole-photo' }, source: { generative: { prompt: 'Remove the cable', refs: [], kind: 'remove' } }, detail: 'none' },
              { id: 'l-2', kind: 'patch', where: { part: 'whole-photo' }, source: { generative: { prompt: PROMPT, refs: [] } }, detail: 'none' },
            ],
          }));
      }
      try {
        await f.start(false);
        const calls = vi.mocked(f.worker.imageEdit).mock.calls.map(([request]) => request.cropOnly === true);
        if (cropFirst) expect(calls[0]).toBe(true);
        outcomes.push({ asked: f.controller.getSnapshot().question?.text === PIXEL_LOCK_COPY.wholePhotoHoldHeadline, wholeSent: calls.includes(false) });
      } finally { greedy.asks = 4; f.controller.dispose(); }
    }
    const service = { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: cap, executionRevision: LOW_CEILING_REVISION };
    expect(wholePhotoRoute(service)).toBe(outcomes.some(outcome => outcome.wholeSent) ? 'sent-without-asking' : 'asks-first');
    // The second call of the crop-first turn is what goes unasked at $0.20 or less.
    expect(outcomes.map(outcome => outcome.wholeSent)).toEqual([cap <= 150_000, cap <= REGIONAL]);
  });
});
