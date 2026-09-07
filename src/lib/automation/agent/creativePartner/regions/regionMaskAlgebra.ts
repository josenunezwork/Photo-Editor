import { rasterizePolygon, rasterizeRectangle, type PointShape, type RectShape, type Selection } from '@/model/Selection';
import { CREATIVE_MAX_SOURCE_PIXELS_V1 } from '@/lib/automation/agent/creative/regions/regionalPreservationBudget';

export function regionGridIsAdmittedV1(width: number, height: number): boolean {
  return Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0
    && width * height <= CREATIVE_MAX_SOURCE_PIXELS_V1;
}

function alpha8(selection: Selection): Uint8Array {
  return Uint8Array.from(selection.data, value => Math.round(Math.max(0, Math.min(1, value)) * 255));
}

/** Geometry stages a detached mask. It never changes the ordinary selection. */
export function regionRingMaskV1(points: readonly PointShape[], width: number, height: number): Uint8Array | null {
  if (!regionGridIsAdmittedV1(width, height) || points.length < 3 || points.length > 16_384
    || points.some(point => !Number.isFinite(point.x) || !Number.isFinite(point.y)
      || point.x < 0 || point.y < 0 || point.x > width || point.y > height)) return null;
  return alpha8(rasterizePolygon([...points], { width, height, antialias: true }));
}

export function regionRectangleMaskV1(rect: RectShape, width: number, height: number): Uint8Array | null {
  if (!regionGridIsAdmittedV1(width, height) || ![rect.x, rect.y, rect.w, rect.h].every(Number.isFinite)
    || rect.x < 0 || rect.y < 0 || rect.w <= 0 || rect.h <= 0
    || rect.x + rect.w > width || rect.y + rect.h > height) return null;
  return alpha8(rasterizeRectangle(rect, { width, height, antialias: true }));
}

export function regionMaskSupportV1(mask: Uint8Array): Readonly<{ edited: number; protected: number; feathered: number }> {
  let edited = 0; let protectedPixels = 0; let feathered = 0;
  for (const value of mask) {
    if (value === 0) protectedPixels += 1;
    else { edited += 1; if (value < 255) feathered += 1; }
  }
  return Object.freeze({ edited, protected: protectedPixels, feathered });
}

/** Pure future protection algebra only. W1 admission never enables protection. */
export function regionComplementMaskV1(protectedCoverage: Uint8Array): Uint8Array {
  return Uint8Array.from(protectedCoverage, value => 255 - value);
}
