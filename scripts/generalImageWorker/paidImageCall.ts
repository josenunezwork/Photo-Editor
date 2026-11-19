import { randomBytes } from 'node:crypto';
import { isRecord } from '@/lib/guards';
import { generalImageReceiptFromResult, parseGeneralImageImageReceipt } from '@/lib/automation/generalImage/imageReceipt';
import type { GeneralImageImageReceipt, GeneralImageServiceResult } from '@/lib/automation/generalImage/types';
import { ImageServiceFailure } from './imageServiceFailure';
import type { ImageReservationLedger, ImageReservationRecord } from './imageReservationLedger';

export const DEFAULT_PAID_IMAGE_PROVIDER_TIMEOUT_MS = 300_000;

export type PaidImageCallOutcome =
  | Readonly<{
      kind: 'ok';
      reservationId: string;
      rawResult: GeneralImageServiceResult;
      receipt: GeneralImageImageReceipt;
      record: ImageReservationRecord | null;
      estimated: boolean;
    }>
  | Readonly<{
      kind: 'notSent';
      reservationId: string;
      failure: ImageServiceFailure;
    }>
  | Readonly<{
      kind: 'failed-settled';
      reservationId: string;
      failure: ImageServiceFailure;
      receipt: GeneralImageImageReceipt;
      record: ImageReservationRecord | null;
      estimated: boolean;
    }>
  | Readonly<{
      kind: 'unconfirmed';
      reservationId: string;
      failure: ImageServiceFailure;
      record: ImageReservationRecord | null;
    }>;

export interface PaidImageCallCallbacks {
  readonly onOverCap?: (receipt: GeneralImageImageReceipt) => void;
  readonly onNotSent?: () => void;
  readonly onSettled?: (receipt: GeneralImageImageReceipt, record: ImageReservationRecord | null) => Promise<void> | void;
  readonly onUnconfirmed?: (reservedMicros: number) => Promise<void> | void;
}

export interface PaidImageCallRunner {
  reserveSingle(params: Readonly<{ assignmentId: string; taskId: string; reservedMicros: number }>): Promise<string | null>;
  reserveMany(params: Readonly<{ assignmentId: string; taskId: string; count: number; reservedMicrosPerCall: number }>): Promise<readonly string[] | null>;
  dispatchReserved(params: Readonly<{
    reservationId: string;
    reservedMicros: number;
    signal: AbortSignal;
    dispatch: (adapterSignal: AbortSignal) => Promise<GeneralImageServiceResult>;
    callbacks?: PaidImageCallCallbacks;
  }>): Promise<PaidImageCallOutcome>;
  dispatchReservedBatch(params: Readonly<{
    reservationIds: readonly string[];
    reservedMicrosPerCall: number;
    signal: AbortSignal;
    dispatch: (adapterSignal: AbortSignal) => Promise<readonly GeneralImageServiceResult[]>;
    callbacks?: Readonly<{
      onOverCap?: (ordinal: number, receipt: GeneralImageImageReceipt) => void;
      onNotSent?: (ordinal: number) => void;
    }>;
  }>): Promise<readonly PaidImageCallOutcome[]>;
  releaseReserved(reservationId: string): Promise<boolean>;
  pendingCount(): number;
}

/**
 * Single reserve -> dispatch -> settle coordinator for every paid image call in the worker
 * (single edits, repairs, original-reference edits, variants, and collection children).
 *
 * A hold is closed only by a fact:
 *   (a) reported provider usage -> settled at that usage,
 *   (b) definite refusal before dispatch ('notSent') -> released,
 *   (c) provider reply without usage -> settled at the pricing code's figure, labeled estimated.
 * If the upstream call truly never ends (network error or provider timeout), the hold becomes
 * 'unconfirmed' and stays counted at the held amount against the assignment allowance.
 */
export function createPaidImageCallRunner(
  getLedger: () => ImageReservationLedger,
  providerTimeoutMs = DEFAULT_PAID_IMAGE_PROVIDER_TIMEOUT_MS,
): PaidImageCallRunner {
  const timeoutMs = Math.max(10, Math.round(providerTimeoutMs));
  const pendingSettlements = new Set<Promise<unknown>>();

  const track = <T>(promise: Promise<T>): Promise<T> => {
    pendingSettlements.add(promise);
    void promise.finally(() => pendingSettlements.delete(promise));
    return promise;
  };

  async function settleFromResult(
    reservationId: string,
    reservedMicros: number,
    rawResult: GeneralImageServiceResult,
    callbacks?: PaidImageCallCallbacks,
  ): Promise<PaidImageCallOutcome> {
    const ledger = getLedger();
    const parsed = isRecord(rawResult) ? parseGeneralImageImageReceipt(generalImageReceiptFromResult(rawResult)) : null;
    const validParsed = parsed !== null && (parsed.costStatus === 'actual' || parsed.costStatus === 'reported' || parsed.chargedMicros <= reservedMicros);
    const hasActualUsage = validParsed && parsed.costStatus === 'actual';
    const isReportedWithoutUsage = validParsed && parsed.costStatus === 'reported';
    const estimated = !hasActualUsage;
    const chargedMicros = hasActualUsage
      ? parsed.chargedMicros
      : isReportedWithoutUsage
        ? reservedMicros
        : validParsed
          ? parsed.chargedMicros
          : reservedMicros;
    const costStatus: GeneralImageImageReceipt['costStatus'] = hasActualUsage
      ? 'actual'
      : isReportedWithoutUsage
        ? 'reported'
        : 'upper-bound';
    const receipt: GeneralImageImageReceipt = Object.freeze({
      chargedMicros,
      costStatus,
      reservedMicros,
      ...(validParsed && parsed.usage ? { usage: parsed.usage } : {}),
      ...(validParsed && parsed.usageStatus ? { usageStatus: parsed.usageStatus } : {}),
    });
    const record = await ledger.settle(reservationId, {
      chargedMicros,
      costStatus,
      estimated,
      ...(receipt.usage ? { usage: receipt.usage } : {}),
      ...(receipt.usageStatus ? { usageStatus: receipt.usageStatus } : {}),
    });
    if (chargedMicros > reservedMicros) callbacks?.onOverCap?.(receipt);
    await callbacks?.onSettled?.(receipt, record);
    return Object.freeze({ kind: 'ok', reservationId, rawResult, receipt, record, estimated });
  }

  async function settleFromFailure(
    reservationId: string,
    reservedMicros: number,
    failure: ImageServiceFailure,
    overrideReceipt?: GeneralImageImageReceipt,
    callbacks?: PaidImageCallCallbacks,
  ): Promise<PaidImageCallOutcome> {
    const ledger = getLedger();
    const failureReceipt = overrideReceipt ?? failure.receipt;
    if (failureReceipt) {
      const reported = failureReceipt.costStatus === 'actual' || failureReceipt.costStatus === 'reported';
      const estimated = !reported;
      const chargedMicros = reported || failureReceipt.chargedMicros <= reservedMicros
        ? failureReceipt.chargedMicros
        : reservedMicros;
      const costStatus: GeneralImageImageReceipt['costStatus'] = reported ? failureReceipt.costStatus : 'upper-bound';
      const receipt: GeneralImageImageReceipt = Object.freeze({
        chargedMicros,
        costStatus,
        reservedMicros,
        ...(failureReceipt.usage ? { usage: failureReceipt.usage } : {}),
        ...(failureReceipt.usageStatus ? { usageStatus: failureReceipt.usageStatus } : {}),
      });
      const record = await ledger.settle(reservationId, {
        chargedMicros,
        costStatus,
        estimated,
        ...(receipt.usage ? { usage: receipt.usage } : {}),
        ...(receipt.usageStatus ? { usageStatus: receipt.usageStatus } : {}),
      });
      if (chargedMicros > reservedMicros) callbacks?.onOverCap?.(receipt);
      await callbacks?.onSettled?.(receipt, record);
      return Object.freeze({ kind: 'failed-settled', reservationId, failure, receipt, record, estimated });
    }
    if (failure.dispatch === 'notSent') {
      await ledger.release(reservationId);
      callbacks?.onNotSent?.();
      return Object.freeze({ kind: 'notSent', reservationId, failure });
    }
    if (failure.dispatch === 'sent') {
      const receipt: GeneralImageImageReceipt = Object.freeze({
        chargedMicros: reservedMicros,
        costStatus: 'upper-bound' as const,
        reservedMicros,
      });
      const record = await ledger.settle(reservationId, {
        chargedMicros: reservedMicros,
        costStatus: 'upper-bound',
        estimated: true,
      });
      await callbacks?.onSettled?.(receipt, record);
      return Object.freeze({ kind: 'failed-settled', reservationId, failure, receipt, record, estimated: true });
    }
    // Upstream call never returned a reply (connection lost or provider request timeout):
    // mark unconfirmed and keep the held amount counted against the allowance.
    await ledger.markUnconfirmed(reservationId);
    const record = ledger.get(reservationId);
    await callbacks?.onUnconfirmed?.(reservedMicros);
    return Object.freeze({ kind: 'unconfirmed', reservationId, failure, record });
  }

  return {
    async reserveSingle({ assignmentId, taskId, reservedMicros }) {
      const reservationId = `img-${randomBytes(8).toString('hex')}`;
      const ok = await getLedger().reserve({ reservationId, assignmentId, taskId, reservedMicros });
      return ok ? reservationId : null;
    },
    async reserveMany({ assignmentId, taskId, count, reservedMicrosPerCall }) {
      const items = Array.from({ length: count }, () => ({
        reservationId: `img-${randomBytes(8).toString('hex')}`,
        reservedMicros: reservedMicrosPerCall,
      }));
      const ok = await getLedger().reserveMany(assignmentId, taskId, items);
      return ok ? Object.freeze(items.map(item => item.reservationId)) : null;
    },
    async releaseReserved(reservationId) {
      return await getLedger().release(reservationId);
    },
    dispatchReserved({ reservationId, reservedMicros, signal, dispatch, callbacks }) {
      if (signal.aborted) {
        return track(settleFromFailure(reservationId, reservedMicros, new ImageServiceFailure('unknown', 'notSent'), undefined, callbacks));
      }
      const providerTimeoutController = new AbortController();
      const adapterSignal = AbortSignal.any([signal, providerTimeoutController.signal]);
      let settledByTimeout = false;
      let resolvedByUpstream = false;

      const upstreamPromise = Promise.resolve().then(() => dispatch(adapterSignal));

      const settlement = new Promise<PaidImageCallOutcome>(resolve => {
        const timer = setTimeout(() => {
          if (resolvedByUpstream) return;
          settledByTimeout = true;
          providerTimeoutController.abort(new Error('provider-request-timeout'));
          void settleFromFailure(
            reservationId,
            reservedMicros,
            new ImageServiceFailure('unknown', 'unknown', 'Image service did not reply before provider timeout.'),
            undefined,
            callbacks,
          ).then(resolve);
        }, timeoutMs);
        timer.unref?.();

        upstreamPromise.then(
          async rawResult => {
            resolvedByUpstream = true;
            clearTimeout(timer);
            const outcome = await settleFromResult(reservationId, reservedMicros, rawResult, callbacks);
            if (!settledByTimeout) resolve(outcome);
          },
          async error => {
            resolvedByUpstream = true;
            clearTimeout(timer);
            const failure = error instanceof ImageServiceFailure ? error : new ImageServiceFailure('unknown', 'unknown');
            // If timeout already marked unconfirmed and the error carries no receipt, keep unconfirmed without duplicating callbacks.
            if (settledByTimeout && !failure.receipt) return;
            const outcome = await settleFromFailure(reservationId, reservedMicros, failure, undefined, callbacks);
            if (!settledByTimeout) resolve(outcome);
          },
        );
      });

      return track(settlement);
    },
    dispatchReservedBatch({ reservationIds, reservedMicrosPerCall, signal, dispatch, callbacks }) {
      if (signal.aborted) {
        const notSent = new ImageServiceFailure('unknown', 'notSent');
        return track(Promise.all(reservationIds.map((reservationId, ordinal) =>
          settleFromFailure(reservationId, reservedMicrosPerCall, notSent, undefined, {
            onNotSent: () => callbacks?.onNotSent?.(ordinal),
          }),
        )));
      }
      const providerTimeoutController = new AbortController();
      const adapterSignal = AbortSignal.any([signal, providerTimeoutController.signal]);
      let settledByTimeout = false;
      let resolvedByUpstream = false;

      const upstreamPromise = Promise.resolve().then(() => dispatch(adapterSignal));

      const settlement = new Promise<readonly PaidImageCallOutcome[]>(resolve => {
        const timer = setTimeout(() => {
          if (resolvedByUpstream) return;
          settledByTimeout = true;
          providerTimeoutController.abort(new Error('provider-request-timeout'));
          const timeoutFailure = new ImageServiceFailure('unknown', 'unknown', 'Image service did not reply before provider timeout.');
          void Promise.all(reservationIds.map(reservationId =>
            settleFromFailure(reservationId, reservedMicrosPerCall, timeoutFailure),
          )).then(outcomes => resolve(Object.freeze(outcomes)));
        }, timeoutMs);
        timer.unref?.();

        upstreamPromise.then(
          async rawResults => {
            resolvedByUpstream = true;
            clearTimeout(timer);
            if (!Array.isArray(rawResults) || rawResults.length !== reservationIds.length) {
              const invalid = new ImageServiceFailure('invalid', 'sent');
              const outcomes = await Promise.all(reservationIds.map(reservationId =>
                settleFromFailure(reservationId, reservedMicrosPerCall, invalid),
              ));
              if (!settledByTimeout) resolve(Object.freeze(outcomes));
              return;
            }
            const outcomes = await Promise.all(reservationIds.map((reservationId, ordinal) =>
              settleFromResult(reservationId, reservedMicrosPerCall, rawResults[ordinal]!, {
                onOverCap: receipt => callbacks?.onOverCap?.(ordinal, receipt),
              }),
            ));
            if (!settledByTimeout) resolve(Object.freeze(outcomes));
          },
          async error => {
            resolvedByUpstream = true;
            clearTimeout(timer);
            const failure = error instanceof ImageServiceFailure ? error : new ImageServiceFailure('unknown', 'unknown');
            if (settledByTimeout && !failure.receipt && !failure.receipts) return;
            const outcomes = await Promise.all(reservationIds.map((reservationId, ordinal) =>
              settleFromFailure(reservationId, reservedMicrosPerCall, failure, failure.receipts?.[ordinal], {
                onOverCap: receipt => callbacks?.onOverCap?.(ordinal, receipt),
                onNotSent: () => callbacks?.onNotSent?.(ordinal),
              }),
            ));
            if (!settledByTimeout) resolve(Object.freeze(outcomes));
          },
        );
      });

      return track(settlement);
    },
    pendingCount: () => pendingSettlements.size,
  };
}
