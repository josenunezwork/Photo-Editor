import { GENERAL_IMAGE_LIMITS, type GeneralImageAsset, type GeneralImagePixels, type GeneralImagePreview, type GeneralImageProposal } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_QUALIFICATION_LIMITS } from '@/lib/automation/generalImage/methodQualification';

const cropKey = (preview: GeneralImagePreview) => [preview.assetId, preview.role, preview.crop?.x, preview.crop?.y, preview.crop?.width, preview.crop?.height, preview.crop?.sourceWidth, preview.crop?.sourceHeight].join(':');
const candidateCropCount = (crops: readonly GeneralImagePreview[], candidateId: string) => new Set(crops.filter(preview => preview.role === 'candidate' && preview.assetId === candidateId).map(cropKey)).size;
interface EvidenceBinding { readonly taskId: string; readonly intentEpoch: number; readonly source: GeneralImageAsset; readonly candidateId: string; readonly pixels: GeneralImagePixels; readonly parentOutputId?: string; readonly parent?: GeneralImagePixels }
/** Actual captures stay stable within one review binding; no serialized preview restores this lifetime. */
export class GeneralImageCriticEvidence {
  private binding: EvidenceBinding | null = null;
  private crops: readonly GeneralImagePreview[] = Object.freeze([]);
  read(binding: EvidenceBinding): readonly GeneralImagePreview[] {
    const previous = this.binding;
    if (!previous || previous.taskId !== binding.taskId || previous.intentEpoch !== binding.intentEpoch || previous.source !== binding.source || previous.candidateId !== binding.candidateId || previous.pixels !== binding.pixels || previous.parentOutputId !== binding.parentOutputId || previous.parent !== binding.parent) { this.binding = binding; this.crops = Object.freeze([]); }
    return this.crops;
  }
  retain(binding: EvidenceBinding, captures: readonly GeneralImagePreview[]): readonly GeneralImagePreview[] | null {
    const retained = [...this.read(binding)];
    for (const capture of captures) {
      if (!capture.crop) return null;
      if (!retained.some(previous => cropKey(previous) === cropKey(capture))) retained.push(Object.freeze({ ...capture, crop: Object.freeze({ ...capture.crop }) }));
    }
    if (retained.length > GENERAL_IMAGE_LIMITS.maxInspections * GENERAL_IMAGE_LIMITS.maxInspectionViews || binding.parentOutputId !== undefined && candidateCropCount(retained, binding.candidateId) > GENERAL_IMAGE_LIMITS.maxInspections) return null;
    this.crops = Object.freeze(retained); return this.crops;
  }
}
/** Each distinct child detail adds a parent view to the existing bounded canonical review context. */
export function generalImageCriticEvidenceCapacity(crops: readonly GeneralImagePreview[], candidateId: string, continuation: boolean): number {
  const detail = Math.floor((GENERAL_IMAGE_LIMITS.maxInspections * GENERAL_IMAGE_LIMITS.maxInspectionViews - crops.length) / GENERAL_IMAGE_LIMITS.maxInspectionViews);
  return Math.max(0, Math.min(detail, continuation ? Math.floor((GENERAL_IMAGE_LIMITS.maxInspections - candidateCropCount(crops, candidateId)) / GENERAL_IMAGE_LIMITS.maxInspectionViews) : detail));
}
export function pairGeneralImageCriticInspection(proposal: Extract<GeneralImageProposal, { kind: 'inspect' }>, sourceId: string, candidateId: string): Extract<GeneralImageProposal, { kind: 'inspect' }> {
  const first = proposal.views[0];
  if (proposal.views.length !== 1 || !first || first.assetId !== sourceId && first.assetId !== candidateId) return proposal;
  return { ...proposal, views: [...proposal.views, { assetId: first.assetId === sourceId ? candidateId : sourceId, rect: first.rect }] };
}
/** Capacity includes this call and reserves a final verdict plus any still-available malformed correction. */
export function generalImageCriticInspectionCapacity(input: Readonly<{
  inspections: number; modelCalls: number; expertCalls: number; expert: boolean; ceiling: number; correctionAvailable: boolean;
  assignmentReserved: number; assignmentAllowance: number; taskReserved: number; taskAllowance: number; evidenceCapacity?: number;
}>): number {
  if (!Number.isSafeInteger(input.ceiling) || input.ceiling <= 0) return 0;
  const paid = Math.floor(Math.max(0, Math.min(input.assignmentAllowance - input.assignmentReserved, input.taskAllowance - input.taskReserved)) / input.ceiling);
  const calls = Math.min(GENERAL_IMAGE_LIMITS.maxModelCalls - input.modelCalls, input.expert ? GENERAL_IMAGE_QUALIFICATION_LIMITS.expertCallsPerTask - input.expertCalls : GENERAL_IMAGE_LIMITS.maxModelCalls, paid);
  const correction = input.correctionAvailable && calls >= 2 ? 1 : 0;
  return Math.max(0, Math.min(GENERAL_IMAGE_LIMITS.maxInspections - input.inspections, calls - 1 - correction, input.evidenceCapacity ?? GENERAL_IMAGE_LIMITS.maxInspections));
}
