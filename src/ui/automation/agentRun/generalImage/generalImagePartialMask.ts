import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImagePixels } from '@/lib/automation/generalImage/types';

/** Display-only support: unchanged and protected pixels stay on the sharp original underneath. */
export function generalImagePartialMask(source: GeneralImagePixels | null, partial: GeneralImagePixels | null, permission: GeneralImagePixels | null): GeneralImagePixels | null {
  if (!source || !partial || source.width !== partial.width || source.height !== partial.height) return null;
  if (permission && (permission.width !== source.width || permission.height !== source.height)) return null;
  const original = decodeGeneralImagePixels(source);
  const emerging = decodeGeneralImagePixels(partial);
  const allowed = permission ? decodeGeneralImagePixels(permission) : null;
  if (!original || !emerging || permission && !allowed) return null;
  const mask = new Uint8Array(original.length);
  for (let offset = 0; offset < mask.length; offset += 4) {
    if (allowed && allowed[offset + 3] === 0) continue;
    if (original[offset] !== emerging[offset] || original[offset + 1] !== emerging[offset + 1] || original[offset + 2] !== emerging[offset + 2] || original[offset + 3] !== emerging[offset + 3]) mask[offset + 3] = 255;
  }
  return encodeGeneralImagePixels(source.width, source.height, mask);
}
