import { GENERAL_IMAGE_LIMITS, type GeneralImageImageReceipt, type GeneralImageAsset, type GeneralImageCandidate, type GeneralImageModelRequest, type GeneralImagePartialPreviewListener, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA, type GeneralImageImageVariantCount, type GeneralImageImageVariantsCapacity, type GeneralImageImageVariantsRequest, type GeneralImageImageVariantsResult, type GeneralImageImageVariantsSelectResult } from '@/lib/automation/generalImage/imageVariantTypes';
import { parseGeneralImageImageVariantsResult, parseGeneralImageImageVariantsSelectResult, parseGeneralImageImageVariantsRevokeResult } from '@/lib/automation/generalImage/imageVariantProtocol';
import { imageVariantsFitBounds } from '@/lib/automation/generalImage/imageVariantBounds';
import { GENERAL_IMAGE_VARIANTS_COPY as COPY } from './generalImageVariantsCopy';

/** Future expert calls are transferred once into ordinary accounting by exact output identity. */
export class GeneralImageImageVariantsReviewHolds {
  private held: { taskId: string; intentEpoch: number; count: GeneralImageImageVariantCount; reviewCeiling: number; selectorCeiling: number; batchId: string | null; reviews: Map<string, Readonly<{ candidate: string; source: string; scope: string }>> | null } | null = null;
  canReserve(): boolean { return this.held === null; }
  reserve(taskId: string, intentEpoch: number, count: GeneralImageImageVariantCount, reviewCeilingMicros: number, selectorCeilingMicros: number): boolean {
    if (this.held || !Number.isSafeInteger(reviewCeilingMicros) || reviewCeilingMicros <= 0 || !Number.isSafeInteger(selectorCeilingMicros) || selectorCeilingMicros <= 0) return false;
    this.held = { taskId, intentEpoch, count, reviewCeiling: reviewCeilingMicros, selectorCeiling: selectorCeilingMicros, batchId: null, reviews: null }; return true;
  }
  bind(result: GeneralImageImageVariantsResult): boolean {
    const held = this.held;
    if (!held || held.batchId !== null || result.taskId !== held.taskId || result.intentEpoch !== held.intentEpoch || result.outcomes.length !== held.count || result.selectorHoldMicros !== held.selectorCeiling) return false;
    const successful = result.outcomes.filter(outcome => outcome.kind === 'candidate');
    if (result.reviewHolds.length !== successful.length || result.reviewHolds.some(review => review.ceilingMicros !== held.reviewCeiling || !successful.some(outcome => outcome.kind === 'candidate' && outcome.receipt.variantId === review.variantId && outcome.result.workingOutput?.outputId === review.outputId && outcome.result.workingOutput.candidatePixelDigest === review.candidatePixelDigest))) return false;
    const reviews = new Map(result.reviewHolds.map(review => [review.outputId, { candidate: review.candidatePixelDigest, source: successful.find(outcome => outcome.kind === 'candidate' && outcome.receipt.variantId === review.variantId)!.result.workingOutput!.sourceSha256, scope: successful.find(outcome => outcome.kind === 'candidate' && outcome.receipt.variantId === review.variantId)!.result.workingOutput!.scopeDigest }]));
    if (reviews.size !== successful.length) return false;
    held.batchId = result.batchId; held.reviews = reviews; return true;
  }
  snapshot(): Readonly<{ heldModelCalls: number; heldModelMicros: number }> {
    const held = this.held; const count = held ? held.reviews?.size ?? held.count : 0;
    return { heldModelCalls: count + (held && held.selectorCeiling > 0 ? 1 : 0), heldModelMicros: held ? count * held.reviewCeiling + held.selectorCeiling : 0 };
  }
  matches(request: Pick<GeneralImageModelRequest, 'taskId' | 'intentEpoch' | 'role' | 'routing' | 'shareEvidence' | 'workingReview' | 'qualityEvidence'>, ceilingMicros: number): boolean {
    const held = this.held; const output = request.workingReview;
    const proof = output ? held?.reviews?.get(output.outputId) : undefined;
    return !!held && !!output && !!proof && request.taskId === held.taskId && request.intentEpoch === held.intentEpoch && request.role === 'critic' && request.routing.route === 'expert-critic' && request.routing.reason === 'generative-review' && request.shareEvidence && ceilingMicros === held.reviewCeiling && proof.scope === output.scopeDigest && proof.candidate === request.qualityEvidence?.candidateSha256 && proof.source === request.qualityEvidence?.sourceSha256;
  }
  consume(request: GeneralImageModelRequest, ceilingMicros: number): number {
    if (!this.matches(request, ceilingMicros)) return 0;
    this.held!.reviews!.delete(request.workingReview!.outputId); return ceilingMicros;
  }
  consumeSelector(taskId: string, intentEpoch: number, batchId: string, ceilingMicros: number): number {
    const held = this.held;
    if (!held || held.taskId !== taskId || held.intentEpoch !== intentEpoch || held.batchId !== batchId || held.selectorCeiling !== ceilingMicros || ceilingMicros <= 0) return 0;
    held.selectorCeiling = 0; return ceilingMicros;
  }
  releaseFinished(taskId: string, intentEpoch: number, batchId: string): void {
    if (this.held?.taskId === taskId && this.held.intentEpoch === intentEpoch && this.held.batchId === batchId) this.clear();
  }
  clear(): void { this.held = null; }
}

export function generalImageVariantsCapacity(input: Readonly<{
  humanSelection?: boolean; enabled: boolean; source: GeneralImageAsset; mask: GeneralImageAsset | null;
  candidateSlots: number; retainedPixels: number; remainingImageCalls: number; imageCeilingMicros: number; remainingImageMicros: number;
  expertReviewCeilingMicros: number; remainingReviewCalls: number; remainingModelMicros: number; selectorCeilingMicros: number;
}>): GeneralImageImageVariantsCapacity {
  const fits = (count: GeneralImageImageVariantCount) => input.enabled && input.imageCeilingMicros > 0 && input.expertReviewCeilingMicros > 0 && input.selectorCeilingMicros > 0
    && input.remainingImageCalls >= count && input.remainingImageMicros >= count * input.imageCeilingMicros
    && (input.humanSelection || input.remainingReviewCalls >= count + 1 && input.remainingModelMicros >= count * input.expertReviewCeilingMicros + input.selectorCeilingMicros)
    && input.retainedPixels + count * input.source.width * input.source.height <= GENERAL_IMAGE_LIMITS.maxTotalPixels
    && imageVariantsFitBounds({ width: input.source.width, height: input.source.height, hasMask: input.mask !== null, variants: count, availableCandidateSlots: input.candidateSlots });
  return Object.freeze({ version: GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA, maxVariantsNow: fits(3) ? 3 : fits(2) ? 2 : input.humanSelection && fits(1) ? 1 : 0, remainingImageCalls: Math.max(0, input.remainingImageCalls), imageCeilingMicros: Math.max(0, input.imageCeilingMicros), remainingImageMicros: Math.max(0, input.remainingImageMicros), expertReviewCeilingMicros: Math.max(0, input.expertReviewCeilingMicros), remainingReviewCalls: Math.max(0, input.remainingReviewCalls), remainingModelMicros: Math.max(0, input.remainingModelMicros), candidateSlots: Math.max(0, input.candidateSlots), selectorCalls: 1, selectorCeilingMicros: Math.max(0, input.selectorCeilingMicros) });
}

export type GeneralImageVariantsBatchIdentity = Readonly<{ requestId: string; taskId: string; intentEpoch: number }>;
/** Mutable controller latches around one immutable generation request identity. */
export interface GeneralImageVariantsBatchState { readonly identity: GeneralImageVariantsBatchIdentity; readonly count: number; readonly ceiling: number; revoked: boolean; imagesAccounted: boolean; acknowledged: boolean }
export function createGeneralImageVariantsBatch(identity: GeneralImageVariantsBatchIdentity, count: number, ceiling: number): GeneralImageVariantsBatchState {
  return { identity: Object.freeze({ requestId: identity.requestId, taskId: identity.taskId, intentEpoch: identity.intentEpoch }), count, ceiling, revoked: false, imagesAccounted: false, acknowledged: false };
}
/** One fresh control per send; the newest queued direction proceeds only after exact drain acknowledgment. */
export interface GeneralImageVariantsRevocation { readonly state: GeneralImageVariantsBatchState; direction: Readonly<{ text: string; queuedAt: number }> | null; control: AbortController | null; readonly done: Promise<boolean>; readonly resolve: (acknowledged: boolean) => void; readonly resumeIdle: (text: string) => Promise<void> }
export function createGeneralImageVariantsRevocation(state: GeneralImageVariantsBatchState, resumeIdle: (text: string) => Promise<void>): GeneralImageVariantsRevocation {
  let resolve!: (acknowledged: boolean) => void;
  const done = new Promise<boolean>(settle => { resolve = settle; });
  return { state, direction: null, control: null, done, resolve, resumeIdle };
}

/** A drained acknowledgment settles own usage-bearing receipts or conclusively unsent holds; null keeps the barrier. */
export function generalImageVariantsRevokeRelease(batch: Pick<GeneralImageVariantsBatchState, 'identity' | 'count' | 'ceiling'>, value: unknown): Readonly<{ admitted: boolean; assignmentMicros: number; ceilingMicros: number; calls: number; actualReceipts?: readonly GeneralImageImageReceipt[] }> | null {
  const ack = parseGeneralImageImageVariantsRevokeResult(value), { identity, count, ceiling } = batch;
  if (!ack || ack.taskId !== identity.taskId || ack.intentEpoch !== identity.intentEpoch || ack.requestId !== identity.requestId) return null;
  if (!ack.generationAdmitted) return ack.imageReceipts.length === 0 ? Object.freeze({ admitted: false, assignmentMicros: count * ceiling, ceilingMicros: count * ceiling, calls: count }) : null;
  if (ack.imageReceipts.length !== count || ack.imageReceipts.some(receipt => receipt.reservedMicros > ceiling || receipt.retainedMicros < 0 || receipt.retainedMicros > ceiling && !receipt.actual)) return null;
  const unsent = ack.imageReceipts.filter(receipt => receipt.dispatch === 'notSent');
  const settled = ack.imageReceipts.filter(receipt => receipt.dispatch === 'notSent' || receipt.actual);
  const released = settled.reduce((sum, receipt) => sum + ceiling - receipt.retainedMicros, 0);
  const actualReceipts = ack.imageReceipts.flatMap(receipt => receipt.actual ? [receipt.actual] : []);
  return Object.freeze({ admitted: true, assignmentMicros: released, ceilingMicros: released, calls: unsent.length, ...(actualReceipts.length ? {actualReceipts} : {}) });
}

export type GeneralImageVariantsOperation = 'image-edit' | 'image-variants-select' | 'image-variants-finish';
export interface GeneralImageVariantsRunPorts {
  readonly request: GeneralImageImageVariantsRequest;
  readonly worker: GeneralImageWorkerPort;
  readonly signal: AbortSignal;
  readonly holds: GeneralImageImageVariantsReviewHolds;
  readonly current: () => boolean;
  readonly revoked: () => boolean;
  readonly operation: <T>(kind: GeneralImageVariantsOperation, action: () => Promise<T>) => Promise<T>;
  readonly accountImages: (result: GeneralImageImageVariantsResult) => void;
  readonly add: (outcome: Extract<GeneralImageImageVariantsResult['outcomes'][number], { kind: 'candidate' }>) => Promise<GeneralImageCandidate | null>;
  readonly review: (candidate: GeneralImageCandidate) => Promise<boolean>;
  readonly candidate: (id: string) => GeneralImageCandidate | null;
  readonly dispatchSelector: (batchId: string) => boolean;
  readonly accountSelector: (result: GeneralImageImageVariantsSelectResult | null, batchId: string) => boolean;
  readonly journal: (summary: string) => void;
  readonly onPartial?: GeneralImagePartialPreviewListener;
}
export type GeneralImageVariantsRunOutcome = Readonly<{ kind: 'selected'; candidate: GeneralImageCandidate }> | Readonly<{ kind: 'human'; summary: string; requested: number; ready: number }> | Readonly<{ kind: 'partial' | 'stale'; summary: string }>;

/** One generation settlement barrier precedes independent reviews and the private worker choice. */
export async function runGeneralImageVariants(ports: GeneralImageVariantsRunPorts): Promise<GeneralImageVariantsRunOutcome> {
  const { request, worker, signal, holds } = ports;
  let result: GeneralImageImageVariantsResult | null = null;
  const partial = (summary: string): GeneralImageVariantsRunOutcome => ({ kind: 'partial', summary });
  const stale = (): GeneralImageVariantsRunOutcome => ({ kind: 'stale', summary: COPY.stale });
  let finishAttempted = false;
  const finishBatch = async (): Promise<boolean> => {
    if (!result || signal.aborted || ports.revoked() || !worker.finishImageVariants) return false;
    finishAttempted = true;
    try {
      const finished = await ports.operation('image-variants-finish', () => worker.finishImageVariants!({ version: GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA, taskId: request.taskId, intentEpoch: request.intentEpoch, batchId: result!.batchId }, signal));
      if (finished.finished !== true || finished.taskId !== request.taskId || finished.intentEpoch !== request.intentEpoch || finished.batchId !== result.batchId) return false;
      holds.releaseFinished(request.taskId, request.intentEpoch, result.batchId); return ports.current();
    } catch { return false; }
  };
  try {
    if (!ports.current() || !worker.imageVariants || !worker.selectImageVariants || !worker.finishImageVariants) return stale();
    const streamed = new Map<string, GeneralImageCandidate | null>();
    const addOutcome = async (outcome: import('@/lib/automation/generalImage/imageVariantTypes').GeneralImageImageVariantOutcome) => {
      if (!ports.current() || outcome.kind !== 'candidate' || streamed.has(outcome.receipt.variantId)) return;
      streamed.set(outcome.receipt.variantId, await ports.add(outcome));
    };
    const raw = await ports.operation('image-edit', () => request.humanSelection && ports.onPartial
      ? worker.imageVariants!(request, signal, addOutcome, ports.onPartial)
      : worker.imageVariants!(request, signal, request.humanSelection ? addOutcome : undefined));
    const parsed = parseGeneralImageImageVariantsResult(raw);
    result = parsed;
    if (!result || result.taskId !== request.taskId || result.intentEpoch !== request.intentEpoch || result.requestId !== request.requestId || result.outcomes.length !== request.variants.length
      || new Set(result.outcomes.map(outcome => outcome.receipt.ordinal)).size !== request.variants.length
      || result.outcomes.some(outcome => outcome.receipt.taskId !== request.taskId || outcome.receipt.intentEpoch !== request.intentEpoch || outcome.receipt.batchId !== result!.batchId || outcome.receipt.ordinal >= request.variants.length || outcome.receipt.reservedMicros > request.maxCostMicrosPerCall || outcome.receipt.reservedMicros !== request.maxCostMicrosPerCall && (outcome.kind !== 'candidate' || outcome.result.costStatus !== 'upper-bound' || outcome.result.chargedMicros !== outcome.receipt.reservedMicros))
      || result.humanSelection !== request.humanSelection || !request.humanSelection && !holds.bind(result)) { result = null; return partial(COPY.invalid); }
    if (!ports.current()) return stale();
    ports.accountImages(result);
    ports.journal(COPY.settled(result.outcomes.length));
    const candidates: { variantId: string; candidate: GeneralImageCandidate }[] = [];
    for (const outcome of result.outcomes) {
      if (!ports.current()) return stale();
      if (outcome.kind !== 'candidate') continue;
      const candidate = streamed.has(outcome.receipt.variantId) ? streamed.get(outcome.receipt.variantId)! : await ports.add(outcome);
      if (!ports.current()) return stale();
      if (candidate) candidates.push({ variantId: outcome.receipt.variantId, candidate });
    }
    if (request.humanSelection) {
      if (!(await finishBatch())) return ports.current() ? partial(COPY.partial) : stale();
      return { kind: 'human', summary: COPY.humanChoice, requested: request.variants.length, ready: candidates.filter(entry => entry.candidate.hardChecks === 'passed' && entry.candidate.measurement.changedPixels > 0).length };
    }
    for (const entry of candidates) {
      if (!ports.current()) return stale();
      if (entry.candidate.hardChecks !== 'passed' || entry.candidate.measurement.changedPixels === 0) continue;
      await ports.review(entry.candidate);
      if (!ports.current()) return stale();
    }
    const retained = candidates.map(entry => ({ ...entry, candidate: ports.candidate(entry.candidate.id) })).filter((entry): entry is { variantId: string; candidate: GeneralImageCandidate } => entry.candidate !== null);
    if (!ports.current()) return stale();
    // A selection can only return an accepted rendering; with none there is nothing for the selector to choose, so it is not dispatched.
    if (!retained.some(entry => entry.candidate.hardChecks === 'passed' && entry.candidate.review === 'accepted' && entry.candidate.reviewRevision === request.intentEpoch)) return partial(COPY.partial);
    if (!ports.dispatchSelector(result.batchId)) return partial(COPY.partial);
    let selected: GeneralImageImageVariantsSelectResult | null;
    try {
      selected = parseGeneralImageImageVariantsSelectResult(await ports.operation('image-variants-select', () => worker.selectImageVariants!({ version: GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA, taskId: request.taskId, intentEpoch: request.intentEpoch, batchId: result!.batchId, candidates: retained.map(entry => ({ variantId: entry.variantId, pixels: entry.candidate.pixels })) }, signal)));
    } catch {
      if (ports.current()) ports.accountSelector(null, result.batchId);
      return ports.current() ? partial(COPY.partial) : stale();
    }
    if (!ports.current()) return stale();
    if (!selected || selected.taskId !== request.taskId || selected.intentEpoch !== request.intentEpoch || selected.batchId !== result.batchId) { ports.accountSelector(null, result.batchId); return partial(COPY.invalid); }
    if (!ports.accountSelector(selected, result.batchId)) return partial(COPY.invalid);
    const choice = retained.find(entry => entry.variantId === selected.selectedVariantId)?.candidate;
    const current = choice ? ports.candidate(choice.id) : null;
    if ((selected.outcome !== 'selected' && selected.outcome !== 'single-eligible') || !choice || !current || current.pixels !== choice.pixels || current.hardChecks !== 'passed' || current.review !== 'accepted' || current.reviewRevision !== request.intentEpoch || !ports.current()) return partial(COPY.partial);
    if (!(await finishBatch())) return ports.current() ? partial(COPY.partial) : stale();
    return { kind: 'selected', candidate: current };
  } catch { return ports.current() ? partial(COPY.failed) : stale(); }
  finally {
    if (!finishAttempted) await finishBatch();
  }
}
