import { describe, expect, it } from 'vitest';
import {
  GENERAL_IMAGE_MAX_PAID_CALLS_PER_TURN,
  declaredPaidCallsPerTurn,
  mayDispatchPaidCallThisTurn,
  paidTurnCallBlocker,
  plannedPaidCallsForTurn,
} from './paidTurnCalls';

describe('paid image calls per turn', () => {
  it('declares one call unless a route says why it needs another, and never more than the ceiling', () => {
    expect(GENERAL_IMAGE_MAX_PAID_CALLS_PER_TURN).toBe(3);
    expect(declaredPaidCallsPerTurn()).toBe(1);
    expect(declaredPaidCallsPerTurn({ autoImageRepairs: 0, graphicPrintRetry: false })).toBe(1);
    expect(declaredPaidCallsPerTurn({ graphicPrintRetry: true })).toBe(2);
    expect(declaredPaidCallsPerTurn({ autoImageRepairs: 1 })).toBe(2);
    expect(declaredPaidCallsPerTurn({ autoImageRepairs: 1, graphicPrintRetry: true })).toBe(3);
    expect(declaredPaidCallsPerTurn({ autoImageRepairs: 9, graphicPrintRetry: true })).toBe(3);
    expect(declaredPaidCallsPerTurn({ autoImageRepairs: -2 })).toBe(1);
    expect(declaredPaidCallsPerTurn({ autoImageRepairs: Number.NaN })).toBe(1);
  });

  it('plans only as many calls as worst-case holds the allowance covers, and never fewer than one', () => {
    const hold = 1_500_000;
    expect(plannedPaidCallsForTurn({ declaredCalls: 3, perCallHoldMicros: hold, headroomMicros: 4_500_000 })).toBe(3);
    expect(plannedPaidCallsForTurn({ declaredCalls: 3, perCallHoldMicros: hold, headroomMicros: 4_499_999 })).toBe(2);
    expect(plannedPaidCallsForTurn({ declaredCalls: 2, perCallHoldMicros: hold, headroomMicros: 2_999_999 })).toBe(1);
    expect(plannedPaidCallsForTurn({ declaredCalls: 2, perCallHoldMicros: hold, headroomMicros: 0 })).toBe(1);
    expect(plannedPaidCallsForTurn({ declaredCalls: 2, perCallHoldMicros: hold, headroomMicros: -5 })).toBe(1);
    expect(plannedPaidCallsForTurn({ declaredCalls: 9, perCallHoldMicros: 1, headroomMicros: 1_000 })).toBe(3);
    // A one-call turn is planned as one whatever the allowance: dispatch refuses the call it cannot cover.
    for (const headroomMicros of [0, hold - 1, hold, 10 * hold, null, undefined]) {
      expect(plannedPaidCallsForTurn({ declaredCalls: 1, perCallHoldMicros: hold, headroomMicros })).toBe(1);
    }
    // Without a hold or an allowance nothing can be shown or sent; the declared number stands.
    expect(plannedPaidCallsForTurn({ declaredCalls: 2, perCallHoldMicros: null, headroomMicros: 0 })).toBe(2);
    expect(plannedPaidCallsForTurn({ declaredCalls: 2, perCallHoldMicros: hold, headroomMicros: null })).toBe(2);
  });

  it('lets a call go only inside the planned calls and only when its own hold is covered now', () => {
    const turn = { callsSent: 1, plannedCalls: 2, holdMicros: 150_000, headroomMicros: 150_000 };
    expect(mayDispatchPaidCallThisTurn(turn)).toBe(true);
    expect(paidTurnCallBlocker({ ...turn, callsSent: 2 })).toBe('call-limit');
    expect(paidTurnCallBlocker({ ...turn, headroomMicros: 149_999 })).toBe('allowance-exhausted');
    expect(paidTurnCallBlocker({ ...turn, holdMicros: 0 })).toBe('allowance-exhausted');
    expect(paidTurnCallBlocker({ ...turn, headroomMicros: Number.NaN })).toBe('allowance-exhausted');
    // No plan, however large, passes the engine-wide ceiling.
    expect(mayDispatchPaidCallThisTurn({ callsSent: 3, plannedCalls: 99, holdMicros: 1, headroomMicros: 1_000 })).toBe(false);
    expect(mayDispatchPaidCallThisTurn({ callsSent: 0, plannedCalls: 0, holdMicros: 1, headroomMicros: 1_000 })).toBe(false);
  });
});
