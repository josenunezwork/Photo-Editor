import { randomBytes } from 'node:crypto';
import { isRecord } from '@/lib/guards';
import {
  MAX_SANE_IMAGE_CHARGE_MICROS,
  parseGeneralImageSpendUsage,
} from '@/lib/automation/generalImage/spendLedgerProtocol';
import type { GeneralImageImageReceipt, GeneralImageImageUsage, GeneralImageServiceResult } from '@/lib/automation/generalImage/types';
import { ImageServiceFailure } from './imageServiceFailure';
import type { ImageReservationLedger, ImageReservationRecord } from './imageReservationLedger';

export const DEFAULT_PAID_IMAGE_PROVIDER_TIMEOUT_MS = 300_000;
export { MAX_SANE_IMAGE_CHARGE_MICROS };

export type PaidImageCallOutcome =
  | Readonly<{
      kind: 'ok';
      reservationId: string;
      rawResult: GeneralImageServiceResult;
      receipt: GeneralImageImageReceipt;
      record: ImageReservationRecord | null;
      estimated: boolean;
      invalidUsageFlag?: boolean;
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
      invalidUsageFlag?: boolean;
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
    assignmentId?: string;
    reservedMicros: number;
    pricingMicros?: number;
    signal: AbortSignal;
    dispatch: (adapterSignal: AbortSignal) => Promise<GeneralImageServiceResult>;
    callbacks?: PaidImageCallCallbacks;
  }>): Promise<PaidImageCallOutcome>;
  dispatchReservedBatch(params: Readonly<{
    reservationIds: readonly string[];
    assignmentId?: string;
    reservedMicrosPerCall: number;
    pricingMicrosPerCall?: number;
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

function isSaneMicros(value: unknown): value is number {
  return typeof value === 'number'
    && Number.isFinite(value)
    && Number.isSafeInteger(value)
    && value >= 0
    && value <= MAX_SANE_IMAGE_CHARGE_MICROS;
}

function resolvePricingFallback(reservedMicros: number, pricingMicros?: number): number {
  if (isSaneMicros(pricingMicros) && pricingMicros > 0 && pricingMicros <= reservedMicros) {
    return pricingMicros;
  }
  return isSaneMicros(reservedMicros) && reservedMicros > 0 ? reservedMicros : 1;
}

interface ValidatedBoundarySettlement {
  readonly chargedMicros: number;
  readonly costStatus: GeneralImageImageReceipt['costStatus'];
  readonly estimated: boolean;
  readonly invalidUsageFlag: boolean;
  readonly usage?: GeneralImageImageUsage;
  readonly usageStatus?: 'unavailable';
}

/**
 * Validates every receipt figure at the shared runner boundary before any ledger mutation.
 * Any non-finite, negative, non-integer, or beyond-cap micros (or malformed usage object) is treated as
 * "no usable usage", settled at the request's pricing figure, labeled estimated, and flagged for Details.
 */
function validateBoundaryReceipt(
  rawReceipt: unknown,
  reservedMicros: number,
  pricingMicros: number | undefined,
  fromFailure: boolean,
): ValidatedBoundarySettlement {
  const fallbackMicros = resolvePricingFallback(reservedMicros, pricingMicros);
  if (rawReceipt === undefined || rawReceipt === null) {
    return {
      chargedMicros: fallbackMicros,
      costStatus: 'upper-bound',
      estimated: true,
      invalidUsageFlag: false,
    };
  }
  if (!isRecord(rawReceipt)) {
    return {
      chargedMicros: fallbackMicros,
      costStatus: 'upper-bound',
      estimated: true,
      invalidUsageFlag: true,
    };
  }

  const rawCharged = rawReceipt.chargedMicros;
  const rawCostStatus = rawReceipt.costStatus;
  const rawUsage = rawReceipt.usage;
  const rawUsageStatus = rawReceipt.usageStatus;

  const validStatus = rawCostStatus === 'actual' || rawCostStatus === 'reported' || rawCostStatus === 'upper-bound';
  if (!validStatus || !isSaneMicros(rawCharged)) {
    return {
      chargedMicros: fallbackMicros,
      costStatus: 'upper-bound',
      estimated: true,
      invalidUsageFlag: true,
    };
  }

  let parsedUsage: GeneralImageImageUsage | undefined;
  if (rawUsage !== undefined) {
    const checked = parseGeneralImageSpendUsage(rawUsage);
    if (!checked) {
      return {
        chargedMicros: fallbackMicros,
        costStatus: 'upper-bound',
        estimated: true,
        invalidUsageFlag: true,
      };
    }
    parsedUsage = checked;
  }

  if (rawUsageStatus !== undefined && (rawUsageStatus !== 'unavailable' || parsedUsage !== undefined)) {
    return {
      chargedMicros: fallbackMicros,
      costStatus: 'upper-bound',
      estimated: true,
      invalidUsageFlag: true,
    };
  }

  if (rawCostStatus === 'actual') {
    // On successful image results, actual usage requires token breakdown; failure receipts may carry verified actual micros.
    if (!fromFailure && !parsedUsage) {
      return {
        chargedMicros: fallbackMicros,
        costStatus: 'upper-bound',
        estimated: true,
        invalidUsageFlag: true,
      };
    }
    return {
      chargedMicros: rawCharged,
      costStatus: 'actual',
      estimated: false,
      invalidUsageFlag: false,
      ...(parsedUsage ? { usage: parsedUsage } : {}),
    };
  }

  if (rawCostStatus === 'reported') {
    if (fromFailure) {
      return {
        chargedMicros: rawCharged,
        costStatus: 'reported',
        estimated: false,
        invalidUsageFlag: false,
        ...(parsedUsage ? { usage: parsedUsage } : {}),
      };
    }
    return {
      chargedMicros: fallbackMicros,
      costStatus: 'reported',
      estimated: true,
      invalidUsageFlag: false,
    };
  }

  // costStatus === 'upper-bound': settle at the request's pricing figure (never exceeding the hold), labeled estimated.
  if (rawCharged > reservedMicros) {
    return {
      chargedMicros: fallbackMicros,
      costStatus: 'upper-bound',
      estimated: true,
      invalidUsageFlag: true,
      ...(rawUsageStatus === 'unavailable' ? { usageStatus: 'unavailable' } : {}),
    };
  }
  return {
    chargedMicros: rawCharged,
    costStatus: 'upper-bound',
    estimated: true,
    invalidUsageFlag: false,
    ...(rawUsageStatus === 'unavailable' ? { usageStatus: 'unavailable' } : {}),
  };
}

/**
 * Single reserve -> admit-at-dispatch -> dispatch -> settle coordinator for every paid image call in the worker
 * (single edits, repairs, original-reference edits, variants, and collection children).
 *
 * Admission is re-checked against the assignment's on-disk ledger totals right before every dispatch so
 * a grant made earlier never survives a later overage or lowered allowance.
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
    assignmentId: string | undefined,
    reservedMicros: number,
    pricingMicros: number | undefined,
    rawResult: GeneralImageServiceResult,
    callbacks?: PaidImageCallCallbacks,
  ): Promise<PaidImageCallOutcome> {
    const ledger = getLedger();
    const validated = validateBoundaryReceipt(rawResult, reservedMicros, pricingMicros, false);
    const receipt: GeneralImageImageReceipt = Object.freeze({
      chargedMicros: validated.chargedMicros,
      costStatus: validated.costStatus,
      reservedMicros,
      ...(validated.usage ? { usage: validated.usage } : {}),
      ...(validated.usageStatus ? { usageStatus: validated.usageStatus } : {}),
    });
    const record = await ledger.settle(
      reservationId,
      {
        chargedMicros: validated.chargedMicros,
        costStatus: validated.costStatus,
        estimated: validated.estimated,
        ...(validated.invalidUsageFlag ? { invalidUsageFlag: true } : {}),
        ...(validated.usage ? { usage: validated.usage } : {}),
        ...(validated.usageStatus ? { usageStatus: validated.usageStatus } : {}),
      },
      assignmentId,
    );
    if (validated.chargedMicros > reservedMicros) callbacks?.onOverCap?.(receipt);
    await callbacks?.onSettled?.(receipt, record);
    return Object.freeze({
      kind: 'ok',
      reservationId,
      rawResult,
      receipt,
      record,
      estimated: validated.estimated,
      ...(validated.invalidUsageFlag ? { invalidUsageFlag: true } : {}),
    });
  }

  async function settleFromFailure(
    reservationId: string,
    assignmentId: string | undefined,
    reservedMicros: number,
    pricingMicros: number | undefined,
    failure: ImageServiceFailure,
    overrideReceipt?: GeneralImageImageReceipt,
    callbacks?: PaidImageCallCallbacks,
  ): Promise<PaidImageCallOutcome> {
    const ledger = getLedger();
    const failureReceipt = overrideReceipt ?? failure.receipt;
    if (failureReceipt !== undefined) {
      const validated = validateBoundaryReceipt(failureReceipt, reservedMicros, pricingMicros, true);
      const receipt: GeneralImageImageReceipt = Object.freeze({
        chargedMicros: validated.chargedMicros,
        costStatus: validated.costStatus,
        reservedMicros,
        ...(validated.usage ? { usage: validated.usage } : {}),
        ...(validated.usageStatus ? { usageStatus: validated.usageStatus } : {}),
      });
      const record = await ledger.settle(
        reservationId,
        {
          chargedMicros: validated.chargedMicros,
          costStatus: validated.costStatus,
          estimated: validated.estimated,
          ...(validated.invalidUsageFlag ? { invalidUsageFlag: true } : {}),
          ...(validated.usage ? { usage: validated.usage } : {}),
          ...(validated.usageStatus ? { usageStatus: validated.usageStatus } : {}),
        },
        assignmentId,
      );
      if (validated.chargedMicros > reservedMicros) callbacks?.onOverCap?.(receipt);
      await callbacks?.onSettled?.(receipt, record);
      return Object.freeze({
        kind: 'failed-settled',
        reservationId,
        failure,
        receipt,
        record,
        estimated: validated.estimated,
        ...(validated.invalidUsageFlag ? { invalidUsageFlag: true } : {}),
      });
    }
    if (failure.dispatch === 'notSent') {
      await ledger.release(reservationId);
      callbacks?.onNotSent?.();
      return Object.freeze({ kind: 'notSent', reservationId, failure });
    }
    if (failure.dispatch === 'sent') {
      const fallbackMicros = resolvePricingFallback(reservedMicros, pricingMicros);
      const receipt: GeneralImageImageReceipt = Object.freeze({
        chargedMicros: fallbackMicros,
        costStatus: 'upper-bound' as const,
        reservedMicros,
      });
      const record = await ledger.settle(
        reservationId,
        {
          chargedMicros: fallbackMicros,
          costStatus: 'upper-bound',
          estimated: true,
        },
        assignmentId,
      );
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
    dispatchReserved({ reservationId, assignmentId, reservedMicros, pricingMicros, signal, dispatch, callbacks }) {
      if (signal.aborted) {
        return track(settleFromFailure(
          reservationId,
          assignmentId,
          reservedMicros,
          pricingMicros,
          new ImageServiceFailure('unknown', 'notSent'),
          undefined,
          callbacks,
        ));
      }

      const run = async (): Promise<PaidImageCallOutcome> => {
        const ledger = getLedger();
        const admitted = await ledger.admitForDispatch(reservationId);
        if (!admitted) {
          callbacks?.onNotSent?.();
          return Object.freeze({
            kind: 'notSent',
            reservationId,
            failure: new ImageServiceFailure(
              'billing',
              'notSent',
              ledger.healthMessage() ?? 'This image no longer fits the remaining spending allowance and was not sent.',
              undefined,
              'allowance-insufficient',
            ),
          });
        }
        if (signal.aborted) {
          return await settleFromFailure(
            reservationId,
            assignmentId,
            reservedMicros,
            pricingMicros,
            new ImageServiceFailure('unknown', 'notSent'),
            undefined,
            callbacks,
          );
        }

        const providerTimeoutController = new AbortController();
        const adapterSignal = AbortSignal.any([signal, providerTimeoutController.signal]);
        let settledByTimeout = false;
        let resolvedByUpstream = false;

        const upstreamPromise = Promise.resolve().then(() => dispatch(adapterSignal));

        return await new Promise<PaidImageCallOutcome>(resolve => {
          const timer = setTimeout(() => {
            if (resolvedByUpstream) return;
            settledByTimeout = true;
            providerTimeoutController.abort(new Error('provider-request-timeout'));
            void settleFromFailure(
              reservationId,
              assignmentId,
              reservedMicros,
              pricingMicros,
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
              const outcome = await settleFromResult(reservationId, assignmentId, reservedMicros, pricingMicros, rawResult, callbacks);
              if (!settledByTimeout) resolve(outcome);
            },
            async error => {
              resolvedByUpstream = true;
              clearTimeout(timer);
              const failure = error instanceof ImageServiceFailure ? error : new ImageServiceFailure('unknown', 'unknown');
              // If timeout already marked unconfirmed and the error carries no receipt, keep unconfirmed without duplicating callbacks.
              if (settledByTimeout && !failure.receipt) return;
              const outcome = await settleFromFailure(reservationId, assignmentId, reservedMicros, pricingMicros, failure, undefined, callbacks);
              if (!settledByTimeout) resolve(outcome);
            },
          );
        });
      };

      return track(run());
    },
    dispatchReservedBatch({ reservationIds, assignmentId, reservedMicrosPerCall, pricingMicrosPerCall, signal, dispatch, callbacks }) {
      if (signal.aborted) {
        const notSent = new ImageServiceFailure('unknown', 'notSent');
        return track(Promise.all(reservationIds.map((reservationId, ordinal) =>
          settleFromFailure(reservationId, assignmentId, reservedMicrosPerCall, pricingMicrosPerCall, notSent, undefined, {
            onNotSent: () => callbacks?.onNotSent?.(ordinal),
          }),
        )));
      }

      const run = async (): Promise<readonly PaidImageCallOutcome[]> => {
        const ledger = getLedger();
        const admitted = await ledger.admitBatchForDispatch(reservationIds);
        if (!admitted) {
          const failure = new ImageServiceFailure(
            'billing',
            'notSent',
            ledger.healthMessage() ?? 'These images no longer fit the remaining spending allowance and were not sent.',
            undefined,
            'allowance-insufficient',
          );
          return Object.freeze(reservationIds.map((reservationId, ordinal) => {
            callbacks?.onNotSent?.(ordinal);
            return Object.freeze({ kind: 'notSent' as const, reservationId, failure });
          }));
        }
        if (signal.aborted) {
          const notSent = new ImageServiceFailure('unknown', 'notSent');
          return await Promise.all(reservationIds.map((reservationId, ordinal) =>
            settleFromFailure(reservationId, assignmentId, reservedMicrosPerCall, pricingMicrosPerCall, notSent, undefined, {
              onNotSent: () => callbacks?.onNotSent?.(ordinal),
            }),
          ));
        }

        const providerTimeoutController = new AbortController();
        const adapterSignal = AbortSignal.any([signal, providerTimeoutController.signal]);
        let settledByTimeout = false;
        let resolvedByUpstream = false;

        const upstreamPromise = Promise.resolve().then(() => dispatch(adapterSignal));

        return await new Promise<readonly PaidImageCallOutcome[]>(resolve => {
          const timer = setTimeout(() => {
            if (resolvedByUpstream) return;
            settledByTimeout = true;
            providerTimeoutController.abort(new Error('provider-request-timeout'));
            const timeoutFailure = new ImageServiceFailure('unknown', 'unknown', 'Image service did not reply before provider timeout.');
            void Promise.all(reservationIds.map(reservationId =>
              settleFromFailure(reservationId, assignmentId, reservedMicrosPerCall, pricingMicrosPerCall, timeoutFailure),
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
                  settleFromFailure(reservationId, assignmentId, reservedMicrosPerCall, pricingMicrosPerCall, invalid),
                ));
                if (!settledByTimeout) resolve(Object.freeze(outcomes));
                return;
              }
              const outcomes = await Promise.all(reservationIds.map((reservationId, ordinal) =>
                settleFromResult(reservationId, assignmentId, reservedMicrosPerCall, pricingMicrosPerCall, rawResults[ordinal]!, {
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
                settleFromFailure(reservationId, assignmentId, reservedMicrosPerCall, pricingMicrosPerCall, failure, failure.receipts?.[ordinal], {
                  onOverCap: receipt => callbacks?.onOverCap?.(ordinal, receipt),
                  onNotSent: () => callbacks?.onNotSent?.(ordinal),
                }),
              ));
              if (!settledByTimeout) resolve(Object.freeze(outcomes));
            },
          );
        });
      };

      return track(run());
    },
    pendingCount: () => pendingSettlements.size,
  };
}
