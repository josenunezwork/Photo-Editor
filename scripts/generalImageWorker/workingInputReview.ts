import { isDeepStrictEqual } from 'node:util';
import { createGeneralImagePreview, createGeneralImagePreviewCrop, measureGeneralImageCandidate } from '@/lib/automation/generalImage/pixels';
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
  const browserMeasurement = measureGeneralImageCandidate(source, candidate, mask);
  if (!browserMeasurement || browserMeasurement.maxOutsideMaskDelta !== null && browserMeasurement.maxOutsideMaskDelta !== 0) return null;
  const { workingReview: _binding, ...rest } = request;
  return { ...rest, requirements: request.requirements.map(requirement => ({ id: requirement.id, text: requirement.text })), previews, browserMeasurement };
}
