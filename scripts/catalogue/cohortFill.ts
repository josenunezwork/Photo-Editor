import { applyLayerBlend } from '@/lib/automation/generalImage/layerProgramRunner';
import { alphaBoundingBox } from '@/lib/marketplace/layout';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { suppressCatalogueInkGhosts, type CohortInk } from './cohortGhostSuppression';

/** Refine the registered footprint before shop-ready review audits its hardware and scope. */
export function finishCohortFill(
  source: Raster, draft: Raster, permission: Uint8Array, ink: CohortInk, protectedPixels?: Uint8Array,
) {
  const writable = permission.map((value, i) => value === 255 && !protectedPixels?.[i] ? 255 : 0);
  const ghost = suppressCatalogueInkGhosts(source, draft, writable, ink, protectedPixels);
  const roi = alphaBoundingBox(writable, source);
  if (!roi) return ghost;
  const alpha = new Uint8Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y++) {
    const start = (roi.y + y) * source.width + roi.x;
    alpha.set(writable.subarray(start, start + roi.width), y * roi.width);
  }
  return { ...ghost, raster: applyLayerBlend(source, ghost.raster, roi, alpha, { poissonSeam: true }) };
}
