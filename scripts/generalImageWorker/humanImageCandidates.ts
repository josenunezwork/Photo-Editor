import { generalImageReceiptFromResult, parseGeneralImageImageReceipt } from '@/lib/automation/generalImage/imageReceipt';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageImageReceipt, type GeneralImagePartialPreviewListener, type GeneralImageServiceRequest, type GeneralImageServiceResult } from '@/lib/automation/generalImage/types';
import { parseGeneralImageServiceResult } from '@/lib/automation/generalImage/protocol';
import type { GeneralImageImageVariantOutcome, GeneralImageImageVariantReceipt, GeneralImageImageVariantsRequest } from '@/lib/automation/generalImage/imageVariantTypes';
import { ImageServiceFailure } from './imageServiceFailure';

export interface HumanImageCandidatePorts {
  readonly imageEdit: (request: GeneralImageServiceRequest, signal: AbortSignal, onPartial?: GeneralImagePartialPreviewListener) => Promise<GeneralImageServiceResult>;
  readonly imageEditMany?: (request: GeneralImageServiceRequest, signal: AbortSignal, onPartial?: GeneralImagePartialPreviewListener) => Promise<readonly GeneralImageServiceResult[]>;
  readonly acquireImage: (signal: AbortSignal) => Promise<() => void>;
  readonly verifyCurrent: (signal?: AbortSignal) => Promise<boolean>;
  readonly onOutcome?: (outcome: GeneralImageImageVariantOutcome) => void;
  readonly onPartial?: GeneralImagePartialPreviewListener;
  readonly signal: AbortSignal;
}

/** The batch reserves every arm before this function; each provider dispatch still owns an image slot. */
export async function generateHumanImageCandidates(request: GeneralImageImageVariantsRequest, ports: HumanImageCandidatePorts, host: Readonly<{
  batchId: string;
  variantId: (ordinal: number) => string;
  current: () => boolean;
  register: (ordinal: number, result: GeneralImageServiceResult, signal: AbortSignal) => Promise<GeneralImageServiceResult | null>;
  settled?: (result: GeneralImageImageReceipt) => void;
  failed: (ordinal: number, failure: ImageServiceFailure) => void;
}>): Promise<readonly GeneralImageImageVariantOutcome[]> {
  const { signal } = ports;
  let outcomeSettled = false;
  const forwardPartial: GeneralImagePartialPreviewListener | undefined = ports.onPartial
    ? partial => { if (!outcomeSettled && host.current() && !signal.aborted) ports.onPartial!(partial); }
    : undefined;
  const outbound = (ordinal: number): GeneralImageServiceRequest => ({ version: GENERAL_IMAGE_PROTOCOL, taskId: request.taskId, intentEpoch: request.intentEpoch, source: request.source, mask: request.mask, ...(request.editScope ? { editScope: request.editScope } : {}), prompt: request.variants[ordinal]!.prompt, maxCostMicros: request.maxCostMicrosPerCall, imageService: request.imageService });
  let nativeDispatchedAt: number | null = null;
  const native = ports.imageEditMany ? (async () => {
    const release = await ports.acquireImage(signal);
    try {
      if (!host.current() || !await ports.verifyCurrent(signal) || !host.current()) throw new ImageServiceFailure('input', 'notSent');
      nativeDispatchedAt = Date.now();
      const results = forwardPartial ? await ports.imageEditMany!(outbound(0), signal, forwardPartial) : await ports.imageEditMany!(outbound(0), signal);
      if (results.length !== request.variants.length) throw new ImageServiceFailure('invalid', 'sent');
      return results;
    } finally { release(); }
  })() : null;
  return await Promise.all(request.variants.map(async (_, ordinal): Promise<GeneralImageImageVariantOutcome> => {
    let release: (() => void) | null = null, dispatchedAt: number | null = null;
    let spend: GeneralImageImageReceipt | null = null;
    let result: GeneralImageServiceResult | null = null, failure: ImageServiceFailure | null = null;
    try {
      let raw: unknown;
      if (native) { raw = (await native)[ordinal]; dispatchedAt = nativeDispatchedAt; }
      else {
        release = await ports.acquireImage(signal);
        if (!host.current() || !await ports.verifyCurrent(signal) || !host.current()) throw new ImageServiceFailure('input', 'notSent');
        dispatchedAt = Date.now();
        raw = ordinal === 0 && forwardPartial ? await ports.imageEdit(outbound(ordinal), signal, forwardPartial) : await ports.imageEdit(outbound(ordinal), signal);
      }
      if (raw && typeof raw === 'object') {
        spend = parseGeneralImageImageReceipt(generalImageReceiptFromResult(raw as GeneralImageServiceResult));
        if (spend && (spend.costStatus === 'actual' || spend.chargedMicros <= request.maxCostMicrosPerCall)) host.settled?.(spend);
        else spend = null;
      }
      result = parseGeneralImageServiceResult(raw);
      if (!result || result.method || result.workingOutput || result.chargedMicros > request.maxCostMicrosPerCall && result.costStatus !== 'actual') throw new ImageServiceFailure('invalid', 'sent');
      result = await host.register(ordinal, result, signal);
      if (!result) throw new ImageServiceFailure('invalid', 'sent');
    } catch (error) {
      dispatchedAt ??= nativeDispatchedAt;
      failure = error instanceof ImageServiceFailure ? error : new ImageServiceFailure(spend ? 'invalid' : 'unknown', spend ? 'sent' : dispatchedAt === null ? 'notSent' : 'unknown');
      const failedReceipt = failure.receipts?.[ordinal] ?? failure.receipt;
      if (!spend && failedReceipt) { spend = failedReceipt; host.settled?.(spend); }
      host.failed(ordinal, failure); result = null;
      if (failure.dispatch === 'notSent') dispatchedAt = null;
    } finally { release?.(); }
    const dispatch = failure?.dispatch ?? 'sent';
    const reservedMicros = spend?.costStatus === 'upper-bound' ? Math.max(1, spend.chargedMicros) : request.maxCostMicrosPerCall;
    const receipt: GeneralImageImageVariantReceipt = { taskId: request.taskId, intentEpoch: request.intentEpoch, batchId: host.batchId, variantId: host.variantId(ordinal), ordinal, ...(spend?.costStatus === 'actual' ? {actual:{chargedMicros:spend.chargedMicros,costStatus:spend.costStatus,reservedMicros,usage:spend.usage}} : {}), reservedMicros, retainedMicros: dispatch === 'notSent' ? 0 : spend?.costStatus === 'actual' ? spend.chargedMicros : reservedMicros, dispatch, dispatchedAt, settledAt: Date.now() };
    const outcome: GeneralImageImageVariantOutcome = result ? { kind: 'candidate', receipt, result } : { kind: 'failed', receipt, failure: { code: 'image-service-failed', kind: failure!.kind, dispatch, ...(failure!.reason ? { reason: failure!.reason } : {}) } };
    outcomeSettled = true;
    if (host.current() && !signal.aborted) ports.onOutcome?.(outcome);
    return outcome;
  }));
}
