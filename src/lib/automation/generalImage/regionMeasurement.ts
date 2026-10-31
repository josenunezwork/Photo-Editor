import { sha256Bytes } from '@/lib/automation/core/digest';
import { decodeGeneralImageBytes, decodeGeneralImagePixels } from './pixels';
import type { GeneralImageAsset, GeneralImagePixels, GeneralImageRegionMeasurement } from './types';
import type { GeneralImageRegionResource } from './regionTypes';

/** Both admission and review verify the raw region against fresh source and alpha digests. */
export async function verifiedGeneralImageRegion(region: GeneralImageRegionResource, source: GeneralImageAsset): Promise<Readonly<{ sourceBytes: Uint8Array; alpha: Uint8Array }> | null> {
  if (source.role !== 'source' || region.sourceAssetId !== source.id || region.width !== source.width || region.height !== source.height) return null;
  const sourceBytes = decodeGeneralImagePixels(source);
  const alpha = decodeGeneralImageBytes(region.alpha8Base64, source.width * source.height);
  if (!sourceBytes || !alpha) return null;
  try {
    const [sourceDigest, maskDigest] = await Promise.all([sha256Bytes(sourceBytes), sha256Bytes(alpha)]);
    return sourceDigest === region.sourceSha256 && maskDigest === region.maskSha256 ? { sourceBytes, alpha } : null;
  } catch { return null; }
}

/** Measures byte changes on nonzero effective support; it does not validate semantic region identity. */
export async function measureGeneralImageRegion(input: Readonly<{
  source: GeneralImageAsset;
  candidate: GeneralImagePixels;
  region: GeneralImageRegionResource;
  protectionMask: GeneralImageAsset | null;
  taskId: string;
  intentEpoch: number;
}>): Promise<GeneralImageRegionMeasurement | null> {
  const { source, candidate, region, protectionMask, taskId, intentEpoch } = input;
  if (region.taskId !== taskId || region.intentEpoch !== intentEpoch || candidate.width !== source.width || candidate.height !== source.height
    || (protectionMask !== null && (protectionMask.role !== 'mask' || protectionMask.width !== source.width || protectionMask.height !== source.height))) return null;
  const verified = await verifiedGeneralImageRegion(region, source);
  const after = decodeGeneralImagePixels(candidate);
  const protection = protectionMask === null ? null : decodeGeneralImagePixels(protectionMask);
  if (!verified || !after || (protectionMask !== null && !protection)) return null;
  const { sourceBytes: before, alpha } = verified;
  try {
    const [candidateSha256, protectionMaskSha256] = await Promise.all([
      sha256Bytes(after), protection ? sha256Bytes(protection) : Promise.resolve(null),
    ]);
    let insidePixels = 0; let changedInsidePixels = 0; let maxOutsideRegionDelta = 0;
    let lumaDelta = 0;
    for (let pixel = 0; pixel < alpha.length; pixel += 1) {
      const offset = pixel * 4;
      const inside = alpha[pixel] !== 0 && (protection === null || protection[offset + 3] !== 0);
      let maximum = 0;
      for (let channel = 0; channel < 4; channel += 1) maximum = Math.max(maximum, Math.abs(before[offset + channel]! - after[offset + channel]!));
      if (inside) {
        insidePixels += 1;
        if (maximum > 0) changedInsidePixels += 1;
        lumaDelta += ((0.2126 * after[offset]! + 0.7152 * after[offset + 1]! + 0.0722 * after[offset + 2]!) * after[offset + 3]!
          - (0.2126 * before[offset]! + 0.7152 * before[offset + 1]! + 0.0722 * before[offset + 2]!) * before[offset + 3]!) / 255;
      } else {
        maxOutsideRegionDelta = Math.max(maxOutsideRegionDelta, maximum);
      }
    }
    return { regionId: region.id, sourceSha256: region.sourceSha256, candidateSha256, maskSha256: region.maskSha256, protectionMaskSha256, insidePixels,
      changedInsidePixels, maxOutsideRegionDelta, meanInsideLumaDelta: insidePixels ? lumaDelta / insidePixels : null };
  } catch { return null; }
}
