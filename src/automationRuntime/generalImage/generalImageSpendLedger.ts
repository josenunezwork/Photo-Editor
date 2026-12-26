import type { DirectPictureRequest } from '@/lib/automation/generalImage/directPictureProtocol';
import { generalImageReceiptFromResult } from '@/lib/automation/generalImage/imageReceipt';
import { imageProviderRefusalOfReason } from '@/lib/automation/generalImage/imageProviderRefusal';
import { GENERAL_IMAGE_PROVIDER_REFUSAL_COPY } from '@/lib/automation/generalImage/imageProviderRefusalCopy';
import { usedAgyPlan } from '@/lib/shell/agyPlan';
import { PICTURE_LIMIT_REST_MS, PICTURE_NO_ROOM_REST_MS, restPictures } from '@/lib/shell/pictureRest';
import { generalImageStopSettlementCopy } from '@/lib/automation/generalImage/imageSpend';
import { GeneralImageAllowanceMismatchError, GeneralImageImageServiceError, type GeneralImageServiceFailureReason } from '@/lib/automation/generalImage/errors';
import { formatGeneralImageMoney } from '@/lib/automation/generalImage/money';
import { canAutoRetryPaidImageFailure, isVerifiedEmptyImageReply } from '@/lib/automation/generalImage/paidActionDisclosure';
import { nearMissSlotFits, paidTurnSlotFor, plannedExtraSlotHolds, type PaidTurnSlotKind } from '@/lib/automation/generalImage/paidTurnCalls';
import { SourceUnavailableError } from '@/lib/automation/generalImage/sources/types';
import { SPEND_LEDGER_UNREADABLE_MESSAGE, SPEND_RECORD_BLOCKED, isSpendRecordBlockedMessage, effectiveSpendCallChargedMicros, effectiveSpendCallOverageMicros } from '@/lib/automation/generalImage/spendLedgerProtocol';
import type {
  GeneralImageImageEditDispatchListener,
  GeneralImageImageReceipt,
  GeneralImagePartialPreviewListener,
  GeneralImageSpendCallEntry,
  GeneralImageSpendLedgerHealth,
  GeneralImageSpendLedgerSnapshot,
  GeneralImageStopSettlement,
  GeneralImageTaskView,
  GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import { wholePhotoMayTakeSlot } from './imageRouteAvailability';
import { WholePhotoConsentRequiredError } from './wholePhotoStop';

interface SpendLedgerPorts {
  readonly view: () => GeneralImageTaskView;
  readonly disposed: () => boolean;
  readonly hasSharedAllowance: () => boolean;
  readonly now: () => number;
  readonly set: (next: Partial<GeneralImageTaskView>) => void;
  readonly journal: (text: string, stage?: 'plan' | 'failure') => void;
  /** Whether this request may not leave before the person agrees to send the whole photo (`wholePhotoStop.ts`). */
  readonly needsWholePhotoClick?: (request: Parameters<GeneralImageWorkerPort['imageEdit']>[0]) => boolean;
}

/** The provider's own charge, not the most the call could have cost. */
const billIsKnown = (bill: Readonly<{ costStatus?: string; estimated?: boolean }>): boolean =>
  bill.estimated !== true && (bill.costStatus === 'actual' || bill.costStatus === 'reported');

/** How long a second try waits for the worker's ledger. No answer by then sends nothing. */
export const SECOND_TRY_LEDGER_WAIT_MS = 10_000;

/** `read`'s ledger, or null when `signal` aborts or SECOND_TRY_LEDGER_WAIT_MS pass first. */
export async function ledgerBeforeSecondTry(
  read: Promise<GeneralImageSpendLedgerSnapshot | null>, signal: AbortSignal,
): Promise<GeneralImageSpendLedgerSnapshot | null> {
  let stopWaiting = (): void => undefined;
  const gaveUp = new Promise<null>(resolve => { stopWaiting = () => resolve(null); });
  const timer = setTimeout(stopWaiting, SECOND_TRY_LEDGER_WAIT_MS);
  signal.addEventListener('abort', stopWaiting, { once: true });
  if (signal.aborted) stopWaiting();
  try {
    return await Promise.race([read, gaveUp]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stopWaiting);
  }
}

/**
 * Whether the worker's ledger lets `taskId` make a second try that holds `holdMicros`: the hold fits what is left (another
 * task may share the allowance), and every earlier call of the task is settled at a known bill inside its hold.
 */
export function ledgerAdmitsSecondTry(ledger: GeneralImageSpendLedgerSnapshot | null, taskId: string | null, holdMicros: number): boolean {
  if (!ledger || ledger.blocked || ledger.remainingMicros < holdMicros || (ledger.remainingImageMicros ?? Infinity) < holdMicros) return false;
  return ledger.calls.every(call => call.taskId !== taskId || call.status === 'released'
    || call.status === 'settled' && effectiveSpendCallOverageMicros(call) === 0
      && (billIsKnown(call) || call.usageStatus === 'no-charge-reported' || call.usageStatus === 'not-billed-provider-docs'));
}

/** Refusals that end this request's image calls: another try would name the same file, could leave unchecked again, or was made several times already. */
const ENDS_IMAGE_CALLS: ReadonlySet<GeneralImageServiceFailureReason> = new Set(['names-local-file', 'unchecked-send', 'agy-no-picture']);
/** The service's reasons for refusing a picture it did receive: the paid reply arrived and failed a check. */
const REFUSED_PICTURE_REASONS: ReadonlySet<string> = new Set(['overlay-structure-changed', 'boundary-spill-rejected', 'misaligned-candidate', 'protected-product-check-failed']);

/**
 * A paid call's place in one turn: that turn's own first call (`extraHoldMicros` null), or an extra slot with this
 * worst-case hold; `nearMiss` marks the near-miss slot, which only a removal's marked second try takes.
 */
type TurnSlot = Readonly<{ turn: number; extraHoldMicros: number | null; nearMiss?: true }>;

/** What the caller of a paid call brings: its life, the request it shows, and what it does with the picture. */
export interface PaidImageRun<Result, RequestToken> {
  readonly signal: AbortSignal;
  readonly live: () => boolean;
  readonly begin: (reservedMicros: number) => RequestToken;
  readonly end: (token: RequestToken) => void;
  readonly onDelivered: (result: Awaited<ReturnType<GeneralImageWorkerPort['imageEdit']>>) => Result;
  /** A removal's marked second try (second draft or near-miss call); `secondTrySlot` says which slot it may take. */
  readonly nearMiss?: boolean;
  /** The caller shows a paid picture a check doubts beside that doubt; without it the engine refuses such a picture. */
  readonly showDoubts?: boolean;
}

interface InFlightImageEdit {
  readonly assignmentId: string | null;
  readonly taskId: string | null;
  readonly reserved: number;
  readonly count: number;
  /** The turn slot this call took; given back only when the call was never sent or never billed. */
  readonly slot?: TurnSlot;
  readonly kind: 'single' | 'variants';
  readonly priorReservationIds: ReadonlySet<string>;
  readonly callAbort: AbortController;
  stopped: boolean;
  settled: boolean;
}

export function createGeneralImageSpendLedger(
  worker: GeneralImageWorkerPort,
  ports: SpendLedgerPorts,
  pollMs?: number,
) {
  const state = {
    assignmentAllowance: 0,
    assignmentSettled: 0,
    assignmentReserved: 0,
    imageHeldMicros: 0,
    imageUnconfirmedMicros: 0,
    unconfirmedHolds: Object.freeze([]) as readonly GeneralImageSpendCallEntry[],
    spendSnapshot: null as GeneralImageSpendLedgerSnapshot | null,
    ledgerState: 'ready' as GeneralImageSpendLedgerHealth,
    ledgerMessage: null as string | null,
    priorSpendUnknown: false,
    clearedReservationIds: new Set<string>(),
    imageServiceBlocked: null as GeneralImageImageServiceError['kind'] | null,
    taskImageCeilings: 0,
    taskImageCalls: 0,
    turnPaidImageCalls: 0,
    turnPaidImageCallLimit: 1,
    /** The current turn's free slots (paidTurnCalls.ts); `turnPaidImageCallLimit` counts every planned slot. */
    turnFirstFree: true,
    turnFreeExtraHolds: [] as number[],
    /** The near-miss slot's hold while it is free (`paidTurnCalls.ts`, `nearMissSlotFits`); null when none is free. */
    turnNearMissHold: null as number | null,
    /** The turn's last call brought back a picture (`PaidTurnSlots.lastReplyArrived`). */
    turnLastReplyArrived: false,
    /** The hold the person was shown for the turn's first call (`planTurn`, `agreeFirstCallHold`); null until the turn is planned. */
    turnFirstHoldMicros: null as number | null,
  };
  let turnDeclaredExtras: readonly PaidTurnSlotKind[] = [];
  /**
   * The turn's disclosure record: the extra slots the controls that began or run this turn worded it with (tries),
   * set once when the turn begins and never reset within it. Planning state (`turnDeclaredExtras`, the planned holds)
   * can be narrower than what was shown (a continuation of an 'auto' task declares no near-miss slot, yet its Continue
   * control shows the task's tries), so the empty-reply give-back reads this, never the planning state.
   */
  let turnShownExtras: readonly PaidTurnSlotKind[] = [];
  let turnPlanned = false;
  let turnEmptyGiveBack = false;
  let turnSequence = 0;
  /** The turn was planned with a near-miss slot (taken or not): it is the near-miss call's own and never another call's. */
  let turnNearMissPlanned = false;
  let lastTurnSlot = null as TurnSlot | null;
  /** What the turn's last call reserved: an empty-reply retry in a near-miss turn must fit the near-miss hold. */
  let lastTurnReserved = 0;
  /** The empty-reply retry took the near-miss slot's place and is held to its hold; nothing raises it again this turn. */
  let turnRetryCapped = false;
  const remainingTurnImages = () => Math.max(0, state.turnPaidImageCallLimit - state.turnPaidImageCalls);
  /** Every free extra hold, the near-miss slot's last: what an in-turn paid control shows may still be held. */
  const freeExtraHolds = () => [...state.turnFreeExtraHolds, ...(state.turnNearMissHold !== null ? [state.turnNearMissHold] : [])];
  /**
   * What the paid controls read for the turn in progress. `remainingExtraHolds` appears only while an extra slot is
   * free, so a one-call turn's view is the same object shape as before.
   */
  const pendingPaidTurn = () => Object.freeze({
    remainingImages: remainingTurnImages(), pausedProposalImages: null,
    ...(freeExtraHolds().length > 0 ? { remainingExtraHolds: Object.freeze(freeExtraHolds()) } : {}),
  });
  const takeTurnSlot = (slot: 'first' | 'near-miss' | number): TurnSlot => {
    state.turnPaidImageCalls += 1;
    if (slot === 'near-miss') {
      const hold = state.turnNearMissHold!;
      state.turnNearMissHold = null;
      return { turn: turnSequence, extraHoldMicros: hold, nearMiss: true };
    }
    if (slot === 'first') {
      state.turnFirstFree = false;
      return { turn: turnSequence, extraHoldMicros: null };
    }
    return { turn: turnSequence, extraHoldMicros: state.turnFreeExtraHolds.splice(slot, 1)[0]! };
  };
  /** Gives a never-sent or never-billed call's place back, to the turn that owned it only: a late answer from an earlier turn frees nothing in this one. */
  const freeTurnSlot = (slot: TurnSlot | null | undefined): void => {
    if (!slot || slot.turn !== turnSequence) return;
    state.turnPaidImageCalls = Math.max(0, state.turnPaidImageCalls - 1);
    if (slot.extraHoldMicros === null) state.turnFirstFree = true;
    else if (slot.nearMiss) state.turnNearMissHold = slot.extraHoldMicros;
    else state.turnFreeExtraHolds.push(slot.extraHoldMicros);
  };
  let pollAfterStopPending = false;
  const inFlightLedgerSync = new Map<string, Promise<GeneralImageSpendLedgerSnapshot | null>>();
  let stoppedTaskId: string | null = null;
  let stoppedBatchPriorReservationIds: ReadonlySet<string> | null = null;
  let localUnconfirmedSeq = 0;
  const spendLedgerPollMs = Math.max(20, Math.round(pollMs ?? 250));
  let ledgerPollActive = false;
  let ledgerPollTimer: ReturnType<typeof setTimeout> | null = null;
  const queuedLedgerSync = new Map<string, Promise<GeneralImageSpendLedgerSnapshot | null>>();

  const recomputeAssignmentReserved = (): void => {
    state.assignmentReserved = state.assignmentSettled + state.imageHeldMicros + state.imageUnconfirmedMicros;
  };

  const snapshotPriorReservationIds = (): ReadonlySet<string> =>
    new Set(
      (state.spendSnapshot?.calls ?? [])
        .filter(call => call.status === 'settled' || call.status === 'released' || call.status === 'cleared')
        .map(call => call.reservationId),
    );
  const openImageCalls = new Set<InFlightImageEdit>();
  const hasClearedCallsPendingReceipt = (): boolean =>
    state.clearedReservationIds.size > 0 || Boolean(state.spendSnapshot?.calls.some(call => call.status === 'cleared'));
  const currentLedgerQueryId = (): string | null => ports.view().assignmentId ?? state.spendSnapshot?.assignmentId ?? null;
  const ledgerKeyFor = (assignmentId: string | null): string => assignmentId ?? '';
  const shouldContinueLedgerPoll = (): boolean =>
    !ports.disposed()
    && Boolean(worker.spendLedger)
    && (state.imageHeldMicros > 0
      || state.imageUnconfirmedMicros > 0
      || openImageCalls.size > 0
      || pollAfterStopPending
      || hasClearedCallsPendingReceipt());

  const clearLedgerPollTimer = (): void => {
    if (ledgerPollTimer !== null) {
      clearTimeout(ledgerPollTimer);
      ledgerPollTimer = null;
    }
  };
  const stopLedgerPoll = (): void => {
    ledgerPollActive = false;
    clearLedgerPollTimer();
  };
  const clearOpenImageCalls = (abortCalls = true): void => {
    stopLedgerPoll();
    pollAfterStopPending = false;
    for (const activeCall of openImageCalls) {
      activeCall.settled = true;
      if (abortCalls) activeCall.callAbort.abort();
    }
    openImageCalls.clear();
    state.imageHeldMicros = 0;
    recomputeAssignmentReserved();
  };

  const buildStopSettlementFromLedger = (
    ledger: GeneralImageSpendLedgerSnapshot,
    targetTaskId: string | null,
  ): GeneralImageStopSettlement => {
    const taskCalls = targetTaskId ? ledger.calls.filter(call => call.taskId === targetTaskId) : ledger.calls;
    const stoppedCalls = stoppedBatchPriorReservationIds !== null
      ? taskCalls.filter(call => !stoppedBatchPriorReservationIds!.has(call.reservationId))
      : taskCalls;
    const totalSpentMicros = ledger.settledMicros + (ledger.unmatchedMicros ?? 0);
    const totalEstimated =
      ledger.calls.some(call => call.status === 'settled' && (call.estimated === true || call.costStatus === 'upper-bound'))
      || (ledger.unmatched ?? []).some(entry => entry.estimated);
    const overageCall =
      stoppedCalls.find(call => effectiveSpendCallOverageMicros(call) > 0)
      ?? taskCalls.find(call => effectiveSpendCallOverageMicros(call) > 0)
      ?? ledger.calls.find(call => effectiveSpendCallOverageMicros(call) > 0);
    const overage = overageCall
      ? Object.freeze({ reportedMicros: effectiveSpendCallChargedMicros(overageCall), heldMicros: overageCall.reservedMicros })
      : undefined;
    const releasedCalls = stoppedCalls.filter(call => call.status === 'released');
    const sentMeta =
      stoppedCalls.length > 1 && releasedCalls.length > 0
        ? { sentCount: stoppedCalls.length - releasedCalls.length, requestedCount: stoppedCalls.length }
        : {};
    const heldCalls = stoppedCalls.filter(call => call.status === 'held');
    if (ledger.heldMicros > 0) {
      return Object.freeze({
        status: 'settling' as const,
        totalSpentMicros,
        stoppedCallMicros: 0,
        ...(totalEstimated ? { estimated: true } : {}),
        heldMicros: ledger.heldMicros,
        unconfirmedMicros: ledger.unconfirmedMicros,
        stoppedCallCount: Math.max(1, heldCalls.length || ledger.calls.filter(call => call.status === 'held').length),
        ...sentMeta,
        ...(overage ? { overage } : {}),
      });
    }
    const unconfirmedCalls = stoppedCalls.filter(call => call.status === 'unconfirmed');
    const allUnconfirmed = ledger.calls.filter(call => call.status === 'unconfirmed');
    if (unconfirmedCalls.length > 0 || ledger.unconfirmedMicros > 0) {
      return Object.freeze({
        status: 'unconfirmed' as const,
        totalSpentMicros,
        stoppedCallMicros: 0,
        ...(totalEstimated ? { estimated: true } : {}),
        heldMicros: 0,
        unconfirmedMicros: ledger.unconfirmedMicros,
        stoppedCallCount: Math.max(1, unconfirmedCalls.length || allUnconfirmed.length),
        ...sentMeta,
        ...(overage ? { overage } : {}),
      });
    }
    const settledCalls = stoppedCalls.filter(call => call.status === 'settled');
    if (settledCalls.length > 0) {
      const stoppedCallMicros = settledCalls.reduce((sum, call) => sum + effectiveSpendCallChargedMicros(call), 0);
      const stoppedCallEstimated = settledCalls.some(call => call.estimated === true || call.costStatus === 'upper-bound');
      const statusKind = stoppedCallEstimated ? ('settled-estimated' as const) : ('settled' as const);
      return Object.freeze({
        status: statusKind,
        totalSpentMicros,
        stoppedCallMicros,
        ...(totalEstimated ? { estimated: true } : {}),
        stoppedCallEstimated,
        heldMicros: 0,
        unconfirmedMicros: 0,
        stoppedCallCount: settledCalls.length,
        ...sentMeta,
        ...(overage ? { overage } : {}),
      });
    }
    if (releasedCalls.length > 0) {
      return Object.freeze({
        status: 'released-not-sent' as const,
        totalSpentMicros,
        stoppedCallMicros: 0,
        ...(totalEstimated ? { estimated: true } : {}),
        heldMicros: 0,
        unconfirmedMicros: 0,
        stoppedCallCount: releasedCalls.length,
        ...sentMeta,
        ...(overage ? { overage } : {}),
      });
    }
    return Object.freeze({
      status: 'idle' as const,
      totalSpentMicros,
      stoppedCallMicros: 0,
      ...(totalEstimated ? { estimated: true } : {}),
      heldMicros: 0,
      unconfirmedMicros: ledger.unconfirmedMicros,
      ...sentMeta,
      ...(overage ? { overage } : {}),
    });
  };

  const applyWorkerLedger = (ledger: GeneralImageSpendLedgerSnapshot): void => {
    if (ports.disposed() || (ports.view().assignmentId !== null && ports.view().assignmentId !== ledger.assignmentId)) return;
    if (ports.hasSharedAllowance()) {
      state.spendSnapshot = ledger;
      if (ledger.blocked) state.imageServiceBlocked = 'billing';
      ports.set({ spendSnapshot: ledger, ledgerState: state.ledgerState, ledgerMessage: state.ledgerMessage, priorSpendUnknown: state.priorSpendUnknown });
      return;
    }
    if (ledger.calls.length === 0 && [...openImageCalls].some(call => !call.stopped)) return;
    state.spendSnapshot = ledger;
    for (const call of ledger.calls) {
      if (call.status === 'settled' || call.status === 'released') {
        state.clearedReservationIds.delete(call.reservationId);
      }
    }
    if (ledger.allowanceMicros > 0 || ledger.calls.length > 0 || ports.view().assignmentId === ledger.assignmentId) {
      state.assignmentAllowance = ledger.allowanceMicros;
    }
    if (ledger.priorSpendUnknown === true) state.priorSpendUnknown = true;
    state.assignmentSettled = ledger.settledMicros + (ledger.unmatchedMicros ?? 0);
    state.imageHeldMicros = ledger.heldMicros;
    state.imageUnconfirmedMicros = ledger.unconfirmedMicros;
    state.unconfirmedHolds = Object.freeze(ledger.calls.filter(call => call.status === 'unconfirmed'));
    recomputeAssignmentReserved();
    if (ledger.heldMicros === 0) {
      for (const call of [...openImageCalls]) {
        if (call.assignmentId === ledger.assignmentId && call.stopped) {
          call.settled = true;
          openImageCalls.delete(call);
        }
      }
    }
    if (ledger.heldMicros > 0 || ledger.unconfirmedMicros > 0 || hasClearedCallsPendingReceipt()) {
      pollAfterStopPending = false;
      startLedgerPoll();
    } else if (openImageCalls.size === 0) {
      pollAfterStopPending = false;
      stopLedgerPoll();
    }
    const ledgerReceipts: GeneralImageImageReceipt[] = ledger.calls
      .filter(call => call.status === 'settled' && call.chargedMicros !== undefined)
      .map(call =>
        Object.freeze({
          chargedMicros: effectiveSpendCallChargedMicros(call),
          costStatus: call.costStatus ?? 'upper-bound',
          reservedMicros: call.reservedMicros,
          ...(call.disclosure ? { disclosure: call.disclosure } : {}),
          ...(call.usage ? { usage: call.usage } : {}),
          ...(call.usageStatus ? { usageStatus: call.usageStatus } : {}),
          ...(call.upstreamFailure ? { upstreamFailure: call.upstreamFailure } : {}),
        }),
      );
    const hadBillingOverage = ledger.calls.some(call => effectiveSpendCallOverageMicros(call) > 0);
    if (hadBillingOverage) state.imageServiceBlocked = 'billing';
    const nextSettlement = ports.view().phase === 'stopped' ? buildStopSettlementFromLedger(ledger, stoppedTaskId) : ports.view().stopSettlement;
    const prevStatus = ports.view().stopSettlement?.status ?? null;
    const prevSpent = ports.view().stopSettlement?.totalSpentMicros ?? null;
    const prevHeld = ports.view().stopSettlement?.heldMicros ?? null;
    const prevUnconfirmed = ports.view().stopSettlement?.unconfirmedMicros ?? null;
    ports.set({
      spendSnapshot: ledger,
      ledgerState: state.ledgerState,
      ledgerMessage: state.ledgerMessage,
      priorSpendUnknown: state.priorSpendUnknown,
      imageCostMicros: state.assignmentReserved,
      imageHeldMicros: state.imageHeldMicros,
      imageUnconfirmedMicros: state.imageUnconfirmedMicros,
      unconfirmedHolds: state.unconfirmedHolds,
      ...(ledgerReceipts.length > 0 ? { imageReceipts: Object.freeze(ledgerReceipts) } : {}),
      ...(ports.view().phase === 'stopped' ? { stopSettlement: nextSettlement } : {}),
    });
    if (
      ports.view().phase === 'stopped'
      && nextSettlement
      && (nextSettlement.status !== prevStatus
        || nextSettlement.totalSpentMicros !== prevSpent
        || nextSettlement.heldMicros !== prevHeld
        || nextSettlement.unconfirmedMicros !== prevUnconfirmed)
    ) {
      ports.journal(generalImageStopSettlementCopy(nextSettlement, usedAgyPlan(ports.view())));
    }
  };

  const scheduleNextLedgerPoll = (): void => {
    if (!ledgerPollActive) return;
    if (!shouldContinueLedgerPoll()) {
      stopLedgerPoll();
      return;
    }
    const key = ledgerKeyFor(currentLedgerQueryId());
    if (inFlightLedgerSync.has(key) || queuedLedgerSync.has(key) || ledgerPollTimer !== null) return;
    ledgerPollTimer = setTimeout(() => {
      ledgerPollTimer = null;
      if (!ledgerPollActive || !shouldContinueLedgerPoll()) {
        stopLedgerPoll();
        return;
      }
      void syncFromWorkerLedger();
    }, spendLedgerPollMs);
  };
  const startLedgerPoll = (): void => {
    if (ports.disposed() || !worker.spendLedger) return;
    ledgerPollActive = true;
    scheduleNextLedgerPoll();
  };
  const executeLedgerSync = async (
    queryAssignmentId: string | null,
    key: string,
  ): Promise<GeneralImageSpendLedgerSnapshot | null> => {
    if (ports.disposed() || !worker.spendLedger) return null;
    let run: Promise<GeneralImageSpendLedgerSnapshot | null> | null = null;
    run = (async (): Promise<GeneralImageSpendLedgerSnapshot | null> => {
      try {
        const response = await worker.spendLedger!(queryAssignmentId, new AbortController().signal);
        if (ports.disposed()) return null;
        if (queryAssignmentId !== null && ports.view().assignmentId !== null && ports.view().assignmentId !== queryAssignmentId) return null;
        state.ledgerState = response.ledgerState ?? 'ready';
        state.ledgerMessage = response.ledgerMessage ?? null;
        if (response.priorSpendUnknown === true) state.priorSpendUnknown = true;
        if (response.assignment) {
          applyWorkerLedger(response.assignment);
          return response.assignment;
        }
        const relevantUnconfirmed =
          queryAssignmentId !== null
            ? response.unconfirmed.filter(entry => entry.assignmentId === queryAssignmentId)
            : response.unconfirmed;
        state.unconfirmedHolds = Object.freeze([...relevantUnconfirmed]);
        state.imageUnconfirmedMicros = relevantUnconfirmed.reduce((sum, entry) => sum + entry.reservedMicros, 0);
        recomputeAssignmentReserved();
        if (state.imageUnconfirmedMicros > 0 || hasClearedCallsPendingReceipt()) {
          pollAfterStopPending = false;
          startLedgerPoll();
        } else if (state.imageHeldMicros === 0 && openImageCalls.size === 0) {
          pollAfterStopPending = false;
          stopLedgerPoll();
        }
        ports.set({
          ledgerState: state.ledgerState,
          ledgerMessage: state.ledgerMessage,
          priorSpendUnknown: state.priorSpendUnknown,
          imageCostMicros: state.assignmentReserved,
          imageUnconfirmedMicros: state.imageUnconfirmedMicros,
          unconfirmedHolds: state.unconfirmedHolds,
        });
        return null;
      } catch {
        return null;
      } finally {
        if (inFlightLedgerSync.get(key) === run) inFlightLedgerSync.delete(key);
        if (ledgerPollActive && !queuedLedgerSync.has(key)) scheduleNextLedgerPoll();
      }
    })();
    inFlightLedgerSync.set(key, run);
    return await run;
  };
  const syncFromWorkerLedger = (explicitAssignmentId?: string | null): Promise<GeneralImageSpendLedgerSnapshot | null> => {
    if (ports.disposed() || !worker.spendLedger) return Promise.resolve(null);
    const queryAssignmentId = explicitAssignmentId !== undefined ? explicitAssignmentId : currentLedgerQueryId();
    const key = ledgerKeyFor(queryAssignmentId);
    const existing = inFlightLedgerSync.get(key);
    if (existing) {
      const queued = queuedLedgerSync.get(key);
      if (queued) return queued;
      const followUp = existing.then(() => {
        if (queuedLedgerSync.get(key) === followUp) queuedLedgerSync.delete(key);
        if (ports.disposed() || !worker.spendLedger) return null;
        return executeLedgerSync(queryAssignmentId, key);
      });
      queuedLedgerSync.set(key, followUp);
      return followUp;
    }
    return executeLedgerSync(queryAssignmentId, key);
  };

  const settleStoppedImageEdit = (
    activeCall: InFlightImageEdit,
    outcome:
      | Readonly<{ kind: 'receipt'; receipt: GeneralImageImageReceipt }>
      | Readonly<{ kind: 'notSent' }>
      | Readonly<{ kind: 'unconfirmed' }>,
    neverDispatched = false,
  ): void => {
    if (activeCall.settled || ports.disposed()) return;
    activeCall.settled = true;
    openImageCalls.delete(activeCall);
    if (ports.view().assignmentId !== activeCall.assignmentId) return;
    if (worker.spendLedger && !neverDispatched) {
      void syncFromWorkerLedger();
      return;
    }
    state.imageHeldMicros = Math.max(0, state.imageHeldMicros - activeCall.reserved);
    let appendedReceipt: GeneralImageImageReceipt | null = null;
    if (outcome.kind === 'receipt') {
      const receipt = outcome.receipt;
      const unverifiedLateAfterContinuation =
        ports.view().taskId !== activeCall.taskId && receipt.costStatus === 'reported' && receipt.usage === undefined
        && receipt.usageStatus !== 'no-charge-reported' && receipt.usageStatus !== 'not-billed-provider-docs';
      const effectiveCharge = unverifiedLateAfterContinuation
        ? Math.max(activeCall.reserved, receipt.chargedMicros)
        : receipt.chargedMicros;
      state.assignmentSettled += effectiveCharge;
      if (ports.view().taskId === activeCall.taskId) state.taskImageCeilings -= activeCall.reserved - effectiveCharge;
      if (!unverifiedLateAfterContinuation) {
        appendedReceipt = { ...receipt, reservedMicros: receipt.reservedMicros ?? activeCall.reserved };
      }
      if (effectiveCharge > activeCall.reserved) state.imageServiceBlocked = 'billing';
    } else if (outcome.kind === 'notSent') {
      if (ports.view().taskId === activeCall.taskId) {
        state.taskImageCeilings -= activeCall.reserved;
        if (activeCall.kind === 'single') freeTurnSlot(activeCall.slot);
        else state.turnPaidImageCalls = Math.max(0, state.turnPaidImageCalls - activeCall.count);
      }
    } else {
      const entry: GeneralImageSpendCallEntry = Object.freeze({
        reservationId: `unconfirmed-${++localUnconfirmedSeq}`,
        assignmentId: activeCall.assignmentId ?? 'assignment',
        taskId: activeCall.taskId ?? 'task',
        status: 'unconfirmed',
        reservedMicros: activeCall.reserved,
        heldAt: ports.now(),
      });
      state.unconfirmedHolds = Object.freeze([...state.unconfirmedHolds, entry]);
      state.imageUnconfirmedMicros += activeCall.reserved;
    }
    recomputeAssignmentReserved();
    let settlement: GeneralImageStopSettlement | undefined;
    if (ports.view().phase === 'stopped') {
      if (state.imageHeldMicros > 0) {
        settlement = Object.freeze({
          status: 'settling' as const,
          totalSpentMicros: state.assignmentSettled,
          stoppedCallMicros: 0,
          heldMicros: state.imageHeldMicros,
          unconfirmedMicros: state.imageUnconfirmedMicros,
          stoppedCallCount: Math.max(1, [...openImageCalls].reduce((sum, c) => sum + c.count, 0)),
        });
      } else if (outcome.kind === 'unconfirmed' || state.imageUnconfirmedMicros > 0) {
        settlement = Object.freeze({
          status: 'unconfirmed' as const,
          totalSpentMicros: state.assignmentSettled,
          stoppedCallMicros: 0,
          heldMicros: 0,
          unconfirmedMicros: state.imageUnconfirmedMicros,
          stoppedCallCount: activeCall.count,
        });
      } else if (outcome.kind === 'receipt') {
        const receipt = outcome.receipt;
        const reported = receipt.costStatus === 'actual' || receipt.costStatus === 'reported';
        const overage =
          receipt.chargedMicros > activeCall.reserved
            ? Object.freeze({ reportedMicros: receipt.chargedMicros, heldMicros: activeCall.reserved })
            : undefined;
        settlement = Object.freeze({
          status: reported ? ('settled' as const) : ('settled-estimated' as const),
          stoppedCallMicros: receipt.chargedMicros,
          totalSpentMicros: state.assignmentSettled,
          ...(reported ? {} : { estimated: true }),
          heldMicros: 0,
          unconfirmedMicros: 0,
          stoppedCallCount: activeCall.count,
          ...(overage ? { overage } : {}),
        });
      } else {
        settlement = Object.freeze({
          status: 'released-not-sent' as const,
          stoppedCallMicros: 0,
          totalSpentMicros: state.assignmentSettled,
          heldMicros: 0,
          unconfirmedMicros: 0,
          stoppedCallCount: activeCall.count,
        });
      }
    }
    ports.set({
      imageCostMicros: state.assignmentReserved,
      imageHeldMicros: state.imageHeldMicros,
      imageUnconfirmedMicros: state.imageUnconfirmedMicros,
      unconfirmedHolds: state.unconfirmedHolds,
      ...(settlement ? { stopSettlement: settlement } : {}),
      ...(appendedReceipt ? { imageReceipts: [...(ports.view().imageReceipts ?? []), appendedReceipt] } : {}),
    });
    if (settlement) ports.journal(generalImageStopSettlementCopy(settlement, usedAgyPlan(ports.view())));
  };

  /**
   * The slot a removal's marked second try takes: the near-miss slot when the turn was planned with one, and no other. In a
   * turn without one (the allowance dropped it, or it is switched off) a second draft may take an ordinary slot, but as an
   * extra call only after a picture came back.
   */
  function secondTrySlot(holdMicros: number): 'first' | 'near-miss' | number | null {
    if (nearMissSlotFits(turnSlots(), holdMicros)) return 'near-miss';
    if (turnNearMissPlanned || !state.turnFirstFree && !state.turnLastReplyArrived) return null;
    return paidTurnSlotFor(turnSlots(), holdMicros);
  }

  function dispatchImageEdit<Result, RequestToken>(
    request: Parameters<GeneralImageWorkerPort['imageEdit']>[0], run: PaidImageRun<Result, RequestToken>,
  ): Promise<Result> {
    return dispatchPaidCall({
      holdMicros: request.maxCostMicros,
      imageService: request.imageService,
      references: request.approvedReferenceDigests ?? [],
      // The last look at what leaves. The route asks the same question earlier; one that did not is stopped here, unreserved.
      admit() { if (ports.needsWholePhotoClick?.(request)) throw new WholePhotoConsentRequiredError(); },
      mayTakeSlot: () => request.cropOnly === true || wholePhotoMayTakeSlot(request.imageService, state.turnFirstFree),
      send: (signal, onPartial, onDispatch) => worker.imageEdit(request, signal, onPartial, onDispatch,
        { ...(run.nearMiss === true ? { refuseRepeat: true as const } : {}), run: `${request.intentEpoch ?? 0}-${turnSequence}`,
          ...(run.showDoubts === true ? { showDoubts: true as const } : {}) }),
    }, run);
  }

  /**
   * The one call of a direct picture (`directPictureRun.ts`). The person's press for it is already with the engine, which
   * refuses the call without it; here it takes the turn's first place, under the hold its card showed, and no other.
   */
  async function dispatchDirectPicture<Result, RequestToken>(request: DirectPictureRequest, run: PaidImageRun<Result, RequestToken>): Promise<Result> {
    let answered: unknown;
    try {
      return await dispatchPaidCall({
        holdMicros: request.maxCostMicros,
        imageService: request.imageService,
        references: [],
        admit() { if (!worker.directPicture) throw new GeneralImageImageServiceError('input', 'notSent'); },
        mayTakeSlot: () => state.turnFirstFree,
        send: signal => worker.directPicture!(request, signal).catch((error: unknown) => { answered = error; throw error; }),
      }, run);
    } catch (error) {
      // The run says in its own line what the service answered, so it gets that and not the planner's version of it.
      throw answered ?? error;
    }
  }

  async function dispatchPaidCall<Result, RequestToken>(
    call: Readonly<{
      holdMicros: number;
      imageService: Parameters<GeneralImageWorkerPort['imageEdit']>[0]['imageService'];
      references: readonly string[];
      /** Throws when the person has not agreed to what this call would send. */
      admit: () => void;
      mayTakeSlot: () => boolean;
      send: (signal: AbortSignal, onPartial: GeneralImagePartialPreviewListener, onDispatch: GeneralImageImageEditDispatchListener) => ReturnType<GeneralImageWorkerPort['imageEdit']>;
    }>,
    run: PaidImageRun<Result, RequestToken>,
  ): Promise<Result> {
    const { signal, onDelivered } = run;
    const reserved = call.holdMicros;
    const approvedReferenceDigests = call.references;
    // Stopped while this call was being prepared: nothing is reserved, and the stopped view keeps its settlement.
    if (!run.live() || signal.aborted) throw new Error('Generative source stopped before dispatch.');
    call.admit();
    // The reservation point: a call that fits no free slot of the turn is refused here, unsent and unreserved,
    // even if a route did not ask first. The first call must fit the hold shown for it; a later call an extra slot's hold.
    // A removal's marked second try has its own rule (`secondTrySlot`); every other call never sees the near-miss slot.
    const freeSlot = state.turnPaidImageCalls >= state.turnPaidImageCallLimit || !call.mayTakeSlot() ? null
      : run.nearMiss === true ? secondTrySlot(reserved)
        : paidTurnSlotFor(turnSlots(), reserved);
    if (freeSlot === null) {
      throw new SourceUnavailableError('source:generative', 'Generative image service is not allowed within the current consent or spending limit.');
    }
    state.imageHeldMicros += reserved;
    recomputeAssignmentReserved();
    state.taskImageCeilings += reserved;
    state.taskImageCalls += 1;
    const slot = takeTurnSlot(freeSlot);
    lastTurnSlot = slot;
    lastTurnReserved = reserved;
    state.turnLastReplyArrived = false;
    const reservationAssignment = ports.view().assignmentId;
    const reservationTask = ports.view().taskId;
    const inFlight: InFlightImageEdit = {
      assignmentId: reservationAssignment,
      taskId: reservationTask,
      reserved,
      count: 1,
      slot,
      kind: 'single',
      priorReservationIds: snapshotPriorReservationIds(),
      callAbort: new AbortController(),
      stopped: false,
      settled: false,
    };
    openImageCalls.add(inFlight);
    const ownsImageRun = () => run.live() && ports.view().assignmentId === reservationAssignment && ports.view().taskId === reservationTask;
    const active = run.begin(reserved);
    let keepActiveForLateSettlement = false;
    ports.set({
      phase: 'experimenting',
      imageCostMicros: state.assignmentReserved,
      imageHeldMicros: state.imageHeldMicros,
      stopSettlement: null,
      ...(approvedReferenceDigests.length > 0
        ? { sentApprovedReferenceDigests: Object.freeze([...new Set([...(ports.view().sentApprovedReferenceDigests ?? []), ...approvedReferenceDigests])]) }
        : {}),
    });
    if (!ownsImageRun() || signal.aborted) {
      settleStoppedImageEdit(inFlight, { kind: 'notSent' }, true);
      run.end(active);
      throw new Error('Generative source stopped before dispatch.');
    }
    try {
      const editPromise = call.send(
        inFlight.callAbort.signal,
        partial => {
          if (ownsImageRun()) {
            ports.set({ partialPreview: Object.freeze({ ...partial, origin: 'service-stream' as const }) });
          }
        },
        // Display only: where this call was sent. Holds, receipts and the snapshot never read it.
        dispatch => {
          if (ownsImageRun()) ports.set({ imageEditDispatch: dispatch });
        },
      );
      let detachedOnStop = false;
      const service = await new Promise<Awaited<typeof editPromise> | null>((resolve, reject) => {
        const onAbort = () => {
          detachedOnStop = true;
          keepActiveForLateSettlement = true;
          inFlight.callAbort.abort();
          resolve(null);
        };
        editPromise.then(
          value => {
            signal.removeEventListener('abort', onAbort);
            // A picture came, so what this service answered last no longer stands, whether or not the turn was stopped.
            if (call.imageService) restPictures(call.imageService.provider, null);
            if (detachedOnStop) {
              try {
                const validCharge =
                  Number.isSafeInteger(value.chargedMicros)
                  && value.chargedMicros >= 0
                  && (value.chargedMicros <= reserved || value.costStatus === 'actual');
                settleStoppedImageEdit(inFlight, {
                  kind: 'receipt',
                  receipt: validCharge
                    ? generalImageReceiptFromResult(value)
                    : { chargedMicros: reserved, costStatus: 'upper-bound', reservedMicros: reserved },
                });
              } finally {
                run.end(active);
              }
              return;
            }
            resolve(value);
          },
          error => {
            signal.removeEventListener('abort', onAbort);
            if (detachedOnStop) {
              try {
                const classified = error instanceof GeneralImageImageServiceError ? error : null;
                if (classified?.receipt) settleStoppedImageEdit(inFlight, { kind: 'receipt', receipt: classified.receipt });
                else if (classified?.dispatch === 'notSent') settleStoppedImageEdit(inFlight, { kind: 'notSent' });
                else if (classified?.dispatch === 'sent') {
                  settleStoppedImageEdit(inFlight, {
                    kind: 'receipt',
                    receipt: { chargedMicros: reserved, costStatus: 'upper-bound', reservedMicros: reserved },
                  });
                } else settleStoppedImageEdit(inFlight, { kind: 'unconfirmed' });
              } finally {
                run.end(active);
              }
              return;
            }
            reject(error);
          },
        );
        if (signal.aborted) onAbort();
        else signal.addEventListener('abort', onAbort, { once: true });
      });
      if (detachedOnStop || service === null || inFlight.settled) {
        throw new Error('Generative source stopped before completion.');
      }
      inFlight.settled = true;
      openImageCalls.delete(inFlight);
      state.imageHeldMicros = Math.max(0, state.imageHeldMicros - reserved);
      const validCharge =
        Number.isSafeInteger(service.chargedMicros)
        && service.chargedMicros >= 0
        && (service.chargedMicros <= reserved || service.costStatus === 'actual');
      if (validCharge && (service.costStatus === 'actual' || service.costStatus === 'reported' || service.costStatus === 'upper-bound')) {
        state.assignmentSettled += service.chargedMicros;
        state.taskImageCeilings -= reserved - service.chargedMicros;
      } else {
        state.assignmentSettled += reserved;
      }
      recomputeAssignmentReserved();
      const receipt = { ...generalImageReceiptFromResult(service), reservedMicros: reserved };
      const overcharged = service.chargedMicros > reserved;
      if (overcharged) state.imageServiceBlocked = 'billing';
      ports.set({
        imageCostMicros: state.assignmentReserved,
        imageHeldMicros: state.imageHeldMicros,
        pendingPaidTurn: pendingPaidTurn(),
        imageReceipts: [...(ports.view().imageReceipts ?? []), receipt],
      });
      if (worker.spendLedger) void syncFromWorkerLedger();
      if (!ownsImageRun()) throw new Error('Run superseded after generative source.');
      if (slot.turn === turnSequence && !overcharged && billIsKnown(receipt)) state.turnLastReplyArrived = true;
      return onDelivered(service);
    } catch (error) {
      if (!inFlight.settled && !keepActiveForLateSettlement) {
        inFlight.settled = true;
        openImageCalls.delete(inFlight);
        state.imageHeldMicros = Math.max(0, state.imageHeldMicros - reserved);
        const classified = error instanceof GeneralImageImageServiceError ? error : null;
        const errReceipt = classified?.receipt;
        if (classified?.dispatch === 'notSent') {
          state.taskImageCeilings -= reserved;
          state.taskImageCalls = Math.max(0, state.taskImageCalls - 1);
          freeTurnSlot(slot);
        } else if (errReceipt) {
          // A failed or refused reply billed above its hold stops the service at once, as a delivered one does: the person
          // was shown the sum of the holds, so nothing more may be sent on top of an overage.
          if (errReceipt.chargedMicros > reserved) state.imageServiceBlocked = 'billing';
          else if (slot.turn === turnSequence && classified?.dispatch === 'sent' && errReceipt.chargedMicros > 0 && billIsKnown(errReceipt)
            && !classified.imageProviderRefusal && classified.reason !== undefined && REFUSED_PICTURE_REASONS.has(classified.reason)) {
            state.turnLastReplyArrived = true;
          }
          const charge = errReceipt.chargedMicros;
          state.assignmentSettled += charge;
          state.taskImageCeilings -= reserved - charge;
          if (canAutoRetryPaidImageFailure(errReceipt)) freeTurnSlot(slot);
        } else {
          state.assignmentSettled += reserved;
        }
        recomputeAssignmentReserved();
        const refusal = classified?.imageProviderRefusal ?? imageProviderRefusalOfReason(classified?.reason);
        if (classified && (classified.kind === 'billing' || classified.kind === 'auth' || classified.kind === 'model-unavailable'
          || (classified.reason !== undefined && ENDS_IMAGE_CALLS.has(classified.reason)))) {
          state.imageServiceBlocked = classified.kind;
        }
        if (refusal) {
          state.imageServiceBlocked = 'billing';
          const declined = GENERAL_IMAGE_PROVIDER_REFUSAL_COPY.declined(refusal);
          restPictures(refusal.provider, declined, refusal.reason === 'no-room' ? PICTURE_NO_ROOM_REST_MS : PICTURE_LIMIT_REST_MS);
          const text = `${declined} ${refusal.reason === 'no-room' ? GENERAL_IMAGE_PROVIDER_REFUSAL_COPY.tryLater : GENERAL_IMAGE_PROVIDER_REFUSAL_COPY.newRequest}`;
          ports.journal(text, 'failure');
          ports.set({
            imageCostMicros: state.assignmentReserved,
            imageHeldMicros: state.imageHeldMicros,
            pendingPaidTurn: pendingPaidTurn(),
            ...(errReceipt ? { imageReceipts: [...(ports.view().imageReceipts ?? []), errReceipt] } : {}),
            notice: { kind: 'image-provider-refused', text },
          });
        } else {
          ports.set({
            imageCostMicros: state.assignmentReserved,
            imageHeldMicros: state.imageHeldMicros,
            pendingPaidTurn: pendingPaidTurn(),
            ...(errReceipt ? { imageReceipts: [...(ports.view().imageReceipts ?? []), errReceipt] } : {}),
          });
        }
        if (worker.spendLedger) void syncFromWorkerLedger();
        // A settled paid failure ends this source attempt after its receipt is recorded.
        // Verified empty replies return to the program task for fresh budget and single-retry admission.
        if (classified?.dispatch === 'sent' && errReceipt && !canAutoRetryPaidImageFailure(errReceipt)
          && !isVerifiedEmptyImageReply(classified)) {
          const unavailable = new SourceUnavailableError('source:generative', classified.message);
          // Read by the graphic print alone, which counts a charged reply the service refused among its tries.
          if (errReceipt.chargedMicros > 0) {
            Object.defineProperty(unavailable, 'replyCharged', { value: true });
            // A provider refusal is never a fault of the print itself, whatever reason rides with it.
            if (classified.reason && !refusal) {
              Object.defineProperty(unavailable, 'replyRefusal', { value: classified.reason });
              if (classified.detail) Object.defineProperty(unavailable, 'replyDetail', { value: classified.detail });
            }
          }
          throw unavailable;
        }
      }
      throw error;
    } finally {
      if (!keepActiveForLateSettlement) run.end(active);
    }
  }

  async function prepareAssignment(
    nextAssignmentId: string,
    chosenAllowance: number,
    signal: AbortSignal,
    current: () => boolean,
  ): Promise<boolean> {
    if (worker.spendLedger && !ports.hasSharedAllowance()) {
      try {
        const startKey = ledgerKeyFor(nextAssignmentId);
        const pendingForAssignment = inFlightLedgerSync.get(startKey);
        if (pendingForAssignment) {
          await pendingForAssignment;
          if (!current()) return false;
        }
        const ledgerResp = await worker.spendLedger(nextAssignmentId, signal);
        if (!current()) return false;
        state.ledgerState = ledgerResp.ledgerState ?? 'ready';
        state.ledgerMessage = ledgerResp.ledgerMessage ?? null;
        if (ledgerResp.priorSpendUnknown === true) state.priorSpendUnknown = true;
        if (state.ledgerState !== 'ready') {
          ports.set({ ledgerState: state.ledgerState, ledgerMessage: state.ledgerMessage, priorSpendUnknown: state.priorSpendUnknown });
          if (chosenAllowance > 0) {
            if (state.ledgerState === 'locked' && worker.setSpendAllowance) {
              try {
                const registered = await worker.setSpendAllowance(nextAssignmentId, chosenAllowance, signal, { createOnly: true });
                if (!current()) return false;
                state.ledgerState = 'ready';
                state.ledgerMessage = null;
                applyWorkerLedger(registered.assignment);
              } catch (error) {
                if (!current()) return false;
                if (error instanceof GeneralImageAllowanceMismatchError) {
                  state.ledgerState = 'ready';
                  state.ledgerMessage = null;
                  if (error.assignment) applyWorkerLedger(error.assignment);
                  ports.set({ phase: 'failed', terminalReason: 'internal', error: error.message });
                  return false;
                }
                const refusalMessage = error instanceof Error && error.message ? error.message : state.ledgerMessage ?? SPEND_LEDGER_UNREADABLE_MESSAGE;
                state.ledgerMessage = refusalMessage;
                ports.set({ phase: 'failed', terminalReason: 'internal', ledgerState: state.ledgerState, ledgerMessage: state.ledgerMessage, error: refusalMessage });
                return false;
              }
            } else {
              ports.set({ phase: 'failed', terminalReason: 'internal', error: state.ledgerMessage ?? SPEND_LEDGER_UNREADABLE_MESSAGE });
              return false;
            }
          }
        } else if (ledgerResp.assignment !== null) {
          applyWorkerLedger(ledgerResp.assignment);
          if (ledgerResp.assignment.allowanceMicros !== chosenAllowance) {
            ports.set({
              phase: 'failed',
              terminalReason: 'internal',
              error: `The spending limit for this request is now ${formatGeneralImageMoney(ledgerResp.assignment.allowanceMicros)}. Review the updated limit before starting.`,
            });
            return false;
          }
        } else {
          const relevantUnconfirmed = ledgerResp.unconfirmed.filter(entry => entry.assignmentId === nextAssignmentId);
          state.unconfirmedHolds = Object.freeze([...relevantUnconfirmed]);
          state.imageUnconfirmedMicros = relevantUnconfirmed.reduce((sum, entry) => sum + entry.reservedMicros, 0);
          recomputeAssignmentReserved();
          ports.set({ ledgerState: state.ledgerState, ledgerMessage: state.ledgerMessage, priorSpendUnknown: state.priorSpendUnknown, imageCostMicros: state.assignmentReserved, imageUnconfirmedMicros: state.imageUnconfirmedMicros, unconfirmedHolds: state.unconfirmedHolds });
          if (worker.setSpendAllowance) {
            try {
              const registered = await worker.setSpendAllowance(nextAssignmentId, chosenAllowance, signal, { createOnly: true });
              if (!current()) return false;
              applyWorkerLedger(registered.assignment);
            } catch (error) {
              if (!current()) return false;
              if (error instanceof GeneralImageAllowanceMismatchError) {
                if (error.assignment) applyWorkerLedger(error.assignment);
                ports.set({ phase: 'failed', terminalReason: 'internal', error: error.message });
                return false;
              }
              if (chosenAllowance > 0) {
                ports.set({ phase: 'failed', terminalReason: 'internal', error: error instanceof Error ? error.message : SPEND_LEDGER_UNREADABLE_MESSAGE });
                return false;
              }
            }
          }
        }
      } catch {
        if (!current()) return false;
      }
    }
    return current();
  }

  function claimStop(): GeneralImageStopSettlement {
    stoppedTaskId = ports.view().taskId;
    const pendingCalls = [...openImageCalls].filter(call => !call.settled && call.assignmentId === ports.view().assignmentId);
    stoppedBatchPriorReservationIds =
      pendingCalls.length > 0 ? new Set(pendingCalls.flatMap(call => [...call.priorReservationIds])) : null;
    const anyEstimated =
      (ports.view().imageReceipts ?? []).some(receipt => receipt.costStatus === 'upper-bound')
      || (state.spendSnapshot?.calls.some(call => call.status === 'settled' && (call.estimated === true || call.costStatus === 'upper-bound')) ?? false);
    const overageCall = state.spendSnapshot?.calls.find(call => effectiveSpendCallOverageMicros(call) > 0);
    const overage = overageCall
      ? Object.freeze({ reportedMicros: effectiveSpendCallChargedMicros(overageCall), heldMicros: overageCall.reservedMicros })
      : undefined;
    let stopSettlement: GeneralImageStopSettlement;
    if (pendingCalls.length > 0 || state.imageHeldMicros > 0) {
      for (const pendingCall of pendingCalls) pendingCall.stopped = true;
      const stoppedCallCount = Math.max(1, pendingCalls.reduce((sum, call) => sum + call.count, 0));
      stopSettlement = Object.freeze({
        status: 'settling' as const,
        totalSpentMicros: state.assignmentSettled,
        stoppedCallMicros: 0,
        ...(anyEstimated ? { estimated: true } : {}),
        heldMicros: state.imageHeldMicros,
        unconfirmedMicros: state.imageUnconfirmedMicros,
        stoppedCallCount,
        ...(overage ? { overage } : {}),
      });
    } else if (state.imageUnconfirmedMicros > 0) {
      stopSettlement = Object.freeze({
        status: 'unconfirmed' as const,
        totalSpentMicros: state.assignmentSettled,
        stoppedCallMicros: 0,
        ...(anyEstimated ? { estimated: true } : {}),
        heldMicros: 0,
        unconfirmedMicros: state.imageUnconfirmedMicros,
        stoppedCallCount: Math.max(1, state.unconfirmedHolds.length),
        ...(overage ? { overage } : {}),
      });
    } else {
      stopSettlement = Object.freeze({
        status: 'idle' as const,
        totalSpentMicros: state.assignmentSettled,
        stoppedCallMicros: 0,
        ...(anyEstimated ? { estimated: true } : {}),
        heldMicros: 0,
        unconfirmedMicros: 0,
        ...(overage ? { overage } : {}),
      });
    }
    return stopSettlement;
  }

  async function clearHold(reservationId: string, assignmentId?: string): Promise<boolean> {
    if (ports.disposed() || !reservationId.trim()) return false;
    const holdEntry = state.unconfirmedHolds.find(entry => entry.reservationId === reservationId) ?? null;
    const targetAssignmentId = assignmentId ?? holdEntry?.assignmentId ?? ports.view().assignmentId;
    if (worker.clearUnconfirmedHold) {
      if (!targetAssignmentId || (ports.view().assignmentId !== null && targetAssignmentId !== ports.view().assignmentId)) return false;
      try {
        const response = await worker.clearUnconfirmedHold(reservationId, targetAssignmentId, new AbortController().signal);
        if (ports.disposed()) return false;
        if (response.cleared) {
          state.clearedReservationIds.add(reservationId);
          startLedgerPoll();
        }
        if (response.assignment && (ports.view().assignmentId === null || response.assignment.assignmentId === ports.view().assignmentId)) {
          applyWorkerLedger(response.assignment);
          return response.cleared;
        }
        await syncFromWorkerLedger();
        return response.cleared;
      } catch {
        return false;
      }
    }
    if (assignmentId !== undefined && holdEntry && holdEntry.assignmentId !== assignmentId) return false;
    const nextHolds = state.unconfirmedHolds.filter(entry => entry.reservationId !== reservationId);
    if (nextHolds.length === state.unconfirmedHolds.length) return false;
    state.unconfirmedHolds = Object.freeze(nextHolds);
    state.imageUnconfirmedMicros = nextHolds.reduce((sum, entry) => sum + entry.reservedMicros, 0);
    recomputeAssignmentReserved();
    const anyEstimated = (ports.view().imageReceipts ?? []).some(r => r.costStatus === 'upper-bound');
    const nextSettlement =
      ports.view().phase === 'stopped'
        ? Object.freeze(
            state.imageHeldMicros > 0
              ? {
                  status: 'settling' as const,
                  totalSpentMicros: state.assignmentSettled,
                  stoppedCallMicros: 0,
                  ...(anyEstimated ? { estimated: true } : {}),
                  heldMicros: state.imageHeldMicros,
                  unconfirmedMicros: state.imageUnconfirmedMicros,
                }
              : state.imageUnconfirmedMicros > 0
                ? {
                    status: 'unconfirmed' as const,
                    totalSpentMicros: state.assignmentSettled,
                    stoppedCallMicros: 0,
                    ...(anyEstimated ? { estimated: true } : {}),
                    heldMicros: 0,
                    unconfirmedMicros: state.imageUnconfirmedMicros,
                  }
                : {
                    status: 'idle' as const,
                    totalSpentMicros: state.assignmentSettled,
                    stoppedCallMicros: 0,
                    ...(anyEstimated ? { estimated: true } : {}),
                    heldMicros: 0,
                    unconfirmedMicros: 0,
                  },
          )
        : ports.view().stopSettlement;
    ports.set({
      imageCostMicros: state.assignmentReserved,
      imageUnconfirmedMicros: state.imageUnconfirmedMicros,
      unconfirmedHolds: state.unconfirmedHolds,
      ...(ports.view().phase === 'stopped' ? { stopSettlement: nextSettlement } : {}),
    });
    return true;
  }

  async function setAllowance(allowanceMicros: number): Promise<boolean> {
    const assignmentId = ports.view().assignmentId;
    if (ports.disposed() || !assignmentId || !Number.isSafeInteger(allowanceMicros) || allowanceMicros < 0) return false;
    if (!worker.setSpendAllowance) {
      state.assignmentAllowance = allowanceMicros;
      return true;
    }
    try {
      const response = await worker.setSpendAllowance(assignmentId, allowanceMicros, new AbortController().signal);
      if (ports.disposed()) return false;
      applyWorkerLedger(response.assignment);
      return true;
    } catch {
      return false;
    }
  }

  async function resetUnreadable(): Promise<boolean> {
    if (ports.disposed() || !worker.resetUnreadableSpendLedger) return false;
    try {
      const response = await worker.resetUnreadableSpendLedger(new AbortController().signal);
      if (ports.disposed()) return false;
      state.ledgerState = response.ledgerState;
      state.ledgerMessage = null;
      state.priorSpendUnknown = response.priorSpendUnknown;
      ports.set({ ledgerState: state.ledgerState, ledgerMessage: state.ledgerMessage, priorSpendUnknown: state.priorSpendUnknown });
      await syncFromWorkerLedger();
      return response.reset;
    } catch (error) {
      // The record may be in use or readable by now, and then the panel has words for that.
      await syncFromWorkerLedger();
      if (!ports.disposed() && state.ledgerState === 'unreadable') {
        state.ledgerMessage = error instanceof Error && isSpendRecordBlockedMessage(error.message) ? error.message : SPEND_RECORD_BLOCKED.other;
        ports.set({ ledgerState: state.ledgerState, ledgerMessage: state.ledgerMessage });
      }
      return false;
    }
  }

  async function refresh(assignmentId?: string | null): Promise<boolean> {
    if (ports.disposed() || !worker.spendLedger) return false;
    await syncFromWorkerLedger(assignmentId);
    return !ports.disposed();
  }


  function clearStop() {
    stoppedTaskId = null;
    stoppedBatchPriorReservationIds = null;
  }

  /**
   * Begins a turn: its own first call, plus the extra slots its routes declared (`1` is a one-call turn). The
   * extras are not usable until `planTurn` gives them holds. `shownSlots` is what the turn's controls word it with
   * (`shownTurnExtraSlots`); absent, the declared slots. It is never fewer than the declared slots.
   */
  function startTurn(extraSlots: readonly PaidTurnSlotKind[] | 1 = 1, shownSlots: readonly PaidTurnSlotKind[] = []) {
    turnDeclaredExtras = extraSlots === 1 ? [] : extraSlots;
    turnShownExtras = shownSlots.length > turnDeclaredExtras.length ? shownSlots : turnDeclaredExtras;
    turnPlanned = false;
    turnEmptyGiveBack = false;
    turnSequence += 1;
    lastTurnSlot = null;
    lastTurnReserved = 0;
    state.turnLastReplyArrived = false;
    turnRetryCapped = false;
    state.turnPaidImageCalls = 0;
    state.turnPaidImageCallLimit = 1;
    state.turnFirstFree = true;
    state.turnFreeExtraHolds = [];
    state.turnNearMissHold = null;
    turnNearMissPlanned = false;
    state.turnFirstHoldMicros = null;
  }

  /**
   * Gives the turn's extra slots their holds, for as many as fit the allowance beside the first call's largest
   * hold. The first plan fixes the turn; a later one can only drop slots, and nothing changes once a call is
   * reserved: what a person was shown never grows because an earlier call settled below its hold.
   */
  function planTurn(maxCallHoldMicros: number | null, headroomMicros: number, firstCallHoldMicros: number | null = null) {
    if (state.turnPaidImageCalls > 0 || maxCallHoldMicros === null) return;
    // The first call is held to a smaller amount shown for it (a marked area's line); a later plan can only lower
    // that, and `agreeFirstCallHold` raises it. Null means the control showed the service's own per-call hold: that
    // is read again on every run, so a hold the service raised between two runs of a turn stops nothing.
    const shown = firstCallHoldMicros === null ? null : Math.min(firstCallHoldMicros, maxCallHoldMicros);
    if (!turnPlanned) state.turnFirstHoldMicros = shown;
    else if (state.turnFirstHoldMicros !== null && shown !== null) state.turnFirstHoldMicros = Math.min(state.turnFirstHoldMicros, shown);
    // Extras are planned beside the first call's hold as shown: the regional hold beside a marked area (the Start line
    // plans the same), else the service's per-call hold. Every call still reserves inside the allowance.
    const planned = plannedExtraSlotHolds({ declared: turnDeclaredExtras, firstCallHoldMicros: state.turnFirstHoldMicros ?? maxCallHoldMicros, maxCallHoldMicros, headroomMicros });
    // The near-miss slot is kept apart: no call but the near-miss one can take it (`dispatchImageEdit`).
    const holds = planned.filter((_, index) => turnDeclaredExtras[index] !== 'near-miss');
    const nearMissIndex = turnDeclaredExtras.indexOf('near-miss');
    const nearMissHold = nearMissIndex >= 0 && nearMissIndex < planned.length ? planned[nearMissIndex]! : null;
    state.turnFreeExtraHolds = turnPlanned ? holds.slice(0, state.turnFreeExtraHolds.length) : [...holds];
    if (!turnPlanned) turnNearMissPlanned = nearMissHold !== null;
    else if (nearMissHold === null) turnNearMissPlanned = false;
    state.turnNearMissHold = turnNearMissPlanned ? nearMissHold : null;
    turnPlanned = true;
    state.turnPaidImageCallLimit = 1 + state.turnFreeExtraHolds.length + (turnNearMissPlanned ? 1 : 0);
  }

  /**
   * The person agreed to a control that showed this hold for the turn's next call (the whole-photo re-ask, Send, an
   * answer, Continue all show the service's per-call hold): a first call not yet reserved may now hold that much.
   */
  function agreeFirstCallHold(holdMicros: number) {
    if (state.turnFirstHoldMicros !== null && state.turnFirstFree && !turnRetryCapped) state.turnFirstHoldMicros = Math.max(state.turnFirstHoldMicros, holdMicros);
  }

  function turnSlots() {
    // The near-miss slot appears only while it is free, so a turn without one reads exactly as before.
    return { firstFree: state.turnFirstFree, freeExtraHolds: state.turnFreeExtraHolds, firstHoldMicros: state.turnFirstHoldMicros,
      ...(state.turnNearMissHold !== null ? { nearMissHoldMicros: state.turnNearMissHold, lastReplyArrived: state.turnLastReplyArrived } : {}) };
  }

  /**
   * A charged reply that carried no image gives its place back for the one approved retry, once per turn and only
   * in a turn shown as one call ("1 image", no tries). A turn shown in tries (its disclosure record names extra
   * slots, even if the allowance then dropped them to "1 try", or the turn itself declared none) gives nothing back: its retry must fit a slot still free, so the
   * turn never sends more calls than were shown. The one exception is a turn whose only extra is the near-miss slot
   * and that slot is still free: the retry takes that slot's place AND its hold (review round 2, agy-carbon), so the
   * first call plus its retry reserve and settle no more than the first hold plus the near-miss hold that were shown,
   * and no near-miss call follows. A retry that would reserve more than the near-miss hold gets nothing back. An
   * empty near-miss reply gives nothing back. Returns whether the place was given back.
   */
  function releaseTurnPaidCallSlot(): boolean {
    if (turnEmptyGiveBack || lastTurnSlot?.turn !== turnSequence || lastTurnSlot.nearMiss) return false;
    if (turnShownExtras.length > 0) {
      const nearMissHold = state.turnNearMissHold;
      const onlyNearMissFree = turnNearMissPlanned && nearMissHold !== null && state.turnFreeExtraHolds.length === 0
        && state.turnPaidImageCallLimit === 2 && turnDeclaredExtras.every(kind => kind === 'near-miss');
      if (!onlyNearMissFree || lastTurnReserved > nearMissHold) return false;
      turnEmptyGiveBack = true;
      turnRetryCapped = true;
      // The near-miss slot is gone for good: a later `planTurn` of this turn (its calls are back at 0) must not plan it again.
      turnNearMissPlanned = false;
      state.turnNearMissHold = null;
      state.turnPaidImageCallLimit -= 1;
      freeTurnSlot(lastTurnSlot);
      state.turnFirstHoldMicros = state.turnFirstHoldMicros === null ? nearMissHold : Math.min(state.turnFirstHoldMicros, nearMissHold);
      ports.set({ pendingPaidTurn: pendingPaidTurn() });
      return true;
    }
    if (state.turnPaidImageCallLimit > 1) return false;
    turnEmptyGiveBack = true;
    freeTurnSlot(lastTurnSlot);
    ports.set({ pendingPaidTurn: pendingPaidTurn() });
    return true;
  }

  function startTask(extraSlots: readonly PaidTurnSlotKind[] | 1 = 1, shownSlots: readonly PaidTurnSlotKind[] = []) {
    state.taskImageCeilings = 0;
    state.taskImageCalls = 0;
    startTurn(extraSlots, shownSlots);
    clearStop();
  }

  function startAssignment(
    allowance: number,
    reuse: boolean,
    extraSlots: readonly PaidTurnSlotKind[] | 1 = 1,
    shownSlots: readonly PaidTurnSlotKind[] = [],
  ) {
    state.assignmentAllowance = allowance;
    if (!reuse) {
      state.assignmentSettled = 0;
      state.imageUnconfirmedMicros = 0;
      state.unconfirmedHolds = Object.freeze([]);
      state.spendSnapshot = null;
      state.clearedReservationIds.clear();
      clearOpenImageCalls(true);
    }
    state.imageServiceBlocked = null;
    startTask(extraSlots, shownSlots);
    recomputeAssignmentReserved();
  }

  function viewFields() {
    return {
      spendSnapshot: state.spendSnapshot,
      ledgerState: state.ledgerState,
      ledgerMessage: state.ledgerMessage,
      priorSpendUnknown: state.priorSpendUnknown,
      imageCostMicros: state.assignmentReserved,
      imageHeldMicros: state.imageHeldMicros,
      imageUnconfirmedMicros: state.imageUnconfirmedMicros,
      unconfirmedHolds: state.unconfirmedHolds,
    };
  }

  return {
    get state(): Readonly<typeof state> { return state; },
    startTurn,
    releaseTurnPaidCallSlot,
    planTurn,
    agreeFirstCallHold,
    turnSlots,
    pendingPaidTurn,
    startTask,
    startAssignment,
    viewFields,
    dispose() {
      state.clearedReservationIds.clear();
      clearOpenImageCalls(true);
    },
    dispatchImageEdit,
    dispatchDirectPicture,
    applyWorkerLedger,
    startLedgerPoll,
    syncFromWorkerLedger,
    prepareAssignment,
    claimStop,
    refreshAfterStop() {
      pollAfterStopPending = true;
      startLedgerPoll();
      void syncFromWorkerLedger();
    },
    clearHold,
    setAllowance,
    resetUnreadable,
    refresh,
  };
}
