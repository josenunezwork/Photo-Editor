import type { CreativeAcceptedRegionSnapshotV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import type { TransientLayerResourceRequestV1 } from '@/lib/shell/transientResourcePlane';
import type { ReadbackPixels } from '@/engine/CompositorReadback';
import { reviewedMaskReadbackAlpha8V1 } from '@/lib/automation/agent/layer/agentReviewedSelectionMaskExecution';
import { creativeAcceptedRegionIsValidV1 } from './reviewedRegion';

/** Canonical upper-left document rows -> native lower-left upload rows, once. */
export function buildCreativeRegionMaskResourceV1(
  region: CreativeAcceptedRegionSnapshotV1,
  targetLayerId: string,
  maximumPixels?: number,
): Extract<TransientLayerResourceRequestV1, { kind: 'mask' }> | null {
  if (!creativeAcceptedRegionIsValidV1(region, maximumPixels) || typeof targetLayerId !== 'string' || !targetLayerId) return null;
  const { width, height } = region.binding;
  const data = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) data[y * width + x] = region.approvedAlpha8[(height - 1 - y) * width + x]! / 255;
  }
  return Object.freeze({ kind: 'mask', layerId: targetLayerId, width, height, data });
}

/** Reuse the reviewed RGBA decoder, then map native rows back to canonical rows. */
export function creativeMaskReadbackMatchesRegionV1(region: CreativeAcceptedRegionSnapshotV1, readback: ReadbackPixels | null, maximumPixels?: number): boolean {
  if (!creativeAcceptedRegionIsValidV1(region, maximumPixels) || !readback) return false;
  const { width, height } = region.binding;
  if (readback.width !== width || readback.height !== height) return false;
  const native = reviewedMaskReadbackAlpha8V1(readback);
  if (!native) return false;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (native[y * width + x] !== region.approvedAlpha8[(height - 1 - y) * width + x]) return false;
    }
  }
  return true;
}
