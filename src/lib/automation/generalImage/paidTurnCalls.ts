/**
 * How many paid image calls one turn may make, and whether the next one may be sent.
 *
 * The rule: before a person agrees they are shown "up to N images" and a hold of N times the per-call hold. N is
 * the turn's planned calls: what its routes declare, cut down to what the remaining allowance covers at the
 * worst-case hold. Every call still reserves its own hold before it is sent and settles from reported usage, so a
 * turn never sends more calls, or holds more, than was shown.
 */

/** Runaway stop: no turn makes more paid image calls than this, whatever its routes declare. */
export const GENERAL_IMAGE_MAX_PAID_CALLS_PER_TURN = 3;

/**
 * Why a route may need a paid call beyond the first in one turn. A route that is not declared here gets no extra
 * call: adding a second call to a route means adding its line here, which raises what the person is shown.
 */
export interface PaidTurnRouteCalls {
  /** Automatic paid repairs after the first draft (`maxAutoImageRepairs`). */
  readonly autoImageRepairs?: number;
  /** The paid graphic print asks once more after a rejected reply (`paidGraphicPrint`). */
  readonly graphicPrintRetry?: boolean;
}

/** The most paid image calls a turn's routes may make together: one, plus each declared extra, up to the ceiling. */
export function declaredPaidCallsPerTurn(routes: PaidTurnRouteCalls = {}): number {
  const repairs = Number.isSafeInteger(routes.autoImageRepairs) ? Math.max(0, routes.autoImageRepairs!) : 0;
  return Math.min(GENERAL_IMAGE_MAX_PAID_CALLS_PER_TURN, 1 + repairs + (routes.graphicPrintRetry === true ? 1 : 0));
}

function wholeCalls(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(GENERAL_IMAGE_MAX_PAID_CALLS_PER_TURN, Math.floor(value))) : 0;
}

/**
 * The calls a turn is planned with: the declared maximum, cut to how many worst-case holds the remaining
 * allowance covers when the turn starts. Never below one, so a single-call turn is planned exactly as before
 * (its one call is still refused at dispatch when the allowance cannot cover it). An unknown hold or allowance
 * leaves the declared number: nothing can be shown or sent without them.
 */
export function plannedPaidCallsForTurn(turn: Readonly<{
  declaredCalls: number;
  perCallHoldMicros: number | null | undefined;
  headroomMicros: number | null | undefined;
}>): number {
  const declared = Math.max(1, wholeCalls(turn.declaredCalls));
  const hold = turn.perCallHoldMicros, headroom = turn.headroomMicros;
  if (hold === null || hold === undefined || !Number.isSafeInteger(hold) || hold <= 0) return declared;
  if (headroom === null || headroom === undefined || !Number.isFinite(headroom)) return declared;
  return Math.max(1, Math.min(declared, wholeCalls(headroom / hold)));
}

export interface PaidTurnCallState {
  /** Paid calls already reserved in this turn (a call that was never sent gives its place back). */
  readonly callsSent: number;
  /** The turn's planned calls (`plannedPaidCallsForTurn`). */
  readonly plannedCalls: number;
  /** The hold the next call would reserve. */
  readonly holdMicros: number;
  /** What the allowance still covers now: the smaller of the task's and the assignment's remainder. */
  readonly headroomMicros: number;
}

/** Why the next paid call of this turn may not be sent; null when it may. */
export function paidTurnCallBlocker(turn: PaidTurnCallState): 'call-limit' | 'allowance-exhausted' | null {
  if (!(turn.callsSent < Math.min(turn.plannedCalls, GENERAL_IMAGE_MAX_PAID_CALLS_PER_TURN))) return 'call-limit';
  if (!(turn.holdMicros > 0) || !(turn.headroomMicros >= turn.holdMicros)) return 'allowance-exhausted';
  return null;
}

/**
 * The one question a route asks before another paid image call in the same turn (a retry after a refused reply, a
 * second draft): is the call inside what the person was shown, and can its hold be reserved now? A route that
 * sends without a yes here sends a call nobody agreed to.
 */
export function mayDispatchPaidCallThisTurn(turn: PaidTurnCallState): boolean {
  return paidTurnCallBlocker(turn) === null;
}
