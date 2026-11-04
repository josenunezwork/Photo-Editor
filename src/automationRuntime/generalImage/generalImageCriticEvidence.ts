import { GENERAL_IMAGE_LIMITS, type GeneralImageAsset, type GeneralImagePixels, type GeneralImagePreview, type GeneralImageProposal, type GeneralImageModelRequest, type GeneralImageInspectionRect } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_CONTINUATION_PARENT_ID } from '@/lib/automation/generalImage/continuationReviewTypes';
import { generalImageTaskInspectionLimit, type GeneralImageOrdinaryInspectionLimit } from '@/lib/automation/generalImage/ordinaryTaskPolicy';
import type { GeneralImageQualityEvidence } from '@/lib/automation/generalImage/qualityEvidenceTypes';

/** Close-ups one critic review, or one planner turn after a critique, may request; repeated zooms otherwise starve candidate attempts. */
export const GENERAL_IMAGE_CRITIC_REVIEW_INSPECTIONS = 2;
export const GENERAL_IMAGE_POST_CRITIQUE_PLANNER_INSPECTIONS = 2;
const FINDING_RANK = { critical: 3, major: 2, minor: 1, none: 0 } as const;
const MIN_FINDING_CROP = 128; const MAX_FINDING_CROP = 512;
/** Native crops are exact pixels, so a rect inside an already captured rect of the same asset adds nothing. */
export const generalImageRectContains = (outer: GeneralImageInspectionRect, inner: GeneralImageInspectionRect): boolean => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
/** Open prior findings (most severe first) become padded native crop rects; rects inside an earlier one collapse into it. */
export function generalImagePriorFindingRects(evidence: GeneralImageQualityEvidence | undefined, width: number, height: number, max: number): readonly GeneralImageInspectionRect[] {
  if (!evidence || max <= 0 || width < 1 || height < 1) return [];
  const open = evidence.findings.map((finding, index) => ({ finding, index })).filter(({ finding }) => finding.disposition !== 'nonissue' && finding.severity !== 'none')
    .sort((left, right) => FINDING_RANK[right.finding.severity] - FINDING_RANK[left.finding.severity] || left.index - right.index);
  const rects: GeneralImageInspectionRect[] = [];
  for (const { finding: { bbox } } of open) {
    const left = bbox.x * width, top = bbox.y * height, boxWidth = bbox.width * width, boxHeight = bbox.height * height;
    const cropWidth = Math.min(width, MAX_FINDING_CROP, Math.max(MIN_FINDING_CROP, Math.ceil(boxWidth * 3))), cropHeight = Math.min(height, MAX_FINDING_CROP, Math.max(MIN_FINDING_CROP, Math.ceil(boxHeight * 3)));
    const x = Math.max(0, Math.min(width - cropWidth, Math.round(left + boxWidth / 2 - cropWidth / 2))), y = Math.max(0, Math.min(height - cropHeight, Math.round(top + boxHeight / 2 - cropHeight / 2)));
    const rect = { x, y, width: cropWidth, height: cropHeight };
    if (!rects.some(previous => generalImageRectContains(previous, rect))) rects.push(rect);
    if (rects.length >= max) break;
  }
  return rects;
}
/** Prior-finding rects take the automatic slots before generic diagnostic rects, then measured change clusters, each skipped when already contained. */
export function generalImageAutoEvidenceRects(prior: readonly GeneralImageInspectionRect[], generic: readonly GeneralImageInspectionRect[], max: number, changes: readonly GeneralImageInspectionRect[] = []): readonly GeneralImageInspectionRect[] {
  const rects: GeneralImageInspectionRect[] = [];
  for (const rect of [...prior, ...generic, ...changes]) if (rects.length < max && !rects.some(previous => generalImageRectContains(previous, rect))) rects.push(rect);
  return rects;
}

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
  private inspected = 0;
  read(binding: EvidenceBinding): readonly GeneralImagePreview[] {
    const previous = this.binding;
    if (!previous || previous.taskId !== binding.taskId || previous.intentEpoch !== binding.intentEpoch || previous.source !== binding.source || previous.candidateId !== binding.candidateId || previous.pixels !== binding.pixels || previous.parentOutputId !== binding.parentOutputId || previous.parent !== binding.parent) { this.binding = binding; this.crops = Object.freeze([]); this.focused = false; this.corrected = false; this.inspected = 0; }
    return this.crops;
  }
  inspection(binding: EvidenceBinding, proposal: Inspection, request: InspectionRequest): InspectionAdmission {
    const retained = this.read(binding);
    const captureId = (assetId: string) => assetId === GENERAL_IMAGE_CONTINUATION_PARENT_ID ? binding.candidateId : assetId;
    // Exact repeats and zooms inside a retained native crop of the same asset show no new pixels.
    const contained = proposal.views.every(({ assetId, rect }) => retained.some(preview => preview.assetId === captureId(assetId) && preview.crop !== undefined && generalImageRectContains(preview.crop, rect)));
    if (contained) return 'redundant';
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
    const remaining = Math.min(request.remainingInspections, Math.max(0, GENERAL_IMAGE_CRITIC_REVIEW_INSPECTIONS - this.inspected));
    if (binding.parent || request.regions?.length) return remaining;
    const assets = [...request.assets.filter(asset => asset.role === 'source' || asset.role === 'reference'), { id: binding.candidateId, ...binding.pixels }];
    const allNative = assets.every(asset => covered({ x: 0, y: 0, width: asset.width, height: asset.height }, nativeCoverage(binding, request, asset.id)));
    return allNative ? Math.min(remaining, this.focused ? 0 : 1) : remaining;
  }
  correctRedundantInspection(binding: EvidenceBinding): boolean {
    this.read(binding);
    if (this.corrected) return false;
    this.corrected = true; return true;
  }
  /** Automatic (host-attached) crops pass `inspection = false` so they never spend the review's close-up allowance. */
  retain(binding: EvidenceBinding, captures: readonly GeneralImagePreview[], focusOnly = false, inspection = true): readonly GeneralImagePreview[] | null {
    const retained = [...this.read(binding)];
    const previousCount = retained.length;
    for (const capture of captures) {
      if (!capture.crop) return null;
      if (!retained.some(previous => cropKey(previous) === cropKey(capture))) retained.push(Object.freeze({ ...capture, crop: Object.freeze({ ...capture.crop }) }));
    }
    if (retained.length > GENERAL_IMAGE_LIMITS.maxInspections * GENERAL_IMAGE_LIMITS.maxInspectionViews || binding.parentOutputId !== undefined && candidateCropCount(retained, binding.candidateId) > GENERAL_IMAGE_LIMITS.maxInspections) return null;
    this.crops = Object.freeze(retained);
    if (retained.length > previousCount) this.corrected = false;
    if (inspection) this.inspected += 1;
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
