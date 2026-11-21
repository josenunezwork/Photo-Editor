import { runWorkerRaster } from './computePool';
import type { GeneralImageImageReceipt } from '@/lib/automation/generalImage/types';
import { generateHumanImageCandidates, type HumanImageCandidatePorts } from './humanImageCandidates';
import { randomBytes, randomInt, createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { digestImageVariantSelectionRequest, validateImageVariantSelectionChoice } from './imageVariantSelectionModelContract';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { observedGeneralImageModelCost } from './modelObservedCost';
import { GeneralImageModelTurnError, type GeneralImageImageServiceFailure } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, generalImageModelCallCap, type GeneralImageModelRequest, type GeneralImageModelReceipt, type GeneralImageModelRoutingPolicy, type GeneralImageServiceRequest, type GeneralImageServiceResult, type GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_MAX_WIRE_BYTES, parseGeneralImageServiceResult } from '@/lib/automation/generalImage/protocol';
import { createGeneralImagePreview, countGeneralImageChangedPixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageModelReceipt } from '@/lib/automation/generalImage/modelRouting';
import { GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA as VERSION, GENERAL_IMAGE_IMAGE_VARIANTS_SELECTION as SELECTION, type GeneralImageImageVariantsRequest, type GeneralImageImageVariantsResult, type GeneralImageImageVariantOutcome, type GeneralImageImageVariantReceipt, type GeneralImageImageVariantsSelectRequest, type GeneralImageImageVariantsSelectResult, type GeneralImageImageVariantSelectionBackend, type GeneralImageImageVariantSelectionRequest, type GeneralImageImageVariantsCapacity } from '@/lib/automation/generalImage/imageVariantTypes';
import { imageVariantsFitBounds } from '@/lib/automation/generalImage/imageVariantBounds';
import type { GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import { ImageServiceFailure } from './imageServiceFailure';
import { imageProviderDispatchRefusal } from './imageProviderFallback';
import { WorkingInputRegistry, type WorkingInputVariantReservation } from './workingInputRegistry';

export interface ImageVariantsBudget { imageCalls: number; cost: number; calls: number; modelCost: number; heldModelCalls: number; heldModelMicros: number; imageBlocked: boolean; readonly maxCost: number; readonly maxModelCost: number; readonly maxModelCalls?: number }
interface Arm { readonly id: string; readonly ordinal: number; readonly promptDigest: string; output: GeneralImageWorkingOutputProof | null; reviewHeld: boolean }
const id = (prefix: string) => `${prefix}_${randomBytes(16).toString('hex')}`;
const sha = (value: string) => createHash('sha256').update(value).digest('hex');

export function imageVariantsCapacity(budget: ImageVariantsBudget, policy: GeneralImageModelRoutingPolicy, imageCeilingMicros: number, candidateSlots: number, width: number, height: number, hasMask: boolean, humanSelection = false, assignmentRemainingMicros?: number): GeneralImageImageVariantsCapacity {
  const remainingImageCalls = Math.max(0, GENERAL_IMAGE_LIMITS.maxExperiments - budget.imageCalls);
  const taskRemaining = Math.max(0, budget.maxCost - budget.cost);
  const remainingImageMicros = assignmentRemainingMicros === undefined ? taskRemaining : Math.max(0, Math.min(taskRemaining, assignmentRemainingMicros));
  const remainingReviewCalls = Math.max(0, generalImageModelCallCap(budget.maxModelCalls) - budget.calls - budget.heldModelCalls), remainingModelMicros = Math.max(0, budget.maxModelCost - budget.modelCost - budget.heldModelMicros), ceiling = policy['expert-critic'].maxCostMicrosPerCall;
  const fits = (count: 1 | 2 | 3) => remainingImageCalls >= count && remainingImageMicros >= imageCeilingMicros * count && (humanSelection || remainingReviewCalls >= count + 1 && remainingModelMicros >= ceiling * (count + 1)) && imageVariantsFitBounds({ width, height, hasMask, variants: count, availableCandidateSlots: candidateSlots });
  return { version: VERSION, maxVariantsNow: fits(3) ? 3 : fits(2) ? 2 : humanSelection && fits(1) ? 1 : 0, remainingImageCalls, imageCeilingMicros, remainingImageMicros, expertReviewCeilingMicros: ceiling, remainingReviewCalls, remainingModelMicros, candidateSlots, selectorCalls: 1, selectorCeilingMicros: ceiling };
}

/**
 * One ordinary FIFO operation owns all child calls and every future-review hold.
 * Paid image money is owned exclusively by the worker's reservation ledger and PaidImageCallRunner;
 * this class keeps zero separate image-cost accounting.
 */
export class ImageVariantsBatch {
  readonly batchId = id('variants');
  readonly requestDigest: string;
  readonly #arms: Arm[];
  readonly #controller: AbortController;
  #selectorHeld = true;
  #selected = false;
  #finished = false;
  #generated = false;
  #imageReceipts: readonly GeneralImageImageVariantReceipt[] = [];
  #pins: WorkingInputVariantReservation;
  constructor(readonly request: GeneralImageImageVariantsRequest, readonly registry: WorkingInputRegistry, readonly budget: ImageVariantsBudget, readonly policy: GeneralImageModelRoutingPolicy, readonly current: () => boolean, pins: WorkingInputVariantReservation, controller = new AbortController()) {
    this.#pins = pins;
    this.#controller = controller;
    this.requestDigest = sha(JSON.stringify(request));
    this.#arms = request.variants.map((variant, ordinal) => ({ id: id('variant'), ordinal, promptDigest: sha(variant.prompt), output: null, reviewHeld: !request.humanSelection }));
    budget.imageCalls += this.#arms.length;
    this.#selectorHeld = !request.humanSelection;
    if (!request.humanSelection) { budget.heldModelCalls += this.#arms.length + 1; budget.heldModelMicros += request.reviewCeilingMicros * this.#arms.length + request.selectorCeilingMicros; }
  }
  #releaseReview(arm: Arm): void { if (!arm.reviewHeld) return; arm.reviewHeld = false; this.budget.heldModelCalls--; this.budget.heldModelMicros -= this.request.reviewCeilingMicros; }
  #releaseSelector(): void { if (!this.#selectorHeld) return; this.#selectorHeld = false; this.budget.heldModelCalls--; this.budget.heldModelMicros -= this.request.selectorCeilingMicros; }
  finish(): void { if (this.#finished) return; this.#finished = true; for (const arm of this.#arms) this.#releaseReview(arm); this.#releaseSelector(); this.registry.releaseVariantOutputs(this.#pins); }
  revoke(): void { this.#controller.abort(); this.finish(); }
  get signal(): AbortSignal { return this.#controller.signal; }
  get revoked(): boolean { return this.#controller.signal.aborted; }
  get imageReceipts(): readonly GeneralImageImageVariantReceipt[] { return this.#imageReceipts; }
  ownsOutput(outputId: string): boolean { return this.#arms.some(arm => arm.output?.outputId === outputId); }
  get active(): boolean { return !this.#finished && !this.revoked; }
  allowsReview(outputId: string | undefined): boolean { return this.active && !this.#selected && outputId !== undefined && this.#arms.some(arm => arm.output !== null && arm.output.outputId === outputId); }
  matches(taskId: string, intentEpoch: number, batchId: string): boolean { return this.request.taskId === taskId && this.request.intentEpoch === intentEpoch && this.batchId === batchId; }
  reviewHold(request: GeneralImageModelRequest, ceiling: number): boolean {
    return this.active && this.current() && request.taskId === this.request.taskId && request.intentEpoch === this.request.intentEpoch && request.role === 'critic' && request.routing.route === 'expert-critic' && request.routing.reason === 'generative-review' && ceiling === this.request.reviewCeilingMicros && !!request.qualityEvidence && this.#arms.some(arm => arm.reviewHeld && arm.output && request.workingReview?.outputId === arm.output.outputId && request.workingReview.scopeDigest === arm.output.scopeDigest && request.qualityEvidence?.candidateSha256 === arm.output.candidatePixelDigest);
  }
  consumeReview(request: GeneralImageModelRequest, ceiling: number): boolean {
    if (!this.reviewHold(request, ceiling)) return false;
    const arm = this.#arms.find(arm => arm.reviewHeld && arm.output?.outputId === request.workingReview?.outputId)!;
    this.#releaseReview(arm); return true;
  }
  async generate(options: HumanImageCandidatePorts & {
    readonly prepareCandidate?: (result: GeneralImageServiceResult, signal: AbortSignal) => Promise<GeneralImageServiceResult>;
    readonly verifyResultCurrent?: (signal: AbortSignal) => Promise<boolean>;
  }): Promise<GeneralImageImageVariantsResult> {
    if (this.#generated || !this.active) throw new Error('Variants batch is unavailable.');
    this.#generated = true;
    const request = this.request, signal = AbortSignal.any([options.signal, this.#controller.signal]);
    const verifyResultCurrent = options.verifyResultCurrent ?? options.verifyCurrent;
    if (request.humanSelection) {
      const outcomes = await generateHumanImageCandidates(request, {
        ...options,
        signal,
        onOverCap: receipt => { this.budget.imageBlocked = true; options.onOverCap?.(receipt); },
      }, {
        batchId: this.batchId, variantId: ordinal => this.#arms[ordinal]!.id,
        current: () => this.current() && this.active && !this.budget.imageBlocked,
        register: async (ordinal, result, signal) => {
          if (!this.current() || !this.active || !await verifyResultCurrent(signal)) return null;
          result = options.prepareCandidate ? await options.prepareCandidate(result, signal) : result;
          if (!this.current() || !this.active) return null;
          const output = await this.registry.registerOutput({ kind: 'image-service', pixels: result.pixels, input: request.source, effectiveMask: request.mask, variantReservation: this.#pins }, signal);
          if (!output || !this.current() || !this.active || !await verifyResultCurrent(signal)) return null;
          this.#arms[ordinal]!.output = output;
          return { ...result, workingOutput: output };
        },
        failed: (ordinal, failure) => {
          this.#releaseReview(this.#arms[ordinal]!);
          if (imageProviderDispatchRefusal(failure) || ['auth', 'billing', 'model-unavailable'].includes(failure.kind) && failure.reason !== 'allowance-insufficient') this.budget.imageBlocked = true;
          if (failure.dispatch === 'notSent') this.budget.imageCalls--;
        },
      });
      this.#imageReceipts = outcomes.map(arm => arm.receipt);
      return { version: VERSION, humanSelection: true, taskId: request.taskId, intentEpoch: request.intentEpoch, requestId: request.requestId, batchId: this.batchId, selection: SELECTION, outcomes,
        reviewHolds: this.#arms.flatMap(arm => arm.output && arm.reviewHeld ? [{ variantId: arm.id, outputId: arm.output.outputId, candidatePixelDigest: arm.output.candidatePixelDigest, ceilingMicros: request.reviewCeilingMicros }] : []), selectorHoldMicros: this.#selectorHeld ? request.selectorCeilingMicros : 0 };
    }
    const { paidCall, reservationIds } = options;
    const settled = await Promise.all(this.#arms.map(async arm => {
      const reservationId = reservationIds[arm.ordinal]!;
      let release: (() => void) | null = null;
      let dispatchedAt: number | null = null;
      let spend: GeneralImageImageReceipt | null = null;
      let failure: GeneralImageImageServiceFailure | null = null;
      let result: import('@/lib/automation/generalImage/types').GeneralImageServiceResult | null = null;
      try {
        if (!this.current() || !this.active || this.budget.imageBlocked) {
          await paidCall.releaseReserved(reservationId);
          options.onSyncBudget?.();
          this.budget.imageCalls--;
          return { arm, dispatchedAt: null, result: null, spend: null, failure: { code: 'image-service-failed', kind: 'input', dispatch: 'notSent' } satisfies GeneralImageImageServiceFailure };
        }
        release = await options.acquireImage(signal);
        if (!this.current() || !this.active || this.budget.imageBlocked || !await options.verifyCurrent(signal) || !this.current() || !this.active || this.budget.imageBlocked) {
          await paidCall.releaseReserved(reservationId);
          options.onSyncBudget?.();
          this.budget.imageCalls--;
          return { arm, dispatchedAt: null, result: null, spend: null, failure: { code: 'image-service-failed', kind: 'input', dispatch: 'notSent' } satisfies GeneralImageImageServiceFailure };
        }
        const outbound: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: request.taskId, intentEpoch: request.intentEpoch, source: request.source, mask: request.mask, prompt: request.variants[arm.ordinal]!.prompt, maxCostMicros: request.maxCostMicrosPerCall, imageService: request.imageService };
        dispatchedAt = Date.now();
        const callOutcome = await paidCall.dispatchReserved({
          reservationId,
          assignmentId: options.assignmentId,
          reservedMicros: request.maxCostMicrosPerCall,
          signal,
          dispatch: adapterSignal => options.imageEdit(outbound, adapterSignal),
          callbacks: {
            onOverCap: receipt => { this.budget.imageBlocked = true; options.onOverCap?.(receipt); },
            onSettled: () => options.onSyncBudget?.(),
            onNotSent: () => options.onSyncBudget?.(),
            onUnconfirmed: () => options.onSyncBudget?.(),
          },
        });
        options.onSyncBudget?.();
        if (callOutcome.kind === 'ok') {
          spend = callOutcome.receipt;
          const parsed = parseGeneralImageServiceResult(callOutcome.rawResult);
          if (!parsed || parsed.workingOutput || parsed.method || (parsed.chargedMicros > request.maxCostMicrosPerCall && parsed.costStatus !== 'actual')) {
            failure = { code: 'image-service-failed', kind: 'invalid', dispatch: 'sent' };
          } else {
            result = parsed;
          }
        } else if (callOutcome.kind === 'notSent') {
          this.budget.imageCalls--;
          dispatchedAt = null;
          // Local allowance refusal releases only this option so remaining queued options that still fit can proceed.
          if (['auth', 'billing', 'model-unavailable'].includes(callOutcome.failure.kind) && callOutcome.failure.reason !== 'allowance-insufficient') this.budget.imageBlocked = true;
          failure = { code: 'image-service-failed', kind: callOutcome.failure.kind, dispatch: 'notSent', ...(callOutcome.failure.reason ? { reason: callOutcome.failure.reason } : {}) };
        } else if (callOutcome.kind === 'failed-settled') {
          spend = callOutcome.receipt;
          const imageProviderRefusal = imageProviderDispatchRefusal(callOutcome.failure);
          if (imageProviderRefusal || ['auth', 'billing', 'model-unavailable'].includes(callOutcome.failure.kind)) this.budget.imageBlocked = true;
          failure = { code: 'image-service-failed', kind: callOutcome.failure.kind, dispatch: callOutcome.failure.dispatch, ...(imageProviderRefusal ? { imageProviderRefusal } : {}), ...(callOutcome.failure.reason ? { reason: callOutcome.failure.reason } : {}) };
        } else {
          if (['auth', 'billing', 'model-unavailable'].includes(callOutcome.failure.kind)) this.budget.imageBlocked = true;
          failure = { code: 'image-service-failed', kind: callOutcome.failure.kind, dispatch: callOutcome.failure.dispatch, ...(callOutcome.failure.reason ? { reason: callOutcome.failure.reason } : {}) };
        }
        return { arm, dispatchedAt, result, spend, failure };
      } catch (error) {
        if (dispatchedAt === null) {
          await paidCall.releaseReserved(reservationId);
          options.onSyncBudget?.();
          this.budget.imageCalls--;
        }
        const f = error instanceof ImageServiceFailure ? error : new ImageServiceFailure('unknown', dispatchedAt === null ? 'notSent' : 'unknown');
        return { arm, dispatchedAt, result: null, spend, failure: { code: 'image-service-failed', kind: f.kind, dispatch: f.dispatch, ...(f.reason ? { reason: f.reason } : {}) } satisfies GeneralImageImageServiceFailure };
      } finally { release?.(); }
    }));
    this.#imageReceipts = Object.freeze(settled.map((record, ordinal) => {
      const arm = this.#arms[ordinal]!, dispatch = record.failure?.dispatch ?? (record.result ? 'sent' : 'unknown');
      const reservedMicros = record.result && record.spend?.costStatus === 'upper-bound' ? Math.max(1, record.spend.chargedMicros) : request.maxCostMicrosPerCall;
      const retainedMicros = dispatch === 'notSent' ? 0 : record.spend?.costStatus === 'actual' ? record.spend.chargedMicros : reservedMicros;
      return Object.freeze({ taskId: request.taskId, intentEpoch: request.intentEpoch, batchId: this.batchId, variantId: arm.id, ordinal, ...(record.spend?.costStatus === 'actual' ? { actual: { chargedMicros: record.spend.chargedMicros, costStatus: record.spend.costStatus, reservedMicros, usage: record.spend.usage } } : {}), reservedMicros, retainedMicros, dispatch, dispatchedAt: record.dispatchedAt, settledAt: Date.now() });
    }));
    const outcomes: GeneralImageImageVariantOutcome[] = [];
    for (let ordinal = 0; ordinal < settled.length; ordinal++) {
      const record = settled[ordinal]!, arm = this.#arms[ordinal]!;
      let result = record.result, failure: GeneralImageImageServiceFailure | null = record.failure;
      if (result) {
        try {
          if (this.current() && this.active && options.prepareCandidate) result = await options.prepareCandidate(result, signal);
          const output = this.current() && this.active && await verifyResultCurrent(signal) && this.current() && this.active ? await this.registry.registerOutput({ kind: 'image-service', pixels: result.pixels, input: request.source, effectiveMask: request.mask, variantReservation: this.#pins }, signal) : null;
          if (output && await verifyResultCurrent(signal) && this.current() && this.active) { arm.output = output; result = { ...result, workingOutput: output }; }
          else { result = null; failure = { code: 'image-service-failed', kind: 'invalid', dispatch: 'sent' }; }
        } catch { result = null; failure = { code: 'image-service-failed', kind: 'invalid', dispatch: 'sent' }; }
      }
      if (!result) this.#releaseReview(arm);
      const receipt = this.#imageReceipts[ordinal]!;
      outcomes.push(result ? { kind: 'candidate', receipt, result } : { kind: 'failed', receipt, failure: failure! });
    }
    if (!this.active) this.finish();
    const result: GeneralImageImageVariantsResult = { version: VERSION, taskId: request.taskId, intentEpoch: request.intentEpoch, requestId: request.requestId, batchId: this.batchId, selection: SELECTION, outcomes, reviewHolds: this.#arms.flatMap(arm => arm.output && arm.reviewHeld ? [{ variantId: arm.id, outputId: arm.output.outputId, candidatePixelDigest: arm.output.candidatePixelDigest, ceilingMicros: request.reviewCeilingMicros }] : []), selectorHoldMicros: this.#selectorHeld ? request.selectorCeilingMicros : 0 };
    if (Buffer.byteLength(JSON.stringify(result), 'utf8') > GENERAL_IMAGE_MAX_WIRE_BYTES) throw new Error('Variants response exceeds its bound.');
    return result;
  }
  #receipt(raw: unknown): GeneralImageModelReceipt | null {
    const receipt = parseGeneralImageModelReceipt(raw), policy = this.policy;
    return receipt && receipt.taskId === this.request.taskId && receipt.intentEpoch === this.request.intentEpoch && receipt.policyId === policy.policyId && receipt.route === 'expert-critic' && receipt.model === policy['expert-critic'].model && receipt.reservedMicros <= this.request.selectorCeilingMicros && (receipt.usage !== null || receipt.reservedMicros === this.request.selectorCeilingMicros) && (!receipt.usage || receipt.usage.inputTokens <= policy.maxInputTokens && receipt.usage.outputTokens <= policy.maxOutputTokens && receipt.usage.estimatedCostMicros <= this.request.selectorCeilingMicros) ? receipt : null;
  }
  async select(request: GeneralImageImageVariantsSelectRequest, backend: GeneralImageImageVariantSelectionBackend, acquireModel: (signal: AbortSignal) => Promise<() => void>, verifyCurrent: (signal?: AbortSignal) => Promise<boolean>, callerSignal: AbortSignal, deadlineAt: number): Promise<GeneralImageImageVariantsSelectResult | null> {
    const signal = AbortSignal.any([callerSignal, this.#controller.signal]);
    if (this.request.humanSelection || !this.matches(request.taskId, request.intentEpoch, request.batchId) || !this.active || this.#selected || !this.current()) return null;
    const eligible: { arm: Arm; pixels: GeneralImagePixels; current: () => boolean; scope: Awaited<ReturnType<WorkingInputRegistry['variantEligibility']>> }[] = [];
    for (const arm of this.#arms) {
      if (!arm.output) continue;
      const submitted = request.candidates.find(candidate => candidate.variantId === arm.id);
      const authoritative = await this.registry.variantEligibility(arm.output, null, signal);
      if (!this.current() || !this.active) return null;
      if (authoritative) {
        if (!submitted || countGeneralImageChangedPixels(this.request.source, submitted.pixels) === 0) return null;
        const eligibility = await this.registry.variantEligibility(arm.output, submitted.pixels, signal);
        if (!eligibility || !this.current() || !this.active || !authoritative.current()) return null;
        eligible.push({ arm, pixels: submitted.pixels, current: eligibility.current, scope: eligibility });
      }
    }
    if (request.candidates.some(candidate => !this.#arms.some(arm => arm.id === candidate.variantId && arm.output))) return null;
    const current = () => this.current() && this.active && eligible.every(candidate => candidate.current());
    if (!await verifyCurrent(signal) || !current()) return null;
    for (const arm of this.#arms) if (arm.output && arm.reviewHeld && this.registry.variantReviewRedundant(arm.output)) this.#releaseReview(arm);
    if (this.#arms.some(arm => arm.output && arm.reviewHeld)) return null;
    this.#selected = true;
    const result = (outcome: GeneralImageImageVariantsSelectResult['outcome'], selectedVariantId: string | null, receipt: GeneralImageModelReceipt | null): GeneralImageImageVariantsSelectResult => ({ version: VERSION, taskId: request.taskId, intentEpoch: request.intentEpoch, batchId: this.batchId, outcome, selectedVariantId, receipt });
    if (eligible.length < 2) { this.#releaseSelector(); return result(eligible.length ? 'single-eligible' : 'none-eligible', eligible[0]?.arm.id ?? null, null); }
    if (!this.#selectorHeld) return null;
    for (let index = eligible.length - 1; index > 0; index--) { const other = randomInt(index + 1); [eligible[index], eligible[other]] = [eligible[other]!, eligible[index]!]; }
    const aliases = new Map<string, typeof eligible[number]>();
    const source = await runWorkerRaster(signal, () => createGeneralImagePreview(this.request.source, 'original', 'source'));
    if (!current()) return null;
    const candidates: GeneralImageImageVariantSelectionRequest['candidates'][number][] = [];
    for (const candidate of eligible) {
      const alias = id('choice'); aliases.set(alias, candidate);
      const preview = await runWorkerRaster(signal, () => createGeneralImagePreview(candidate.pixels, alias, 'candidate'));
      if (!current()) return null;
      candidates.push({ alias, preview, coverage: candidate.scope!.coverage, detailAvailability: candidate.scope!.detailAvailability });
    }
    const scope = eligible[0]!.scope!.scope;
    const unsigned: Omit<GeneralImageImageVariantSelectionRequest, 'requestDigest'> = { version: VERSION, taskId: request.taskId, intentEpoch: request.intentEpoch, batchId: this.batchId, selectionId: id('selection'), routingPolicyId: this.policy.policyId, goal: scope.goal, userDirections: scope.userDirections, requirements: scope.requirements.map(({ id, text }) => ({ id, text })), source, candidates, maxModelCostMicros: this.request.selectorCeilingMicros };
    const selection: GeneralImageImageVariantSelectionRequest = Object.freeze({ ...unsigned, requestDigest: digestImageVariantSelectionRequest(unsigned) });
    let release: (() => void) | null = null, dispatched = false;
    try {
      release = await acquireModel(signal);
      if (!this.#selectorHeld || !await verifyCurrent(signal) || !current() || !this.#selectorHeld) return null;
      this.#releaseSelector(); this.budget.calls++; this.budget.modelCost += this.request.selectorCeilingMicros; dispatched = true;
      const answer = readExactDataRecord(await backend.selectImageVariant(selection, signal, deadlineAt), { required: ['batchId', 'selectionId', 'requestDigest', 'choice', 'receipt'] });
      const observed = observedGeneralImageModelCost(answer?.receipt, { taskId: this.request.taskId, intentEpoch: this.request.intentEpoch, routing: { route: 'expert-critic', reason: 'generative-review' } }, this.policy, this.request.selectorCeilingMicros);
      if (observed > this.request.selectorCeilingMicros) { this.budget.modelCost += observed - this.request.selectorCeilingMicros; this.budget.imageBlocked = true; this.finish(); return this.revoked ? null : result('uncertain', null, null); }
      if (!await verifyCurrent(signal) || !current()) return null;
      const receipt = this.#receipt(answer?.receipt);
      if (!answer || !receipt || answer.batchId !== selection.batchId || answer.selectionId !== selection.selectionId || answer.requestDigest !== selection.requestDigest) return result('uncertain', null, null);
      this.budget.modelCost -= this.request.selectorCeilingMicros - receipt.reservedMicros;
      const choice = validateImageVariantSelectionChoice(answer.choice, selection);
      if (!choice) return result('invalid-choice', null, receipt);
      if (choice.selectedAlias === null) return result('declined', null, receipt);
      const chosen = aliases.get(choice.selectedAlias);
      return chosen && current() ? result('selected', chosen.arm.id, receipt) : result('invalid-choice', null, receipt);
    } catch (error) {
      if (!dispatched) return null;
      const rawReceipt = error instanceof GeneralImageModelTurnError ? error.receipt : null;
      const observed = observedGeneralImageModelCost(rawReceipt, { taskId: this.request.taskId, intentEpoch: this.request.intentEpoch, routing: { route: 'expert-critic', reason: 'generative-review' } }, this.policy, this.request.selectorCeilingMicros);
      if (observed > this.request.selectorCeilingMicros) { this.budget.modelCost += observed - this.request.selectorCeilingMicros; this.budget.imageBlocked = true; this.finish(); }
      return this.revoked ? null : result('uncertain', null, null);
    } finally { release?.(); }
  }
}
