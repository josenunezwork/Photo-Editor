/** Research-only stage execution; registry issuance and isolated-runner cleanup remain mandatory. */
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageExperimentOutcome, parseGeneralImageExperimentRequest, parseGeneralImageImageServiceDescriptor, parseGeneralImageServiceRequest, parseGeneralImageServiceResult } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_INTERMEDIATE_ASSET_ID, GENERAL_IMAGE_INTERMEDIATE_SCHEMA, type GeneralImageIntermediateArtifact, type GeneralImageIntermediateConsumption, type GeneralImageIntermediateFinalReceipt, type GeneralImageIntermediateReview, type GeneralImageIntermediateUse } from '@/lib/automation/generalImage/intermediateArtifactTypes';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageImageServiceDescriptor, type GeneralImagePixels } from '@/lib/automation/generalImage/types';
import type { GeneralImageDockerRunner } from './dockerRunner';
import type { GeneralImageProviderBackend } from './provider';
import type { GeneralImageServiceScheduler } from './serviceScheduler';
import { digestIntermediateRequirements, type IntermediateArtifactRegistry, type IntermediateRaster } from './intermediateArtifactRegistry';

/** Task allocation is separate from the transport's durable, exact-request financial journal. */
export interface IntermediateTaskAllocation {
  readonly ceilingMicros: number;
  /** Invocation consumes the allocation even when transport dispatch becomes uncertain. */
  dispatched(): void;
  /** Only an allocation whose provider/runner callback has never been invoked may be released. */
  releaseUnsent(): void;
}
export interface IntermediateTaskAllowances {
  reserve(kind: 'image' | 'use-review' | 'compose', ceilingMicros: number, signal: AbortSignal): Promise<IntermediateTaskAllocation>;
}
export interface IntermediateUseReviewInput {
  readonly purpose: 'intermediate-usability';
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly source: GeneralImagePixels;
  readonly artifact: GeneralImagePixels;
  readonly finalSupport: GeneralImagePixels;
  readonly intendedUse: string;
  readonly requirements: readonly string[];
  readonly use: GeneralImageIntermediateUse;
  readonly useDigest: string;
  readonly reviewerIdentity: string;
  readonly maxCostMicros: number;
}
export interface IntermediateUseReviewResult {
  readonly verdict: 'usable' | 'unusable' | 'uncertain';
  readonly useDigest: string;
  readonly reviewerIdentity: string;
  readonly receiptDigest: string;
  readonly chargedMicros: number;
  readonly costStatus: 'upper-bound' | 'reported';
}
export interface IntermediateArtifactExecutionOptions {
  readonly registry: IntermediateArtifactRegistry;
  readonly backend: Pick<GeneralImageProviderBackend, 'imageEdit'>;
  readonly runner: Pick<GeneralImageDockerRunner, 'experiment' | 'cancel'>;
  readonly scheduler: Pick<GeneralImageServiceScheduler, 'acquireTask' | 'acquireImage' | 'acquireModel' | 'acquireSandbox'>;
  readonly allowances: IntermediateTaskAllowances;
  /** This host port must invoke a fresh independent critic and retain its actual transport receipt. */
  readonly review: (input: IntermediateUseReviewInput, signal: AbortSignal) => Promise<IntermediateUseReviewResult>;
  readonly imageService: GeneralImageImageServiceDescriptor;
  /** Host admission binds both pinned recipients; a model cannot supply or change this value. */
  readonly recipientDigest: string;
  readonly reviewerIdentity: string;
  readonly reviewCeilingMicros: number;
  /** Immutable Docker image digest, without the sha256 prefix, established by the host runner. */
  readonly runtimeDigest: string;
}
export interface IntermediateFinalExecution {
  readonly kind: 'intermediate-final';
  readonly pixels: GeneralImagePixels;
  readonly summary: string;
  readonly measurements: Readonly<Record<string, number>>;
  readonly lineage: GeneralImageIntermediateFinalReceipt;
  readonly requiresIndependentFinalReview: true;
}
export class IntermediateArtifactExecutionError extends Error {
  constructor(readonly reason: 'unavailable' | 'invalid-input' | 'invalid-result' | 'cleanup-uncertain') {
    super(`Private intermediate execution refused: ${reason}.`);
    this.name = 'IntermediateArtifactExecutionError';
  }
}
const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const cost = (value: unknown, ceiling: number): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= ceiling;
function pixels(raster: IntermediateRaster): GeneralImagePixels {
  const encoded = encodeGeneralImagePixels(raster.width, raster.height, raster.rgba);
  if (!encoded) throw new IntermediateArtifactExecutionError('invalid-input');
  return Object.freeze(encoded);
}
function asset(raster: IntermediateRaster, id: string, role: GeneralImageAsset['role']): GeneralImageAsset {
  return Object.freeze({ ...pixels(raster), id, name: id === 'source' ? 'Source' : id, role });
}
function raster(value: GeneralImagePixels): IntermediateRaster {
  const rgba = decodeGeneralImagePixels(value);
  if (!rgba) throw new IntermediateArtifactExecutionError('invalid-result');
  return { width: value.width, height: value.height, rgba };
}
function reviewResult(value: unknown, input: IntermediateUseReviewInput): IntermediateUseReviewResult | null {
  const v = readExactDataRecord(value, { required: ['verdict', 'useDigest', 'reviewerIdentity', 'receiptDigest', 'chargedMicros', 'costStatus'] });
  if (!v || (v.verdict !== 'usable' && v.verdict !== 'unusable' && v.verdict !== 'uncertain') || v.useDigest !== input.useDigest || v.reviewerIdentity !== input.reviewerIdentity || !hash(v.receiptDigest) || !cost(v.chargedMicros, input.maxCostMicros) || (v.costStatus !== 'upper-bound' && v.costStatus !== 'reported')) return null;
  return Object.freeze({ verdict: v.verdict, useDigest: input.useDigest, reviewerIdentity: input.reviewerIdentity, receiptDigest: v.receiptDigest, chargedMicros: v.chargedMicros, costStatus: v.costStatus });
}

/** Each public stage owns a separate task/resource lease; no lease survives a planner or human pause. */
export class IntermediateArtifactExecution {
  private readonly options: IntermediateArtifactExecutionOptions;
  private artifact: GeneralImageIntermediateArtifact | null = null;
  private futureReview: IntermediateTaskAllocation | null = null;
  private modelAllocated = 0;
  private computeStarted = false;
  private releaseFailed = false;
  private readonly pendingStages = new Set<Promise<void>>();
  private retiring = false;
  private retirement: Promise<void> | null = null;

  constructor(options: IntermediateArtifactExecutionOptions) {
    const descriptor = parseGeneralImageImageServiceDescriptor(options.imageService);
    const grant = options.registry.grant;
    if (!descriptor || options.recipientDigest !== grant.recipientDigest || !hash(options.reviewerIdentity) || !hash(options.runtimeDigest)
      || !cost(descriptor.maxCostMicrosPerCall, grant.maxImageCostMicros) || descriptor.maxCostMicrosPerCall <= 0
      || !cost(options.reviewCeilingMicros, grant.maxModelCostMicros) || options.reviewCeilingMicros <= 0) throw new IntermediateArtifactExecutionError('invalid-input');
    this.options = Object.freeze({ ...options, imageService: Object.freeze({ ...descriptor }) });
    options.registry.signal.addEventListener('abort', () => {
      this.artifact = null;
      try { this.releaseFutureReview(); } catch { this.releaseFailed = true; }
    }, { once: true });
  }

  private current(signal: AbortSignal): void {
    if (this.retiring || this.releaseFailed || signal.aborted || !this.options.registry.current()) throw new IntermediateArtifactExecutionError('unavailable');
  }
  private releaseUnsent(allocation: IntermediateTaskAllocation): void {
    try { allocation.releaseUnsent(); } catch (error) { this.releaseFailed = true; throw error; }
  }
  private releaseFutureReview(): void {
    const allocation = this.futureReview;
    this.futureReview = null;
    if (allocation) { this.modelAllocated -= allocation.ceilingMicros; this.releaseUnsent(allocation); }
  }
  private async reserve(kind: 'image' | 'use-review' | 'compose', ceiling: number, signal: AbortSignal): Promise<IntermediateTaskAllocation> {
    const allocation = await this.options.allowances.reserve(kind, ceiling, signal);
    if (allocation.ceilingMicros !== ceiling) { this.releaseUnsent(allocation); throw new IntermediateArtifactExecutionError('invalid-input'); }
    try { this.current(signal); } catch (error) { this.releaseUnsent(allocation); throw error; }
    return allocation;
  }
  private async stage<T>(kind: 'image' | 'model' | 'sandbox', action: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const { registry, scheduler } = this.options;
    const signal = registry.signal;
    this.current(signal);
    let settle!: () => void;
    const settled = new Promise<void>(resolve => { settle = resolve; });
    this.pendingStages.add(settled);
    let releaseTask: (() => void) | null = null;
    let releaseResource: (() => void) | null = null;
    let outcome: { ok: true; value: T } | { ok: false; error: unknown };
    try {
      releaseTask = await scheduler.acquireTask(registry.grant.taskId, signal);
      this.current(signal);
      releaseResource = await (kind === 'image' ? scheduler.acquireImage(signal) : kind === 'model' ? scheduler.acquireModel(signal) : scheduler.acquireSandbox(signal));
      this.current(signal);
      outcome = { ok: true, value: await action(signal) };
    } catch (error) { outcome = { ok: false, error }; }
    try {
      try { releaseResource?.(); } finally { releaseTask?.(); }
    } catch (error) { this.releaseFailed = true; throw error; }
    finally { this.pendingStages.delete(settled); settle(); }
    if (!outcome.ok) throw outcome.error;
    return outcome.value;
  }

  async generate(input: Readonly<{ prompt: string; synthesisMask: IntermediateRaster }>): Promise<Readonly<{ artifact: GeneralImageIntermediateArtifact; chargedMicros: number; costStatus: 'upper-bound' | 'reported' }>> {
    const prompt = input.prompt;
    if (typeof prompt !== 'string' || prompt.trim().length === 0 || prompt.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters) throw new IntermediateArtifactExecutionError('invalid-input');
    return this.stage('image', async signal => {
      const { registry, imageService } = this.options;
      const lease = registry.beginGeneration(input.synthesisMask, imageService.maxCostMicrosPerCall);
      if (!lease) throw new IntermediateArtifactExecutionError('unavailable');
      let imageAllocation: IntermediateTaskAllocation | null = null;
      let invoked = false;
      let decoded: IntermediateRaster | null = null;
      try {
        imageAllocation = await this.reserve('image', imageService.maxCostMicrosPerCall, signal);
        this.current(signal);
        this.futureReview = await this.reserve('use-review', this.options.reviewCeilingMicros, signal);
        this.modelAllocated += this.futureReview.ceilingMicros;
        this.current(signal);
        const request = parseGeneralImageServiceRequest({ version: GENERAL_IMAGE_PROTOCOL, taskId: registry.grant.taskId, intentEpoch: registry.grant.intentEpoch, prompt, source: asset(lease.source, 'source', 'source'), mask: asset(lease.synthesisMask, 'mask', 'mask'), maxCostMicros: imageService.maxCostMicrosPerCall, imageService });
        if (!request) throw new IntermediateArtifactExecutionError('invalid-input');
        this.current(signal);
        invoked = true; imageAllocation.dispatched();
        const raw = await this.options.backend.imageEdit(request, signal);
        this.current(signal);
        const result = parseGeneralImageServiceResult(raw);
        if (!result || result.workingOutput || result.method || !cost(result.chargedMicros, imageService.maxCostMicrosPerCall)) throw new IntermediateArtifactExecutionError('invalid-result');
        decoded = raster(result.pixels);
        const artifact = registry.completeGeneration(lease.token, decoded);
        if (!artifact) throw new IntermediateArtifactExecutionError('invalid-result');
        this.artifact = artifact;
        return Object.freeze({ artifact, chargedMicros: result.chargedMicros, costStatus: result.costStatus });
      } catch (error) {
        registry.fail(lease.token);
        this.releaseFutureReview();
        throw error;
      } finally { decoded?.rgba.fill(0); if (imageAllocation && !invoked) this.releaseUnsent(imageAllocation); }
    });
  }

  async review(artifactId: string, input: Readonly<{ intendedUse: string; requirements: readonly string[]; programDigest: string }>): Promise<Readonly<{ use: GeneralImageIntermediateUse; review: GeneralImageIntermediateReview; consumption: GeneralImageIntermediateConsumption | null; receipt: IntermediateUseReviewResult }>> {
    if (!hash(input.programDigest) || typeof input.intendedUse !== 'string' || !input.intendedUse.trim() || input.intendedUse.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters
      || !Array.isArray(input.requirements) || input.requirements.length < 1 || input.requirements.length > GENERAL_IMAGE_LIMITS.maxRequirements
      || input.requirements.some(text => typeof text !== 'string' || !text.trim() || text.length > GENERAL_IMAGE_LIMITS.maxRequirementCharacters)) throw new IntermediateArtifactExecutionError('invalid-input');
    const requirements = Object.freeze({ intendedUse: input.intendedUse, requirements: Object.freeze([...input.requirements]) });
    const requirementsDigest = digestIntermediateRequirements(requirements);
    if (!requirementsDigest) throw new IntermediateArtifactExecutionError('invalid-input');
    const programDigest = input.programDigest;
    return this.stage('model', async signal => {
      const { registry } = this.options;
      const artifact = this.artifact;
      if (!artifact || artifact.artifactId !== artifactId) throw new IntermediateArtifactExecutionError('unavailable');
      const use: GeneralImageIntermediateUse = Object.freeze({ version: GENERAL_IMAGE_INTERMEDIATE_SCHEMA, artifactId, artifactPixelDigest: artifact.pixelDigest, finalSupportSha256: artifact.finalSupportSha256, requirementsDigest, programDigest });
      const lease = registry.beginReview(use, requirements);
      if (!lease) throw new IntermediateArtifactExecutionError('unavailable');
      let allocation: IntermediateTaskAllocation | null = null;
      let invoked = false;
      try {
        allocation = this.futureReview;
        this.futureReview = null;
        if (!allocation) {
          if (this.modelAllocated + this.options.reviewCeilingMicros > registry.grant.maxModelCostMicros) throw new IntermediateArtifactExecutionError('unavailable');
          allocation = await this.reserve('use-review', this.options.reviewCeilingMicros, signal);
          this.modelAllocated += allocation.ceilingMicros;
        }
        this.current(signal);
        const request: IntermediateUseReviewInput = Object.freeze({ purpose: 'intermediate-usability', taskId: registry.grant.taskId, intentEpoch: registry.grant.intentEpoch, source: pixels(lease.source), artifact: pixels(lease.artifact), finalSupport: pixels(lease.finalSupport), intendedUse: requirements.intendedUse, requirements: requirements.requirements, use, useDigest: lease.useDigest, reviewerIdentity: this.options.reviewerIdentity, maxCostMicros: allocation.ceilingMicros });
        this.current(signal);
        invoked = true; allocation.dispatched();
        const raw = await this.options.review(request, signal);
        this.current(signal);
        const receipt = reviewResult(raw, request);
        if (!receipt) throw new IntermediateArtifactExecutionError('invalid-result');
        const review = registry.completeReview(lease.token, receipt.verdict);
        if (!review) throw new IntermediateArtifactExecutionError('invalid-result');
        const consumption: GeneralImageIntermediateConsumption | null = review.verdict === 'usable' ? Object.freeze({ version: GENERAL_IMAGE_INTERMEDIATE_SCHEMA, artifactId, grantDigest: review.grantDigest, reviewId: review.reviewId, useDigest: review.useDigest }) : null;
        return Object.freeze({ use, review, consumption, receipt });
      } catch (error) { registry.fail(lease.token); throw error; }
      finally { if (allocation && !invoked) { this.modelAllocated -= allocation.ceilingMicros; this.releaseUnsent(allocation); } }
    });
  }

  async compose(consumption: GeneralImageIntermediateConsumption, program: string): Promise<IntermediateFinalExecution> {
    if (typeof program !== 'string' || program.length === 0 || program.length > GENERAL_IMAGE_LIMITS.maxProgramCharacters) throw new IntermediateArtifactExecutionError('invalid-input');
    return this.stage('sandbox', async signal => {
      const { registry, runner } = this.options;
      const lease = registry.beginConsume(consumption, program);
      if (!lease) throw new IntermediateArtifactExecutionError('unavailable');
      let allocation: IntermediateTaskAllocation | null = null;
      let invoked = false;
      let decoded: IntermediateRaster | null = null;
      try {
        allocation = await this.reserve('compose', 0, signal);
        this.current(signal);
        const request = parseGeneralImageExperimentRequest({ version: GENERAL_IMAGE_PROTOCOL, taskId: registry.grant.taskId, intentEpoch: registry.grant.intentEpoch, program, assets: [asset(lease.source, 'source', 'source'), asset(lease.finalSupport, 'mask', 'mask'), asset(lease.artifact, GENERAL_IMAGE_INTERMEDIATE_ASSET_ID, 'reference')] });
        if (!request) throw new IntermediateArtifactExecutionError('invalid-input');
        this.current(signal);
        invoked = true; allocation.dispatched(); this.computeStarted = true;
        let outcome: { ok: true; value: unknown } | { ok: false; error: unknown };
        try { outcome = { ok: true, value: await runner.experiment(request, signal) }; }
        catch (error) { outcome = { ok: false, error }; }
        try { await runner.cancel(registry.grant.taskId); }
        catch { this.releaseFailed = true; registry.retire(); throw new IntermediateArtifactExecutionError('cleanup-uncertain'); }
        finally { this.computeStarted = false; }
        if (!outcome.ok) throw outcome.error;
        this.current(signal);
        const result = parseGeneralImageExperimentOutcome(outcome.value);
        if (!result || result.kind !== 'candidate' || result.workingOutput) throw new IntermediateArtifactExecutionError('invalid-result');
        decoded = raster(result.pixels);
        const lineage = registry.finishConsume(lease.token, decoded, this.options.runtimeDigest);
        if (!lineage) throw new IntermediateArtifactExecutionError('invalid-result');
        return Object.freeze({ kind: 'intermediate-final', pixels: Object.freeze({ ...result.pixels }), summary: result.report.summary, measurements: Object.freeze({ ...result.report.measurements }), lineage, requiresIndependentFinalReview: true });
      } catch (error) { registry.fail(lease.token); throw error; }
      finally { decoded?.rgba.fill(0); if (allocation && !invoked) this.releaseUnsent(allocation); }
    });
  }

  /** Only callers outside a stage await retirement; stage cleanup revokes the registry without draining itself. */
  retire(): Promise<void> {
    if (this.retirement) return this.retirement;
    this.retiring = true;
    let resolve!: () => void;
    let reject!: (reason: unknown) => void;
    this.retirement = new Promise<void>((complete, fail) => { resolve = complete; reject = fail; });
    void this.options.registry.releaseExecutorResourcesAfterDrain(() => this.drainRetirement()).then(resolve, reject);
    return this.retirement;
  }
  private async drainRetirement(): Promise<void> {
    this.options.registry.retire();
    this.artifact = null;
    try { this.releaseFutureReview(); } catch { this.releaseFailed = true; }
    const stages = [...this.pendingStages];
    // Cancel compute while its stage unwinds; waiting for stages first would defer owned-job cleanup.
    const cancellation = this.computeStarted
      ? Promise.resolve().then(() => this.options.runner.cancel(this.options.registry.grant.taskId))
      : Promise.resolve();
    const outcomes = await Promise.allSettled([cancellation, ...stages]);
    if (this.releaseFailed || outcomes.some(outcome => outcome.status === 'rejected')) throw new IntermediateArtifactExecutionError('cleanup-uncertain');
  }
}
