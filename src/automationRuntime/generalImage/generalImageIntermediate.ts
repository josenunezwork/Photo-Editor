import type { GENERAL_IMAGE_COMPOSITE_OUTPUT_SCHEMA } from '@/lib/automation/generalImage/compositeOutputTypes';
/** Private stage state never enters the candidate list; final pixels still require ordinary generative review. */
import { createGeneralImageIntermediateTaskAdmission, parseGeneralImageIntermediateGenerateResult, parseGeneralImageIntermediateReviewResult, parseGeneralImageIntermediateComposeResult } from '@/lib/automation/generalImage/intermediateTaskProtocol';
import { GENERAL_IMAGE_INTERMEDIATE_TASK_SCHEMA as VERSION, type GeneralImageIntermediateTaskAdmission, type GeneralImageIntermediateTaskAccounting, type GeneralImageIntermediateTaskSummary, type GeneralImageIntermediateTaskProposal, type GeneralImageIntermediateTaskWorkerPort } from '@/lib/automation/generalImage/intermediateTaskTypes';
import type { GeneralImageAsset, GeneralImageModelRequest, GeneralImageModelRoutingPolicy, GeneralImagePreview } from '@/lib/automation/generalImage/types';
import { decodeGeneralImagePixels, measureGeneralImageCandidate } from '@/lib/automation/generalImage/pixels';
import { sha256Bytes } from '@/lib/automation/core/digest';

export const GENERAL_IMAGE_INTERMEDIATE_COPY = Object.freeze({
  unavailable: 'Private intermediate work is unavailable for this task.',
  invalid: 'The private intermediate response did not match this task.',
  available: 'Private auxiliary work is available within the initial source grant.',
  generating: 'Generating a private intermediate image.',
  reviewing: 'Checking the intermediate for its exact intended use.',
  composing: 'Composing the independently reviewed intermediate.',
  failed: 'Private intermediate work stopped. Uncertain reservations remain held.',
  retired: 'Private intermediate work is retired for this task.',
  final: 'The composed result requires independent final review.',
});
const emptyAccounting = (): GeneralImageIntermediateTaskAccounting => Object.freeze({ imageReservedMicros: 0, modelReservedMicros: 0, imageCalls: 0, modelCalls: 0, experiments: 0, heldModelMicros: 0, heldModelCalls: 0 });
const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
function refused(): never { throw new Error(GENERAL_IMAGE_INTERMEDIATE_COPY.invalid); }

/** The worker's three typed stage methods and one currentness predicate are the only execution ports. */
export class GeneralImageIntermediate {
  private summary: GeneralImageIntermediateTaskSummary | undefined;
  private costs = emptyAccounting();
  private image: GeneralImagePreview | null = null;
  private source: GeneralImageAsset | null = null;
  private mask: GeneralImageAsset | null = null;
  private admission: GeneralImageIntermediateTaskAdmission | null = null;
  private finalDigest: string | null = null;
  private claimed: readonly string[] = [];
  private artifactDigest: string | null = null;
  private grantDigest: string | null = null;
  private programDigest: string | null = null;
  private generation = 0;

  snapshot() { return { state: this.summary, accounting: this.costs, preview: this.image, requirementIds: this.claimed }; }
  reset(): void { this.generation++; this.summary = undefined; this.costs = emptyAccounting(); this.image = null; this.source = null; this.mask = null; this.admission = null; this.finalDigest = null; this.claimed = []; this.artifactDigest = null; this.grantDigest = null; this.programDigest = null; }
  async initialize(taskId: string, intentEpoch: number, source: GeneralImageAsset, mask: GeneralImageAsset | null, admission: GeneralImageIntermediateTaskAdmission): Promise<boolean> {
    const generation = ++this.generation;
    const actual = await createGeneralImageIntermediateTaskAdmission(source, mask);
    if (generation !== this.generation || !actual || !same(actual, admission)) return false;
    this.source = source; this.mask = mask; this.admission = actual;
    this.summary = Object.freeze({ version: VERSION, taskId, intentEpoch, stage: 'available', artifactId: null, useId: null, width: source.width, height: source.height, remainingGenerations: 1, remainingReviews: 1, remainingConsumptions: 1, detail: GENERAL_IMAGE_INTERMEDIATE_COPY.available });
    return true;
  }
  retire(intentEpoch?: number, releaseUninvoked = false): void {
    this.generation++; this.image = null; this.finalDigest = null;
    if (this.summary) this.summary = Object.freeze({ ...this.summary, ...(intentEpoch === undefined ? {} : { intentEpoch }), stage: 'retired', remainingGenerations: 0, remainingReviews: 0, remainingConsumptions: 0, detail: GENERAL_IMAGE_INTERMEDIATE_COPY.retired });
    if (releaseUninvoked) this.costs = Object.freeze({ ...this.costs, heldModelMicros: 0, heldModelCalls: 0 });
  }
  reserve(proposal: GeneralImageIntermediateTaskProposal, imageCeiling: number, reviewCeiling: number): void {
    const state = this.summary;
    if (!state || !this.source || !this.admission) refused();
    if (proposal.kind === 'intermediate-generate') {
      if (state.stage !== 'available' || proposal.sourceAssetId !== this.source.id || imageCeiling <= 0 || reviewCeiling <= 0) refused();
      this.claimed = Object.freeze([...proposal.requirementIds]);
      this.costs = Object.freeze({ ...this.costs, imageCalls: 1, imageReservedMicros: imageCeiling, heldModelCalls: 2, heldModelMicros: reviewCeiling * 2 });
      this.summary = Object.freeze({ ...state, stage: 'generating', remainingGenerations: 0, detail: GENERAL_IMAGE_INTERMEDIATE_COPY.generating });
    } else if (proposal.kind === 'intermediate-review') {
      if (state.stage !== 'ready' || proposal.artifactId !== state.artifactId || this.costs.heldModelCalls !== 2 || this.costs.heldModelMicros !== reviewCeiling * 2) refused();
      this.costs = Object.freeze({ ...this.costs, modelCalls: 1, modelReservedMicros: reviewCeiling, heldModelCalls: 1, heldModelMicros: reviewCeiling });
      this.summary = Object.freeze({ ...state, stage: 'reviewing', remainingReviews: 0, detail: GENERAL_IMAGE_INTERMEDIATE_COPY.reviewing });
    } else {
      if (state.stage !== 'usable' || proposal.artifactId !== state.artifactId || proposal.useId !== state.useId || this.costs.heldModelCalls !== 1) refused();
      this.costs = Object.freeze({ ...this.costs, experiments: 1 });
      this.summary = Object.freeze({ ...state, stage: 'consuming', remainingConsumptions: 0, detail: GENERAL_IMAGE_INTERMEDIATE_COPY.composing });
    }
  }
  async dispatch(proposal: GeneralImageIntermediateTaskProposal, worker: Partial<GeneralImageIntermediateTaskWorkerPort>, policy: GeneralImageModelRoutingPolicy, signal: AbortSignal, isCurrent: () => boolean, compositeOutputVersion?: typeof GENERAL_IMAGE_COMPOSITE_OUTPUT_SCHEMA) {
    const state = this.summary, source = this.source, admission = this.admission, generation = this.generation;
    const current = () => generation === this.generation && !signal.aborted && isCurrent();
    if (!state || !source || !admission || !current()) refused();
    const binding = { version: VERSION, taskId: state.taskId, intentEpoch: state.intentEpoch };
    try {
      if (proposal.kind === 'intermediate-generate') {
        if (!worker.generateIntermediate || state.stage !== 'generating') refused();
        const result = parseGeneralImageIntermediateGenerateResult(await worker.generateIntermediate({ ...binding, source, mask: this.mask, synthesisRegionId: proposal.synthesisRegionId, prompt: proposal.prompt }, signal));
        if (!current()) refused();
        if (!result || result.artifact.sourceSha256 !== admission.sourceSha256 || result.artifact.finalSupportSha256 !== admission.finalSupportSha256 || result.accounting.heldModelCalls !== 2) refused();
        this.accept(result, state); this.image = result.preview; this.artifactDigest = result.artifact.pixelDigest; this.grantDigest = result.artifact.grantDigest;
        return { kind: 'generated' as const, result };
      }
      if (proposal.kind === 'intermediate-review') {
        if (!worker.reviewIntermediate || state.stage !== 'reviewing') refused();
        const programDigest = await sha256Bytes(new TextEncoder().encode(proposal.program));
        if (!current()) refused();
        const result = parseGeneralImageIntermediateReviewResult(await worker.reviewIntermediate({ ...binding, artifactId: proposal.artifactId, intendedUse: proposal.intendedUse, requirements: proposal.requirements, program: proposal.program }, signal));
        if (!current()) refused();
        if (!result || result.artifactId !== state.artifactId || result.accounting.heldModelCalls !== (result.verdict === 'usable' ? 1 : 0)) refused();
        const receipt = result.receipt, ceiling = policy['expert-critic'].maxCostMicrosPerCall;
        if (receipt.policyId !== policy.policyId || receipt.model !== policy['expert-critic'].model || receipt.reservedMicros !== result.accounting.modelReservedMicros || receipt.reservedMicros > ceiling || receipt.usage === null && receipt.reservedMicros !== ceiling || receipt.usage !== null && (receipt.usage.inputTokens > policy.maxInputTokens || receipt.usage.outputTokens > policy.maxOutputTokens)) refused();
        this.accept(result, state); this.programDigest = programDigest;
        return { kind: 'reviewed' as const, result };
      }
      if (!worker.composeIntermediate || state.stage !== 'consuming') refused();
      const result = parseGeneralImageIntermediateComposeResult(await worker.composeIntermediate({ ...binding, artifactId: proposal.artifactId, useId: proposal.useId, ...(compositeOutputVersion ? { compositeOutputVersion } : {}) }, signal));
      if (!current()) refused();
      if (!result || result.state.useId !== state.useId || result.lineage.grantDigest !== this.grantDigest || result.lineage.artifactId !== state.artifactId || result.lineage.artifactPixelDigest !== this.artifactDigest || result.lineage.programDigest !== this.programDigest || result.lineage.finalSupportSha256 !== admission.finalSupportSha256 || result.accounting.heldModelCalls !== 1 || result.pixels.width !== source.width || result.pixels.height !== source.height) refused();
      const before = decodeGeneralImagePixels(source), after = decodeGeneralImagePixels(result.pixels);
      if (!before || !after) { before?.fill(0); after?.fill(0); refused(); }
      let pixelDigest: string;
      try {
        if (before.length !== after.length || before.some((value, index) => index % 4 === 3 && value !== after[index])) refused();
        const measured = measureGeneralImageCandidate(source, result.pixels, this.mask);
        if (!measured || measured.maxOutsideMaskDelta !== null && measured.maxOutsideMaskDelta !== 0) refused();
        pixelDigest = await sha256Bytes(after);
      } finally { before.fill(0); after.fill(0); }
      if (!current() || pixelDigest !== result.lineage.finalPixelDigest) refused();
      this.accept(result, state); this.finalDigest = pixelDigest; this.image = null;
      return { kind: 'composed' as const, result };
    } catch (error) {
      if (current() && this.summary) { this.image = null; this.summary = Object.freeze({ ...this.summary, stage: 'failed', remainingGenerations: 0, remainingReviews: 0, remainingConsumptions: 0, detail: GENERAL_IMAGE_INTERMEDIATE_COPY.failed }); }
      throw error;
    }
  }
  consumeFinalHold(request: GeneralImageModelRequest, expectedCeiling: number): number {
    if (!this.summary || this.costs.heldModelMicros !== expectedCeiling || this.costs.heldModelCalls !== 1 || this.summary.stage !== 'consumed' || request.taskId !== this.summary.taskId || request.intentEpoch !== this.summary.intentEpoch || request.role !== 'critic' || request.routing.route !== 'expert-critic' || request.routing.reason !== 'generative-review' || !request.shareEvidence || request.qualityEvidence?.candidateSha256 !== this.finalDigest || request.qualityEvidence?.sourceSha256 !== this.admission?.sourceSha256) return 0;
    const ceiling = this.costs.heldModelMicros;
    this.costs = Object.freeze({ ...this.costs, heldModelCalls: 0, heldModelMicros: 0 }); return ceiling;
  }
  private accept(result: { taskId: string; intentEpoch: number; state: GeneralImageIntermediateTaskSummary; accounting: GeneralImageIntermediateTaskAccounting }, previous: GeneralImageIntermediateTaskSummary): void {
    const accounting = result.accounting;
    if (result.taskId !== previous.taskId || result.intentEpoch !== previous.intentEpoch || result.state.width !== previous.width || result.state.height !== previous.height || accounting.imageCalls !== this.costs.imageCalls || accounting.modelCalls !== this.costs.modelCalls || accounting.experiments !== this.costs.experiments || accounting.imageReservedMicros > this.costs.imageReservedMicros || accounting.modelReservedMicros > this.costs.modelReservedMicros || accounting.heldModelCalls > this.costs.heldModelCalls || accounting.heldModelMicros > this.costs.heldModelMicros) refused();
    this.summary = result.state; this.costs = accounting;
  }
}
