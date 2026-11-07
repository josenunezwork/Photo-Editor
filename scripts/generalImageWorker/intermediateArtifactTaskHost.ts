import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import type { GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import { createCompositeFinalIssuer, discardCompositeFinalAdoption, type CompositeFinalAdoption, type CompositeGenerationEvidence } from './compositeOutputOrigin';
import { IntermediateResourceBudget, type IntermediateResourceReservation, type IntermediateRetainedFinalReservation } from './intermediateResourceBudget';
/** Ordinary task-owned admission, accounting and cancellation; wire records never issue private authority. */
import { createHash, randomBytes } from 'node:crypto';
import { GENERAL_IMAGE_LIMITS, generalImageModelCallCap, type GeneralImageAsset, type GeneralImageImageServiceDescriptor, type GeneralImageModelRequest, type GeneralImageModelReceipt, type GeneralImageModelRoutingPolicy, type GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { decodeGeneralImagePixels, createGeneralImagePreview } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageModelReceipt } from '@/lib/automation/generalImage/modelRouting';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_INTERMEDIATE_SCHEMA, type GeneralImageIntermediateArtifact, type GeneralImageIntermediateConsumption } from '@/lib/automation/generalImage/intermediateArtifactTypes';
import { GENERAL_IMAGE_INTERMEDIATE_TASK_SCHEMA as TASK_SCHEMA, type GeneralImageIntermediateTaskAdmission, type GeneralImageIntermediateTaskSummary, type GeneralImageIntermediateTaskAccounting, type GeneralImageIntermediateGenerateResult, type GeneralImageIntermediateReviewRequest, type GeneralImageIntermediateReviewResult, type GeneralImageIntermediateComposeResult } from '@/lib/automation/generalImage/intermediateTaskTypes';
import { IntermediateArtifactRegistry, issueIntermediateHostAdmission, digestIntermediateProgram, type IntermediateRaster } from './intermediateArtifactRegistry';
import { IntermediateArtifactExecution, IntermediateArtifactExecutionError, type IntermediateTaskAllocation } from './intermediateArtifactExecution';
import { ordinaryIntermediateReviewIdentity, type OrdinaryIntermediateReviewRequest, type OrdinaryIntermediateReviewResult } from './intermediateOrdinaryReviewAdapter';
import { verifyWorkerQualityReview } from './workingInputReview';
import { observedGeneralImageModelCost } from './modelObservedCost';
import { ImageServiceFailure } from './imageServiceFailure';
import type { GeneralImageComputeRunner, GeneralImageWorkerBackend } from './service';
import type { GeneralImageServiceScheduler } from './serviceScheduler';

export interface IntermediateTaskBudget {
  readonly maxCost: number; readonly maxModelCost: number;
  /** Explicit per-task model-call cap; absent means GENERAL_IMAGE_LIMITS.maxModelCalls. */
  readonly maxModelCalls?: number;
  cost: number; imageCalls: number; calls: number; modelCost: number; experiments: number;
  heldModelMicros: number; heldModelCalls: number;
}
export interface IntermediateArtifactTaskHostOptions {
  readonly owner: object; readonly resourceBudget: IntermediateResourceBudget; readonly resourceReservation?: IntermediateResourceReservation;
  readonly taskId: string; readonly intentEpoch: number; readonly expiresAt: number;
  readonly admission: GeneralImageIntermediateTaskAdmission;
  readonly source: GeneralImageAsset; readonly mask: GeneralImageAsset | null;
  readonly policy: GeneralImageModelRoutingPolicy; readonly imageService: GeneralImageImageServiceDescriptor;
  readonly runtimeDigest: string; readonly budget: IntermediateTaskBudget;
  readonly backend: Pick<GeneralImageWorkerBackend, 'imageEdit'>;
  readonly reviewIntermediate: (request: OrdinaryIntermediateReviewRequest, signal: AbortSignal, deadlineAt?: number) => Promise<OrdinaryIntermediateReviewResult>;
  readonly runner: GeneralImageComputeRunner; readonly scheduler: GeneralImageServiceScheduler;
  readonly isCurrent: () => boolean;
  readonly quarantine: (error: unknown) => void;
}
interface Allocation extends IntermediateTaskAllocation { readonly kind: 'image' | 'use-review' | 'compose'; state: 'held' | 'dispatched' | 'released'; amount: number }
const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const unavailable = (): Error => new IntermediateArtifactExecutionError('unavailable');

export class IntermediateArtifactTaskHost {
  readonly #options: IntermediateArtifactTaskHostOptions;
  readonly #controller = new AbortController();
  readonly #registry!: IntermediateArtifactRegistry;
  readonly #resourceReservation: IntermediateResourceReservation;
  readonly #hostStages = new Set<Promise<void>>();
  readonly #originIssuer!: ReturnType<typeof createCompositeFinalIssuer>;
  #generationEvidence: CompositeGenerationEvidence | null = null;
  #independentReview: OrdinaryIntermediateReviewResult | null = null;
  #reviewEvidence: Awaited<ReturnType<IntermediateArtifactExecution['review']>> | null = null;
  readonly #executor: IntermediateArtifactExecution;
  readonly #allocations: Allocation[] = [];
  #finalHold: 'held' | 'dispatched' | 'released' = 'held';
  #retiring: Promise<void> | null = null;
  #artifact: GeneralImageIntermediateArtifact | null = null;
  #consumption: GeneralImageIntermediateConsumption | null = null;
  #useId: string | null = null;
  #program: string | null = null;
  #generated: GeneralImagePixels | null = null;
  #final: GeneralImagePixels | null = null;
  #finalReservation: IntermediateRetainedFinalReservation | null = null;
  #receipt: GeneralImageModelReceipt | null = null;
  #reviewUsed = false;
  #finalPixelDigest: string | null = null;

  constructor(options: IntermediateArtifactTaskHostOptions) {
    this.#options = Object.freeze({ ...options, source: Object.freeze({ ...options.source }), mask: options.mask ? Object.freeze({ ...options.mask }) : null });
    const reservation=options.resourceReservation??options.resourceBudget.tryReserveLifecycle(options.taskId,options.source.width,options.source.height);
    if(!reservation)throw unavailable();
    this.#resourceReservation=reservation;
    try {
    this.#originIssuer=createCompositeFinalIssuer({owner:options.owner,taskId:options.taskId,intentEpoch:options.intentEpoch,expiresAt:options.expiresAt,source:options.source,mask:options.mask,isCurrent:()=>this.#current()});
    const identity = ordinaryIntermediateReviewIdentity(options.policy, options.imageService);
    const sourceBytes = decodeGeneralImagePixels(options.source), maskBytes = options.mask ? decodeGeneralImagePixels(options.mask) : null;
    const count = options.source.width * options.source.height;
    const auxiliary = new Uint8Array(count * 4).fill(255);
    const final = maskBytes ?? new Uint8Array(count * 4).fill(255);
    try {
      if (!identity || !sourceBytes || options.mask && !maskBytes || count * 9 > GENERAL_IMAGE_LIMITS.maxTotalPixels
        || options.mask && (options.mask.width !== options.source.width || options.mask.height !== options.source.height)
        || sha(sourceBytes) !== options.admission.sourceSha256 || sha(auxiliary) !== options.admission.auxiliaryEnvelopeSha256
        || sha(final) !== options.admission.finalSupportSha256 || !options.isCurrent()) throw unavailable();
      const raster = (rgba: Uint8Array): IntermediateRaster => ({ width: options.source.width, height: options.source.height, rgba });
      const admission = issueIntermediateHostAdmission({ grant: {
        version: GENERAL_IMAGE_INTERMEDIATE_SCHEMA, purpose: 'private-image-intermediate', taskId: options.taskId, intentEpoch: options.intentEpoch,
        sourceSha256: options.admission.sourceSha256, width: options.source.width, height: options.source.height,
        auxiliaryEnvelopeSha256: options.admission.auxiliaryEnvelopeSha256, finalSupportSha256: options.admission.finalSupportSha256,
        recipientDigest: identity.recipientDigest, evidenceSharing: true, expiresAt: options.expiresAt,
        maxArtifacts: 1, maxGenerations: 1, maxReviews: 1, maxConsumptions: 1,
        maxImageCostMicros: options.imageService.maxCostMicrosPerCall, maxModelCostMicros: options.policy['expert-critic'].maxCostMicrosPerCall,
      }, resourceReservation:reservation, source: raster(sourceBytes), auxiliaryEnvelope: raster(auxiliary), finalSupport: raster(final), isCurrent: options.isCurrent, signal: this.#controller.signal });
      if (!admission) throw unavailable();
      this.#registry = new IntermediateArtifactRegistry(admission);
    } finally { sourceBytes?.fill(0); auxiliary.fill(0); final.fill(0); }
    const ceiling = options.policy['expert-critic'].maxCostMicrosPerCall, budget = options.budget;
    if (budget.calls + budget.heldModelCalls + 2 > generalImageModelCallCap(budget.maxModelCalls) || budget.modelCost + budget.heldModelMicros + 2 * ceiling > budget.maxModelCost
      || budget.imageCalls >= GENERAL_IMAGE_LIMITS.maxExperiments || budget.cost + options.imageService.maxCostMicrosPerCall > budget.maxCost) { this.#registry.retire(); throw unavailable(); }
    budget.heldModelCalls += 1; budget.heldModelMicros += ceiling;
    try { this.#executor = new IntermediateArtifactExecution({ registry: this.#registry, runner: options.runner, scheduler: options.scheduler,
      imageService: options.imageService, recipientDigest: identity!.recipientDigest, reviewerIdentity: identity!.reviewerIdentity,
      reviewCeilingMicros: ceiling, runtimeDigest: options.runtimeDigest,
      allowances: { reserve: async (kind, amount, signal) => { if (signal.aborted || !this.#current()) throw unavailable(); return this.#reserve(kind, amount); } },
      backend: { imageEdit: async (request, signal) => {
        try {
          const dispatchId=`dispatch_${randomBytes(16).toString('hex')}`,hostRequestSha256=sha(new TextEncoder().encode(JSON.stringify(request)));
          const serviceContextDigest=await digestGeneralImageImageServiceContext(options.imageService);
          if(signal.aborted||!this.#current())throw unavailable();
          const result = await options.backend.imageEdit(request, signal);
          if(signal.aborted||!this.#current())throw unavailable();
          const raw=decodeGeneralImagePixels(result.pixels);
          if(!raw)throw unavailable();
          try { this.#generationEvidence=Object.freeze({dispatchId,hostRequestSha256,resultPixelDigest:sha(raw),serviceContextDigest,chargedMicros:result.chargedMicros,costStatus:result.costStatus}); } finally { raw.fill(0); }
          this.#generated = result.pixels;
          return result;
        } catch (error) {
          if (error instanceof ImageServiceFailure && error.dispatch === 'notSent') this.#refundImage();
          throw error;
        }
      } },
      review: async (input, signal) => {
        const artifact = this.#registry.artifact;
        if (!artifact) throw unavailable();
        try {
          const result = await options.reviewIntermediate({ input, grant: this.#registry.grant, artifact, routingPolicy: options.policy,
            imageService: options.imageService, isCurrent: () => this.#current() }, signal, options.expiresAt);
          this.#receipt = this.#settleReview(result.receipt);
          if(signal.aborted||!this.#current())throw unavailable();
          this.#independentReview=result;
          return result.result;
        } catch (error) {
          if (error instanceof GeneralImageModelTurnError && error.receipt) this.#settleReview(error.receipt);
          throw error;
        }
      },
    }); } catch (error) { this.#registry.retire(); this.#releaseFinal(); throw error; }
    } catch(error) {
      this.#registry?.retire();
      void options.resourceBudget.retireAfterDrain(reservation,async()=>{}).catch(failure=>options.quarantine(failure));
      throw error;
    }
  }

  #current(): boolean { return !this.#controller.signal.aborted && Date.now() < this.#options.expiresAt && this.#options.isCurrent(); }
  #reserve(kind: Allocation['kind'], amount: number): Allocation {
    const b = this.#options.budget;
    if (this.#allocations.some(item => item.kind === kind)) throw unavailable();
    if (kind === 'image') {
      if (b.imageCalls >= GENERAL_IMAGE_LIMITS.maxExperiments || b.cost + amount > b.maxCost) throw unavailable();
      b.imageCalls++; b.cost += amount;
    } else if (kind === 'use-review') {
      if (b.calls + b.heldModelCalls >= generalImageModelCallCap(b.maxModelCalls) || b.modelCost + b.heldModelMicros + amount > b.maxModelCost) throw unavailable();
      b.heldModelCalls++; b.heldModelMicros += amount;
    } else { if (amount !== 0 || b.experiments >= GENERAL_IMAGE_LIMITS.maxExperiments) throw unavailable(); b.experiments++; }
    const allocation: Allocation = { kind, amount, ceilingMicros: amount, state: 'held',
      dispatched: () => {
        if (allocation.state !== 'held' || !this.#current()) throw unavailable();
        allocation.state = 'dispatched';
        if (kind === 'use-review') { b.heldModelCalls--; b.heldModelMicros -= amount; b.calls++; b.modelCost += amount; }
      },
      releaseUnsent: () => {
        if (allocation.state !== 'held') return;
        allocation.state = 'released';
        if (kind === 'image') { b.imageCalls--; b.cost -= amount; }
        else if (kind === 'use-review') { b.heldModelCalls--; b.heldModelMicros -= amount; }
        else b.experiments--;
      },
    };
    this.#allocations.push(allocation); return allocation;
  }
  #refundImage(): void {
    const allocation = this.#allocations.find(item => item.kind === 'image');
    if (!allocation || allocation.state !== 'dispatched') return;
    allocation.state = 'released'; this.#options.budget.imageCalls--; this.#options.budget.cost -= allocation.amount;
  }
  #settleReview(raw: GeneralImageModelReceipt): GeneralImageModelReceipt {
    const o = this.#options, receipt = parseGeneralImageModelReceipt(raw), ceiling = o.policy['expert-critic'].maxCostMicrosPerCall;
    const allocation = this.#allocations.find(item => item.kind === 'use-review');
    if (!allocation || allocation.state !== 'dispatched' || this.#receipt || !receipt || receipt.taskId !== o.taskId || receipt.intentEpoch !== o.intentEpoch
      || receipt.policyId !== o.policy.policyId || receipt.route !== 'expert-critic' || receipt.model !== o.policy['expert-critic'].model
      || receipt.reservedMicros > ceiling || receipt.usage === null && receipt.reservedMicros !== ceiling
      || receipt.usage && (receipt.usage.inputTokens > o.policy.maxInputTokens || receipt.usage.outputTokens > o.policy.maxOutputTokens)) throw unavailable();
    const observed = observedGeneralImageModelCost(raw, { taskId: o.taskId, intentEpoch: o.intentEpoch, routing: { route: 'expert-critic', reason: 'generative-review' } }, o.policy, ceiling);
    if (observed > ceiling) { o.budget.modelCost += observed - ceiling; allocation.amount = observed; this.#options.quarantine(unavailable()); throw unavailable(); }
    o.budget.modelCost -= ceiling - receipt.reservedMicros; allocation.amount = receipt.reservedMicros;
    this.#receipt = receipt;
    return receipt;
  }
  accounting(): GeneralImageIntermediateTaskAccounting {
    const image = this.#allocations.find(item => item.kind === 'image'), model = this.#allocations.find(item => item.kind === 'use-review'), compose = this.#allocations.find(item => item.kind === 'compose');
    return { imageReservedMicros: image && image.state !== 'released' ? image.amount : 0,
      modelReservedMicros: model?.state === 'dispatched' ? model.amount : 0,
      imageCalls: image && image.state !== 'released' ? 1 : 0, modelCalls: model?.state === 'dispatched' ? 1 : 0,
      experiments: compose && compose.state !== 'released' ? 1 : 0,
      heldModelMicros: (model?.state === 'held' ? model.amount : 0) + (this.#finalHold === 'held' ? this.#options.policy['expert-critic'].maxCostMicrosPerCall : 0),
      heldModelCalls: (Number(model?.state === 'held') + Number(this.#finalHold === 'held')) as 0 | 1 | 2 };
  }
  summary(): GeneralImageIntermediateTaskSummary {
    const stage = this.#retiring ? 'retired' : this.#registry.stage ?? 'available';
    return { version: TASK_SCHEMA, taskId: this.#options.taskId, intentEpoch: this.#options.intentEpoch, stage,
      artifactId: this.#artifact?.artifactId ?? null, useId: stage === 'usable' || stage === 'consuming' || stage === 'consumed' ? this.#useId : null,
      width: this.#options.source.width, height: this.#options.source.height,
      remainingGenerations: stage === 'available' ? 1 : 0, remainingReviews: (stage === 'available' || stage === 'ready') && !this.#reviewUsed ? 1 : 0,
      remainingConsumptions: stage === 'available' || stage === 'ready' || stage === 'reviewing' || stage === 'usable' ? 1 : 0, detail: `Private intermediate ${stage}.` };
  }
  #resultBinding() { return { version: TASK_SCHEMA, taskId: this.#options.taskId, intentEpoch: this.#options.intentEpoch, state: this.summary(), accounting: this.accounting() }; }
  async #run<T>(kind:'image'|'review'|'compose', signal: AbortSignal, action: () => Promise<T>): Promise<T> {
    const abort = (): void => { void this.retire().catch(error => this.#options.quarantine(error)); };
    signal.addEventListener('abort', abort, { once: true });
    try {
      if (signal.aborted || !this.#current()) { abort(); throw unavailable(); }
      let settle!:()=>void;
      const pending=new Promise<void>(resolve=>{settle=resolve;});this.#hostStages.add(pending);
      let scratch:Awaited<ReturnType<IntermediateResourceBudget['acquireStage']>>|null=null;
      let result!:T,completed=false;
      try {
        const rasterBytes=this.#options.source.width*this.#options.source.height*4;
        // Logical copy allowances keep bounded image responses separate from source-scaled local stages.
        const encodedBytes=kind==='image'?128*1024*1024:kind==='review'?16*1024*1024+12*rasterBytes:32*1024*1024+24*rasterBytes;
        scratch=await this.#options.resourceBudget.acquireStage(this.#resourceReservation,{rasterBytes:16*rasterBytes,encodedBytes},this.#controller.signal);
        if(signal.aborted||!this.#current())throw unavailable();
        result=await action();
        if(signal.aborted||!this.#current())throw unavailable();
        completed=true;
      } finally {
        try { if(scratch){if(!completed)await this.#executor.retire();scratch.releaseAfterClear();} }
        finally { this.#hostStages.delete(pending);settle(); }
      }
      if(this.#registry.stage==='consumed'||this.#registry.stage==='rejected')await this.#registry.releaseResourcesAfterDrain(()=>this.#executor.retire());
      return result;
    } catch (error) { await this.retire(); throw error; }
    finally { signal.removeEventListener('abort', abort); }
  }
  generate(prompt: string, synthesis: Uint8Array, signal: AbortSignal): Promise<GeneralImageIntermediateGenerateResult> {
    return this.#run('image',signal, async (): Promise<GeneralImageIntermediateGenerateResult> => {
      const rgba = new Uint8Array(synthesis.length * 4); for (let i = 0; i < synthesis.length; i++) rgba[i * 4 + 3] = synthesis[i]!;
      try {
        const generated = await this.#executor.generate({ prompt, synthesisMask: { width: this.#options.source.width, height: this.#options.source.height, rgba } });
        this.#artifact = generated.artifact;
        if (!this.#generated) throw unavailable();
        const preview = await createGeneralImagePreview(this.#generated, generated.artifact.artifactId, 'reference');
        this.#generated = null;
        return { ...this.#resultBinding(), ...generated, preview: { assetId: preview.assetId, role: 'reference', width: preview.width, height: preview.height, dataUrl: preview.dataUrl } };
      } finally { rgba.fill(0); synthesis.fill(0); this.#generated = null; }
    });
  }
  review(request: GeneralImageIntermediateReviewRequest, signal: AbortSignal): Promise<GeneralImageIntermediateReviewResult> {
    return this.#run('review',signal, async () => {
      if (this.#reviewUsed || request.artifactId !== this.#artifact?.artifactId) throw unavailable();
      this.#reviewUsed = true; this.#program = request.program;
      const reviewed = await this.#executor.review(request.artifactId, { intendedUse: request.intendedUse, requirements: request.requirements, programDigest: digestIntermediateProgram(request.program) });
      this.#reviewEvidence=reviewed;
      this.#consumption = reviewed.consumption;
      this.#useId = reviewed.consumption ? `use_${randomBytes(16).toString('hex')}` : null;
      if (!this.#receipt) throw unavailable();
      if (!reviewed.consumption) { this.#releaseFinal(); this.#program = null; }
      return { ...this.#resultBinding(), artifactId: request.artifactId, useId: this.#useId, verdict: reviewed.review.verdict,
        summary: `Private intermediate use review: ${reviewed.review.verdict}.`, receipt: this.#receipt };
    });
  }
  compose(artifactId: string, useId: string, signal: AbortSignal, adopt?: (token: CompositeFinalAdoption, signal: AbortSignal, reservation: IntermediateRetainedFinalReservation) => Promise<GeneralImageWorkingOutputProof | null>): Promise<GeneralImageIntermediateComposeResult> {
    return this.#run('compose',signal, async () => {
      if (artifactId !== this.#artifact?.artifactId || useId !== this.#useId || !this.#consumption || !this.#program) throw unavailable();
      const consumption = this.#consumption, program = this.#program; this.#consumption = null; this.#program = null;
      const final = await this.#executor.compose(consumption, program);
      if(signal.aborted||!this.#current())throw unavailable();
      const retained=this.#options.resourceBudget.tryReserveRetainedFinal(this.#options.taskId,2*final.pixels.rgbaBase64.length);
      if(!retained)throw unavailable();
      let owners=1;
      const owner=():IntermediateRetainedFinalReservation=>{let released=false;return Object.freeze({releaseAfterClear:()=>{if(!released){released=true;if(--owners===0)retained.releaseAfterClear();}}});};
      this.#finalReservation=owner();
      this.#final = final.pixels; this.#finalPixelDigest = final.lineage.finalPixelDigest;
      let workingOutput:GeneralImageWorkingOutputProof|null=null;
      try { if(adopt&&this.#artifact&&this.#generationEvidence&&this.#reviewEvidence&&this.#independentReview){
        const token=this.#originIssuer.issue(final,{artifact:this.#artifact,generation:this.#generationEvidence,review:this.#reviewEvidence.review,useReceipt:this.#reviewEvidence.receipt,independentReview:this.#independentReview});
        if(token){owners++;const adoptionOwner=owner();try{workingOutput=await adopt(token,signal,adoptionOwner);}finally{discardCompositeFinalAdoption(token);if(!workingOutput)adoptionOwner.releaseAfterClear();}}
      } } catch(error) { if(signal.aborted||!this.#current())throw error; }
      this.#generationEvidence=null;this.#reviewEvidence=null;this.#independentReview=null;
      return { ...this.#resultBinding(), ...final,...(workingOutput?{workingOutput}:{}) };
    });
  }
  originalAssets(): Readonly<{source:GeneralImageAsset;mask:GeneralImageAsset|null}> { return {source:this.#options.source,mask:this.#options.mask}; }
  get awaitingFinalReview(): boolean { return this.#finalHold === 'held' && this.#final !== null; }
  async verifyFinalReview(request: GeneralImageModelRequest, current: () => boolean): Promise<boolean> {
    return this.#finalHold === 'held' && this.#final !== null && request.role === 'critic' && request.routing.route === 'expert-critic'
      && request.routing.reason === 'generative-review' && request.qualityEvidence?.candidateSha256 === this.#finalPixelDigest
      && request.taskId === this.#options.taskId && request.intentEpoch === this.#options.intentEpoch
      && !!await verifyWorkerQualityReview(request, this.#options.source, this.#final, () => this.#current() && current());
  }
  consumeFinalHold(): boolean {
    if (this.#finalHold !== 'held' || !this.#current() || !this.#final) return false;
    const b = this.#options.budget, ceiling = this.#options.policy['expert-critic'].maxCostMicrosPerCall;
    this.#finalHold = 'dispatched'; b.heldModelCalls--; b.heldModelMicros -= ceiling; b.calls++; b.modelCost += ceiling;
    this.#final = null;this.#finalReservation?.releaseAfterClear();this.#finalReservation=null; return true;
  }
  #releaseFinal(): void {
    if (this.#finalHold !== 'held') return;
    this.#finalHold = 'released'; this.#options.budget.heldModelCalls--; this.#options.budget.heldModelMicros -= this.#options.policy['expert-critic'].maxCostMicrosPerCall;
  }
  retire(): Promise<void> {
    if (!this.#retiring) {
      this.#controller.abort(); for (const allocation of this.#allocations) allocation.releaseUnsent(); this.#releaseFinal(); this.#program = null; this.#consumption = null; this.#generated = null; this.#final = null;this.#finalReservation?.releaseAfterClear();this.#finalReservation=null;this.#generationEvidence=null;this.#reviewEvidence=null;this.#independentReview=null;
      this.#retiring = this.#registry.releaseResourcesAfterDrain(async()=>{await this.#executor.retire();await Promise.all([...this.#hostStages]);}).catch(error => { this.#options.quarantine(error); throw error; });
    }
    return this.#retiring;
  }
}
