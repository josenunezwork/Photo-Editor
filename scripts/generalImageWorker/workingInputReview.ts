import { isDeepStrictEqual } from 'node:util';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { verifyGeneralImageQualityReviewContext } from '@/lib/automation/generalImage/qualityEvidenceProtocol';
import type { GeneralImageQualityReviewContext } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { createGeneralImagePreview, createGeneralImagePreviewCrop, measureGeneralImageCandidate, decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageAsset, GeneralImageModelRequest, GeneralImagePixels, GeneralImagePreview } from '@/lib/automation/generalImage/types';

/** Rebuilds exact source/candidate views; unrelated browser preview bytes refuse review lineage. */
export async function reconstructWorkingInputReview(request: GeneralImageModelRequest, source: GeneralImageAsset, mask: GeneralImageAsset | null, candidate: GeneralImagePixels, current: () => boolean): Promise<GeneralImageModelRequest | null> {
  if (!current() || request.role !== 'critic' || !request.shareEvidence || request.cohortBinding || request.collectionBinding || request.browserCompositionEvidence || request.methods || request.loadedMethod || request.methodLearning || request.previews.length > 10 || request.regions?.length || request.browserRegionMeasurement) return null;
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
  const { workingReview: _binding, ...rest } = request;
  return { ...rest, requirements: request.requirements.map(requirement => ({ id: requirement.id, text: requirement.text })), previews, browserMeasurement };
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
