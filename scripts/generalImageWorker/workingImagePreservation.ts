import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImagePixels } from '@/lib/automation/generalImage/types';

/** CURRENT preserves earlier edits; ORIGINAL alone defines permission and alpha. */
export function verifyWorkingImagePreservation(
  original: GeneralImagePixels,
  current: GeneralImagePixels,
  candidate: GeneralImagePixels,
  permissionMask: GeneralImagePixels | null,
  effectiveMask: GeneralImagePixels | null,
): boolean {
  const dimensionsMatch = (pixels: GeneralImagePixels) => pixels.width === original.width && pixels.height === original.height;
  if (![current, candidate, ...(permissionMask ? [permissionMask] : []), ...(effectiveMask ? [effectiveMask] : [])].every(dimensionsMatch)) return false;
  const source = decodeGeneralImagePixels(original), incumbent = decodeGeneralImagePixels(current), result = decodeGeneralImagePixels(candidate);
  const permission = permissionMask ? decodeGeneralImagePixels(permissionMask) : null;
  const effective = effectiveMask ? decodeGeneralImagePixels(effectiveMask) : null;
  if (!source || !incumbent || !result || permissionMask && !permission || effectiveMask && !effective) return false;
  for (let offset = 0; offset < source.length; offset += 4) {
    // Registered support must also satisfy consumeRepair's alpha containment, even at unchanged pixels.
    if (effective && permission && effective[offset + 3]! > permission[offset + 3]!) return false;
    if (incumbent[offset + 3] !== source[offset + 3] || result[offset + 3] !== source[offset + 3]) return false;
    const outsidePermission = permission !== null && permission[offset + 3] === 0;
    const outsideEdit = effective !== null && effective[offset + 3] === 0;
    for (let channel = 0; channel < 4; channel += 1) {
      const index = offset + channel;
      if (outsidePermission && (incumbent[index] !== source[index] || result[index] !== source[index])) return false;
      if (outsideEdit && result[index] !== incumbent[index]) return false;
    }
  }
  return true;
}
