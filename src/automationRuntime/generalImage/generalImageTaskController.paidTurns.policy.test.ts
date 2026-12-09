/**
 * Pins the rule for more than one paid image call in a turn: nothing is sent that was not reserved first, a turn
 * never sends more calls or holds more than the paid control showed, and a one-call turn reads as it always did.
 */
import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { describePendingPaidAction } from '@/lib/automation/generalImage/paidActionDisclosure';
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

const HOLD = 1_500_000;
const PROMPT = 'Make locker glass contents realistic';
const CHARGE = 47_000;
const sourceAsset: GeneralImageAsset = { id: 'source', name: 'photo.webp', role: 'source', ...encodeGeneralImagePixels(4, 2, new Uint8Array(4 * 2 * 4).fill(120))! };
const maskBytes = new Uint8Array(4 * 2 * 4);
for (let i = 0; i < 4; i += 1) maskBytes.set([255, 255, 255, 255], i * 4);
const personMask: GeneralImageAsset = { id: 'mask', name: 'Marked area', role: 'mask', ...encodeGeneralImagePixels(4, 2, maskBytes)! };

/**
 * A task whose one generative layer is run by the greedy route above. The critic accepts whatever comes back, so
 * only the turn rule decides how many paid calls leave.
 */
function makeFixture(options: GeneralImageTaskControllerOptions, maxImageCostMicros: number) {
  let edits = 0;
  const heldAtSend: number[] = [];
  let snapshot = (): { imageHeldMicros?: number } => ({});
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => ({
      version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker-turns', runtime: 'ready' as const, provider: 'openai', model: 'planner',
      providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY,
      imageService: { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: HOLD, executionRevision: 'gemini-image-jpeg-v4' } as const,
      generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
    })),
    propose: vi.fn(async (request: GeneralImageModelRequest) => request.layerProgram?.mode === 'review'
      ? generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Looks real.' })
      : generalImageTestTurn(request, {
        kind: 'layer-program-plan', queries: [], reframe: null, post: [], summary: 'Paid edit',
        intent: [{ id: 'int-1', say: PROMPT, layerId: 'l-1' }],
        pre: [{ id: 'l-1', kind: 'patch', where: { part: 'whole-photo' }, source: { generative: { prompt: PROMPT, refs: [] } }, detail: 'none' }],
      })),
    experiment: vi.fn(),
    imageEdit: vi.fn(async () => {
      edits += 1;
      // What the ledger held at the moment this call left: its own hold must already be in it.
      heldAtSend.push(snapshot().imageHeldMicros ?? 0);
      const bytes = new Uint8Array(4 * 2 * 4).fill(120);
      for (let i = 0; i < 4; i += 1) bytes[i * 4] = 120 + 20 * edits;
      return { pixels: encodeGeneralImagePixels(4, 2, bytes)!, summary: `Draft ${String(edits)}`, measurements: {}, chargedMicros: CHARGE, costStatus: 'actual' as const, reservedMicros: HOLD };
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
  /** What the paid control beside Start shows just before the click. */
  const shown = () => describePendingPaidAction({
    entry: 'start', allowImageServices: true, perImageMicros: HOLD, selectedCandidateCount: 1,
    view: controller.getSnapshot(), remainingAllowanceMicros: maxImageCostMicros,
  });
  const start = () => controller.start({
    candidateCount: 1, goal: 'Generate realistic contents behind the locker glass.', assets: [sourceAsset, personMask], areaEdit: true, areaOrigin: 'person',
    binding: { documentId: 'doc-1', revision: 1, generation: 1 }, sourceKey: 'src-1', sharePreviews: true,
    maxImageCostMicros, maxModelCostMicros: 5_000_000,
  });
  return { controller, worker, heldAtSend, shown, start };
}

const ONE = {};
const TWO = { maxAutoImageRepairs: 1 };
const THREE = { maxAutoImageRepairs: 1, paidGraphicPrint: true };

describe('more than one paid image call in a turn', () => {
  it('two paid calls in one turn each reserve their own hold before sending and settle from reported usage', async () => {
    const f = makeFixture(TWO, 10_000_000);
    try {
      await f.start();
      expect(f.worker.imageEdit).toHaveBeenCalledTimes(2);
      expect(f.heldAtSend).toEqual([HOLD, HOLD]);
      const view = f.controller.getSnapshot();
      expect(view.imageReceipts).toHaveLength(2);
      for (const receipt of view.imageReceipts ?? []) expect(receipt).toMatchObject({ chargedMicros: CHARGE, costStatus: 'actual', reservedMicros: HOLD });
      // Unused reservation is released: only the two reported charges remain, nothing is held.
      expect(view.imageCostMicros).toBe(2 * CHARGE);
      expect(view.imageHeldMicros).toBe(0);
      expect(view.pendingPaidTurn?.remainingImages).toBe(0);
    } finally {
      f.controller.dispose();
    }
  });

  it('plans one call, and refuses the second unsent, when the allowance cannot cover two holds', async () => {
    const f = makeFixture(TWO, 2 * HOLD - 1);
    try {
      expect(f.shown()).toEqual({ images: 1, heldMicros: HOLD });
      await f.start();
      expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);
      expect(f.controller.getSnapshot()).toMatchObject({ imageCostMicros: CHARGE, imageHeldMicros: 0 });
      expect(f.controller.getSnapshot().imageReceipts).toHaveLength(1);
    } finally {
      f.controller.dispose();
    }
  });

  it.each([
    ['one', ONE, 1],
    ['two', TWO, 2],
    ['three', THREE, 3],
  ] as const)('shows the declared maximum and its worst-case hold before Start, and sends no more (%s)', async (_name, options, declared) => {
    const f = makeFixture(options, 10_000_000);
    try {
      const shown = f.shown();
      expect(shown).toEqual(declared === 1
        ? { images: 1, heldMicros: HOLD }
        : { images: declared, heldMicros: declared * HOLD, upTo: true });
      await f.start();
      const calls = vi.mocked(f.worker.imageEdit).mock.calls;
      // The route asked four times; the turn sent exactly what was shown and refused the rest unsent.
      expect(calls).toHaveLength(shown.images);
      expect(f.heldAtSend).toEqual(calls.map(() => HOLD));
      const reserved = calls.reduce((sum, [request]) => sum + request.maxCostMicros, 0);
      expect(reserved).toBeLessThanOrEqual(shown.heldMicros);
      for (const [request] of calls) expect(request.maxCostMicros).toBeLessThanOrEqual(HOLD);
    } finally {
      f.controller.dispose();
    }
  });

  it('shows fewer calls when the allowance covers fewer holds, never more than the turn is planned with', () => {
    const f = makeFixture(THREE, 10_000_000);
    try {
      const view = f.controller.getSnapshot();
      const shown = (remainingAllowanceMicros: number | null) => describePendingPaidAction({
        entry: 'send-card', allowImageServices: true, perImageMicros: HOLD, view, remainingAllowanceMicros,
      });
      expect(shown(3 * HOLD)).toEqual({ images: 3, heldMicros: 3 * HOLD, upTo: true });
      expect(shown(3 * HOLD - 1)).toEqual({ images: 2, heldMicros: 2 * HOLD, upTo: true });
      expect(shown(2 * HOLD - 1)).toEqual({ images: 1, heldMicros: HOLD });
      // A continuation begins the same kind of turn; a correction or a repair is one image.
      expect(describePendingPaidAction({ entry: 'continue', allowImageServices: true, perImageMicros: HOLD, view, remainingAllowanceMicros: 3 * HOLD }))
        .toEqual({ images: 3, heldMicros: 3 * HOLD, upTo: true });
      expect(describePendingPaidAction({ entry: 'canvas-correction', allowImageServices: true, perImageMicros: HOLD, view, remainingAllowanceMicros: 3 * HOLD }))
        .toEqual({ images: 1, heldMicros: HOLD });
    } finally {
      f.controller.dispose();
    }
  });

  it('a one-call controller carries no new view field, so its paid control is unchanged', () => {
    const f = makeFixture(ONE, 10_000_000);
    try {
      expect(Object.hasOwn(f.controller.getSnapshot(), 'paidCallsPerStart')).toBe(false);
      for (const remainingAllowanceMicros of [0, HOLD - 1, HOLD, 10 * HOLD, null]) {
        expect(describePendingPaidAction({ entry: 'start', allowImageServices: true, perImageMicros: HOLD, view: f.controller.getSnapshot(), remainingAllowanceMicros }))
          .toEqual({ images: 1, heldMicros: HOLD });
      }
    } finally {
      f.controller.dispose();
    }
  });
});

describe('the reservation point', () => {
  function makeLedger() {
    const imageEdit = vi.fn(async () => ({
      pixels: encodeGeneralImagePixels(4, 2, new Uint8Array(4 * 2 * 4).fill(130))!, summary: 'Edited.', measurements: {},
      chargedMicros: CHARGE, costStatus: 'actual' as const, reservedMicros: HOLD,
    }));
    const f = makeFixture(ONE, 10_000_000);
    let view = { ...f.controller.getSnapshot(), assignmentId: 'assignment-1', taskId: 'task-1' };
    const spend = createGeneralImageSpendLedger({ ...f.worker, imageEdit }, {
      view: () => view,
      set: partial => { view = { ...view, ...partial, assignmentId: 'assignment-1', taskId: 'task-1' }; },
      disposed: () => false, hasSharedAllowance: () => false, now: Date.now, journal: vi.fn(),
    });
    const dispatch = () => spend.dispatchImageEdit({
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, prompt: 'Edit.', source: sourceAsset, mask: personMask, maxCostMicros: HOLD,
    }, { signal: new AbortController().signal, live: () => true, begin: vi.fn(), end: vi.fn(), onDelivered: result => result.pixels });
    const dispose = () => { spend.dispose(); f.controller.dispose(); };
    return { spend, imageEdit, dispatch, dispose, view: () => view };
  }

  it('refuses, unsent and unreserved, a call beyond the turn\'s planned calls even when no route asked first', async () => {
    const l = makeLedger();
    try {
      l.spend.startAssignment(10_000_000, false, 2);
      l.spend.planTurn(HOLD, 2 * HOLD - 1);
      expect(l.spend.state.turnPaidImageCallLimit).toBe(1);
      await l.dispatch();
      await expect(l.dispatch()).rejects.toMatchObject({ sourceKind: 'source:generative' });
      expect(l.imageEdit).toHaveBeenCalledTimes(1);
      expect(l.spend.state).toMatchObject({ imageHeldMicros: 0, assignmentSettled: CHARGE, turnPaidImageCalls: 1, taskImageCalls: 1 });
    } finally {
      l.dispose();
    }
  });

  it('never raises a turn\'s calls: not past the ceiling, and not after a call settled below its hold', async () => {
    const l = makeLedger();
    try {
      l.spend.startAssignment(10_000_000, false, 99);
      expect(l.spend.state.turnPaidImageCallLimit).toBe(3);
      l.spend.planTurn(HOLD, 2 * HOLD);
      expect(l.spend.state.turnPaidImageCallLimit).toBe(2);
      l.spend.planTurn(HOLD, 10 * HOLD);
      expect(l.spend.state.turnPaidImageCallLimit).toBe(2);
      await l.dispatch();
      l.spend.planTurn(HOLD, 0);
      expect(l.spend.state.turnPaidImageCallLimit).toBe(2);
      await l.dispatch();
      await expect(l.dispatch()).rejects.toMatchObject({ sourceKind: 'source:generative' });
      expect(l.imageEdit).toHaveBeenCalledTimes(2);
    } finally {
      l.dispose();
    }
  });
});
