import type { GeneralImageNativeAdjustmentBaseRequest } from '@/lib/automation/generalImage/nativeAdjustmentStepTypes';
import { readGeneralImageRetainedNativeFootprint, type GeneralImageRetainedNativeFootprint } from './generalImageNativeAdjustmentFootprint';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { digestGeneralImageWorkingScope, parseGeneralImageWorkingAcceptedReview, parseGeneralImageWorkingActivation, parseGeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputProtocol';
import type { GeneralImageWorkingOutputProof, GeneralImageWorkingAcceptedReview, GeneralImageWorkingScope, GeneralImageWorkingServiceInput } from '@/lib/automation/generalImage/workingInputTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCandidate, type GeneralImageModelRequest, type GeneralImageModelTurnResult, type GeneralImagePixels, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';

export interface GeneralImageWorkingContext extends Pick<GeneralImageWorkingScope, 'taskId' | 'intentEpoch' | 'goal' | 'userDirections' | 'requirements' | 'serviceContextDigest'> {
  readonly source: GeneralImageAsset; readonly mask: GeneralImageAsset | null;
}
interface RecordEntry { readonly pixels: GeneralImagePixels; readonly output: GeneralImageWorkingOutputProof; readonly context: string; accepted: GeneralImageWorkingAcceptedReview | null; readonly footprint?: GeneralImageRetainedNativeFootprint }
export interface GeneralImageNativeBaseSelection {
  readonly request: GeneralImageNativeAdjustmentBaseRequest;
  readonly pixels: GeneralImagePixels; readonly footprint: GeneralImageAsset | null;
  readonly candidatePixelDigest: string; readonly candidatePngDigest: string;
  readonly isCurrent: () => boolean;
}
const contextKey = (context: GeneralImageWorkingContext) => JSON.stringify({ taskId: context.taskId, intentEpoch: context.intentEpoch, goal: context.goal, userDirections: context.userDirections, requirements: context.requirements.map(({ id, text, proof }) => ({ id, text, ...(proof ? { proof } : {}) })), serviceContextDigest: context.serviceContextDigest });
async function pixelDigest(pixels: GeneralImagePixels): Promise<string | null> {
  const bytes = decodeGeneralImagePixels(pixels); if (!bytes) return null;
  try { return await sha256Bytes(bytes); } finally { bytes.fill(0); }
}
async function scopeFor(context: GeneralImageWorkingContext): Promise<GeneralImageWorkingScope | null> {
  const sourceSha256 = await pixelDigest(context.source); const protectionMaskSha256 = context.mask ? await pixelDigest(context.mask) : null;
  return sourceSha256 && (!context.mask || protectionMaskSha256) ? { taskId: context.taskId, intentEpoch: context.intentEpoch, width: context.source.width, height: context.source.height, goal: context.goal, userDirections: context.userDirections, requirements: context.requirements, sourceSha256, protectionMaskSha256, serviceContextDigest: context.serviceContextDigest } : null;
}
const sameIds = (left: readonly string[], right: readonly string[]) => left.length === right.length && left.every(id => right.includes(id));

/** Only live worker output and actual critic acceptance can supply CURRENT; view/history metadata cannot recreate these entries. */
export class GeneralImageWorkingInputs {
  private readonly records = new Map<string, RecordEntry>();
  private selectionRevision = 0;
  reset(): void { this.records.clear(); this.selectionRevision += 1; }
  selectionChanged(): void { this.selectionRevision += 1; }
  fence(candidateId: string): void { const record = this.records.get(candidateId); if (record) record.accepted = null; }
  forget(candidateId: string): void { this.records.delete(candidateId); }
  available(candidate: GeneralImageCandidate | null, context: GeneralImageWorkingContext): boolean {
    if (!candidate || candidate.composition || candidate.nativeAdjustmentStep || candidate.hardChecks !== 'passed' || candidate.review !== 'accepted' || candidate.reviewRevision !== context.intentEpoch) return false;
    const record = this.records.get(candidate.id);
    return !!record?.accepted && record.pixels === candidate.pixels && record.context === contextKey(context);
  }
  activationCurrent(candidate: GeneralImageCandidate, context: GeneralImageWorkingContext, activation: GeneralImageWorkingServiceInput): boolean {
    return activation.selectionRevision === this.selectionRevision && activation.pixels === candidate.pixels && this.available(candidate, context)
      && this.records.get(candidate.id)?.output.scopeDigest === activation.scopeDigest;
  }
  async retain(candidate: GeneralImageCandidate, outputValue: unknown, context: GeneralImageWorkingContext, isCurrent: () => boolean, held?: GeneralImageRetainedNativeFootprint): Promise<boolean> {
    const output = parseGeneralImageWorkingOutputProof(outputValue);
    if (!output || !isCurrent() || candidate.composition || candidate.nativeAdjustmentStep || candidate.hardChecks !== 'passed' || !preservesGeneralImageWorkingInput(context.source, candidate.pixels, candidate.pixels, context.mask)) return false;
    const scope = await scopeFor(context); if (!scope || !isCurrent()) return false;
    const [scopeDigest, digest] = await Promise.all([digestGeneralImageWorkingScope(scope), pixelDigest(candidate.pixels)]);
    if (!isCurrent() || !digest || output.taskId !== context.taskId || output.intentEpoch !== context.intentEpoch || output.scopeDigest !== scopeDigest || output.sourceSha256 !== scope.sourceSha256 || output.protectionMaskSha256 !== scope.protectionMaskSha256 || output.serviceContextDigest !== context.serviceContextDigest || output.candidatePixelDigest !== digest || output.width !== candidate.pixels.width || output.height !== candidate.pixels.height) return false;
    let footprint: GeneralImageRetainedNativeFootprint | undefined;
    if (held) {
      const mask = readGeneralImageRetainedNativeFootprint(held, context.mask);
      if (mask !== undefined && (output.effectiveMaskSha256 === null ? held.kind === 'original-permission' : mask !== null && await pixelDigest(mask) === output.effectiveMaskSha256)) footprint = held;
      if (!isCurrent() || !held.isCurrent()) return false;
    }
    this.records.set(candidate.id, { pixels: candidate.pixels, output, context: contextKey(context), accepted: null, ...(footprint ? { footprint } : {}) }); return true;
  }
  reviewBinding(candidate: GeneralImageCandidate, context: GeneralImageWorkingContext): GeneralImageModelRequest['workingReview'] | undefined {
    const record = this.records.get(candidate.id);
    return record && record.pixels === candidate.pixels && record.context === contextKey(context) ? { outputId: record.output.outputId, scopeDigest: record.output.scopeDigest, candidate: candidate.pixels } : undefined;
  }
  observeReview(request: GeneralImageModelRequest, result: GeneralImageModelTurnResult): void {
    if (request.role !== 'critic' || !request.workingReview || result.proposal.kind !== 'critique' || result.proposal.verdict !== 'accept') return;
   
    const accepted = parseGeneralImageWorkingAcceptedReview(result.workingAcceptedReview);
    const record = [...this.records.values()].find(entry => entry.output.outputId === request.workingReview!.outputId);
    if (!accepted || !record || request.workingReview.scopeDigest !== record.output.scopeDigest || request.workingReview.candidate !== record.pixels || result.receipt.policyId !== request.routingPolicyId || result.receipt.route !== request.routing.route || request.taskId !== accepted.taskId || request.intentEpoch !== accepted.intentEpoch || accepted.outputId !== record.output.outputId || accepted.scopeDigest !== record.output.scopeDigest || accepted.candidatePixelDigest !== record.output.candidatePixelDigest || accepted.routingPolicyId !== request.routingPolicyId || accepted.model !== result.receipt.model || result.receipt.taskId !== request.taskId || result.receipt.intentEpoch !== request.intentEpoch || !['critic', 'expert-critic'].includes(result.receipt.route) || !sameIds(accepted.metRequirementIds, result.proposal.metRequirementIds ?? []) || !sameIds(accepted.unmetRequirementIds, result.proposal.unmetRequirementIds ?? [])) return;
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
    const revision = this.selectionRevision; const record = this.records.get(candidate.id);
    const current = () => !signal.aborted && isCurrent() && revision === this.selectionRevision && this.available(candidate, context);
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

/** The browser checks CURRENT preservation and ORIGINAL permission independently before admitting a returned candidate. */
export function preservesGeneralImageWorkingInput(original: GeneralImagePixels, working: GeneralImagePixels, output: GeneralImagePixels, originalMask: GeneralImageAsset | null, editMask: GeneralImageAsset | null = originalMask): boolean {
  if (original.width !== working.width || original.height !== working.height || original.width !== output.width || original.height !== output.height) return false;
  const before = decodeGeneralImagePixels(original), current = decodeGeneralImagePixels(working), after = decodeGeneralImagePixels(output);
  const permission = originalMask ? decodeGeneralImagePixels(originalMask) : null; const edit = editMask ? decodeGeneralImagePixels(editMask) : null;
  try {
    if (!before || !current || !after || originalMask && (!permission || originalMask.width !== original.width || originalMask.height !== original.height) || editMask && (!edit || editMask.width !== original.width || editMask.height !== original.height)) return false;
    for (let index = 0; index < before.length; index += 4) {
      if (current[index + 3] !== before[index + 3] || after[index + 3] !== before[index + 3]) return false;
      for (let channel = 0; channel < 4; channel += 1) if ((edit && edit[index + 3] === 0 && after[index + channel] !== current[index + channel]) || (permission && permission[index + 3] === 0 && after[index + channel] !== before[index + channel])) return false;
    }
    return true;
  } finally { before?.fill(0); current?.fill(0); after?.fill(0); permission?.fill(0); edit?.fill(0); }
}
