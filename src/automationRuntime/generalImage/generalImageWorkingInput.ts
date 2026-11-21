import { GENERAL_IMAGE_CURRENT_REGION_INPUT_PURPOSE, type GeneralImageCurrentRegionInput } from '@/lib/automation/generalImage/currentRegionInputTypes';
import type { GeneralImageContinuationParent } from './generalImageContinuationReview';
import { GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA, GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID, type GeneralImageLocalRepairInputPlanningContext } from '@/lib/automation/generalImage/localRepairInputTypes';
import { type GeneralImageLocalRepairSelection, activateGeneralImageRepairSelection, generalImageRepairBase, generalImageRepairReviewFor, type GeneralImageRepairSelection } from './generalImageRepairInput';
import { fitsGeneralImageRepairInput } from './generalImageRepairFootprint';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, GENERAL_IMAGE_REPAIR_ASSET_ID, type GeneralImageRepairFinding, type GeneralImageRepairReviewReceipt, type GeneralImageRepairInputPlanningContext } from '@/lib/automation/generalImage/repairInputTypes';
import { GENERAL_IMAGE_FINDING_SCOPE_LIMITS } from '@/lib/automation/generalImage/findingScopedFootprint';
import { generalImageWorkingContextKey as contextKey, generalImageWorkingPixelDigest as pixelDigest, generalImageWorkingScope as scopeFor, sameGeneralImageWorkingIds as sameIds, type GeneralImageWorkingContext } from './generalImageWorkingScope';
import { preservesGeneralImageWorkingInput } from './generalImageWorkingScope';
export { preservesGeneralImageWorkingInput } from './generalImageWorkingScope';
export type { GeneralImageWorkingContext } from './generalImageWorkingScope';
import type { GeneralImageNativeAdjustmentBaseRequest } from '@/lib/automation/generalImage/nativeAdjustmentStepTypes';
import { readGeneralImageRetainedNativeFootprint, type GeneralImageRetainedNativeFootprint } from './generalImageNativeAdjustmentFootprint';
import { digestGeneralImageWorkingScope, parseGeneralImageWorkingAcceptedReview, parseGeneralImageWorkingActivation, parseGeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputProtocol';
import { parseGeneralImageRepairReviewReceipt } from '@/lib/automation/generalImage/repairInputProtocol';
import type { GeneralImageWorkingOutputProof, GeneralImageWorkingAcceptedReview, GeneralImageWorkingServiceInput } from '@/lib/automation/generalImage/workingInputTypes';
import type { GeneralImageRegionResource } from '@/lib/automation/generalImage/regionTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCandidate, type GeneralImageLocalRepairScope, type GeneralImageModelRequest, type GeneralImageModelTurnResult, type GeneralImagePixels, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';

interface RecordEntry { readonly pixels: GeneralImagePixels; readonly output: GeneralImageWorkingOutputProof; readonly context: string; readonly source: GeneralImageAsset; readonly mask: GeneralImageAsset | null; fenced: boolean; readonly imageDerived: boolean; accepted: GeneralImageWorkingAcceptedReview | null; repair: GeneralImageRepairReviewReceipt | null; readonly footprint?: GeneralImageRetainedNativeFootprint; readonly repairBase?: GeneralImageRetainedNativeFootprint; localParent?: GeneralImageContinuationParent }
export interface GeneralImageCurrentRegionSelection { readonly input: GeneralImageCurrentRegionInput; readonly source: GeneralImageAsset; readonly imageDerived: boolean; readonly isCurrent: () => boolean }
export interface GeneralImageDiagnosticSelection {
  readonly selection: Readonly<{ outputId: string; scopeDigest: string; observationRevision: number; pixels: GeneralImagePixels }>;
  readonly output: GeneralImageWorkingOutputProof;
  readonly isCurrent: () => boolean;
}
export interface GeneralImageNativeBaseSelection {
  readonly request: GeneralImageNativeAdjustmentBaseRequest;
  readonly pixels: GeneralImagePixels; readonly footprint: GeneralImageAsset | null;
  readonly candidatePixelDigest: string; readonly candidatePngDigest: string;
  readonly isCurrent: () => boolean;
}
const REPAIR_FINDING_RANK: Readonly<Record<string, number>> = { critical: 3, major: 2, minor: 1 };

function repairFindingsFor(candidate: GeneralImageCandidate): readonly GeneralImageRepairFinding[] | undefined {
  const raw = candidate.qualityEvidence?.findings;
  if (!raw || raw.length === 0) return undefined;
  const width = candidate.pixels.width;
  const height = candidate.pixels.height;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) return undefined;
  const round4 = (value: number) => Math.round(Math.max(0, Math.min(1, value)) * 10_000) / 10_000;
  const out = raw
    .map((finding, index) => ({ finding, index }))
    .filter(({ finding }) => finding.disposition !== 'nonissue' && finding.severity !== 'none' && finding.bbox.width > 0 && finding.bbox.height > 0)
    .sort((left, right) => (REPAIR_FINDING_RANK[right.finding.severity] ?? 0) - (REPAIR_FINDING_RANK[left.finding.severity] ?? 0) || left.index - right.index)
    .slice(0, GENERAL_IMAGE_FINDING_SCOPE_LIMITS.maxBoxes)
    .map(({ finding }) => {
      const x0 = Math.min(width - 1, Math.max(0, Math.floor(finding.bbox.x * width)));
      const y0 = Math.min(height - 1, Math.max(0, Math.floor(finding.bbox.y * height)));
      const x1 = Math.min(width, Math.max(x0 + 1, Math.ceil((finding.bbox.x + finding.bbox.width) * width)));
      const y1 = Math.min(height, Math.max(y0 + 1, Math.ceil((finding.bbox.y + finding.bbox.height) * height)));
      const observation = finding.candidateObservation.replace(/\s+/gu, ' ').trim().slice(0, 400);
      return Object.freeze({
        category: finding.category,
        severity: finding.severity as GeneralImageRepairFinding['severity'],
        bbox: Object.freeze([round4(finding.bbox.x), round4(finding.bbox.y), round4(finding.bbox.width), round4(finding.bbox.height)] as const),
        pixelBox: Object.freeze([x0, y0, x1, y1] as const),
        observation: observation || finding.category,
      });
    });
  return out.length > 0 ? Object.freeze(out) : undefined;
}

/** Only live worker output and actual critic acceptance can supply CURRENT; view/history metadata cannot recreate these entries. */
export class GeneralImageWorkingInputs {
  private readonly records = new Map<string, RecordEntry>();
  private readonly pendingRetentions = new Map<string, symbol>();
  private selectionRevision = 0;
  private repairCandidateId: string | null = null;
  private repairSelectionRevision = 0;
  reset(): void { this.pendingRetentions.clear(); this.records.clear(); this.selectionRevision += 1; this.selectRepair(null); }
  selectionChanged(): void { this.selectionRevision += 1; }
  fence(candidateId: string): void { this.pendingRetentions.delete(candidateId); const record = this.records.get(candidateId); if (record) { record.fenced = true; record.accepted = null; record.repair = null; } if (this.repairCandidateId === candidateId) this.selectRepair(null); }
  forget(candidateId: string): void { this.pendingRetentions.delete(candidateId); this.records.delete(candidateId); for (const record of this.records.values()) if (record.localParent?.candidate.id === candidateId) delete record.localParent; if (this.repairCandidateId === candidateId) this.selectRepair(null); }
  available(candidate: GeneralImageCandidate | null, context: GeneralImageWorkingContext): boolean {
    if (!candidate || candidate.composition || candidate.nativeAdjustmentStep || candidate.hardChecks !== 'passed' || candidate.review !== 'accepted' || candidate.reviewRevision !== context.intentEpoch) return false;
    const record = this.records.get(candidate.id);
    return !!record?.accepted && record.pixels === candidate.pixels && !record.fenced && record.source === context.source && record.mask === context.mask && record.context === contextKey(context);
  }
  activationCurrent(candidate: GeneralImageCandidate, context: GeneralImageWorkingContext, activation: GeneralImageWorkingServiceInput): boolean {
    return activation.selectionRevision === this.selectionRevision && activation.pixels === candidate.pixels && this.available(candidate, context)
      && this.records.get(candidate.id)?.output.scopeDigest === activation.scopeDigest;
  }
  async retain(candidate: GeneralImageCandidate, outputValue: unknown, context: GeneralImageWorkingContext, isCurrent: () => boolean, held?: GeneralImageRetainedNativeFootprint, localParent?: GeneralImageContinuationParent, imageDerived?: boolean): Promise<boolean> {
    const retention = Symbol(); const retainedContext = contextKey(context); const source = context.source; const mask = context.mask;
    this.pendingRetentions.set(candidate.id, retention);
    // Reset, retirement, and uncertain dispatch revoke pending hashing as well as settled records.
    const current = () => isCurrent() && this.pendingRetentions.get(candidate.id) === retention && context.source === source && context.mask === mask && contextKey(context) === retainedContext;
    try {
      const output = parseGeneralImageWorkingOutputProof(outputValue);
      if (!output || !current() || candidate.composition || candidate.nativeAdjustmentStep || candidate.hardChecks !== 'passed' || !preservesGeneralImageWorkingInput(context.source, candidate.pixels, candidate.pixels, context.mask)) return false;
      const scope = await scopeFor(context); if (!scope || !current()) return false;
      const [scopeDigest, digest] = await Promise.all([digestGeneralImageWorkingScope(scope), pixelDigest(candidate.pixels)]);
      if (!current() || !digest || output.taskId !== context.taskId || output.intentEpoch !== context.intentEpoch || output.scopeDigest !== scopeDigest || output.sourceSha256 !== scope.sourceSha256 || output.protectionMaskSha256 !== scope.protectionMaskSha256 || output.serviceContextDigest !== context.serviceContextDigest || output.candidatePixelDigest !== digest || output.width !== candidate.pixels.width || output.height !== candidate.pixels.height) return false;
      let footprint: GeneralImageRetainedNativeFootprint | undefined;
      if (held) {
        const mask = readGeneralImageRetainedNativeFootprint(held, context.mask);
        if (mask !== undefined && (output.effectiveMaskSha256 === null ? held.kind === 'original-permission' : mask !== null && await pixelDigest(mask) === output.effectiveMaskSha256)) footprint = held;
        if (!current() || !held.isCurrent()) return false;
      }
      this.records.set(candidate.id, { pixels: candidate.pixels, output, context: retainedContext, source: context.source, mask: context.mask, fenced: false, imageDerived: output.kind === 'image-service' || (imageDerived ?? localParent !== undefined), accepted: null, repair: null, ...(footprint ? { footprint } : {}), ...(footprint && generalImageRepairBase(footprint) ? { repairBase: generalImageRepairBase(footprint) } : {}), ...(localParent ? { localParent } : {}) }); return true;
    } finally { if (this.pendingRetentions.get(candidate.id) === retention) this.pendingRetentions.delete(candidate.id); }
  }

  reviewBinding(candidate: GeneralImageCandidate, context: GeneralImageWorkingContext): GeneralImageModelRequest['workingReview'] | undefined {
    const record = this.records.get(candidate.id);
    return record && record.pixels === candidate.pixels && !record.fenced && record.source === context.source && record.mask === context.mask && record.context === contextKey(context) ? { outputId: record.output.outputId, scopeDigest: record.output.scopeDigest, candidate: candidate.pixels } : undefined;
  }
  batchReviewBinding(candidate: GeneralImageCandidate, context: GeneralImageWorkingContext) {
    const binding = this.reviewBinding(candidate, context);
    const record = this.records.get(candidate.id);
    return binding && record ? { outputId: binding.outputId, scopeDigest: binding.scopeDigest, candidatePixelDigest: record.output.candidatePixelDigest } : undefined;
  }
  /** Registered pixels are readable without acceptance; observation never changes execution selection. */
  async diagnosticSelection(candidate: GeneralImageCandidate, context: GeneralImageWorkingContext, observationRevision: number, signal: AbortSignal, isCurrent: () => boolean): Promise<GeneralImageDiagnosticSelection | null> {
    const record = this.records.get(candidate.id), pixels = candidate.pixels;
    const key = contextKey(context), source = context.source, mask = context.mask;
    const sourceBytes = source.rgbaBase64, maskBytes = mask?.rgbaBase64, candidateBytes = pixels.rgbaBase64;
    const width = pixels.width, height = pixels.height, sourceWidth = source.width, sourceHeight = source.height, maskWidth = mask?.width, maskHeight = mask?.height;
    const current = () => !signal.aborted && isCurrent() && this.records.get(candidate.id) === record && !!record && !record.fenced
      && record.pixels === pixels && candidate.pixels === pixels && pixels.rgbaBase64 === candidateBytes && pixels.width === width && pixels.height === height
      && candidate.hardChecks === 'passed' && !candidate.composition && !candidate.nativeAdjustmentStep
      && record.source === source && record.mask === mask && context.source === source && context.mask === mask
      && source.rgbaBase64 === sourceBytes && source.width === sourceWidth && source.height === sourceHeight && mask?.rgbaBase64 === maskBytes && mask?.width === maskWidth && mask?.height === maskHeight && contextKey(context) === key && record.context === key;
    if (!Number.isSafeInteger(observationRevision) || observationRevision < 1 || !record || !current()
      || candidate.hardChecks !== 'passed' || candidate.composition || candidate.nativeAdjustmentStep) return null;
    const scope = await scopeFor(context); if (!scope || !current()) return null;
    const [scopeDigest, digest] = await Promise.all([digestGeneralImageWorkingScope(scope), pixelDigest(pixels)]);
    if (!current() || !digest || scopeDigest !== record.output.scopeDigest || digest !== record.output.candidatePixelDigest
      || record.output.taskId !== context.taskId || record.output.intentEpoch !== context.intentEpoch
      || record.output.sourceSha256 !== scope.sourceSha256 || record.output.protectionMaskSha256 !== scope.protectionMaskSha256
      || record.output.serviceContextDigest !== context.serviceContextDigest || record.output.width !== pixels.width || record.output.height !== pixels.height) return null;
    return Object.freeze({ selection: Object.freeze({ outputId: record.output.outputId, scopeDigest, observationRevision, pixels }), output: record.output, isCurrent: current });
  }
  beginRepairReview(request: GeneralImageModelRequest): void {
    if (request.role !== 'critic') return;
    const outputIds = new Set<string>();
    if (request.workingReview) outputIds.add(request.workingReview.outputId);
    for (const binding of request.batchWorkingReviews ?? []) outputIds.add(binding.outputId);
    if (outputIds.size === 0) return;
    for (const [id, record] of this.records) if (!record.fenced && outputIds.has(record.output.outputId)) {
      record.repair = null;
      if (this.repairCandidateId === id) this.selectRepair(null);
    }
  }
  selectRepair(candidateId: string | null): void { this.repairCandidateId = candidateId; this.repairSelectionRevision += 1; }
  repairAvailable(candidate: GeneralImageCandidate | null, context: GeneralImageWorkingContext): boolean {
    if (!candidate || candidate.id !== this.repairCandidateId || candidate.composition || candidate.nativeAdjustmentStep || candidate.hardChecks !== 'passed' || candidate.review !== 'revise' || candidate.reviewRevision !== context.intentEpoch || !context.serviceContextDigest) return false;
    const record = this.records.get(candidate.id);
    return !!record?.repair && record.pixels === candidate.pixels && !record.fenced && record.source === context.source && record.mask === context.mask && record.context === contextKey(context) && record.footprint?.isCurrent() === true && fitsGeneralImageRepairInput(context, record.output);
  }
  repairPlanning(candidate: GeneralImageCandidate | null, context: GeneralImageWorkingContext): GeneralImageRepairInputPlanningContext | undefined {
    if (!this.repairAvailable(candidate, context)) return undefined;
    const review = this.records.get(candidate!.id)!.repair!;
    const findings = repairFindingsFor(candidate!);
    return Object.freeze({ version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, sourceAssetId: GENERAL_IMAGE_REPAIR_ASSET_ID, verdict: 'revise', summary: review.summary, issues: review.issues, ...(findings ? { findings } : {}) });
  }
  async activateRepair(candidate: GeneralImageCandidate, context: GeneralImageWorkingContext, worker: GeneralImageWorkerPort, signal: AbortSignal, isCurrent: () => boolean, now: () => number, regions?: readonly GeneralImageRegionResource[]): Promise<GeneralImageRepairSelection | null> {
    const record = this.records.get(candidate.id); const review = record?.repair; const revision = this.repairSelectionRevision;
    const current = () => isCurrent() && revision === this.repairSelectionRevision && this.records.get(candidate.id) === record && record?.repair === review && this.repairAvailable(candidate, context);
    if (!record || !review || !current()) return null;
    return activateGeneralImageRepairSelection({ origin: record, review, context, selectionRevision: revision, worker, signal, isCurrent: current, now, findings: candidate.qualityEvidence?.findings, ...(regions ? { regions } : {}) });
  }
  currentRegionInput(candidate: GeneralImageCandidate | null, context: GeneralImageWorkingContext): GeneralImageCurrentRegionInput | null {
    if (!candidate || !this.available(candidate, context)) return null;
    const record = this.records.get(candidate.id)!;
    return Object.freeze({ purpose: GENERAL_IMAGE_CURRENT_REGION_INPUT_PURPOSE, outputId: record.output.outputId, acceptedReviewId: record.accepted!.acceptedReviewId, selectionRevision: this.selectionRevision, scopeDigest: record.output.scopeDigest, pixels: candidate.pixels });
  }
  async currentRegion(candidate: GeneralImageCandidate, context: GeneralImageWorkingContext, signal: AbortSignal, isCurrent: () => boolean): Promise<GeneralImageCurrentRegionSelection | null> {
    const input = this.currentRegionInput(candidate, context); const record = this.records.get(candidate.id);
    const current = () => !signal.aborted && isCurrent() && input?.selectionRevision === this.selectionRevision && this.records.get(candidate.id) === record && this.currentRegionInput(candidate, context)?.acceptedReviewId === input.acceptedReviewId;
    if (!input || !record || !current()) return null;
    const scope = await scopeFor(context); if (!scope || !current()) return null;
    if (await digestGeneralImageWorkingScope(scope) !== input.scopeDigest || !current()) return null;
    return Object.freeze({ input, source: Object.freeze({ ...candidate.pixels, id: 'CURRENT', name: 'Accepted working image', role: 'source' }), imageDerived: record.imageDerived, isCurrent: current });
  }
  generativeDerived(candidate: GeneralImageCandidate): boolean { return this.records.get(candidate.id)?.imageDerived === true; }
  localRepairDerived(candidate: GeneralImageCandidate): boolean { return this.records.get(candidate.id)?.output.kind === 'python' && this.records.get(candidate.id)?.localParent !== undefined; }
  localRepairParent(candidate: GeneralImageCandidate | null, context: GeneralImageWorkingContext, candidates: readonly GeneralImageCandidate[]): GeneralImageContinuationParent | undefined {
    if (!this.repairAvailable(candidate, context)) return undefined;
    const record = this.records.get(candidate!.id)!; const parent = record.localParent;
    if (!parent || parent.taskId !== context.taskId || parent.intentEpoch !== context.intentEpoch || parent.source !== context.source || parent.mask !== context.mask || parent.scopeDigest !== record.output.scopeDigest) return undefined;
    return parent.outputId === 'source' ? parent.candidate.pixels === context.source ? parent : undefined : candidates.some(item => item.id === parent.candidate.id && item.pixels === parent.candidate.pixels) ? parent : undefined;
  }
  localRepairPlanning(candidate: GeneralImageCandidate, parent: GeneralImageContinuationParent): GeneralImageLocalRepairInputPlanningContext {
    const review = this.records.get(candidate.id)!.repair!;
    const findings = repairFindingsFor(candidate);
    return { version: GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA, sourceAssetId: GENERAL_IMAGE_REPAIR_ASSET_ID, parentAssetId: parent.outputId === 'source' ? 'source' : GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID, verdict: 'revise', summary: review.summary, issues: review.issues, ...(findings ? { findings } : {}) };
  }
  async activateLocalRepair(candidate: GeneralImageCandidate, parent: GeneralImageContinuationParent, context: GeneralImageWorkingContext, candidates: () => readonly GeneralImageCandidate[], worker: GeneralImageWorkerPort, signal: AbortSignal, isCurrent: () => boolean, now: () => number, regions?: readonly GeneralImageRegionResource[], repairScope?: GeneralImageLocalRepairScope): Promise<GeneralImageLocalRepairSelection | null> {
    const record = this.records.get(candidate.id); const review = record?.repair; const revision = this.repairSelectionRevision;
    const current = () => isCurrent() && revision === this.repairSelectionRevision && this.records.get(candidate.id) === record && record?.repair === review && this.localRepairParent(candidate, context, candidates()) === parent;
    if (!record || !review || !current()) return null;
    return activateGeneralImageRepairSelection({ origin: record, review, context, selectionRevision: revision, worker, signal, isCurrent: current, now, findings: candidate.qualityEvidence?.findings, ...(regions ? { regions } : {}), ...(repairScope ? { repairScope } : {}), localParent: parent.outputId === 'source' ? { kind: 'original' } : { kind: 'registered-parent', outputId: parent.outputId, pixels: parent.candidate.pixels } });
  }
  observeReview(request: GeneralImageModelRequest, result: GeneralImageModelTurnResult): void {
    if (request.role === 'critic' && request.batchWorkingReviews && result.proposal.kind === 'batch-critique') {
      const receipt = result.receipt;
      if (receipt.taskId !== request.taskId || receipt.intentEpoch !== request.intentEpoch || receipt.policyId !== request.routingPolicyId || receipt.route !== request.routing.route || !['critic', 'expert-critic'].includes(receipt.route)) return;
      const acceptedByOutput = new Map<string, GeneralImageWorkingAcceptedReview>();
      for (const rawAccepted of result.batchWorkingAcceptedReviews ?? []) {
        const parsed = parseGeneralImageWorkingAcceptedReview(rawAccepted);
        if (parsed) acceptedByOutput.set(parsed.outputId, parsed);
      }
      const repairByOutput = new Map<string, GeneralImageRepairReviewReceipt>();
      for (const rawRepair of result.batchWorkingRepairReviews ?? []) {
        const parsed = parseGeneralImageRepairReviewReceipt(rawRepair);
        if (parsed) repairByOutput.set(parsed.outputId, parsed);
      }
      for (const binding of request.batchWorkingReviews) {
        const record = this.records.get(binding.candidateId);
        const candReview = result.proposal.candidates.find(cand => cand.label === binding.label);
        if (!record || record.fenced || binding.outputId !== record.output.outputId || !candReview || binding.scopeDigest !== record.output.scopeDigest || binding.candidatePixelDigest !== record.output.candidatePixelDigest || request.taskId !== record.output.taskId || request.intentEpoch !== record.output.intentEpoch) continue;
        if (candReview.verdict === 'accept') {
          const accepted = acceptedByOutput.get(record.output.outputId);
          if (accepted && accepted.taskId === request.taskId && accepted.intentEpoch === request.intentEpoch && accepted.outputId === record.output.outputId && accepted.scopeDigest === record.output.scopeDigest && accepted.candidatePixelDigest === record.output.candidatePixelDigest && accepted.routingPolicyId === request.routingPolicyId && accepted.model === receipt.model && sameIds(accepted.metRequirementIds, candReview.metRequirementIds) && sameIds(accepted.unmetRequirementIds, candReview.unmetRequirementIds)) {
            record.accepted = accepted;
          }
        } else if (candReview.verdict === 'revise' && request.shareEvidence && request.repairReviewVersion === GENERAL_IMAGE_REPAIR_INPUT_SCHEMA) {
          const repair = repairByOutput.get(record.output.outputId);
          if (repair && repair.taskId === request.taskId && repair.intentEpoch === request.intentEpoch && repair.outputId === record.output.outputId && repair.scopeDigest === record.output.scopeDigest && repair.candidatePixelDigest === record.output.candidatePixelDigest && repair.candidatePngDigest === record.output.candidatePngDigest && repair.effectiveMaskSha256 === record.output.effectiveMaskSha256 && repair.routingPolicyId === request.routingPolicyId && repair.route === receipt.route && repair.model === receipt.model && repair.summary === candReview.summary && JSON.stringify(repair.issues) === JSON.stringify(candReview.issues) && sameIds(repair.metRequirementIds, candReview.metRequirementIds) && sameIds(repair.unmetRequirementIds, candReview.unmetRequirementIds)) {
            record.repair = repair;
          }
        }
      }
      return;
    }
    if (request.role === 'critic' && request.workingReview) for (const record of this.records.values()) if (!record.fenced && record.output.outputId === request.workingReview.outputId) record.repair = generalImageRepairReviewFor(request, result, record);
    if (request.role !== 'critic' || !request.workingReview || result.proposal.kind !== 'critique' || result.proposal.verdict !== 'accept') return;
   
    const accepted = parseGeneralImageWorkingAcceptedReview(result.workingAcceptedReview);
    const record = [...this.records.values()].find(entry => !entry.fenced && entry.output.outputId === request.workingReview!.outputId);
    if (!accepted || !record || request.taskId !== record.output.taskId || request.intentEpoch !== record.output.intentEpoch || request.workingReview.scopeDigest !== record.output.scopeDigest || request.workingReview.candidate !== record.pixels || result.receipt.policyId !== request.routingPolicyId || result.receipt.route !== request.routing.route || request.taskId !== accepted.taskId || request.intentEpoch !== accepted.intentEpoch || accepted.outputId !== record.output.outputId || accepted.scopeDigest !== record.output.scopeDigest || accepted.candidatePixelDigest !== record.output.candidatePixelDigest || accepted.routingPolicyId !== request.routingPolicyId || accepted.model !== result.receipt.model || result.receipt.taskId !== request.taskId || result.receipt.intentEpoch !== request.intentEpoch || !['critic', 'expert-critic'].includes(result.receipt.route) || !sameIds(accepted.metRequirementIds, result.proposal.metRequirementIds ?? []) || !sameIds(accepted.unmetRequirementIds, result.proposal.unmetRequirementIds ?? [])) return;
    record.accepted = accepted;
  }
  nativeAvailable(candidate: GeneralImageCandidate | null, context: GeneralImageWorkingContext): boolean {
    const record = candidate ? this.records.get(candidate.id) : undefined;
    return this.available(candidate, context) && record?.footprint !== undefined && record.footprint.isCurrent();
  }
  async nativeBase(candidate: GeneralImageCandidate, context: GeneralImageWorkingContext, isCurrent: () => boolean): Promise<GeneralImageNativeBaseSelection | null> {
    const revision = this.selectionRevision; const record = this.records.get(candidate.id);
    const current = () => isCurrent() && revision === this.selectionRevision && this.records.get(candidate.id) === record && this.nativeAvailable(candidate, context);
    if (!record?.accepted || !record.footprint || !current()) return null;
    const scope = await scopeFor(context); if (!scope || !current()) return null;
    const scopeDigest = await digestGeneralImageWorkingScope(scope); if (!current() || scopeDigest !== record.output.scopeDigest) return null;
    const footprint = readGeneralImageRetainedNativeFootprint(record.footprint, context.mask);
    if (footprint === undefined || !current()) return null;
    if (record.output.effectiveMaskSha256 !== null && (footprint === null || await pixelDigest(footprint) !== record.output.effectiveMaskSha256)) return null;
    if (!current() || !preservesGeneralImageWorkingInput(context.source, context.source, candidate.pixels, context.mask, footprint)) return null;
    const request: GeneralImageNativeAdjustmentBaseRequest = { ...scope, version: GENERAL_IMAGE_PROTOCOL, purpose: 'native-adjustment', outputId: record.output.outputId, acceptedReviewId: record.accepted.acceptedReviewId, selectionRevision: revision, scopeDigest, candidate: candidate.pixels, footprint: record.output.effectiveMaskSha256 === null ? { kind: 'original-permission', maskSha256: null } : { kind: 'registered-effective-mask', maskSha256: record.output.effectiveMaskSha256 } };
    return Object.freeze({ request, pixels: candidate.pixels, footprint, candidatePixelDigest: record.output.candidatePixelDigest, candidatePngDigest: record.output.candidatePngDigest, isCurrent: current });
  }
  async activate(candidate: GeneralImageCandidate, context: GeneralImageWorkingContext, worker: GeneralImageWorkerPort, signal: AbortSignal, isCurrent: () => boolean, now: () => number): Promise<GeneralImageWorkingServiceInput | null> {
    const revision = this.selectionRevision; const record = this.records.get(candidate.id); const accepted = record?.accepted;
    const current = () => !signal.aborted && isCurrent() && revision === this.selectionRevision && this.records.get(candidate.id) === record && record?.accepted === accepted && this.available(candidate, context);
    if (!worker.activateWorkingInput || !record?.accepted || !context.serviceContextDigest || !current()) return null;
    const scope = await scopeFor(context); if (!scope || !current()) return null;
    const scopeDigest = await digestGeneralImageWorkingScope(scope); if (!current() || scopeDigest !== record.output.scopeDigest) return null;
    const request = { ...scope, version: GENERAL_IMAGE_PROTOCOL, serviceContextDigest: context.serviceContextDigest, outputId: record.output.outputId, acceptedReviewId: record.accepted.acceptedReviewId, selectionRevision: revision, scopeDigest };
    const activation = parseGeneralImageWorkingActivation(await worker.activateWorkingInput(request, signal));
    if (!activation || !current()) return null;
    const activationScopeDigest = await digestGeneralImageWorkingScope(activation);
    if (activationScopeDigest !== scopeDigest || !current() || activation.taskId !== request.taskId || activation.intentEpoch !== request.intentEpoch || activation.outputId !== request.outputId || activation.acceptedReviewId !== request.acceptedReviewId || activation.selectionRevision !== revision || activation.scopeDigest !== scopeDigest || activation.sourceSha256 !== scope.sourceSha256 || activation.protectionMaskSha256 !== scope.protectionMaskSha256 || activation.serviceContextDigest !== context.serviceContextDigest || activation.candidatePixelDigest !== record.output.candidatePixelDigest || activation.width !== candidate.pixels.width || activation.height !== candidate.pixels.height || activation.expiresAt <= now()) return null;
    return { activationId: activation.activationId, selectionRevision: revision, scopeDigest, pixels: candidate.pixels };
  }
}
