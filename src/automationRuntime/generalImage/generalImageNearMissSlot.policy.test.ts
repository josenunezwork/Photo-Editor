/**
 * Pins the near-miss call's slot (draft ADR w7-nearmiss, review round 1): with default options no turn has it, so a
 * follow-up pass never reserves more than its own paid control showed; with 'auto' only a Start turn has it, it is
 * shown there, and no paid call but the near-miss one can take it (a second draft, a retry, another generative layer).
 * The fixture is the paid-turns policy fixture (greedy route) with the controller wrapped in the real follow-up controller.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as paidPatchCompetition from '@/lib/automation/generalImage/sources/paidPatchCompetition';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { describePendingPaidAction } from '@/lib/automation/generalImage/paidActionDisclosure';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageCanvasPort,
  type GeneralImageModelRequest,
  type GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import { createGeneralImageSpendLedger } from './generalImageSpendLedger';
import { createGeneralImageTaskController } from './generalImageTaskController';
import { initialGeneralImageTaskView } from './generalImageTaskView';
import { createGeneralImageFollowupController, generalImageFollowups } from './generalImageFollowupController';
import type { GeneralImageTaskControllerOptions } from './generalImageTaskOptions';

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
  const create = () => createGeneralImageTaskController(worker, canvas, {
    createTaskId: () => `task-${String(++seq)}`,
    createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
    ...options,
  });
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
  return { controller, worker, heldAtSend, shown, start, input, reserved, reasks };
}


afterEach(() => { vi.restoreAllMocks(); });

describe('the near-miss call has its own slot', () => {
  it('a follow-up "try again" never reserves more than its own paid control showed', async () => {
    // Default options, as GeneralImageTaskHost builds the controller: nearMissSecondPaid is absent ('auto').
    const f = makeFixture({}, 10_000_000, REGIONAL, true, LOW_CEILING_REVISION, true);
    try {
      await f.start();
      const first = vi.mocked(f.worker.imageEdit).mock.calls.length;
      const reservedFirst = f.reserved();
      const view = f.controller.getSnapshot();
      expect(['ready', 'partial']).toContain(view.phase);
      const followups = generalImageFollowups(f.controller)!;
      expect(followups.snapshot().count).toBeGreaterThan(0);
      // What GeneralImageTaskPanel shows beside the follow-up chips and beside Send for a finished draft.
      const state = { allowImageServices: true, perImageMicros: REGIONAL, maxCallHoldMicros: REGIONAL, view, remainingAllowanceMicros: 10_000_000 - view.imageCostMicros };
      const chip = describePendingPaidAction({ entry: 'followup-chips', ...state });
      const send = describePendingPaidAction({ entry: 'send', ...state });
      await followups.send('try again');
      const calls = vi.mocked(f.worker.imageEdit).mock.calls.length - first;
      const reserved = f.reserved() - reservedFirst;
      expect(calls).toBeGreaterThan(0);
      expect(calls).toBeLessThanOrEqual(chip.tries ?? chip.images);
      expect(reserved).toBeLessThanOrEqual(chip.heldMicros);
      expect(reserved).toBeLessThanOrEqual(send.heldMicros);
    } finally {
      f.controller.dispose();
    }
  });
  it("with 'auto' a Start turn shows the near-miss slot, and no other paid call can take it", async () => {
    const f = makeFixture({ nearMissSecondPaid: 'auto' }, 10_000_000, REGIONAL, true, LOW_CEILING_REVISION, true);
    try {
      expect(f.controller.getSnapshot().paidStartExtraSlots).toEqual(['near-miss']);
      expect(f.shown()).toMatchObject({ images: 1, tries: 2, heldMicros: 2 * REGIONAL });
      await f.start();
      // The greedy route asks four times (as a second draft, a retry or another generative layer would): only the
      // turn's first call leaves; the near-miss slot shown beside it is never spent on them.
      expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);
      expect(f.reserved()).toBeLessThanOrEqual(REGIONAL);
    } finally {
      f.controller.dispose();
    }
  });

  it("with 'auto' a follow-up pass that makes no near-miss call still sends one call", async () => {
    const f = makeFixture({ nearMissSecondPaid: 'auto' }, 10_000_000, REGIONAL, true, LOW_CEILING_REVISION, true);
    try {
      await f.start();
      const first = vi.mocked(f.worker.imageEdit).mock.calls.length;
      await generalImageFollowups(f.controller)!.send('try again');
      expect(vi.mocked(f.worker.imageEdit).mock.calls.length - first).toBe(1);
    } finally {
      f.controller.dispose();
    }
  });

  it('a paid removal that loses its comparison (not a near-miss) makes exactly one paid call', async () => {
    vi.spyOn(paidPatchCompetition, 'paidPatchWins').mockResolvedValue({ winner: 'local', rankCalls: 0, reason: 'paid-worse-residual' });
    for (const options of [{}, { nearMissSecondPaid: 'auto' as const }]) {
      const f = makeFixture(options, 10_000_000, REGIONAL, true, LOW_CEILING_REVISION, true);
      try {
        await f.start();
        expect(f.worker.imageEdit, JSON.stringify(options)).toHaveBeenCalledTimes(1);
        expect(f.reserved()).toBeLessThanOrEqual(REGIONAL);
      } finally {
        f.controller.dispose();
      }
    }
  });
  it('at the reservation point only a call marked near-miss takes the near-miss slot, once; an empty reply gives nothing back', async () => {
    let view = { ...initialGeneralImageTaskView(), assignmentId: 'assignment-1', taskId: 'task-1' };
    const imageEdit = vi.fn(async (request: { maxCostMicros: number }) => ({ pixels: draft(130), summary: 'Edited.', measurements: {},
      chargedMicros: CHARGE, costStatus: 'actual' as const, reservedMicros: request.maxCostMicros }));
    const spend = createGeneralImageSpendLedger({ imageEdit } as unknown as GeneralImageWorkerPort, {
      view: () => view, set: partial => { view = { ...view, ...partial, assignmentId: 'assignment-1', taskId: 'task-1' }; },
      disposed: () => false, hasSharedAllowance: () => false, now: Date.now, journal: vi.fn(),
    });
    const dispatch = (maxCostMicros: number, nearMiss = false) => spend.dispatchImageEdit({
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, prompt: 'Remove.', source: sourceAsset, mask: personMask, maxCostMicros, cropOnly: true,
    }, { signal: new AbortController().signal, live: () => true, begin: vi.fn(), end: vi.fn(), onDelivered: result => result.pixels, ...(nearMiss ? { nearMiss: true } : {}) });
    const refused = { sourceKind: 'source:generative' };
    try {
      spend.startAssignment(10_000_000, false, ['near-miss']);
      spend.planTurn(REGIONAL, 10_000_000);
      // Shown as two tries, the near-miss slot's hold included.
      expect(spend.pendingPaidTurn()).toEqual({ remainingImages: 2, pausedProposalImages: null, remainingExtraHolds: [REGIONAL] });
      // The near-miss call never takes the turn's first slot.
      await expect(dispatch(REGIONAL, true)).rejects.toMatchObject(refused);
      await dispatch(REGIONAL);
      // A second draft, a retry or another layer (any unmarked call) cannot take the near-miss slot.
      await expect(dispatch(REGIONAL)).rejects.toMatchObject(refused);
      await dispatch(REGIONAL, true);
      // An empty near-miss reply gives nothing back: there is never a third call.
      expect(spend.releaseTurnPaidCallSlot()).toBe(false);
      await expect(dispatch(REGIONAL, true)).rejects.toMatchObject(refused);
      await expect(dispatch(REGIONAL)).rejects.toMatchObject(refused);
      expect(imageEdit).toHaveBeenCalledTimes(2);
      expect(spend.pendingPaidTurn()).toEqual({ remainingImages: 0, pausedProposalImages: null });
    } finally {
      spend.dispose();
    }
  });

  it('a turn planned with the near-miss slot keeps the empty-reply give-back, and the retry uses up the near-miss place', async () => {
    let view = { ...initialGeneralImageTaskView(), assignmentId: 'assignment-1', taskId: 'task-1' };
    const imageEdit = vi.fn(async (request: { maxCostMicros: number }) => ({ pixels: draft(130), summary: 'Edited.', measurements: {},
      chargedMicros: CHARGE, costStatus: 'actual' as const, reservedMicros: request.maxCostMicros }));
    const spend = createGeneralImageSpendLedger({ imageEdit } as unknown as GeneralImageWorkerPort, {
      view: () => view, set: partial => { view = { ...view, ...partial, assignmentId: 'assignment-1', taskId: 'task-1' }; },
      disposed: () => false, hasSharedAllowance: () => false, now: Date.now, journal: vi.fn(),
    });
    const dispatch = (nearMiss = false) => spend.dispatchImageEdit({
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, prompt: 'Remove.', source: sourceAsset, mask: personMask, maxCostMicros: REGIONAL, cropOnly: true,
    }, { signal: new AbortController().signal, live: () => true, begin: vi.fn(), end: vi.fn(), onDelivered: result => result.pixels, ...(nearMiss ? { nearMiss: true } : {}) });
    const dispatchNearMiss = () => dispatch(true);
    try {
      spend.startAssignment(10_000_000, false, ['near-miss']);
      spend.planTurn(REGIONAL, 10_000_000);
      await dispatch();
      // As on main for a one-call turn: the first call's place comes back once for the approved empty-reply retry.
      expect(spend.releaseTurnPaidCallSlot()).toBe(true);
      await dispatch();
      expect(spend.releaseTurnPaidCallSlot()).toBe(false);
      await expect(dispatch()).rejects.toMatchObject({ sourceKind: 'source:generative' });
      // Shown as two tries: the first call and its retry were both; the near-miss call has no place left.
      await expect(dispatchNearMiss()).rejects.toMatchObject({ sourceKind: 'source:generative' });
      expect(imageEdit).toHaveBeenCalledTimes(2);
    } finally {
      spend.dispose();
    }
  });
});
