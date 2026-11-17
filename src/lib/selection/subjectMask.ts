/** How an on-device subject draft is estimated; contrast recovery always needs review. */
export type SubjectCutoutMethod = 'portrait' | 'plain-background' | 'contrast';

/** Shared working-grid ceiling; full-size refinement uses resident source textures. */
export const SUBJECT_WORKING_MAX_PIXELS = 3_000_000;

export function regionGridIsAdmittedV1(width: number, height: number, maximumPixels = SUBJECT_WORKING_MAX_PIXELS): boolean {
  return Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0
    && width * height <= maximumPixels;
}


export function regionMaskIsAdmittedV1(mask: Uint8Array, width: number, height: number, maximumPixels?: number): boolean {
  if (!regionGridIsAdmittedV1(width, height, maximumPixels) || !(mask instanceof Uint8Array) || mask.length !== width * height
    || (typeof SharedArrayBuffer !== 'undefined' && mask.buffer instanceof SharedArrayBuffer)) return false;
  let hasEdited = false, hasProtected = false;
  for (let i = 0; i < mask.length; i += 1) {
    if (mask[i]! > 0) hasEdited = true;
    else hasProtected = true;
    if (hasEdited && hasProtected) return true;
  }
  return false;
}


export function regionComplementMaskV1(protectedCoverage: Uint8Array): Uint8Array {
  const length = protectedCoverage.length;
  const out = new Uint8Array(length);
  let i = 0;
  if ((protectedCoverage.byteOffset & 3) === 0) {
    const words = length >>> 2;
    const src32 = new Uint32Array(protectedCoverage.buffer, protectedCoverage.byteOffset, words);
    const dst32 = new Uint32Array(out.buffer, 0, words);
    for (let w = 0; w < words; w += 1) dst32[w] = ~src32[w]!;
    i = words << 2;
  }
  for (; i < length; i += 1) out[i] = 255 - protectedCoverage[i]!;
  return out;
}
