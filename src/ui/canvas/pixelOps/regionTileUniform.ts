import type { RawTextureTileSnapshot } from '@/engine/gl/rawTextureTileSnapshot';

/**
 * True when every 32-bit word (or byte, for odd layouts) of the tile equals the first.
 * Flat tiles (the usual "before" of a stroke on a transparent layer) deflate to a few
 * bytes, so spill keeps compressing them while noisy half/float tiles stay raw.
 * Compares bit patterns, so NaN payloads and -0 count as written.
 */
export function rawTileDataIsUniform(data: RawTextureTileSnapshot['data']): boolean {
  const { buffer, byteOffset, byteLength } = data;
  if ((byteOffset & 3) === 0 && (byteLength & 3) === 0) {
    const words = new Uint32Array(buffer, byteOffset, byteLength >>> 2);
    const first = words[0];
    for (let i = 1; i < words.length; i += 1) {
      if (words[i] !== first) {
        return false;
      }
    }
    return true;
  }
  const bytes = new Uint8Array(buffer, byteOffset, byteLength);
  const first = bytes[0];
  for (let i = 1; i < bytes.length; i += 1) {
    if (bytes[i] !== first) {
      return false;
    }
  }
  return true;
}
