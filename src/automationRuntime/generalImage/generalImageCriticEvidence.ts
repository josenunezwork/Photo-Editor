import { GENERAL_IMAGE_LIMITS, type GeneralImageAsset, type GeneralImagePixels, type GeneralImagePreview, type GeneralImageProposal, type GeneralImageModelRequest, type GeneralImageInspectionRect } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_CONTINUATION_PARENT_ID } from '@/lib/automation/generalImage/continuationReviewTypes';
import { generalImageTaskInspectionLimit, type GeneralImageOrdinaryInspectionLimit } from '@/lib/automation/generalImage/ordinaryTaskPolicy';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_LIMITS, type GeneralImageQualityEvidence, type GeneralImageQualityFinding, type GeneralImageQualityReviewContext } from '@/lib/automation/generalImage/qualityEvidenceTypes';

/** Close-ups one critic review, or one planner turn after a critique, may request; repeated zooms otherwise starve candidate attempts. */
export const GENERAL_IMAGE_CRITIC_REVIEW_INSPECTIONS = 2;
export const GENERAL_IMAGE_POST_CRITIQUE_PLANNER_INSPECTIONS = 2;
const FINDING_RANK = { critical: 3, major: 2, minor: 1, none: 0 } as const;
const MIN_FINDING_CROP = 128; const MAX_FINDING_CROP = 512;
/** Native crops are exact pixels, so a rect inside an already captured rect of the same asset adds nothing. */
export const generalImageRectContains = (outer: GeneralImageInspectionRect, inner: GeneralImageInspectionRect): boolean => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
/** Host-attached native crop rects for a fresh review, and for a continuation review, which also carries parent views. */
export const GENERAL_IMAGE_FRESH_AUTO_EVIDENCE_RECTS = 4;
export const GENERAL_IMAGE_CONTINUATION_AUTO_EVIDENCE_RECTS = 2;
const union = (left: GeneralImageInspectionRect, right: GeneralImageInspectionRect): GeneralImageInspectionRect => {
  const x = Math.min(left.x, right.x), y = Math.min(left.y, right.y);
  return { x, y, width: Math.max(left.x + left.width, right.x + right.width) - x, height: Math.max(left.y + left.height, right.y + right.height) - y };
};
/** A native crop centred on a source-pixel box: three times its size and 128–512 px per side, kept inside the image, so a box up to 512 px fits whole. */
function paddedCropRect(box: GeneralImageInspectionRect, width: number, height: number): GeneralImageInspectionRect {
  const cropWidth = Math.min(width, MAX_FINDING_CROP, Math.max(MIN_FINDING_CROP, Math.ceil(box.width * 3))), cropHeight = Math.min(height, MAX_FINDING_CROP, Math.max(MIN_FINDING_CROP, Math.ceil(box.height * 3)));
  const x = Math.max(0, Math.min(width - cropWidth, Math.round(box.x + box.width / 2 - cropWidth / 2))), y = Math.max(0, Math.min(height - cropHeight, Math.round(box.y + box.height / 2 - cropHeight / 2)));
  return { x, y, width: cropWidth, height: cropHeight };
}
/** A normalized finding box as whole source pixels covering it. */
function findingPixelBox(bbox: GeneralImageQualityEvidence['findings'][number]['bbox'], width: number, height: number): GeneralImageInspectionRect {
  const left = Math.max(0, Math.min(width - 1, Math.floor(bbox.x * width))), top = Math.max(0, Math.min(height - 1, Math.floor(bbox.y * height)));
  return { x: left, y: top, width: Math.max(1, Math.min(width, Math.ceil((bbox.x + bbox.width) * width)) - left), height: Math.max(1, Math.min(height, Math.ceil((bbox.y + bbox.height) * height)) - top) };
}
/**
 * Native crop rects for source-pixel boxes, in order: a box inside an earlier rect adds nothing, a box whose union with an earlier rect
 * stays within 512 px per side widens that rect, and otherwise it takes a new padded rect while slots remain.
 */
export function generalImageCoveringRects(boxes: readonly GeneralImageInspectionRect[], width: number, height: number, max: number): readonly GeneralImageInspectionRect[] {
  if (max <= 0 || width < 1 || height < 1) return [];
  const rects: GeneralImageInspectionRect[] = [];
  for (const box of boxes) {
    if (rects.some(previous => generalImageRectContains(previous, box))) continue;
    const merge = rects.findIndex(previous => { const joined = union(previous, box); return joined.width <= MAX_FINDING_CROP && joined.height <= MAX_FINDING_CROP; });
    if (merge >= 0) rects[merge] = union(rects[merge]!, box);
    else if (rects.length < max) rects.push(paddedCropRect(box, width, height));
  }
  return rects;
}
/** Open prior findings, most severe first, become native crop rects that each contain a finding box whenever slots and the 512 px side allow. */
export function generalImagePriorFindingRects(evidence: GeneralImageQualityEvidence | undefined, width: number, height: number, max: number): readonly GeneralImageInspectionRect[] {
  if (!evidence || max <= 0 || width < 1 || height < 1) return [];
  const open = evidence.findings.map((finding, index) => ({ finding, index })).filter(({ finding }) => finding.disposition !== 'nonissue' && finding.severity !== 'none')
    .sort((left, right) => FINDING_RANK[right.finding.severity] - FINDING_RANK[left.finding.severity] || left.index - right.index);
  return generalImageCoveringRects(open.map(({ finding }) => findingPixelBox(finding.bbox, width, height)), width, height, max);
}
/**
 * Host collateral boxes (source pixels) that no returned finding addresses: a finding of any disposition addresses a box when its
 * source-pixel box intersects the box grown by `pad` px on every side.
 */
export function generalImageUnaddressedCollateralBoxes(boxes: readonly GeneralImageInspectionRect[], findings: GeneralImageQualityEvidence['findings'] | undefined, width: number, height: number, pad = 16): readonly GeneralImageInspectionRect[] {
  if (width < 1 || height < 1) return [];
  const cited = (findings ?? []).map(finding => findingPixelBox(finding.bbox, width, height));
  return boxes.filter(box => !cited.some(found => found.x < box.x + box.width + pad && found.x + found.width > box.x - pad && found.y < box.y + box.height + pad && found.y + found.height > box.y - pad));
}
/** What an added open minor finding says: its class and its two observations. */
export type GeneralImageOpenFindingNote = Readonly<Pick<GeneralImageQualityFinding, 'category' | 'sourceObservation' | 'candidateObservation'>>;
const COLLATERAL_NOTE: GeneralImageOpenFindingNote = Object.freeze({ category: 'other', sourceObservation: 'Host collateral check flagged changed pixels here.', candidateObservation: 'The review gave no finding at this flagged box.' });
/**
 * Open minor findings for source-pixel boxes a host check left unresolved, cited on the full source and candidate views, so a withheld
 * or kept accept still records them on the retained review; returns the evidence unchanged when the context has no full-view pair,
 * there is no requirement to cite, or the finding limit is already reached.
 */
export function generalImageWithOpenMinorFindings(evidence: GeneralImageQualityEvidence, context: GeneralImageQualityReviewContext, boxes: readonly GeneralImageInspectionRect[], requirementId: string | undefined, note: GeneralImageOpenFindingNote): GeneralImageQualityEvidence {
  const source = context.views.find(view => view.role === 'source' && view.kind === 'individual-full');
  const candidate = source && context.views.find(view => view.role === 'candidate' && view.kind === 'individual-full' && JSON.stringify(view.sourceRect) === JSON.stringify(source.sourceRect));
  const sourceView = source?.viewId, candidateView = candidate?.viewId, { sourceWidth: width, sourceHeight: height } = context;
  const room = GENERAL_IMAGE_QUALITY_EVIDENCE_LIMITS.findings - evidence.findings.length;
  if (!sourceView || !candidateView || requirementId === undefined || room <= 0 || width < 1 || height < 1) return evidence;
  const added = boxes.slice(0, room).flatMap((box): GeneralImageQualityFinding[] => {
    const x = Math.max(0, Math.min(width, box.x)), y = Math.max(0, Math.min(height, box.y));
    const right = Math.max(x, Math.min(width, box.x + box.width)), bottom = Math.max(y, Math.min(height, box.y + box.height));
    if (right <= x || bottom <= y) return [];
    return [Object.freeze({
      requirementId, viewIds: Object.freeze([sourceView, candidateView]), bbox: Object.freeze({ x: x / width, y: y / height, width: (right - x) / width, height: (bottom - y) / height }), ...note,
      origin: 'uncertain' as const, disposition: 'uncertain' as const, severity: 'minor' as const, confidence: 'low' as const, suggestedIntervention: 'request-evidence' as const,
    })];
  });
  return added.length === 0 ? evidence : Object.freeze({ ...evidence, findings: Object.freeze([...evidence.findings, ...added]) });
}
/** Open minor findings for host collateral boxes no review finding addressed (generalImageWithOpenMinorFindings with the collateral note). */
export const generalImageWithCollateralFindings = (evidence: GeneralImageQualityEvidence, context: GeneralImageQualityReviewContext, boxes: readonly GeneralImageInspectionRect[], requirementId: string | undefined): GeneralImageQualityEvidence =>
  generalImageWithOpenMinorFindings(evidence, context, boxes, requirementId, COLLATERAL_NOTE);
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
  inspections: number; modelCalls: number; maxModelCalls?: number; inspectionLimit?: GeneralImageOrdinaryInspectionLimit; ceiling: number; correctionAvailable: boolean;
  assignmentReserved: number; assignmentAllowance: number; taskReserved: number; taskAllowance: number; evidenceCapacity?: number;
}>): number {
  if (!Number.isSafeInteger(input.ceiling) || input.ceiling <= 0) return 0;
  const paid = Math.floor(Math.max(0, Math.min(input.assignmentAllowance - input.assignmentReserved, input.taskAllowance - input.taskReserved)) / input.ceiling);
  const calls = Math.min((input.maxModelCalls ?? GENERAL_IMAGE_LIMITS.maxModelCalls) - input.modelCalls, paid);
  const correction = input.correctionAvailable && calls >= 2 ? 1 : 0;
  return Math.max(0, Math.min(GENERAL_IMAGE_LIMITS.maxInspections, generalImageTaskInspectionLimit(input) - input.inspections, calls - 1 - correction, input.evidenceCapacity ?? GENERAL_IMAGE_LIMITS.maxInspections));
}
