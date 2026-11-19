import { decodeGeneralImageBytes, decodeGeneralImagePixels, encodeGeneralImagePixels } from './pixels';
import type { GeneralImageRegionBounds, GeneralImageRegionResource } from './regionTypes';
import type { GeneralImageAsset, GeneralImagePixels } from './types';

/** Tint RGB for directly detected region pixels (blue). */
export const REGION_OVERLAY_DETECTED_RGB = /*#__PURE__*/ Object.freeze([59, 130, 246] as const);
/** Tint RGB for lattice-inferred region pixels (amber/orange), visibly distinct from detected cells. */
export const REGION_OVERLAY_INFERRED_RGB = /*#__PURE__*/ Object.freeze([245, 158, 11] as const);
/** Outline RGB for the 1 px border of inferred cells. */
export const REGION_OVERLAY_INFERRED_BORDER_RGB = /*#__PURE__*/ Object.freeze([251, 191, 36] as const);

function rectMatch(
  x: number,
  y: number,
  rects: readonly GeneralImageRegionBounds[],
): 'none' | 'interior' | 'border' {
  for (const rect of rects) {
    if (x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height) {
      const onEdge = x === rect.x || x === rect.x + rect.width - 1 || y === rect.y || y === rect.y + rect.height - 1;
      return onEdge ? 'border' : 'interior';
    }
  }
  return 'none';
}

/**
 * Renders a source-bound region overlay preview where detected cells are tinted blue and
 * lattice-inferred cells (`detectionUnion.inferredRects`) are drawn distinctly in amber with a bright border.
 */
export function renderRegionOverlayPixels(
  source: GeneralImageAsset,
  region: GeneralImageRegionResource,
): GeneralImagePixels | null {
  const sourceBytes = decodeGeneralImagePixels(source);
  if (sourceBytes === null || source.width !== region.width || source.height !== region.height) return null;
  try {
    const alpha = decodeGeneralImageBytes(region.alpha8Base64, region.width * region.height);
    if (!alpha || alpha.length * 4 !== sourceBytes.length) return null;
    const inferredRects = region.provenance === 'model' ? (region.detectionUnion?.inferredRects ?? []) : [];
    const output = new Uint8Array(sourceBytes);
    const { width, height } = source;

    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        const pixel = row + x;
        const a = alpha[pixel]!;
        if (a === 0) continue;
        const offset = pixel * 4;
        const inferred = inferredRects.length > 0 ? rectMatch(x, y, inferredRects) : 'none';
        if (inferred === 'border') {
          const strength = Math.min(0.85, a / 300);
          output[offset] = Math.round(output[offset]! * (1 - strength) + REGION_OVERLAY_INFERRED_BORDER_RGB[0] * strength);
          output[offset + 1] = Math.round(output[offset + 1]! * (1 - strength) + REGION_OVERLAY_INFERRED_BORDER_RGB[1] * strength);
          output[offset + 2] = Math.round(output[offset + 2]! * (1 - strength) + REGION_OVERLAY_INFERRED_BORDER_RGB[2] * strength);
        } else if (inferred === 'interior') {
          const strength = a / 450;
          output[offset] = Math.round(output[offset]! * (1 - strength) + REGION_OVERLAY_INFERRED_RGB[0] * strength);
          output[offset + 1] = Math.round(output[offset + 1]! * (1 - strength) + REGION_OVERLAY_INFERRED_RGB[1] * strength);
          output[offset + 2] = Math.round(output[offset + 2]! * (1 - strength) + REGION_OVERLAY_INFERRED_RGB[2] * strength);
        } else {
          const strength = a / 510;
          output[offset] = Math.round(output[offset]! * (1 - strength) + REGION_OVERLAY_DETECTED_RGB[0] * strength);
          output[offset + 1] = Math.round(output[offset + 1]! * (1 - strength) + REGION_OVERLAY_DETECTED_RGB[1] * strength);
          output[offset + 2] = Math.round(output[offset + 2]! * (1 - strength) + REGION_OVERLAY_DETECTED_RGB[2] * strength);
        }
      }
    }
    return encodeGeneralImagePixels(width, height, output);
  } catch {
    return null;
  }
}

/** Renders a source-bound overlay preview for a user-marked RGBA mask asset (where red channel >= 128 marks the editable area). */
export function renderMaskOverlayPixels(
  source: GeneralImageAsset,
  mask: GeneralImageAsset,
): GeneralImagePixels | null {
  if (source.width !== mask.width || source.height !== mask.height) return null;
  const sourceBytes = decodeGeneralImagePixels(source);
  const maskBytes = decodeGeneralImagePixels(mask);
  if (sourceBytes === null || maskBytes === null) return null;
  const output = new Uint8Array(sourceBytes);
  const total = source.width * source.height;
  for (let i = 0; i < total; i += 1) {
    const offset = i * 4;
    const m = maskBytes[offset]!;
    if (m === 0) continue;
    const strength = m / 510;
    output[offset] = Math.round(output[offset]! * (1 - strength) + REGION_OVERLAY_DETECTED_RGB[0] * strength);
    output[offset + 1] = Math.round(output[offset + 1]! * (1 - strength) + REGION_OVERLAY_DETECTED_RGB[1] * strength);
    output[offset + 2] = Math.round(output[offset + 2]! * (1 - strength) + REGION_OVERLAY_DETECTED_RGB[2] * strength);
  }
  return encodeGeneralImagePixels(source.width, source.height, output);
}
