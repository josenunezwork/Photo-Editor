/**
 * The one place the reviewed Regional Blur source budget is written down.
 *
 * It lives in its own zero-import leaf because two modules must agree on it and
 * neither may import the other: the canvas fence in
 * `src/ui/canvas/pixelOps/spatialRegionalGaussianBlur.ts` enforces it before Regional
 * Blur's source readback or blur-specific GPU allocation, and
 * `src/ui/automation/localRegion/LocalRegionCleanupWorkspace.tsx` states it to the person
 * before they spend a preview on a Source that cannot run.
 *
 * 12,582,912 = 12 MiB of alpha8 = 4096 x 3072 exactly. Raised from 8,388,608
 * (ADR 0003, amended 2026-08-21) so the standard 4:3 12 MP phone family is
 * admitted: 4032x3024, 4000x3000, 4096x3072. It stays deliberately below
 * SPATIAL_MASK_MAX_PIXELS (16,777,216): at 12 MP one reviewed blur already holds
 * roughly 232 MB of simultaneous full-resolution CPU buffers (pre-treatment
 * ImageData, source readback, expected, verification readback, post ImageData)
 * and charges fullLayerHistoryBytes = w*h*8*2 ~= 195 MB against the 512 MB undo
 * budget. Widening this is a safety decision, not a refactor.
 *
 * These are numbers, not authority. Importing them grants nothing.
 */
export const SPATIAL_REGIONAL_GAUSSIAN_BLUR_MAX_SOURCE_PIXELS = 12_582_912;

/** Metadata-only fence: invoke before Regional Blur source readback or blur-specific GPU allocation. */
export function regionalGaussianBlurSourceFitsBound(width: unknown, height: unknown): boolean {
  return typeof width === 'number' && typeof height === 'number'
    && Number.isSafeInteger(width) && Number.isSafeInteger(height)
    && width > 0 && height > 0
    && width * height <= SPATIAL_REGIONAL_GAUSSIAN_BLUR_MAX_SOURCE_PIXELS;
}
