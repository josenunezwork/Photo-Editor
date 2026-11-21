import { GENERAL_IMAGE_PROTOCOL, type GeneralImageImageReceipt, type GeneralImagePartialPreviewListener, type GeneralImageServiceRequest, type GeneralImageServiceResult } from '@/lib/automation/generalImage/types';
import { parseGeneralImageServiceResult } from '@/lib/automation/generalImage/protocol';
import type { GeneralImageImageVariantOutcome, GeneralImageImageVariantReceipt, GeneralImageImageVariantsRequest } from '@/lib/automation/generalImage/imageVariantTypes';
import { ImageServiceFailure } from './imageServiceFailure';
import { imageProviderDispatchRefusal } from './imageProviderFallback';
import type { PaidImageCallOutcome, PaidImageCallRunner } from './paidImageCall';

export interface HumanImageCandidatePorts {
  readonly imageEdit: (request: GeneralImageServiceRequest, signal: AbortSignal, onPartial?: GeneralImagePartialPreviewListener) => Promise<GeneralImageServiceResult>;
  readonly imageEditMany?: (request: GeneralImageServiceRequest, signal: AbortSignal, onPartial?: GeneralImagePartialPreviewListener) => Promise<readonly GeneralImageServiceResult[]>;
  readonly paidCall: PaidImageCallRunner;
  readonly assignmentId?: string;
  readonly reservationIds: readonly string[];
  readonly onOverCap?: (receipt: GeneralImageImageReceipt) => void;
  readonly onSyncBudget?: () => void;
  readonly acquireImage: (signal: AbortSignal) => Promise<() => void>;
  readonly verifyCurrent: (signal?: AbortSignal) => Promise<boolean>;
  readonly onOutcome?: (outcome: GeneralImageImageVariantOutcome) => void;
  readonly onPartial?: GeneralImagePartialPreviewListener;
  readonly signal: AbortSignal;
}

/**
 * Every variant arm goes through the worker's single PaidImageCallRunner and reservation ledger.
 * No separate accounting or hold release happens here.
 */
export async function generateHumanImageCandidates(request: GeneralImageImageVariantsRequest, ports: HumanImageCandidatePorts, host: Readonly<{
  batchId: string;
  variantId: (ordinal: number) => string;
  current: () => boolean;
  register: (ordinal: number, result: GeneralImageServiceResult, signal: AbortSignal) => Promise<GeneralImageServiceResult | null>;
  failed: (ordinal: number, failure: ImageServiceFailure) => void;
}>): Promise<readonly GeneralImageImageVariantOutcome[]> {
  const { signal, paidCall, reservationIds } = ports;
  let outcomeSettled = false;
  const forwardPartial: GeneralImagePartialPreviewListener | undefined = ports.onPartial
    ? partial => { if (!outcomeSettled && host.current() && !signal.aborted) ports.onPartial!(partial); }
    : undefined;
  const outbound = (ordinal: number): GeneralImageServiceRequest => ({ version: GENERAL_IMAGE_PROTOCOL, taskId: request.taskId, intentEpoch: request.intentEpoch, source: request.source, mask: request.mask, prompt: request.variants[ordinal]!.prompt, maxCostMicros: request.maxCostMicrosPerCall, imageService: request.imageService });

  let nativeDispatchedAt: number | null = null;
  const native = ports.imageEditMany ? (async (): Promise<readonly PaidImageCallOutcome[]> => {
    let release: (() => void) | null = null;
    try {
      release = await ports.acquireImage(signal);
      if (!host.current() || !await ports.verifyCurrent(signal) || !host.current()) {
        await Promise.all(reservationIds.map(id => paidCall.releaseReserved(id)));
        ports.onSyncBudget?.();
        const notSent = new ImageServiceFailure('input', 'notSent');
        return reservationIds.map(reservationId => ({ kind: 'notSent' as const, reservationId, failure: notSent }));
      }
      nativeDispatchedAt = Date.now();
      const outcomes = await paidCall.dispatchReservedBatch({
        reservationIds,
        assignmentId: ports.assignmentId,
        reservedMicrosPerCall: request.maxCostMicrosPerCall,
        signal,
        dispatch: adapterSignal => forwardPartial
          ? ports.imageEditMany!(outbound(0), adapterSignal, forwardPartial)
          : ports.imageEditMany!(outbound(0), adapterSignal),
        callbacks: {
          onOverCap: (_ordinal, receipt) => ports.onOverCap?.(receipt),
        },
      });
      ports.onSyncBudget?.();
      return outcomes;
    } catch {
      await Promise.all(reservationIds.map(id => paidCall.releaseReserved(id)));
      ports.onSyncBudget?.();
      const notSent = new ImageServiceFailure('input', 'notSent');
      return reservationIds.map(reservationId => ({ kind: 'notSent' as const, reservationId, failure: notSent }));
    } finally { release?.(); }
  })() : null;

  return await Promise.all(request.variants.map(async (_, ordinal): Promise<GeneralImageImageVariantOutcome> => {
    const reservationId = reservationIds[ordinal]!;
    let release: (() => void) | null = null;
    let dispatchedAt: number | null = null;
    let callOutcome: PaidImageCallOutcome;
    if (native) {
      const batchOutcomes = await native;
      callOutcome = batchOutcomes[ordinal]!;
      dispatchedAt = callOutcome.kind === 'notSent' ? null : nativeDispatchedAt;
    } else {
      try {
        release = await ports.acquireImage(signal);
        if (!host.current() || !await ports.verifyCurrent(signal) || !host.current()) {
          await paidCall.releaseReserved(reservationId);
          ports.onSyncBudget?.();
          callOutcome = { kind: 'notSent', reservationId, failure: new ImageServiceFailure('input', 'notSent') };
        } else {
          dispatchedAt = Date.now();
          callOutcome = await paidCall.dispatchReserved({
            reservationId,
            assignmentId: ports.assignmentId,
            reservedMicros: request.maxCostMicrosPerCall,
            signal,
            dispatch: adapterSignal => ordinal === 0 && forwardPartial
              ? ports.imageEdit(outbound(ordinal), adapterSignal, forwardPartial)
              : ports.imageEdit(outbound(ordinal), adapterSignal),
            callbacks: {
              onOverCap: receipt => ports.onOverCap?.(receipt),
              onSettled: () => ports.onSyncBudget?.(),
              onNotSent: () => ports.onSyncBudget?.(),
              onUnconfirmed: () => ports.onSyncBudget?.(),
            },
          });
          ports.onSyncBudget?.();
          if (callOutcome.kind === 'notSent') dispatchedAt = null;
        }
      } catch {
        await paidCall.releaseReserved(reservationId);
        ports.onSyncBudget?.();
        callOutcome = { kind: 'notSent', reservationId, failure: new ImageServiceFailure('input', 'notSent') };
      } finally { release?.(); }
    }

    let result: GeneralImageServiceResult | null = null;
    let failure: ImageServiceFailure | null = null;
    let spend: GeneralImageImageReceipt | null = null;

    if (callOutcome.kind === 'ok') {
      spend = callOutcome.receipt;
      const parsed = parseGeneralImageServiceResult(callOutcome.rawResult);
      if (!parsed || parsed.method || parsed.workingOutput || (parsed.chargedMicros > request.maxCostMicrosPerCall && parsed.costStatus !== 'actual')) {
        failure = new ImageServiceFailure('invalid', 'sent', 'The image service returned an invalid result.', undefined, undefined, spend);
        host.failed(ordinal, failure);
      } else {
        let registered: GeneralImageServiceResult | null = null;
        try {
          registered = await host.register(ordinal, parsed, signal);
        } catch {
          registered = null;
        }
        if (!registered) {
          failure = new ImageServiceFailure('invalid', 'sent', 'The variant result could not be registered.', undefined, undefined, spend);
          host.failed(ordinal, failure);
        } else {
          result = registered;
        }
      }
    } else if (callOutcome.kind === 'notSent') {
      failure = callOutcome.failure;
      host.failed(ordinal, failure);
      dispatchedAt = null;
    } else if (callOutcome.kind === 'failed-settled') {
      spend = callOutcome.receipt;
      failure = callOutcome.failure;
      host.failed(ordinal, failure);
    } else {
      failure = callOutcome.failure;
      host.failed(ordinal, failure);
    }

    const dispatch = failure?.dispatch ?? 'sent';
    const reservedMicros = result && spend?.costStatus === 'upper-bound' ? Math.max(1, spend.chargedMicros) : request.maxCostMicrosPerCall;
    const retainedMicros = dispatch === 'notSent' ? 0 : spend?.costStatus === 'actual' ? spend.chargedMicros : reservedMicros;
    const receipt: GeneralImageImageVariantReceipt = {
      taskId: request.taskId,
      intentEpoch: request.intentEpoch,
      batchId: host.batchId,
      variantId: host.variantId(ordinal),
      ordinal,
      ...(spend?.costStatus === 'actual' ? { actual: { chargedMicros: spend.chargedMicros, costStatus: spend.costStatus, reservedMicros, usage: spend.usage } } : {}),
      reservedMicros,
      retainedMicros,
      dispatch,
      dispatchedAt: dispatch === 'sent' ? (dispatchedAt ?? Date.now()) : dispatchedAt,
      settledAt: Date.now(),
    };
    const imageProviderRefusal = failure ? imageProviderDispatchRefusal(failure) : undefined;
    const outcome: GeneralImageImageVariantOutcome = result
      ? { kind: 'candidate', receipt, result }
      : { kind: 'failed', receipt, failure: { code: 'image-service-failed', kind: failure!.kind, dispatch, ...(imageProviderRefusal ? { imageProviderRefusal } : {}), ...(failure!.reason ? { reason: failure!.reason } : {}) } };
    outcomeSettled = true;
    if (host.current() && !signal.aborted) ports.onOutcome?.(outcome);
    return outcome;
  }));
}
