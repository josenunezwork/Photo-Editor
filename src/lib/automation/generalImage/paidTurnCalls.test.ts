import { describe, expect, it } from 'vitest';
import { REGIONAL_2K_RESERVATION_MICROS } from '@/automationRuntime/generalImage/imageRouteAvailability';
import {
  GENERAL_IMAGE_MAX_PAID_CALLS_PER_TURN,
  PAID_REGIONAL_SLOT_HOLD_MICROS,
  declaredExtraPaidSlots,
  mayDispatchPaidCallThisTurn,
  nearMissSlotFits,
  paidSlotHoldMicros,
  paidTurnSlotFor,
  plannedExtraSlotHolds,
  turnMaySendGraphicPrint,
} from './paidTurnCalls';

const WHOLE = 1_500_000;

describe('paid image call slots per turn', () => {
  it('declares no extra slot unless a route says why it needs another call, and never passes the ceiling', () => {
    expect(GENERAL_IMAGE_MAX_PAID_CALLS_PER_TURN).toBe(3);
    expect(declaredExtraPaidSlots()).toEqual([]);
    expect(declaredExtraPaidSlots({ graphicPrintRetry: false })).toEqual([]);
    expect(declaredExtraPaidSlots({ graphicPrintRetry: true })).toEqual(['regional']);
  });

  it('counts a turn as able to send a graphic print only when an attachment in it is approved for sending', () => {
    const source = { id: 'source', role: 'source' }, graphic = { id: 'g1', role: 'reference' };
    expect(turnMaySendGraphicPrint({ assets: [source] })).toBe(false);
    // Attached but not ticked: placed on the device, never sent.
    expect(turnMaySendGraphicPrint({ assets: [source, graphic] })).toBe(false);
    expect(turnMaySendGraphicPrint({ assets: [source, graphic], approvedImageReferences: [] })).toBe(false);
    expect(turnMaySendGraphicPrint({ assets: [source, graphic], approvedImageReferences: [{ assetId: 'other' }] })).toBe(false);
    // An approval that names the photo or a mask is not a graphic.
    expect(turnMaySendGraphicPrint({ assets: [source, { id: 'm', role: 'mask' }], approvedImageReferences: [{ assetId: 'source' }, { assetId: 'm' }] })).toBe(false);
    expect(turnMaySendGraphicPrint({ assets: [source, graphic], approvedImageReferences: [{ assetId: 'g1' }] })).toBe(true);
  });

  it('holds a regional slot at the largest regional reservation and a whole-photo slot at the service hold', () => {
    expect(PAID_REGIONAL_SLOT_HOLD_MICROS).toBe(REGIONAL_2K_RESERVATION_MICROS);
    expect(paidSlotHoldMicros('regional', WHOLE)).toBe(200_000);
    expect(paidSlotHoldMicros('regional', 120_000)).toBe(120_000);
    expect(paidSlotHoldMicros('whole-photo', WHOLE)).toBe(WHOLE);
  });

  it('plans the extra slots, in order, that fit the allowance beside the first call', () => {
    const plan = (declared: readonly ('regional' | 'whole-photo')[], headroomMicros: number | null, firstCallHoldMicros = WHOLE) =>
      plannedExtraSlotHolds({ declared, firstCallHoldMicros, maxCallHoldMicros: WHOLE, headroomMicros });
    // The default $2.00 allowance covers a whole-photo first call and one regional retry.
    expect(plan(['regional'], 2_000_000)).toEqual([200_000]);
    expect(plan(['regional'], 1_700_000)).toEqual([200_000]);
    expect(plan(['regional'], 1_699_999)).toEqual([]);
    expect(plan(['regional'], 0)).toEqual([]);
    expect(plan(['regional', 'regional'], 1_900_000)).toEqual([200_000, 200_000]);
    expect(plan(['regional', 'regional'], 1_899_999)).toEqual([200_000]);
    expect(plan(['whole-photo'], 2_999_999)).toEqual([]);
    expect(plan(['whole-photo'], 3_000_000)).toEqual([WHOLE]);
    // A slot that does not fit ends the plan: a later, smaller one is not pulled forward past it.
    expect(plan(['whole-photo', 'regional'], 2_000_000)).toEqual([]);
    // A regional first call (a marked area) leaves more room.
    expect(plan(['regional'], 350_000, 150_000)).toEqual([200_000]);
    expect(plan(['regional'], 349_999, 150_000)).toEqual([]);
    // Never more slots than the ceiling leaves beside the first call.
    expect(plan(['regional', 'regional', 'regional', 'regional'], 100_000_000)).toHaveLength(2);
    // An unknown remainder shows every declared slot; an unknown hold shows none.
    expect(plan(['regional'], null)).toEqual([200_000]);
    expect(plannedExtraSlotHolds({ declared: ['regional'], firstCallHoldMicros: null, maxCallHoldMicros: WHOLE, headroomMicros: 9e9 })).toEqual([]);
    expect(plannedExtraSlotHolds({ declared: ['regional'], firstCallHoldMicros: WHOLE, maxCallHoldMicros: null, headroomMicros: 9e9 })).toEqual([]);
    expect(plannedExtraSlotHolds({ declared: undefined, firstCallHoldMicros: WHOLE, maxCallHoldMicros: WHOLE, headroomMicros: 9e9 })).toEqual([]);
  });

  it('gives the first call the turn\'s own slot and any later call only an extra slot that covers its hold', () => {
    expect(paidTurnSlotFor({ firstFree: true, freeExtraHolds: [200_000] }, WHOLE)).toBe('first');
    expect(paidTurnSlotFor({ firstFree: true, freeExtraHolds: [200_000] }, 150_000)).toBe('first');
    expect(paidTurnSlotFor({ firstFree: false, freeExtraHolds: [200_000] }, 150_000)).toBe(0);
    expect(paidTurnSlotFor({ firstFree: false, freeExtraHolds: [200_000] }, 200_000)).toBe(0);
    // A whole-photo call never lands in a regional slot.
    expect(paidTurnSlotFor({ firstFree: false, freeExtraHolds: [200_000] }, 200_001)).toBeNull();
    expect(mayDispatchPaidCallThisTurn({ firstFree: false, freeExtraHolds: [200_000] }, WHOLE)).toBe(false);
    // The smallest slot that fits is taken, so a larger one stays for a larger call.
    expect(paidTurnSlotFor({ firstFree: false, freeExtraHolds: [WHOLE, 200_000] }, 150_000)).toBe(1);
    expect(paidTurnSlotFor({ firstFree: false, freeExtraHolds: [WHOLE, 200_000] }, WHOLE)).toBe(0);
    expect(mayDispatchPaidCallThisTurn({ firstFree: false, freeExtraHolds: [] }, 1)).toBe(false);
    expect(mayDispatchPaidCallThisTurn({ firstFree: true, freeExtraHolds: [] }, 0)).toBe(false);
    expect(mayDispatchPaidCallThisTurn({ firstFree: true, freeExtraHolds: [] }, Number.NaN)).toBe(false);
  });

  it("opens a removal's second try only after the first call brought back a picture, within the hold shown", () => {
    const turn = { firstFree: false, freeExtraHolds: [], nearMissHoldMicros: 200_000, lastReplyArrived: true };
    expect(nearMissSlotFits(turn, 200_000)).toBe(true);
    expect(nearMissSlotFits(turn, 200_001)).toBe(false);
    expect(nearMissSlotFits({ ...turn, lastReplyArrived: false }, 200_000)).toBe(false);
    expect(nearMissSlotFits({ ...turn, firstFree: true }, 200_000)).toBe(false);
    expect(nearMissSlotFits({ ...turn, nearMissHoldMicros: null }, 200_000)).toBe(false);
    // An unmarked call never sees the slot.
    expect(paidTurnSlotFor(turn, 200_000)).toBeNull();
  });

  it('holds the first call to the amount shown for it, and never lets it take an extra slot instead', () => {
    const turn = { firstFree: true, freeExtraHolds: [1_500_000], firstHoldMicros: 200_000 };
    expect(paidTurnSlotFor(turn, 200_000)).toBe('first');
    expect(paidTurnSlotFor(turn, 200_001)).toBeNull();
    expect(mayDispatchPaidCallThisTurn(turn, 1_500_000)).toBe(false);
    // Before a turn is planned nothing was shown to hold the first call to.
    expect(paidTurnSlotFor({ ...turn, firstHoldMicros: null }, 1_500_000)).toBe('first');
    expect(paidTurnSlotFor({ firstFree: true, freeExtraHolds: [] }, 1_500_000)).toBe('first');
    // Once the first call is out the limit is the extra slot's own hold.
    expect(paidTurnSlotFor({ ...turn, firstFree: false }, 1_500_000)).toBe(0);
  });
});
