import { randomBytes } from 'node:crypto';
import { isRecord } from '@/lib/guards';
import { parseGeneralImageOutboundDisclosure, parseGeneralImageUpstreamFailureReason } from '@/lib/automation/generalImage/imageReceipt';
import {
  MAX_SANE_IMAGE_CHARGE_MICROS,
  parseGeneralImageSpendUsage,
} from '@/lib/automation/generalImage/spendLedgerProtocol';
import type { GeneralImageImageReceipt, GeneralImageImageUsage, GeneralImageServiceResult, GeneralImageUpstreamFailureReason, GeneralImageUsageStatus } from '@/lib/automation/generalImage/types';
import { ImageServiceFailure } from './imageServiceFailure';
import type { ImageReservationLedger, ImageReservationRecord } from './imageReservationLedger';

export const DEFAULT_PAID_IMAGE_PROVIDER_TIMEOUT_MS = 300_000;
export { MAX_SANE_IMAGE_CHARGE_MICROS };

/** Splits a total request quote across `count` images, placing any remainder micros on the earliest images. */
export function splitQuoteMicros(totalQuoteMicros: number, count: number): readonly number[] {
  const n = Math.max(1, Math.floor(count));
  const base = Math.floor(totalQuoteMicros / n);
  const rem = totalQuoteMicros % n;
  return Object.freeze(Array.from({ length: n }, (_, ordinal) => base + (ordinal < rem ? 1 : 0)));
}

/**
 * Adapter-reported settlement facts attached out-of-band so wire objects stay schema-clean.
 * Adapters report only what they saw (valid reported usage or none, plus whether raw usage was invalid)
 * along with the request's trusted pricing quote; the single runner settle function decides the ledger figure.
 */
export interface AdapterSettlementEvidence {
  readonly quoteMicros: number;
  readonly pricingBasis?: string;
  /**
   * Published single-image price at the requested size (micro-dollars), used only when the call failed
   * before producing an image with no usage reported and provider documentation does not state non-billing.
   */
  readonly failedNoImageEstimateMicros?: number;
  /**
   * True only when the adapter proved the call failed with no image returned and no usage reported.
   * Calls that produced an image (or returned an unparseable 200 body) leave this false so settlement keeps the full quote.
   */
  readonly failedWithoutImage?: boolean;
  /**
   * True only when `failedWithoutImage` is true and the provider's official documentation states that
   * this error status is not billed (e.g. Google Gemini API billing docs for HTTP 400/500 errors).
   */
  readonly notBilledPerProviderDocs?: boolean;
  /** A reply failed before yielding a usable provider image or valid usage. */
  readonly noChargeReported?: boolean;
  /** The call went through the person's own subscription, which bills no call: success and failure both settle at $0. */
  readonly subscriptionNotBilled?: boolean;
  /** Bounded, sanitized upstream failure reason captured on a not-billed error; never carries credentials or image bytes. */
  readonly upstreamFailure?: GeneralImageUpstreamFailureReason;
  readonly reportedUsage?: Readonly<{
    chargedMicros: number;
    costStatus: 'actual' | 'reported';
    usage?: GeneralImageImageUsage;
  }>;
  readonly invalidUsageFlag?: boolean;
  readonly usageStatus?: GeneralImageUsageStatus;
}

const singleSettlementEvidence = new WeakMap<object, AdapterSettlementEvidence>();
const batchSettlementEvidence = new WeakMap<object, readonly AdapterSettlementEvidence[]>();

export function attachAdapterSettlementEvidence<T extends object>(target: T, evidence: AdapterSettlementEvidence): T {
  singleSettlementEvidence.set(target, Object.freeze({ ...evidence }));
  return target;
}

export function getAdapterSettlementEvidence(target: unknown): AdapterSettlementEvidence | null {
  return target !== null && typeof target === 'object' ? singleSettlementEvidence.get(target) ?? null : null;
}

export function attachAdapterBatchSettlementEvidence<T extends object>(
  target: T,
  evidences: readonly AdapterSettlementEvidence[],
): T {
  batchSettlementEvidence.set(target, Object.freeze(evidences.map(item => Object.freeze({ ...item }))));
  return target;
}

export function getAdapterBatchSettlementEvidence(target: unknown): readonly AdapterSettlementEvidence[] | null {
  return target !== null && typeof target === 'object' ? batchSettlementEvidence.get(target) ?? null : null;
}

/** Copies out-of-band adapter settlement evidence across pixel-clamping/copy transforms before ledger settlement. */
export function carryAdapterSettlementEvidence<T extends object>(from: unknown, to: T): T {
  if (from === to) return to;
  const single = getAdapterSettlementEvidence(from);
  if (single) attachAdapterSettlementEvidence(to, single);
  const batch = getAdapterBatchSettlementEvidence(from);
  if (batch) attachAdapterBatchSettlementEvidence(to, batch);
  return to;
}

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
  beginShutdown(): void;
  drain(maxWaitMs: number): Promise<Readonly<{ drained: boolean; remaining: number }>>;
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
  readonly usageStatus?: GeneralImageUsageStatus;
  readonly upstreamFailure?: GeneralImageUpstreamFailureReason;
}

/**
 * Single settlement resolver for every adapter and runner path.
 * Takes `{ reportedUsage | none, quote }` (plus reserved hold ceiling as last-resort fallback when no quote was supplied),
 * validates every usage field at the runner boundary, and settles any missing or invalid usage at the trusted quote,
 * never silently falling back to the hold. A failed call that returned no image and no usage settles at $0 when
 * provider documentation establishes non-billing, or at the published single-image price when supplied; calls that
 * produced an image (or carried malformed usage) always keep the full upper-bound quote.
 */
export function resolvePaidImageSettlement(input: Readonly<{
  reported:
    | Readonly<{ kind: 'reportedUsage'; receipt: unknown; fromFailure: boolean }>
    | Readonly<{
        kind: 'none';
        invalidUsageFlag?: boolean;
        usageStatus?: GeneralImageUsageStatus;
        failedWithoutImage?: boolean;
        failedNoImageEstimateMicros?: number;
        notBilledPerProviderDocs?: boolean;
        noChargeReported?: boolean;
        upstreamFailure?: GeneralImageUpstreamFailureReason;
      }>;
  quoteMicros?: number;
  reservedMicros: number;
}>): ValidatedBoundarySettlement {
  const { reported, quoteMicros, reservedMicros } = input;
  const fallbackMicros = resolvePricingFallback(reservedMicros, quoteMicros);
  if (reported.kind === 'none') {
    if (reported.noChargeReported === true) {
      return { chargedMicros: 0, costStatus: 'reported', estimated: false,
        invalidUsageFlag: reported.invalidUsageFlag === true, usageStatus: 'no-charge-reported' };
    }
    if (reported.failedWithoutImage === true && reported.invalidUsageFlag !== true) {
      if (reported.notBilledPerProviderDocs === true) {
        const upstreamFailure = reported.upstreamFailure
          ? parseGeneralImageUpstreamFailureReason(reported.upstreamFailure) ?? undefined
          : undefined;
        return {
          chargedMicros: 0,
          costStatus: 'reported',
          estimated: false,
          invalidUsageFlag: false,
          usageStatus: 'not-billed-provider-docs',
          ...(upstreamFailure ? { upstreamFailure } : {}),
        };
      }
      if (
        isSaneMicros(reported.failedNoImageEstimateMicros)
        && reported.failedNoImageEstimateMicros > 0
        && reported.failedNoImageEstimateMicros <= fallbackMicros
      ) {
        return {
          chargedMicros: reported.failedNoImageEstimateMicros,
          costStatus: 'upper-bound',
          estimated: true,
          invalidUsageFlag: false,
          usageStatus: 'estimated-failed-no-image',
        };
      }
    }
    return {
      chargedMicros: fallbackMicros,
      costStatus: 'upper-bound',
      estimated: true,
      invalidUsageFlag: reported.invalidUsageFlag === true,
      ...(reported.usageStatus === 'unavailable' ? { usageStatus: 'unavailable' } : {}),
    };
  }
  const { receipt: rawReceipt, fromFailure } = reported;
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

  // costStatus === 'upper-bound': prefer the trusted request quote over any hold-sized receipt figure.
  if (rawCharged > reservedMicros) {
    return {
      chargedMicros: fallbackMicros,
      costStatus: 'upper-bound',
      estimated: true,
      invalidUsageFlag: true,
      ...(rawUsageStatus === 'unavailable' ? { usageStatus: 'unavailable' } : {}),
    };
  }
  const settledUpperBound = isSaneMicros(quoteMicros) && quoteMicros > 0 && quoteMicros <= reservedMicros
    ? quoteMicros
    : rawCharged;
  return {
    chargedMicros: settledUpperBound,
    costStatus: 'upper-bound',
    estimated: true,
    invalidUsageFlag: false,
    ...(rawUsageStatus === 'unavailable' ? { usageStatus: 'unavailable' } : {}),
  };
}

function buildSettlementInput(
  evidence: AdapterSettlementEvidence | null,
  rawReceipt: unknown,
  reservedMicros: number,
  pricingMicros: number | undefined,
  fromFailure: boolean,
): Parameters<typeof resolvePaidImageSettlement>[0] {
  const quoteMicros = evidence?.quoteMicros ?? pricingMicros;
  if (evidence) {
    if (evidence.reportedUsage) {
      return {
        reported: {
          kind: 'reportedUsage',
          receipt: { ...evidence.reportedUsage, reservedMicros },
          fromFailure,
        },
        quoteMicros,
        reservedMicros,
      };
    }
    return {
      reported: {
        kind: 'none',
        invalidUsageFlag: evidence.invalidUsageFlag,
        usageStatus: evidence.usageStatus,
        noChargeReported: evidence.subscriptionNotBilled === true || fromFailure && evidence.noChargeReported === true,
        // Only failure paths can settle below the full quote; a call that returned an image never under-counts.
        ...(fromFailure && evidence.failedWithoutImage === true
          ? {
              failedWithoutImage: true,
              ...(evidence.failedNoImageEstimateMicros !== undefined ? { failedNoImageEstimateMicros: evidence.failedNoImageEstimateMicros } : {}),
              ...(evidence.notBilledPerProviderDocs === true ? { notBilledPerProviderDocs: true } : {}),
              ...(evidence.notBilledPerProviderDocs === true && evidence.upstreamFailure ? { upstreamFailure: evidence.upstreamFailure } : {}),
            }
          : {}),
      },
      quoteMicros,
      reservedMicros,
    };
  }
  if (rawReceipt !== undefined && rawReceipt !== null) {
    return {
      reported: { kind: 'reportedUsage', receipt: rawReceipt, fromFailure },
      quoteMicros,
      reservedMicros,
    };
  }
  return {
    reported: { kind: 'none' },
    quoteMicros,
    reservedMicros,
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
  let shuttingDown = false;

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
    const evidence = getAdapterSettlementEvidence(rawResult);
    const disclosure = parseGeneralImageOutboundDisclosure(rawResult.disclosure);
    const validated = resolvePaidImageSettlement(
      buildSettlementInput(evidence, rawResult, reservedMicros, pricingMicros, false),
    );
    const receipt: GeneralImageImageReceipt = Object.freeze({
      chargedMicros: validated.chargedMicros,
      costStatus: validated.costStatus,
      reservedMicros,
      ...(validated.usage ? { usage: validated.usage } : {}),
      ...(validated.usageStatus ? { usageStatus: validated.usageStatus } : {}),
      ...(disclosure ? { disclosure } : {}),
      ...(validated.costStatus === 'actual' && evidence?.pricingBasis ? { pricingBasis: evidence.pricingBasis } : {}),
    });
    const record = await ledger.settle(
      reservationId,
      {
        chargedMicros: validated.chargedMicros,
        costStatus: validated.costStatus,
        estimated: validated.estimated,
        escalationOutcome: 'success',
        ...(validated.invalidUsageFlag ? { invalidUsageFlag: true } : {}),
        ...(validated.usage ? { usage: validated.usage } : {}),
        ...(disclosure ? { disclosure } : {}),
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
    overrideEvidence?: AdapterSettlementEvidence | null,
  ): Promise<PaidImageCallOutcome> {
    const ledger = getLedger();
    const evidence = overrideEvidence !== undefined ? overrideEvidence : getAdapterSettlementEvidence(failure);
    const failureReceipt = overrideReceipt ?? failure.receipt;
    const disclosure = parseGeneralImageOutboundDisclosure(failureReceipt?.disclosure);
    if (failure.dispatch === 'notSent' && failureReceipt === undefined && !failure.receipts?.length && evidence === null) {
      await ledger.release(reservationId, 'notSent');
      callbacks?.onNotSent?.();
      return Object.freeze({ kind: 'notSent', reservationId, failure });
    }
    if (failureReceipt !== undefined || evidence !== null || failure.dispatch === 'sent') {
      const validated = resolvePaidImageSettlement(
        buildSettlementInput(evidence, failureReceipt, reservedMicros, pricingMicros, true),
      );
      const receipt: GeneralImageImageReceipt = Object.freeze({
        chargedMicros: validated.chargedMicros,
        costStatus: validated.costStatus,
        reservedMicros,
        ...(validated.usage ? { usage: validated.usage } : {}),
        ...(validated.usageStatus ? { usageStatus: validated.usageStatus } : {}),
        ...(validated.upstreamFailure ? { upstreamFailure: validated.upstreamFailure } : {}),
        ...(disclosure ? { disclosure } : {}),
        ...(validated.costStatus === 'actual' && evidence?.pricingBasis ? { pricingBasis: evidence.pricingBasis } : {}),
      });
      const record = await ledger.settle(
        reservationId,
        {
          chargedMicros: validated.chargedMicros,
          costStatus: validated.costStatus,
          estimated: validated.estimated,
          escalationOutcome: 'failure',
          ...(validated.invalidUsageFlag ? { invalidUsageFlag: true } : {}),
          ...(validated.usage ? { usage: validated.usage } : {}),
          ...(disclosure ? { disclosure } : {}),
          ...(validated.usageStatus ? { usageStatus: validated.usageStatus } : {}),
          ...(validated.upstreamFailure ? { upstreamFailure: validated.upstreamFailure } : {}),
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
      if (shuttingDown || signal.aborted) {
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
        if (shuttingDown) {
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
        if (shuttingDown || signal.aborted) {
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
              // Only skip after timeout when the error is an unconfirmed network/abort outcome with no definite reply.
              if (settledByTimeout && failure.dispatch === 'unknown' && !failure.receipt && !getAdapterSettlementEvidence(failure)) return;
              const outcome = await settleFromFailure(reservationId, assignmentId, reservedMicros, pricingMicros, failure, undefined, callbacks);
              if (!settledByTimeout) resolve(outcome);
            },
          );
        });
      };

      return track(run());
    },
    dispatchReservedBatch({ reservationIds, assignmentId, reservedMicrosPerCall, pricingMicrosPerCall, signal, dispatch, callbacks }) {
      if (shuttingDown || signal.aborted) {
        const notSent = new ImageServiceFailure('unknown', 'notSent');
        return track(Promise.all(reservationIds.map((reservationId, ordinal) =>
          settleFromFailure(reservationId, assignmentId, reservedMicrosPerCall, pricingMicrosPerCall, notSent, undefined, {
            onNotSent: () => callbacks?.onNotSent?.(ordinal),
          }),
        )));
      }

      const run = async (): Promise<readonly PaidImageCallOutcome[]> => {
        if (shuttingDown) {
          const notSent = new ImageServiceFailure('unknown', 'notSent');
          return await Promise.all(reservationIds.map((reservationId, ordinal) =>
            settleFromFailure(reservationId, assignmentId, reservedMicrosPerCall, pricingMicrosPerCall, notSent, undefined, {
              onNotSent: () => callbacks?.onNotSent?.(ordinal),
            }),
          ));
        }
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
        if (shuttingDown || signal.aborted) {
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
              const batchEvidence = getAdapterBatchSettlementEvidence(failure);
              if (settledByTimeout && failure.dispatch === 'unknown' && !failure.receipt && !failure.receipts && !batchEvidence) return;
              const outcomes = await Promise.all(reservationIds.map((reservationId, ordinal) =>
                settleFromFailure(
                  reservationId,
                  assignmentId,
                  reservedMicrosPerCall,
                  pricingMicrosPerCall,
                  failure,
                  failure.receipts?.[ordinal],
                  {
                    onOverCap: receipt => callbacks?.onOverCap?.(ordinal, receipt),
                    onNotSent: () => callbacks?.onNotSent?.(ordinal),
                  },
                  batchEvidence ? (batchEvidence[ordinal] ?? null) : undefined,
                ),
              ));
              if (!settledByTimeout) resolve(Object.freeze(outcomes));
            },
          );
        });
      };

      return track(run());
    },
    pendingCount: () => pendingSettlements.size,
    beginShutdown() {
      shuttingDown = true;
    },
    async drain(maxWaitMs: number) {
      const waitMs = Math.max(0, Math.round(maxWaitMs));
      if (pendingSettlements.size === 0) {
        return Object.freeze({ drained: true, remaining: 0 });
      }
      const deadlineAt = Date.now() + waitMs;
      while (pendingSettlements.size > 0) {
        const remainingMs = deadlineAt - Date.now();
        if (remainingMs <= 0) {
          return Object.freeze({ drained: false, remaining: pendingSettlements.size });
        }
        const snapshot = [...pendingSettlements];
        let timer: ReturnType<typeof setTimeout> | null = null;
        const timedOut = await Promise.race([
          Promise.allSettled(snapshot).then(() => false),
          new Promise<boolean>(resolve => {
            timer = setTimeout(() => resolve(true), remainingMs);
            timer.unref?.();
          }),
        ]);
        if (timer !== null) clearTimeout(timer);
        if (timedOut) {
          return Object.freeze({ drained: false, remaining: pendingSettlements.size });
        }
      }
      return Object.freeze({ drained: true, remaining: 0 });
    },
  };
}
