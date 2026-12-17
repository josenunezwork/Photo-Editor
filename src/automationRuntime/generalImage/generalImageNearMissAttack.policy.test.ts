/**
 * Review round 2 attacks on the near-miss call (kept as policy): who can take which slot, (the CLI's recorded shown line
 * is pinned in scripts/generalImageWorker/liveTask.test.ts), a turn never sending more calls than shown, and a flat fill never scoring cleaner
 * than the true textured surface.
 */
import { describe, expect, it, vi } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import type { PaidRemovalZone } from '@/lib/automation/generalImage/paidMarkFootprint';
import { chooseNearMissResult, measureNearMissResidualDeparture } from '@/lib/automation/generalImage/sources/nearMissRefinement';
import { createGeneralImageSpendLedger } from './generalImageSpendLedger';
import { initialGeneralImageTaskView } from './generalImageTaskView';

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
