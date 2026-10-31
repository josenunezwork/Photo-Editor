import { sha256Bytes } from '@/lib/automation/core/digest';
import { decodeGeneralImagePixels } from './pixels';
import type { GeneralImageAsset, GeneralImagePixels, GeneralImageRegionMeasurement } from './types';
import type { GeneralImageRegionResource } from './regionTypes';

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
  if (source.role !== 'source' || region.sourceAssetId !== source.id || region.taskId !== taskId || region.intentEpoch !== intentEpoch
    || region.width !== source.width || region.height !== source.height || candidate.width !== source.width || candidate.height !== source.height
    || (protectionMask !== null && (protectionMask.role !== 'mask' || protectionMask.width !== source.width || protectionMask.height !== source.height))) return null;
  const before = decodeGeneralImagePixels(source); const after = decodeGeneralImagePixels(candidate);
  const protection = protectionMask === null ? null : decodeGeneralImagePixels(protectionMask);
  if (!before || !after || (protectionMask !== null && !protection)) return null;
  let alpha: Uint8Array;
  try {
    const binary = atob(region.alpha8Base64);
    if (binary.length !== source.width * source.height || btoa(binary) !== region.alpha8Base64) return null;
    alpha = Uint8Array.from(binary, byte => byte.charCodeAt(0));
    const [sourceSha256, maskSha256, candidateSha256, protectionMaskSha256] = await Promise.all([
      sha256Bytes(before), sha256Bytes(alpha), sha256Bytes(after), protection ? sha256Bytes(protection) : Promise.resolve(null),
    ]);
    if (sourceSha256 !== region.sourceSha256 || maskSha256 !== region.maskSha256) return null;
    let insidePixels = 0; let changedInsidePixels = 0; let changedOutsidePixels = 0; let maxOutsideRegionDelta = 0;
    let lumaBefore = 0; let lumaAfter = 0;
    for (let pixel = 0; pixel < alpha.length; pixel += 1) {
      const offset = pixel * 4;
      const inside = alpha[pixel] !== 0 && (protection === null || protection[offset + 3] !== 0);
      let maximum = 0;
      for (let channel = 0; channel < 4; channel += 1) maximum = Math.max(maximum, Math.abs(before[offset + channel]! - after[offset + channel]!));
      if (inside) {
        insidePixels += 1;
        if (maximum > 0) changedInsidePixels += 1;
        lumaBefore += (0.2126 * before[offset]! + 0.7152 * before[offset + 1]! + 0.0722 * before[offset + 2]!) * before[offset + 3]! / 255;
        lumaAfter += (0.2126 * after[offset]! + 0.7152 * after[offset + 1]! + 0.0722 * after[offset + 2]!) * after[offset + 3]! / 255;
      } else {
        if (maximum > 0) changedOutsidePixels += 1;
        maxOutsideRegionDelta = Math.max(maxOutsideRegionDelta, maximum);
      }
    }
    const meanInsideLumaBefore = insidePixels ? lumaBefore / insidePixels : null;
    const meanInsideLumaAfter = insidePixels ? lumaAfter / insidePixels : null;
    return { regionId: region.id, sourceSha256, candidateSha256, maskSha256, protectionMaskSha256, insidePixels,
      outsidePixels: alpha.length - insidePixels, changedInsidePixels, changedOutsidePixels, maxOutsideRegionDelta,
      meanInsideLumaBefore, meanInsideLumaAfter,
      meanInsideLumaDelta: meanInsideLumaBefore === null || meanInsideLumaAfter === null ? null : meanInsideLumaAfter - meanInsideLumaBefore };
  } catch { return null; }
}
