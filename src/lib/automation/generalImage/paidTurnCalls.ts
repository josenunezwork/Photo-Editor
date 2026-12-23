/**
 * How many paid image calls one turn may make, what each may hold, and whether the next one may be sent.
 *
 * The rule: a turn has call slots. The first is the turn's own call, shown and held as a one-call turn is; a
 * regional first call may not reserve more than the regional hold shown for it. A route with a reason to ask again (a retry after a rejected reply, a
 * second draft) declares an extra slot with the worst-case hold of that call. Before a person agrees they are
 * shown one image, "up to N tries" and the SUM of the slot holds, for the slots the remaining allowance covers.
 * Every call still reserves its own hold before it is sent and settles from reported usage; a call after the first
 * must fit a free extra slot, so a turn never sends more calls, or holds more, than was shown.
 *
 * A slot promises a count and an amount of money, nothing else: its kind only fixes how much it may hold, and any
 * paid call of the turn that fits the hold may take it. The one exception is the near-miss slot, the removal's second
 * try: only a call the flow marked as that second try (`nearMissSlotFits`) may take it, and no other call can ever see
 * it (`paidTurnSlotFor` skips it). Two calls are marked, whichever comes first: the second draft on a wider zone after
 * the first patch was refused or lost, and the near-miss call on a small leftover after the first patch won.
 */

/** Runaway stop: no turn has more paid image call slots than this, whatever its routes declare. */
export const GENERAL_IMAGE_MAX_PAID_CALLS_PER_TURN = 3;

/** The most one regional (crop-only) call reserves: the 2K regional reservation. */
export const PAID_REGIONAL_SLOT_HOLD_MICROS = 200_000;

/**
 * The size of an extra call slot: it fixes the slot's worst-case hold and nothing else. A whole-photo call never fits a
 * regional slot. `near-miss` holds what a regional slot holds and is reserved for a removal's one marked second try.
 */
export type PaidTurnSlotKind = 'regional' | 'whole-photo' | 'near-miss';

/**
 * Why a route may need a paid call beyond the first in one turn. A route that is not declared here gets no extra
 * slot: adding a second call to a route means adding its line here, which raises what the person is shown.
 */
export interface PaidTurnRouteCalls {
  /**
   * The paid graphic print asks once more after a rejected reply; a crop-only call. True only for a turn that may
   * send a graphic at all (`turnMaySendGraphicPrint`) on a controller that has not switched the print off.
   */
  readonly graphicPrintRetry?: boolean;
  /**
   * A paid removal may take ONE second regional call (`nearMissSecondPaid`): a focused one on a small localized
   * leftover of a patch that stands (ADR 0249), or a second draft when the first patch was refused or lost (draft ADR
   * eng-secondtry); a crop-only call. Its slot is planned last (dropped first when the allowance is short).
   */
  readonly nearMissRefine?: boolean;
}

/**
 * Whether a turn begun with this input can reach the paid graphic print: the print sends the placed attachment
 * with its crop, and only an attachment the person approved for sending. A turn without one never sends a print,
 * so it declares no retry slot and its paid control reads as a one-call turn. The controller asks this of the
 * input it was started with and the paid control asks it of the input Start would send; they must stay one
 * function, or the control could show fewer tries than the turn may make.
 */
export function turnMaySendGraphicPrint(turn: Readonly<{
  assets: readonly Readonly<{ id: string; role: string }>[];
  approvedImageReferences?: readonly Readonly<{ assetId: string }>[] | null;
}>): boolean {
  const approved = turn.approvedImageReferences ?? [];
  return approved.length > 0 && turn.assets.some(asset => asset.role === 'reference' && approved.some(reference => reference.assetId === asset.id));
}

/** The extra call slots a turn's routes declare, in the order they are planned; the first call is not listed. */
export function declaredExtraPaidSlots(routes: PaidTurnRouteCalls = {}): readonly PaidTurnSlotKind[] {
  const slots: PaidTurnSlotKind[] = [];
  if (routes.graphicPrintRetry === true) slots.push('regional');
  if (routes.nearMissRefine === true) slots.push('near-miss');
  return Object.freeze(slots.slice(0, GENERAL_IMAGE_MAX_PAID_CALLS_PER_TURN - 1));
}

/** The worst-case hold of one slot of this kind, given the most the service holds for any one call. */
export function paidSlotHoldMicros(kind: PaidTurnSlotKind, maxCallHoldMicros: number): number {
  return kind !== 'whole-photo' ? Math.min(maxCallHoldMicros, PAID_REGIONAL_SLOT_HOLD_MICROS) : maxCallHoldMicros;
}

/**
 * The holds of the extra slots a turn is planned with: the declared slots, in order, for as long as the first
 * call's hold plus every extra so far fits the remaining allowance when the turn starts. The first call is always
 * planned (it is refused at dispatch when the allowance cannot cover it). Without a service hold nothing can be
 * shown or sent, so no extra is planned; an unknown remainder leaves every declared slot, which can only show more.
 */
export function plannedExtraSlotHolds(turn: Readonly<{
  declared: readonly PaidTurnSlotKind[] | null | undefined;
  /** The hold shown, or reserved at most, for the turn's first call. */
  firstCallHoldMicros: number | null | undefined;
  /** The most the service holds for any one call. */
  maxCallHoldMicros: number | null | undefined;
  headroomMicros: number | null | undefined;
}>): readonly number[] {
  const first = turn.firstCallHoldMicros, max = turn.maxCallHoldMicros;
  if (!turn.declared || first === null || first === undefined || !Number.isSafeInteger(first) || first <= 0) return [];
  if (max === null || max === undefined || !Number.isSafeInteger(max) || max <= 0) return [];
  const headroom = turn.headroomMicros === null || turn.headroomMicros === undefined ? Infinity : turn.headroomMicros;
  const holds: number[] = [];
  let total = first;
  for (const kind of turn.declared.slice(0, GENERAL_IMAGE_MAX_PAID_CALLS_PER_TURN - 1)) {
    const hold = paidSlotHoldMicros(kind, max);
    if (!(total + hold <= headroom)) break;
    total += hold;
    holds.push(hold);
  }
  return holds;
}

/** The free call slots of the current turn. */
export interface PaidTurnSlots {
  /** The turn's first call has not been reserved (or was never sent and gave its place back). */
  readonly firstFree: boolean;
  /** Holds of the planned extra slots not yet taken. */
  readonly freeExtraHolds: readonly number[];
  /** The hold shown for a first call of this kind; it may not reserve more. Null when the service's own per-call hold is the only bound, or before the turn is planned. */
  readonly firstHoldMicros?: number | null;
  /** The hold of the turn's near-miss slot while it is free; only a removal's marked second try may take it. */
  readonly nearMissHoldMicros?: number | null;
  /**
   * False while the turn's last call has brought back no picture: still out, failed, blocked or never answered. A second
   * try answers a picture that came back wrong; it is not a way to pay again for a call that failed.
   */
  readonly lastReplyArrived?: boolean;
}

/**
 * The slot a call reserving `holdMicros` would take: the first call takes the turn's own slot, when it holds no
 * more than was shown for it; any later call takes the smallest free extra slot that covers its hold. Null when there is none, and then it must not be sent.
 */
export function paidTurnSlotFor(turn: PaidTurnSlots, holdMicros: number): 'first' | number | null {
  if (!(holdMicros > 0)) return null;
  if (turn.firstFree) return turn.firstHoldMicros === null || turn.firstHoldMicros === undefined || holdMicros <= turn.firstHoldMicros ? 'first' : null;
  let best = -1;
  turn.freeExtraHolds.forEach((hold, index) => {
    if (hold >= holdMicros && (best < 0 || hold < turn.freeExtraHolds[best]!)) best = index;
  });
  return best < 0 ? null : best;
}

/**
 * The one question asked before a paid image call in a turn (the spend ledger asks it at every reservation, the
 * controller before offering a route): does the call fit a slot the person was shown? A call sent without a yes
 * here is a call nobody agreed to.
 */
export function mayDispatchPaidCallThisTurn(turn: PaidTurnSlots, holdMicros: number): boolean {
  return paidTurnSlotFor(turn, holdMicros) !== null;
}

/**
 * Whether a removal's marked second try (the second draft or the near-miss call), reserving `holdMicros`, fits the
 * turn's near-miss slot: the turn's first call has been taken and brought back a picture, and the slot shown for the
 * turn is still free and covers the hold. No other slot counts.
 */
export function nearMissSlotFits(turn: PaidTurnSlots, holdMicros: number): boolean {
  const hold = turn.nearMissHoldMicros;
  return holdMicros > 0 && !turn.firstFree && turn.lastReplyArrived !== false && hold !== null && hold !== undefined && holdMicros <= hold;
}

/**
 * The extra call slots a control that begins a turn from an existing task words that turn with: the longer of the
 * slots the turn's own input declares and the task's (`view.paidStartExtraSlots`), so no control shows fewer tries
 * than its turn may make. The spend ledger records the same answer as the turn's disclosure (`startTurn`).
 */
export function shownTurnExtraSlots(
  declared: readonly PaidTurnSlotKind[],
  taskSlots: readonly PaidTurnSlotKind[] | null | undefined,
): readonly PaidTurnSlotKind[] {
  const task = taskSlots ?? [];
  return declared.length >= task.length ? declared : task;
}
