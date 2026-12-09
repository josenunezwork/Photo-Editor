import type { CreativeAssignmentSubjectBoundsV1 } from '@/lib/automation/agent/creativePartner/geometryAndNoise';

/**
 * The bounding box, in source pixels, of a marked area's coverage (the composer's feathered mark or the editor
 * selection, both canvas-sized 0–1 masks). A pixel counts when it is at least half covered, so a soft feather does not
 * widen a “crop to this” by its fade. Null when the mask is not canvas-sized or covers nothing.
 */
export function askMarkedAreaBoundsV1(mask: Float32Array, width: number, height: number): CreativeAssignmentSubjectBoundsV1 | null {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || mask.length !== width * height) return null;
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (!(mask[row + x]! >= 0.5)) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return maxX < minX ? null : Object.freeze({ x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 });
}
