import type { RawTextureSnapshot } from '@/engine/gl/rawTextureSnapshot';
import { CREATIVE_REGION_MAX_PIXELS_V1 } from './reviewedRegion';

/** Reads actual canonical native carriers. Layer.opacity never proves source alpha. */
export function creativeNativeColorPixelsAreValidV1(snapshot: RawTextureSnapshot | null): boolean {
  if (!snapshot || snapshot.version !== 1 || snapshot.role !== 'resource-color' || snapshot.origin !== 'webgl-lower-left') return false;
  if (![snapshot.width, snapshot.height].every(value => Number.isSafeInteger(value) && value > 0)) return false;
  if (snapshot.width * snapshot.height > CREATIVE_REGION_MAX_PIXELS_V1 || snapshot.data.length !== snapshot.width * snapshot.height * 4) return false;
  if (snapshot.storage === 'rgba8') return snapshot.data instanceof Uint8Array;
  return snapshot.storage === 'rgba16f-float32' && snapshot.data instanceof Float32Array && snapshot.data.every(Number.isFinite);
}

export function creativeSourcePixelsAreOpaqueV1(snapshot: RawTextureSnapshot | null): boolean {
  if (!creativeNativeColorPixelsAreValidV1(snapshot) || !snapshot) return false;
  const opaque = snapshot.storage === 'rgba8' ? 255 : 1;
  for (let index = 3; index < snapshot.data.length; index += 4) if (snapshot.data[index] !== opaque) return false;
  return true;
}

/**
 * UX14 A: a valid native carrier with at least one non-opaque sample. It names why a source was refused so Ask can
 * say so; it admits nothing. An absent or invalid carrier is not evidence of transparency.
 */
export function creativeSourcePixelsAreTranslucentV1(snapshot: RawTextureSnapshot | null): boolean {
  return creativeNativeColorPixelsAreValidV1(snapshot) && !creativeSourcePixelsAreOpaqueV1(snapshot);
}
