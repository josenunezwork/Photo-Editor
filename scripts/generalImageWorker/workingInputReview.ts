import { isDeepStrictEqual } from 'node:util';
import type { RegisteredOutputMaskCoverage } from './maskCoveragePlanning';
import { measureMaskBoundaryDiagnostics, type MaskBoundaryDiagnostics } from './maskBoundaryDiagnostics';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text, sha256Bytes } from '@/lib/automation/core/digest';
import { verifyGeneralImageQualityReviewContext } from '@/lib/automation/generalImage/qualityEvidenceProtocol';
import type { GeneralImageQualityReviewContext } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { createGeneralImagePreview, createGeneralImagePreviewCrop, measureGeneralImageCandidate, decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_LIMITS, type GeneralImageAsset, type GeneralImageModelRequest, type GeneralImagePixels, type GeneralImagePreview } from '@/lib/automation/generalImage/types';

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
}

/** Rebuilds exact source/candidate views; unrelated browser preview bytes refuse review lineage. */
export async function reconstructWorkingInputReview(request: GeneralImageModelRequest, source: GeneralImageAsset, mask: GeneralImageAsset | null, candidate: GeneralImagePixels, current: () => boolean, parent?: VerifiedWorkingInputParent): Promise<GeneralImageModelRequest | null> {
  if (!current() || request.role !== 'critic' || !request.shareEvidence || request.cohortBinding || request.collectionBinding || request.browserCompositionEvidence || request.methods || request.loadedMethod || request.methodLearning || request.previews.length > 10 || request.regions?.length || request.browserRegionMeasurement) return null;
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
    const canonical = requested.crop ? await createGeneralImagePreviewCrop(pixels, requested.assetId, requested.role, requested.crop) : await createGeneralImagePreview(pixels, requested.assetId, requested.role);
    if (!current() || !isDeepStrictEqual(requested, canonical)) return null;
    previews.push(Object.freeze(canonical));
  }
  if (sourceBase !== 1 || candidateBase !== 1) return null;
  if (request.qualityEvidence && !await verifyWorkerQualityReview({ ...request, previews }, source, candidate, current)) return null;
  const browserMeasurement = measureGeneralImageCandidate(source, candidate, mask);
  if (!browserMeasurement || browserMeasurement.maxOutsideMaskDelta !== null && browserMeasurement.maxOutsideMaskDelta !== 0) return null;
  const { workingReview: _binding, continuationReview: _continuation, ...rest } = request;
  const canonical = { ...rest, requirements: request.requirements.map(requirement => ({ id: requirement.id, text: requirement.text })), previews, browserMeasurement };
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
    const { x, y, width, height } = preview.crop, rect = { x, y, width, height };
    const key = JSON.stringify(rect);
    if (rects.has(key)) continue;
    rects.add(key);
    parentPreviews.push(await createGeneralImagePreviewCrop(parent.pixels, 'working-parent', 'reference', rect));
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
      const canonical = preview.crop ? await createGeneralImagePreviewCrop(pixels, preview.assetId, preview.role, preview.crop) : await createGeneralImagePreview(pixels, preview.assetId, preview.role);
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
      const canonical = preview.crop ? await createGeneralImagePreviewCrop(source, source.id, 'source', preview.crop) : await createGeneralImagePreview(source, source.id, 'source');
      if (!current() || !isDeepStrictEqual(preview, canonical)) return false;
    }
    return current();
  } catch { return false; }
}
