import type { RawTextureTileSnapshot } from '@/engine/gl/rawTextureTileSnapshot';

/** Bytes per RGBA pixel for the storages that spill raw; 0 for anything else. */
export function rawTilePixelStrideBytes(storage: RawTextureTileSnapshot['storage']): number {
  if (storage === 'rgba16f-half') return 8;
  if (storage === 'rgba16f-float32') return 16;
  return 0;
}

/** Tiles this small spill raw even when flat: deflate saves nothing worth loading the codec for. */
const RAW_SMALL_TILE_BYTES = 1024;

/**
 * True when every whole pixel (`strideBytes` bytes) of the tile equals the first pixel.
 * Flat tiles (the usual "before" of a stroke on a transparent layer, or an opaque flat
 * colour) deflate to a few bytes, so spill keeps compressing them while noisy half/float
 * tiles stay raw. Compares per pixel, not per 32-bit word, because the channels of a
 * flat colour differ from each other. Compares bit patterns, so NaN payloads and -0
 * count as written.
 */
export function rawTileDataIsUniform(
  data: RawTextureTileSnapshot['data'],
  strideBytes: number,
): boolean {
  const { buffer, byteOffset, byteLength } = data;
  if (byteLength <= RAW_SMALL_TILE_BYTES) {
    return false;
  }
  const stride = strideBytes > 0 && byteLength % strideBytes === 0 ? strideBytes : 1;
  if (stride % 4 === 0 && (byteOffset & 3) === 0) {
    const words = new Uint32Array(buffer, byteOffset, byteLength >>> 2);
    const step = stride >>> 2;
    for (let i = step; i < words.length; i += 1) {
      if (words[i] !== words[i % step]) {
        return false;
      }
    }
    return true;
  }
  const bytes = new Uint8Array(buffer, byteOffset, byteLength);
  for (let i = stride; i < bytes.length; i += 1) {
    if (bytes[i] !== bytes[i % stride]) {
      return false;
    }
  }
  return true;
}
