import { GENERAL_IMAGE_LIMITS, type GeneralImageAsset, type GeneralImagePixels, type GeneralImagePreview, type GeneralImageProposal, type GeneralImageModelRequest, type GeneralImageInspectionRect } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_CONTINUATION_PARENT_ID } from '@/lib/automation/generalImage/continuationReviewTypes';
import { generalImageTaskInspectionLimit, type GeneralImageOrdinaryInspectionLimit } from '@/lib/automation/generalImage/ordinaryTaskPolicy';

const cropKey = (preview: GeneralImagePreview) => [preview.assetId, preview.role, preview.crop?.x, preview.crop?.y, preview.crop?.width, preview.crop?.height, preview.crop?.sourceWidth, preview.crop?.sourceHeight].join(':');
const candidateCropCount = (crops: readonly GeneralImagePreview[], candidateId: string) => new Set(crops.filter(preview => preview.role === 'candidate' && preview.assetId === candidateId).map(cropKey)).size;
interface EvidenceBinding { readonly taskId: string; readonly intentEpoch: number; readonly source: GeneralImageAsset; readonly candidateId: string; readonly pixels: GeneralImagePixels; readonly parentOutputId?: string; readonly parent?: GeneralImagePixels }
type Inspection = Extract<GeneralImageProposal, { kind: 'inspect' }>;
type InspectionRequest = Pick<GeneralImageModelRequest, 'assets' | 'previews' | 'remainingInspections' | 'regions'>;
type InspectionAdmission = 'detail' | 'focus' | 'redundant';

/** Rectangle strips prove full native coverage without a pixel-sized allocation or overlap threshold. */
function covered(rect: GeneralImageInspectionRect, coverage: readonly GeneralImageInspectionRect[]): boolean {
  const right = rect.x + rect.width; const bottom = rect.y + rect.height;
  const intersects = coverage.filter(item => item.x < right && item.x + item.width > rect.x && item.y < bottom && item.y + item.height > rect.y);
  const boundaries = [...new Set([rect.x, right, ...intersects.flatMap(item => [Math.max(rect.x, item.x), Math.min(right, item.x + item.width)])])].sort((a, b) => a - b);
  for (let index = 1; index < boundaries.length; index += 1) {
    const left = boundaries[index - 1]!; const end = boundaries[index]!;
    const spans = intersects.filter(item => item.x <= left && item.x + item.width >= end).sort((a, b) => a.y - b.y);
    let reached = rect.y;
    for (const span of spans) {
      if (span.y > reached) break;
      reached = Math.max(reached, span.y + span.height);
    }
    if (reached < bottom) return false;
  }
  return boundaries.length > 1;
}
function nativeCoverage(binding: EvidenceBinding, request: InspectionRequest, assetId: string): readonly GeneralImageInspectionRect[] {
  const asset = assetId === binding.candidateId ? binding.pixels : request.assets.find(item => item.id === assetId);
  if (!asset) return [];
  return request.previews.flatMap<GeneralImageInspectionRect>(preview => {
    if (preview.assetId !== assetId) return [];
    const crop = preview.crop;
    if (crop) return crop.sourceWidth === asset.width && crop.sourceHeight === asset.height && preview.width === crop.width && preview.height === crop.height ? [crop] : [];
    return preview.width === asset.width && preview.height === asset.height ? [{ x: 0, y: 0, width: asset.width, height: asset.height }] : [];
  });
}
/** Actual captures stay stable within one review binding; no serialized preview restores this lifetime. */
export class GeneralImageCriticEvidence {
  private binding: EvidenceBinding | null = null;
  private crops: readonly GeneralImagePreview[] = Object.freeze([]);
  private focused = false;
  private corrected = false;
  read(binding: EvidenceBinding): readonly GeneralImagePreview[] {
    const previous = this.binding;
    if (!previous || previous.taskId !== binding.taskId || previous.intentEpoch !== binding.intentEpoch || previous.source !== binding.source || previous.candidateId !== binding.candidateId || previous.pixels !== binding.pixels || previous.parentOutputId !== binding.parentOutputId || previous.parent !== binding.parent) { this.binding = binding; this.crops = Object.freeze([]); this.focused = false; this.corrected = false; }
    return this.crops;
  }
  inspection(binding: EvidenceBinding, proposal: Inspection, request: InspectionRequest): InspectionAdmission {
    const retained = this.read(binding);
    const captureId = (assetId: string) => assetId === GENERAL_IMAGE_CONTINUATION_PARENT_ID ? binding.candidateId : assetId;
    const duplicate = proposal.views.every(({ assetId, rect }) => retained.some(preview => preview.assetId === captureId(assetId) && preview.crop?.x === rect.x && preview.crop.y === rect.y && preview.crop.width === rect.width && preview.crop.height === rect.height));
    if (duplicate) return 'redundant';
    const gainsDetail = proposal.views.some(({ assetId, rect }) => {
      // Candidate crops also reveal native parent detail that the Node review adds separately.
      const coverage = binding.parent && (assetId === binding.candidateId || assetId === GENERAL_IMAGE_CONTINUATION_PARENT_ID)
        ? retained.filter(preview => preview.assetId === binding.candidateId && preview.crop).map(preview => preview.crop!)
        : nativeCoverage(binding, request, assetId);
      return !covered(rect, coverage);
    });
    return gainsDetail ? 'detail' : this.focused ? 'redundant' : 'focus';
  }
  remainingInspections(binding: EvidenceBinding, request: InspectionRequest): number {
    this.read(binding);
    if (binding.parent || request.regions?.length) return request.remainingInspections;
    const assets = [...request.assets.filter(asset => asset.role === 'source' || asset.role === 'reference'), { id: binding.candidateId, ...binding.pixels }];
    const allNative = assets.every(asset => covered({ x: 0, y: 0, width: asset.width, height: asset.height }, nativeCoverage(binding, request, asset.id)));
    return allNative ? Math.min(request.remainingInspections, this.focused ? 0 : 1) : request.remainingInspections;
  }
  correctRedundantInspection(binding: EvidenceBinding): boolean {
    this.read(binding);
    if (this.corrected) return false;
    this.corrected = true; return true;
  }
  retain(binding: EvidenceBinding, captures: readonly GeneralImagePreview[], focusOnly = false): readonly GeneralImagePreview[] | null {
    const retained = [...this.read(binding)];
    const previousCount = retained.length;
    for (const capture of captures) {
      if (!capture.crop) return null;
      if (!retained.some(previous => cropKey(previous) === cropKey(capture))) retained.push(Object.freeze({ ...capture, crop: Object.freeze({ ...capture.crop }) }));
    }
    if (retained.length > GENERAL_IMAGE_LIMITS.maxInspections * GENERAL_IMAGE_LIMITS.maxInspectionViews || binding.parentOutputId !== undefined && candidateCropCount(retained, binding.candidateId) > GENERAL_IMAGE_LIMITS.maxInspections) return null;
    this.crops = Object.freeze(retained);
    if (retained.length > previousCount) this.corrected = false;
    this.focused ||= focusOnly; return this.crops;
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
  inspections: number; modelCalls: number; inspectionLimit?: GeneralImageOrdinaryInspectionLimit; ceiling: number; correctionAvailable: boolean;
  assignmentReserved: number; assignmentAllowance: number; taskReserved: number; taskAllowance: number; evidenceCapacity?: number;
}>): number {
  if (!Number.isSafeInteger(input.ceiling) || input.ceiling <= 0) return 0;
  const paid = Math.floor(Math.max(0, Math.min(input.assignmentAllowance - input.assignmentReserved, input.taskAllowance - input.taskReserved)) / input.ceiling);
  const calls = Math.min(GENERAL_IMAGE_LIMITS.maxModelCalls - input.modelCalls, paid);
  const correction = input.correctionAvailable && calls >= 2 ? 1 : 0;
  return Math.max(0, Math.min(GENERAL_IMAGE_LIMITS.maxInspections, generalImageTaskInspectionLimit(input) - input.inspections, calls - 1 - correction, input.evidenceCapacity ?? GENERAL_IMAGE_LIMITS.maxInspections));
}
