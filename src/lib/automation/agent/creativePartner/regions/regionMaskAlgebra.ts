import { rasterizePolygon, rasterizeRectangle, type PointShape, type RectShape, type Selection } from '@/model/Selection';
import { CREATIVE_MAX_SOURCE_PIXELS_V1 } from '@/lib/automation/agent/creative/regions/regionalPreservationBudget';

export function regionGridIsAdmittedV1(width: number, height: number, maximumPixels = CREATIVE_MAX_SOURCE_PIXELS_V1): boolean {
  return Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0
    && width * height <= maximumPixels;
}

function alpha8(selection: Selection): Uint8Array {
  const src = selection.data;
  const out = new Uint8Array(src.length);
  for (let i = 0; i < src.length; i += 1) {
    const value = src[i]!;
    out[i] = value <= 0 ? 0 : value >= 1 ? 255 : Math.round(value * 255);
  }
  return out;
}

/** Geometry stages a detached mask. It never changes the ordinary selection. */
export function regionRingMaskV1(points: readonly PointShape[], width: number, height: number, maximumPixels = CREATIVE_MAX_SOURCE_PIXELS_V1): Uint8Array | null {
  if (!regionGridIsAdmittedV1(width, height, maximumPixels) || points.length < 3 || points.length > 16_384
    || points.some(point => !Number.isFinite(point.x) || !Number.isFinite(point.y)
      || point.x < 0 || point.y < 0 || point.x > width || point.y > height)) return null;
  return alpha8(rasterizePolygon([...points], { width, height, antialias: true }));
}

export function regionRectangleMaskV1(rect: RectShape, width: number, height: number, maximumPixels = CREATIVE_MAX_SOURCE_PIXELS_V1): Uint8Array | null {
  if (!regionGridIsAdmittedV1(width, height, maximumPixels) || ![rect.x, rect.y, rect.w, rect.h].every(Number.isFinite)
    || rect.x < 0 || rect.y < 0 || rect.w <= 0 || rect.h <= 0
    || rect.x + rect.w > width || rect.y + rect.h > height) return null;
  return alpha8(rasterizeRectangle(rect, { width, height, antialias: true }));
}

/**
 * MAGIC1 T. A detached alpha8 copy of the person's ordinary selection, feathered exactly as the
 * selection is (its coverage, rounded to 8 bits). It reads the selection and never changes it.
 * Null when the selection is not on this grid or the grid is outside the caller's region admission.
 */
export function regionSelectionMaskV1(selection: Selection | null, width: number, height: number, maximumPixels = CREATIVE_MAX_SOURCE_PIXELS_V1): Uint8Array | null {
  if (!selection || !regionGridIsAdmittedV1(width, height, maximumPixels) || selection.width !== width || selection.height !== height
    || !(selection.data instanceof Float32Array) || selection.data.length !== width * height) return null;
  const data = selection.data;
  for (let i = 0; i < data.length; i += 1) if (!Number.isFinite(data[i])) return null;
  return alpha8(selection);
}

export function regionMaskSupportV1(mask: Uint8Array): Readonly<{ edited: number; protected: number; feathered: number }> {
  let edited = 0; let protectedPixels = 0; let feathered = 0;
  for (let i = 0; i < mask.length; i += 1) {
    const value = mask[i]!;
    if (value === 0) protectedPixels += 1;
    else { edited += 1; if (value < 255) feathered += 1; }
  }
  return Object.freeze({ edited, protected: protectedPixels, feathered });
}

/** Pure future protection algebra only. W1 admission never enables protection. */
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
