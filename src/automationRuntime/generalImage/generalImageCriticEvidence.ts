import { createGeneralImagePreviewCrop, decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_LIMITS, type GeneralImageAsset, type GeneralImagePixels, type GeneralImagePreview, type GeneralImageProposal, type GeneralImageModelRequest, type GeneralImageInspectionRect } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_CONTINUATION_PARENT_ID } from '@/lib/automation/generalImage/continuationReviewTypes';
import { generalImageTaskInspectionLimit, type GeneralImageOrdinaryInspectionLimit } from '@/lib/automation/generalImage/ordinaryTaskPolicy';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_LIMITS, type GeneralImageQualityEvidence, type GeneralImageQualityFinding, type GeneralImageQualityReviewContext } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import type { GeneralImagePreservationFamily } from '@/lib/automation/generalImage/requestContract';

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
export const GENERAL_IMAGE_MAX_PRESERVATION_RECTS = 5;
export type GeneralImagePreservationCrop = GeneralImageInspectionRect & Readonly<{ label: string }>;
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

/** Choose native-scale views of different parts of the edit when no source-specific inspector boxes are provided. */
export function generalImagePreservationRects(
  family: GeneralImagePreservationFamily,
  width: number,
  height: number,
  target: GeneralImageInspectionRect | null,
): readonly GeneralImageInspectionRect[] {
  const frame = target ?? { x: 0, y: 0, width, height };
  const horizontal = frame.width >= frame.height;
  const focus = family === 'composite'
    ? [[0.25, 1], [0.75, 1], [0.85, 0.18]]
    : family === 'glass'
      ? [[0.22, 0.48], [0.74, 0.48], [0.92, 0.72]]
      : horizontal && family !== 'recolor' ? [[0.25, 0.5], [0.75, 0.5], [0.5, 0.82]] : [[0.5, 0.25], [0.5, 0.75], [0.78, 0.5]];
  const cropWidth = Math.min(width, MAX_FINDING_CROP, Math.max(MIN_FINDING_CROP, Math.ceil(frame.width * 0.52)));
  const cropHeight = Math.min(height, MAX_FINDING_CROP, Math.max(MIN_FINDING_CROP, Math.ceil(frame.height * 0.52)));
  return focus.map(([fx, fy]) => ({
    x: Math.max(0, Math.min(width - cropWidth, Math.round(frame.x + frame.width * fx! - cropWidth / 2))),
    y: Math.max(0, Math.min(height - cropHeight, Math.round(frame.y + frame.height * fy! - cropHeight / 2))),
    width: cropWidth, height: cropHeight,
  }));
}

/** Select separate native views from the edit and the original detail it must preserve. */
export function generalImageFirstReviewCrops(
  source: GeneralImagePixels,
  candidate: GeneralImagePixels,
  permission: GeneralImagePixels | null,
  targets: readonly GeneralImageInspectionRect[],
): readonly GeneralImagePreservationCrop[] {
  const { width, height } = source;
  if (candidate.width !== width || candidate.height !== height) return [];
  const before = decodeGeneralImagePixels(source);
  const after = decodeGeneralImagePixels(candidate);
  const mask = permission?.width === width && permission.height === height ? decodeGeneralImagePixels(permission) : null;
  if (!before || !after) return [];
  const edge = 256;
  const step = Math.max(1, Math.ceil(Math.max(width, height) / 512));
  const windows: { rect: GeneralImageInspectionRect; change: number; boundary: number; detail: number; unchanged: number }[] = [];
  const selectedAt = (offset: number) => !mask || mask[offset + 3]! > 0;
  for (let top = 0; top < height; top += edge) {
    for (let left = 0; left < width; left += edge) {
      const rect = { x: Math.min(left, Math.max(0, width - edge)), y: Math.min(top, Math.max(0, height - edge)), width: Math.min(width, edge), height: Math.min(height, edge) };
      let change = 0, boundary = 0, detail = 0, unchanged = 0;
      for (let y = rect.y; y < rect.y + rect.height; y += step) {
        for (let x = rect.x; x < rect.x + rect.width; x += step) {
          const offset = (y * width + x) * 4;
          const right = (y * width + Math.min(width - 1, x + step)) * 4;
          const below = (Math.min(height - 1, y + step) * width + x) * 4;
          const selected = selectedAt(offset);
          if (selected !== selectedAt(right) || selected !== selectedAt(below)) boundary += 1;
          let delta = 0;
          for (let channel = 0; channel < 4; channel += 1) {
            delta = Math.max(delta, Math.abs(before[offset + channel]! - after[offset + channel]!));
          }
          change += delta;
          const target = targets.length === 0 ? mask !== null : targets.some(box => x >= box.x && y >= box.y && x < box.x + box.width && y < box.y + box.height);
          if (target && selected && delta <= 3 && before[offset + 3]! > 0) unchanged += 1;
          // Original contrast highlights small features such as latches, labels and seams.
          detail += Math.min(64, Math.abs(before[offset]! - before[right]!) + Math.abs(before[offset]! - before[below]!));
        }
      }
      windows.push({ rect, change, boundary, detail, unchanged });
    }
  }
  const chosen: GeneralImagePreservationCrop[] = [];
  const pick = (metric: 'change' | 'boundary' | 'detail' | 'unchanged', label: string) => {
    const ranked = windows.filter(window => window[metric] > 0).sort((a, b) => b[metric] - a[metric]);
    const next = ranked.find(({ rect }) => !chosen.some(existing => generalImageRectContains(existing, rect))) ?? ranked[0];
    if (next) chosen.push({ ...next.rect, label });
  };
  pick('change', 'Largest visible change');
  pick('boundary', 'Mask boundary');
  pick('unchanged', 'Little change inside the requested area');
  pick('detail', 'High-contrast source detail (check hardware, seams and labels)');
  return chosen;
}

const cropKey = (preview: GeneralImagePreview) => [preview.assetId, preview.role, preview.crop?.x, preview.crop?.y, preview.crop?.width, preview.crop?.height, preview.crop?.sourceWidth, preview.crop?.sourceHeight, preview.crop?.zoom ?? 1].join(':');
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
function nativeCoverage(binding: EvidenceBinding, request: InspectionRequest, assetId: string, minZoom: 1 | 2 = 1): readonly GeneralImageInspectionRect[] {
  const asset = assetId === binding.candidateId ? binding.pixels : request.assets.find(item => item.id === assetId);
  if (!asset) return [];
  return request.previews.flatMap<GeneralImageInspectionRect>(preview => {
    if (preview.assetId !== assetId) return [];
    const crop = preview.crop;
    if (crop) {
      const zoom = crop.zoom ?? 1;
      return zoom >= minZoom && crop.sourceWidth === asset.width && crop.sourceHeight === asset.height && preview.width === crop.width * zoom && preview.height === crop.height * zoom ? [crop] : [];
    }
    return minZoom === 1 && preview.width === asset.width && preview.height === asset.height ? [{ x: 0, y: 0, width: asset.width, height: asset.height }] : [];
  });
}
/** Actual captures stay stable within one review binding; no serialized preview restores this lifetime. */
export class GeneralImageCriticEvidence {
  constructor(private readonly maxCrops = GENERAL_IMAGE_LIMITS.maxInspections * GENERAL_IMAGE_LIMITS.maxInspectionViews) {}
  private binding: EvidenceBinding | null = null;
  private crops: readonly GeneralImagePreview[] = Object.freeze([]);
  private focused = false;
  private corrected = false;
  private inspected = 0;
  private extraCoverageAllowance = 0;
  private extraCoverageOnly = false;
  read(binding: EvidenceBinding): readonly GeneralImagePreview[] {
    const previous = this.binding;
    if (!previous || previous.taskId !== binding.taskId || previous.intentEpoch !== binding.intentEpoch || previous.source !== binding.source || previous.candidateId !== binding.candidateId || previous.pixels !== binding.pixels || previous.parentOutputId !== binding.parentOutputId || previous.parent !== binding.parent) { this.binding = binding; this.crops = Object.freeze([]); this.focused = false; this.corrected = false; this.inspected = 0; this.extraCoverageAllowance = 0; this.extraCoverageOnly = false; }
    return this.crops;
  }
  inspectionsUsed(binding: EvidenceBinding): number {
    this.read(binding);
    return this.inspected;
  }
  /** Grants at most one additional close-up inspection strictly for an uncovered area when the critic ran out of turns. */
  grantExtraCoverageInspection(binding: EvidenceBinding): boolean {
    this.read(binding);
    if (this.extraCoverageAllowance > 0) return false;
    if (this.crops.length + GENERAL_IMAGE_LIMITS.maxInspectionViews > this.maxCrops) return false;
    if (binding.parentOutputId !== undefined && candidateCropCount(this.crops, binding.candidateId) + 1 > GENERAL_IMAGE_LIMITS.maxInspections) return false;
    this.extraCoverageAllowance = 1;
    this.extraCoverageOnly = true;
    return true;
  }
  inspection(binding: EvidenceBinding, proposal: Inspection, request: InspectionRequest): InspectionAdmission {
    const retained = this.read(binding);
    const captureId = (assetId: string) => assetId === GENERAL_IMAGE_CONTINUATION_PARENT_ID ? binding.candidateId : assetId;
    // Exact repeats and zooms inside a retained native crop of equal or higher zoom on the same asset show no new detail.
    const contained = proposal.views.every(({ assetId, rect, zoom }) => {
      const requestedZoom = zoom ?? 1;
      return retained.some(preview => preview.assetId === captureId(assetId) && preview.crop !== undefined && (preview.crop.zoom ?? 1) >= requestedZoom && generalImageRectContains(preview.crop, rect));
    });
    if (contained) return 'redundant';
    const gainsDetail = proposal.views.some(({ assetId, rect, zoom }) => {
      const requestedZoom = zoom ?? 1;
      // Candidate crops also reveal native parent detail that the Node review adds separately.
      const coverage = binding.parent && (assetId === binding.candidateId || assetId === GENERAL_IMAGE_CONTINUATION_PARENT_ID)
        ? retained.filter(preview => preview.assetId === binding.candidateId && preview.crop && (preview.crop.zoom ?? 1) >= requestedZoom).map(preview => preview.crop!)
        : nativeCoverage(binding, request, assetId, requestedZoom);
      return !covered(rect, coverage);
    });
    if (this.extraCoverageOnly) return gainsDetail ? 'detail' : 'redundant';
    return gainsDetail ? 'detail' : this.focused ? 'redundant' : 'focus';
  }
  remainingInspections(binding: EvidenceBinding, request: InspectionRequest): number {
    this.read(binding);
    const remaining = Math.min(request.remainingInspections, Math.max(0, GENERAL_IMAGE_CRITIC_REVIEW_INSPECTIONS + this.extraCoverageAllowance - this.inspected));
    if (this.extraCoverageOnly) return Math.min(1, remaining);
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
    if (retained.length > this.maxCrops || binding.parentOutputId !== undefined && candidateCropCount(retained, binding.candidateId) > GENERAL_IMAGE_LIMITS.maxInspections) return null;
    this.crops = Object.freeze(retained);
    if (retained.length > previousCount) this.corrected = false;
    if (inspection) {
      this.inspected += 1;
      if (this.extraCoverageOnly) this.extraCoverageOnly = false;
    }
    this.focused ||= focusOnly; return this.crops;
  }
}
/** Each distinct child detail adds a parent view to the existing bounded canonical review context. */
export function generalImageCriticEvidenceCapacity(crops: readonly GeneralImagePreview[], candidateId: string, continuation: boolean, maxCrops = GENERAL_IMAGE_LIMITS.maxInspections * GENERAL_IMAGE_LIMITS.maxInspectionViews): number {
  const detail = Math.floor((maxCrops - crops.length) / GENERAL_IMAGE_LIMITS.maxInspectionViews);
  return Math.max(0, Math.min(detail, continuation ? Math.floor((GENERAL_IMAGE_LIMITS.maxInspections - candidateCropCount(crops, candidateId)) / GENERAL_IMAGE_LIMITS.maxInspectionViews) : detail));
}
export function pairGeneralImageCriticInspection(proposal: Extract<GeneralImageProposal, { kind: 'inspect' }>, sourceId: string, candidateId: string): Extract<GeneralImageProposal, { kind: 'inspect' }> {
  const first = proposal.views[0];
  if (proposal.views.length !== 1 || !first || first.assetId !== sourceId && first.assetId !== candidateId) return proposal;
  return { ...proposal, views: [...proposal.views, { assetId: first.assetId === sourceId ? candidateId : sourceId, rect: first.rect, ...(first.zoom === 2 ? { zoom: 2 as const } : {}) }] };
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

export interface GeneralImageTargetChangeStats {
  readonly targetPixels: number;
  readonly changedPixels: number;
  readonly changedPixelsGt5: number;
  readonly changedFraction: number;
  readonly meanAbsoluteDelta: number;
  readonly meanLumaDelta: number;
}

export interface GeneralImageTargetCropMeasurement extends GeneralImageTargetChangeStats {
  readonly rect: GeneralImageInspectionRect;
}

export interface GeneralImageFlatPanelUniformity {
  readonly bbox: GeneralImageInspectionRect;
  readonly surroundPixels: number;
  readonly insidePixels: number;
  readonly surroundMeanLuma: number;
  readonly insideMeanLuma: number;
  readonly surroundVariance: number;
  readonly insideVariance: number;
  readonly varianceRatio: number;
  readonly meanLumaShift: number;
  readonly uneven: boolean;
}

export interface GeneralImagePaneStreakRepetition {
  readonly paneCount: number;
  readonly brightenedPaneCount: number;
  readonly hazyPaneCount: number;
  readonly meanPairwiseCorrelation: number;
  readonly medianBestMatchCorrelation: number;
  readonly highCorrelationPairShare: number;
  readonly meanPositiveBrightening: number;
  readonly meanSignedLumaDelta: number;
  readonly repeated: boolean;
  readonly uniformHaze: boolean;
  readonly exampleBoxes: readonly GeneralImageInspectionRect[];
}

export interface GeneralImageTargetCropEvidence {
  readonly rects: readonly GeneralImageInspectionRect[];
  readonly crops: readonly GeneralImageTargetCropMeasurement[];
  readonly aggregate: GeneralImageTargetChangeStats;
  readonly flatPanelUniformity: readonly GeneralImageFlatPanelUniformity[];
  readonly paneStreakRepetition: GeneralImagePaneStreakRepetition | null;
}

function measureRectTargetChange(
  width: number,
  srcBytes: Uint8Array,
  candBytes: Uint8Array,
  maskBytes: Uint8Array | null,
  rect: GeneralImageInspectionRect,
): GeneralImageTargetChangeStats {
  let targetPixels = 0;
  let changedPixels = 0;
  let changedPixelsGt5 = 0;
  let absDeltaSum = 0;
  let lumaDeltaSum = 0;
  const endY = rect.y + rect.height;
  const endX = rect.x + rect.width;
  for (let y = rect.y; y < endY; y += 1) {
    const row = y * width;
    for (let x = rect.x; x < endX; x += 1) {
      const off = (row + x) * 4;
      if (maskBytes !== null && maskBytes[off + 3]! === 0) continue;
      targetPixels += 1;
      const dr = candBytes[off]! - srcBytes[off]!;
      const dg = candBytes[off + 1]! - srcBytes[off + 1]!;
      const db = candBytes[off + 2]! - srcBytes[off + 2]!;
      const da = candBytes[off + 3]! - srcBytes[off + 3]!;
      const ar = dr < 0 ? -dr : dr;
      const ag = dg < 0 ? -dg : dg;
      const ab = db < 0 ? -db : db;
      const aa = da < 0 ? -da : da;
      const maxChannel = Math.max(ar, ag, ab, aa);
      if (maxChannel > 0) changedPixels += 1;
      if (Math.max(ar, ag, ab) > 5) changedPixelsGt5 += 1;
      absDeltaSum += ar + ag + ab + aa;
      lumaDeltaSum += 0.2126 * dr + 0.7152 * dg + 0.0722 * db;
    }
  }
  return Object.freeze({
    targetPixels,
    changedPixels,
    changedPixelsGt5,
    changedFraction: targetPixels > 0 ? changedPixels / targetPixels : 0,
    meanAbsoluteDelta: targetPixels > 0 ? absDeltaSum / (targetPixels * 4) : 0,
    meanLumaDelta: targetPixels > 0 ? lumaDeltaSum / targetPixels : 0,
  });
}

function selectTargetCropRects(
  width: number,
  height: number,
  srcBytes: Uint8Array,
  candBytes: Uint8Array,
  maskBytes: Uint8Array | null,
  maxRects: number,
): readonly GeneralImageInspectionRect[] {
  if (maskBytes === null) {
    // When no single region mask is attached (e.g. multi-region or repair pass), crop around the changed extent or frame centre so the critic still inspects 100% pixels.
    let minX = width, minY = height, maxX = -1, maxY = -1;
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        const off = (row + x) * 4;
        if (srcBytes[off] !== candBytes[off] || srcBytes[off + 1] !== candBytes[off + 1] || srcBytes[off + 2] !== candBytes[off + 2] || srcBytes[off + 3] !== candBytes[off + 3]) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX >= minX && maxY >= minY) {
      const spanW = maxX - minX + 1;
      const spanH = maxY - minY + 1;
      const boxes: GeneralImageInspectionRect[] = [
        { x: minX, y: minY, width: spanW, height: spanH },
      ];
      if (maxRects >= 2 && (spanW > MAX_FINDING_CROP || spanH > MAX_FINDING_CROP)) {
        // Cover both the upper/left and lower/right ends of a large target (for example locker fronts and floor contact).
        const cropW = Math.min(width, MAX_FINDING_CROP);
        const cropH = Math.min(height, MAX_FINDING_CROP);
        boxes.length = 0;
        boxes.push({ x: Math.max(0, Math.min(width - cropW, minX)), y: Math.max(0, Math.min(height - cropH, minY)), width: cropW, height: cropH });
        boxes.push({ x: Math.max(0, Math.min(width - cropW, maxX - cropW + 1)), y: Math.max(0, Math.min(height - cropH, maxY - cropH + 1)), width: cropW, height: cropH });
      }
      return generalImageCoveringRects(boxes, width, height, maxRects);
    }
    const cropW = Math.min(width, MAX_FINDING_CROP);
    const cropH = Math.min(height, MAX_FINDING_CROP);
    return Object.freeze([{ x: Math.floor((width - cropW) / 2), y: Math.floor((height - cropH) / 2), width: cropW, height: cropH }]);
  }

  const stride = width * height > 262_144 ? Math.max(2, Math.ceil(Math.sqrt((width * height) / 262_144))) : 1;
  const sw = Math.max(1, Math.ceil(width / stride));
  const sh = Math.max(1, Math.ceil(height / stride));
  const grid = new Uint8Array(sw * sh);
  for (let sy = 0; sy < sh; sy += 1) {
    const y = Math.min(height - 1, sy * stride);
    const srcRow = y * width;
    const gRow = sy * sw;
    for (let sx = 0; sx < sw; sx += 1) {
      const x = Math.min(width - 1, sx * stride);
      if (maskBytes[(srcRow + x) * 4 + 3]! > 0) grid[gRow + sx] = 1;
    }
  }

  const visited = new Uint8Array(sw * sh);
  const queue = new Int32Array(sw * sh);
  const components: { area: number; meanDelta: number; box: GeneralImageInspectionRect }[] = [];
  for (let i = 0; i < sw * sh; i += 1) {
    if (!grid[i] || visited[i]) continue;
    let head = 0, tail = 0;
    visited[i] = 1;
    queue[tail++] = i;
    let minX = sw, maxX = -1, minY = sh, maxY = -1;
    let count = 0;
    let deltaSum = 0;
    while (head < tail) {
      const cur = queue[head++]!;
      const cx = cur % sw;
      const cy = (cur - cx) / sw;
      count += 1;
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;
      const px = Math.min(width - 1, cx * stride);
      const py = Math.min(height - 1, cy * stride);
      const off = (py * width + px) * 4;
      deltaSum += (Math.abs(candBytes[off]! - srcBytes[off]!) + Math.abs(candBytes[off + 1]! - srcBytes[off + 1]!) + Math.abs(candBytes[off + 2]! - srcBytes[off + 2]!)) / 3;
      if (cx > 0 && grid[cur - 1] && !visited[cur - 1]) { visited[cur - 1] = 1; queue[tail++] = cur - 1; }
      if (cx + 1 < sw && grid[cur + 1] && !visited[cur + 1]) { visited[cur + 1] = 1; queue[tail++] = cur + 1; }
      if (cy > 0 && grid[cur - sw] && !visited[cur - sw]) { visited[cur - sw] = 1; queue[tail++] = cur - sw; }
      if (cy + 1 < sh && grid[cur + sw] && !visited[cur + sw]) { visited[cur + sw] = 1; queue[tail++] = cur + sw; }
    }
    const x0 = minX * stride;
    const y0 = minY * stride;
    const x1 = Math.min(width, (maxX + 1) * stride);
    const y1 = Math.min(height, (maxY + 1) * stride);
    components.push({
      area: count * stride * stride,
      meanDelta: count > 0 ? deltaSum / count : 0,
      box: { x: x0, y: y0, width: Math.max(1, x1 - x0), height: Math.max(1, y1 - y0) },
    });
  }
  if (components.length === 0) return [];

  const byArea = [...components].sort((a, b) => b.area - a.area);
  const picked = new Set<typeof components[number]>([byArea[0]!]);
  const selected: GeneralImageInspectionRect[] = [byArea[0]!.box];
  const pickNext = (comparator: (a: typeof components[number], b: typeof components[number]) => number) => {
    const remaining = components.filter(entry => !picked.has(entry));
    const significant = remaining.filter(entry => entry.area >= 16);
    const pool = significant.length > 0 ? significant : remaining;
    if (pool.length === 0) return;
    pool.sort(comparator);
    picked.add(pool[0]!);
    selected.push(pool[0]!.box);
  };
  // Pair the largest target with the lowest-delta target (catches untouched instances) and the highest-delta target (catches heavy overlay artifacts).
  if (maxRects >= 2 && components.length >= 2) pickNext((a, b) => a.meanDelta - b.meanDelta || b.area - a.area);
  if (maxRects >= 3 && components.length >= 3) pickNext((a, b) => b.meanDelta - a.meanDelta || b.area - a.area);
  while (selected.length < maxRects && picked.size < components.length) pickNext((a, b) => b.area - a.area);
  return generalImageCoveringRects(selected, width, height, maxRects);
}

function dilateBinarySeparable(src: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const count = width * height;
  if (radius <= 0) return src.slice();
  const horiz = new Uint8Array(count);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    let sum = 0;
    const initEnd = Math.min(width - 1, radius);
    for (let x = 0; x <= initEnd; x += 1) sum += src[row + x]!;
    for (let x = 0; x < width; x += 1) {
      if (sum > 0) horiz[row + x] = 1;
      const outX = x - radius;
      if (outX >= 0) sum -= src[row + outX]!;
      const inX = x + radius + 1;
      if (inX < width) sum += src[row + inX]!;
    }
  }
  const out = new Uint8Array(count);
  for (let x = 0; x < width; x += 1) {
    let sum = 0;
    const initEnd = Math.min(height - 1, radius);
    for (let y = 0; y <= initEnd; y += 1) sum += horiz[y * width + x]!;
    for (let y = 0; y < height; y += 1) {
      if (sum > 0) out[y * width + x] = 1;
      const outY = y - radius;
      if (outY >= 0) sum -= horiz[outY * width + x]!;
      const inY = y + radius + 1;
      if (inY < height) sum += horiz[inY * width + x]!;
    }
  }
  return out;
}

function localLumaRange5x5(luma: Float32Array, width: number, height: number): Float32Array {
  const count = width * height;
  const hMin = new Float32Array(count);
  const hMax = new Float32Array(count);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.max(0, x - 2);
      const x1 = Math.min(width - 1, x + 2);
      let lo = luma[row + x0]!;
      let hi = lo;
      for (let k = x0 + 1; k <= x1; k += 1) {
        const v = luma[row + k]!;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      hMin[row + x] = lo;
      hMax[row + x] = hi;
    }
  }
  const range = new Float32Array(count);
  for (let y = 0; y < height; y += 1) {
    const y0 = Math.max(0, y - 2);
    const y1 = Math.min(height - 1, y + 2);
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      let lo = hMin[y0 * width + x]!;
      let hi = hMax[y0 * width + x]!;
      for (let ky = y0 + 1; ky <= y1; ky += 1) {
        const mn = hMin[ky * width + x]!;
        const mx = hMax[ky * width + x]!;
        if (mn < lo) lo = mn;
        if (mx > hi) hi = mx;
      }
      range[row + x] = hi - lo;
    }
  }
  return range;
}

function measureFlatPanelUniformityBytes(
  width: number,
  height: number,
  candBytes: Uint8Array,
  maskBytes: Uint8Array | null,
  maxPanels: number,
): readonly GeneralImageFlatPanelUniformity[] {
  if (maskBytes === null || maxPanels <= 0 || width < 16 || height < 16) return Object.freeze([]);
  const count = width * height;
  const luma = new Float32Array(count);
  const maskBin = new Uint8Array(count);
  let maskCount = 0;
  for (let i = 0, off = 0; i < count; i += 1, off += 4) {
    luma[i] = 0.2126 * candBytes[off]! + 0.7152 * candBytes[off + 1]! + 0.0722 * candBytes[off + 2]!;
    if (maskBytes[off + 3]! > 0) {
      maskBin[i] = 1;
      maskCount += 1;
    }
  }
  if (maskCount < 300) return Object.freeze([]);

  const lrange = localLumaRange5x5(luma, width, height);
  const outer20 = dilateBinarySeparable(maskBin, width, height, 20);
  const inner1 = dilateBinarySeparable(maskBin, width, height, 1);
  const flatOuter = new Uint8Array(count);
  const hardEdge = new Uint8Array(count);
  for (let i = 0; i < count; i += 1) {
    if (outer20[i] && !inner1[i] && lrange[i]! <= 5.0) flatOuter[i] = 1;
    if (lrange[i]! > 12.0) hardEdge[i] = 1;
  }
  // Exclude a 6 px skirt around strong structural edges so door bevels and panel seams are not mistaken for blotches.
  const nearHardEdge = dilateBinarySeparable(hardEdge, width, height, 6);

  const visitedOuter = new Uint8Array(count);
  const visitedInner = new Uint32Array(count);
  const queue = new Int32Array(count);
  const compPixels = new Int32Array(count);
  const rawReports: GeneralImageFlatPanelUniformity[] = [];
  let innerStamp = 1;

  for (let start = 0; start < count; start += 1) {
    if (!flatOuter[start] || visitedOuter[start]) continue;
    let head = 0;
    let tail = 0;
    visitedOuter[start] = 1;
    queue[tail++] = start;
    let surCount = 0;
    let surSum = 0;
    let surSqSum = 0;
    let srSum = 0;
    let sgSum = 0;
    let sbSum = 0;
    while (head < tail) {
      const cur = queue[head++]!;
      compPixels[surCount++] = cur;
      const v = luma[cur]!;
      surSum += v;
      surSqSum += v * v;
      const off = cur * 4;
      srSum += candBytes[off]!;
      sgSum += candBytes[off + 1]!;
      sbSum += candBytes[off + 2]!;
      const cx = cur % width;
      const cy = (cur - cx) / width;
      if (cx > 0 && flatOuter[cur - 1] && !visitedOuter[cur - 1]) { visitedOuter[cur - 1] = 1; queue[tail++] = cur - 1; }
      if (cx + 1 < width && flatOuter[cur + 1] && !visitedOuter[cur + 1]) { visitedOuter[cur + 1] = 1; queue[tail++] = cur + 1; }
      if (cy > 0 && flatOuter[cur - width] && !visitedOuter[cur - width]) { visitedOuter[cur - width] = 1; queue[tail++] = cur - width; }
      if (cy + 1 < height && flatOuter[cur + width] && !visitedOuter[cur + width]) { visitedOuter[cur + width] = 1; queue[tail++] = cur + width; }
    }
    if (surCount < 400) continue;
    const surMean = surSum / surCount;
    const surVar = Math.max(0, surSqSum / surCount - surMean * surMean);
    if (Math.sqrt(surVar) > 2.5) continue;
    const sr = srSum / surCount;
    const sg = sgSum / surCount;
    const sb = sbSum / surCount;

    // Seed BFS into adjacent smooth inside-mask pixels on the same flat surface (within 4 px of this surrounding panel).
    const stamp = innerStamp++;
    let inHead = 0;
    let inTail = 0;
    for (let k = 0; k < surCount; k += 1) {
      const idx = compPixels[k]!;
      const x = idx % width;
      const y = (idx - x) / width;
      for (let dy = -4; dy <= 4; dy += 2) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        const nRow = ny * width;
        for (let dx = -4; dx <= 4; dx += 2) {
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const nIdx = nRow + nx;
          if (visitedInner[nIdx] === stamp || !maskBin[nIdx] || nearHardEdge[nIdx] || lrange[nIdx]! > 7.0) continue;
          const noff = nIdx * 4;
          if (Math.abs(candBytes[noff]! - sr) <= 12 && Math.abs(candBytes[noff + 1]! - sg) <= 12 && Math.abs(candBytes[noff + 2]! - sb) <= 12) {
            visitedInner[nIdx] = stamp;
            queue[inTail++] = nIdx;
          }
        }
      }
    }
    if (inTail < 16) continue;

    let inCount = 0;
    let inSum = 0;
    let inSqSum = 0;
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    while (inHead < inTail) {
      const cur = queue[inHead++]!;
      inCount += 1;
      const v = luma[cur]!;
      inSum += v;
      inSqSum += v * v;
      const cx = cur % width;
      const cy = (cur - cx) / width;
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;
      const tryPush = (nIdx: number) => {
        if (visitedInner[nIdx] === stamp || !maskBin[nIdx] || nearHardEdge[nIdx] || lrange[nIdx]! > 7.0) return;
        const noff = nIdx * 4;
        if (Math.abs(candBytes[noff]! - sr) <= 12 && Math.abs(candBytes[noff + 1]! - sg) <= 12 && Math.abs(candBytes[noff + 2]! - sb) <= 12) {
          visitedInner[nIdx] = stamp;
          queue[inTail++] = nIdx;
        }
      };
      if (cx > 0) tryPush(cur - 1);
      if (cx + 1 < width) tryPush(cur + 1);
      if (cy > 0) tryPush(cur - width);
      if (cy + 1 < height) tryPush(cur + width);
    }
    if (inCount < 300 || maxX < minX || maxY < minY) continue;

    const inMean = inSum / inCount;
    const inVar = Math.max(0, inSqSum / inCount - inMean * inMean);
    const varianceRatio = inVar / Math.max(surVar, 0.25);
    const meanLumaShift = inMean - surMean;
    const uneven = (varianceRatio >= 4.0 && inVar >= 1.5 && Math.abs(meanLumaShift) >= 2.0)
      || (varianceRatio >= 6.0 && inVar >= 2.0)
      || (Math.abs(meanLumaShift) >= 2.5 && varianceRatio >= 2.5 && inVar >= 1.2)
      || (Math.abs(meanLumaShift) >= 3.5 && inVar >= 1.0);
    rawReports.push(Object.freeze({
      bbox: Object.freeze({ x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }),
      surroundPixels: surCount,
      insidePixels: inCount,
      surroundMeanLuma: Math.round(surMean * 100) / 100,
      insideMeanLuma: Math.round(inMean * 100) / 100,
      surroundVariance: Math.round(surVar * 1000) / 1000,
      insideVariance: Math.round(inVar * 1000) / 1000,
      varianceRatio: Math.round(varianceRatio * 100) / 100,
      meanLumaShift: Math.round(meanLumaShift * 100) / 100,
      uneven,
    }));
  }

  // Deduplicate panels where multiple surrounding strips reached the same cleaned interior box; keep the strongest surrounding evidence.
  rawReports.sort((a, b) => Number(b.uneven) - Number(a.uneven) || (b.varianceRatio + Math.abs(b.meanLumaShift)) - (a.varianceRatio + Math.abs(a.meanLumaShift)) || b.surroundPixels - a.surroundPixels);
  const deduped: GeneralImageFlatPanelUniformity[] = [];
  for (const item of rawReports) {
    const duplicate = deduped.some(prev => {
      const ix0 = Math.max(prev.bbox.x, item.bbox.x);
      const iy0 = Math.max(prev.bbox.y, item.bbox.y);
      const ix1 = Math.min(prev.bbox.x + prev.bbox.width, item.bbox.x + item.bbox.width);
      const iy1 = Math.min(prev.bbox.y + prev.bbox.height, item.bbox.y + item.bbox.height);
      if (ix1 <= ix0 || iy1 <= iy0) return false;
      const inter = (ix1 - ix0) * (iy1 - iy0);
      const minArea = Math.min(prev.bbox.width * prev.bbox.height, item.bbox.width * item.bbox.height);
      return inter / Math.max(minArea, 1) >= 0.7;
    });
    if (!duplicate) deduped.push(item);
    if (deduped.length >= maxPanels) break;
  }
  return Object.freeze(deduped);
}

/**
 * Compares luminance variance inside cleaned masked areas against immediately surrounding smooth flat panels,
 * surfacing subtle grey drop-shadow unevenness or tonal patching for critic review.
 */
export function measureGeneralImageFlatPanelUniformity(
  candidate: GeneralImagePixels,
  mask: GeneralImagePixels | null,
  maxPanels = 3,
): readonly GeneralImageFlatPanelUniformity[] {
  if (mask === null || candidate.width !== mask.width || candidate.height !== mask.height) return Object.freeze([]);
  const candBytes = decodeGeneralImagePixels(candidate);
  const maskBytes = decodeGeneralImagePixels(mask);
  if (!candBytes || !maskBytes) return Object.freeze([]);
  return measureFlatPanelUniformityBytes(candidate.width, candidate.height, candBytes, maskBytes, maxPanels);
}

const PANE_GRID_SIDE = 16;
const PANE_GRID_LEN = PANE_GRID_SIDE * PANE_GRID_SIDE;

function measurePaneStreakRepetitionBytes(
  width: number,
  height: number,
  srcBytes: Uint8Array,
  candBytes: Uint8Array,
  maskBytes: Uint8Array | null,
): GeneralImagePaneStreakRepetition | null {
  if (maskBytes === null || width < 32 || height < 32) return null;
  const stride = width * height > 262_144 ? Math.max(2, Math.ceil(Math.sqrt((width * height) / 262_144))) : 1;
  const sw = Math.max(1, Math.ceil(width / stride));
  const sh = Math.max(1, Math.ceil(height / stride));
  const grid = new Uint8Array(sw * sh);
  for (let sy = 0; sy < sh; sy += 1) {
    const y = Math.min(height - 1, sy * stride);
    const srcRow = y * width;
    const gRow = sy * sw;
    for (let sx = 0; sx < sw; sx += 1) {
      const x = Math.min(width - 1, sx * stride);
      if (maskBytes[(srcRow + x) * 4 + 3]! > 0) grid[gRow + sx] = 1;
    }
  }

  const visited = new Uint8Array(sw * sh);
  const queue = new Int32Array(sw * sh);
  const panes: GeneralImageInspectionRect[] = [];
  for (let i = 0; i < sw * sh; i += 1) {
    if (!grid[i] || visited[i]) continue;
    let head = 0;
    let tail = 0;
    visited[i] = 1;
    queue[tail++] = i;
    let minX = sw, maxX = -1, minY = sh, maxY = -1;
    let count = 0;
    while (head < tail) {
      const cur = queue[head++]!;
      const cx = cur % sw;
      const cy = (cur - cx) / sw;
      count += 1;
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;
      if (cx > 0 && grid[cur - 1] && !visited[cur - 1]) { visited[cur - 1] = 1; queue[tail++] = cur - 1; }
      if (cx + 1 < sw && grid[cur + 1] && !visited[cur + 1]) { visited[cur + 1] = 1; queue[tail++] = cur + 1; }
      if (cy > 0 && grid[cur - sw] && !visited[cur - sw]) { visited[cur - sw] = 1; queue[tail++] = cur - sw; }
      if (cy + 1 < sh && grid[cur + sw] && !visited[cur + sw]) { visited[cur + sw] = 1; queue[tail++] = cur + sw; }
    }
    const area = count * stride * stride;
    const x0 = minX * stride;
    const y0 = minY * stride;
    const x1 = Math.min(width, (maxX + 1) * stride);
    const y1 = Math.min(height, (maxY + 1) * stride);
    const bw = x1 - x0;
    const bh = y1 - y0;
    if (area >= 300 && bw >= 12 && bh >= 16) {
      panes.push(Object.freeze({ x: x0, y: y0, width: bw, height: bh }));
    }
  }
  // Only meaningful on multi-pane glass banks (at least 4 separate pane components).
  if (panes.length < 4) return null;

  const active: Array<{ readonly box: GeneralImageInspectionRect; readonly vec: Float32Array; readonly posMean: number }> = [];
  let hazyPaneCount = 0;
  let totalPosMeanSum = 0;
  let totalSignedMeanSum = 0;

  for (const box of panes) {
    const posGrid = new Float32Array(PANE_GRID_LEN);
    let posSum = 0;
    let posSqSum = 0;
    let signedSum = 0;
    let validCells = 0;
    for (let gy = 0; gy < PANE_GRID_SIDE; gy += 1) {
      const py = box.y + Math.min(box.height - 1, Math.floor((gy * (box.height - 1)) / (PANE_GRID_SIDE - 1)));
      const row = py * width;
      for (let gx = 0; gx < PANE_GRID_SIDE; gx += 1) {
        const px = box.x + Math.min(box.width - 1, Math.floor((gx * (box.width - 1)) / (PANE_GRID_SIDE - 1)));
        const off = (row + px) * 4;
        if (maskBytes[off + 3]! === 0) continue;
        const lSrc = 0.2126 * srcBytes[off]! + 0.7152 * srcBytes[off + 1]! + 0.0722 * srcBytes[off + 2]!;
        const lCand = 0.2126 * candBytes[off]! + 0.7152 * candBytes[off + 1]! + 0.0722 * candBytes[off + 2]!;
        const dl = lCand - lSrc;
        const pos = dl > 0 ? dl : 0;
        posGrid[gy * PANE_GRID_SIDE + gx] = pos;
        posSum += pos;
        posSqSum += pos * pos;
        signedSum += dl;
        validCells += 1;
      }
    }
    if (validCells < 16) continue;
    const posMean = posSum / PANE_GRID_LEN;
    const signedMean = signedSum / validCells;
    const posVar = Math.max(0, posSqSum / PANE_GRID_LEN - posMean * posMean);
    const posStd = Math.sqrt(posVar);
    totalPosMeanSum += posMean;
    totalSignedMeanSum += signedMean;
    if (posMean >= 6.0 && signedMean >= 3.0) hazyPaneCount += 1;
    if (posMean >= 2.0 && posStd >= 2.0) {
      const vec = new Float32Array(PANE_GRID_LEN);
      let normSq = 0;
      for (let k = 0; k < PANE_GRID_LEN; k += 1) {
        const centered = posGrid[k]! - posMean;
        vec[k] = centered;
        normSq += centered * centered;
      }
      const norm = Math.sqrt(normSq);
      if (norm > 1e-5) {
        for (let k = 0; k < PANE_GRID_LEN; k += 1) vec[k] = vec[k]! / norm;
        active.push({ box, vec, posMean });
      }
    }
  }

  const paneCount = panes.length;
  const meanPositiveBrightening = totalPosMeanSum / paneCount;
  const meanSignedLumaDelta = totalSignedMeanSum / paneCount;
  const uniformHaze = hazyPaneCount >= 4 && hazyPaneCount / paneCount >= 0.5 && meanSignedLumaDelta >= 3.0;

  let meanPairwiseCorrelation = 0;
  let medianBestMatchCorrelation = 0;
  let highCorrelationPairShare = 0;
  const exampleBoxes: GeneralImageInspectionRect[] = [];

  if (active.length >= 4) {
    const n = active.length;
    const best = new Float64Array(n).fill(-1);
    const rowSum = new Float64Array(n);
    let pairSum = 0;
    let highPairs = 0;
    let totalPairs = 0;
    for (let i = 0; i < n; i += 1) {
      const vi = active[i]!.vec;
      for (let j = i + 1; j < n; j += 1) {
        const vj = active[j]!.vec;
        let dot = 0;
        for (let k = 0; k < PANE_GRID_LEN; k += 1) dot += vi[k]! * vj[k]!;
        pairSum += dot;
        totalPairs += 1;
        if (dot >= 0.5) highPairs += 1;
        rowSum[i] = rowSum[i]! + dot;
        rowSum[j] = rowSum[j]! + dot;
        if (dot > best[i]!) best[i] = dot;
        if (dot > best[j]!) best[j] = dot;
      }
    }
    meanPairwiseCorrelation = totalPairs > 0 ? pairSum / totalPairs : 0;
    highCorrelationPairShare = totalPairs > 0 ? highPairs / totalPairs : 0;
    const sortedBest = Array.from(best).sort((a, b) => a - b);
    const mid = Math.floor(sortedBest.length / 2);
    medianBestMatchCorrelation = sortedBest.length % 2 === 1
      ? sortedBest[mid]!
      : (sortedBest[mid - 1]! + sortedBest[mid]!) / 2;

    const ranked = active
      .map((entry, idx) => ({ box: entry.box, score: rowSum[idx]! / Math.max(1, n - 1) }))
      .sort((a, b) => b.score - a.score);
    for (const item of ranked.slice(0, 3)) exampleBoxes.push(item.box);
  } else if (uniformHaze) {
    for (const box of panes.slice(0, 3)) exampleBoxes.push(box);
  }

  const repeatedStreaks = active.length >= 4
    && active.length / paneCount >= 0.25
    && ((meanPairwiseCorrelation >= 0.24 && medianBestMatchCorrelation >= 0.55)
      || (meanPairwiseCorrelation >= 0.18 && highCorrelationPairShare >= 0.20));
  const repeated = repeatedStreaks || uniformHaze;
  const round3 = (value: number) => Math.round(value * 1000) / 1000;
  const round2 = (value: number) => Math.round(value * 100) / 100;

  return Object.freeze({
    paneCount,
    brightenedPaneCount: active.length,
    hazyPaneCount,
    meanPairwiseCorrelation: round3(meanPairwiseCorrelation),
    medianBestMatchCorrelation: round3(medianBestMatchCorrelation),
    highCorrelationPairShare: round3(highCorrelationPairShare),
    meanPositiveBrightening: round2(meanPositiveBrightening),
    meanSignedLumaDelta: round2(meanSignedLumaDelta),
    repeated,
    uniformHaze,
    exampleBoxes: Object.freeze(exampleBoxes),
  });
}

/**
 * Measures normalized cross-correlation of positive luminance brightening residuals across multi-pane masks
 * to flag repeated diagonal milky streaks or uniform haze for critic evidence while allowing recessed darkening
 * and subtle non-repeating edge reflections.
 */
export function measureGeneralImagePaneStreakRepetition(
  source: GeneralImagePixels,
  candidate: GeneralImagePixels,
  mask: GeneralImagePixels | null,
): GeneralImagePaneStreakRepetition | null {
  if (mask === null || source.width !== candidate.width || source.height !== candidate.height || mask.width !== source.width || mask.height !== source.height) return null;
  const srcBytes = decodeGeneralImagePixels(source);
  const candBytes = decodeGeneralImagePixels(candidate);
  const maskBytes = decodeGeneralImagePixels(mask);
  if (!srcBytes || !candBytes || !maskBytes) return null;
  return measurePaneStreakRepetitionBytes(source.width, source.height, srcBytes, candBytes, maskBytes);
}

const FLAT_PANEL_ZOOM_MIN_FRAME_DIM = 800;

/** Builds a tight 2x-zoomed native crop (at most half the frame per side) centred on a flat panel. */
function flatPanelZoomCropRect(box: GeneralImageInspectionRect, width: number, height: number): GeneralImageInspectionRect {
  const maxW = Math.min(width, MAX_FINDING_CROP, Math.max(MIN_FINDING_CROP, Math.floor(width / 2)));
  const maxH = Math.min(height, MAX_FINDING_CROP, Math.max(MIN_FINDING_CROP, Math.floor(height / 2)));
  const cropW = Math.min(maxW, Math.max(MIN_FINDING_CROP, box.width + 64));
  const cropH = Math.min(maxH, Math.max(MIN_FINDING_CROP, box.height + 64));
  const x = Math.max(0, Math.min(width - cropW, Math.round(box.x + box.width / 2 - cropW / 2)));
  const y = Math.max(0, Math.min(height - cropH, Math.round(box.y + box.height / 2 - cropH / 2)));
  return Object.freeze({ x, y, width: cropW, height: cropH });
}

/**
 * Selects up to `maxRects` 100% native target crop rects (primary, lowest-delta, and highest-delta components when
 * masked, or changed-extent crops when unmasked) and computes exact per-crop and aggregate target change measurements.
 */
export function generalImageTargetCropEvidence(
  source: GeneralImagePixels,
  candidate: GeneralImagePixels,
  mask: GeneralImagePixels | null,
  maxRects = 3,
): GeneralImageTargetCropEvidence | null {
  if (maxRects <= 0 || source.width < 1 || source.height < 1 || source.width !== candidate.width || source.height !== candidate.height || (mask !== null && (mask.width !== source.width || mask.height !== source.height))) return null;
  const srcBytes = decodeGeneralImagePixels(source);
  const candBytes = decodeGeneralImagePixels(candidate);
  const maskBytes = mask ? decodeGeneralImagePixels(mask) : null;
  if (!srcBytes || !candBytes || (mask !== null && !maskBytes)) return null;
  const { width, height } = source;
  const flatPanelUniformity = measureFlatPanelUniformityBytes(width, height, candBytes, maskBytes, 3);
  const paneStreakRepetition = measurePaneStreakRepetitionBytes(width, height, srcBytes, candBytes, maskBytes);
  let rects = selectTargetCropRects(width, height, srcBytes, candBytes, maskBytes, maxRects);
  const unevenPanels = flatPanelUniformity.filter(panel => panel.uneven);
  const isLargePhoto = Math.max(width, height) >= FLAT_PANEL_ZOOM_MIN_FRAME_DIM && Math.min(width, height) >= 512;
  const zoomCandidatePanels = unevenPanels.length > 0 ? unevenPanels : (isLargePhoto ? flatPanelUniformity.slice(0, 1) : []);
  if (zoomCandidatePanels.length > 0) {
    if (isLargePhoto) {
      // On 1000 px photos, place a tight 2x-zoomed flat-panel crop ahead of wider 512 px crops so auto-evidence deduplication keeps it.
      const zoomMaxW = Math.floor(width / 2);
      const zoomMaxH = Math.floor(height / 2);
      const zoomedPanels: GeneralImageInspectionRect[] = [];
      for (const panel of zoomCandidatePanels) {
        const alreadyZoomed = rects.some(existing => existing.width <= zoomMaxW && existing.height <= zoomMaxH && generalImageRectContains(existing, panel.bbox))
          || zoomedPanels.some(existing => generalImageRectContains(existing, panel.bbox));
        if (!alreadyZoomed && zoomedPanels.length < Math.min(2, maxRects)) {
          zoomedPanels.push(flatPanelZoomCropRect(panel.bbox, width, height));
        }
      }
      if (zoomedPanels.length > 0) {
        rects = Object.freeze([...zoomedPanels, ...rects].slice(0, maxRects));
      }
    } else if (unevenPanels.length > 0 && rects.length < maxRects) {
      const extraBoxes = unevenPanels
        .map(panel => panel.bbox)
        .filter(box => !rects.some(existing => generalImageRectContains(existing, box)));
      if (extraBoxes.length > 0) {
        rects = generalImageCoveringRects([...rects, ...extraBoxes], width, height, maxRects);
      }
    }
  }
  if (paneStreakRepetition?.repeated && paneStreakRepetition.exampleBoxes.length > 0 && rects.length < maxRects) {
    const extraBoxes = paneStreakRepetition.exampleBoxes
      .filter(box => !rects.some(existing => generalImageRectContains(existing, box)));
    if (extraBoxes.length > 0) {
      rects = generalImageCoveringRects([...rects, ...extraBoxes], width, height, maxRects);
    }
  }
  const crops = Object.freeze(rects.map(rect => Object.freeze({
    rect: Object.freeze({ ...rect }),
    ...measureRectTargetChange(width, srcBytes, candBytes, maskBytes, rect),
  })));
  const aggregate = measureRectTargetChange(width, srcBytes, candBytes, maskBytes, { x: 0, y: 0, width, height });
  return Object.freeze({ rects: Object.freeze(rects), crops, aggregate, flatPanelUniformity, paneStreakRepetition });
}

type CropPreviewFactory = (
  pixels: GeneralImagePixels,
  assetId: string,
  role: 'source' | 'candidate',
  rect: GeneralImageInspectionRect,
) => Promise<GeneralImagePreview>;

/** Builds adjacent 100% source and candidate crop previews side by side for every selected target rect. */
export async function createGeneralImageTargetCropPairs(
  source: Readonly<{ id: string; pixels: GeneralImagePixels }>,
  candidate: Readonly<{ id: string; pixels: GeneralImagePixels }>,
  rects: readonly GeneralImageInspectionRect[],
  createCrop: CropPreviewFactory = createGeneralImagePreviewCrop,
): Promise<readonly GeneralImagePreview[]> {
  if (rects.length === 0) return Object.freeze([]);
  const previews = await Promise.all(rects.flatMap(({ x, y, width, height }) => {
    // Preservation labels belong in critic feedback. Crop previews carry only geometry.
    const rect = { x, y, width, height };
    return [
      createCrop(source.pixels, source.id, 'source', rect),
      createCrop(candidate.pixels, candidate.id, 'candidate', rect),
    ];
  }));
  return Object.freeze(previews);
}

/** Formats aggregate and per-target-crop change measurements as factual critic evidence lines. */
export function formatGeneralImageTargetCropEvidence(evidence: GeneralImageTargetCropEvidence): string {
  const pct = (count: number, total: number) => total > 0 ? `${((count / total) * 100).toFixed(1)}%` : '0.0%';
  const fmtLuma = (value: number) => `${value >= 0 ? '+' : ''}${value.toFixed(1)}`;
  const agg = evidence.aggregate;
  const lines = [
    `Target change measurement: targetPixels=${agg.targetPixels}, meanAbsDelta=${agg.meanAbsoluteDelta.toFixed(2)}/255, changed=${pct(agg.changedPixels, agg.targetPixels)}, changedGt5=${pct(agg.changedPixelsGt5, agg.targetPixels)}, meanLumaDelta=${fmtLuma(agg.meanLumaDelta)}.`,
  ];
  for (const crop of evidence.crops) {
    const r = crop.rect;
    lines.push(
      `Target crop [x=${r.x},y=${r.y},w=${r.width},h=${r.height}]: targetPixels=${crop.targetPixels}, meanAbsDelta=${crop.meanAbsoluteDelta.toFixed(2)}/255, changed=${pct(crop.changedPixels, crop.targetPixels)}, changedGt5=${pct(crop.changedPixelsGt5, crop.targetPixels)}, meanLumaDelta=${fmtLuma(crop.meanLumaDelta)}.`,
    );
  }
  const reportedPanels = evidence.flatPanelUniformity.filter(panel => panel.uneven);
  const panelList = reportedPanels.length > 0 ? reportedPanels : evidence.flatPanelUniformity.slice(0, 1);
  for (const panel of panelList) {
    const b = panel.bbox;
    lines.push(
      `Flat-panel uniformity [x=${b.x},y=${b.y},w=${b.width},h=${b.height}]: insideVar=${panel.insideVariance.toFixed(2)}, surroundVar=${panel.surroundVariance.toFixed(2)} (ratio=${panel.varianceRatio.toFixed(2)}x), meanLumaShift=${fmtLuma(panel.meanLumaShift)}, status=${panel.uneven ? 'uneven' : 'uniform'}.`,
    );
  }
  if (evidence.paneStreakRepetition !== null) {
    const streak = evidence.paneStreakRepetition;
    const status = streak.repeated
      ? (streak.uniformHaze && streak.meanPairwiseCorrelation < 0.25 ? 'uniform-haze' : 'repeated')
      : 'varied';
    const boxes = streak.exampleBoxes.map(b => `[x=${b.x},y=${b.y},w=${b.width},h=${b.height}]`).join(', ');
    lines.push(
      `Glass streak repetition: panes=${streak.paneCount}, brightened=${streak.brightenedPaneCount}, meanCorr=${streak.meanPairwiseCorrelation.toFixed(2)}, medianBestCorr=${streak.medianBestMatchCorrelation.toFixed(2)}, highPairShare=${(streak.highCorrelationPairShare * 100).toFixed(1)}%, meanBrightening=+${streak.meanPositiveBrightening.toFixed(1)}, meanLumaDelta=${fmtLuma(streak.meanSignedLumaDelta)}, status=${status}${boxes ? ` (example panes ${boxes})` : ''}.`,
    );
  }
  return lines.join('\n');
}
