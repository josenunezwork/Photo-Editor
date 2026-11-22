import { isDeepStrictEqual } from 'node:util';
import type { RegisteredOutputMaskCoverage } from './maskCoveragePlanning';
import { measureMaskBoundaryDiagnostics, type MaskBoundaryDiagnostics } from './maskBoundaryDiagnostics';
import {
  GENERAL_IMAGE_PARTIAL_APPLICATION_SCHEMA,
  type PartialApplicationDiagnostics,
  type PartialApplicationFindingKind,
  type PartialApplicationNormalizedBox,
} from '@/lib/automation/generalImage/partialApplicationDiagnostics';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text, sha256Bytes } from '@/lib/automation/core/digest';
import { verifyGeneralImageQualityReviewContext } from '@/lib/automation/generalImage/qualityEvidenceProtocol';
import type { GeneralImageQualityReviewContext } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { createGeneralImagePreview, createGeneralImagePreviewCrop, measureGeneralImageCandidate, measureGeneralImageVerifiedFacts, decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PREVIEW_EDGE, type GeneralImageAsset, type GeneralImageInspectionRect, type GeneralImageModelRequest, type GeneralImagePixels, type GeneralImagePreview } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_WORKING_REVIEW_MAX_PREVIEWS } from '@/lib/automation/generalImage/workingInputTypes';

export interface VerifiedContinuationReview { readonly kind: 'accepted-current' | 'reviewed-repair' | 'reviewed-local-integration' | 'accepted-current-region'; readonly assetId: 'working-parent'; readonly width: number; readonly height: number; readonly parentPixelDigest: string; readonly contextDigest: string }
export interface VerifiedWorkingInputParent { readonly pixels: GeneralImagePixels; readonly binding: Readonly<{ taskId: string; intentEpoch: number; childOutputId: string; parentOutputId: string; kind: VerifiedContinuationReview['kind']; scopeDigest: string; sourceSha256: string; protectionMaskSha256: string | null; parentPixelDigest: string }> }
interface ReviewProperty { readonly value: unknown; readonly enumerable: boolean }
interface VerifiedContinuationRecord { readonly context: VerifiedContinuationReview; readonly snapshot: ReadonlyMap<PropertyKey, ReviewProperty> }
const verifiedContinuations = new WeakMap<GeneralImageModelRequest, VerifiedContinuationRecord>();
export interface VerifiedMaskBoundaryReview {
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly viewSetDigest: string;
  readonly diagnostics: MaskBoundaryDiagnostics;
}
interface VerifiedBoundaryRecord {
  readonly context: VerifiedMaskBoundaryReview;
  readonly snapshot: ReadonlyMap<PropertyKey, ReviewProperty>;
  readonly current: () => boolean;
}
const verifiedBoundaries = new WeakMap<GeneralImageModelRequest, VerifiedBoundaryRecord>();
export interface VerifiedMaskCoverageReview extends RegisteredOutputMaskCoverage {
  readonly viewSetDigest: string;
}
interface VerifiedCoverageRecord {
  readonly context: VerifiedMaskCoverageReview;
  readonly snapshot: ReadonlyMap<PropertyKey, ReviewProperty>;
  readonly current: () => boolean;
}
const verifiedCoverage = new WeakMap<GeneralImageModelRequest, VerifiedCoverageRecord>();
export interface RegisteredOutputPartialApplication {
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly outputId: string;
  readonly sourceSha256: string;
  readonly candidatePixelDigest: string;
  readonly protectionMaskSha256: string | null;
  readonly scopeDigest: string;
  readonly effectiveMaskSha256: string | null;
  readonly diagnostics: PartialApplicationDiagnostics;
}
export interface VerifiedPartialApplicationFinding {
  readonly findingId: string;
  readonly kind: PartialApplicationFindingKind;
  readonly pixelCount: number;
  readonly bbox: GeneralImageInspectionRect;
  readonly normalizedBbox: PartialApplicationNormalizedBox;
  readonly cropRect: GeneralImageInspectionRect;
  readonly meanCandidateDelta: number;
  readonly meanSourceToRefDelta: number;
  readonly meanCandidateToChangedDelta: number;
  readonly recommendedCategory: 'local-edit' | 'matte-edge';
  readonly recommendedViewIds: readonly string[];
}
export interface VerifiedPartialApplicationReview {
  readonly schema: 'partial-application-review-v1';
  readonly advisoryOnly: true;
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly outputId: string | null;
  readonly viewSetDigest: string;
  readonly width: number;
  readonly height: number;
  readonly changedPixelCount: number;
  readonly filledHullPixelCount: number;
  readonly effectiveMaskActivePixels: number | null;
  readonly enclosedIslandCount: number;
  readonly enclosedIslandPixels: number;
  readonly boundaryFringeCount: number;
  readonly boundaryFringePixels: number;
  readonly surfacedFindings: readonly VerifiedPartialApplicationFinding[];
  readonly recommendedCropRects: readonly GeneralImageInspectionRect[];
}
interface VerifiedPartialApplicationRecord {
  readonly context: VerifiedPartialApplicationReview;
  readonly snapshot: ReadonlyMap<PropertyKey, ReviewProperty>;
  readonly current: () => boolean;
}
const verifiedPartialApplications = new WeakMap<GeneralImageModelRequest, VerifiedPartialApplicationRecord>();
export interface OverlayPlateEvidence {
  readonly platesRecovered: number;
  readonly restoreApplied: boolean;
  readonly hasDropShadow: boolean;
  readonly plateRects: readonly GeneralImageInspectionRect[];
  readonly flatPanelRects?: readonly GeneralImageInspectionRect[];
}
export interface RegisteredOutputOverlayPlates {
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly outputId: string | null;
  readonly sourceSha256: string;
  readonly candidatePixelDigest: string;
  readonly width: number;
  readonly height: number;
  readonly evidence: OverlayPlateEvidence;
}
export interface VerifiedOverlayPlateReview {
  readonly schema: 'overlay-plate-review-v1';
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly outputId: string | null;
  readonly width: number;
  readonly height: number;
  readonly platesRecovered: number;
  readonly restoreApplied: boolean;
  readonly hasDropShadow: boolean;
  readonly plateRects: readonly GeneralImageInspectionRect[];
  readonly flatPanelRects?: readonly GeneralImageInspectionRect[];
}
interface VerifiedOverlayPlateRecord {
  readonly context: VerifiedOverlayPlateReview;
  readonly snapshot: ReadonlyMap<PropertyKey, ReviewProperty>;
  readonly current: () => boolean;
}
const verifiedOverlayPlates = new WeakMap<GeneralImageModelRequest, VerifiedOverlayPlateRecord>();

function resolvePartialApplicationFindings(
  diagnostics: PartialApplicationDiagnostics,
  quality: GeneralImageQualityReviewContext,
): readonly VerifiedPartialApplicationFinding[] {
  const pairedViews = quality.views.filter(view =>
    view.kind !== 'sheet-triage'
    && quality.views.some(peer => peer.role !== view.role && peer.kind !== 'sheet-triage' && JSON.stringify(peer.sourceRect) === JSON.stringify(view.sourceRect)),
  );
  if (pairedViews.length === 0) return Object.freeze([]);
  const fullSource = pairedViews.find(view => view.role === 'source' && view.kind === 'individual-full');
  const fullCandidate = pairedViews.find(view => view.role === 'candidate' && view.kind === 'individual-full');
  const detailSources = pairedViews.filter(view => view.role === 'source' && view.kind === 'native-detail' && view.sourceRect !== null);
  const findings: VerifiedPartialApplicationFinding[] = [];
  for (const item of diagnostics.surfacedFindings) {
    let viewIds: readonly string[] | null = null;
    for (const sourceDetail of detailSources) {
      const rect = sourceDetail.sourceRect!;
      const peer = pairedViews.find(view => view.role === 'candidate' && view.kind === 'native-detail' && JSON.stringify(view.sourceRect) === JSON.stringify(rect));
      if (!peer) continue;
      const boxLeft = item.normalizedBbox.x * quality.sourceWidth;
      const boxTop = item.normalizedBbox.y * quality.sourceHeight;
      const boxRight = (item.normalizedBbox.x + item.normalizedBbox.width) * quality.sourceWidth;
      const boxBottom = (item.normalizedBbox.y + item.normalizedBbox.height) * quality.sourceHeight;
      if (rect.x - boxLeft <= 0.25 && rect.y - boxTop <= 0.25 && boxRight - (rect.x + rect.width) <= 0.25 && boxBottom - (rect.y + rect.height) <= 0.25) {
        viewIds = Object.freeze([sourceDetail.viewId, peer.viewId]);
        break;
      }
    }
    if (!viewIds && fullSource && fullCandidate) {
      viewIds = Object.freeze([fullSource.viewId, fullCandidate.viewId]);
    }
    if (!viewIds) continue;
    findings.push(Object.freeze({
      findingId: item.id,
      kind: item.kind,
      pixelCount: item.pixelCount,
      bbox: item.bbox,
      normalizedBbox: item.normalizedBbox,
      cropRect: item.cropRect,
      meanCandidateDelta: item.meanCandidateDelta,
      meanSourceToRefDelta: item.meanSourceToRefDelta,
      meanCandidateToChangedDelta: item.meanCandidateToChangedDelta,
      recommendedCategory: item.kind === 'enclosed-unchanged-island' ? 'local-edit' : 'matte-edge',
      recommendedViewIds: viewIds,
    }));
  }
  return Object.freeze(findings);
}

function buildPartialApplicationReviewContext(
  request: GeneralImageModelRequest,
  diagnostics: PartialApplicationDiagnostics,
  outputId: string | null,
): VerifiedPartialApplicationReview | null {
  const quality = request.qualityEvidence;
  if (!quality || diagnostics.schema !== GENERAL_IMAGE_PARTIAL_APPLICATION_SCHEMA || diagnostics.advisoryOnly !== true
    || diagnostics.width !== quality.sourceWidth || diagnostics.height !== quality.sourceHeight) return null;
  const surfacedFindings = resolvePartialApplicationFindings(diagnostics, quality);
  return JSON.parse(canonicalStableJson({
    schema: 'partial-application-review-v1',
    advisoryOnly: true,
    taskId: request.taskId,
    intentEpoch: request.intentEpoch,
    outputId,
    viewSetDigest: quality.viewSetDigest,
    width: diagnostics.width,
    height: diagnostics.height,
    changedPixelCount: diagnostics.changedPixelCount,
    filledHullPixelCount: diagnostics.filledHullPixelCount,
    effectiveMaskActivePixels: diagnostics.effectiveMaskActivePixels,
    enclosedIslandCount: diagnostics.enclosedIslandCount,
    enclosedIslandPixels: diagnostics.enclosedIslandPixels,
    boundaryFringeCount: diagnostics.boundaryFringeCount,
    boundaryFringePixels: diagnostics.boundaryFringePixels,
    surfacedFindings,
    recommendedCropRects: diagnostics.recommendedCropRects,
  }, { maxDepth: 8, maxNodes: 1000, maxStringCodeUnits: 32_768, maxUtf8Bytes: 32_768 }));
}

export function bindVerifiedPartialApplicationReview(request: GeneralImageModelRequest, record: RegisteredOutputPartialApplication, isCurrent: () => boolean): boolean {
  try {
    const boundary = getVerifiedMaskBoundaryReview(request);
    if (!isCurrent() || request.role !== 'critic' || !request.shareEvidence || !request.qualityEvidence
      || record.taskId !== request.taskId || record.intentEpoch !== request.intentEpoch
      || (boundary
        ? boundary.viewSetDigest !== request.qualityEvidence.viewSetDigest
          || record.sourceSha256 !== boundary.diagnostics.binding.sourceRgbaSha256
          || record.candidatePixelDigest !== boundary.diagnostics.binding.candidateRgbaSha256
          || record.protectionMaskSha256 !== boundary.diagnostics.binding.maskRgbaSha256
        : record.sourceSha256 !== request.qualityEvidence.sourceSha256
          || record.candidatePixelDigest !== request.qualityEvidence.candidateSha256)) return false;
    const context = buildPartialApplicationReviewContext(request, record.diagnostics, record.outputId);
    if (!context) return false;
    freezeReviewGraph(context);
    freezeReviewGraph(request);
    const current = (): boolean => {
      try { return isCurrent() && getVerifiedMaskBoundaryReview(request) === boundary; }
      catch { return false; }
    };
    if (!current()) return false;
    verifiedPartialApplications.set(request, { context, snapshot: reviewSnapshot(request), current });
    return true;
  } catch { return false; }
}

export function getVerifiedPartialApplicationReview(request: GeneralImageModelRequest): VerifiedPartialApplicationReview | null {
  const record = verifiedPartialApplications.get(request);
  return record && record.current() && matchesReviewSnapshot(request, record.snapshot, false) ? record.context : null;
}
export function bindVerifiedOverlayPlateReview(request: GeneralImageModelRequest, record: RegisteredOutputOverlayPlates, isCurrent: () => boolean): boolean {
  try {
    const flatPanelRects = record.evidence.flatPanelRects ?? [];
    if (!isCurrent() || request.role !== 'critic' || !request.shareEvidence
      || record.taskId !== request.taskId || record.intentEpoch !== request.intentEpoch
      || record.width < 1 || record.height < 1 || (record.evidence.plateRects.length === 0 && flatPanelRects.length === 0)) return false;
    if (request.qualityEvidence && (request.qualityEvidence.sourceWidth !== record.width || request.qualityEvidence.sourceHeight !== record.height || request.qualityEvidence.candidateSha256 !== record.candidatePixelDigest)) return false;
    const context: VerifiedOverlayPlateReview = JSON.parse(canonicalStableJson({
      schema: 'overlay-plate-review-v1',
      taskId: record.taskId,
      intentEpoch: record.intentEpoch,
      outputId: record.outputId,
      width: record.width,
      height: record.height,
      platesRecovered: record.evidence.platesRecovered,
      restoreApplied: record.evidence.restoreApplied,
      hasDropShadow: record.evidence.hasDropShadow,
      plateRects: record.evidence.plateRects,
      ...(flatPanelRects.length > 0 ? { flatPanelRects } : {}),
    }, { maxDepth: 8, maxNodes: 500, maxStringCodeUnits: 16_384, maxUtf8Bytes: 16_384 }));
    freezeReviewGraph(context);
    freezeReviewGraph(request);
    if (!isCurrent()) return false;
    verifiedOverlayPlates.set(request, { context, snapshot: reviewSnapshot(request), current: isCurrent });
    return true;
  } catch { return false; }
}
export function getVerifiedOverlayPlateReview(request: GeneralImageModelRequest): VerifiedOverlayPlateReview | null {
  const record = verifiedOverlayPlates.get(request);
  return record && record.current() && matchesReviewSnapshot(request, record.snapshot, false) ? record.context : null;
}
/** Only retained output observations matching reconstructed native pixels enter critic metadata. */
export function bindVerifiedMaskCoverageReview(request: GeneralImageModelRequest, record: RegisteredOutputMaskCoverage, isCurrent: () => boolean): boolean {
  try {
    const boundary = getVerifiedMaskBoundaryReview(request);
    if (!isCurrent() || !boundary || request.role !== 'critic' || !request.shareEvidence || !request.qualityEvidence
      || record.taskId !== request.taskId || record.intentEpoch !== request.intentEpoch
      || boundary.viewSetDigest !== request.qualityEvidence.viewSetDigest
      || record.sourceSha256 !== boundary.diagnostics.binding.sourceRgbaSha256
      || record.candidatePixelDigest !== boundary.diagnostics.binding.candidateRgbaSha256
      || record.protectionMaskSha256 !== boundary.diagnostics.binding.maskRgbaSha256) return false;
    const measurement = record.measurement;
    if (measurement.schema !== 'mask-coverage-observation-v1' || measurement.advisoryOnly !== true
      || measurement.status !== 'available' && measurement.status !== 'unavailable') return false;
    if (measurement.status === 'available' && (measurement.width !== boundary.diagnostics.width
      || measurement.height !== boundary.diagnostics.height || measurement.components.length > 12
      || record.effectiveMaskSha256 === null && record.protectionMaskSha256 !== null)) return false;
    const context: VerifiedMaskCoverageReview = JSON.parse(canonicalStableJson({
      taskId: record.taskId, intentEpoch: record.intentEpoch, outputId: record.outputId,
      sourceSha256: record.sourceSha256, candidatePixelDigest: record.candidatePixelDigest,
      protectionMaskSha256: record.protectionMaskSha256, scopeDigest: record.scopeDigest,
      effectiveMaskSha256: record.effectiveMaskSha256, measurement,
      viewSetDigest: boundary.viewSetDigest,
    }, { maxDepth: 8, maxNodes: 1000, maxStringCodeUnits: 32_768, maxUtf8Bytes: 32_768 }));
    freezeReviewGraph(context);
    freezeReviewGraph(request);
    const current = (): boolean => {
      try { return isCurrent() && getVerifiedMaskBoundaryReview(request) === boundary; }
      catch { return false; }
    };
    if (!current()) return false;
    verifiedCoverage.set(request, { context, snapshot: reviewSnapshot(request), current });
    return true;
  } catch { return false; }
}
/** Absence is unavailable evidence, never a measured zero or a quality verdict. */
export function getVerifiedMaskCoverageReview(request: GeneralImageModelRequest): VerifiedMaskCoverageReview | null {
  const record = verifiedCoverage.get(request);
  return record && record.current() && matchesReviewSnapshot(request, record.snapshot, false) ? record.context : null;
}
function freezeReviewGraph(value: unknown, seen = new WeakSet<object>()): void {
  if (value === null || typeof value !== 'object' || seen.has(value)) return;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== Array.prototype && prototype !== null) throw new TypeError('Invalid canonical review graph.');
  seen.add(value);
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
    if (!Object.hasOwn(descriptor, 'value')) throw new TypeError('Invalid canonical review property.');
    freezeReviewGraph(descriptor.value, seen);
  }
  Object.freeze(value);
}
function reviewSnapshot(request: GeneralImageModelRequest): ReadonlyMap<PropertyKey, ReviewProperty> {
  return new Map(Reflect.ownKeys(request).map(key => { const descriptor = Object.getOwnPropertyDescriptor(request, key)!; return [key, { value: descriptor.value, enumerable: descriptor.enumerable === true }]; }));
}
function matchesReviewSnapshot(request: GeneralImageModelRequest, snapshot: ReadonlyMap<PropertyKey, ReviewProperty>, projection: boolean): boolean {
  if (Object.getPrototypeOf(request) !== Object.prototype) return false;
  const keys = Reflect.ownKeys(request);
  if (keys.some(key => !snapshot.has(key))) return false;
  for (const [key, property] of snapshot) {
    const { value } = property;
    const descriptor = Object.getOwnPropertyDescriptor(request, key);
    if (!descriptor) { if (projection && key === 'repairReviewVersion') continue; return false; }
    if (!Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== property.enumerable) return false;
    if (Object.is(descriptor.value, value)) continue;
    if (projection && key === 'imageServicesAllowed' && value === true && descriptor.value === false) continue;
    return false;
  }
  return true;
}
export function getVerifiedContinuationReview(request: GeneralImageModelRequest): VerifiedContinuationReview | null {
  const record = verifiedContinuations.get(request);
  return record && matchesReviewSnapshot(request, record.snapshot, false) ? record.context : null;
}
/** Retained permission-mask measurements are worker evidence, never client-supplied findings. */
export function getVerifiedMaskBoundaryReview(request: GeneralImageModelRequest): VerifiedMaskBoundaryReview | null {
  const record = verifiedBoundaries.get(request);
  return record && record.current() && matchesReviewSnapshot(request, record.snapshot, false) ? record.context : null;
}
function bindMaskBoundaryReview(request: GeneralImageModelRequest, context: VerifiedMaskBoundaryReview | null, current: () => boolean): void {
  if (!context || !current()) return;
  freezeReviewGraph(request);
  freezeReviewGraph(context);
  verifiedBoundaries.set(request, { context, snapshot: reviewSnapshot(request), current });
}
/** Null is an admitted whole-image permission; missing or undecodable mask bytes never imply permission. */
function measureWorkingBoundaryReview(request: GeneralImageModelRequest, source: GeneralImagePixels, candidate: GeneralImagePixels, mask: GeneralImageAsset | null): VerifiedMaskBoundaryReview | null {
  if (!request.qualityEvidence) return null;
  const sourceBytes = decodeGeneralImagePixels(source), candidateBytes = decodeGeneralImagePixels(candidate);
  const maskBytes = mask ? decodeGeneralImagePixels(mask) : null;
  try {
    if (!sourceBytes || !candidateBytes || mask && !maskBytes) return null;
    const diagnostics = measureMaskBoundaryDiagnostics(
      { width: source.width, height: source.height, rgba: sourceBytes },
      { width: candidate.width, height: candidate.height, rgba: candidateBytes },
      mask && maskBytes ? { width: mask.width, height: mask.height, rgba: maskBytes } : null,
    );
    return { taskId: request.taskId, intentEpoch: request.intentEpoch, viewSetDigest: request.qualityEvidence.viewSetDigest, diagnostics };
  } catch { return null; }
  finally { sourceBytes?.fill(0); candidateBytes?.fill(0); maskBytes?.fill(0); }
}
/** Only local negotiation removal and image-service tightening preserve the admitted critic inputs. */
export function copyVerifiedContinuationReview(from: GeneralImageModelRequest, to: GeneralImageModelRequest): void {
  const record = verifiedContinuations.get(from);
  if (record && getVerifiedContinuationReview(from) && matchesReviewSnapshot(to, record.snapshot, true)) {
    freezeReviewGraph(to);
    verifiedContinuations.set(to, { context: record.context, snapshot: reviewSnapshot(to) });
  }
  const boundary = verifiedBoundaries.get(from);
  if (boundary && getVerifiedMaskBoundaryReview(from) && matchesReviewSnapshot(to, boundary.snapshot, true)) {
    bindMaskBoundaryReview(to, boundary.context, boundary.current);
  }
  const coverage = verifiedCoverage.get(from);
  if (coverage && getVerifiedMaskCoverageReview(from) && matchesReviewSnapshot(to, coverage.snapshot, true)) {
    freezeReviewGraph(to);
    verifiedCoverage.set(to, { context: coverage.context, snapshot: reviewSnapshot(to), current: coverage.current });
  }
  const partial = verifiedPartialApplications.get(from);
  if (partial && getVerifiedPartialApplicationReview(from) && matchesReviewSnapshot(to, partial.snapshot, true)) {
    freezeReviewGraph(to);
    verifiedPartialApplications.set(to, { context: partial.context, snapshot: reviewSnapshot(to), current: partial.current });
  }
  const overlayPlates = verifiedOverlayPlates.get(from);
  if (overlayPlates && getVerifiedOverlayPlateReview(from) && matchesReviewSnapshot(to, overlayPlates.snapshot, true)) {
    freezeReviewGraph(to);
    verifiedOverlayPlates.set(to, { context: overlayPlates.context, snapshot: reviewSnapshot(to), current: overlayPlates.current });
  }
}

// The submitted dimensions choose one supported rendering. The caller compares the complete
// rebuilt view against the submission so an arbitrary size or altered preview still fails closed.
function rebuildReviewPreview(pixels: GeneralImagePixels, preview: GeneralImagePreview): Promise<GeneralImagePreview> {
  if (preview.crop) return createGeneralImagePreviewCrop(pixels, preview.assetId, preview.role, preview.crop, preview.crop.zoom);
  return createGeneralImagePreview(pixels, preview.assetId, preview.role, Math.max(preview.width, preview.height) > GENERAL_IMAGE_PREVIEW_EDGE);
}

/** Rebuilds exact source/candidate views; unrelated browser preview bytes refuse review lineage. */
export async function reconstructWorkingInputReview(request: GeneralImageModelRequest, source: GeneralImageAsset, mask: GeneralImageAsset | null, candidate: GeneralImagePixels, current: () => boolean, parent?: VerifiedWorkingInputParent): Promise<GeneralImageModelRequest | null> {
  if (!current() || request.role !== 'critic' || !request.shareEvidence || request.collectionBinding || request.browserCompositionEvidence || request.methods || request.loadedMethod || request.methodLearning || request.previews.length > GENERAL_IMAGE_WORKING_REVIEW_MAX_PREVIEWS || request.regions?.length || request.browserRegionMeasurement) return null;
  if (request.assets.some(asset => asset.id === 'working-parent') || request.previews.some(preview => preview.assetId === 'working-parent')) return null;
  const expectedAssets = [source, ...(mask ? [mask] : [])].map(({ rgbaBase64: _pixels, ...info }) => info);
  if (!isDeepStrictEqual(request.assets, expectedAssets)) return null;
  const ids = new Set(request.previews.filter(preview => preview.role === 'candidate').map(preview => preview.assetId));
  if (ids.size !== 1 || [...ids].some(id => id === source.id || id === mask?.id)) return null;
  const candidateId = [...ids][0]!;
  let sourceBase = 0, candidateBase = 0;
  const previews: GeneralImagePreview[] = [];
  for (const requested of request.previews) {
    if (!current()) return null;
    const pixels = requested.role === 'source' && requested.assetId === source.id ? source : requested.role === 'candidate' && requested.assetId === candidateId ? candidate : null;
    if (!pixels) return null;
    if (!requested.crop) { if (requested.role === 'source') sourceBase += 1; else candidateBase += 1; }
    const canonical = await rebuildReviewPreview(pixels, requested);
    if (!current() || !isDeepStrictEqual(requested, canonical)) return null;
    previews.push(Object.freeze(canonical));
  }
  if (sourceBase !== 1 || candidateBase !== 1) return null;
  if (request.qualityEvidence && !await verifyWorkerQualityReview({ ...request, previews }, source, candidate, current)) return null;
  const browserMeasurement = measureGeneralImageCandidate(source, candidate, mask);
  if (!browserMeasurement || browserMeasurement.maxOutsideMaskDelta !== null && browserMeasurement.maxOutsideMaskDelta !== 0) return null;
  // Facts are measured here against the retained ORIGINAL source and task permission; submitted facts are advisory and
  // replaced, so a browser disagreement can never refuse review. Failed facts reach the critic contract, not a refusal.
  const verifiedFacts = measureGeneralImageVerifiedFacts(source, candidate, mask);
  const { workingReview: _binding, continuationReview: _continuation, verifiedFacts: _advisoryFacts, ...rest } = request;
  const canonical = { ...rest, requirements: request.requirements.map(requirement => ({ id: requirement.id, text: requirement.text })), previews, browserMeasurement, ...(verifiedFacts ? { verifiedFacts } : {}) };
  const boundaryReview = measureWorkingBoundaryReview(canonical, source, candidate, mask);
  if (!current()) return null;
  if (!parent) {
    bindMaskBoundaryReview(canonical, boundaryReview, current);
    return current() ? canonical : null;
  }
  const parentPreviews = [await createGeneralImagePreview(parent.pixels, 'working-parent', 'reference')];
  if (!current()) return null;
  const rects = new Set<string>();
  for (const preview of previews) if (preview.role === 'candidate' && preview.crop) {
    const { x, y, width, height, zoom } = preview.crop, rect = { x, y, width, height };
    const key = JSON.stringify({ ...rect, zoom: zoom ?? 1 });
    if (rects.has(key)) continue;
    rects.add(key);
    parentPreviews.push(await createGeneralImagePreviewCrop(parent.pixels, 'working-parent', 'reference', rect, zoom));
    if (!current()) return null;
  }
  if (previews.length + parentPreviews.length > GENERAL_IMAGE_LIMITS.maxAssets + 1 + GENERAL_IMAGE_LIMITS.maxInspections * GENERAL_IMAGE_LIMITS.maxInspectionViews) return null;
  const input = { ...parent.binding, previews: parentPreviews };
  const contextDigest = await sha256Text(canonicalStableJson(input, { maxDepth: 12, maxNodes: 1000, maxStringCodeUnits: 8_000_000, maxUtf8Bytes: 12_000_000 }), { domain: 'general-image-continuation-review-v1:verified-parent' });
  if (!current()) return null;
  const final = { ...canonical, previews: Object.freeze([...previews, ...parentPreviews.map(preview => Object.freeze({ ...preview, ...(preview.crop ? { crop: Object.freeze(preview.crop) } : {}) }))]) };
  freezeReviewGraph(final);
  verifiedContinuations.set(final, { context: Object.freeze({ kind: parent.binding.kind, assetId: 'working-parent', width: parent.pixels.width, height: parent.pixels.height, parentPixelDigest: parent.binding.parentPixelDigest, contextDigest }), snapshot: reviewSnapshot(final) });
  bindMaskBoundaryReview(final, boundaryReview, current);
  return current() ? final : null;
}

/** Binds negotiated views to retained native pixels; encoding changes require a fresh host context. */
export async function verifyWorkerQualityReview(request: GeneralImageModelRequest, source: GeneralImagePixels, candidate: GeneralImagePixels, current: () => boolean): Promise<GeneralImageQualityReviewContext | null> {
  if (!current() || request.role !== 'critic' || !request.shareEvidence || !request.qualityEvidence || source.width !== candidate.width || source.height !== candidate.height) return null;
  const sourceBytes = decodeGeneralImagePixels(source), candidateBytes = decodeGeneralImagePixels(candidate);
  if (!sourceBytes || !candidateBytes) { sourceBytes?.fill(0); candidateBytes?.fill(0); return null; }
  try {
    const fullCandidates = request.previews.filter(preview => preview.role === 'candidate' && !preview.crop);
    const fullSources = request.previews.filter(preview => preview.role === 'source' && !preview.crop);
    if (fullCandidates.length !== 1 || fullSources.length !== 1) return null;
    const reviewUnitId = fullCandidates[0]!.assetId, sourceId = fullSources[0]!.assetId;
    if (reviewUnitId === sourceId) return null;
    const sourceSha256 = await sha256Bytes(sourceBytes);
    if (!current()) return null;
    const candidateSha256 = await sha256Bytes(candidateBytes);
    if (!current()) return null;
    for (const preview of request.previews) {
      if (preview.role !== 'source' && preview.role !== 'candidate') continue;
      const expectedId = preview.role === 'source' ? sourceId : reviewUnitId;
      if (preview.assetId !== expectedId) return null;
      const pixels = preview.role === 'source' ? source : candidate;
      const canonical = await rebuildReviewPreview(pixels, preview);
      if (!current() || !isDeepStrictEqual(preview, canonical)) return null;
    }
    return await verifyGeneralImageQualityReviewContext(request.qualityEvidence, request.previews, { taskId: request.taskId, intentEpoch: request.intentEpoch, reviewUnitId, sourceSha256, candidateSha256, sourceWidth: source.width, sourceHeight: source.height }, current);
  } catch { return null; }
  finally { sourceBytes.fill(0); candidateBytes.fill(0); }
}

/** Checks retained source pixels without asserting worker provenance for the candidate. */
export async function verifyWorkerQualitySourcePreviews(request: GeneralImageModelRequest, source: GeneralImageAsset, current: () => boolean): Promise<boolean> {
  if (!current()) return false;
  const previews = request.previews.filter(preview => preview.role === 'source');
  if (previews.length === 0) return false;
  try {
    for (const preview of previews) {
      if (!current() || preview.assetId !== source.id) return false;
      const canonical = await rebuildReviewPreview(source, preview);
      if (!current() || !isDeepStrictEqual(preview, canonical)) return false;
    }
    return current();
  } catch { return false; }
}
