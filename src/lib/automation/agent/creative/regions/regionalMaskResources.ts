import type { CreativeAcceptedRegionSnapshotV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import type { TransientLayerResourceRequestV1 } from '@/lib/shell/transientResourcePlane';
import type { ReadbackPixels } from '@/engine/CompositorReadback';
import { creativeAcceptedRegionIsValidV1 } from './reviewedRegion';

const ALPHA8_TO_UNIT_FLOAT = new Float32Array(256);
for (let i = 0; i < 256; i += 1) {
  ALPHA8_TO_UNIT_FLOAT[i] = i / 255;
}

/** Canonical upper-left document rows -> native lower-left upload rows, once. */
export function buildCreativeRegionMaskResourceV1(
  region: CreativeAcceptedRegionSnapshotV1,
  targetLayerId: string,
  maximumPixels?: number,
): Extract<TransientLayerResourceRequestV1, { kind: 'mask' }> | null {
  if (!creativeAcceptedRegionIsValidV1(region, maximumPixels) || typeof targetLayerId !== 'string' || !targetLayerId) return null;
  const { width, height } = region.binding;
  const data = new Float32Array(width * height);
  const src = region.approvedAlpha8;
  for (let y = 0; y < height; y += 1) {
    const srcRow = (height - 1 - y) * width;
    const dstRow = y * width;
    for (let x = 0; x < width; x += 1) data[dstRow + x] = ALPHA8_TO_UNIT_FLOAT[src[srcRow + x]!]!;
  }
  return Object.freeze({ kind: 'mask', layerId: targetLayerId, width, height, data });
}

/**
 * Verifies the GPU mask readback matches canonical approvedAlpha8 without allocating an intermediate
 * full-frame buffer. `uploadMask` stores bottom-up rows (`height - 1 - y`) and `readMaskPixels`
 * mirrors vertically on readback (`1.0 - vUv.y`), so `readback.data[i * 4]` corresponds directly
 * to `approvedAlpha8[i]`.
 */
export function creativeMaskReadbackMatchesRegionV1(region: CreativeAcceptedRegionSnapshotV1, readback: ReadbackPixels | null, maximumPixels?: number): boolean {
  if (!creativeAcceptedRegionIsValidV1(region, maximumPixels) || !readback || !(readback.data instanceof Uint8Array)) return false;
  if (!Number.isSafeInteger(readback.width) || !Number.isSafeInteger(readback.height)) return false;
  const { width, height } = region.binding;
  const pixels = width * height;
  if (readback.width !== width || readback.height !== height || pixels <= 0 || readback.data.length !== pixels * 4) return false;
  const approved = region.approvedAlpha8;
  const rgba = readback.data;
  for (let i = 0; i < pixels; i += 1) {
    if (rgba[i * 4] !== approved[i]) return false;
  }
  return true;
}
